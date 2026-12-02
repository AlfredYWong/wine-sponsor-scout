// Runs apps_script/Code.gs against an in-memory fake of the Sheets API (only what Code.gs uses).
const fs = require('fs'), vm = require('vm'), assert = require('assert');

function makeSheet(name, rows) {
  const data = rows.map(r => r.slice());
  const width = () => Math.max(1, ...data.map(r => r.length));
  const pad = () => data.forEach(r => { while (r.length < width()) r.push(''); });
  const range = (r, c, nr, nc) => { const rg = {
    getValues: () => { pad(); return data.slice(r - 1, r - 1 + nr).map(row => row.slice(c - 1, c - 1 + nc)); },
    getDisplayValues() { return this.getValues().map(rr => rr.map(String)); },
    setValues: v => { v.forEach((row, i) => { while (data.length < r + i) data.push([]); row.forEach((x, j) => { const R = data[r - 1 + i]; while (R.length < c + j) R.push(''); R[c - 1 + j] = x; }); }); return rg; },
    setValue: x => { while (data.length < r) data.push([]); const R = data[r - 1]; while (R.length < c) R.push(''); R[c - 1] = x; },
    getRow: () => r, getLastRow: () => r + nr - 1,
    setFontWeight() { return this; }, setBackground() { return this; }, setFontColor() { return this; }, setWrap() { return this; },
    insertCheckboxes() {}, setDataValidation() {},
  }; return rg; };
  const api = {
    _data: data, getName: () => name,
    getDataRange: () => range(1, 1, Math.max(data.length, 1), width()),
    getRange: (a, b, c, d) => typeof a === 'string' ? range(1, 1, 1, 1) : range(a, b, c || 1, d || 1),
    getLastRow: () => data.length, appendRow: r => data.push(r), setFrozenRows() {}, setColumnWidth() {},
    getActiveRange: () => api._active,
  };
  return api;
}

function load(sheets, fetchImpl) {
  const props = {};
  const ss = {
    getSheets: () => Object.values(sheets), getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = makeSheet(n, [])), toast: () => {}, getActiveSheet: () => ss._active,
  };
  const dv = { requireValueInList() { return dv; }, requireValueInRange() { return dv; }, setAllowInvalid() { return dv; }, build: () => ({}) };
  const triggers = [];
  const ctx = {
    SpreadsheetApp: { getActive: () => ss, getUi: () => ({ alert: m => { ctx._alerts.push(m); }, createMenu: () => ({ addItem() { return this; }, addSeparator() { return this; }, addToUi() {} }) }), newDataValidation: () => dv },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, setProperties: o => Object.assign(props, o), deleteProperty: k => { delete props[k]; } }) },
    UrlFetchApp: { fetch: fetchImpl },
    ScriptApp: { getProjectTriggers: () => triggers, deleteTrigger: t => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: h => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => triggers.push({ getHandlerFunction: () => h }) }) }) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Utilities: { getUuid: () => 'tok-1' }, Session: { getActiveUser: () => ({ getEmail: () => '' }) },
    _alerts: [], props, triggers, ss, console,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(__dirname + '/../../apps_script/legacy/Code_v1_agent.gs', 'utf8'), ctx);
  return ctx;
}

// ---- tracker tabs like the real one (columns abbreviated)
const sheets = {
  '2026-27 Longlist': makeSheet('2026-27 Longlist', [
    ['', 'Assigned Officer', 'Status', 'Sponsor Name', 'Email Address'],
    ['', 'Sam', 'Verbal / Soft Commitment', 'Verdant', 'Ron S <rs@verdant.example>'],
    ['', 'Alex', 'Target Identified / Not Contacted', 'Willamette Valley Vineyards', '']]),
  'TRACKER': makeSheet('TRACKER', [
    ['Outreach Owner', 'Outreach Status', 'Region', 'Entity Name', 'Contact First Name', 'Contact Last Name', 'Entity Type', 'Relationship', 'Email', 'Notes'],
    ['Alex', 'No request sent', 'Any', 'Ideal Wine & Spirits', 'Andrew', 'Bender', 'Importer', 'Donated last year', 'ab@ideal.example', '']]),
  'Copy of Donation contact list': makeSheet('Copy of Donation contact list', [
    ['', '', '', ''],
    ['', 'Entity name', 'Relationship', 'Outreach status'],
    ['', "Stag's Leap", 'Verbally committed', 'Rejected request'],
    ['', 'Croatia Premium Imports', 'Previously donated', 'Sent request']]),
};
let calls = [];
const replies = [];
const ctx = load(sheets, (url, opt) => {
  const msg = JSON.parse(JSON.parse(opt.payload).message); calls.push({ url, msg, auth: opt.headers && opt.headers.Authorization });
  const r = replies.shift();
  return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ response: JSON.stringify(r) }) };
});
ctx.props.MARITIME_KEY = 'mk_test'; ctx.props.AGENT_ID = 'agent-1'; ctx.props.APP_SECRET = 's3';

