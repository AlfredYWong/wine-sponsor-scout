/**
 * Wine Agent – Google Sheets side of wine-sponsor-scout.
 *
 * Adds a "Wine Agent" menu to the tracker. Teammates only ever use the menu:
 *   Run now            – send ticked rows on "Agent Inputs" to the agent (on Maritime)
 *   Check results now  – pull finished leads into "Agent Leads" (also runs by itself every 5 min while a job is open)
 *   Redraft selected   – re-render the draft email for selected Agent Leads rows (e.g. after changing Outreach Owner)
 * Admin only (once): "Set up agent tabs" and "Connect agent" (stores MARITIME_KEY + AGENT_ID + APP_SECRET for a Maritime
 *   host, or AGENT_URL + APP_SECRET for any other host such as Render, Fly.io or a VM). See SETUP.md.
 *
 * The agent never sends email and this script never edits any tab except the agent's own tabs.
 * No personal data lives in this file: officers' details go on the Senders tab.
 */

var TAB = {
  inputs: 'Agent Inputs', leads: 'Agent Leads', template: 'Template', facts: 'Event Facts',
  senders: 'Senders', log: 'Agent Log', readme: 'Agent Read Me'
};
var AGENT_TABS = Object.keys(TAB).map(function (k) { return TAB[k]; });
var API = 'https://api.maritime.sh/api/agents/';
// Values used on the team's TRACKER tab
var STATUS_LIST = ['No request sent', 'Sent request', 'Confirmed donation', 'Rejected request'];
var ENTITY_TYPES = ['Winery', 'Importer', 'Distributor', 'Wholesaler', 'Association', 'Retail', 'Consultant', 'School', 'Other'];
var ENTITY_TYPE_OF = { Vineyard: 'Winery', Importer: 'Importer', Distributor: 'Distributor', Association: 'Association',
  Retailer: 'Retail', Other: 'Other' };
var KINDS = ['Region', 'Varietal', 'Theme'];

var INPUT_HEADERS = ['Run?', 'What to research (a region, varietal or theme)', 'Kind', 'Officer', 'Notes for the agent',
  'Status (agent)', 'Job', 'Last run'];
// First 10 columns match the team's TRACKER tab (A:J) so a vetted row can be copied straight across.
var LEAD_HEADERS = ['Outreach Owner', 'Outreach Status', 'Region', 'Entity Name', 'Contact First Name', 'Contact Last Name',
  'Entity Type', 'Relationship', 'Email', 'Notes',
  'Contact Title', 'Email Confidence', 'Email Source', 'Website', 'Primary Wine Type(s)', 'Company Background',
  'Why This Target', 'Template', 'Personal Hook', 'Wine / Brand', 'Portfolio Suggestion', 'Draft Subject', 'Draft Body',
  'Sources', 'Input Row', 'Run Date'];
var LEAD_KEYS = ['officer', '', 'region', 'sponsor_name', 'first_name', 'last_name', '', '', 'email', '',
  'title', 'email_confidence', 'email_source', 'website', 'wine_types', 'background',
  'why', 'template_version', 'personal_hook', 'wine_or_brand', 'portfolio_suggestion', '', '',
  'sources', 'input_row', 'run_date'];
function col_(h) { return LEAD_HEADERS.indexOf(h); }

// ---------------------------------------------------------------- menu

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Wine Agent')
    .addItem('Run now', 'runNow')
    .addItem('Check results now', 'checkResults')
    .addItem('Redraft selected leads', 'redraftSelected')
    .addSeparator()
    .addItem('Test connection', 'testConnection')
    .addItem('Set up agent tabs (admin, once)', 'setupTabs')
    .addItem('Connect agent (admin, once)', 'connectAgent')
    .addItem('Reset Template, Event Facts + Read Me to defaults (admin)', 'resetTemplates')
    .addToUi();
}

function props_() { return PropertiesService.getScriptProperties(); }
function ss_() { return SpreadsheetApp.getActive(); }
function toast_(msg) { ss_().toast(msg, 'Wine Agent', 8); }

// ---------------------------------------------------------------- agent calls

