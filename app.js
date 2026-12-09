/* Yard Parts Logger – offline PWA. Data lives in IndexedDB on the phone. */
'use strict';
const VERSION = '1.0.0';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const GRADES = {A:'A - Like new | ممتاز', B:'B - Good | جيد', C:'C - Fair | مقبول', D:'D - Damaged | تالف'};
const RECEIVED = {yes:'✔ Received | استلمت', missing:'✘ Missing | مفقودة', damaged:'⚠ Damaged | تالفة'};

/* ---------- IndexedDB ---------- */
let dbp;
function db(){
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('yardlog', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('parts', {keyPath:'tag'});
      d.createObjectStore('cars', {keyPath:'id'});
      d.createObjectStore('ships', {keyPath:'id'});
      d.createObjectStore('photos');
      d.createObjectStore('meta');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn){
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store);
    let out; const r = fn(s);
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
  });
}
const all = st => tx(st, 'readonly', s => s.getAll());
const put = (st, v, k) => tx(st, 'readwrite', s => k === undefined ? s.put(v) : s.put(v, k));
const get = (st, k) => tx(st, 'readonly', s => s.get(k));
const del = (st, k) => tx(st, 'readwrite', s => s.delete(k));

/* ---------- reference data ---------- */
const S = window.SEED;
const MODELS = S.models;
const CAT = S.catalog.map(r => ({model:r[0], base:r[1], name:r[2], func:r[3], group:r[4], sub:r[5], qty:+r[6] || 1, spec:r[7]}));
const CAT_KEY = {}, CAT_BASE = {};
CAT.forEach(c => { CAT_KEY[c.model + '|' + c.base] ||= c; CAT_BASE[c.base] ||= c; });
const clean = s => String(s || '').toUpperCase().replace(/[\s\-.]/g, '');
const VER = {}; S.verified.forEach(v => VER[clean(v[0])] = v[1]);
const RULES = {}; S.rules.forEach(r => RULES[r[0] + '|' + r[1]] = r[2]);

/* ---------- state ---------- */
let cars = [], parts = [], ships = [];
const st = {car:null, grade:null, coll:true, photo:null, photoChanged:false, edit:null, pMode:'log', pCar:'ALL'};
const carById = id => cars.find(c => c.id === id);

/* Port of the Excel "Model check" formula */
function lookup(carId, raw){
  const cl = clean(raw);
  if (!cl) return null;
  const base = cl.slice(0, 5), car = carById(carId), model = car?.model || '';
  const row = CAT_KEY[model + '|' + base], any = CAT_BASE[base];
  const out = {clean:cl, base, model, row:row || null,
    name: row ? row.name : any ? any.name + ' *' : 'Not in catalog',
    func: row ? row.func : any ? any.func + ' *' : '',
    group: row ? row.group : any ? any.group : '', sub: row ? row.sub : any ? any.sub : '', qtyCar: row ? row.qty : null};
  let chk;
  const m = MODELS[model] || {codes:[], shared:[]};
  if (!car) chk = 'Select car';
  else if (RULES[car.market + '|' + base]) chk = RULES[car.market + '|' + base];
  else if (VER[cl] === model) chk = '✔ OFFICIAL MATCH – ' + model;
  else if (!row) chk = any ? '✘ WRONG CAR – ' + any.model : '✘ NOT IN CATALOG';
  else if (cl.length < 7) chk = '✔ IN CATALOG – ' + model;
  else {
    const code = cl.slice(5, 7);
    if (m.codes.includes(code)) chk = '✔ MATCHES ' + model + ' (code ' + code + ')';
    else if (m.shared.includes(code)) chk = '✔ MATCHES – shared code ' + code;
    else chk = '⚠ CODE ' + code + ' ≠ ' + m.codes.join(',');
  }
  out.check = chk;
  out.level = chk[0] === '✔' ? 'ok' : chk[0] === '✘' ? 'bad' : 'warn';
  return out;
}
const levelOf = chk => !chk ? '' : chk[0] === '✔' ? 'ok' : chk[0] === '✘' ? 'bad' : 'warn';

/* ---------- helpers ---------- */
function toast(t){ const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 2200); }
const busy = on => $('#busy').classList.toggle('on', on);
const openM = id => $('#' + id).classList.add('on');
const closeM = id => $('#' + id).classList.remove('on');
const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = iso => iso ? new Date(iso).toLocaleDateString('en-GB', {day:'2-digit', month:'short', year:'numeric'}) : '';
function carNo(id){ const m = String(id).match(/(\d+)/); return m ? m[1].padStart(2, '0') : '00'; }
function carShort(id){ return String(id).replace(/^CAR-\d+\s*/, '') || id; }
function partStatus(p){
  if (!p.collected) return ['Not taken | لم تؤخذ', 'bad'];
  if (p.received === 'yes') return ['Received | استلمت', 'ok'];
  if (p.received === 'missing') return ['Missing | مفقودة', 'bad'];
  if (p.received === 'damaged') return ['Damaged | تالفة', 'warn'];
  if (p.shipment) return [p.shipment, 'warn'];
  return ['In yard | في الساحة', ''];
}

async function loadAll(){
  [cars, parts, ships] = await Promise.all([all('cars'), all('parts'), all('ships')]);
  cars.sort((a, b) => a.id.localeCompare(b.id, undefined, {numeric:true}));
  parts.sort((a, b) => b.created.localeCompare(a.created));
  ships.sort((a, b) => b.created.localeCompare(a.created));
}

async function seed(){
  const seeded = await get('meta', 'seededCars') || [];
  for (const c of S.cars) if (!seeded.includes(c.id)) { await put('cars', c); seeded.push(c.id); }
  await put('meta', seeded, 'seededCars');
}

/* ---------- photos ---------- */
function loadImg(src){ return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
async function shrink(blob, max = 1280, q = .72){
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImg(url);
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(r, 'image/jpeg', q));
  } finally { URL.revokeObjectURL(url); }
}
async function thumbDataURL(blob, size = 240){
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImg(url);
    const s = Math.min(img.width, img.height);
    const c = document.createElement('canvas'); c.width = c.height = size;
    c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
    return c.toDataURL('image/jpeg', .7);
  } finally { URL.revokeObjectURL(url); }
}
const thumbCache = new Map();
async function thumbURL(tag){
  if (thumbCache.has(tag)) return thumbCache.get(tag);
  const b = await get('photos', tag);
  const u = b ? URL.createObjectURL(b) : null;
  thumbCache.set(tag, u); return u;
}
function dropThumb(tag){ const u = thumbCache.get(tag); if (u) URL.revokeObjectURL(u); thumbCache.delete(tag); }
async function fillThumbs(root){
  for (const el of root.querySelectorAll('[data-thumb]')) {
    const u = await thumbURL(el.dataset.thumb);
    if (u) { el.style.backgroundImage = `url("${u}")`; el.textContent = ''; }
  }
}

