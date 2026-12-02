// Runs apps_script/Code.gs (v2) against an in-memory fake of the Sheets API (only what the script uses).
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const J = x => JSON.stringify(x);

function makeSheet(name, rows) {
  const data = (rows || []).map(r => r.slice());
  const bg = {};
  const width = () => Math.max(1, ...data.map(r => r.length));
  const cell = (r, c) => { while (data.length < r) data.push([]); const R = data[r - 1]; while (R.length < c) R.push(''); return R; };
  const range = (r, c, nr, nc) => {
    const rg = {
      getRow: () => r, getLastRow: () => r + nr - 1, getColumn: () => c, getLastColumn: () => c + nc - 1, getSheet: () => api,
      getValues: () => { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push((data[r - 1 + i] || [])[c - 1 + j] ?? ''); out.push(row); } return out; },
      getDisplayValues() { return this.getValues().map(x => x.map(v => v instanceof Date ? v.toISOString().slice(0, 10) : String(v))); },
      getValue: () => (data[r - 1] || [])[c - 1] ?? '',
      setValues: v => { v.forEach((row, i) => row.forEach((x, j) => { cell(r + i, c + j)[c - 1 + j] = x; })); return rg; },
      setValue: x => { cell(r, c)[c - 1] = x; return rg; },
      setBackground: b => { bg[r + ',' + c] = b; return rg; },
      clearContent: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (data[r - 1 + i]) data[r - 1 + i][c - 1 + j] = ''; return rg; },
    };
    ['setFontWeight', 'setFontColor', 'setWrap', 'setDataValidation', 'setNumberFormat', 'setVerticalAlignment', 'setFontSize'].forEach(f => rg[f] = () => rg);
    return rg;
  };
  const api = {
    _data: data, _bg: bg, getName: () => name, setName: n => { name = n; },
    getLastRow: () => { let n = data.length; while (n > 0 && !data[n - 1].some(v => v !== '' && v !== null && v !== undefined)) n--; return n; },
    getLastColumn: () => width(),
    getDataRange: () => range(1, 1, Math.max(api.getLastRow(), 1), width()),
    getRange: (r, c, nr, nc) => range(r, c, nr || 1, nc || 1),
    getActiveRange: () => api._active, setFrozenRows() {}, setColumnWidth() {}, setConditionalFormatRules: x => { api._rules = x; },
    clear: () => { data.length = 0; },
  };
  return api;
}

function load(sheets) {
  const order = Object.keys(sheets);
  const props = {}, triggers = [], toasts = [], alerts = [];
  let active = null, promptText = '', confirm = 'OK';
  const ss = {
    getSheets: () => order.map(n => sheets[n]), getSheetByName: n => sheets[n] || null,
    insertSheet: (n, idx) => { sheets[n] = makeSheet(n, []); order.splice(idx === undefined ? order.length : idx, 0, n); return sheets[n]; },
    deleteSheet: sh => { const n = sh.getName(); delete sheets[n]; order.splice(order.indexOf(n), 1); },
    setActiveSheet: sh => { active = sh; return sh; }, getActiveSheet: () => active,
    moveActiveSheet: pos => { const n = active.getName(); order.splice(order.indexOf(n), 1); order.splice(pos - 1, 0, n); },
    toast: m => toasts.push(m),
  };
  const chain = new Proxy({}, { get: (t, k) => k === 'build' ? () => ({}) : () => chain });
  const ui = { alert: (...a) => { alerts.push(a[0]); return confirm; }, prompt: () => ({ getSelectedButton: () => 'OK', getResponseText: () => promptText }),
    createMenu: () => ({ addItem() { return this; }, addSeparator() { return this; }, addToUi() {} }), Button: { OK: 'OK' }, ButtonSet: { OK_CANCEL: 1 } };
  const ctx = {
    SpreadsheetApp: { getActive: () => ss, getUi: () => ui, newDataValidation: () => chain, newConditionalFormatRule: () => chain },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; } }) },
    ScriptApp: { getProjectTriggers: () => triggers, deleteTrigger: t => triggers.splice(triggers.indexOf(t), 1) },
    Utilities: { formatDate: (d, tz, f) => f === 'EEEE, MMMM d, yyyy' ? d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }) : d.toISOString().slice(0, 10) }, Session: { getScriptTimeZone: () => 'UTC' },
    console, Date,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(__dirname + '/../../apps_script/Code.gs', 'utf8'), ctx);
  ctx._ = { order, props, triggers, toasts, alerts, setPrompt: t => { promptText = t; }, ss };
  return ctx;
}

const TRACKER = [['Outreach Owner', 'Outreach Status', 'Region', 'Entity Name', 'Contact First Name', 'Contact Last Name', 'Entity Type', 'Relationship', 'Email', 'Notes'],
  ['Alex', 'No request sent', 'Oregon', 'Willamette Valley Vineyards', 'Ann', 'Lee', 'Winery', 'Previously donated', 'ann@wvv.example', '']];