function callAgent_(cmd) {
  var p = props_();
  var url = p.getProperty('AGENT_URL');                       // any host: POST straight to the app
  var key = p.getProperty('MARITIME_KEY'), agent = p.getProperty('AGENT_ID');
  if (!url && !(key && agent)) throw new Error('Admin setup missing: run Wine Agent ▸ Connect agent (see SETUP.md).');
  cmd.secret = p.getProperty('APP_SECRET') || '';
  var opts = { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ message: JSON.stringify(cmd) }) };
  if (!url) opts.headers = { Authorization: 'Bearer ' + key };
  var res = UrlFetchApp.fetch(url || API + agent + '/chat', opts);
  var code = res.getResponseCode(), body = res.getContentText();
  if (code >= 300) throw new Error('Maritime returned HTTP ' + code + ': ' + body.slice(0, 200));
  var outer = JSON.parse(body);
  if (typeof outer.response !== 'string') {
    throw new Error('The agent is still waking up. Wait a minute and try again. (' + body.slice(0, 120) + ')');
  }
  var reply = JSON.parse(outer.response);
  if (!reply.ok) throw new Error('Agent: ' + reply.error);
  return reply;
}

// Admin pastes a one-line connection code:
//   Maritime host:  AGENT_ID|MARITIME_KEY|APP_SECRET   (bin/admin-setup.sh puts it on the clipboard)
//   any other host: https://your-app.example.com|APP_SECRET
function connectAgent() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Connect the Wine Agent', 'Paste the connection code (see SETUP.md):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var parts = String(r.getResponseText()).trim().split('|');
  if (parts.length === 2 && /^https:\/\//.test(parts[0]) && parts[1].length >= 16) {
    props_().setProperties({ AGENT_URL: parts[0], APP_SECRET: parts[1] });
    props_().deleteProperty('MARITIME_KEY'); props_().deleteProperty('AGENT_ID');
  } else if (parts.length === 3 && parts[1].indexOf('mk_') === 0) {
    props_().setProperties({ AGENT_ID: parts[0], MARITIME_KEY: parts[1], APP_SECRET: parts[2] });
    props_().deleteProperty('AGENT_URL');
  } else {
    return ui.alert('That does not look like a connection code. Expected AGENT_ID|mk_…|SECRET (Maritime) or https://…|SECRET (other hosts).');
  }
  testConnection();
}

function testConnection() {
  try {
    var r = callAgent_({ cmd: 'ping', check: true });
    var mc = r.model_check || {}, names = Object.keys(mc);
    var bad = names.filter(function (n) { return mc[n] !== 'ok'; });
    var msg = !names.length ? 'Connected, but NO model key is set – ask the admin.'
      : bad.length === names.length ? 'Connected, but the model key does not work: ' + bad.map(function (n) { return n + ' (' + mc[n] + ')'; }).join('; ') + ' – ask the admin.'
      : 'Connected and working. Models OK: ' + names.filter(function (n) { return mc[n] === 'ok'; }).join(', ') +
        (bad.length ? ' (not working: ' + bad.join(', ') + ')' : '') + '. Parley spend $' + r.parley_spend_usd + ' of $' + r.parley_cap_usd + '.';
    SpreadsheetApp.getUi().alert(msg);
  } catch (e) { SpreadsheetApp.getUi().alert(String(e.message || e)); }
}

// ---------------------------------------------------------------- run

function runNow() {
  var sh = ss_().getSheetByName(TAB.inputs);
  if (!sh) return SpreadsheetApp.getUi().alert('Ask the admin to run "Set up agent tabs" first.');
  var values = sh.getDataRange().getValues(), inputs = [];
  for (var r = 1; r < values.length; r++) {
    var v = values[r];
    if (v[0] === true && String(v[1]).trim() && !/^(Running|Queued)/.test(v[5])) {
      inputs.push({ row: r + 1, query: String(v[1]).trim(), kind: KINDS.indexOf(v[2]) >= 0 ? v[2] : 'Region', officer: v[3] || '', notes: v[4] || '' });
    }
  }
  if (!inputs.length) return toast_('Tick "Run?" on at least one row of ' + TAB.inputs + ' first.');
  var known = knownData_();
  var spec = { inputs: inputs, known: { names: known.names, emails: known.emails }, warm: known.warm,
    declined: known.declined, client_token: Utilities.getUuid() };
  var reply;
  try { reply = callAgent_({ cmd: 'run', job: spec }); }
  catch (e) { return SpreadsheetApp.getUi().alert(String(e.message || e)); }
  inputs.forEach(function (i) {
    sh.getRange(i.row, 6, 1, 3).setValues([['Queued', reply.job_id, new Date()]]);
  });
  var jobs = openJobs_(); jobs[reply.job_id] = { lead: 0, log: 0, epoch: 0 }; saveJobs_(jobs);
  ensureTrigger_();
  log_(reply.job_id, 'info', 'Started ' + inputs.length + ' row(s) by ' + (Session.getActiveUser().getEmail() || 'a teammate'));
  toast_('Started. New leads appear on "' + TAB.leads + '" in about 5–15 minutes.');
}

