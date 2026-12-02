/**
 * Wine Club Outreach (v2) – Google Sheets script. No AI, no server, no keys.
 *
 * How it works:
 *   1. Officers copy the universal search prompt from the README tab into their own Claude/ChatGPT.
 *   2. They paste the rows it returns into the Leads tab (column A of the first empty row).
 *   3. This script immediately drafts a first email and a follow-up for each new row, and flags
 *      anyone already in TRACKER or Leads.
 *   4. Changing Outreach Status tracks the conversation: "Sent request" stamps Date Sent and a follow-up
 *      date 7 days later (highlighted when due); "In conversation" stamps Last Reply.
 *
 * It only writes to the README, Leads and Archive tabs. It never sends email.
 * The previous AI-agent version lives in apps_script/legacy/Code_v1_agent.gs.
 */

var TAB = { readme: 'README', leads: 'Leads', archive: 'Archive (old agent)', tracker: 'TRACKER' };
var STATUS_LIST = ['No request sent', 'Sent request', 'In conversation', 'Confirmed donation', 'Rejected request'];
var ENTITY_TYPES = ['Winery', 'Importer', 'Distributor', 'Wholesaler', 'Association', 'Retail', 'Consultant', 'School', 'Other'];
var FOLLOW_UP_DAYS = 7;

// Columns 1–16 are exactly what the search prompt returns; 1–10 also match the TRACKER tab (A:J).
var PASTE_HEADERS = ['Outreach Owner', 'Outreach Status', 'Region', 'Entity Name', 'Contact First Name', 'Contact Last Name',
  'Entity Type', 'Relationship', 'Email', 'Notes',
  'Contact Title', 'Email Confidence', 'Website', 'Wine / Brand to feature', 'Personal Hook', 'Sources'];
var SCRIPT_HEADERS = ['Template', 'Draft Subject', 'Draft Body', 'Follow-up Subject', 'Follow-up Body',
  'Date Sent', 'Next Follow-up', 'Last Reply', 'Conversation Log'];
var LEAD_HEADERS = PASTE_HEADERS.concat(SCRIPT_HEADERS);
function col_(h) { return LEAD_HEADERS.indexOf(h) + 1; }   // 1-based column number

// ---------------------------------------------------------------- menu + triggers

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Wine Club')
    .addItem('Create drafts for new leads', 'draftNewLeads')
    .addItem('Redraft selected rows', 'redraftSelected')
    .addItem('Log a reply on selected row', 'logReply')
    .addSeparator()
    .addItem('Set up / repair tabs (admin)', 'setupTabs')
    .addItem('Migrate from the old agent tabs (admin, once)', 'migrateFromV1')
    .addToUi();
}

function ss_() { return SpreadsheetApp.getActive(); }
function toast_(m) { ss_().toast(m, 'Wine Club', 6); }

// Simple trigger: runs on every edit, including pastes. Only acts on the Leads tab.
function onEdit(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  if (sh.getName() !== TAB.leads) return;
  var first = Math.max(e.range.getRow(), 2), last = e.range.getLastRow();
  if (last < first) return;
  var c1 = e.range.getColumn(), c2 = e.range.getLastColumn();
  if (c1 <= col_('Outreach Status') && c2 >= col_('Outreach Status')) trackStatus_(sh, first, last);
  if (c1 <= col_('Sources')) draftRows_(sh, first, last, false);
}

// ---------------------------------------------------------------- drafting

function draftNewLeads() {
  var sh = ss_().getSheetByName(TAB.leads);
  if (!sh || sh.getLastRow() < 2) return toast_('No leads yet. Paste rows into the Leads tab first.');
  var n = draftRows_(sh, 2, sh.getLastRow(), false);
  toast_(n ? 'Drafted ' + n + ' new lead(s).' : 'Every lead already has a draft.');
}