// setup
ctx.setupTabs();
for (const t of ['Agent Inputs', 'Agent Leads', 'Template', 'Event Facts', 'Senders', 'Agent Log', 'Agent Read Me']) assert(sheets[t], 'missing tab ' + t);
assert.strictEqual(sheets['Template']._data.length, 6);
assert.strictEqual(sheets['Event Facts']._data.length, 8);
sheets['Senders']._data.push(['Sam', 'Sam Officer', 'Sam', 'Co-President', 'MBA Candidate', 'a@x.edu', '']);

// known data
const k = ctx.knownData_();
assert.strictEqual(JSON.stringify(k.names.sort()), JSON.stringify(['Croatia Premium Imports', 'Ideal Wine & Spirits', "Stag's Leap", 'Verdant', 'Willamette Valley Vineyards']));
assert.strictEqual(JSON.stringify(k.declined), JSON.stringify(["Stag's Leap"]));
assert.strictEqual(JSON.stringify(k.warm.sort()), JSON.stringify(['Croatia Premium Imports', 'Ideal Wine & Spirits', 'Verdant']));
assert(k.emails.includes('rs@verdant.example'));

// run now
sheets['Agent Inputs']._data.push([true, 'Paso Robles', 'Region', 'Sam', '', '', '', '']);
sheets['Agent Inputs']._data.push([false, 'Not ticked', 'Wine', '', '', '', '', '']);
replies.push({ ok: true, job_id: 'job1' });
ctx.runNow();
assert.strictEqual(calls[0].url, 'https://api.maritime.sh/api/agents/agent-1/chat');
assert.strictEqual(calls[0].auth, 'Bearer mk_test');
assert.strictEqual(calls[0].msg.cmd, 'run'); assert.strictEqual(calls[0].msg.secret, 's3');
assert.strictEqual(JSON.stringify(calls[0].msg.job.inputs.map(i => i.query)), JSON.stringify(['Paso Robles']));
assert.strictEqual(sheets['Agent Inputs']._data[1][5], 'Queued');
assert.strictEqual(ctx.triggers.length, 1);

// results: page 1 (running), then epoch restart, then done
const lead = { input_row: 2, officer: 'Sam', sponsor_name: 'Halter Ranch', org_type: 'Vineyard', first_name: 'Jane',
  last_name: 'Doe', title: 'NE Sales', email: 'jane@halterranch.com', email_confidence: 'Published', template_version: 'A',
  personal_hook: 'Your Paso Syrah stood out.', wine_or_brand: 'Halter Ranch Syrah', region: 'Paso Robles', run_date: '2026-12-01' };
replies.push({ ok: true, status: 'running', epoch: 0, leads: [lead], lead_cursor: 1, more: false, log: [{ t: '2026-12-01T00:00:00Z', level: 'info', msg: 'researching' }], log_cursor: 1, done_rows: [] });
ctx.checkResults();
assert.strictEqual(sheets['Agent Leads']._data.length, 2);
assert.strictEqual(sheets['Agent Inputs']._data[1][5], 'Running');
replies.push({ ok: true, status: 'done', epoch: 1, leads: [], lead_cursor: 0, more: false, log: [], log_cursor: 0, done_rows: [] });
replies.push({ ok: true, status: 'done', epoch: 1, leads: [lead], lead_cursor: 1, more: false, log: [], log_cursor: 0, done_rows: [{ row: 2, leads: 1, error: '' }] });
ctx.checkResults();
assert.strictEqual(sheets['Agent Leads']._data.length, 2, 'duplicate lead after restart must not be re-added');
assert.strictEqual(sheets['Agent Inputs']._data[1][5], 'Done: 1 lead(s)');
assert.strictEqual(sheets['Agent Inputs']._data[1][0], false);
assert.strictEqual(ctx.triggers.length, 0, 'poll trigger removed when no jobs open');