// Everything already in the tracker, so the agent skips it. Reads every tab except the agent's own.
function knownData_() {
  var names = {}, emails = {}, warm = {}, declined = {};
  var emailRe = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  ss_().getSheets().forEach(function (sh) {
    var isLeads = sh.getName() === TAB.leads;
    if (AGENT_TABS.indexOf(sh.getName()) >= 0 && !isLeads) return;
    var v = sh.getDataRange().getDisplayValues();
    var hr = -1, nameCol = -1;
    for (var r = 0; r < Math.min(4, v.length) && hr < 0; r++) {
      for (var c = 0; c < v[r].length; c++) {
        if (/^(sponsor name|entity name|organization|organisation|producer|company)$/i.test(String(v[r][c]).trim())) { hr = r; nameCol = c; break; }
      }
    }
    for (var r2 = Math.max(hr + 1, 0); r2 < v.length; r2++) {
      var row = v[r2], text = row.join(' ');
      (text.match(emailRe) || []).forEach(function (e) { emails[e.toLowerCase()] = 1; });
      if (nameCol < 0) continue;
      var name = String(row[nameCol]).trim();
      if (!name) continue;
      names[name] = 1;
      if (/rejected|declined/i.test(text)) declined[name] = 1;
      else if (/donated|confirmed donation|soft commitment|verbal|sponsorship arrived|active buying partnership/i.test(text)) warm[name] = 1;
    }
  });
  return { names: Object.keys(names), emails: Object.keys(emails), warm: Object.keys(warm), declined: Object.keys(declined) };
}

// ---------------------------------------------------------------- results

function openJobs_() { return JSON.parse(props_().getProperty('OPEN_JOBS') || '{}'); }
function saveJobs_(j) { props_().setProperty('OPEN_JOBS', JSON.stringify(j)); }

function ensureTrigger_() {
  var exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'checkResults'; });
  if (!exists) ScriptApp.newTrigger('checkResults').timeBased().everyMinutes(5).create();
}

function dropTrigger_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'checkResults') ScriptApp.deleteTrigger(t);
  });
}

function checkResults() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    var jobs = openJobs_(), ids = Object.keys(jobs);
    if (!ids.length) { dropTrigger_(); return; }
    var leadsSh = ss_().getSheetByName(TAB.leads), inSh = ss_().getSheetByName(TAB.inputs);
    var ctx = draftContext_(), added = 0;
    ids.forEach(function (id) {
      var cur = jobs[id], r;
      try {
        for (var page = 0; page < 40; page++) {
          r = callAgent_({ cmd: 'results', job_id: id, lead_cursor: cur.lead, log_cursor: cur.log });
          if ((r.epoch || 0) !== cur.epoch) {   // agent rebooted and restarted the job: read it again from the top
            cur.epoch = r.epoch || 0; cur.lead = 0; cur.log = 0; continue;
          }
          added += appendLeads_(leadsSh, r.leads, ctx);
          r.log.forEach(function (l) { log_(id, l.level, l.msg, l.t); });
          cur.lead = r.lead_cursor; cur.log = r.log_cursor;
          if (!r.more) break;
        }
      } catch (e) { log_(id, 'error', 'Could not reach the agent: ' + (e.message || e)); return; }
      var running = r.status === 'running' || r.status === 'queued';
      markInputs_(inSh, id, r, running);
      if (!running) delete jobs[id];
    });
    saveJobs_(jobs);
    if (!Object.keys(jobs).length) dropTrigger_();
    if (added) toast_(added + ' new lead(s) added to "' + TAB.leads + '".');
  } finally { lock.releaseLock(); }
}