function redraftSelected() {
  var sh = ss_().getActiveSheet();
  if (sh.getName() !== TAB.leads) return toast_('Select rows on the Leads tab first.');
  var r = sh.getActiveRange();
  var n = draftRows_(sh, Math.max(r.getRow(), 2), r.getLastRow(), true);
  toast_('Redrafted ' + n + ' row(s).');
}

// Draft rows [first, last]. Without force, only rows that have an Entity Name and no Draft Body yet.
function draftRows_(sh, first, last, force) {
  var ctx = readmeContext_();
  var known = knownEntities_(sh, first, last);
  var rows = sh.getRange(first, 1, last - first + 1, LEAD_HEADERS.length).getValues();
  var n = 0;
  rows.forEach(function (row, i) {
    var r = rowObj_(row);
    if (!String(r['Entity Name']).trim()) return;
    if (!force && String(r['Draft Body']).trim()) return;
    var rowNum = first + i;
    if (!r['Outreach Status']) row[col_('Outreach Status') - 1] = STATUS_LIST[0];
    if (!r['Template']) row[col_('Template') - 1] = 'A';
    var main = render_(row[col_('Template') - 1], r, ctx), fu = render_('D', r, ctx);
    row[col_('Draft Subject') - 1] = main.subject; row[col_('Draft Body') - 1] = main.body;
    row[col_('Follow-up Subject') - 1] = 'Re: ' + main.subject; row[col_('Follow-up Body') - 1] = fu.body;
    var dupe = known(r, rowNum);
    if (dupe && String(row[col_('Notes') - 1]).indexOf('Already in') < 0) {
      row[col_('Notes') - 1] = ('Already in ' + dupe + '. ' + row[col_('Notes') - 1]).trim();
    }
    sh.getRange(rowNum, 1, 1, LEAD_HEADERS.length).setValues([row]);
    sh.getRange(rowNum, col_('Entity Name')).setBackground(dupe ? '#fde2e1' : null);
    n++;
  });
  return n;
}

// Sheets turns typed dates like "Thursday, March 4, 2027" into date values; write them back out in words.
function asText_(x) {
  if (x instanceof Date) return Utilities.formatDate(x, Session.getScriptTimeZone(), 'EEEE, MMMM d, yyyy');
  return String(x);
}

function rowObj_(row) {
  var o = {};
  LEAD_HEADERS.forEach(function (h, i) { o[h] = row[i] === undefined || row[i] === null ? '' : row[i]; });
  return o;
}

// Returns a function(rowObj, rowNum) -> 'TRACKER' | 'Leads row N' | ''
function knownEntities_(sh, first, last) {
  var names = {}, emails = {};
  function norm(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(the|winery|wines?|vineyards?|estates?|cellars?|inc|llc)\b/g, '').trim(); }
  var tr = ss_().getSheetByName(TAB.tracker);
  if (tr && tr.getLastRow() > 1) {
    var tv = tr.getDataRange().getValues(), h = tv[0].map(String);
    var ni = h.indexOf('Entity Name'), ei = h.indexOf('Email');
    tv.slice(1).forEach(function (r) {
      if (ni >= 0 && r[ni]) names[norm(r[ni])] = 'TRACKER';
      if (ei >= 0 && r[ei]) String(r[ei]).toLowerCase().split(/[\s;,<>]+/).forEach(function (e) { if (e.indexOf('@') > 0) emails[e] = 'TRACKER'; });
    });
  }
  var lv = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, LEAD_HEADERS.length).getValues() : [];
  return function (r, rowNum) {
    var e = String(r['Email']).toLowerCase().trim(), n = norm(r['Entity Name']);
    if (e && emails[e]) return emails[e];
    for (var i = 0; i < lv.length; i++) {
      var other = i + 2;
      if (other >= rowNum) break;                                   // only earlier rows count as duplicates
      var lo = rowObj_(lv[i]);
      if (e && String(lo['Email']).toLowerCase().trim() === e) return 'Leads row ' + other;
    }
    if (n && names[n]) return names[n] + ' (same company)';
    return '';
  };
}