// ===== 1. fresh setup
let sheets = { Overview: makeSheet('Overview', [['x']]), TRACKER: makeSheet('TRACKER', TRACKER) };
let c = load(sheets);
c.setupTabs();
assert.strictEqual(J(c._.order.slice(0, 2)), J(['README', 'Leads']));
const H = c.LEAD_HEADERS;
assert.strictEqual(H.length, 25);
assert.strictEqual(J(sheets.Leads._data[0].slice(0, 10)), J(TRACKER[0]), 'Leads A–J must match TRACKER');
const promptMd = fs.readFileSync(__dirname + '/../../prompts/search_prompt.md', 'utf8').match(/```text\n([\s\S]*?)\n```/)[1];
assert.strictEqual(c.SEARCH_PROMPT, promptMd, 'README prompt and prompts/search_prompt.md drifted apart');
assert(sheets.README._data.some(r => r[1] === c.SEARCH_PROMPT));
assert.strictEqual(c.SEARCH_PROMPT.match(/^\d+ /gm).length, 16, 'prompt must list 16 columns');
assert.strictEqual(c.PASTE_HEADERS.length, 16);

// ===== 2. paste three rows (as an AI table would arrive) -> drafts + duplicate flags
const L = sheets.Leads;
const paste = [
  ['Sam', 'No request sent', 'Willamette Valley', 'Domaine Example', 'Jane', 'Doe', 'Winery', 'New lead', 'jane@domex.example', '', 'Northeast Sales Manager', 'Published', 'https://domex.example', 'Dundee Hills Pinot Noir', 'Your Dundee Hills Pinot Noir was named a top Oregon red this year.', 'https://domex.example/team'],
  ['Sam', 'No request sent', 'Oregon', 'Willamette Valley Vineyards, Inc.', 'Bob', 'Ray', 'Winery', 'New lead', 'bob@wvv.example', '', 'Marketing Director', 'Guessed', 'https://wvv.example', '', '', 'https://wvv.example/about'],
  ['Sam', 'No request sent', 'Oregon', 'Another Name', 'Janet', 'Doe', 'Importer', 'New lead', 'jane@domex.example', '', 'Buyer', 'Published', '', '', '', ''],
];
L.getRange(2, 1, 3, 16).setValues(paste);
c.onEdit({ range: L.getRange(2, 1, 3, 16) });
const row = n => c.rowObj_(L._data[n - 1]);
const r2 = row(2), r3 = row(3), r4 = row(4);
assert.strictEqual(r2['Template'], 'A');
assert.strictEqual(r2['Draft Subject'], 'Dundee Hills Pinot Noir in front of 300 MIT students – March 4, 2027');
assert(r2['Draft Body'].startsWith('Hi Jane,') && r2['Draft Body'].includes('Your Dundee Hills Pinot Noir was named'));
assert(r2['Draft Body'].includes("My name is Sam, and I'm [[Your role]]") && r2['Draft Body'].includes('Best,\nSam\n\n[[Your full name]] | [[Your role]]'));
assert(r2['Draft Body'].includes('a real showcase for Domaine Example'));
assert(!/\{\{/.test(r2['Draft Body'] + r2['Follow-up Body']), 'raw placeholders left');
assert.strictEqual(r2['Follow-up Subject'], 'Re: ' + r2['Draft Subject']);
assert(r2['Follow-up Body'].includes('Following up in case my note got buried'));
assert.strictEqual(r2['Notes'], '');
assert(r3['Draft Body'].includes('[[1–2 sentences showing you know their wines]]'));            // empty hook -> placeholder
assert.strictEqual(r3['Notes'], 'Already in TRACKER (same company).');
assert.strictEqual(L._bg['3,4'], '#fde2e1');
assert.strictEqual(r4['Notes'], 'Already in Leads row 2.');
const before = r2['Draft Body'];
c.onEdit({ range: L.getRange(2, 1, 1, 16) });                                                        // re-edit: no redraft
assert.strictEqual(row(2)['Draft Body'], before);

// ===== 3. status tracking
L.getRange(2, 2).setValue('Sent request');
c.onEdit({ range: L.getRange(2, 2) });
const s2 = row(2), today = new Date(); today.setHours(0, 0, 0, 0);
assert.strictEqual(s2['Date Sent'].getTime(), today.getTime());
assert.strictEqual((s2['Next Follow-up'] - s2['Date Sent']) / 86400000, 7);
assert(/: Sent first email$/.test(s2['Conversation Log']));
c.onEdit({ range: L.getRange(2, 2) });                                                               // same day twice: one log line
assert.strictEqual(row(2)['Conversation Log'].split('\n').length, 1);

// ===== 4. log a reply
c._.ss.setActiveSheet(L); L._active = L.getRange(2, 1);
c._.setPrompt('Interested, asked how many bottles');
c.logReply();
const s3 = row(2);
assert.strictEqual(s3['Outreach Status'], 'In conversation');
assert.strictEqual(s3['Next Follow-up'], '');
assert.strictEqual(s3['Last Reply'].getTime(), today.getTime());
assert(s3['Conversation Log'].endsWith('Reply: Interested, asked how many bottles'));

// ===== 5. README edits drive drafts; Template C on redraft
const rm = sheets.README._data;
rm.find(r => r[0] === 'event_date')[1] = new Date(Date.UTC(2027, 2, 5));                          // Sheets auto-converts to a date
rm.find(r => r[0] === 'sender_role')[1] = 'Sponsorships Lead';
L.getRange(3, c.col_('Template')).setValue('C');
L._active = L.getRange(2, 1, 2, 1);
c.redraftSelected();
assert(row(2)['Draft Body'].includes('Friday, March 5, 2027') && row(2)['Draft Body'].includes("I'm Sponsorships Lead"));
assert(row(3)['Draft Body'].startsWith('Hi Bob,\n\nThank you again for supporting'));

// ===== 6. migration from the v1 agent tabs
sheets = {
  Overview: makeSheet('Overview', [['x']]),
  Senders: makeSheet('Senders', [['Officer']]),
  'Agent Inputs': makeSheet('Agent Inputs', [['Run?', 'What to research'], [false, 'Willamette Valley'], [false, ''], [false, ''], ['FALSE', '']]),
  'Agent Leads': makeSheet('Agent Leads', [['Outreach Owner', 'Outreach Status']]),
  Template: makeSheet('Template', [['Version', 'Use for', 'Subject', 'Body'], ['A', 'x', 'Custom subject {{wine_or_brand}}', 'Custom body {{personal_hook}}'], ['SIGNATURE', '', '', 'old sig']]),
  'Event Facts': makeSheet('Event Facts', [['Placeholder', 'Value', 'Note'], ['venue', 'Walker Memorial', '']]),
  'Agent Log': makeSheet('Agent Log', [['Time', 'Job', 'Level', 'Message'], ['2026-12-01', 'e9e', 'error', 'Invalid user key']]),
  'Agent Read Me': makeSheet('Agent Read Me', [['How to use']]),
  TRACKER: makeSheet('TRACKER', TRACKER),
};
c = load(sheets);
c._.props.MARITIME_KEY = 'mk_x'; c._.props.APP_SECRET = 's'; c._.triggers.push({ getHandlerFunction: () => 'checkResults' });
c.migrateFromV1();
assert.strictEqual(J(c._.order), J(['README', 'Leads', 'Overview', 'TRACKER', 'Archive (old agent)']));
const arch = sheets['Archive (old agent)']._data.map(r => r.join(' | ')).join('\n');
assert(arch.includes('— Agent Inputs —') && arch.includes('Willamette Valley') && arch.includes('Invalid user key'));
assert(!sheets['Archive (old agent)']._data.some(r => r.length && r.every(x => ['', 'FALSE', 'false', 'TRUE'].includes(String(x)))), 'checkbox-only rows must not be archived');
const rmv = sheets.README._data;
assert.strictEqual(rmv.find(r => r[0] === 'venue')[1], 'Walker Memorial', 'edited facts kept');
assert.strictEqual(rmv.find(r => r[0] === 'A')[2], 'Custom subject {{wine_or_brand}}', 'edited template kept');
assert.notStrictEqual(rmv.find(r => r[0] === 'SIGNATURE')[3], 'old sig', 'signature replaced with generic one');
assert.strictEqual(J(Object.keys(c._.props)), J([]));
assert.strictEqual(c._.triggers.length, 0);
// ===== 7. repair: a messy archive from an older migration + a renamed old guide
sheets = { README: makeSheet('README', []), TRACKER: makeSheet('TRACKER', TRACKER),
  'Agent README': makeSheet('Agent README', [['How to use the Wine Agent'], ['old step 1']]),
  'Archive (old agent)': makeSheet('Archive (old agent)', [['Archive title'], [''], ['— Agent Inputs —'], ['Run?', 'What'], ['FALSE', 'Willamette Valley'], ['FALSE', ''], ['FALSE', ''], ['', ''], ['— Agent Log —'], ['t', 'e9e', 'error', 'x']]) };
c = load(sheets);
c.setupTabs();
assert(!sheets['Agent README'], 'old guide retired');
const a7 = sheets['Archive (old agent)']._data.map(r => r.join('|'));
assert.strictEqual(a7.filter(l => /^FALSE\|*$/.test(l)).length, 0);
assert(a7.some(l => l.startsWith('FALSE|Willamette Valley')) && a7.some(l => l.includes('old step 1')) && a7.some(l => l.includes('— Agent Log —')));
console.log('apps script v2 harness: all checks passed');