function markInputs_(sh, id, r, running) {
  var v = sh.getDataRange().getValues(), done = {};
  (r.done_rows || []).forEach(function (d) { done[d.row] = d; });
  for (var i = 1; i < v.length; i++) {
    if (String(v[i][6]) !== id) continue;
    var row = i + 1;
    if (done[row] !== undefined) {
      sh.getRange(row, 1).setValue(false);
      sh.getRange(row, 6).setValue(done[row].error ? 'Error – see Agent Log' : 'Done: ' + done[row].leads + ' lead(s)');
    } else if (running) {
      sh.getRange(row, 6).setValue('Running');
    } else {
      sh.getRange(row, 6).setValue(r.status === 'error' ? 'Error – see Agent Log' : 'Done: 0 lead(s)');
      sh.getRange(row, 1).setValue(false);
    }
  }
}

function appendLeads_(sh, leads, ctx) {
  if (!leads || !leads.length) return 0;
  var existing = {};
  sh.getDataRange().getValues().slice(1).forEach(function (row) {
    existing[(String(row[col_('Entity Name')]) + '|' + String(row[col_('Email')])).toLowerCase()] = 1;
  });
  var rows = [];
  leads.forEach(function (l) {
    var k = (l.sponsor_name + '|' + l.email).toLowerCase();
    if (existing[k]) return;
    existing[k] = 1;
    var row = LEAD_KEYS.map(function (key) { return key ? (l[key] === undefined || l[key] === null ? '' : l[key]) : ''; });
    row[col_('Outreach Status')] = STATUS_LIST[0];
    row[col_('Entity Type')] = ENTITY_TYPE_OF[l.org_type] || 'Other';
    row[col_('Relationship')] = l.template_version === 'C' ? 'Donated before (agent)' : 'New lead (agent research)';
    row[col_('Notes')] = ['Agent ' + (l.run_date || ''), l.notes || '', l.template_version === 'Officer decision' ? 'Declined in 2026: officer to decide' : '']
      .filter(String).join('; ');
    var d = renderDraft_(l, l.officer, ctx);
    row[col_('Draft Subject')] = d.subject; row[col_('Draft Body')] = d.body;
    rows.push(row);
  });
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, LEAD_HEADERS.length).setValues(rows);
  return rows.length;
}

// ---------------------------------------------------------------- drafts

function draftContext_() {
  var t = {}, facts = {}, senders = {};
  var ts = ss_().getSheetByName(TAB.template);
  ts.getDataRange().getValues().slice(1).forEach(function (r) { if (r[0]) t[String(r[0]).trim()] = { subject: String(r[2]), body: String(r[3]) }; });
  ss_().getSheetByName(TAB.facts).getDataRange().getValues().slice(1).forEach(function (r) { if (r[0]) facts[String(r[0]).trim()] = String(r[1]); });
  var sv = ss_().getSheetByName(TAB.senders).getDataRange().getValues();
  sv.slice(1).forEach(function (r) {
    if (r[0]) senders[String(r[0]).trim().toLowerCase()] = { sender_full: r[1], sender_first: r[2], sender_role: r[3],
      sender_program: r[4], sender_email: r[5], sender_phone: r[6] };
  });
  return { t: t, facts: facts, senders: senders };
}

function factValue_(facts, k) { return facts[k] || ''; }

function renderDraft_(lead, officer, ctx) {
  var version = lead.template_version || 'A';
  var tpl = ctx.t[version];
  if (!tpl) return { subject: '', body: version === 'Officer decision' ? '[[Officer decision: this contact declined in 2026]]' : '' };
  var s = ctx.senders[String(officer || '').trim().toLowerCase()] || {};
  var v = {};
  Object.keys(ctx.facts).forEach(function (k) { v[k] = ctx.facts[k]; });
  Object.keys(s).forEach(function (k) { if (s[k]) v[k] = String(s[k]); });
  v.first_name = lead.first_name || 'there';
  v.company = lead.sponsor_name; v.association_name = lead.sponsor_name;
  v.wine_or_brand = lead.wine_or_brand || lead.sponsor_name; v.region = lead.region || '';
  v.personal_hook = lead.personal_hook || ''; v.portfolio_suggestion = lead.portfolio_suggestion || '';
  var ask = { sender_first: 'Your first name', sender_full: 'Your full name', sender_role: 'Your role',
    sender_program: 'Your program, e.g. MBA Candidate', sender_email: 'Your email' };
  Object.keys(ask).forEach(function (k) { if (!v[k]) v[k] = '[[' + ask[k] + ']]'; });
  v.sender_phone_line = v.sender_phone ? ' | ' + v.sender_phone : '';
  var cta = ctx.t.CTA ? ctx.t.CTA.body : '', sig = ctx.t.SIGNATURE ? ctx.t.SIGNATURE.body : '';
  function fill(text) {
    return String(text).replace('{{closing_cta}}', cta).replace('{{sender_block}}', sig)
      .replace(/\{\{\s*([a-z_]+)\s*\}\}/g, function (m, k) { return k in v ? v[k] : '[[' + k + ']]'; });
  }
  return { subject: fill(tpl.subject), body: fill(tpl.body) };
}