function render_(version, r, ctx) {
  var t = ctx.templates[version] || ctx.templates.A;
  if (!t) return { subject: '', body: '[[No template "' + version + '" on the README tab]]' };
  var v = {};
  Object.keys(ctx.facts).forEach(function (k) { v[k] = ctx.facts[k]; });
  v.first_name = String(r['Contact First Name']).trim() || 'there';
  v.company = String(r['Entity Name']).trim();
  v.association_name = v.company;
  v.wine_or_brand = String(r['Wine / Brand to feature']).trim() || v.company;
  v.region = String(r['Region']).trim() || '[[Region]]';
  v.personal_hook = String(r['Personal Hook']).trim() || '[[1–2 sentences showing you know their wines]]';
  v.portfolio_suggestion = v.wine_or_brand;
  v.sender_first = String(r['Outreach Owner']).trim() || '[[Your first name]]';
  var ask = { sender_full: 'Your full name', sender_role: 'Your role', sender_program: 'Your program, e.g. MBA Candidate',
    sender_email: 'Your email', last_year_detail: 'what they poured in 2026' };
  Object.keys(ask).forEach(function (k) { if (!v[k]) v[k] = '[[' + ask[k] + ']]'; });
  v.sender_phone_line = '';
  function fill(text) {
    return String(text).replace('{{closing_cta}}', ctx.templates.CTA ? ctx.templates.CTA.body : '')
      .replace('{{sender_block}}', ctx.templates.SIGNATURE ? ctx.templates.SIGNATURE.body : '')
      .replace(/\{\{\s*([a-z_]+)\s*\}\}/g, function (m, k) { return k in v ? v[k] : '[[' + k + ']]'; });
  }
  return { subject: fill(t.subject), body: fill(t.body) };
}

// Reads EVENT FACTS and EMAIL TEMPLATES sections from the README tab (falls back to defaults).
function readmeContext_() {
  var facts = {}, templates = {};
  DEFAULT_FACTS.forEach(function (f) { facts[f[0]] = f[1]; });
  DEFAULT_TEMPLATES.forEach(function (t) { templates[t[0]] = { subject: t[2], body: t[3] }; });
  var sh = ss_().getSheetByName(TAB.readme);
  if (!sh) return { facts: facts, templates: templates };
  var v = sh.getDataRange().getValues(), mode = '';
  for (var i = 0; i < v.length; i++) {
    var a = String(v[i][0]).trim();
    if (a === 'EVENT FACTS' || a === 'EMAIL TEMPLATES') { mode = a; i++; continue; }   // skip the column-header row
    if (!a) continue;
    if (/^[A-Z ]{6,}$/.test(a) && a !== 'CTA' && a !== 'SIGNATURE') { mode = ''; continue; }  // another section title
    if (mode === 'EVENT FACTS') facts[a] = asText_(v[i][1]);
    if (mode === 'EMAIL TEMPLATES') templates[a] = { subject: String(v[i][2]), body: String(v[i][3]) };
  }
  return { facts: facts, templates: templates };
}

// ---------------------------------------------------------------- conversation tracking

function trackStatus_(sh, first, last) {
  var today = new Date(); today.setHours(0, 0, 0, 0);
  for (var r = first; r <= last; r++) {
    var status = String(sh.getRange(r, col_('Outreach Status')).getValue());
    if (status === 'Sent request') {
      if (!sh.getRange(r, col_('Date Sent')).getValue()) sh.getRange(r, col_('Date Sent')).setValue(today);
      var sent = new Date(sh.getRange(r, col_('Date Sent')).getValue());
      sh.getRange(r, col_('Next Follow-up')).setValue(new Date(sent.getTime() + FOLLOW_UP_DAYS * 86400000));
      appendLog_(sh, r, 'Sent first email');
    } else if (status === 'In conversation') {
      sh.getRange(r, col_('Last Reply')).setValue(today);
      sh.getRange(r, col_('Next Follow-up')).setValue('');
    } else if (status === 'Confirmed donation' || status === 'Rejected request') {
      sh.getRange(r, col_('Next Follow-up')).setValue('');
      appendLog_(sh, r, status);
    }
  }
}