/* ================= LOG VIEW ================= */
function renderCarSelect(){
  const sel = $('#car');
  sel.innerHTML = cars.map(c => `<option value="${esc(c.id)}">${esc(c.id)}</option>`).join('');
  if (!carById(st.car)) st.car = cars[0]?.id || null;
  sel.value = st.car || '';
  renderCarSub();
}
function renderCarSub(){
  const c = carById(st.car);
  if (!c) { $('#carSub').textContent = ''; return; }
  const n = parts.filter(p => p.carId === c.id && p.collected).reduce((a, p) => a + p.qty, 0);
  $('#carSub').innerHTML = `${esc(c.model)} • ${esc(c.vin || '')}${c.market ? ' • ' + esc(c.market) : ''} • 📦 ${n}`;
}
function renderPD(){
  const r = lookup(st.car, $('#pn').value);
  if (!r) { $('#pd').innerHTML = '<div class="empty">—</div>'; return; }
  const got = parts.filter(p => p.carId === st.car && p.base === r.base && p.collected && p.tag !== st.edit).reduce((a, p) => a + p.qty, 0);
  const dup = parts.filter(p => p.carId === st.car && p.clean === r.clean && p.tag !== st.edit).length;
  $('#pd').innerHTML = `
    <div class="name">${esc(r.name)}</div>
    ${r.func ? `<div class="fn">${esc(r.func)}</div>` : ''}
    <div class="meta">
      <span class="chip">${esc(r.clean)}</span>
      ${r.group ? `<span class="chip">${esc(r.group)}</span>` : ''}
      ${r.sub ? `<span class="chip">${esc(r.sub)}</span>` : ''}
      ${r.qtyCar ? `<span class="chip">📦 ${got} / ${r.qtyCar}</span>` : ''}
      ${r.row?.spec ? `<span class="chip">${esc(r.row.spec)}</span>` : ''}
    </div>
    <div class="badge ${r.level}">${esc(r.check)}</div>
    ${dup ? `<div class="badge warn">⚠ Already logged ×${dup} | مسجلة مسبقاً</div>` : ''}`;
}
function setSeg(id, v){ $$(`#${id} button`).forEach(b => b.classList.toggle('on', b.dataset.v === String(v))); }
async function setPhoto(blob){
  st.photo = blob;
  const img = $('#photoImg');
  if (img.src) URL.revokeObjectURL(img.src);
  if (blob) { img.src = URL.createObjectURL(blob); img.classList.remove('hide'); $('#photoPh').classList.add('hide'); $('#photoX').classList.remove('hide'); }
  else { img.removeAttribute('src'); img.classList.add('hide'); $('#photoPh').classList.remove('hide'); $('#photoX').classList.add('hide'); }
}
function resetForm(){
  st.edit = null; st.grade = null; st.coll = true; st.photoChanged = false;
  document.body.classList.remove('editing');
  $('#pn').value = ''; $('#qty').value = 1; $('#notes').value = ''; $('#box').value = '';
  setSeg('grade', ''); setSeg('coll', '1'); setPhoto(null); renderPD();
  $('#car').disabled = false;
}
async function startEdit(tag){
  const p = parts.find(x => x.tag === tag); if (!p) return;
  st.edit = tag; st.car = p.carId; st.grade = p.grade; st.coll = p.collected; st.photoChanged = false;
  $('#car').value = p.carId; $('#car').disabled = true; renderCarSub();
  $('#pn').value = p.pn; $('#qty').value = p.qty; $('#box').value = p.box || ''; $('#notes').value = p.notes || '';
  setSeg('grade', p.grade || ''); setSeg('coll', p.collected ? '1' : '0');
  await setPhoto(await get('photos', tag) || null);
  $('#editTag').textContent = tag; document.body.classList.add('editing');
  renderPD(); show('log'); scrollTo(0, 0);
}
async function nextTag(carId){
  const key = 'seq|' + carId;
  const used = parts.filter(p => p.carId === carId).map(p => p.seq || 0);
  const n = Math.max(await get('meta', key) || 0, ...used, 0) + 1;
  await put('meta', n, key);
  return {seq:n, tag:`D${carNo(carId)}-${String(n).padStart(4, '0')}`};
}
async function save(){
  const r = lookup(st.car, $('#pn').value);
  if (!st.car) return toast('Select car | اختر السيارة');
  if (!r) { $('#pn').focus(); return toast('Part number | رقم القطعة'); }
  if (st.coll && !st.grade) return toast('Condition | الحالة');
  const now = new Date().toISOString();
  let p;
  if (st.edit) p = parts.find(x => x.tag === st.edit);
  else { const t = await nextTag(st.car); p = {tag:t.tag, seq:t.seq, carId:st.car, created:now, shipment:null, received:null, wsNote:''}; }
  Object.assign(p, {pn:$('#pn').value.trim().toUpperCase(), clean:r.clean, base:r.base, model:r.model, name:r.name, func:r.func, group:r.group,
    check:r.check, grade:st.grade || '', collected:!!st.coll, qty:Math.max(1, parseInt($('#qty').value) || 1),
    box:$('#box').value.trim(), notes:$('#notes').value.trim(), updated:now});
  if (st.photoChanged || !st.edit) {
    if (st.photo) await put('photos', st.photo, p.tag); else await del('photos', p.tag);
    dropThumb(p.tag);
  }
  p.hasPhoto = !!st.photo;
  await put('parts', p);
  await loadAll();
  const wasEdit = !!st.edit;
  if (wasEdit) { toast('✔ ' + p.tag); resetForm(); show('parts'); }
  else {
    $('#savedTag').textContent = p.tag; $('#savedName').textContent = p.name;
    openM('m-saved');
  }
  renderCarSub(); renderBadges();
}