// draft
const row = sheets['Agent Leads']._data[1];
const H = ctx.LEAD_HEADERS;
const body = row[H.indexOf('Draft Body')], subj = row[H.indexOf('Draft Subject')];
assert.strictEqual(subj, 'Halter Ranch Syrah in front of 300 MIT students – March 4, 2027');
assert(body.startsWith('Hi Jane,'));
assert(body.includes("I'm Co-President of the MIT Sloan Wine Club"));
assert(body.includes('Your Paso Syrah stood out.'));
assert(body.includes('a real showcase for Halter Ranch'));
assert(body.includes('Sam Officer | Co-President, MIT Sloan Wine Club'));
assert(!/confirm|deliver/i.test(body), 'no timeline/logistics in the pitch');
assert(body.includes('set up a quick call in the next week'));
// an officer with no Senders row gets readable placeholders, and no stray phone placeholder
const d2 = ctx.renderDraft_(lead, 'Nobody', ctx.draftContext_());
assert(d2.body.includes("I'm [[Your role]] of the MIT Sloan Wine Club") && d2.body.includes('[[Your full name]] | [[Your role]]'));
assert(!/sender_phone_line|\[\[sender_/.test(d2.body), d2.body.slice(-200));
assert(!/\{\{/.test(body), 'no raw placeholders left: ' + (body.match(/\{\{[^}]+\}\}/g) || []));
assert.strictEqual(row[1], 'No request sent');
assert.strictEqual(row[H.indexOf('Entity Name')], 'Halter Ranch'); assert.strictEqual(row[H.indexOf('Email')], 'jane@halterranch.com');
assert.strictEqual(row[H.indexOf('Entity Type')], 'Winery'); assert.strictEqual(row[H.indexOf('Outreach Owner')], 'Sam');
// connect agent via pasted code
ctx.SpreadsheetApp.getUi = () => ({ alert: m => ctx._alerts.push(m), prompt: () => ({ getSelectedButton: () => 'OK', getResponseText: () => ' agent-2|mk_abc|sec9 ' }),
  Button: { OK: 'OK' }, ButtonSet: { OK_CANCEL: 1 } });
replies.push({ ok: true, models: ['parley'], parley_spend_usd: 0, parley_cap_usd: 8, model_check: { parley: 'HTTP 401: Invalid user key' } });
ctx.connectAgent();
assert.strictEqual(ctx.props.AGENT_ID, 'agent-2'); assert.strictEqual(ctx.props.MARITIME_KEY, 'mk_abc'); assert.strictEqual(ctx.props.APP_SECRET, 'sec9');
assert(/key does not work/.test(ctx._alerts.pop()), 'bad key must be reported');
// read me carries generic templates with placeholders, no raw {{ }}
const rmText = sheets['Agent Read Me']._data.map(r => r[0]).join('\n');
assert(rmText.includes('--- A: Winery, importer or distributor (cold) ---'));
assert(rmText.includes('Hi [[Recipient first name]],') && rmText.includes('[[Your full name]] | [[Your role]], MIT Sloan Wine Club'));
assert(rmText.includes('Thursday, March 4, 2027') && rmText.includes('--- C:') && rmText.includes('--- D:'));
assert(!/\{\{/.test(rmText), 'raw placeholder in read me');
// connect to a non-Maritime host by URL: no Authorization header, secret in body
ctx.SpreadsheetApp.getUi = () => ({ alert: m => ctx._alerts.push(m), prompt: () => ({ getSelectedButton: () => 'OK', getResponseText: () => 'https://wine.example.com/chat|0123456789abcdef0123' }),
  Button: { OK: 'OK' }, ButtonSet: { OK_CANCEL: 1 } });
replies.push({ ok: true, models: ['openrouter'], parley_spend_usd: 0, parley_cap_usd: 8, model_check: { openrouter: 'ok' } });
calls = [];
ctx.connectAgent();
assert.strictEqual(calls[0].url, 'https://wine.example.com/chat'); assert.strictEqual(calls[0].auth, undefined);
assert.strictEqual(calls[0].msg.secret, '0123456789abcdef0123'); assert.strictEqual(ctx.props.AGENT_ID, undefined);
assert(/Connected and working/.test(ctx._alerts.pop()));
console.log('apps script harness: all checks passed');