function logReply() {
  var sh = ss_().getActiveSheet();
  if (sh.getName() !== TAB.leads) return toast_('Select a row on the Leads tab first.');
  var r = sh.getActiveRange().getRow();
  if (r < 2) return;
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt('Log a reply – ' + sh.getRange(r, col_('Entity Name')).getValue(),
    'What did they say? (one line, e.g. "Interested, asked for bottle count")', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK || !res.getResponseText().trim()) return;
  appendLog_(sh, r, 'Reply: ' + res.getResponseText().trim());
  sh.getRange(r, col_('Outreach Status')).setValue('In conversation');
  trackStatus_(sh, r, r);
}

function appendLog_(sh, r, text) {
  var cell = sh.getRange(r, col_('Conversation Log'));
  var d = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  var prev = String(cell.getValue() || '');
  if (prev.split('\n').some(function (l) { return l === d + ': ' + text; })) return;   // no duplicate same-day lines
  cell.setValue((prev ? prev + '\n' : '') + d + ': ' + text);
}

// ---------------------------------------------------------------- setup + migration

// A row with nothing but empty cells and unticked/ticked checkboxes.
function junkRow_(r) {
  return r.every(function (x) { var v = String(x).trim(); return v === '' || v === 'FALSE' || v === 'TRUE' || v === 'false' || v === 'true'; });
}

// Repairs after a migration: drop checkbox-only rows from the Archive, and retire a renamed copy of the old agent guide.
function tidyArchive_(ss) {
  var ar = ss.getSheetByName(TAB.archive);
  if (!ar || ar.getLastRow() < 1) return;
  var old = ss.getSheetByName('Agent README') || ss.getSheetByName('Agent Read Me');
  var rows = ar.getDataRange().getValues().map(function (r) { return r.map(String); });
  var kept = rows.filter(function (r, i) { return i === 0 || !junkRow_(r); });
  var changed = kept.length !== rows.length;
  if (old && String(old.getRange(1, 1).getValue()).indexOf('How to use the Wine Agent') === 0) {
    changed = true;
    kept.push(['']); kept.push(['— ' + old.getName() + ' (old agent guide) —']);
    old.getDataRange().getValues().forEach(function (r) { if (!junkRow_(r)) kept.push(r.map(String)); });
    ss.deleteSheet(old);
  }
  if (!changed) return;
  var w = Math.max.apply(null, kept.map(function (r) { return r.length; }));
  kept = kept.map(function (r) { while (r.length < w) r.push(''); return r; });
  ar.clear();
  ar.getRange(1, 1, kept.length, w).setValues(kept);
}

function setupTabs() {
  var ss = ss_();
  tidyArchive_(ss);
  var rm = ss.getSheetByName(TAB.readme);
  if (!rm) { rm = ss.insertSheet(TAB.readme, 0); writeReadme_(rm, DEFAULT_FACTS, DEFAULT_TEMPLATES); }
  var leads = ss.getSheetByName(TAB.leads) || ss.insertSheet(TAB.leads, 1);
  leads.getRange(1, 1, 1, LEAD_HEADERS.length).setValues([LEAD_HEADERS]).setFontWeight('bold')
    .setBackground('#7B1E3A').setFontColor('#ffffff').setWrap(true);
  leads.getRange(1, 1, 1, PASTE_HEADERS.length).setBackground('#7B1E3A');
  leads.getRange(1, PASTE_HEADERS.length + 1, 1, SCRIPT_HEADERS.length).setBackground('#4A4A4A');
  leads.setFrozenRows(1);
  var dv = function (list) { return SpreadsheetApp.newDataValidation().requireValueInList(list, true).setAllowInvalid(true).build(); };
  leads.getRange(2, col_('Outreach Status'), 1999, 1).setDataValidation(dv(STATUS_LIST));
  leads.getRange(2, col_('Entity Type'), 1999, 1).setDataValidation(dv(ENTITY_TYPES));
  leads.getRange(2, col_('Template'), 1999, 1).setDataValidation(dv(['A', 'C']));
  [col_('Date Sent'), col_('Next Follow-up'), col_('Last Reply')].forEach(function (c) {
    leads.getRange(2, c, 1999, 1).setNumberFormat('yyyy-mm-dd');
  });
  [col_('Personal Hook'), col_('Draft Body'), col_('Follow-up Body'), col_('Conversation Log')].forEach(function (c) {
    leads.getRange(1, c, 2000, 1).setWrap(true); leads.setColumnWidth(c, 360);
  });
  var nf = col_('Next Follow-up'), st = col_('Outreach Status');
  var letter = function (c) { return String.fromCharCode(64 + c); };   // all columns are ≤ Z
  var rule = SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND($' + letter(nf) + '2<>"",$' + letter(nf) + '2<=TODAY(),$' + letter(st) + '2="Sent request")')
    .setBackground('#f8d7a8').setRanges([leads.getRange(2, nf, 1999, 1)]).build();
  leads.setConditionalFormatRules([rule]);
  toast_('Tabs ready. Paste search results into "' + TAB.leads + '".');
}