/* barcode scanning (Android Chrome) */
let scanStream, scanTimer;
async function startScan(){
  try {
    const det = new BarcodeDetector({formats:['code_128', 'code_39', 'qr_code', 'data_matrix', 'ean_13', 'code_93', 'itf']});
    scanStream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});
    const v = $('#scanv'); v.srcObject = scanStream; await v.play(); openM('m-scan');
    const tick = async () => {
      if (!scanStream) return;
      try {
        const codes = await det.detect(v);
        const hit = codes.map(c => c.rawValue).find(x => clean(x).length >= 5);
        if (hit) { $('#pn').value = hit.trim().toUpperCase(); stopScan(); renderPD(); navigator.vibrate?.(80); return; }
      } catch {}
      scanTimer = setTimeout(tick, 250);
    };
    tick();
  } catch (e) { stopScan(); toast('Camera ✘'); }
}
function stopScan(){ clearTimeout(scanTimer); scanStream?.getTracks().forEach(t => t.stop()); scanStream = null; closeM('m-scan'); }

/* catalog browser */
function renderBrowse(){
  const c = carById(st.car); const q = $('#bSearch').value.trim().toLowerCase();
  const rows = CAT.filter(x => x.model === c?.model && (!q || (x.name + ' ' + x.base + ' ' + x.group + ' ' + x.sub).toLowerCase().includes(q))).slice(0, 150);
  $('#bList').innerHTML = rows.map(x => {
    const got = parts.filter(p => p.carId === st.car && p.base === x.base && p.collected).reduce((a, p) => a + p.qty, 0);
    return `<div class="it" data-base="${x.base}"><div class="grow" style="min-width:0"><div class="n">${esc(x.name)}</div><div class="s">${x.base} • ${esc(x.sub || x.group)}</div></div><div class="r"><span class="st ${got >= x.qty ? 'ok' : got ? 'warn' : ''}">${got}/${x.qty}</span></div></div>`;
  }).join('') || '<div class="empty">—</div>';
}

/* ================= PARTS VIEW ================= */
function renderParts(){
  const chips = [['ALL', 'All | الكل'], ...cars.map(c => [c.id, carShort(c.id) + ' ' + carNo(c.id)])];
  if (st.pMode === 'check' && st.pCar === 'ALL') st.pCar = st.car || cars[0]?.id;
  $('#pCars').innerHTML = chips.filter(c => !(st.pMode === 'check' && c[0] === 'ALL'))
    .map(([id, t]) => `<button data-id="${esc(id)}" class="${id === st.pCar ? 'on' : ''}">${esc(t)}</button>`).join('');
  const q = $('#pSearch').value.trim().toLowerCase();
  if (st.pMode === 'log') {
    const list = parts.filter(p => (st.pCar === 'ALL' || p.carId === st.pCar) && (!q || [p.tag, p.pn, p.name, p.box, p.shipment].join(' ').toLowerCase().includes(q)));
    const taken = list.filter(p => p.collected);
    const n = (f) => taken.filter(f).reduce((a, p) => a + p.qty, 0);
    $('#pSummary').innerHTML = `<div class="stats">
      <div class="stat"><b>${n(p => !p.shipment)}</b><span>In yard | في الساحة</span></div>
      <div class="stat"><b>${n(p => p.shipment && !p.received)}</b><span>Shipped | مشحونة</span></div>
      <div class="stat"><b>${n(p => p.received === 'yes')}</b><span>Received | استلمت</span></div></div>`;
    $('#pList').innerHTML = list.map(p => {
      const [s, cls] = partStatus(p);
      return `<div class="it" data-tag="${esc(p.tag)}"><div class="thumb" ${p.hasPhoto ? `data-thumb="${esc(p.tag)}"` : ''}>⚙</div>
        <div class="grow" style="min-width:0"><div class="t">${esc(p.tag)}</div><div class="n">${esc(p.name)}</div>
        <div class="s">${esc(p.pn)} • ${p.grade || '–'} • ×${p.qty}${p.box ? ' • ' + esc(p.box) : ''}</div></div>
        <div class="r"><span class="st ${cls}">${esc(s)}</span><div class="s" style="margin-top:4px">${esc(carShort(p.carId))}</div></div></div>`;
    }).join('') || '<div class="empty">—</div>';
    fillThumbs($('#pList'));
  } else {
    const c = carById(st.pCar);
    const rows = CAT.filter(x => x.model === c?.model);
    const got = {}; parts.filter(p => p.carId === c?.id && p.collected).forEach(p => got[p.base] = (got[p.base] || 0) + p.qty);
    const done = rows.filter(x => (got[x.base] || 0) >= x.qty).length, part = rows.filter(x => got[x.base] && got[x.base] < x.qty).length;
    $('#pSummary').innerHTML = `<div class="stats">
      <div class="stat"><b>${done}</b><span>Complete | مكتمل</span></div>
      <div class="stat"><b>${part}</b><span>Partial | جزئي</span></div>
      <div class="stat"><b>${rows.length - done - part}</b><span>Open | متبقي</span></div></div>
      <div class="prog"><i style="width:${rows.length ? (done / rows.length * 100).toFixed(1) : 0}%"></i></div>`;
    let html = '', g = '';
    rows.filter(x => !q || (x.name + ' ' + x.base + ' ' + x.group).toLowerCase().includes(q)).forEach(x => {
      if (x.group !== g) { g = x.group; html += `<div class="grp">${esc(g)}</div>`; }
      const n = got[x.base] || 0;
      html += `<div class="it"><div class="grow" style="min-width:0"><div class="n">${esc(x.name)}</div><div class="s">${x.base} • ${esc(x.sub)}</div></div>
        <div class="r"><span class="st ${n >= x.qty ? 'ok' : n ? 'warn' : ''}">${n >= x.qty ? '✔' : n ? '◐' : '☐'} ${n}/${x.qty}</span></div></div>`;
    });
    $('#pList').innerHTML = html ? `<div class="ck">${html}</div>` : '<div class="empty">—</div>';
  }
}

