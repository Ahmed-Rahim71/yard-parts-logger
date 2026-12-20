/* Yard Parts Logger – offline PWA. Data lives in IndexedDB on the phone. */
'use strict';
const VERSION = '3.12.1';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const ic = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${(window.ICONS || {})[n] || ''}</svg>`;
function hydrate(root = document){
  root.querySelectorAll('i[data-ic]').forEach(e => {
    const t = document.createElement('template'); t.innerHTML = ic(e.dataset.ic);
    const svg = t.content.firstChild;
    if (e.className) svg.classList.add(...e.className.split(' ').filter(Boolean));
    if (e.getAttribute('style')) svg.setAttribute('style', e.getAttribute('style'));
    e.replaceWith(svg);
  });
}
/* ---------- language (English / Arabic) ---------- */
let LANG = localStorage.lang === 'ar' ? 'ar' : 'en';
const AR = /[؀-ۿ]/;
function splitBi(t){
  for (const sep of [' | ', ' / ']) {
    const i = t.indexOf(sep);
    if (i > 0 && !AR.test(t.slice(0, i)) && AR.test(t.slice(i))) return [t.slice(0, i), t.slice(i + sep.length)];
  }
  return null;
}
const pick = t => { const p = splitBi(String(t)); return p ? p[LANG === 'ar' ? 1 : 0] : t; };
function renderBi(el){
  const [en, ar] = el.__pair, a = LANG === 'ar' ? [ar, en] : [en, ar];
  el.innerHTML = `<span class="l1">${a[0]}</span>`;
}
function localizeNode(n){
  if (n.nodeType === 1 && (n.classList?.contains('stk') || n.classList?.contains('dual')) && !n.__pair) {
    const p = splitBi(n.textContent.trim());
    if (p) { n.__pair = p; n.dataset.bi = '1'; renderBi(n); return; }
  }
  if (n.nodeType === 1 && n.__pair) return;
  if (n.nodeType === 3) {
    if (!n.__bi) { const raw = n.nodeValue, m = raw.match(/^(\s*)([\s\S]*?)(\s*)$/), p = splitBi(m[2]); n.__bi = p ? [m[1], p, m[3]] : 0; }
    if (n.__bi) { const [a, p, b] = n.__bi; const v = a + p[LANG === 'ar' ? 1 : 0] + b; if (n.nodeValue !== v) n.nodeValue = v; }
    return;
  }
  if (n.nodeType !== 1 || n.tagName === 'SCRIPT' || n.tagName === 'STYLE') return;
  for (const at of ['placeholder', 'aria-label', 'title']) {
    if (!n.hasAttribute(at) || (at === 'placeholder' && n.hasAttribute('data-keep'))) continue;
    const k = '__bi_' + at;
    if (n[k] === undefined) n[k] = splitBi(n.getAttribute(at)) || 0;
    if (n[k]) n.setAttribute(at, n[k][LANG === 'ar' ? 1 : 0]);
  }
  n.childNodes.forEach(localizeNode);
}
function setLang(l){
  LANG = l; localStorage.lang = l;
  document.documentElement.lang = l; document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
  try { if (cars.length && $('#pd')) renderAll(); } catch {}
  document.querySelectorAll('[data-bi]').forEach(e => e.__pair && renderBi(e));
  localizeNode(document.body); localizeNode(document.head.querySelector('title'));
  if (typeof st !== 'undefined' && $('#gradeTxt')) { setSeg('grade', st.grade); setSeg('coll', st.coll ? '1' : '0'); }
}
new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(localizeNode))).observe(document.documentElement, {childList:true, subtree:true});
const CFG = Object.assign({grade:'', reqGrade:true, keepBox:true, vibe:true, shipPfx:'SHP-'}, (() => { try { return JSON.parse(localStorage.cfg || '{}'); } catch { return {}; } })());
const saveCfg = () => localStorage.cfg = JSON.stringify(CFG);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const GRADES = {A:'A - Like new | ممتاز', B:'B - Good | جيد', C:'C - Fair | مقبول', D:'D - Damaged | تالف'};
const GRADE_UI = {A:'A – Like new | A – ممتاز', B:'B – Good | B – جيد', C:'C – Fair | C – مقبول', D:'D – Damaged | D – تالف'};
const RECEIVED = {yes:'✔ Received | استلمت', missing:'✘ Missing | مفقودة', damaged:'⚠ Damaged | تالفة'};

/* ---------- IndexedDB ---------- */
let dbp;
function db(){
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('yardlog', 3);
    r.onupgradeneeded = () => {
      const d = r.result, mk = (n, o) => { if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, o); };
      mk('parts', {keyPath:'tag'}); mk('cars', {keyPath:'id'}); mk('ships', {keyPath:'id'}); mk('photos'); mk('meta'); mk('outbox', {autoIncrement:true}); mk('catalogs', {keyPath:'model'});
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
const putRaw = (st, v, k) => tx(st, 'readwrite', s => k === undefined ? s.put(v) : s.put(v, k));
const get = (st, k) => tx(st, 'readonly', s => s.get(k));
const delRaw = (st, k) => tx(st, 'readwrite', s => s.delete(k));
/* every local change to cars, parts and shipments is also queued for Google Drive sync */
const SYNCED = {parts:'part', cars:'car', ships:'ship', catalogs:'catalog'};
async function put(st, v, k){
  if (SYNCED[st]) v.updated = new Date().toISOString();
  await putRaw(st, v, k);
  if (!SYNC.on()) return;
  if (st === 'catalogs') { for (const e of catalogEvents(v)) await SYNC.queue(e); return; }
  if (SYNCED[st]) await SYNC.queue({kind:SYNCED[st], id:v.tag || v.id, op:'put', data:v, ts:v.updated});
  else if (st === 'photos') await SYNC.queue({kind:'photo', id:k, op:'up', ts:new Date().toISOString()});
}
async function del(st, k){
  await delRaw(st, k);
  if (!SYNCED[st]) return;
  const ts = new Date().toISOString();
  await putRaw('meta', ts, 'tomb|' + SYNCED[st] + '|' + k);
  if (SYNC.on()) await SYNC.queue({kind:SYNCED[st], id:k, op:'del', data:null, ts});
}

/* ---------- reference data ---------- */
const S = window.SEED;
const MODELS = S.models;
const CAT = S.catalog.map(r => ({model:r[0], base:r[1], name:r[2], func:r[3], group:r[4], sub:r[5], qty:+r[6] || 1, spec:r[7], source:r[8] || ''}));
const CAT_KEY = {}, CAT_BASE = {};
CAT.forEach(c => { CAT_KEY[c.model + '|' + c.base] ||= c; CAT_BASE[c.base] ||= c; });
const clean = s => String(s || '').toUpperCase().replace(/[\s\-.]/g, '');
const VER = {}; S.verified.forEach(v => VER[clean(v[0])] = v[1]);
const BASE_CAT = CAT.slice(), BASE_MODELS = Object.keys(MODELS), BASE_VER = {...VER};
let CATS = [];
function applyCatalogs(list){
  CATS = list;
  for (const k of Object.keys(MODELS)) if (!BASE_MODELS.includes(k)) delete MODELS[k];
  CAT.length = 0; CAT.push(...BASE_CAT);
  for (const k of Object.keys(VER)) delete VER[k]; Object.assign(VER, BASE_VER);
  for (const c of list) {
    MODELS[c.model] = {desc:c.desc || '', codes:c.codes || [], shared:c.shared || [], imported:true, body:c.body || ''};
    for (const r of c.rows) CAT.push({model:c.model, base:r[0], name:r[1], func:r[2] || '', group:r[3] || 'OTHER', sub:r[4] || '', qty:+r[5] || 1, spec:r[6] || '', source:r[7] || ''});
    for (const pn of c.ver || []) VER[clean(pn)] = c.model;
  }
  for (const k of Object.keys(CAT_KEY)) delete CAT_KEY[k];
  for (const k of Object.keys(CAT_BASE)) delete CAT_BASE[k];
  CAT.forEach(x => { CAT_KEY[x.model + '|' + x.base] ||= x; CAT_BASE[x.base] ||= x; });
}
const RULES = {}; S.rules.forEach(r => RULES[r[0] + '|' + r[1]] = r[2]);

/* ---------- car pictures (supplied by the owner) ---------- */
const CAR_IMGS = {'GENESIS DH 2015':'img/genesis.webp', 'CRETA GS 2016':'img/creta.webp', 'TUCSON NX4 2022':'img/tucson.webp'};

/* ---------- state ---------- */
let cars = [], parts = [], ships = [];
const st = {car:null, grade:null, coll:true, photo:null, photoChanged:false, edit:null, pMode:'log', pCar:'ALL'};
const carById = id => cars.find(c => c.id === id);

/* Port of the Excel "Model check" formula */
function lookup(carId, raw){
  const cl = clean(raw);
  if (!cl) return null;
  const car = carById(carId), model = car?.model || '';
  if (car && !MODELS[model]) return {clean:cl, base:cl, model:carLabel(car), row:null, nocat:true, name:'', func:'', group:'', sub:'', qtyCar:null,
    check:'No catalog for this car – type the part name | لا يوجد كتالوج لهذه السيارة – اكتب اسم القطعة', level:'info'};
  const base = cl.slice(0, 5);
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
  else if (cl.length < 7 || !m.codes.length) chk = '✔ IN CATALOG – ' + model;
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
function toast(t){ const e = $('#toast'); e.textContent = pick(t); e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 2200); }
const busy = on => $('#busy').classList.toggle('on', on);
const openM = id => $('#' + id).classList.add('on');
const closeM = id => $('#' + id).classList.remove('on');
const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = iso => iso ? new Date(iso).toLocaleDateString('en-GB', {day:'2-digit', month:'short', year:'numeric'}) : '';
function carNo(id){ const m = String(id).match(/(\d+)/); return m ? m[1].padStart(2, '0') : '00'; }
function carLabel(c){ if (MODELS[c.model]) return c.model; return [c.make, c.model !== c.make ? c.model : '', c.year && !String(c.model).includes(c.year) ? c.year : ''].filter(Boolean).join(' '); }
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
  let cl; [cars, parts, ships, cl] = await Promise.all([all('cars'), all('parts'), all('ships'), all('catalogs')]);
  applyCatalogs(cl.sort((a, b) => a.model.localeCompare(b.model)));
  cars.sort((a, b) => a.id.localeCompare(b.id, undefined, {numeric:true}));
  parts.sort((a, b) => b.created.localeCompare(a.created));
  ships.sort((a, b) => b.created.localeCompare(a.created));
}

async function seed(){
  const seeded = await get('meta', 'seededCars') || [];
  for (const c of S.cars) if (!seeded.includes(c.id)) { await putRaw('cars', c); seeded.push(c.id); }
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
    if (u) { el.style.backgroundImage = `url("${u}")`; el.innerHTML = ''; }
  }
}

/* ================= LOG VIEW ================= */
const carPhotoURL = {}, carOwn = {};
function tryImg(u){ return new Promise(r => { if (!u) return r(false); const i = new Image(); i.onload = () => r(true); i.onerror = () => r(false); i.src = u; }); }
async function resolveCarImg(c){
  if (!c) return '';
  if (c.id in carPhotoURL) return carPhotoURL[c.id];
  const own = await get('photos', 'car|' + c.id);
  let u = '';
  if (own) u = URL.createObjectURL(own);
  else u = CAR_IMGS[c.model] || Object.entries(CAR_IMGS).find(([m]) => m.split(' ')[0] === String(c.model).split(' ')[0])?.[1] || (/GENESIS|SONATA|ELANTRA|ACCENT|AZERA|CERATO|OPTIMA|K5|CAMRY|COROLLA|SEDAN/i.test(c.model) || MODELS[c.model]?.body === 'sedan' ? 'img/sedan.svg' : 'img/suv.svg');
  carOwn[c.id] = !!own;
  return carPhotoURL[c.id] = u;
}
const bg = u => u ? `style="background-image:url('${u}')"` : '';
function carAt(off){ const i = cars.findIndex(c => c.id === st.car); return cars[(i + off + cars.length * 3) % cars.length]; }
async function renderCarCard(){
  if (!carById(st.car)) st.car = cars[0]?.id || null;
  const c = carById(st.car);
  const pending = cars.filter(x => !(x.id in carPhotoURL));
  const show = cars.length >= 3 ? [carAt(-1), c, carAt(1)] : cars.length === 2 ? [null, c, carAt(1)] : [null, c, null];
  $('#carStrip').innerHTML = show.map((x, k) => {
    if (!x) return '<span></span>';
    const u = carPhotoURL[x.id];
    return `<button class="vcard glass pressable ${k === 1 ? 'sel selected' : ''}" data-car="${esc(x.id)}" aria-pressed="${k === 1}">
      <span class="chk">${ic('check')}</span>
      <div class="vimg ${carOwn[x.id] ? 'own' : ''}" ${bg(u)}></div>
      <div class="vname">${esc(MODELS[x.model] ? String(x.model).split(' ')[0] : (x.model || x.make || carShort(x.id)))}</div><div class="vno">CAR-${esc(carNo(x.id))}</div></button>`;
  }).join('');
  $('#carPrev').disabled = $('#carNext').disabled = cars.length < 2;
  const el = $('#carCard');
  if (!c) { el.innerHTML = `<span class="icontile">${ic('car-front')}</span><span class="grow"><b>+ Car | سيارة</b></span>`; }
  else {
    const n = parts.filter(p => p.carId === c.id && p.collected).reduce((a, p) => a + p.qty, 0);
    el.innerHTML = `<span class="icontile tap" data-cinfo="1" role="button" aria-label="${pick('Car details | تفاصيل السيارة')}">${ic('info')}</span><span class="sepv"></span>
      <span class="grow" style="min-width:0"><b><bdi>${esc(c.id)}</bdi></b>
      <span class="vmeta"><bdi>${esc(carLabel(c))}</bdi></span>${c.vin ? `<span class="vmeta vin"><bdi>${esc(c.vin)}</bdi></span>` : ''}</span>
      <span class="vcount"><b>${n}</b><small>${pick('Parts | قطع')}</small></span>`;
  }
  if (pending.length) { for (const x of pending) await resolveCarImg(x); renderCarCard(); }
}
const renderCarSelect = renderCarCard, renderCarSub = renderCarCard;
async function renderCarPick(){
  for (const c of cars) await resolveCarImg(c);
  $('#carPick').innerHTML = cars.map(c => {
    const n = parts.filter(p => p.carId === c.id && p.collected).length;
    return `<div class="it ${c.id === st.car ? 'on' : ''}" data-car="${esc(c.id)}"><div class="cimg ${carOwn[c.id] ? 'own' : ''}" ${bg(carPhotoURL[c.id])}></div>
      <div class="grow" style="min-width:0"><div class="n">${esc(c.id)}</div><div class="s">${esc(c.model)}</div><div class="s ltr">${esc(c.vin || '')}</div></div>
      <div class="r"><span class="st">${n}</span></div></div>`;
  }).join('');
}
const PD_ROWS = [['tag','Part name','اسم القطعة','name'],['gear','Function','الوظيفة','func'],['layers','Group','المجموعة','group'],['hierarchy','Sub-group','المجموعة الفرعية','sub'],
  ['car-front','Qty per car','الكمية لكل سيارة','qty'],['clipboard','Car spec','مواصفات السيارة','spec'],['grid','No. pattern','نمط الرقم','pattern'],['database','Source','المصدر','source']];
function renderPD(){
  const r = lookup(st.car, $('#pn').value);
  const v = {};
  if (r) {
    const got = parts.filter(p => p.carId === st.car && p.base === r.base && p.collected && p.tag !== st.edit).reduce((a, p) => a + p.qty, 0);
    const codes = (MODELS[r.model] || {}).codes || [];
    Object.assign(v, {name:r.name, func:r.func, group:r.group, sub:r.sub,
      qty: r.qtyCar ? (got ? `${r.qtyCar} · logged ${got} | ${r.qtyCar} · مسجلة ${got}` : String(r.qtyCar)) : '',
      spec: r.row?.spec || '', pattern: r.row && codes[0] ? `${r.base}-${codes[0]}xxx` : '', source: r.row?.source || ''});
  }
  const panel = $('#pd').closest('.panel');
  panel.classList.toggle('nocat', !!r?.nocat || (!r && st.car && !MODELS[carById(st.car)?.model]));
  $('#pnameWrap').classList.toggle('hide', !(r && !r.row));
  $('#pd').innerHTML = PD_ROWS.map(([i, en, ar, k]) => `<div class="mcell ${v[k] ? 'has' : ''}"><span class="icontile">${ic(i)}</span><span class="stk">${LANG === 'ar' ? ar : en}</span><span class="mv ${v[k] ? '' : 'none'}">${esc(v[k] || '—')}</span></div>`).join('');
  if (!r) { $('#fit').innerHTML = ''; return; }
  const dup = parts.filter(p => p.carId === st.car && p.clean === r.clean && p.tag !== st.edit).length;
  const icn = {ok:'shield-check', warn:'triangle-alert', bad:'circle-x'}[r.level];
  if (r.nocat) { $('#fit').innerHTML = `<div class="fit info">${ic('info')}<span>${esc(pick(r.check))}</span></div>` +
    (dup ? `<div class="fit warn">${ic('triangle-alert')}<span>Already logged ×${dup} | مسجلة مسبقاً</span></div>` : ''); return; }
  $('#fit').innerHTML = `<div class="fit ${r.level}">${ic(icn)}<span>${esc(fitText(r.check))}</span></div>` +
    (dup ? `<div class="fit warn">${ic('triangle-alert')}<span>Already logged ×${dup} | مسجلة مسبقاً</span></div>` : '');
}
const FIT_AR = [[/^OFFICIAL MATCH/, 'مطابقة رسمية'], [/^IN CATALOG/, 'موجودة في الكتالوج'], [/^WRONG CAR/, 'سيارة خاطئة'], [/^NOT IN CATALOG/, 'غير موجودة في الكتالوج'],
  [/^MATCHES – shared code/, 'مطابقة – رمز مشترك'], [/^MATCHES/, 'مطابقة'], [/^CODE/, 'الرمز'], [/^Select car/, 'اختر السيارة']];
function fitText(chk){
  let t = String(chk).replace(/^[✔✘⚠]\s*/, '');
  if (LANG === 'ar') for (const [re, ar] of FIT_AR) if (re.test(t)) { t = t.replace(re, ar).replace('(code', '(الرمز'); break; }
  return t;
}
function setSeg(id, v){
  if (id === 'grade') { $('#gradeSel').value = v || ''; $('#gradeTxt').textContent = v ? pick(GRADE_UI[v]) : ''; $('#gradeTxt').classList.toggle('none', !v); return; }
  if (id === 'coll') { const on = String(v) === '1'; $('#collSw').setAttribute('aria-checked', on); $('#collTxt').textContent = pick(on ? 'Yes | نعم' : 'No | لا'); $('#collTxt').style.color = on ? '' : '#ffb3ad'; return; }
  $$(`#${id} button`).forEach(b => {
    const on = b.dataset.v === String(v); b.classList.toggle('on', on);
    if (id === 'coll') { const sv = b.querySelector('svg'); if (sv) { const t = document.createElement('template'); t.innerHTML = ic(on ? 'circle-check' : 'circle'); sv.replaceWith(t.content.firstChild); } }
  });
}
async function setPhoto(blob){
  st.photo = blob;
  const img = $('#photoImg');
  if (img.src) URL.revokeObjectURL(img.src);
  const icn = $('#photoBox > svg');
  if (blob) { img.src = URL.createObjectURL(blob); img.classList.remove('hide'); icn?.classList.add('hide'); $('#photoX').classList.remove('hide'); }
  else { img.removeAttribute('src'); img.classList.add('hide'); icn?.classList.remove('hide'); $('#photoX').classList.add('hide'); }
}
function resetForm(){
  st.edit = null; st.grade = null; st.coll = true; st.photoChanged = false;
  document.body.classList.remove('editing');
  $('#pn').value = ''; $('#pname').value = ''; $('#qty').value = 1; $('#notes').value = ''; $('#box').value = '';
  st.grade = CFG.grade || null; setSeg('grade', CFG.grade || ''); setSeg('coll', '1'); setPhoto(null); renderPD();
}
async function startEdit(tag){
  const p = parts.find(x => x.tag === tag); if (!p) return;
  st.edit = tag; st.car = p.carId; st.grade = p.grade; st.coll = p.collected; st.photoChanged = false;
  renderCarCard();
  $('#pn').value = p.pn; $('#pname').value = p.name || ''; $('#qty').value = p.qty; $('#box').value = p.box || ''; $('#notes').value = p.notes || '';
  setSeg('grade', p.grade || ''); setSeg('coll', p.collected ? '1' : '0');
  await setPhoto(await get('photos', tag) || null);
  $('#editTag').textContent = tag; document.body.classList.add('editing');
  renderPD(); show('log'); scrollTo(0, 0);
}
async function nextTag(carId){
  const L = SYNC.on() ? SYNC.cfg().letter : '';
  const key = 'seq|' + carId + (L ? '|' + L : ''), pre = `D${carNo(carId)}-${L}`;
  const used = parts.filter(p => p.carId === carId && p.tag.startsWith(pre) && /^\d+$/.test(p.tag.slice(pre.length))).map(p => p.seq || 0);
  let n = Math.max(await get('meta', key) || 0, ...used, 0) + 1;
  while (parts.some(p => p.tag === pre + String(n).padStart(4, '0'))) n++;
  await putRaw('meta', n, key);
  return {seq:n, tag:pre + String(n).padStart(4, '0')};
}
async function save(){
  if (st.saving) return;
  st.saving = true; $('#saveBtn').disabled = true;
  try { await doSave(); } catch (e) { console.error(e); toast('✘ ' + e.message); }
  finally { st.saving = false; $('#saveBtn').disabled = false; }
}
async function doSave(){
  const r = lookup(st.car, $('#pn').value);
  if (!st.car) return toast('Select car | اختر السيارة');
  if (!r) { $('#pn').focus(); return toast('Part number | رقم القطعة'); }
  if (st.coll && !st.grade && CFG.reqGrade) return toast('Condition | الحالة');
  const typed = $('#pname').value.trim();
  if (r.nocat && !typed) { $('#pname').focus(); return toast('Part name | اسم القطعة'); }
  const now = new Date().toISOString();
  let p;
  if (st.edit) p = parts.find(x => x.tag === st.edit);
  else { const t = await nextTag(st.car); p = {tag:t.tag, seq:t.seq, carId:st.car, created:now, shipment:null, received:null, wsNote:''}; }
  Object.assign(p, {pn:$('#pn').value.trim().toUpperCase(), clean:r.clean, base:r.base, model:r.model, name:(!r.row && typed) ? typed : (r.name || typed || r.clean), func:r.func, group:r.group,
    check:r.nocat ? 'No catalog | بدون كتالوج' : r.check, grade:st.grade || '', collected:!!st.coll, qty:Math.max(1, parseInt($('#qty').value) || 1),
    box:$('#box').value.trim(), notes:$('#notes').value.trim(), updated:now});
  if (st.photoChanged || !st.edit) {
    if (st.photo) await put('photos', st.photo, p.tag); else await del('photos', p.tag);
    dropThumb(p.tag);
  }
  if (st.photoChanged || !st.edit) p.photoVer = st.photo ? Date.now() : 0;
  p.hasPhoto = !!st.photo;
  await put('parts', p);
  await loadAll();
  const wasEdit = !!st.edit;
  if (wasEdit) { toast('✔ ' + p.tag); resetForm(); show('parts'); }
  else {
    $('#savedTag').textContent = p.tag; $('#savedName').textContent = p.name;
    openM('m-saved'); if (CFG.vibe) navigator.vibrate?.(60);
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

/* ---------- read the part number from a label photo (offline OCR) ---------- */
const OCR = {img:null, file:null, worker:null, busy:false};
function openOcr(){
  $('#ocrStart').classList.remove('hide'); $('#ocrStage').classList.add('hide');
  $('#ocrLive').classList.toggle('hide', !('BarcodeDetector' in window));
  $('#ocrUse').setAttribute('aria-checked', !st.photo);
  openM('m-ocr'); ocrWorker().catch(() => {});
}
function ocrWorker(){
  return OCR.worker ||= (async () => {
    await lib('vendor/ocr/tesseract.min.js');
    const abs = p => new URL(p, location.href).href;
    const w = await Tesseract.createWorker('eng', 1, {workerPath:abs('vendor/ocr/worker.min.js'), corePath:abs('vendor/ocr/'), langPath:abs('vendor/ocr'), gzip:true, workerBlobURL:false});
    await w.setParameters({tessedit_char_whitelist:'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. ', tessedit_pageseg_mode:'6'});
    return w;
  })().catch(e => { OCR.worker = null; throw e; });
}
async function ocrLoad(f){
  const url = URL.createObjectURL(f), img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  OCR.img = img; OCR.file = f;
  const cv = $('#ocrCv'), k = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
  cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  $('#ocrStart').classList.add('hide'); $('#ocrStage').classList.remove('hide'); $('#ocrDot').classList.add('hide');
  $('#ocrRes').innerHTML = ''; $('#ocrHint').textContent = pick('Tap on the part number in the photo | اضغط على رقم القطعة في الصورة');
}
const OCR_FIX = {O:'0', Q:'0', D:'0', I:'1', L:'1', Z:'2', S:'5', G:'6', B:'8', T:'7'};
const OCR_ALT = {'8':'B', B:'8', '0':'O', '5':'S', S:'5', '1':'I', '2':'Z', '6':'G', G:'6'};
function ocrCandidates(text){
  const t = text.toUpperCase().replace(/[^0-9A-Z\-. \n]/g, ' ');
  const out = [];
  for (const m of t.matchAll(/([0-9A-Z]{5})\s?[-.]?\s?([0-9A-Z]{5})/g)) {
    const base = m[1].split('').map(c => OCR_FIX[c] || c).join('');
    if (!/^\d{5}$/.test(base)) continue;
    let tail = m[2]; if (!/\d/.test(tail)) continue;
    out.push(base + '-' + tail);
  }
  return out;
}
function ocrValidate(pn){   // try 8/B-type swaps on the model-code letters; prefer a known catalog code
  const [base, tail] = pn.split('-'), car = carById(st.car), m = MODELS[car?.model] || {codes:[], shared:[]};
  const allCodes = new Set(Object.values(MODELS).flatMap(x => [...(x.codes || []), ...(x.shared || [])]));
  const vars = new Set([tail]);
  for (const v of [...vars]) for (let i = 0; i < 2; i++) if (OCR_ALT[v[i]]) vars.add(v.slice(0, i) + OCR_ALT[v[i]] + v.slice(i + 1));
  for (const v of [...vars]) for (let i = 0; i < 2; i++) if (OCR_ALT[v[i]]) vars.add(v.slice(0, i) + OCR_ALT[v[i]] + v.slice(i + 1));
  const score = v => (VER[base + v] ? 8 : 0) + ([...m.codes, ...m.shared].includes(v.slice(0, 2)) ? 4 : 0) + (allCodes.has(v.slice(0, 2)) ? 2 : 0) + (CAT_BASE[base] ? 1 : 0) + (v === tail ? .5 : 0) + (/^\d+$/.test(v) ? 0 : .2) - (/[OIZ]/.test(v.slice(2)) ? 3 : 0);
  const best = [...vars].map(v => ({pn:base + '-' + v, s:score(v)})).sort((x, y) => y.s - x.s)[0];
  return best;
}
function ocrCrop(cx, cy, side, ang){
  const img = OCR.img, S = 1000, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  g.translate(S / 2, S / 2); g.rotate(ang * Math.PI / 180); const k = S / side;
  g.drawImage(img, cx - side / 2, cy - side / 2, side, side, -S / 2, -S / 2, side * k, side * k);
  const d = g.getImageData(0, 0, S, S), p = d.data; let lo = 255, hi = 0;
  for (let i = 0; i < p.length; i += 4) { const y = (p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10; p[i] = y; if (y < lo) lo = y; if (y > hi) hi = y; }
  const r = 255 / Math.max(1, hi - lo);
  for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = (p[i] - lo) * r;
  g.setTransform(1, 0, 0, 1, 0, 0); g.putImageData(d, 0, 0); return c;
}
const LABEL_WORDS = 'ASSY ASSEMBLY PWR POWER SEAT SWITCH LH RH FR RR FRONT REAR UPPER LOWER INNER OUTER CENTER SIDE MODULE UNIT SENSOR LAMP HEAD TAIL MIRROR DOOR HANDLE MOTOR ACTUATOR CONTROL PANEL COVER BRACKET HARNESS WIRING RELAY ECU AMP SPEAKER AIRBAG BELT PUMP VALVE HOSE PIPE FILTER RADIATOR FAN CONDENSER COMPRESSOR ALTERNATOR STARTER INJECTOR COIL IGNITION THROTTLE BODY GRILLE BUMPER FENDER HOOD GLASS WINDOW REGULATOR WIPER WASHER HEATER HEATED BLOWER CLIMATE AUDIO NAVIGATION CAMERA ANTENNA KEY LOCK LATCH STRIKER HINGE GARNISH MOULDING TRIM CONSOLE CLUSTER METER STEERING WHEEL COLUMN KNUCKLE ARM LINK STRUT SHOCK ABSORBER SPRING CALIPER DISC PAD BRAKE MASTER CYLINDER BOOSTER ABS TANK FUEL CAP MOUNTING ENGINE TRANSAXLE GEAR SHAFT DRIVE ELECTRIC VENT MEMORY IMS BCM SJB TPMS OUTSIDE INSIDE ROOM MAP OVERHEAD SUNROOF CURTAIN CUSHION BACK HEADREST RECLINER TRACK LUMBAR MULTIFUNCTION COMBINATION HAZARD SIGNAL TURN FOG PARKING ASSIST ULTRASONIC RAIN AUTO LIGHT LEVELING ADJUSTER HORN BUZZER SMART RECEIVER BLOCK JUNCTION BOX FUSE AIR CONDITIONER DUCT PLATE SUPPORT HOLDER CASE TRAY GUIDE CABLE WIRE CONNECTOR KIT SET LEVER KNOB DIAL BUTTON INDICATOR DISPLAY MONITOR'.split(' ');
let LBL_VOCAB = null;
function lblVocab(){
  if (LBL_VOCAB) return LBL_VOCAB;
  const s = new Set(LABEL_WORDS);
  for (const r of CAT) for (const w of String(r.name).toUpperCase().split(/[^A-Z]+/)) if (w.length >= 2 && w.length <= 14) s.add(w);
  return LBL_VOCAB = s;
}
function edDist(a, b){
  const d = Array.from({length:a.length + 1}, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function fixWord(t){
  const V = lblVocab(); if (V.has(t)) return t;
  if (t.length < 2) return '';
  const max = t.length >= 6 ? 2 : 1; let best = '', bd = 9;
  for (const w of V) { if (Math.abs(w.length - t.length) > max) continue; const d = edDist(t, w) - (w.length > t.length ? .3 : 0); if (d < bd) { bd = d; best = w; } }
  return bd <= max ? best : '';
}
function nameFromLines(lines, pn){
  const digits = pn.slice(0, 5);
  let i = lines.findIndex(l => { const c = l.replace(/[^0-9A-Z]/g, ''); return c.includes(digits) || c.includes(digits.slice(1)) || c.includes(digits.slice(0, 4)); });
  const tryLine = l => {
    const toks = l.toUpperCase().split(/[\s\-,.\/()]+/).filter(Boolean);
    const fixed = toks.map((t, k) => k === 0 && t.length <= 3 ? (LABEL_WORDS.includes(t) && !/^(LH|RH)$/.test(t) ? t : '') : fixWord(t)), good = fixed.filter(Boolean);
    if (!fixed[0] && toks[0]?.length <= 3) toks.shift();
    return {name:good.join(' '), score:good.length - (toks.length - good.length) * .5, n:good.length};
  };
  const cands = (i >= 0 ? [lines[i + 1], lines[i + 2]] : lines).filter(Boolean).map(tryLine).filter(x => x.n >= 2 && !/^LOT\b/.test(x.name));
  return cands.sort((x, y) => y.score - x.score)[0] || null;
}
async function ocrName(cx, cy, hit){
  const w = await ocrWorker();
  await w.setParameters({tessedit_char_whitelist:'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-.,/() '});
  let best = null;
  try {
    for (const d of [0, 5, -5, 10, -10, 15, -15]) {
      const { data } = await w.recognize(ocrCrop(cx, cy, hit.side, hit.a + d));
      const r = nameFromLines(data.text.split('\n').map(s => s.trim()).filter(Boolean), hit.pn);
      if (r && (!best || r.score > best.score)) best = r;
      if (best && best.score >= 4) break;
    }
  } finally { await w.setParameters({tessedit_char_whitelist:'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. '}); }
  return best?.name || '';
}
async function ocrTap(e){
  if (OCR.busy || !OCR.img) return;
  const cv = $('#ocrCv'), r = cv.getBoundingClientRect();
  const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  const dot = $('#ocrDot'); dot.style.left = fx * 100 + '%'; dot.style.top = fy * 100 + '%'; dot.classList.remove('hide');
  const W = OCR.img.naturalWidth, H = OCR.img.naturalHeight, cx = fx * W, cy = fy * H, mn = Math.min(W, H);
  OCR.busy = true; const res = $('#ocrRes'), found = {};
  const angles = [0, -10, 10, -20, 20, -30, 30, -40, 40, -50, 50, -60, 60, -75, 75, 90];
  const sides = [mn * .34, mn * .6, mn * .2];
  let n = 0, total = angles.length * sides.length, done = false;
  try {
    res.innerHTML = `<div class="s">${pick('Preparing the reader… | جارٍ تجهيز القارئ…')}</div>`;
    const w = await ocrWorker();
    for (const side of sides) {
      for (const a of angles) {
        n++; res.innerHTML = `<div class="s">${pick('Reading… | جارٍ القراءة…')} ${Math.round(n / total * 100)}%</div>`;
        const { data } = await w.recognize(ocrCrop(cx, cy, side, a));
        for (const c of ocrCandidates(data.text)) { const v = ocrValidate(c); const f = found[v.pn] ||= {pn:v.pn, s:v.s, hits:0, side, a}; f.hits++; }
        const top = Object.values(found).sort((x, y) => y.s + y.hits - x.s - x.hits)[0];
        if (top && (top.s >= 4 || top.hits >= 2)) { done = true; break; }
      }
      if (done) break;
    }
  } catch (err) { console.error(err); res.innerHTML = `<div class="s">✘ ${pick('The reader needs internet the first time | القارئ يحتاج الإنترنت في أول مرة')}</div>`; OCR.busy = false; return; }
  const list = Object.values(found).sort((x, y) => y.s + y.hits - x.s - x.hits).slice(0, 3);
  let name = '';
  if (list.length) {
    try { res.innerHTML = `<div class="s">${pick('Reading the part name… | جارٍ قراءة اسم القطعة…')}</div>`; name = await ocrName(cx, cy, list[0]); } catch (err) { console.error(err); }
  }
  OCR.busy = false;
  res.innerHTML = list.length
    ? `<div class="s">${pick('Part name (you can edit it): | اسم القطعة (يمكنك تعديله):')}</div><input id="ocrName" value="${esc(name)}" placeholder="${pick('Not read – type it later | لم يُقرأ – اكتبه لاحقاً')}" autocomplete="off">` +
      `<div class="s">${pick('Tap the correct number: | اضغط على الرقم الصحيح:')}</div>` + list.map((c, i) => `<button class="btn ${i ? '' : 'pri'} ltr" data-ocr="${c.pn}">${ic('check')}${c.pn}</button>`).join('')
    : `<div class="s">${pick('No part number found. Tap closer to the number, or take a sharper, closer photo. | لم يتم العثور على رقم. اضغط أقرب إلى الرقم أو التقط صورة أوضح وأقرب.')}</div>`;
  res.querySelectorAll('[data-ocr]').forEach(b => b.onclick = async () => {
    const nm = $('#ocrName')?.value.trim(); $('#pn').value = b.dataset.ocr; if (nm) $('#pname').value = nm; renderPD(); closeM('m-ocr'); navigator.vibrate?.(60);
    if ($('#ocrUse').getAttribute('aria-checked') === 'true' && OCR.file) { try { await setPhoto(await shrink(OCR.file)); st.photoChanged = true; } catch {} }
    toast('✔ ' + b.dataset.ocr);
  });
}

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
  cars.forEach(c => { if (!(c.id in carPhotoURL)) resolveCarImg(c).then(u => u && renderParts()); });
  if (st.pMode === 'check' && st.pCar === 'ALL') st.pCar = st.car || cars[0]?.id;
  $('#pCars').innerHTML = chips.filter(c => !(st.pMode === 'check' && c[0] === 'ALL'))
    .map(([id, t]) => `<button data-id="${esc(id)}" class="${id === st.pCar ? 'on' : ''} ${id === 'ALL' ? 'all' : ''}">${id === 'ALL' ? '' : `<i ${bg(carPhotoURL[id], id)}></i>`}${esc(t)}</button>`).join('');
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
      return `<div class="it" data-tag="${esc(p.tag)}"><div class="thumb" ${p.hasPhoto ? `data-thumb="${esc(p.tag)}"` : ''}>${ic('package')}</div>
        <div class="grow" style="min-width:0"><div class="t">${esc(p.tag)}</div><div class="n">${esc(p.name)}</div>
        <div class="s">${esc(p.pn)} • ${p.grade || '–'} • ×${p.qty}${p.box ? ' • ' + esc(p.box) : ''}</div></div>
        <div class="r"><span class="st ${cls}">${esc(s)}</span><div class="s" style="margin-top:4px">${esc(carShort(p.carId))}</div></div>
        ${p.shipment ? '' : `<button class="delx" data-del="${esc(p.tag)}" aria-label="${pick('Delete | حذف')}">${ic('trash-2')}</button>`}</div>`;
    }).join('') || '<div class="empty">—</div>';
    fillThumbs($('#pList'));
  } else {
    const c = carById(st.pCar);
    const rows = CAT.filter(x => x.model === c?.model);
    if (c && !MODELS[c.model]) { $('#pSummary').innerHTML = `<div class="empty">${pick('No catalog for this car | لا يوجد كتالوج لهذه السيارة')}</div>`; $('#pList').innerHTML = ''; return; }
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
        <div class="r"><span class="st ${n >= x.qty ? 'ok' : n ? 'warn' : ''}">${n}/${x.qty}</span></div></div>`;
    });
    $('#pList').innerHTML = html ? `<div class="ck">${html}</div>` : '<div class="empty">—</div>';
  }
}

/* ================= REPORTS VIEW ================= */
async function renderReports(){
  for (const c of cars) await resolveCarImg(c);
  const sum = f => parts.filter(f).reduce((a, p) => a + p.qty, 0);
  const tot = {logged:parts.length, yard:sum(p => p.collected && !p.shipment), ship:sum(p => p.collected && p.shipment && !p.received),
    rec:sum(p => p.received === 'yes'), miss:sum(p => p.received === 'missing' || p.received === 'damaged')};
  $('#repTotal').innerHTML = `<div class="ct"><span class="icontile blue">${ic('chart')}</span><span class="stk">All cars | كل السيارات</span></div>
    <div class="kv"><div><b>${tot.yard}</b><span>In yard | في الساحة</span></div><div><b>${tot.ship}</b><span>Shipped | مشحونة</span></div>
    <div><b>${tot.rec}</b><span>Received | استلمت</span></div><div><b>${tot.miss}</b><span>Missing | مفقودة</span></div></div>
    <div class="s" style="margin-top:10px;color:var(--text2)">${tot.logged} logged · ${ships.length} shipments | ${tot.logged} مسجلة · ${ships.length} شحنات</div>`;
  $('#repCars').innerHTML = cars.map(c => {
    const cat = CAT.filter(x => x.model === c.model);
    const got = {}; parts.filter(p => p.carId === c.id && p.collected).forEach(p => got[p.base] = (got[p.base] || 0) + p.qty);
    const done = cat.filter(x => (got[x.base] || 0) >= x.qty).length;
    const pct = cat.length ? Math.round(done / cat.length * 100) : 0;
    const cs = f => parts.filter(p => p.carId === c.id && f(p)).reduce((a, p) => a + p.qty, 0);
    return `<div class="glass panel"><div class="rep"><div class="rimg" ${bg(carPhotoURL[c.id])}></div>
      <div class="grow" style="min-width:0"><b class="ltr">${esc(c.id)}</b><small class="ltr">${esc(carLabel(c))}${c.vin ? ' · ' + esc(c.vin) : ''}</small></div>
      <span class="st">${pct}%</span></div>
      <div class="s" style="color:var(--text2);font-size:12.5px">${cat.length ? `${done} / ${cat.length} catalog lines complete | ${done} / ${cat.length} بند مكتمل` : 'No catalog – logged parts only | بدون كتالوج – القطع المسجلة فقط'}</div>
      <div class="prog"><i style="width:${pct}%"></i></div>
      <div class="kv"><div><b>${cs(p => p.collected && !p.shipment)}</b><span>In yard | في الساحة</span></div><div><b>${cs(p => p.collected && p.shipment && !p.received)}</b><span>Shipped | مشحونة</span></div>
      <div><b>${cs(p => p.received === 'yes')}</b><span>Received | استلمت</span></div><div><b>${cs(p => !p.collected || p.received === 'missing' || p.received === 'damaged')}</b><span>Not taken / missing | ناقصة</span></div></div></div>`;
  }).join('');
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
  return (CFG.shipPfx || 'SHP-') + String(n).padStart(3, '0');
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
      <div class="grow"><div class="n">${esc(id)}</div><div class="s">${ps.length} items • ${ps.reduce((a, p) => a + p.qty, 0)} pcs | ${ps.length} قطعة • ${ps.reduce((a, p) => a + p.qty, 0)} عدد</div></div></label>`;
  }).join('') || '<div class="empty">—</div>';
  if (!$('#shipNo').value || ships.some(s => s.id === $('#shipNo').value)) $('#shipNo').value = nextShipNo();
  $('#createShip').disabled = !ready.some(p => shipSel.has(p.carId));
  $('#shipList').innerHTML = ships.map(s => {
    const ps = parts.filter(p => p.shipment === s.id);
    const rec = ps.filter(p => p.received === 'yes').length, miss = ps.filter(p => p.received === 'missing' || p.received === 'damaged').length;
    return `<div class="it" data-ship="${esc(s.id)}"><div class="thumb">${ic('truck')}</div><div class="grow">
      <div class="t">${esc(s.id)}</div><div class="s">${fmtDate(s.created)} • ${ps.length} × • ${esc((s.cars || []).map(carShort).join(', '))}</div>
      <div class="s">${rec ? `<span class="st ok">✔ ${rec}</span> ` : ''}${miss ? `<span class="st bad">✘ ${miss}</span> ` : ''}${!rec && !miss ? '<span class="st warn">⏳</span>' : ''}</div>
      <div class="acts"><button class="btn sm" data-act="share">${ic('share-2')}Share | مشاركة</button><button class="btn sm" data-act="xlsx">${ic('file-spreadsheet')}Excel</button><button class="btn sm" data-act="pdf">${ic('file-text')}PDF</button><button class="btn sm danger" data-act="undo">${ic('undo-2')}</button></div>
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
  const data = {app:'yard-parts-logger', version:VERSION, at:new Date().toISOString(), cars, parts, ships, meta, photos, catalogs:await all('catalogs')};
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
    for (const c of d.catalogs || []) await put('catalogs', c);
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
const MAKES = ['HYUNDAI','KIA','GENESIS','TOYOTA','LEXUS','NISSAN','INFINITI','MITSUBISHI','HONDA','MAZDA','SUZUKI','ISUZU','SUBARU','FORD','CHEVROLET','GMC','CADILLAC','DODGE','JEEP','CHRYSLER','RAM','MERCEDES-BENZ','BMW','AUDI','VOLKSWAGEN','PORSCHE','LAND ROVER','RANGE ROVER','VOLVO','PEUGEOT','RENAULT','MG','CHERY','GEELY','HAVAL','CHANGAN','JETOUR'];
function nextCarNo(){ return Math.max(0, ...cars.map(c => parseInt(carNo(c.id)))) + 1; }
function carHint(){
  const mk = $('#ncMake').value.trim().toUpperCase(), md = $('#ncModel').value.trim().toUpperCase();
  const word = (MODELS[md] ? md.split(' ')[0] : (md || mk || 'CAR')).slice(0, 18);
  $('#ncId').placeholder = `CAR-${String(nextCarNo()).padStart(2, '0')} ${word}`.trim();
  $('#ncHint').textContent = !md ? '' : MODELS[md] ? pick('✓ Catalog available – part checks on | ✓ الكتالوج متوفر – فحص القطع مفعل') : pick('No catalog – you type part names, or tap Import catalog below | بدون كتالوج – تكتب أسماء القطع، أو اضغط استيراد كتالوج بالأسفل');
}
function renderCars(){
  $('#carList').innerHTML = cars.map(c => `<div class="it carrow"><div class="grow" style="min-width:0"><div class="n">${esc(c.id)}</div><div class="s">${esc(carLabel(c))}${c.vin ? ' • ' + esc(c.vin) : ''}${c.market ? ' • ' + esc(c.market) : ''}</div></div>
    <span class="st">${parts.filter(p => p.carId === c.id).length}</span>
    <span class="acts"><button class="eb" data-edit="${esc(c.id)}" aria-label="${pick('Edit | تعديل')}">${ic('pencil')}</button><button class="delx" data-delcar="${esc(c.id)}" aria-label="${pick('Delete | حذف')}">${ic('trash-2')}</button></span></div>`).join('') || '<div class="empty">—</div>';
  $('#makesList').innerHTML = MAKES.map(m => `<option value="${m}">`).join('');
  $('#modelsList').innerHTML = Object.keys(MODELS).map(m => `<option value="${esc(m)}">`).join('');
  carHint(); renderCatList();
}
let carEdit = null;
const MORE = [['#ncEngType', 'engType'], ['#ncEngNo', 'engine'], ['#ncFuel', 'fuel'], ['#ncTrans', 'trans'], ['#ncGearNo', 'gearbox'], ['#ncBuild', 'build'], ['#ncInt', 'int'], ['#ncKm', 'km'], ['#ncNotes', 'notes']];
const moreVals = () => Object.fromEntries(MORE.map(([s, k]) => [k, $(s).value.trim()]));
function carSpec(c){
  const d = MODELS[c.model]?.desc || '';
  return {engType:c.engType || (d.match(/(\d\.\d[^,]*)/) || [])[1] || '', trans:c.trans || (d.match(/(\d+-speed[^,]*)/i) || [])[1] || ''};
}
function showCarInfo(id){
  const c = carById(id); if (!c) return;
  const sp = carSpec(c), mine = parts.filter(p => p.carId === c.id);
  const rows = [
    ['Make | الشركة', c.make], ['Model | الموديل', c.model], ['Year | السنة', c.year], ['Market | السوق', [c.market, c.marketName].filter(Boolean).join(' · ')],
    ['VIN', c.vin, 1], ['Engine | المحرك', sp.engType], ['Engine no. | رقم المحرك', c.engine, 1], ['Fuel | الوقود', c.fuel],
    ['Gearbox | الجير', sp.trans], ['Gearbox no. | رقم الجير', c.gearbox, 1], ['Colour | اللون', c.ext], ['Interior | الداخلية', c.int],
    ['Build date | تاريخ الصنع', c.build], ['Mileage | المسافة', c.km ? c.km + ' km' : ''], ['Notes | ملاحظات', c.notes],
    ['Catalog | الكتالوج', MODELS[c.model] ? '✓ ' + c.model : pick('None | لا يوجد')],
    ['Parts logged | القطع المسجلة', String(mine.length)], ['Shipped | المشحونة', String(mine.filter(p => p.shipment).length)]
  ].filter(r => r[1]);
  $('#cinTitle').textContent = c.id;
  $('#cinBody').innerHTML = `<div class="dl">${rows.map(([k, v, l]) => `<div class="k">${esc(pick(k))}</div><div class="v"><bdi>${esc(v)}</bdi></div>`).join('')}</div>`;
  $('#cinEdit').onclick = () => { closeM('m-carinfo'); openM('m-cars'); renderCars(); editCar(id); $('#ncMore').open = true; };
  openM('m-carinfo');
}
function editCar(id){
  const c = carById(id); if (!c) return;
  carEdit = id;
  $('#ncMake').value = c.make || ''; $('#ncModel').value = c.model || ''; $('#ncYear').value = c.year || ''; $('#ncVin').value = c.vin || '';
  $('#ncMarket').value = c.market || 'OTHER'; $('#ncColor').value = c.ext || ''; const sp = carSpec(c); MORE.forEach(([s, k]) => $(s).value = k === 'engType' ? sp.engType : k === 'trans' ? sp.trans : (c[k] || '')); $('#ncMore').open = MORE.some(([s]) => $(s).value); $('#ncId').value = c.id; $('#ncId').disabled = true;
  $('#ncTitle').textContent = pick('Edit car | تعديل السيارة') + ' – ' + id; $('#ncSaveTxt').textContent = pick('Save changes | حفظ التعديلات');
  $('#ncCancel').classList.remove('hide'); carHint(); $('#ncMake').scrollIntoView({block:'center', behavior:'smooth'});
}
function endCarEdit(){
  carEdit = null; $('#ncId').disabled = false;
  ['#ncMake', '#ncModel', '#ncId', '#ncVin', '#ncYear', '#ncColor', ...MORE.map(m => m[0])].forEach(s => $(s).value = ''); $('#ncMarket').value = 'GCC';
  $('#ncMore').open = false; $('#ncTitle').textContent = pick('+ New car | سيارة جديدة'); $('#ncSaveTxt').textContent = pick('Add car | إضافة'); $('#ncCancel').classList.add('hide'); carHint();
}
async function removeCar(id){
  const mine = parts.filter(p => p.carId === id);
  if (mine.some(p => p.shipment)) return toast('✘ ' + pick('This car has shipped parts – it cannot be removed | هذه السيارة لها قطع مشحونة – لا يمكن حذفها'));
  for (const p of mine) { await del('parts', p.tag); await del('photos', p.tag); dropThumb(p.tag); }
  await del('photos', 'car|' + id); await del('cars', id); await del('meta', 'seq|' + id);
  delete carPhotoURL[id];
  if (carEdit === id) endCarEdit();
  if (st.car === id) { st.car = null; if (st.edit) resetForm(); }
  if (st.pCar === id) st.pCar = 'ALL';
  await loadAll(); renderCars(); renderAll(); toast(pick('Deleted | تم الحذف') + ' ' + id);
}
async function addCar(){
  if (carEdit) {
    const c = carById(carEdit); if (!c) return endCarEdit();
    const make = $('#ncMake').value.trim().toUpperCase(), model = $('#ncModel').value.trim().toUpperCase().replace(/\s+/g, ' ');
    if (!model && !make) { $('#ncModel').focus(); return toast('Model | الموديل'); }
    Object.assign(c, {make, model:model || make, vin:$('#ncVin').value.trim().toUpperCase(), year:$('#ncYear').value.trim(), market:$('#ncMarket').value, ext:$('#ncColor').value.trim()}, moreVals());
    await put('cars', c); delete carPhotoURL[c.id]; const id = c.id; endCarEdit();
    await loadAll(); renderCars(); renderAll(); toast('✔ ' + id); return;
  }
  const make = $('#ncMake').value.trim().toUpperCase(), model = $('#ncModel').value.trim().toUpperCase().replace(/\s+/g, ' ');
  if (!model && !make) { $('#ncModel').focus(); return toast('Model | الموديل'); }
  carHint();
  const id = ($('#ncId').value.trim() || $('#ncId').placeholder).toUpperCase();
  if (carById(id)) return toast('✘ ' + id);
  const isCat = !!MODELS[model];
  await put('cars', {id, make:make || (isCat ? 'HYUNDAI' : ''), model:model || make, vin:$('#ncVin').value.trim().toUpperCase(), year:$('#ncYear').value.trim(), market:$('#ncMarket').value, ext:$('#ncColor').value.trim(), ...moreVals()});
  $('#ncMore').open = false;
  ['#ncMake', '#ncModel', '#ncId', '#ncVin', '#ncYear', '#ncColor', ...MORE.map(m => m[0])].forEach(s => $(s).value = '');
  await loadAll(); st.car = id; renderAll(); closeM('m-cars'); toast('✔ ' + id);
}

/* ---------- Google Drive sync ---------- */
const SYNC = {
  busy:false, err:'', t:null,
  cfg(){ return {url:localStorage.syncUrl || '', key:localStorage.syncKey || '', letter:localStorage.syncLetter || ''}; },
  on(){ const c = this.cfg(); return !!(c.url && c.key && c.letter); },
  dev(){ return localStorage.syncDev ||= (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)); },
  async queue(e){ await tx('outbox', 'readwrite', s => s.add(e)); this.soon(); },
  soon(ms = 3000){ if (!this.on()) return; clearTimeout(this.t); this.t = setTimeout(() => this.run(), ms); },
  async call(body, cfg = this.cfg()){
    const r = await fetch(cfg.url, {method:'POST', body:JSON.stringify({...body, key:cfg.key, device:this.dev(), letter:cfg.letter}), redirect:'follow'});
    let j; try { j = await r.json(); } catch { throw new Error(pick('No answer from Google – check the link | لا يوجد رد من جوجل – تحقق من الرابط')); }
    if (!j.ok) throw new Error(j.error === 'wrong password' ? pick('Wrong password | كلمة المرور خاطئة') : j.error);
    return j;
  },
  async pending(){ return tx('outbox', 'readonly', s => s.count()); },
  async run(manual){
    if (!this.on() || this.busy) return;
    if (!navigator.onLine) { if (manual) toast(pick('Offline – will sync later | غير متصل – ستتم المزامنة لاحقاً')); return; }
    this.busy = true; renderSyncDot();
    let changed = false;
    try {
      // 1. send local changes
      for (;;) {
        const [keys, evs] = await Promise.all([tx('outbox', 'readonly', s => s.getAllKeys(null, 80)), tx('outbox', 'readonly', s => s.getAll(null, 80))]);
        if (!keys.length) break;
        const rows = [], photos = [];
        evs.forEach((e, i) => (e.kind === 'photo' ? photos : rows).push([keys[i], e]));
        if (rows.length) await this.call({action:'push', events:rows.map(r => r[1])});
        for (const [k, e] of photos) {
          const blob = await get('photos', e.id);
          if (blob) await this.call({action:'photoUp', name:photoName(e.id), mime:blob.type || 'image/jpeg', b64:await b64of(blob)});
          await delRaw('outbox', k);
        }
        await tx('outbox', 'readwrite', s => rows.forEach(r => s.delete(r[0])));
      }
      // 2. get changes from the other phones
      let since = await get('meta', 'syncCursor') || 0;
      const need = new Set(await get('meta', 'needPhotos') || []);
      for (;;) {
        const j = await this.call({action:'pull', since});
        for (const ev of j.rows) if (ev.device !== this.dev()) changed = (await applyRemote(ev, need)) || changed;
        since = j.next; await putRaw('meta', since, 'syncCursor');
        if (!j.more) break;
      }
      // 3. download new photos
      await putRaw('meta', [...need], 'needPhotos');
      for (const key of [...need]) {
        const j = await this.call({action:'photoGet', name:photoName(key)});
        if (j.b64) { await putRaw('photos', await (await fetch(`data:${j.mime || 'image/jpeg'};base64,${j.b64}`)).blob(), key); changed = true; }
        if (key.startsWith('car|')) delete carPhotoURL[key.slice(4)]; else dropThumb(key);
        need.delete(key); await putRaw('meta', [...need], 'needPhotos');
      }
      this.err = ''; localStorage.syncLast = new Date().toISOString();
      if (manual) toast(pick('✔ Synced | ✔ تمت المزامنة'));
    } catch (e) {
      this.err = e.message || String(e);
      if (manual) toast('✘ ' + this.err);
    } finally {
      this.busy = false;
      if (changed) { await loadAll(); if (!st.edit) renderAll(); else { renderBadges(); } }
      renderSyncDot(); if ($('#m-settings').classList.contains('on')) renderSyncBox();
    }
  }
};
const photoName = key => key.startsWith('car|') ? 'car_' + key.slice(4) + '.jpg' : key + '.jpg';
const b64of = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
function catalogEvents(c){
  const {rows, ...head} = c, n = Math.max(1, Math.ceil(rows.length / 120));
  const evs = [{kind:'catalog', id:c.model, op:'put', data:{...head, n}, ts:c.updated}];
  for (let i = 0; i < n; i++) evs.push({kind:'catchunk', id:c.model + '#' + i, op:'put', data:{model:c.model, updated:c.updated, i, n, rows:rows.slice(i * 120, i * 120 + 120)}, ts:c.updated});
  return evs;
}
async function assembleCatalog(model){
  const head = await get('meta', 'cathead|' + model); if (!head) return false;
  const cur = await get('catalogs', model), tomb = await get('meta', 'tomb|catalog|' + model);
  if ((cur && (cur.updated || '') >= head.updated) || (tomb && tomb >= head.updated)) return false;
  const rows = [];
  for (let i = 0; i < head.n; i++) { const ch = await get('meta', 'catchunk|' + model + '|' + i); if (!ch || ch.updated !== head.updated) return false; rows.push(...ch.rows); }
  const {n, ...rest} = head;
  await putRaw('catalogs', {...rest, rows});
  await delRaw('meta', 'cathead|' + model); for (let i = 0; i < head.n; i++) await delRaw('meta', 'catchunk|' + model + '|' + i);
  return true;
}
async function applyRemote(ev, need){
  if (ev.kind === 'catalog' && ev.op === 'put') { if (ev.data) await putRaw('meta', ev.data, 'cathead|' + ev.id); return assembleCatalog(ev.id); }
  if (ev.kind === 'catchunk') { const d = ev.data; if (!d) return false; await putRaw('meta', d, 'catchunk|' + d.model + '|' + d.i); return assembleCatalog(d.model); }
  const store = {part:'parts', car:'cars', ship:'ships', catalog:'catalogs'}[ev.kind]; if (!store) return false;
  const ts = typeof ev.ts === 'string' ? ev.ts : new Date(ev.ts).toISOString();
  const cur = await get(store, ev.id), tomb = await get('meta', 'tomb|' + ev.kind + '|' + ev.id);
  if (ev.op === 'del') {
    if (cur && (cur.updated || '') > ts) return false;
    if (!tomb || tomb < ts) await putRaw('meta', ts, 'tomb|' + ev.kind + '|' + ev.id);
    if (!cur) return false;
    await delRaw(store, ev.id);
    if (ev.kind === 'part') { await delRaw('photos', ev.id); dropThumb(ev.id); if (st.edit === ev.id) resetForm(); }
    if (ev.kind === 'car') { await delRaw('photos', 'car|' + ev.id); delete carPhotoURL[ev.id]; }
    return true;
  }
  const d = ev.data; if (!d) return false;
  const u = d.updated || '';
  if (tomb && tomb >= u) return false;
  if (cur && (cur.updated || '') >= u) return false;
  await putRaw(store, d);
  const key = ev.kind === 'part' ? d.tag : ev.kind === 'car' ? 'car|' + d.id : null;
  if (key) {
    if (d.hasPhoto && d.photoVer && d.photoVer !== cur?.photoVer) need.add(key);
    else if (!d.hasPhoto && cur?.hasPhoto) { await delRaw('photos', key); need.delete(key); if (ev.kind === 'part') dropThumb(key); else delete carPhotoURL[d.id]; }
  }
  return true;
}
const b64e = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64d = s => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
function joinLink(){ const c = SYNC.cfg(); return location.origin + location.pathname.replace(/index\.html$/, '') + '#join=' + b64e(JSON.stringify({u:c.url, k:c.key})); }
function parseJoin(t){ const m = String(t || '').match(/#join=([A-Za-z0-9_-]+)/); if (!m) return null; try { const j = JSON.parse(b64d(m[1])); return j.u && j.k ? j : null; } catch { return null; } }
async function joinWith(j){
  if (!j) return toast('✘ ' + pick('That is not a Yard setup link | هذا ليس رابط إعداد Yard'));
  $('#syUrl').value = j.u; $('#syKey').value = j.k; $('#syLetter').value = 'AUTO';
  await syncConnect();
}
async function pasteJoin(){
  let t = '';
  try { t = await navigator.clipboard.readText(); } catch {}
  if (!parseJoin(t)) t = prompt(pick('Paste the setup link here | الصق رابط الإعداد هنا')) || '';
  if (t) joinWith(parseJoin(t));
}
async function showJoin(){
  const link = joinLink();
  try { await lib('vendor/qrcode.js'); const q = qrcode(0, 'M'); q.addData(link); q.make(); $('#jQr').innerHTML = q.createSvgTag({cellSize:4, margin:0, scalable:true}); } catch { $('#jQr').innerHTML = ''; }
  $('#jShare').onclick = async () => { try { if (navigator.share) return await navigator.share({title:'Yard setup', text:pick('Yard setup link – copy it, then open Yard → Settings → Paste setup link | رابط إعداد Yard – انسخه ثم افتح Yard ← الإعدادات ← لصق رابط الإعداد'), url:link}); } catch (e) { if (e.name === 'AbortError') return; } copyJoin(link); };
  $('#jCopy').onclick = () => copyJoin(link);
  openM('m-join');
}
async function copyJoin(link){ try { await navigator.clipboard.writeText(link); toast('✔ ' + pick('Link copied | تم نسخ الرابط')); } catch { prompt(pick('Copy this link | انسخ هذا الرابط'), link); } }
async function syncConnect(){
  const url = $('#syUrl').value.trim(), key = $('#syKey').value.trim();
  let letter = $('#syLetter').value;
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url) && location.hostname !== 'localhost') return toast(pick('Paste the Web app link from Google | الصق رابط تطبيق الويب من جوجل'));
  if (!key) return toast(pick('Password | كلمة المرور'));
  busy(true);
  try {
    if (letter === 'AUTO') {
      const p0 = await SYNC.call({action:'ping'}, {url, key, letter:''});
      const mine = localStorage.syncLetter;
      letter = (mine && !p0.used.includes(mine) ? mine : '') || LETTERS.find(x => !p0.used.includes(x));
      if (!letter) throw new Error('No free letter');
    }
    const j = await SYNC.call({action:'ping'}, {url, key, letter});
    if (j.taken) throw new Error(pick(`Letter ${letter} is used by another phone. Used: ${j.used.join(', ')} | الحرف ${letter} مستخدم في هاتف آخر. المستخدم: ${j.used.join(', ')}`));
    Object.assign(localStorage, {syncUrl:url, syncKey:key, syncLetter:letter, syncSheet:j.sheet || ''});
    if (!await get('meta', 'syncInit')) {
      const [cs, ps, ss, pk, ks] = await Promise.all([all('cars'), all('parts'), all('ships'), tx('photos', 'readonly', s => s.getAllKeys()), all('catalogs')]);
      await tx('outbox', 'readwrite', s => {
        ks.forEach(k => catalogEvents(k).forEach(e => s.add(e)));
        cs.forEach(c => s.add({kind:'car', id:c.id, op:'put', data:c, ts:c.updated || ''}));
        ss.forEach(x => s.add({kind:'ship', id:x.id, op:'put', data:x, ts:x.updated || ''}));
        ps.forEach(p => s.add({kind:'part', id:p.tag, op:'put', data:p, ts:p.updated || ''}));
        pk.forEach(k => s.add({kind:'photo', id:k, op:'up', ts:''}));
      });
      await putRaw('meta', 1, 'syncInit');
    }
    busy(false); renderSyncBox(); await SYNC.run(true);
  } catch (e) { busy(false); toast('✘ ' + (e.message || e)); }
}
async function syncDisconnect(){
  if (!confirm(pick('Stop syncing this phone? Your data stays on the phone. | إيقاف المزامنة لهذا الهاتف؟ تبقى بياناتك على الهاتف.'))) return;
  ['syncUrl', 'syncKey', 'syncSheet', 'syncLast'].forEach(k => localStorage.removeItem(k));
  await tx('outbox', 'readwrite', s => s.clear()); await delRaw('meta', 'syncInit'); await delRaw('meta', 'syncCursor');
  renderSyncBox(); renderSyncDot();
}
async function renderSyncDot(){
  const b = $('#menuBtn'); if (!b) return;
  let d = b.querySelector('.sdot'); if (!d) { d = document.createElement('span'); d.className = 'sdot'; b.appendChild(d); }
  if (!SYNC.on()) { d.className = 'sdot hide'; return; }
  const n = await SYNC.pending();
  d.className = 'sdot ' + (SYNC.err ? 'bad' : SYNC.busy || n ? 'wait' : 'ok');
}
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('');
async function renderSyncBox(){
  const on = SYNC.on(), c = SYNC.cfg();
  $('#syOff').classList.toggle('hide', on); $('#syOn').classList.toggle('hide', !on);
  if (!on) {
    $('#syLetter').innerHTML = `<option value="AUTO" ${c.letter ? '' : 'selected'}>${pick('Auto | تلقائي')}</option>` + LETTERS.map(x => `<option ${x === c.letter ? 'selected' : ''}>${x}</option>`).join('');
    if (c.url) $('#syUrl').value = c.url;
    return;
  }
  const n = await SYNC.pending(), last = localStorage.syncLast;
  $('#syState').innerHTML = `<b>${pick('Phone | الهاتف')} ${esc(c.letter)}</b> · ${SYNC.busy ? pick('Syncing… | جارٍ المزامنة…') : last ? pick('Last sync | آخر مزامنة') + ' ' + new Date(last).toLocaleTimeString(LANG === 'ar' ? 'ar' : 'en-GB', {hour:'2-digit', minute:'2-digit'}) : '—'} · ${n} ${pick('waiting | بالانتظار')}` +
    (SYNC.err ? `<div style="color:#ffb3ad;margin-top:4px">✘ ${esc(SYNC.err)}</div>` : '');
  $('#sySheet').classList.toggle('hide', !localStorage.syncSheet);
}

/* ---------- parts catalogs: import a Microcat PDF or an Excel list ---------- */
const OPT_RE = /\b(\d{2}[0-9A-Z]{2}[A-Z][0-9A-Z])\b/g;
function familyMap(){   // which Microcat option families describe each part base (learned from the built-in catalogs)
  const m = {};
  for (const r of BASE_CAT) for (const x of String(r.spec).matchAll(OPT_RE)) (m[r.base] ||= new Set()).add(x[1].slice(0, 4));
  return m;
}
async function pdfLines(file){
  await lib('vendor/pdf.min.js');
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  const doc = await pdfjsLib.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent(), rows = {};
    for (const it of tc.items) { if (!it.str.trim()) continue; const y = Math.round(it.transform[5] / 3); (rows[y] ||= []).push(it); }
    Object.keys(rows).sort((a, b) => b - a).forEach(y => lines.push(rows[y].sort((a, b) => a.transform[4] - b.transform[4]).map(i => i.str.trim()).join(' ').replace(/\s+/g, ' ')));
  }
  return lines;
}
function parseMicrocat(lines){
  const txt = lines.join('\n'), g = re => (txt.match(re) || [])[1]?.trim() || '';
  const info = {catalogue:g(/Catalogue:\s*(.+?)\s+Date:/), vin:g(/VIN:\s*([A-HJ-NPR-Z0-9]{17})/), build:g(/Build Date:\s*([\d\/]+)/),
    body:g(/BODY TYPE:\s*(.+)/), engine:g(/ENGINE CAPACITY:\s*(.+)/), engType:g(/ENGINE TYPE:\s*(.+)/), trans:g(/TRANSAXLE:\s*(.+)/), fuel:g(/FUEL TYPE:\s*(.+)/),
    year:g(/Model Year:\s*(\d{4})/), region:g(/Region:\s*(\w+)/), country:g(/Country:\s*(.+)/), engNo:g(/Engine Number:\s*(\S+)/), transNo:g(/Transmission Number:\s*(\S+)/),
    ext:'', int:'', opts:{}};
  const i = lines.findIndex(l => /^Exterior Colou?r/.test(l)); if (i >= 0) info.ext = (lines[i + 1] || '').replace(/^\w+:\s*/, '');
  const j = lines.findIndex(l => /^Interior Colou?r/.test(l)); if (j >= 0) info.int = (lines[j + 1] || '').replace(/^\w+:\s*/, '');
  for (const l of lines) { const m = l.match(/^(\d{2}[0-9A-Z]{2}[A-Z][0-9A-Z]):\s*(.+)$/); if (m) info.opts[m[1]] = m[2].trim(); }
  if (!info.catalogue && !info.vin) throw new Error(pick('This PDF is not a Microcat vehicle report | هذا الملف ليس تقرير Microcat'));
  return info;
}
function catalogFromMicrocat(info){
  const strip = s => String(s).replace(/^\([^)]*\)\s*/, '');
  const sedan = /SEDAN|4DR/i.test(info.body), cc = +(info.engine.match(/(\d{4})\s*CC/) || [])[1] || 0, big = cc >= 3000;
  const rwd = /RWD|4WD|AWD/i.test(info.trans) || big;
  const prefer = sedan ? ['GENESIS DH 2015'] : ['TUCSON NX4 2022', 'CRETA GS 2016'];
  const pickRow = base => { const all = BASE_CAT.filter(r => r.base === base); return (big ? all.find(r => r.model === 'GENESIS DH 2015') : null) || all.find(r => prefer.includes(r.model)) || all[0]; };
  const fam = familyMap(), byFam = {};
  for (const [code, d] of Object.entries(info.opts)) (byFam[code.slice(0, 4)] ||= []).push(`${d} (${code})`);
  const bases = [...new Set(BASE_CAT.map(r => r.base))].filter(b => {
    const r = pickRow(b), n = r.name.toLowerCase();
    if (sedan && /tail gate panel|panel assy - tail gate/.test(n)) return false;
    if (!sedan && /trunk lid/.test(n) && !/tail gate/.test(n)) return false;
    if (!rwd && /propeller|rear differential/.test(n)) return false;
    return true;
  });
  const rows = bases.map(b => {
    const r = pickRow(b);
    let spec = [...(fam[b] || [])].flatMap(f => byFam[f] || []).join('; ');
    if (b === '21101') spec = [strip(info.engine), strip(info.engType), info.engNo ? '(' + info.engNo.slice(0, 4) + ')' : ''].filter(Boolean).join(' ');
    if (b === '45000' || b === '43000') spec = strip(info.trans);
    return [r.base, r.name, r.func, r.group, r.sub, r.qty, spec, 'Hyundai base list + Microcat options'];
  });
  const name = (info.catalogue.replace(/\s*\(.*\)\s*$/, '') + ' ' + (info.year || '')).trim().toUpperCase();
  return {model:name, desc:`Hyundai ${info.catalogue}, ${strip(info.engine)}, ${strip(info.trans)}, ${strip(info.body)}${info.region ? ', ' + info.region + ' spec' : ''} (Microcat)`,
    codes:[], shared:[], ver:[], body:sedan ? 'sedan' : 'suv', rows, from:'pdf', vin:info.vin};
}
async function catalogFromExcel(file){
  await lib('vendor/exceljs.min.js');
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets.find(w => w.rowCount > 1); if (!ws) throw new Error('Excel');
  const val = c => { const v = c?.value; return v == null ? '' : typeof v === 'object' ? (v.text ?? v.result ?? (v.richText || []).map(x => x.text).join('') ?? '') : v; };
  let hr = 1, H = {};
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const row = ws.getRow(r), h = {};
    row.eachCell((c, i) => { const s = String(val(c)).toLowerCase();
      if (/part\s*(no|num|#)|^p\/n|^pn$|^base|رقم/.test(s) && !h.pn) h.pn = i;
      else if (/name|desc|اسم|وصف/.test(s) && !h.name) h.name = i;
      else if (/sub/.test(s) && !h.sub) h.sub = i;
      else if (/group|category|مجموعة/.test(s) && !h.group) h.group = i;
      else if (/qty|quantity|كمية/.test(s) && !h.qty) h.qty = i;
      else if (/function|use|وظيفة/.test(s) && !h.func) h.func = i;
      else if (/spec|note|مواصفات/.test(s) && !h.spec) h.spec = i; });
    if (h.pn && h.name) { hr = r; H = h; break; }
  }
  if (!H.pn) throw new Error(pick('Could not find the "Part no." and "Part name" columns | لم يتم العثور على عمودي رقم القطعة واسم القطعة'));
  const rows = [], ver = [], codes = {}, seen = new Set();
  for (let r = hr + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r), pn = String(val(row.getCell(H.pn))).trim(); if (!pn) continue;
    const cl = clean(pn); if (cl.length < 5) continue;
    if (cl.length >= 7) { ver.push(pn); codes[cl.slice(5, 7)] = (codes[cl.slice(5, 7)] || 0) + 1; }
    const base = cl.slice(0, 5); if (seen.has(base)) continue; seen.add(base);
    const g = k => H[k] ? String(val(row.getCell(H[k]))).trim() : '';
    rows.push([base, g('name') || base, g('func'), (g('group') || 'OTHER').toUpperCase(), g('sub'), +g('qty') || 1, g('spec'), 'Imported Excel']);
  }
  if (!rows.length) throw new Error(pick('No parts found in the file | لا توجد قطع في الملف'));
  const tot = Object.values(codes).reduce((a, b) => a + b, 0);
  const top = Object.entries(codes).sort((a, b) => b[1] - a[1]).filter(([, n]) => n >= Math.max(2, tot * .2)).map(([c]) => c).slice(0, 3);
  return {model:ws.name && !/^sheet/i.test(ws.name) ? ws.name.toUpperCase() : '', desc:'Imported from ' + file.name, codes:top, shared:[], ver, body:'', rows, from:'excel'};
}
let catDraft = null;
async function catFile(file){
  busy(true);
  try {
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') { const info = parseMicrocat(await pdfLines(file)); catDraft = catalogFromMicrocat(info); catDraft.info = info; }
    else catDraft = await catalogFromExcel(file);
    renderCatDraft();
  } catch (e) { console.error(e); toast('✘ ' + (e.message || e)); }
  busy(false);
}
function renderCatDraft(){
  const d = catDraft, box = $('#ciPreview'); if (!d) { box.classList.add('hide'); return; }
  box.classList.remove('hide');
  $('#ciModel').value = d.model; $('#ciCodes').value = d.codes.join(', ');
  const i = d.info, carExists = i?.vin && cars.some(c => c.vin === i.vin);
  $('#ciInfo').innerHTML = (i ? `<div><b>${esc(i.catalogue)}</b></div><div>${esc([i.engine.replace(/^\([^)]*\)\s*/, ''), i.trans.replace(/^\([^)]*\)\s*/, '')].filter(Boolean).join(' · '))}</div><div class="ltr">${esc(i.vin)}</div>` : '') +
    `<div style="margin-top:6px"><b>${d.rows.length}</b> ${pick('parts in the list | قطعة في القائمة')}${d.ver.length ? ` · ${d.ver.length} ${pick('full part numbers | رقم كامل')}` : ''}</div>`;
  $('#ciCarRow').classList.toggle('hide', !i?.vin || carExists);
  $('#ciCar').setAttribute('aria-checked', 'true');
}
async function saveCatalog(){
  const d = catDraft; if (!d) return;
  const model = $('#ciModel').value.trim().toUpperCase().replace(/\s+/g, ' ');
  if (!model) { $('#ciModel').focus(); return toast(pick('Model name | اسم الموديل')); }
  if (BASE_MODELS.includes(model)) return toast(pick('This name is used by a built-in catalog | هذا الاسم مستخدم لكتالوج أساسي'));
  const codes = $('#ciCodes').value.toUpperCase().split(/[\s,]+/).filter(x => /^[0-9A-Z]{2}$/.test(x));
  const rec = {model, desc:d.desc, codes, shared:d.shared, ver:d.ver, body:d.body, rows:d.rows, from:d.from};
  busy(true);
  await put('catalogs', rec);
  const i = d.info;
  if (i?.vin && !cars.some(c => c.vin === i.vin) && $('#ciCar').getAttribute('aria-checked') === 'true') {
    const id = `CAR-${String(nextCarNo()).padStart(2, '0')} ${model.split(' ')[0]}`;
    await put('cars', {id, make:'HYUNDAI', model, vin:i.vin, year:i.year, engine:i.engNo, gearbox:i.transNo, engType:i.engine.replace(/^\([^)]*\)\s*/, ''), trans:i.trans.replace(/^\([^)]*\)\s*/, ''), fuel:i.fuel.replace(/^\([^)]*\)\s*/, ''), ext:i.ext, int:i.int, marketName:i.country + (i.region ? ', ' + i.region : ''), build:i.build, market:i.region || 'OTHER'});
    st.car = id;
  }
  catDraft = null; busy(false);
  await loadAll(); renderAll(); closeM('m-catimp'); renderCars(); renderSettings(); toast('✔ ' + model);
}
async function catTemplate(){
  busy(true);
  try {
    await lib('vendor/exceljs.min.js');
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('ACCENT 2018');
    ws.columns = [{header:'Part no.', width:16}, {header:'Part name', width:34}, {header:'Group', width:16}, {header:'Sub-group', width:18}, {header:'Qty', width:6}, {header:'Function', width:30}, {header:'Spec', width:24}];
    ws.addRows([['25212-2B020', 'Belt - V-ribbed', 'ENGINE', 'Accessory drive', 1, 'Drives alternator, A/C', ''], ['92101-1R000', 'Head lamp assy LH', 'ELECTRICAL', 'Lighting', 1, 'Left headlamp', 'Halogen'], ['58110-1R000', 'Caliper assy - front LH', 'BRAKES', 'Front brake', 1, '', '']]);
    ws.getRow(1).font = {bold:true};
    const f = new File([await wb.xlsx.writeBuffer()], 'Yard_Catalog_Template.xlsx', {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    busy(false);
    if (navigator.canShare?.({files:[f]})) { try { await navigator.share({files:[f]}); return; } catch (e) { if (e.name === 'AbortError') return; } }
    download(f);
  } catch (e) { busy(false); toast('✘ ' + e.message); }
}
function renderCatList(){
  const used = m => cars.filter(c => c.model === m).length;
  $('#catList').innerHTML = [...BASE_MODELS.map(m => ({model:m, base:true, n:BASE_CAT.filter(r => r.model === m).length})), ...CATS.map(c => ({model:c.model, n:c.rows.length}))]
    .map(c => `<div class="it carrow"><div class="grow" style="min-width:0"><div class="n">${esc(c.model)}</div><div class="s">${c.n} ${pick('parts | قطعة')} · ${used(c.model)} ${pick(used(c.model) === 1 ? 'car | سيارة' : 'cars | سيارات')}${c.base ? ' · ' + pick('built-in | أساسي') : ''}</div></div>
      ${c.base ? '' : `<span class="acts"><button class="delx" data-delcat="${esc(c.model)}" aria-label="${pick('Delete | حذف')}">${ic('trash-2')}</button></span>`}</div>`).join('');
}

/* ---------- import a list of parts (Excel) into a car ---------- */
let plRows = [];
function openPlist(){
  $('#plCar').innerHTML = cars.map(c => `<option value="${esc(c.id)}" ${c.id === st.car ? 'selected' : ''}>${esc(c.id)} – ${esc(carLabel(c))}</option>`).join('');
  plRows = []; $('#plPrev').classList.add('hide'); renderImports(); openM('m-plimp');
}
async function plFile(file){
  busy(true);
  try {
    await lib('vendor/exceljs.min.js');
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
    const ws = wb.worksheets.find(w => w.rowCount > 1); if (!ws) throw new Error('Excel');
    const val = c => { const v = c?.value; return v == null ? '' : typeof v === 'object' ? (v.text ?? v.result ?? (v.richText || []).map(x => x.text).join('') ?? '') : v; };
    let hr = 0, H = {};
    for (let r = 1; r <= Math.min(10, ws.rowCount) && !hr; r++) {
      const h = {};
      ws.getRow(r).eachCell((c, i) => { const s = String(val(c)).toLowerCase().trim();
        if (/arabic|عربي/.test(s)) h.ar ||= i;
        else if (/part\s*(no|num|#)|^p\/n|^pn$|رقم/.test(s)) h.pn ||= i;
        else if (/name|desc|اسم|وصف|القطعة/.test(s)) h.name ||= i;
        else if (/qty|quantity|كمية|العدد/.test(s)) h.qty ||= i;
        else if (/note|ملاحظ/.test(s)) h.notes ||= i; });
      if (h.name || h.ar) { hr = r; H = h; }
    }
    if (!hr) throw new Error(pick('Could not find a "Part name" column | لم يتم العثور على عمود اسم القطعة'));
    const carId = $('#plCar').value;
    plRows = [];
    for (let r = hr + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r), g = k => H[k] ? String(val(row.getCell(H[k]))).trim() : '';
      const pn = g('pn').toUpperCase(), name = g('name'), ar = g('ar');
      if (!pn && !name && !ar) continue;
      const lk = pn ? lookup(carId, pn) : null;
      const base = lk?.base || clean(pn).slice(0, 5), dup = base.length === 5 ? parts.find(p => p.carId === carId && (p.base || clean(p.pn).slice(0, 5)) === base) : null;
      plRows.push({pn, name:(lk?.row ? lk.row.name : '') || name || ar || pn, ar, qty:Math.max(1, parseInt(g('qty')) || 1), notes:[g('notes'), name && ar ? ar : ''].filter(Boolean).join(' · '), lk, dup:dup?.tag || '', on:!dup});
    }
    if (!plRows.length) throw new Error(pick('No parts found in the file | لا توجد قطع في الملف'));
    renderPlPrev(); $('#plPrev').classList.remove('hide');
  } catch (e) { console.error(e); toast('✘ ' + (e.message || e)); }
  busy(false);
}
function renderPlPrev(){
  const carId = $('#plCar').value, on = plRows.filter(x => x.on), dups = plRows.filter(x => x.dup).length;
  const withNo = plRows.filter(x => x.pn).length, inCat = plRows.filter(x => x.lk?.row).length, pcs = on.reduce((s, x) => s + x.qty, 0);
  $('#plInfo').innerHTML = `<b>${plRows.length}</b> ${pick('rows | سطر')} · <b>${pcs}</b> ${pick('pieces | قطعة')} · ${withNo} ${pick('with part no. | برقم')} · ${inCat} ${pick('in catalog | في الكتالوج')}` +
    (dups ? `<div style="color:#ffcf8a;margin-top:6px">${pick(`${dups} already logged on this car – skipped. Tap a row to include or skip it. | ${dups} مسجلة مسبقاً في هذه السيارة – تم تخطيها. اضغط على السطر لإضافته أو تخطيه.`)}</div>` : '');
  $('#plList').innerHTML = plRows.map((x, i) => `<div class="it" data-pl="${i}" style="${x.on ? '' : 'opacity:.45'}"><div class="grow" style="min-width:0"><div class="n">${x.on ? '' : '⤼ '}${esc(x.name)}</div><div class="s">${x.pn ? `<span class="ltr">${esc(x.pn)}</span>` : pick('No number | بدون رقم')}${x.ar && x.ar !== x.name ? ' · ' + esc(x.ar) : ''}${x.dup ? ` · <b style="color:#ffcf8a">${pick('Already logged | مسجلة مسبقاً')} ${esc(x.dup)}</b>` : ''}</div></div><span class="st">×${x.qty}</span></div>`).join('');
  $('#plGoTxt').textContent = pick(`Log ${on.length} parts to ${carId} | تسجيل ${on.length} قطعة في ${carId}`);
}
function importBatches(){
  const g = {};
  for (const p of parts) if (p.batch) (g[p.batch] ||= []).push(p);
  // older imports have no batch id: group parts of one car saved within seconds of each other
  const loose = parts.filter(p => !p.batch && p.created).sort((x, y) => (x.carId + x.created).localeCompare(y.carId + y.created));
  let run = [];
  const flush = () => { if (run.length >= 10) g['legacy|' + run[0].carId + '|' + run[0].created] = run; run = []; };
  for (const p of loose) { const l = run[run.length - 1]; if (l && (l.carId !== p.carId || Date.parse(p.created) - Date.parse(l.created) > 5000)) flush(); run.push(p); }
  flush();
  return Object.entries(g).filter(([k, v]) => !k.startsWith('legacy|') || v.length >= 10)
    .map(([k, v]) => ({key:k, parts:v, carId:v[0].carId, n:v.length, when:v[0].created, shipped:v.filter(p => p.shipment).length, ships:[...new Set(v.map(p => p.shipment).filter(Boolean))]}))
    .sort((x, y) => y.when.localeCompare(x.when));
}
function renderImports(){
  const b = importBatches();
  $('#plHist').classList.toggle('hide', !b.length);
  $('#plHistList').innerHTML = b.map(x => `<div class="it"><div class="grow" style="min-width:0"><div class="n">${esc(x.carId)}</div><div class="s">${x.n} ${pick('parts | قطعة')} · ${new Date(x.when).toLocaleString(LANG === 'ar' ? 'ar' : 'en-GB', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'})}${x.shipped ? ' · ' + pick('in shipment | في الشحنة') + ' ' + esc(x.ships.join(', ')) : ''}</div></div>
    <button class="btn sm" data-undo="${esc(x.key)}">${ic('undo-2')}${pick('Undo | تراجع')}</button></div>`).join('');
}
async function undoImport(key, btn){
  const b = importBatches().find(x => x.key === key); if (!b) return;
  if (!btn.classList.contains('arm')) { btn.classList.add('arm'); btn.innerHTML = pick(`Remove ${b.n}? | حذف ${b.n}؟`); setTimeout(() => { if (btn.isConnected) { btn.classList.remove('arm'); btn.innerHTML = ic('undo-2') + pick('Undo | تراجع'); } }, 4000); return; }
  busy(true);
  try {
    const list = b.parts;
    for (const p of list) { await del('parts', p.tag); await del('photos', p.tag); dropThumb?.(p.tag); }
    await loadAll(); renderAll(); renderImports();
    toast('✔ ' + pick(`Removed ${list.length} parts | تم حذف ${list.length} قطعة`));
  } catch (e) { console.error(e); toast('✘ ' + (e.message || e)); }
  busy(false);
}
async function plImport(){
  const carId = $('#plCar').value, car = carById(carId); if (!car || !plRows.length) return;
  busy(true);
  try {
    let n = 0;
    const batch = 'imp-' + Date.now().toString(36);
    for (const x of plRows.filter(x => x.on)) {
      const now = new Date().toISOString(), t = await nextTag(carId), r = x.lk;
      const p = {tag:t.tag, seq:t.seq, carId, created:now, shipment:null, received:null, wsNote:'', pn:x.pn, clean:r?.clean || clean(x.pn), base:r?.base || '', model:car.model,
        name:x.name, func:r?.row ? r.func : '', group:r?.row ? r.group : '', check:!x.pn ? 'No number | بدون رقم' : r?.nocat ? 'No catalog | بدون كتالوج' : (r?.check || ''),
        grade:CFG.grade || '', collected:true, qty:x.qty, box:'', notes:x.notes, batch, updated:now};
      await put('parts', p); parts.push(p); n++;
    }
    plRows = []; closeM('m-plimp');
    await loadAll(); st.car = carId; renderAll(); toast('✔ ' + n + ' ' + pick('parts logged | قطعة مسجلة'));
  } catch (e) { console.error(e); toast('✘ ' + (e.message || e)); }
  busy(false);
}

/* ---------- settings ---------- */
async function renderSettings(){
  renderSyncBox(); renderCatList();
  $$('#sLang button').forEach(b => b.classList.toggle('on', b.dataset.v === LANG));
  $('#sGrade').value = CFG.grade || '';
  [['#sReqGrade', 'reqGrade'], ['#sKeepBox', 'keepBox'], ['#sVibe', 'vibe']].forEach(([s, k]) => $(s).setAttribute('aria-checked', !!CFG[k]));
  $('#sShipPfx').value = CFG.shipPfx;
  const photos = await tx('photos', 'readonly', s => s.count());
  $('#sStats').innerHTML = `<div class="stat"><b>${cars.length}</b><span>${pick('Cars | سيارات')}</span></div><div class="stat"><b>${parts.length}</b><span>${pick('Parts | قطع')}</span></div><div class="stat"><b>${photos}</b><span>${pick('Photos | صور')}</span></div>`;
  const lb = await get('meta', 'lastBackup');
  let line = pick('Last backup | آخر نسخة') + ': ' + (lb ? new Date(lb).toLocaleDateString(LANG === 'ar' ? 'ar' : 'en-GB') : '—');
  try { const e = await navigator.storage?.estimate?.(); if (e?.usage != null) line += ' · ' + (e.usage / 1048576).toFixed(1) + ' MB'; } catch {}
  try { if (await navigator.storage?.persisted?.()) line += ' · ' + pick('Protected | محمية'); } catch {}
  $('#sStore').textContent = line;
  $('#sVer').textContent = 'Yard v' + VERSION;
}
function wireSettings(){
  $('#catImport').onclick = () => { catDraft = null; renderCatDraft(); openM('m-catimp'); };
  $('#ciPick').onclick = () => $('#ciFile').click();
  $('#ciFile').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) catFile(f); };
  $('#ciTemplate').onclick = catTemplate;
  $('#ciSave').onclick = saveCatalog;
  $('#ciCar').onclick = () => $('#ciCar').setAttribute('aria-checked', $('#ciCar').getAttribute('aria-checked') !== 'true');
  $('#catList').onclick = async e => {
    const d = e.target.closest('[data-delcat]'); if (!d) return;
    const m = d.dataset.delcat, n = cars.filter(c => c.model === m).length;
    if (!d.classList.contains('arm')) { d.classList.add('arm'); d.textContent = pick('Delete? | حذف؟'); setTimeout(() => { d.classList.remove('arm'); d.innerHTML = ic('trash-2'); }, 4000); return; }
    await del('catalogs', m); await loadAll(); renderAll(); renderCatList();
    toast(pick('Deleted | تم الحذف') + ' ' + m + (n ? ' · ' + pick(`${n} cars now have no catalog | ${n} سيارات بدون كتالوج`) : ''));
  };
  $('#syConnect').onclick = syncConnect;
  $('#syPaste').onclick = pasteJoin;
  $('#syAdd').onclick = showJoin;
  $('#syNow').onclick = () => SYNC.run(true);
  $('#syOffBtn').onclick = syncDisconnect;
  $('#sySheet').onclick = () => window.open(localStorage.syncSheet, '_blank');
  $('#syGuide').onclick = () => window.open('sync/setup.html', '_blank');
  $('#mSettings').onclick = () => { closeM('m-menu'); renderSettings(); openM('m-settings'); };
  $('#sLang').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { setLang(b.dataset.v); renderSettings(); } };
  $('#sGrade').onchange = e => { CFG.grade = e.target.value; saveCfg(); if (!st.edit && !$('#pn').value) { st.grade = CFG.grade || null; setSeg('grade', CFG.grade); } };
  [['#sReqGrade', 'reqGrade'], ['#sKeepBox', 'keepBox'], ['#sVibe', 'vibe']].forEach(([s, k]) => $(s).onclick = () => { CFG[k] = !CFG[k]; saveCfg(); renderSettings(); });
  $('#sShipPfx').onchange = e => { CFG.shipPfx = e.target.value.trim().toUpperCase() || 'SHP-'; saveCfg(); $('#shipNo').value = nextShipNo(); renderSettings(); };
  $('#sBackup').onclick = async () => { await backup(); renderSettings(); };
  $('#sPersist').onclick = async () => { const ok = await navigator.storage?.persist?.(); toast(ok ? '✔ Protected | محمية' : 'Add Yard to Home Screen to protect data | أضف التطبيق للشاشة الرئيسية لحماية البيانات'); renderSettings(); };
  $('#sUpdate').onclick = async () => { busy(true); try { const r = await navigator.serviceWorker?.getRegistration(); await r?.update(); for (const k of await caches.keys()) await caches.delete(k); } catch {} location.reload(); };
  $('#sWipe').onclick = async () => {
    if (!confirm(pick('Erase ALL cars, parts, photos and shipments from this phone? | مسح كل السيارات والقطع والصور والشحنات من هذا الهاتف؟'))) return;
    if (!confirm(pick('This cannot be undone. Make a backup first. Erase now? | لا يمكن التراجع. هل تريد المسح الآن؟'))) return;
    for (const s of ['parts', 'cars', 'ships', 'photos', 'meta', 'outbox', 'catalogs']) await tx(s, 'readwrite', x => x.clear());
    localStorage.removeItem('lastCar'); location.reload();
  };
}

/* ---------- navigation ---------- */
function show(v){
  $$('.view').forEach(e => e.classList.toggle('on', e.id === 'v-' + v));
  $$('nav button').forEach(b => b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (v === 'parts') renderParts();
  if (v === 'ship') renderShip();
  if (v === 'reports') renderReports();
  scrollTo(0, 0);
}
function renderAll(){ renderCarSelect(); renderPD(); renderBadges(); if ($('#v-parts').classList.contains('on')) renderParts(); if ($('#v-ship').classList.contains('on')) renderShip(); if ($('#v-reports').classList.contains('on')) renderReports(); }

/* ---------- wiring ---------- */
function wire(){
  $$('nav button').forEach(b => b.onclick = () => show(b.dataset.v));
  const openPick = () => { if (st.edit) return toast('✎ ' + st.edit); renderCarPick(); openM('m-carpick'); };
  $('#carCard').onclick = e => { if (e.target.closest('[data-cinfo]') && st.car) return showCarInfo(st.car); openPick(); };
  $('#carPick').onclick = e => { const it = e.target.closest('[data-car]'); if (!it) return; st.car = it.dataset.car; localStorage.lastCar = st.car; closeM('m-carpick'); renderCarCard(); renderPD(); };
  $('#carPhotoIn').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f || !st.car) return; busy(true);
    try { await put('photos', await shrink(f, 900), 'car|' + st.car); const cc = carById(st.car); if (cc) { cc.hasPhoto = true; cc.photoVer = Date.now(); await put('cars', cc); } delete carPhotoURL[st.car]; await resolveCarImg(carById(st.car)); await renderCarPick(); renderCarCard(); } catch { toast('✘'); } busy(false); };
  $('#addCarBtn').onclick = () => { closeM('m-carpick'); renderCars(); openM('m-cars'); };
  $('#gradeSel').onchange = e => { st.grade = e.target.value; setSeg('grade', st.grade); };
  const stepCar = d => { if (st.edit) return toast('✎ ' + st.edit); if (cars.length < 2) return; st.car = carAt(d).id; localStorage.lastCar = st.car; renderCarCard(); renderPD(); };
  $('#carPrev').onclick = () => stepCar(-1); $('#carNext').onclick = () => stepCar(1);
  $('#carStrip').onclick = e => { const b = e.target.closest('[data-car]'); if (!b) return; if (st.edit) return toast('✎ ' + st.edit); st.car = b.dataset.car; localStorage.lastCar = st.car; renderCarCard(); renderPD(); };
  $('#pn').oninput = renderPD;
  $('#pn').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
  $('#collSw').onclick = () => { st.coll = !st.coll; setSeg('coll', st.coll ? '1' : '0'); };
  $('#qm').onclick = () => $('#qty').value = Math.max(1, (+$('#qty').value || 1) - 1);
  $('#qp').onclick = () => $('#qty').value = (+$('#qty').value || 0) + 1;
  $('#photoIn').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; busy(true); try { await setPhoto(await shrink(f)); st.photoChanged = true; } catch { toast('✘ photo'); } busy(false); };
  $('#photoX').onclick = e => { e.preventDefault(); setPhoto(null); st.photoChanged = true; };
  $('#saveBtn').onclick = save;
  $('#nextBtn').onclick = () => { closeM('m-saved'); const box = $('#box').value; resetForm(); if (CFG.keepBox) $('#box').value = box; $('#pn').focus(); };
  $('#cancelEdit').onclick = () => { resetForm(); show('parts'); };
  $('#delBtn').onclick = async () => {
    const p = parts.find(x => x.tag === st.edit); if (!p) return;
    if (p.shipment) return toast('✘ ' + p.shipment);
    if (!confirm(pick('Delete | حذف') + ` ${p.tag}?`)) return;
        await del('parts', p.tag); await del('photos', p.tag); dropThumb(p.tag);
    await loadAll(); resetForm(); renderAll(); show('parts');
  };
  $('#scanBtn').onclick = openOcr;
  $('#ocrLive').onclick = () => { closeM('m-ocr'); startScan(); };
  $('#ocrIn').onchange = $('#ocrIn2').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) ocrLoad(f); };
  $('#ocrCv').onclick = ocrTap;
  $('#ocrUse').onclick = () => $('#ocrUse').setAttribute('aria-checked', $('#ocrUse').getAttribute('aria-checked') !== 'true');
  $('#browseBtn').onclick = () => { $('#bSearch').value = ''; renderBrowse(); openM('m-browse'); };
  $('#bSearch').oninput = renderBrowse;
  $('#bList').onclick = e => { const it = e.target.closest('[data-base]'); if (!it) return; $('#pn').value = it.dataset.base; closeM('m-browse'); renderPD(); };
  $$('[data-close]').forEach(b => b.onclick = () => { const m = b.closest('.modal'); if (m.id === 'm-scan') stopScan(); m.classList.remove('on'); });
  $$('.modal').forEach(m => m.onclick = e => { if (e.target === m && m.id !== 'm-saved') { if (m.id === 'm-scan') stopScan(); m.classList.remove('on'); } });

  $('#pCars').onclick = e => { const b = e.target.closest('button'); if (!b) return; st.pCar = b.dataset.id; renderParts(); };
  $$('#pMode button').forEach(b => b.onclick = () => { st.pMode = b.dataset.v; setSeg('pMode', st.pMode); renderParts(); });
  $('#pSearch').oninput = renderParts;
  $('#pList').onclick = async e => {
    const d = e.target.closest('[data-del]');
    if (d) {
      e.stopPropagation();
      if (!d.classList.contains('arm')) {
        $$('#pList .delx.arm').forEach(x => { x.classList.remove('arm'); x.innerHTML = ic('trash-2'); });
        d.classList.add('arm'); d.textContent = pick('Delete? | حذف؟');
        clearTimeout(d.__t); d.__t = setTimeout(() => { d.classList.remove('arm'); d.innerHTML = ic('trash-2'); }, 4000);
        return;
      }
      const tag = d.dataset.del;
      await del('parts', tag); await del('photos', tag); dropThumb(tag);
      if (st.edit === tag) resetForm();
      await loadAll(); renderAll(); toast(pick('Deleted | تم الحذف') + ' ' + tag);
      return;
    }
    const it = e.target.closest('[data-tag]'); if (it) startEdit(it.dataset.tag);
  };

  $('#readyList').onchange = e => { const c = e.target.dataset.car; if (!c) return; e.target.checked ? shipSel.add(c) : shipSel.delete(c); renderShip(); };
  $('#createShip').onclick = createShipment;
  $('#shipList').onclick = e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const id = b.closest('[data-ship]').dataset.ship, a = b.dataset.act;
    if (a === 'undo') undoShipment(id); else shareShipment(id, a === 'share' ? 'both' : a);
  };

  $('#menuBtn').onclick = () => openM('m-menu');
  $('#mPlist').onclick = () => { closeM('m-menu'); openPlist(); };
  $('#plFile').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) plFile(f); };
  $('#plCar').onchange = () => { plRows = []; $('#plPrev').classList.add('hide'); };
  $('#plGo').onclick = plImport;
  $('#plList').onclick = e => { const it = e.target.closest('[data-pl]'); if (!it) return; const x = plRows[+it.dataset.pl]; x.on = !x.on; renderPlPrev(); };
  $('#plHistList').onclick = e => { const b = e.target.closest('[data-undo]'); if (b) undoImport(b.dataset.undo, b); };
  $('#mCars').onclick = () => { closeM('m-menu'); endCarEdit(); renderCars(); openM('m-cars'); };
  $('#ncModel').oninput = $('#ncMake').oninput = carHint;
  $('#ncCancel').onclick = endCarEdit;
  $('#carList').onclick = async e => {
    const ed = e.target.closest('[data-edit]'); if (ed) return editCar(ed.dataset.edit);
    const d = e.target.closest('[data-delcar]'); if (!d) return;
    const id = d.dataset.delcar, n = parts.filter(p => p.carId === id).length;
    if (!d.classList.contains('arm')) {
      $$('#carList .delx.arm').forEach(x => { x.classList.remove('arm'); x.innerHTML = ic('trash-2'); });
      d.classList.add('arm'); d.textContent = n ? pick(`Delete + ${n} parts? | حذف مع ${n} قطع؟`) : pick('Delete? | حذف؟');
      clearTimeout(d.__t); d.__t = setTimeout(() => { d.classList.remove('arm'); d.innerHTML = ic('trash-2'); }, 4000);
      return;
    }
    await removeCar(id);
  };
  wireSettings();
  $('#ncSave').onclick = addCar;
  $('#mBackup').onclick = () => { closeM('m-menu'); backup(); };
  $('#mRestore').onclick = () => $('#restoreIn').click();
  $('#restoreIn').onchange = e => { const f = e.target.files[0]; e.target.value = ''; closeM('m-menu'); if (f) restore(f); };
  $('#mImport').onclick = () => $('#importIn').click();
  $('#importIn').onchange = e => { const f = e.target.files[0]; e.target.value = ''; closeM('m-menu'); if (f) importWorkshop(f); };
  $('#verTxt').textContent = 'v' + VERSION;
}

(async function init(){
  hydrate();
  setLang(LANG);
  wire();
  $('#langBtn').onclick = () => setLang(LANG === 'ar' ? 'en' : 'ar');
  await seed();
  await loadAll();
  st.car = carById(localStorage.lastCar) ? localStorage.lastCar : cars[0]?.id;
  resetForm(); renderAll();
  navigator.storage?.persist?.();
  renderSyncDot(); SYNC.soon(800);
  const jl = parseJoin(location.hash);
  if (location.hash.startsWith('#join=')) history.replaceState(null, '', location.pathname);
  if (jl && !SYNC.on()) { openM('m-settings'); renderSettings(); setTimeout(() => { if (confirm(pick('Connect this phone to your Yard sync? | ربط هذا الهاتف بمزامنة Yard؟'))) joinWith(jl); }, 400); }
  addEventListener('online', () => SYNC.soon(500));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) SYNC.soon(500); });
  setInterval(() => { if (!document.hidden) SYNC.run(); }, 90000);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
  setTimeout(() => loadLibs().catch(() => {}), 1500);
})();