function redraftSelected() {
  var sh = ss_().getActiveSheet();
  if (sh.getName() !== TAB.leads) return toast_('Select rows on "' + TAB.leads + '" first.');
  var range = sh.getActiveRange(), ctx = draftContext_();
  var hdr = LEAD_HEADERS, idx = {};
  hdr.forEach(function (h, i) { idx[h] = i; });
  var first = Math.max(range.getRow(), 2), last = range.getLastRow();
  if (last < first) return;
  var rows = sh.getRange(first, 1, last - first + 1, hdr.length).getValues();
  rows.forEach(function (row, i) {
    var lead = { first_name: row[idx['Contact First Name']], sponsor_name: row[idx['Entity Name']], region: row[idx['Region']],
      template_version: row[idx['Template']], personal_hook: row[idx['Personal Hook']],
      wine_or_brand: row[idx['Wine / Brand']], portfolio_suggestion: row[idx['Portfolio Suggestion']] };
    var d = renderDraft_(lead, row[idx['Outreach Owner']], ctx);
    sh.getRange(first + i, idx['Draft Subject'] + 1, 1, 2).setValues([[d.subject, d.body]]);
  });
  toast_('Redrafted ' + rows.length + ' row(s).');
}

function log_(job, level, msg, t) {
  var sh = ss_().getSheetByName(TAB.log);
  if (sh) sh.appendRow([t ? new Date(t) : new Date(), job, level, msg]);
}

// ---------------------------------------------------------------- one-time setup