/* ================= SHIP VIEW ================= */
const readyParts = () => parts.filter(p => p.collected && !p.shipment);
const shipSel = new Set();
function renderBadges(){
  const n = readyParts().length;
  $('#readyCnt').textContent = n; $('#readyCnt').classList.toggle('hide', !n);
}
function nextShipNo(){
  const n = Math.max(0, ...ships.map(s => parseInt(String(s.id).replace(/\D/g, '')) || 0)) + 1;
  return 'SHP-' + String(n).padStart(3, '0');
}
function renderShip(){
  const ready = readyParts();
  const byCar = {};
  ready.forEach(p => (byCar[p.carId] ||= []).push(p));
  for (const id of [...shipSel]) if (!byCar[id]) shipSel.delete(id);
  if (!renderShip.init) { Object.keys(byCar).forEach(id => shipSel.add(id)); renderShip.init = true; }
  $('#readyList').innerHTML = Object.keys(byCar).sort().map(id => {
    const ps = byCar[id];
    return `<label class="it" style="cursor:pointer"><input type="checkbox" data-car="${esc(id)}" ${shipSel.has(id) ? 'checked' : ''} style="width:22px;height:22px;flex:none">
      <div class="grow"><div class="n">${esc(id)}</div><div class="s">${ps.length} items • ${ps.reduce((a, p) => a + p.qty, 0)} pcs</div></div></label>`;
  }).join('') || '<div class="empty">—</div>';
  $('#readyList').classList.add('list');
  if (!$('#shipNo').value || ships.some(s => s.id === $('#shipNo').value)) $('#shipNo').value = nextShipNo();
  $('#createShip').disabled = !ready.some(p => shipSel.has(p.carId));
  $('#shipList').innerHTML = ships.map(s => {
    const ps = parts.filter(p => p.shipment === s.id);
    const rec = ps.filter(p => p.received === 'yes').length, miss = ps.filter(p => p.received === 'missing' || p.received === 'damaged').length;
    return `<div class="it" data-ship="${esc(s.id)}"><div class="thumb">⇪</div><div class="grow">
      <div class="t">${esc(s.id)}</div><div class="s">${fmtDate(s.created)} • ${ps.length} items • ${esc((s.cars || []).map(carShort).join(', '))}</div>
      <div class="s">${rec ? `<span class="st ok">✔ ${rec}</span> ` : ''}${miss ? `<span class="st bad">✘ ${miss}</span> ` : ''}${!rec && !miss ? '<span class="st warn">⏳</span>' : ''}</div>
      <div class="acts"><button class="btn sm" data-act="share">↗ Share | مشاركة</button><button class="btn sm" data-act="xlsx">Excel</button><button class="btn sm" data-act="pdf">PDF</button><button class="btn sm danger" data-act="undo">↶</button></div>
    </div></div>`;
  }).join('') || '';
  $('#shipList').classList.toggle('hide', !ships.length);
}
async function createShipment(){
  const id = $('#shipNo').value.trim().toUpperCase();
  if (!id) return;
  if (ships.some(s => s.id === id)) return toast('✘ ' + id);
  const ps = readyParts().filter(p => shipSel.has(p.carId));
  if (!ps.length) return;
  const s = {id, created:new Date().toISOString(), cars:[...new Set(ps.map(p => p.carId))].sort()};
  await put('ships', s);
  for (const p of ps) { p.shipment = id; await put('parts', p); }
  await loadAll(); renderShip(); renderBadges();
  await shareShipment(id);
}
async function undoShipment(id){
  if (!confirm(`↶ ${id} ?`)) return;
  for (const p of parts.filter(p => p.shipment === id)) { p.shipment = null; p.received = null; p.wsNote = ''; await put('parts', p); }
  await del('ships', id); renderShip.init = false; await loadAll(); renderShip(); renderBadges();
}

