/**
 * Yard – Google Drive sync
 * Paste this whole file into a new Google Apps Script project, change PASSWORD,
 * then Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 * It creates a Google Sheet "Yard Data" and a Drive folder "Yard Photos" in your Drive.
 */
const PASSWORD = 'change-me';   // <-- type your own password here, keep the quotes

const LOG_HEAD = ['Time', 'Phone', 'Kind', 'ID', 'Action', 'Data'];
const VIEWS = {
  part: {sheet: 'Parts', head: ['Tag', 'Car', 'Model', 'Part no.', 'Part name', 'Group', 'Fit check', 'Condition', 'Qty', 'Collected', 'Box', 'Notes', 'Shipment', 'Received', 'Photo', 'Updated', 'Phone'],
    row: (d, ph) => [d.tag, d.carId, d.model, d.pn, d.name, d.group, d.check, d.grade, d.qty, d.collected ? 'Yes' : 'No', d.box, d.notes, d.shipment || '', d.received || '', d.hasPhoto ? 'Yes' : '', d.updated, ph]},
  car: {sheet: 'Cars', head: ['Car ID', 'Make', 'Model', 'Year', 'VIN', 'Market', 'Colour', 'Updated', 'Phone'],
    row: (d, ph) => [d.id, d.make || '', d.model, d.year || '', d.vin || '', d.market || '', d.ext || '', d.updated || '', ph]},
  ship: {sheet: 'Shipments', head: ['Shipment', 'Created', 'Cars', 'Parts', 'Updated', 'Phone'],
    row: (d, ph) => [d.id, d.created || '', (d.cars || []).join(', '), (d.tags || []).length, d.updated || '', ph]}
};

function doGet() {
  return ContentService.createTextOutput('Yard sync is running. Paste this page address into the Yard app: Menu > Settings > Sync.');
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (x) { return out({ok: false, error: 'bad request'}); }
  if (String(req.key) !== String(PASSWORD)) return out({ok: false, error: 'wrong password'});
  try {
    switch (req.action) {
      case 'ping': return out(ping(req));
      case 'push': return out(locked(() => push(req)));
      case 'pull': return out(pull(req));
      case 'photoUp': return out(locked(() => photoUp(req)));
      case 'photoGet': return out(photoGet(req));
    }
    return out({ok: false, error: 'unknown action'});
  } catch (x) {
    return out({ok: false, error: String(x && x.message || x)});
  }
}

function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function locked(fn) { const l = LockService.getScriptLock(); l.waitLock(30000); try { return fn(); } finally { l.releaseLock(); } }
function props() { return PropertiesService.getScriptProperties(); }

function book() {
  const p = props(); let id = p.getProperty('sheetId'), ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (x) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('Yard Data');
    p.setProperty('sheetId', ss.getId());
    const log = ss.getSheets()[0]; log.setName('Log'); log.getRange('A:F').setNumberFormat('@'); log.appendRow(LOG_HEAD); log.setFrozenRows(1);
    Object.values(VIEWS).forEach(v => { const s = ss.insertSheet(v.sheet); s.getRange('A:Z').setNumberFormat('@'); s.appendRow(v.head); s.setFrozenRows(1); s.getRange(1, 1, 1, v.head.length).setFontWeight('bold'); });
    log.getRange(1, 1, 1, LOG_HEAD.length).setFontWeight('bold');
  }
  return ss;
}

function folder() {
  const p = props(); const id = p.getProperty('folderId');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (x) {} }
  const f = DriveApp.createFolder('Yard Photos'); p.setProperty('folderId', f.getId()); return f;
}

function ping(req) {
  const p = props(); const devs = JSON.parse(p.getProperty('devices') || '{}');
  const taken = Object.keys(devs).some(k => k !== req.device && devs[k] === req.letter);
  if (!taken && req.device && req.letter) { devs[req.device] = req.letter; p.setProperty('devices', JSON.stringify(devs)); }
  const ss = book(); folder();
  return {ok: true, taken: taken, sheet: ss.getUrl(), used: Object.keys(devs).filter(k => k !== req.device).map(k => devs[k])};
}

function push(req) {
  const ss = book(), log = ss.getSheetByName('Log'), evs = req.events || [];
  if (!evs.length) return {ok: true, n: 0};
  const rows = evs.map(e => [e.ts, req.device + '|' + (req.letter || ''), e.kind, e.id, e.op, JSON.stringify(e.data || null)]);
  log.getRange(log.getLastRow() + 1, 1, rows.length, LOG_HEAD.length).setValues(rows);
  evs.forEach(e => { try { updateView(ss, e, req.letter || ''); } catch (x) {} });
  return {ok: true, n: rows.length};
}

function updateView(ss, e, phone) {
  const v = VIEWS[e.kind]; if (!v) return;
  const s = ss.getSheetByName(v.sheet);
  const hit = s.getRange('A:A').createTextFinder(String(e.id)).matchEntireCell(true).findNext();
  if (e.op === 'del') {
    if (hit && hit.getRow() > 1) s.deleteRow(hit.getRow());
    if (e.kind === 'part') trashPhoto(e.id + '.jpg');
    return;
  }
  const row = v.row(e.data || {}, phone);
  if (hit && hit.getRow() > 1) s.getRange(hit.getRow(), 1, 1, row.length).setValues([row]);
  else s.appendRow(row);
}

function pull(req) {
  const log = book().getSheetByName('Log');
  const total = Math.max(0, log.getLastRow() - 1), since = Math.max(0, Number(req.since) || 0);
  const n = Math.min(400, total - since);
  if (n <= 0) return {ok: true, rows: [], next: total, more: false};
  const vals = log.getRange(2 + since, 1, n, LOG_HEAD.length).getValues();
  const rows = vals.map(r => ({ts: r[0], device: String(r[1]).split('|')[0], kind: r[2], id: String(r[3]), op: r[4], data: r[5] ? JSON.parse(r[5]) : null}));
  return {ok: true, rows: rows, next: since + n, more: since + n < total};
}

function trashPhoto(name) { const it = folder().getFilesByName(name); while (it.hasNext()) it.next().setTrashed(true); }

function photoUp(req) {
  const name = String(req.name); trashPhoto(name);
  const blob = Utilities.newBlob(Utilities.base64Decode(req.b64), req.mime || 'image/jpeg', name);
  const f = folder().createFile(blob);
  if (!/^car_/.test(name)) {
    const s = book().getSheetByName('Parts'), tag = name.replace(/\.jpg$/, '');
    const hit = s.getRange('A:A').createTextFinder(tag).matchEntireCell(true).findNext();
    if (hit && hit.getRow() > 1) s.getRange(hit.getRow(), 15).setFormula('=HYPERLINK("' + f.getUrl() + '","Photo")');
  }
  return {ok: true, id: f.getId()};
}

function photoGet(req) {
  const it = folder().getFilesByName(String(req.name));
  if (!it.hasNext()) return {ok: true, missing: true};
  const b = it.next().getBlob();
  return {ok: true, mime: b.getContentType(), b64: Utilities.base64Encode(b.getBytes())};
}