// One-time: turn the v1 agent tabs into v2. Keeps any edited template wording and event facts.
function migrateFromV1() {
  var ss = ss_(), ui = SpreadsheetApp.getUi();
  if (ui.alert('Migrate to the new layout?',
    'This creates README + Leads, copies Agent Inputs, Agent Log and any Agent Leads rows into an Archive tab at the end, ' +
    'then deletes Senders, Template, Event Facts, Agent Read Me, Agent Inputs, Agent Log and Agent Leads.',
    ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;

  var facts = DEFAULT_FACTS, templates = DEFAULT_TEMPLATES;
  var ef = ss.getSheetByName('Event Facts');
  if (ef && ef.getLastRow() > 1) {
    var keep = {}; ef.getRange(2, 1, ef.getLastRow() - 1, 3).getValues().forEach(function (r) { if (r[0]) keep[r[0]] = r; });
    facts = DEFAULT_FACTS.map(function (d) { return keep[d[0]] ? [d[0], keep[d[0]][1], d[2]] : d; });
  }
  var tp = ss.getSheetByName('Template');
  if (tp && tp.getLastRow() > 1) {
    var kt = {}; tp.getRange(2, 1, tp.getLastRow() - 1, 4).getValues().forEach(function (r) { if (r[0]) kt[r[0]] = r; });
    templates = DEFAULT_TEMPLATES.map(function (d) {
      var k = kt[d[0]];
      return k && d[0] !== 'SIGNATURE' ? [d[0], d[1], k[2], k[3]] : d;            // signature: new generic version
    });
  }

  var ar = ss.getSheetByName(TAB.archive) || ss.insertSheet(TAB.archive, ss.getSheets().length);
  ar.clear();
  var out = [['Archive of the retired AI-agent tabs (' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd') + '). For reference only.']];
  ['Agent Inputs', 'Agent Log', 'Agent Leads'].forEach(function (n) {
    var sh = ss.getSheetByName(n);
    if (!sh || sh.getLastRow() < 1) return;
    out.push(['']); out.push(['— ' + n + ' —']);
    sh.getDataRange().getDisplayValues().forEach(function (r) {
      if (!junkRow_(r)) out.push(r.map(String));
    });
  });
  var w = Math.max.apply(null, out.map(function (r) { return r.length; }));
  out = out.map(function (r) { while (r.length < w) r.push(''); return r; });
  ar.getRange(1, 1, out.length, w).setValues(out);
  ar.getRange(1, 1).setFontWeight('bold');

  ['Senders', 'Template', 'Event Facts', 'Agent Read Me', 'Agent README', 'Agent Inputs', 'Agent Log', 'Agent Leads'].forEach(function (n) {
    var sh = ss.getSheetByName(n); if (sh) ss.deleteSheet(sh);
  });
  var rm = ss.getSheetByName(TAB.readme);
  if (rm) ss.deleteSheet(rm);
  rm = ss.insertSheet(TAB.readme, 0);
  writeReadme_(rm, facts, templates);
  setupTabs();
  ss.setActiveSheet(ss.getSheetByName(TAB.archive)); ss.moveActiveSheet(ss.getSheets().length);
  ss.setActiveSheet(rm);

  var p = PropertiesService.getScriptProperties();
  ['MARITIME_KEY', 'AGENT_ID', 'AGENT_URL', 'APP_SECRET', 'OPEN_JOBS'].forEach(function (k) { p.deleteProperty(k); });
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  toast_('Migrated. Start on the README tab.');
}

function writeReadme_(sh, facts, templates) {
  var rows = [];
  var add = function (a, b, c, d) { rows.push([a || '', b || '', c || '', d || '']); };
  add('WINE CLUB OUTREACH – README');
  add('HOW TO USE', '1. Copy the SEARCH PROMPT below into your own Claude or ChatGPT (web search on). Fill in the [BRACKETS].');
  add('', '2. Copy the table it returns. On the Leads tab, click column A of the first empty row and paste (Cmd+V).');
  add('', '3. Drafts appear on each row automatically: Draft Subject/Body, plus a Follow-up. A pink company name means it is already in TRACKER or Leads.');
  add('', '4. Check the Sources links. Copy the draft into your own email, fill any [[brackets]], and send it yourself.');
  add('', '5. Set Outreach Status: "Sent request" schedules a follow-up in 7 days (orange when due). Use Wine Club ▸ Log a reply for responses.');
  add('', '6. When it is a real lead, copy columns A–J to the bottom of TRACKER (they line up).');
  add('');
  add('SEARCH PROMPT', SEARCH_PROMPT);
  add('');
  add('EVENT FACTS'); add('Placeholder', 'Value', 'Note');
  facts.forEach(function (f) { add(f[0], f[1], f[2]); });
  add('');
  add('EMAIL TEMPLATES'); add('Version', 'Use for', 'Subject', 'Body (edit freely; {{placeholders}} are filled from the Leads row)');
  templates.forEach(function (t) { add(t[0], t[1], t[2], t[3]); });
  sh.getRange(1, 1, rows.length, 4).setNumberFormat('@');   // plain text: stop Sheets turning facts into dates
  sh.getRange(1, 1, rows.length, 4).setValues(rows).setWrap(true).setVerticalAlignment('top');
  sh.setColumnWidth(1, 150); sh.setColumnWidth(2, 520); sh.setColumnWidth(3, 280); sh.setColumnWidth(4, 520);
  sh.getRange(1, 1).setFontWeight('bold').setFontSize(14);
  rows.forEach(function (r, i) {
    if (/^[A-Z][A-Z –-]{5,}$/.test(r[0]) && r[0] !== 'SIGNATURE') sh.getRange(i + 1, 1).setFontWeight('bold').setFontColor('#7B1E3A');
  });
}

// ---------------------------------------------------------------- defaults (no personal data)

var SEARCH_PROMPT = [
  'You are helping the MIT Sloan Wine Club find wine sponsors for our annual tasting on Thursday, March 4, 2027 (about 300 MIT students, Cambridge, MA). Sponsors donate wine in increments of six bottles per varietal.',
  '',
  'FIND: [NUMBER, e.g. 10] specific people to email at wine producers, US importers or distributors connected to: [REGION, VARIETAL OR THEME, e.g. "Willamette Valley Pinot Noir"].',
  'Prefer Northeast or New England sales managers, then marketing or brand managers, then business development, then owners or leadership. Prefer companies that already sell in Massachusetts.',
  'Skip these organisations, which we have already contacted: [OPTIONAL: paste names, or write "none"]',
  '',
  'RULES',
  '- Use real web search. Include a person only if you found their name and role on a real web page, and give that page\'s URL.',
  '- Email: use an address published on a web page ("Published"). If the company\'s email format is clear from other published addresses, you may build one ("Guessed"). If neither applies, skip the person.',
  '- Never invent people, emails or facts. Fewer good rows are better than many weak ones.',
  '- The company must be a producer, importer or distributor: never an association, publication, retailer or directory.',
  '',
  'OUTPUT: only one code block of tab-separated rows, one row per person, with NO header row and exactly these 16 columns in this order. If a field is unknown, leave it empty but keep its tab.',
  '1 Outreach Owner: [YOUR NAME]',
  '2 Outreach Status: No request sent',
  '3 Region: the wine region',
  '4 Entity Name: the company',
  '5 Contact First Name',
  '6 Contact Last Name',
  '7 Entity Type: Winery, Importer or Distributor',
  '8 Relationship: New lead',
  '9 Email',
  '10 Notes: leave empty',
  '11 Contact Title',
  '12 Email Confidence: Published or Guessed',
  '13 Website: the company homepage URL',
  '14 Wine / Brand to feature: one specific wine or brand of theirs',
  '15 Personal Hook: 1–2 factual sentences addressed to the recipient that show we know their wines (from your sources; no flattery, no invented experiences)',
  '16 Sources: the URL(s) where you found the person and the facts, separated by spaces'
].join('\n');

var DEFAULT_FACTS = [
  ['event_date', 'Thursday, March 4, 2027', ''],
  ['event_time', '6:00–10:00pm ET', ''],
  ['venue', 'the MIT campus in Cambridge, MA', 'Add the building once booked'],
  ['attendees', '~300 MIT students', ''],
  ['bottles_ask', 'donations in increments of six bottles per varietal', ''],
  ['sender_role', '', 'Optional: leave empty to get [[Your role]] in drafts'],
  ['last_year_detail', '', 'Optional, for renewal (C) emails; empty = [[what they poured in 2026]]']
];

var SIG = '{{sender_first}}\n\n{{sender_full}} | {{sender_role}}, MIT Sloan Wine Club\nMIT Sloan School of Management, {{sender_program}}\n{{sender_email}}';

var CTA = "I'd be happy to answer any questions over email, or to set up a quick call in the next week to explore how " +
  "we can make this evening a real showcase for {{company}}, from which wines to pour to how we feature you on the night.";

var DEFAULT_TEMPLATES = [
  ['A', 'New contact (default)', '{{wine_or_brand}} in front of 300 MIT students – March 4, 2027', [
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
  ['C', "Last year's sponsor (renewal) – set Template to C", 'Thank you, and an invitation for March 4, 2027', [
    'Hi {{first_name}},', '',
    "Thank you again for supporting the MIT Sloan Wine Club's 2026 tasting. {{last_year_detail}} was a highlight for our guests.", '',
    "I'm {{sender_first}}, {{sender_role}} of the club for 2026–27, and we would love to have {{company}} back on {{event_date}}, {{event_time}}, on {{venue}}, this year for {{attendees}}.", '',
    "This year we're offering a dedicated table to any sponsor donating 24 bottles or more; smaller donations (in six-bottle increments per varietal) are poured at a shared table. We could also feature a different part of your portfolio this year: {{portfolio_suggestion}}.", '',
    '{{closing_cta}}', '', 'With thanks,', '{{sender_block}}'].join('\n')],
  ['D', 'Follow-up (7 days, no reply) – fills the Follow-up columns', 'Re: (first email subject)', [
    'Hi {{first_name}},', '',
    "Following up in case my note got buried. We'd love to pour {{wine_or_brand}} for {{attendees}} on March 4. Even six bottles of one varietal gets you on a table, and 24 gets you your own.", '',
    'Happy to answer any questions over email, or to find 15 minutes for a call in the next week.', '',
    "If someone else on your team handles this, I'd be grateful for a pointer.", '', 'Best,', '{{sender_first}}'].join('\n')],
  ['CTA', 'Closing line used by A and C', '', CTA],
  ['SIGNATURE', 'Signature used by A and C', '', SIG]
];