/* ---------- Excel export ---------- */
const NAVY = 'FF0B2A5B', YEL = 'FFFFF4C2', GREY = 'FFF2F4F8';
function styleHead(row, fill = NAVY){
  row.eachCell(c => { c.font = {bold:true, color:{argb:'FFFFFFFF'}}; c.fill = {type:'pattern', pattern:'solid', fgColor:{argb:fill}}; c.alignment = {vertical:'middle', horizontal:'center', wrapText:true}; c.border = {bottom:{style:'thin', color:{argb:'FF8899BB'}}}; });
  row.height = 34;
}
async function buildExcel(shipId){
  const s = ships.find(x => x.id === shipId);
  const ps = parts.filter(p => p.shipment === shipId).sort((a, b) => a.tag.localeCompare(b.tag));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Yard Parts Logger'; wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  /* Shipment sheet */
  const ws = wb.addWorksheet('Shipment', {views:[{state:'frozen', ySplit:4}], properties:{tabColor:{argb:NAVY}}});
  const cols = [['#',5],['Tag | الرقم',12],['Car | السيارة',18],['Model | الموديل',17],['Part no. | رقم القطعة',16],['Base',8],['Part name | اسم القطعة',34],['Group | المجموعة',15],['Fit check | المطابقة',30],['Condition | الحالة',17],['Qty | الكمية',7],['Box | الصندوق',10],['Yard notes | ملاحظات',22],['Photo | صورة',13],['Received? | الاستلام',20],['Workshop notes | ملاحظات الورشة',28]];
  ws.columns = cols.map(([, w]) => ({width:w}));
  ws.mergeCells('A1:P1');
  ws.getCell('A1').value = `SHIPMENT ${s.id}  |  شحنة  —  ${fmtDate(s.created)}  —  UAE ➜ Sudan`;
  ws.getCell('A1').font = {bold:true, size:15, color:{argb:'FFFFFFFF'}};
  ws.getCell('A1').fill = {type:'pattern', pattern:'solid', fgColor:{argb:NAVY}};
  ws.getRow(1).height = 30;
  const last = 4 + ps.length;
  ws.getCell('A2').value = 'Items | قطع'; ws.getCell('C2').value = ps.length;
  ws.getCell('D2').value = 'Pieces | عدد'; ws.getCell('E2').value = {formula:`SUM(K5:K${last})`, result:ps.reduce((a, p) => a + p.qty, 0)};
  ws.getCell('G2').value = 'Received | استلمت'; ws.getCell('H2').value = {formula:`COUNTIF(O5:O${last},"✔*")`, result:0};
  ws.getCell('I2').value = 'Missing / damaged | مفقودة / تالفة'; ws.getCell('J2').value = {formula:`COUNTIF(O5:O${last},"✘*")+COUNTIF(O5:O${last},"⚠*")`, result:0};
  ws.getCell('L2').value = 'Not checked | لم تفحص'; ws.getCell('N2').value = {formula:`COUNTBLANK(O5:O${last})`, result:ps.length};
  ws.getRow(2).font = {bold:true}; ws.getRow(2).height = 22;
  const hr = ws.getRow(4); hr.values = cols.map(c => c[0]); styleHead(hr);
  ['O4', 'P4'].forEach(a => ws.getCell(a).fill = {type:'pattern', pattern:'solid', fgColor:{argb:'FFB8860B'}});
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i], r = ws.getRow(5 + i);
    r.values = [i + 1, p.tag, p.carId, p.model, p.pn, p.base, p.name, p.group, p.check, GRADES[p.grade] || '', p.qty, p.box, p.notes, '', p.received ? RECEIVED[p.received] : null, p.wsNote || null];
    r.height = p.hasPhoto ? 62 : 22;
    r.alignment = {vertical:'middle', wrapText:true};
    r.getCell(2).font = {bold:true, color:{argb:NAVY}};
    const lv = levelOf(p.check);
    r.getCell(9).font = {bold:true, color:{argb:lv === 'ok' ? 'FF1D8A4E' : lv === 'bad' ? 'FFC0322B' : 'FFB26A00'}};
    [15, 16].forEach(c => { r.getCell(c).fill = {type:'pattern', pattern:'solid', fgColor:{argb:YEL}}; r.getCell(c).border = {top:{style:'hair'}, bottom:{style:'hair'}, left:{style:'hair'}, right:{style:'hair'}}; });
    r.getCell(15).dataValidation = {type:'list', allowBlank:true, formulae:[`"${Object.values(RECEIVED).join(',')}"`]};
    if (p.hasPhoto) {
      const b = await get('photos', p.tag);
      if (b) {
        const id = wb.addImage({base64:await thumbDataURL(b, 160), extension:'jpeg'});
        ws.addImage(id, {tl:{col:13.08, row:4 + i + 0.06}, ext:{width:78, height:78}, editAs:'oneCell'});
      }
    }
    if (i % 2) for (let c = 1; c <= 14; c++) r.getCell(c).fill = {type:'pattern', pattern:'solid', fgColor:{argb:GREY}};
  }
  ws.autoFilter = {from:'A4', to:`P${Math.max(5, last)}`};
  ws.addConditionalFormatting({ref:`O5:O${Math.max(5, last)}`, rules:[
    {type:'containsText', operator:'containsText', text:'✔', style:{fill:{type:'pattern', pattern:'solid', bgColor:{argb:'FFC9EED8'}}, font:{color:{argb:'FF1D6B3E'}, bold:true}}},
    {type:'containsText', operator:'containsText', text:'✘', style:{fill:{type:'pattern', pattern:'solid', bgColor:{argb:'FFF8C9C6'}}, font:{color:{argb:'FF9C1F19'}, bold:true}}},
    {type:'containsText', operator:'containsText', text:'⚠', style:{fill:{type:'pattern', pattern:'solid', bgColor:{argb:'FFFFE2A8'}}, font:{color:{argb:'FF8A5200'}, bold:true}}}]});
  ws.pageSetup = {orientation:'landscape', fitToPage:true, fitToWidth:1, fitToHeight:0, paperSize:9};

  /* Matching sheet */
  const wm = wb.addWorksheet('Matching', {views:[{state:'frozen', ySplit:5}], properties:{tabColor:{argb:'FF1D8A4E'}}});
  const mc = [['Car | السيارة',18],['Base',8],['Part name | اسم القطعة',36],['Group | المجموعة',16],['Qty / car | العدد',9],['Sent before | أرسلت سابقاً',11],['In yard | في الساحة',10],['This shipment | هذه الشحنة',11],['Received | استلمت',10],['Status | الحالة',30]];
  wm.columns = mc.map(([, w]) => ({width:w}));
  wm.mergeCells('A1:J1');
  wm.getCell('A1').value = `MATCHING ${s.id}  |  المطابقة — full parts list vs sent vs received`;
  wm.getCell('A1').font = {bold:true, size:14, color:{argb:'FFFFFFFF'}};
  wm.getCell('A1').fill = {type:'pattern', pattern:'solid', fgColor:{argb:'FF1D8A4E'}};
  wm.getRow(1).height = 28;
  const STAT = {rec:'✔ Received | استلمت', wait:'⏳ Awaiting check | بانتظار الفحص', miss:'✘ Missing | ناقصة', before:'↺ Sent earlier | أرسلت سابقاً', yard:'▣ In yard | في الساحة', none:'☐ Not sent | لم ترسل'};
  const rows = [];
  for (const carId of s.cars) {
    const car = carById(carId) || {model:ps.find(p => p.carId === carId)?.model};
    const cat = CAT.filter(x => x.model === car.model);
    const extra = ps.filter(p => p.carId === carId && !cat.some(x => x.base === p.base));
    const lines = [...cat.map(x => ({base:x.base, name:x.name, group:x.group, qty:x.qty})),
      ...[...new Map(extra.map(p => [p.base, {base:p.base, name:p.name, group:p.group || '—', qty:null}])).values()]];
    for (const x of lines) {
      const mine = parts.filter(p => p.carId === carId && p.base === x.base && p.collected);
      rows.push({carId, ...x,
        before: mine.filter(p => p.shipment && p.shipment !== s.id && ships.find(z => z.id === p.shipment)?.created < s.created).reduce((a, p) => a + p.qty, 0),
        yard: mine.filter(p => !p.shipment).reduce((a, p) => a + p.qty, 0),
        thisQ: mine.filter(p => p.shipment === s.id).reduce((a, p) => a + p.qty, 0)});
    }
  }
  const mLast = 5 + rows.length;
  wm.getCell('A2').value = 'Received | استلمت'; wm.getCell('B2').value = {formula:`COUNTIF(J6:J${mLast},"✔*")`};
  wm.getCell('C2').value = 'Awaiting check | بانتظار الفحص'; wm.getCell('D2').value = {formula:`COUNTIF(J6:J${mLast},"⏳*")`};
  wm.getCell('E2').value = 'Missing | ناقصة'; wm.getCell('F2').value = {formula:`COUNTIF(J6:J${mLast},"✘*")`};
  wm.getCell('A3').value = 'In yard | في الساحة'; wm.getCell('B3').value = {formula:`COUNTIF(J6:J${mLast},"▣*")`};
  wm.getCell('C3').value = 'Sent earlier | أرسلت سابقاً'; wm.getCell('D3').value = {formula:`COUNTIF(J6:J${mLast},"↺*")`};
  wm.getCell('E3').value = 'Not sent | لم ترسل'; wm.getCell('F3').value = {formula:`COUNTIF(J6:J${mLast},"☐*")`};
  [2, 3].forEach(n => { wm.getRow(n).font = {bold:true}; });
  const mh = wm.getRow(5); mh.values = mc.map(c => c[0]); styleHead(mh, 'FF1D8A4E');
  rows.forEach((x, i) => {
    const n = 6 + i, r = wm.getRow(n);
    const crit = `Shipment!$C$5:$C$${last},$A${n},Shipment!$F$5:$F$${last},$B${n}`;
    const recQ = ps.filter(p => p.carId === x.carId && p.base === x.base && p.received === 'yes').reduce((a, p) => a + p.qty, 0);
    const pend = ps.filter(p => p.carId === x.carId && p.base === x.base && !p.received).length;
    const res = x.thisQ === 0 ? (x.before > 0 ? STAT.before : x.yard > 0 ? STAT.yard : STAT.none) : recQ >= x.thisQ ? STAT.rec : pend ? STAT.wait : STAT.miss;
    r.values = [x.carId, x.base, x.name, x.group, x.qty, x.before, x.yard,
      {formula:`SUMIFS(Shipment!$K$5:$K$${last},${crit})`, result:x.thisQ},
      {formula:`SUMIFS(Shipment!$K$5:$K$${last},${crit},Shipment!$O$5:$O$${last},"✔*")`, result:recQ},
      {formula:`IF(H${n}=0,IF(F${n}>0,"${STAT.before}",IF(G${n}>0,"${STAT.yard}","${STAT.none}")),IF(I${n}>=H${n},"${STAT.rec}",IF(COUNTIFS(${crit},Shipment!$O$5:$O$${last},"")>0,"${STAT.wait}","${STAT.miss}")))`, result:res}];
    r.alignment = {vertical:'middle'};
    if (x.thisQ) r.getCell(8).font = {bold:true};
  });
  wm.autoFilter = {from:'A5', to:`J${Math.max(6, mLast)}`};
  const cf = (t, bg, fg) => ({type:'containsText', operator:'containsText', text:t, style:{fill:{type:'pattern', pattern:'solid', bgColor:{argb:bg}}, font:{color:{argb:fg}, bold:true}}});
  wm.addConditionalFormatting({ref:`J6:J${Math.max(6, mLast)}`, rules:[cf('✔', 'FFC9EED8', 'FF1D6B3E'), cf('✘', 'FFF8C9C6', 'FF9C1F19'), cf('⏳', 'FFFFE2A8', 'FF8A5200'), cf('▣', 'FFDCE6F7', 'FF0B2A5B'), cf('↺', 'FFE9E4F7', 'FF4B3B8F')]});

  /* Cars sheet */
  const wc = wb.addWorksheet('Cars');
  wc.columns = [{header:'Car ID | السيارة', width:20}, {header:'Model', width:18}, {header:'VIN', width:22}, {header:'Year', width:8}, {header:'Market', width:9}, {header:'Colour | اللون', width:22}, {header:'Interior', width:18}, {header:'Engine no.', width:16}, {header:'Items in shipment', width:12}];
  styleHead(wc.getRow(1));
  s.cars.forEach(id => { const c = carById(id) || {id}; wc.addRow([c.id, c.model, c.vin, c.year, c.market, c.ext, c.int, c.engine, ps.filter(p => p.carId === id).length]); });

  const buf = await wb.xlsx.writeBuffer();
  return new File([buf], `${s.id}_Shipment.xlsx`, {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}

/* ---------- PDF packing list (drawn on canvas so Arabic renders correctly) ---------- */
async function buildPDF(shipId){
  const s = ships.find(x => x.id === shipId);
  const ps = parts.filter(p => p.shipment === shipId).sort((a, b) => a.tag.localeCompare(b.tag));
  const W = 1240, H = 1754, M = 60, ROW = 86, HEAD = 250, PER = Math.floor((H - HEAD - 110) / ROW);
  const pages = Math.max(1, Math.ceil(ps.length / PER));
  const {jsPDF} = window.jspdf;
  const pdf = new jsPDF({unit:'pt', format:'a4', compress:true});
  const F = '"Segoe UI","Noto Sans Arabic",Tahoma,Arial,sans-serif';
  const cols = [['#',50],['Tag | الرقم',150],['Car | السيارة',150],['Part no. | الرقم',170],['Part name | اسم القطعة',300],['Cond. | حالة',70],['Qty',60],['Photo',100],['✓',70]];
  const imgs = {};
  for (const p of ps) if (p.hasPhoto) { const b = await get('photos', p.tag); if (b) imgs[p.tag] = await loadImg(await thumbDataURL(b, 160)); }
  const fit = (ctx, t, w) => { t = String(t ?? ''); if (ctx.measureText(t).width <= w) return t; while (t.length && ctx.measureText(t + '…').width > w) t = t.slice(0, -1); return t + '…'; };
  for (let pg = 0; pg < pages; pg++) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#0b2a5b'; x.fillRect(0, 0, W, 150);
    x.fillStyle = '#fff'; x.font = `700 44px ${F}`; x.fillText(`PACKING LIST  ${s.id}`, M, 72);
    x.font = `500 28px ${F}`; x.fillText(`${fmtDate(s.created)}  •  UAE ➜ Sudan`, M, 120);
    x.textAlign = 'right'; x.font = `700 36px ${F}`; x.fillText('قائمة التعبئة', W - M, 72); x.textAlign = 'left';
    x.fillStyle = '#1b2533'; x.font = `600 24px ${F}`;
    x.fillText(`Items: ${ps.length}     Pieces: ${ps.reduce((a, p) => a + p.qty, 0)}     Cars: ${s.cars.map(carShort).join(', ')}`, M, 196);
    let y = HEAD - 30, cx = M;
    x.fillStyle = '#e7ecf4'; x.fillRect(M, y - 4, W - 2 * M, 44);
    x.fillStyle = '#0b2a5b'; x.font = `700 20px ${F}`;
    cols.forEach(([t, w]) => { x.fillText(fit(x, t, w - 10), cx + 6, y + 26); cx += w; });
    y += 44;
    ps.slice(pg * PER, (pg + 1) * PER).forEach((p, i) => {
      const n = pg * PER + i;
      if (n % 2) { x.fillStyle = '#f6f8fb'; x.fillRect(M, y, W - 2 * M, ROW); }
      x.fillStyle = '#1b2533'; let cx = M; const ty = y + ROW / 2 + 8;
      const vals = [n + 1, p.tag, carShort(p.carId), p.pn, p.name, p.grade, p.qty];
      vals.forEach((v, k) => {
        x.font = k === 1 ? `700 21px ${F}` : `400 20px ${F}`;
        x.fillStyle = k === 1 ? '#0b2a5b' : '#1b2533';
        x.fillText(fit(x, v, cols[k][1] - 12), cx + 6, ty); cx += cols[k][1];
      });
      if (p.box || p.notes) { x.font = `400 16px ${F}`; x.fillStyle = '#6b7686'; x.fillText(fit(x, [p.box && 'Box ' + p.box, p.notes].filter(Boolean).join(' • '), cols[4][1] - 12), M + 520 + 6, ty + 24); }
      if (imgs[p.tag]) x.drawImage(imgs[p.tag], cx + 10, y + 5, ROW - 10, ROW - 10);
      cx += cols[7][1];
      x.strokeStyle = '#0b2a5b'; x.lineWidth = 2.5; x.strokeRect(cx + 18, y + ROW / 2 - 17, 34, 34);
      x.strokeStyle = '#dfe4ec'; x.lineWidth = 1; x.beginPath(); x.moveTo(M, y + ROW); x.lineTo(W - M, y + ROW); x.stroke();
      y += ROW;
    });
    x.fillStyle = '#6b7686'; x.font = `400 18px ${F}`;
    x.fillText('Sent by | المرسل', M, H - 50); x.fillText('Received by | المستلم', M + 480, H - 50);
    x.strokeStyle = '#9aa4b2'; x.beginPath(); x.moveTo(M + 200, H - 48); x.lineTo(M + 440, H - 48); x.moveTo(M + 720, H - 48); x.lineTo(M + 960, H - 48); x.stroke();
    x.textAlign = 'right'; x.fillText(`${pg + 1} / ${pages}`, W - M, H - 50); x.textAlign = 'left';
    if (pg) pdf.addPage();
    pdf.addImage(c.toDataURL('image/jpeg', .82), 'JPEG', 0, 0, 595.28, 841.89);
  }
  return new File([pdf.output('blob')], `${s.id}_PackingList.pdf`, {type:'application/pdf'});
}