function setupTabs() {
  var ss = ss_();
  var senders = tab_(ss, TAB.senders, ['Officer (as in dropdowns)', 'Full name', 'First name', 'Role (e.g. Co-President)',
    'Program (e.g. MBA Candidate)', 'Email', 'Phone (optional)']);
  var inputs = tab_(ss, TAB.inputs, INPUT_HEADERS);
  inputs.getRange('A2:A500').insertCheckboxes();
  inputs.getRange('C2:C500').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(KINDS, true).build());
  inputs.getRange('D2:D500').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(senders.getRange('A2:A30'), true).setAllowInvalid(true).build());
  inputs.setColumnWidth(2, 340); inputs.setColumnWidth(5, 260);

  var leads = tab_(ss, TAB.leads, LEAD_HEADERS);
  leads.getRange('A2:A2000').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(senders.getRange('A2:A30'), true).setAllowInvalid(true).build());
  leads.getRange('B2:B2000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUS_LIST, true).build());
  leads.getRange('G2:G2000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(ENTITY_TYPES, true).build());
  leads.getRange('P:P').setWrap(true); leads.getRange('W:W').setWrap(true);
  leads.setColumnWidth(16, 320); leads.setColumnWidth(23, 420);

  var tpl = tab_(ss, TAB.template, ['Version', 'Use for', 'Subject', 'Body (edit freely; {{placeholders}} are filled in)']);
  if (tpl.getLastRow() < 2) tpl.getRange(2, 1, DEFAULT_TEMPLATES.length, 4).setValues(DEFAULT_TEMPLATES);
  tpl.getRange('D:D').setWrap(true); tpl.setColumnWidth(4, 600);

  var facts = tab_(ss, TAB.facts, ['Placeholder', 'Value', 'Note']);
  if (facts.getLastRow() < 2) facts.getRange(2, 1, DEFAULT_FACTS.length, 3).setValues(DEFAULT_FACTS);

  tab_(ss, TAB.log, ['Time', 'Job', 'Level', 'Message']);
  var rm = tab_(ss, TAB.readme, ['How to use the Wine Agent']);
  if (rm.getLastRow() < 2) writeReadMe_(rm);
  toast_('Agent tabs ready. Fill in "' + TAB.senders + '" and the [[ ]] values on "' + TAB.facts + '".');
}

// The templates as a general reader sees them: event facts filled in, everything person-specific as [[placeholders]].
var GENERIC_FIELDS = {
  first_name: 'Recipient first name', company: 'Company', association_name: 'Company', wine_or_brand: 'Wine or brand',
  region: 'Region', personal_hook: '1–2 sentences showing you know their wines',
  portfolio_suggestion: 'a wine from their portfolio', last_year_detail: 'what they poured in 2026',
  sender_first: 'Your first name', sender_full: 'Your full name', sender_role: 'Your role',
  sender_program: 'Your program, e.g. MBA Candidate', sender_email: 'Your email', sender_phone_line: ''
};

function genericTemplates_() {
  var facts = {};
  DEFAULT_FACTS.forEach(function (f) { facts[f[0]] = f[1]; });
  var t = {};
  DEFAULT_TEMPLATES.forEach(function (r) { t[r[0]] = r; });
  function fill(text) {
    return String(text).replace('{{closing_cta}}', CTA).replace('{{sender_block}}', SIG)
      .replace(/\{\{\s*([a-z_]+)\s*\}\}/g, function (m, k) {
        if (k in facts) return facts[k];
        if (k in GENERIC_FIELDS) return GENERIC_FIELDS[k] ? '[[' + GENERIC_FIELDS[k] + ']]' : '';
        return '[[' + k + ']]';
      });
  }
  var out = ['', 'EMAIL TEMPLATES (reference copy; the agent fills these in for you. Edit the live wording on the Template tab)'];
  ['A', 'C', 'D'].forEach(function (v) {
    if (!t[v]) return;
    out.push('', '--- ' + v + ': ' + t[v][1] + ' ---', 'Subject: ' + fill(t[v][2]), '');
    fill(t[v][3]).split('\n').forEach(function (line) { out.push(line); });
  });
  return out;
}

function writeReadMe_(rm) {
  if (rm.getLastRow() > 1) rm.getRange(2, 1, rm.getLastRow() - 1, 1).clearContent();
  var lines = README.concat(genericTemplates_());
  rm.getRange(2, 1, lines.length, 1).setValues(lines.map(function (l) { return [l]; })).setWrap(true);
  rm.setColumnWidth(1, 900);
}

function resetTemplates() {
  var ui = SpreadsheetApp.getUi();
  if (ui.alert('Replace the Template, Event Facts and Agent Read Me tabs with the default wording? Your edits there will be lost.',
    ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  var ss = ss_();
  [[TAB.template, DEFAULT_TEMPLATES, 4], [TAB.facts, DEFAULT_FACTS, 3]].forEach(function (t) {
    var sh = ss.getSheetByName(t[0]);
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
    sh.getRange(2, 1, t[1].length, t[2]).setValues(t[1]);
  });
  writeReadMe_(ss.getSheetByName(TAB.readme));
  toast_('Template and Event Facts reset. Use "Redraft selected leads" to refresh existing drafts.');
}

function tab_(ss, name, headers) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() > 0) sh.getRange(1, 1, 1, headers.length).setValues([headers]);   // keep headers current
  else {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold')
      .setBackground('#7B1E3A').setFontColor('#ffffff').setWrap(true);
    sh.setFrozenRows(1);
  }
  return sh;
}

// ---------------------------------------------------------------- defaults (no personal data here)

var DEFAULT_FACTS = [
  ['event_date', 'Thursday, March 4, 2027', ''],
  ['event_time', '6:00–10:00pm ET', ''],
  ['venue', 'the MIT campus in Cambridge, MA', 'Add the building once booked'],
  ['attendees', '~300 MIT students', ''],
  ['bottles_ask', 'donations in increments of six bottles per varietal', ''],
  ['target_event', '2027 C-f(x) – Mar 4, 2027', 'Goes in the Target Event / Date column'],
  ['last_year_detail', '[[what they poured in 2026]]', 'Filled by the officer for renewal emails']
];

var SIG = '{{sender_first}}\n\n{{sender_full}} | {{sender_role}}, MIT Sloan Wine Club\nMIT Sloan School of Management, {{sender_program}}\n{{sender_email}}{{sender_phone_line}}';

var CTA = "I'd be happy to answer any questions over email, or to set up a quick call in the next week to explore how " +
  "we can make this evening a real showcase for {{company}}, from which wines to pour to how we feature you on the night.";

var DEFAULT_TEMPLATES = [
  ['A', 'Winery, importer or distributor (cold)', '{{wine_or_brand}} in front of 300 MIT students – March 4, 2027', [
    'Hi {{first_name}},', '',
    "My name is {{sender_first}}, and I'm {{sender_role}} of the MIT Sloan Wine Club at the MIT Sloan School of Management.", '',
    '{{personal_hook}}', '',
    'On {{event_date}}, from {{event_time}}, we are hosting our flagship annual tasting for {{attendees}} on {{venue}}. The evening is made possible by wineries, importers and distributors who donate wine to put their labels in front of a global community of future business leaders. Many of them are early in their wine journey and go on to become loyal customers and ambassadors.', '',
    'We would love to feature {{wine_or_brand}}. We are asking for {{bottles_ask}}:',
    '• Under 24 bottles: your wines are poured at a shared table alongside other producers',
    '• 24 bottles or more: your own dedicated table, with the option of a representative there to introduce your wines', '',
    'Every sponsor receives:',
    '• Logo placement across event materials (website, flyers, photo booth, digital displays)',
    '• A QR code at your table so guests can explore and buy your wines',
    '• Brand visibility with the full audience of ~300 guests', '',
    'There is no fee to participate.', '',
    '{{closing_cta}}', '', 'Best,', '{{sender_block}}'].join('\n')],
  ['C', "Last year's sponsor (renewal)", 'Thank you, and an invitation for March 4, 2027', [
    'Hi {{first_name}},', '',
    "Thank you again for supporting the MIT Sloan Wine Club's 2026 tasting. {{last_year_detail}} was a highlight for our guests.", '',
    "I'm {{sender_first}}, {{sender_role}} of the club for 2026–27, and we would love to have {{company}} back on {{event_date}}, {{event_time}}, on {{venue}}, this year for {{attendees}}.", '',
    "This year we're offering a dedicated table to any sponsor donating 24 bottles or more; smaller donations (in six-bottle increments per varietal) are poured at a shared table. We could also feature a different part of your portfolio this year: {{portfolio_suggestion}}.", '',
    '{{closing_cta}}', '', 'With thanks,', '{{sender_block}}'].join('\n')],
  ['D', 'Follow-up (7–10 days, no reply)', 'Re: [[original subject]]', [
    'Hi {{first_name}},', '',
    "Following up in case my note got buried. We'd love to pour {{wine_or_brand}} for {{attendees}} on March 4. Even six bottles of one varietal gets you on a table, and 24 gets you your own.", '',
    "Happy to answer any questions over email, or to find 15 minutes for a call in the next week.", '',
    "If someone else on your team handles this, I'd be grateful for a pointer.", '', 'Best,', '{{sender_first}}'].join('\n')],
  ['CTA', 'Closing call to action (used in A, B, C)', '', CTA],
  ['SIGNATURE', 'Sender block (from the Senders tab)', '', SIG]
];

var README = [
  'Finds named people at wineries, importers and distributors, with their emails, and drafts a pitch for you. It never sends anything.',
  '',
  'ONCE: add your name, role and email on the Senders tab.',
  '',
  'USE IT:',
  '1. Agent Inputs tab: type a region, varietal or theme (e.g. Willamette Valley, Saperavi, women-led wineries), pick that Kind, add your name, and tick Run?.',
  '2. Menu Wine Agent ▸ Run now. The first time, click Allow (if Google warns you: Advanced ▸ Go to … ▸ Allow).',
  '3. Wait 5–15 minutes. Leads appear on Agent Leads.',
  '4. Check the Sources links, copy the draft into your own email, fill any [[brackets]], and send it yourself.',
  '5. Set Outreach Status, then copy columns A–J to TRACKER.',
  '',
  'EMAIL CONFIDENCE: Published = on their website, safe to use · Pattern-inferred = built from the company\'s email format, double-check it.',
  '',
  'PROBLEMS: no menu = reload the page · "waking up" = wait a minute and retry · error = send your Wine Agent admin the Agent Log lines.'
];