function download(file){
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const libs = {};
function lib(src){ return libs[src] ||= new Promise((res, rej) => { const e = document.createElement('script'); e.src = src; e.onload = res; e.onerror = () => { delete libs[src]; rej(new Error('offline: ' + src)); }; document.head.appendChild(e); }); }
const loadLibs = () => Promise.all([lib('vendor/exceljs.min.js'), lib('vendor/jspdf.umd.min.js')]);
async function shareShipment(id, which = 'both'){
  busy(true);
  try {
    await loadLibs();
    const files = [];
    if (which !== 'pdf') files.push(await buildExcel(id));
    if (which !== 'xlsx') files.push(await buildPDF(id));
    busy(false);
    if (which === 'both' && navigator.canShare?.({files})) {
      try { await navigator.share({files, title:id}); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    files.forEach(download);
  } catch (e) { console.error(e); busy(false); toast('✘ ' + e.message); }
}

/* ---------- import the workshop's filled-in Excel ---------- */
async function importWorkshop(file){
  busy(true);
  try {
    await loadLibs();
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
    const ws = wb.getWorksheet('Shipment'); if (!ws) throw new Error('Shipment sheet');
    let n = 0;
    const txt = v => v && typeof v === 'object' ? (v.result ?? v.richText?.map(r => r.text).join('') ?? '') : (v ?? '');
    for (let r = 5; r <= ws.rowCount; r++) {
      const tag = String(txt(ws.getCell(r, 2).value)).trim(); const p = parts.find(x => x.tag === tag);
      if (!p) continue;
      const v = String(txt(ws.getCell(r, 15).value)).trim();
      p.received = v.startsWith('✔') ? 'yes' : v.startsWith('✘') ? 'missing' : v.startsWith('⚠') ? 'damaged' : null;
      p.wsNote = String(txt(ws.getCell(r, 16).value)).trim();
      await put('parts', p); n++;
    }
    await loadAll(); renderShip(); toast(`✔ ${n}`);
  } catch (e) { toast('✘ ' + e.message); }
  busy(false);
}

/* ---------- backup / restore ---------- */
const b64 = blob => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
async function backup(){
  busy(true);
  const photos = {};
  for (const p of parts) if (p.hasPhoto) { const b = await get('photos', p.tag); if (b) photos[p.tag] = await b64(b); }
  const meta = {}; const d = await db();
  await new Promise(res => { const t = d.transaction('meta'); const s = t.objectStore('meta'); s.openCursor().onsuccess = e => { const c = e.target.result; if (c) { meta[c.key] = c.value; c.continue(); } }; t.oncomplete = res; });
  const data = {app:'yard-parts-logger', version:VERSION, at:new Date().toISOString(), cars, parts, ships, meta, photos};
  busy(false);
  const f = new File([JSON.stringify(data)], `YardParts_Backup_${today()}.json`, {type:'application/json'});
  if (navigator.canShare?.({files:[f]})) { try { await navigator.share({files:[f]}); return; } catch (e) { if (e.name === 'AbortError') return; } }
  download(f);
  await put('meta', new Date().toISOString(), 'lastBackup');
}
async function restore(file){
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== 'yard-parts-logger') throw new Error('file');
    if (!confirm(`↺ ${d.parts.length} parts, ${d.ships.length} shipments?`)) return;
    busy(true);
    for (const c of d.cars) await put('cars', c);
    for (const p of d.parts) await put('parts', p);
    for (const s of d.ships) await put('ships', s);
    for (const [k, v] of Object.entries(d.meta || {})) if (k.startsWith('seq|')) await put('meta', Math.max(v, await get('meta', k) || 0), k);
    for (const [t, u] of Object.entries(d.photos || {})) { await put('photos', await (await fetch(u)).blob(), t); dropThumb(t); }
    await loadAll(); renderAll(); toast('✔');
  } catch (e) { toast('✘ ' + e.message); }
  busy(false);
}

/* ---------- cars ---------- */
function renderCars(){
  $('#carList').innerHTML = cars.map(c => `<div class="it"><div class="grow"><div class="n">${esc(c.id)}</div><div class="s">${esc(c.model)} • ${esc(c.vin || '')} • ${esc(c.market || '')}</div></div><span class="st">${parts.filter(p => p.carId === c.id).length}</span></div>`).join('');
  $('#ncModel').innerHTML = Object.keys(MODELS).map(m => `<option>${esc(m)}</option>`).join('');
  const n = Math.max(0, ...cars.map(c => parseInt(carNo(c.id)))) + 1;
  $('#ncId').placeholder = `CAR-${String(n).padStart(2, '0')} ${($('#ncModel').value || '').split(' ')[0]}`;
}
async function addCar(){
  const id = ($('#ncId').value.trim() || $('#ncId').placeholder).toUpperCase();
  if (carById(id)) return toast('✘ ' + id);
  await put('cars', {id, model:$('#ncModel').value, vin:$('#ncVin').value.trim().toUpperCase(), year:$('#ncYear').value.trim(), market:$('#ncMarket').value, ext:$('#ncColor').value.trim()});
  ['#ncId', '#ncVin', '#ncYear', '#ncColor'].forEach(s => $(s).value = '');
  await loadAll(); st.car = id; renderAll(); closeM('m-cars'); toast('✔ ' + id);
}

/* ---------- navigation ---------- */
function show(v){
  $$('.view').forEach(e => e.classList.toggle('on', e.id === 'v-' + v));
  $$('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === 'parts') renderParts();
  if (v === 'ship') renderShip();
  scrollTo(0, 0);
}
function renderAll(){ renderCarSelect(); renderPD(); renderBadges(); if ($('#v-parts').classList.contains('on')) renderParts(); if ($('#v-ship').classList.contains('on')) renderShip(); }

/* ---------- wiring ---------- */
function wire(){
  $$('nav button').forEach(b => b.onclick = () => show(b.dataset.v));
  $('#car').onchange = e => { st.car = e.target.value; localStorage.lastCar = st.car; renderCarSub(); renderPD(); };
  $('#pn').oninput = renderPD;
  $('#pn').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
  $$('#grade button').forEach(b => b.onclick = () => { st.grade = b.dataset.v; setSeg('grade', st.grade); });
  $$('#coll button').forEach(b => b.onclick = () => { st.coll = b.dataset.v === '1'; setSeg('coll', b.dataset.v); });
  $('#qm').onclick = () => $('#qty').value = Math.max(1, (+$('#qty').value || 1) - 1);
  $('#qp').onclick = () => $('#qty').value = (+$('#qty').value || 0) + 1;
  $('#photoIn').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; busy(true); try { await setPhoto(await shrink(f)); st.photoChanged = true; } catch { toast('✘ photo'); } busy(false); };
  $('#photoX').onclick = e => { e.preventDefault(); setPhoto(null); st.photoChanged = true; };
  $('#saveBtn').onclick = save;
  $('#nextBtn').onclick = () => { closeM('m-saved'); const box = $('#box').value; resetForm(); $('#box').value = box; $('#pn').focus(); };
  $('#cancelEdit').onclick = () => { resetForm(); show('parts'); };
  $('#delBtn').onclick = async () => {
    const p = parts.find(x => x.tag === st.edit); if (!p) return;
    if (p.shipment) return toast('✘ ' + p.shipment);
    if (!confirm(`Delete | حذف ${p.tag}?`)) return;
    await del('parts', p.tag); await del('photos', p.tag); dropThumb(p.tag);
    await loadAll(); resetForm(); renderAll(); show('parts');
  };
  if ('BarcodeDetector' in window) $('#scanBtn').onclick = startScan; else $('#scanBtn').classList.add('hide');
  $('#browseBtn').onclick = () => { $('#bSearch').value = ''; renderBrowse(); openM('m-browse'); };
  $('#bSearch').oninput = renderBrowse;
  $('#bList').onclick = e => { const it = e.target.closest('[data-base]'); if (!it) return; $('#pn').value = it.dataset.base; closeM('m-browse'); renderPD(); };
  $$('[data-close]').forEach(b => b.onclick = () => { const m = b.closest('.modal'); if (m.id === 'm-scan') stopScan(); m.classList.remove('on'); });
  $$('.modal').forEach(m => m.onclick = e => { if (e.target === m && m.id !== 'm-saved') { if (m.id === 'm-scan') stopScan(); m.classList.remove('on'); } });

  $('#pCars').onclick = e => { const b = e.target.closest('button'); if (!b) return; st.pCar = b.dataset.id; renderParts(); };
  $$('#pMode button').forEach(b => b.onclick = () => { st.pMode = b.dataset.v; setSeg('pMode', st.pMode); renderParts(); });
  $('#pSearch').oninput = renderParts;
  $('#pList').onclick = e => { const it = e.target.closest('[data-tag]'); if (it) startEdit(it.dataset.tag); };

  $('#readyList').onchange = e => { const c = e.target.dataset.car; if (!c) return; e.target.checked ? shipSel.add(c) : shipSel.delete(c); renderShip(); };
  $('#createShip').onclick = createShipment;
  $('#shipList').onclick = e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const id = b.closest('[data-ship]').dataset.ship, a = b.dataset.act;
    if (a === 'undo') undoShipment(id); else shareShipment(id, a === 'share' ? 'both' : a);
  };

  $('#menuBtn').onclick = () => openM('m-menu');
  $('#mCars').onclick = () => { closeM('m-menu'); renderCars(); openM('m-cars'); };
  $('#ncModel').onchange = renderCars;
  $('#ncSave').onclick = addCar;
  $('#mBackup').onclick = () => { closeM('m-menu'); backup(); };
  $('#mRestore').onclick = () => $('#restoreIn').click();
  $('#restoreIn').onchange = e => { const f = e.target.files[0]; e.target.value = ''; closeM('m-menu'); if (f) restore(f); };
  $('#mImport').onclick = () => $('#importIn').click();
  $('#importIn').onchange = e => { const f = e.target.files[0]; e.target.value = ''; closeM('m-menu'); if (f) importWorkshop(f); };
  $('#verTxt').textContent = 'v' + VERSION;
}

(async function init(){
  wire();
  await seed();
  await loadAll();
  st.car = carById(localStorage.lastCar) ? localStorage.lastCar : cars[0]?.id;
  resetForm(); renderAll();
  navigator.storage?.persist?.();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
  setTimeout(() => loadLibs().catch(() => {}), 1500);
})();
