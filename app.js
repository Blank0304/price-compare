// 每次更新網頁：把下面這行和 index.html 裡的 ?v= 一起改成新版本號
import { PLATFORMS, parseQty, matchesAll, missingWords, containsAny, useRangeMax, shopeeDetailUrl, parseShopeeModels, variantQtyText, parseMultiBuy } from './parsers.js?v=2.5.0';

const APP_VERSION = '2.5.0';
const MOCK = new URLSearchParams(location.search).has('mock');
const P_KEYS = Object.keys(PLATFORMS);
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v, d = 0) => v == null ? '—' : '$' + v.toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d });

// ---------- 設定（存在瀏覽器）----------
const store = {
  get(k, def) { try { return JSON.parse(localStorage.getItem('pc_' + k)) ?? def; } catch { return def; } },
  set(k, v) { localStorage.setItem('pc_' + k, JSON.stringify(v)); },
};
const settings = Object.assign({
  platforms: Object.fromEntries(P_KEYS.map(k => [k, true])),
  strict: true, exclude: '', metric: 'auto', hideAds: false, shopeeMall: true, cost: {}, coupangWow: false, multiBuy: true,
}, store.get('settings', {}));
// 排除字的快速按鈕（點一下加入／移除）
const EXCLUDE_QUICK = ['二手', '福利品', '展示品', '拆封', '試用', '隨身'];
// 我的省錢設定：各平台單買運費、滿多少免運、信用卡/點數回饋%（留空＝不算）
// 新加的平台（屈臣氏、康是美、寶雅）預設勾選
P_KEYS.forEach(k => { if (!(k in settings.platforms)) settings.platforms[k] = true; });
settings.cost ||= {};
P_KEYS.forEach(k => { settings.cost[k] = Object.assign({ fee: '', free: '', rebate: '' }, settings.cost[k]); });
// 「一鍵填入」的建議值：超商取貨、非付費會員（2026/12 查證；平台常改，要定期更新）
//  momo 超取滿290免運，未滿約$45–60（取60）；PChome 超取滿350免運，未滿$55（顧客中心）；
//  酷澎 火箭速配非WOW會員滿490免運，未滿$60；蝦皮 全站大免運店取滿199，未滿約$45–60（取60）
const COST_PRESET = { checked: '2026/12', values: {
  momo: { fee: '60', free: '290' }, pchome: { fee: '55', free: '350' },
  coupang: { fee: '60', free: '490' }, shopee: { fee: '60', free: '199' },
} };
// 活動折扣（朋友自己輸入）：{ id, platform, type: 'pct'打折 | 'minus'滿額折 | 'ship'活動免運, pct, min, off, free, start, end, note, on }
settings.promos ||= [];
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const promoStatus = p => (p.start && p.start > todayStr()) ? 'soon' : (p.end && p.end < todayStr()) ? 'over' : 'live';
const activePromos = k => settings.promos.filter(p => p.on !== false && p.platform === k && promoStatus(p) === 'live');
const pctText = v => `${String(+v).replace(/\.0$/, '')}折`; // 85 → 85折、88 → 88折
const promoLabel = p => p.type === 'pct' ? pctText(p.pct) : p.type === 'minus' ? `滿${p.min}折${p.off}` : +p.free > 0 ? `滿${p.free}免運` : '全館免運';
// 打折：同平台有好幾個時取最划算的那個（通常不能疊加）
function promoPct(k) {
  const list = activePromos(k).filter(p => p.type === 'pct' && +p.pct > 0 && +p.pct < 100);
  return list.length ? list.reduce((a, b) => (+b.pct < +a.pct ? b : a)) : null;
}
// 滿額折：金額到門檻的裡面折最多的
function promoMinus(k, amount) {
  const list = activePromos(k).filter(p => p.type === 'minus' && +p.off > 0 && amount >= (+p.min || 0));
  return list.length ? list.reduce((a, b) => (+b.off > +a.off ? b : a)) : null;
}
// 還差多少可以用滿額折（湊單提示用）
function promoMinusNext(k, amount) {
  const list = activePromos(k).filter(p => p.type === 'minus' && +p.off > 0 && amount < +p.min);
  return list.length ? list.reduce((a, b) => (+b.min < +a.min ? b : a)) : null;
}
// 活動免運門檻（0＝全館免運）；沒有活動回傳 null
function promoFree(k) {
  const list = activePromos(k).filter(p => p.type === 'ship');
  return list.length ? Math.min(...list.map(p => +p.free || 0)) : null;
}
const useNet = () => P_KEYS.some(k => +settings.cost[k].fee > 0 || +settings.cost[k].rebate > 0 || (settings.platforms[k] && activePromos(k).length));
let overrides = store.get('overrides', {});
let history = store.get('history', []);

const state = {
  kw: '', token: 0,
  res: Object.fromEntries(P_KEYS.map(k => [k, { status: 'idle', items: [], msg: '' }])),
  view: 'all', sortBy: 'metric', sortDir: 1, limit: 60, filteredOpen: null,
  tf: { q: '', min: '', max: '', free: false, deal: false }, // 全部結果表的快速篩選（每次新搜尋清空）
};

// ---------- 和 Tampermonkey 連線元件溝通 ----------
const bridge = {
  version: null, pending: new Map(), seq: 0,
  request(url, mode = 'direct') {
    return new Promise(resolve => {
      const id = 'r' + (++this.seq) + '_' + Date.now();
      const t = setTimeout(() => { this.pending.delete(id); resolve({ ok: false, error: 'timeout' }); }, mode === 'tab' ? 50000 : 30000);
      this.pending.set(id, v => { clearTimeout(t); resolve(v); });
      window.postMessage({ pc: 'pc-req', id, url, mode }, location.origin);
    });
  },
  // 同一個網站的好幾個網址，連線元件開一個背景分頁一次讀完（1.2.0 起）
  requestMany(urls) {
    return new Promise(resolve => {
      const id = 'm' + (++this.seq) + '_' + Date.now();
      const t = setTimeout(() => { this.pending.delete(id); resolve({ ok: false, error: 'timeout' }); }, 70000);
      this.pending.set(id, v => { clearTimeout(t); resolve(v); });
      window.postMessage({ pc: 'pc-req', id, urls }, location.origin);
    });
  },
};
window.addEventListener('message', e => {
  if (e.origin !== location.origin || !e.data || typeof e.data !== 'object') return;
  const d = e.data;
  if (d.pc === 'pc-hello') { if (!bridge.version) { bridge.version = d.version; renderBanner(); checkBridgeUpdate(); } }
  if (d.pc === 'pc-res' && bridge.pending.has(d.id)) { const f = bridge.pending.get(d.id); bridge.pending.delete(d.id); f(d); }
});
function waitForBridge(ms = 1500) {
  return new Promise(res => {
    if (bridge.version || document.documentElement.dataset.pcBridge) { bridge.version ||= document.documentElement.dataset.pcBridge; return res(true); }
    window.postMessage({ pc: 'pc-ping' }, location.origin);
    const start = Date.now();
    const iv = setInterval(() => {
      if (bridge.version) { clearInterval(iv); res(true); } else if (Date.now() - start > ms) { clearInterval(iv); res(false); }
    }, 100);
  });
}
let latestBridge = null;
async function checkBridgeUpdate() {
  try {
    const t = await (await fetch('./price-compare.user.js', { cache: 'no-cache' })).text();
    latestBridge = (t.match(/@version\s+([\d.]+)/) || [])[1] || null;
    renderBanner();
  } catch { /* 本機測試時可能沒有 */ }
}
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

function renderBanner() {
  const el = $('#bridge-banner');
  if (MOCK) { el.innerHTML = `<div class="banner ok">🧪 展示模式：使用範例資料，不會真的連到購物網站。</div>`; return; }
  if (!bridge.version) {
    const isFF = /Firefox/.test(navigator.userAgent), isEdge = /Edg\//.test(navigator.userAgent);
    const tmUrl = isFF ? 'https://addons.mozilla.org/zh-TW/firefox/addon/tampermonkey/'
      : isEdge ? 'https://microsoftedge.microsoft.com/addons/detail/tampermonkey/iikmkjmpaadaobahmlepeloendndfphd'
        : 'https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo';
    el.innerHTML = `<div class="banner">
      <h2>第一次使用？3 個步驟裝好（只要做一次）</h2>
      <ol>
        <li>安裝瀏覽器擴充功能 <a href="${tmUrl}" target="_blank" rel="noopener"><b>Tampermonkey</b></a>（免費）。</li>
        ${isFF ? '' : `<li>打開 <code>${isEdge ? 'edge' : 'chrome'}://extensions</code> → 找到 Tampermonkey 按「詳細資料」→ 打開 <b>「允許使用者指令碼」</b>（舊版瀏覽器則是打開右上角「開發人員模式」）。打開後請<b>把瀏覽器整個關掉再重開</b>，不然常常不會生效。</li>`}
        <li>點這個按鈕安裝「比價小幫手 連線元件」，在跳出的頁面按 <b>安裝</b>：<br><a class="install" href="./price-compare.user.js">安裝連線元件</a></li>
      </ol>
      <div class="sub2">裝好後重新整理這個網頁就能用了。之後有更新會自動套用。 <button class="link" id="demo">先看看範例畫面</button></div>
    </div>`;
    $('#demo')?.addEventListener('click', () => { location.search = '?mock=1'; });
    return;
  }
  if (latestBridge && newer(latestBridge, bridge.version)) {
    el.innerHTML = `<div class="banner">🔄 連線元件有新版本（${esc(bridge.version)} → ${esc(latestBridge)}）。
      <a class="install" href="./price-compare.user.js">點這裡更新</a> <span class="sub2">在跳出的頁面按「更新」，然後重新整理這頁。</span></div>`;
    return;
  }
  el.innerHTML = '';
}

// ---------- 搜尋 ----------
// 讀一個平台的搜尋結果（不碰畫面）。allowTab=false 時不開背景分頁（追蹤清單自動檢查用）
async function fetchPlatform(key, kw, { allowTab = true, onMsg = () => {}, alive = () => true } = {}) {
  const p = PLATFORMS[key];
  let items = [], flags = {};
  if (MOCK) {
    const all = await loadMock();
    await new Promise(s => setTimeout(s, 300 + Math.random() * 700));
    items = all[key] || [];
  } else {
    if (p.minBridge && newer(p.minBridge, bridge.version || '0')) return { items: [], flags: { needBridge: true } };
    const urls = p.requests(kw, settings);
    for (let i = 0; i < urls.length; i++) {
      let res = await bridge.request(urls[i], 'direct');
      let parsed = res.ok && res.status < 400 ? p.parse(res.text) : { items: [], error: res.error || `HTTP ${res.status}`, blocked: res.status === 403 };
      if (allowTab && p.tabFallback && !parsed.items.length && i === 0) {
        if (!alive()) return null;
        onMsg('改從背景分頁讀取…');
        res = await bridge.request(urls[i], 'tab');
        parsed = res.ok && res.status < 400 ? p.parse(res.text) : { items: [], error: res.error || `HTTP ${res.status}`, blocked: res.status === 403 };
      }
      items.push(...parsed.items);
      if (i === 0 && !parsed.items.length) { flags = parsed; break; }
      if (!parsed.items.length || (parsed.totalPage && i + 1 >= parsed.totalPage)) break;
    }
  }
  const seen = new Set();
  items = items.filter(it => !seen.has(it.id) && seen.add(it.id));
  if (key === 'shopee' && allowTab) items = await expandShopeeVariants(items, kw, onMsg, alive);
  return { items, flags };
}

// 蝦皮多規格：搜尋結果只有「最低價～最高價」，到商品頁 API 讀每個規格的價格，拆成一個規格一筆
// 只讀符合條件的前 8 筆、一筆一筆慢慢讀；蝦皮回錯誤就停（避免被當成機器人）
const SHOPEE_DETAIL_MAX = 8;
async function expandShopeeVariants(items, kw, onMsg, alive) {
  if (MOCK || newer('1.1.0', bridge.version || '0')) return items;
  const targets = items.filter(it => it.priceRange && !filterReason(it, kw)).slice(0, SHOPEE_DETAIL_MAX);
  if (!targets.length) return items;
  const expanded = new Map();
  const urlOf = it => { const [shopid, itemid] = it.id.split('_'); return shopeeDetailUrl(shopid, itemid); };
  const use = (it, text) => {
    const models = parseShopeeModels(text);
    if (models?.length) expanded.set(it.id, models.map(m => ({
      ...it, id: `${it.id}_${m.id}`, name: `${it.name}【${m.name}】`, price: m.price, origPrice: null,
      priceRange: false, variant: m.name, baseName: it.name, qtyText: variantQtyText(m.name, it.name),
      tags: [...(it.tags || []), '已拆成各規格'],
    })));
    return !!models;
  };
  // 先試直接讀（快）；蝦皮擋的話，連線元件 1.2.0 起改開一個背景分頁一次讀完
  let n = 0;
  for (; n < targets.length; n++) {
    if (!alive()) return items;
    onMsg(`讀取多規格價格 ${n + 1}/${targets.length}…`);
    const res = await bridge.request(urlOf(targets[n]), 'direct');
    if (!(res.ok && res.status < 400 && use(targets[n], res.text))) break;
    await new Promise(s => setTimeout(s, 350));
  }
  const rest = targets.slice(n);
  if (rest.length && !newer('1.2.0', bridge.version || '0') && alive()) {
    onMsg(`改從背景分頁讀取多規格價格（${rest.length} 筆）…`);
    const res = await bridge.requestMany(rest.map(urlOf));
    (res.results || []).forEach((r, k) => { if (r.ok && r.status < 400) use(rest[k], r.text); });
  }
  return items.flatMap(it => expanded.get(it.id) || [it]);
}

async function runPlatform(key, kw, token) {
  const r = state.res[key];
  Object.assign(r, { status: 'loading', items: [], msg: '搜尋中…', flags: {} });
  render();
  try {
    const out = await fetchPlatform(key, kw, { onMsg: m => { r.msg = m; render(); }, alive: () => token === state.token });
    if (!out || token !== state.token) return;
    r.items = out.items; r.flags = out.flags;
    if (r.items.length) { r.status = 'ok'; r.msg = `找到 ${r.items.length} 筆`; }
    else {
      r.status = r.flags?.needLogin || r.flags?.blocked || r.flags?.error || r.flags?.needBridge ? 'err' : 'ok';
      r.msg = r.flags?.needBridge ? '要先更新連線元件（網頁最上面有按鈕）' : r.flags?.needLogin ? '要先登入蝦皮' : r.flags?.blocked ? '被網站擋住了' : r.flags?.error ? `讀取失敗（${r.flags.error}）` : '沒有找到商品';
    }
  } catch (e) {
    if (token !== state.token) return;
    r.status = 'err'; r.msg = '發生錯誤：' + e.message;
  }
  render();
}
let mockCache = null;
async function loadMock() { return mockCache ||= await (await fetch('./sample-items.json')).json(); }

async function search(kw) {
  kw = kw.trim();
  if (!kw) return;
  state.kw = kw; state.token++; state.limit = 60; state.view = 'all'; state.filteredOpen = null; state.tf = { q: '', min: '', max: '', free: false, deal: false };
  history = [kw, ...history.filter(h => h !== kw)].slice(0, 8); store.set('history', history); renderHistory();
  const url = new URL(location.href); url.searchParams.set('q', kw); window.history.replaceState(null, '', url);
  if (!MOCK && !(await waitForBridge())) { renderBanner(); render(); return; }
  const token = state.token;
  P_KEYS.forEach(k => { if (!settings.platforms[k]) Object.assign(state.res[k], { status: 'off', items: [], msg: '未勾選' }); });
  await Promise.all(P_KEYS.filter(k => settings.platforms[k]).map(k => runPlatform(k, kw, token)));
  if (token === state.token) { recordPrice(kw, state.res); render(); renderWatch(); if (!cartState.running) renderCart(); }
}

// ---------- 換算與分析 ----------
const itemKey = it => it.platform + ':' + it.id;
function enrich(it) {
  const ov = overrides[itemKey(it)];
  // PChome 多規格同價：用範圍裡最多的數量算（例如 15~30包 → 30包）
  // 蝦皮拆開的規格用規格名算數量（qtyText），看不出來才用商品名
  const q = parseQty(ov || it.qtyText || (it.rangeMax ? useRangeMax(it.name) : it.baseName || it.name));
  if (!ov && it.rangeMax) q.label += '（選最多的規格）';
  if (!ov && it.variant && !it.qtyText) q.uncertain = true; // 規格名看不出數量，不能用商品名硬算
  // 酷澎會自己標「$1.93/10張」，名稱看不出抽數時用它反推
  const h = it.unitHint;
  if (!ov && h && h.price && it.price) {
    const total = it.price / h.price * h.qty;
    if ((h.unit === '抽' || h.unit === '張') && !q.totalSheets) { q.totalSheets = Math.round(total); q.label += `・約${q.totalSheets}抽`; }
    else if (/^ml$/i.test(h.unit) && !q.totalMl) q.totalMl = total;
    else if (/^g$/i.test(h.unit) && !q.totalG) q.totalG = total;
  }
  // 多件優惠（買一送一、第2件4折…）：用「買到優惠件數」的平均每件價格比；運費、回饋用 n 件的總價算
  const multi = settings.multiBuy !== false ? parseMultiBuy(it.tags, it.price) : null;
  const cost = costOf(multi ? { ...it, price: multi.total } : it);
  const pay = (useNet() ? cost.net : multi ? multi.total : it.price) / (multi ? multi.n : 1);
  return { ...it, q, edited: !!ov, cost, multi, pay };
}
// 到手價＝售價＋運費（沒到免運門檻、商品也沒標免運時）−回饋
// 酷澎 WOW 會員：酷澎不算運費
// 活動：先打折，再看滿額折，免運門檻用折後金額算；回饋也用折後金額算
function costOf(it) {
  const k = it.platform;
  const c = settings.cost[k] || {};
  const wow = k === 'coupang' && settings.coupangWow;
  const pp = promoPct(k);
  const base = pp ? Math.round(it.price * pp.pct) / 100 : it.price;
  const pm = promoMinus(k, base);
  const after = Math.max(0, base - (pm ? +pm.off : 0));
  const pf = promoFree(k);
  const fee = wow ? 0 : +c.fee || 0, free = pf ?? (+c.free || 0), rebate = +c.rebate || 0;
  const freeTag = (it.tags || []).some(t => /免運/.test(t));
  const reached = pf != null ? after >= pf : free && after >= free;
  const ship = fee && !freeTag && !reached ? fee : 0;
  const back = Math.round(after * rebate) / 100;
  const net = after + ship - back;
  const promoSave = Math.round((it.price - after) * 100) / 100;
  const promos = [pp, pm].filter(Boolean).map(promoLabel).concat(pf != null && !freeTag && fee && reached ? [promoLabel(activePromos(k).find(p => p.type === 'ship'))] : []);
  // 湊免運：同一件一次買 n 組剛好到門檻（最多 5 組），每組平均到手價＝折後價−回饋（不用付運費）
  let bundle = null;
  if (ship && free && base > 0) {
    const n = Math.ceil(free / base);
    if (n >= 2 && n <= 5) bundle = { n, each: base - Math.round(base * rebate) / 100, total: base * n };
  }
  return { ship, back, net, gap: ship && free ? free - after : 0, bundle, wow, promoSave, promos };
}
const exWords = () => (settings.exclude || '').split(/[\s,，]+/).filter(Boolean);
// 被排除字擋掉的筆數（顯示在「重點」）
function excludedCount(resMap = state.res, kw = state.kw) {
  if (!settings.exclude) return 0;
  return P_KEYS.filter(k => settings.platforms[k]).reduce((n, k) => n + (resMap[k]?.items || [])
    .filter(it => (!settings.strict || matchesAll(it.name, kw)) && containsAny(it.name, settings.exclude)).length, 0);
}
// 為什麼這筆沒列入（null＝有列入）
function filterReason(it, kw) {
  if (settings.strict) {
    const miss = missingWords(it.name, kw);
    if (miss.length) return `標題沒有「${miss.join('、')}」`;
  }
  if (settings.exclude && containsAny(it.name, settings.exclude)) {
    return `含排除字「${exWords().filter(w => containsAny(it.name, w)).join('、')}」`;
  }
  if (settings.hideAds && it.tags?.includes('廣告')) return '廣告（有勾「隱藏廣告」）';
  return null;
}
function visibleItems(resMap = state.res, kw = state.kw) {
  const out = [];
  for (const k of P_KEYS) {
    if (!settings.platforms[k]) continue;
    for (const it of resMap[k]?.items || []) if (!filterReason(it, kw)) out.push(enrich(it));
  }
  return out;
}
// 「一個一個算」的單位視為同一種：選「每入」時，標題寫「3支」「1個」的也一起比（眉筆、口紅、牙刷常這樣混著寫）
// 包、盒、袋、組、箱這種「裝很多個」的單位不算進來
const PIECE_UNITS = ['入', '支', '個', '條', '片', '顆', '粒', '錠', '瓶', '罐', '捲', '卷', '雙', '球', '桶'];
const sameUnit = (u, d) => u === d || (PIECE_UNITS.includes(u) && PIECE_UNITS.includes(d));
// 用「每入／每支…」比的時候有幾個；標題完全沒寫數量（例如「惹我眉筆(灰)」）的單品當成 1 個
const unitsOf = (q, d) => sameUnit(q.unit, d) ? q.count
  : q.unit === '件' && q.count === 1 && !q.totalSheets && PIECE_UNITS.includes(d) ? 1 : null;
function decideMetric(items) {
  const n = items.length || 1;
  const share = f => items.filter(f).length / n;
  const unitCount = {};
  items.forEach(i => { if (i.q.unit !== '件') unitCount[i.q.unit] = (unitCount[i.q.unit] || 0) + 1; });
  let domUnit = Object.entries(unitCount).sort((a, b) => b[1] - a[1])[0]?.[0] || '件';
  let m = settings.metric, fellBack = null;
  // 自選單位（例如「u:片」＝每片多少錢）；這次搜尋幾乎都換算不了（例如上次選「每入」，這次查面紙）就改回自動判斷
  if (m.startsWith('u:')) {
    const u = m.slice(2);
    if (items.length >= 3 && share(i => unitsOf(i.q, u)) < 0.2) { fellBack = u; m = 'auto'; } else { domUnit = u; m = 'unit'; }
  }
  if (m === 'auto') {
    m = share(i => i.q.totalSheets) >= 0.5 ? 'sheets'
      : share(i => i.q.totalMl) >= 0.5 ? 'ml'
        : share(i => i.q.totalG) >= 0.5 ? 'g'
          : share(i => sameUnit(i.q.unit, domUnit)) >= 0.4 && domUnit !== '件' ? 'unit' : 'price';
  }
  const label = { sheets: '每100抽', unit: `每${domUnit}`, ml: '每100ml', g: '每100g', price: useNet() ? '到手價' : '售價' }[m];
  // i.pay：有填省錢設定時是到手價，否則是售價
  const value = i => {
    switch (m) {
      case 'sheets': return i.q.totalSheets ? i.pay / i.q.totalSheets * 100 : null;
      case 'ml': return i.q.totalMl ? i.pay / i.q.totalMl * 100 : null;
      case 'g': return i.q.totalG ? i.pay / i.q.totalG * 100 : null;
      case 'unit': { const n = unitsOf(i.q, domUnit); return n ? i.pay / n : null; }
      default: return i.pay;
    }
  };
  const digits = m === 'price' ? 0 : m === 'unit' ? 2 : 1;
  return { m, label, value, digits, domUnit, fellBack };
}
// 換算、防誤判、找出各平台最划算（畫面和追蹤清單共用）
function analyze(resMap, kw) {
  const items = visibleItems(resMap, kw);
  const M = decideMetric(items);
  items.forEach(i => {
    i.mv = M.value(i);
    // 湊免運後的單位價（按比例：每組到手價 ÷ 單買到手價）
    i.bundleMv = i.cost.bundle && i.mv != null && i.cost.net > 0 ? i.mv * i.cost.bundle.each / i.cost.net : null;
  });
  // 防誤判：比整體行情（中位數）便宜一半以上、數量是範圍（15~30包）、蝦皮多規格 → 先不選為最划算
  // 手動修正過數量的視為已確認
  // 行情用「售價」算的單價比（不含運費），不然小包裝加了運費會把行情拉高，整箱反而被誤判成太便宜
  const rawMv = i => (i.mv == null ? null : M.value({ ...i, pay: i.price }));
  const withMv = items.filter(i => i.mv != null);
  const medAll = withMv.length >= 5 ? median(withMv.map(rawMv)) : null;
  items.forEach(i => {
    i.odd = !i.edited && !!medAll && i.mv != null && rawMv(i) < medAll * 0.5;
    i.sus = !i.edited && (i.odd || i.q.uncertain || !!i.priceRange);
  });
  const byPlat = {};
  P_KEYS.forEach(k => {
    const all = items.filter(i => i.platform === k && i.mv != null).sort((a, b) => a.mv - b.mv);
    const clean = all.filter(i => !i.sus);
    byPlat[k] = clean.length ? clean : all; // 整個平台都可疑時才退而求其次，卡片會標 ⚠
  });
  const bests = P_KEYS.filter(k => settings.platforms[k] && byPlat[k].length).map(k => byPlat[k][0]);
  const winner = bests.reduce((a, b) => (!a || b.mv < a.mv ? b : a), null);
  return { items, M, byPlat, bests, winner };
}

// ---------- 價格紀錄（存在自己的瀏覽器，每個關鍵字每天一筆，以「售價」計，不受省錢設定影響）----------
const normKw = kw => kw.trim().replace(/\s+/g, ' ').toLowerCase();
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const mmdd = d => d.slice(5).replace('-', '/');
function lowFrom(A) {
  const raw = i => A.M.value({ ...i, pay: i.price });
  const best = {}; let low = null;
  P_KEYS.forEach(k => {
    const list = A.byPlat[k].filter(i => !i.sus);
    if (!list.length) return;
    const b = list.reduce((a, x) => (raw(x) < raw(a) ? x : a));
    best[k] = Math.round(raw(b) * 100) / 100;
    if (!low || best[k] < low.mv) low = { p: k, mv: best[k], name: b.name, url: b.url, price: b.price };
  });
  return low && { m: A.M.m, label: A.M.label, digits: A.M.digits, best, low };
}
function recordPrice(kw, resMap) {
  const e = lowFrom(analyze(resMap, kw));
  if (!e) return null;
  const log = store.get('pricelog', {});
  const key = normKw(kw);
  log[key] = [...(log[key] || []).filter(x => x.d !== today()), { d: today(), ...e }].slice(-90);
  // 最多記 60 個關鍵字，太舊的先刪
  const keys = Object.keys(log);
  if (keys.length > 60) keys.sort((a, b) => (log[a].at(-1)?.d || '').localeCompare(log[b].at(-1)?.d || '')).slice(0, keys.length - 60).forEach(k => delete log[k]);
  store.set('pricelog', log);
  return e;
}
const logOf = kw => store.get('pricelog', {})[normKw(kw)] || [];
// 價格走勢小圖：最低點標綠色、最新一點標深色；少於 2 筆不畫
function spark(log, { w = 160, h = 36 } = {}) {
  const pts = log.slice(-30);
  if (pts.length < 2) return '';
  const vs = pts.map(e => e.low.mv), min = Math.min(...vs), max = Math.max(...vs), span = max - min || 1;
  const x = i => (4 + i * (w - 8) / (pts.length - 1)).toFixed(1), y = v => (h - 4 - (v - min) / span * (h - 8)).toFixed(1);
  const iMin = vs.indexOf(min), iLast = vs.length - 1;
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="價格走勢，最低 ${min}">
    <polyline fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" points="${vs.map((v, i) => `${x(i)},${y(v)}`).join(' ')}"/>
    <circle cx="${x(iMin)}" cy="${y(min)}" r="3" fill="#1e9e6a"><title>最低 ${mmdd(pts[iMin].d)}</title></circle>
    <circle cx="${x(iLast)}" cy="${y(vs[iLast])}" r="2.6" fill="#333"><title>最新 ${mmdd(pts[iLast].d)}</title></circle></svg>`;
}

// ---------- 追蹤清單 ----------
let watch = store.get('watch', []); // [{ kw, target }]
const watchOf = kw => watch.find(w => normKw(w.kw) === normKw(kw));
const watchState = { running: false, msg: '' };
function editWatch(kw, label) {
  const w = watchOf(kw);
  const v = prompt(`${w ? '修改' : '追蹤'}「${kw}」\n目標價：${label} 低於多少時標出來？\n（只填數字，例如 2.5；留空＝只記錄價格）`, w?.target ?? '');
  if (v === null) return;
  const target = v.trim() ? parseFloat(v.replace(/[^\d.]/g, '')) : null;
  if (w) w.target = Number.isFinite(target) ? target : null;
  else watch.push({ kw, target: Number.isFinite(target) ? target : null });
  store.set('watch', watch); render(); renderWatch();
}
function unwatch(kw) {
  watch = watch.filter(w => normKw(w.kw) !== normKw(kw));
  store.set('watch', watch); render(); renderWatch();
}
// 依序重查追蹤清單（不開背景分頁，不影響目前的搜尋畫面）
async function checkWatch() {
  if (watchState.running || !watch.length) return;
  if (!MOCK && !bridge.version) return;
  watchState.running = true;
  for (const [n, w] of watch.entries()) {
    watchState.msg = `檢查中 ${n + 1}/${watch.length}：${w.kw}`; renderWatch();
    const resMap = {};
    await Promise.all(P_KEYS.filter(k => settings.platforms[k]).map(async k => {
      try { resMap[k] = await fetchPlatform(k, w.kw, { allowTab: false }); } catch { resMap[k] = { items: [] }; }
    }));
    recordPrice(w.kw, resMap);
  }
  watchState.running = false; watchState.msg = `已檢查完（${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}）`;
  store.set('watchChecked', today());
  renderWatch(); render();
}
function renderWatch() {
  const el = $('#watch');
  if (!watch.length) { el.innerHTML = ''; return; }
  const rows = watch.map(w => {
    const log = logOf(w.kw), last = log.at(-1), prev = log.at(-2);
    const fmt = (e, v) => money(v, e.digits);
    let change = '';
    if (last && prev && prev.m === last.m) {
      const pct = Math.round((last.low.mv / prev.low.mv - 1) * 100);
      change = pct < 0 ? `<span class="down">↓${-pct}%</span>` : pct > 0 ? `<span class="up">↑${pct}%</span>` : '<span class="sub2">持平</span>';
    }
    const hit = last && w.target != null && last.low.mv <= w.target;
    const minEver = log.filter(e => last && e.m === last.m).reduce((a, e) => (!a || e.low.mv < a.low.mv ? e : a), null);
    return `<tr class="${hit ? 'hit' : ''}">
      <td><button class="link" data-wsearch="${esc(w.kw)}">${esc(w.kw)}</button></td>
      <td>${last ? `${esc(last.label)} <b>${fmt(last, last.low.mv)}</b> ${change}<div class="sub2">${esc(PLATFORMS[last.low.p]?.name || '')}・${mmdd(last.d)}</div>` : '<span class="sub2">還沒有紀錄</span>'}</td>
      <td>${minEver && log.length > 1 ? `${fmt(minEver, minEver.low.mv)}<div class="sub2">${mmdd(minEver.d)}</div>` : '<span class="sub2">—</span>'}</td>
      <td class="wspark">${last ? spark(log.filter(e => e.m === last.m), { w: 110, h: 28 }) : ''}</td>
      <td>${w.target != null ? `${last ? money(w.target, last.digits) : w.target}${hit ? '<div class="hitnote">✅ 到價了</div>' : ''}` : '<span class="sub2">未設定</span>'}</td>
      <td class="wact"><button class="link" data-wedit="${esc(w.kw)}" data-label="${esc(last?.label || '單價')}">改目標</button> <button class="link" data-wdel="${esc(w.kw)}">移除</button></td>
    </tr>`;
  }).join('');
  el.innerHTML = `<div class="card watchcard">
    <div class="watchhead"><b>⭐ 追蹤清單</b>
      <button type="button" id="wcheck" ${watchState.running ? 'disabled' : ''}>${watchState.running ? '檢查中…' : '全部重新檢查'}</button>
      <span class="sub2">${esc(watchState.msg)}${watchState.msg ? '・' : ''}每天第一次打開網頁會自動檢查；自動檢查不會開背景分頁，所以酷澎、蝦皮偶爾會漏掉。</span></div>
    <div class="tablecard"><table class="wtable"><thead><tr><th>商品</th><th>最近最低</th><th>看過最低</th><th>走勢</th><th>目標</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
  </div>`;
  $('#wcheck')?.addEventListener('click', checkWatch);
  el.querySelectorAll('[data-wsearch]').forEach(b => b.addEventListener('click', () => { $('#kw').value = b.dataset.wsearch; search(b.dataset.wsearch); }));
  el.querySelectorAll('[data-wedit]').forEach(b => b.addEventListener('click', () => editWatch(b.dataset.wedit, b.dataset.label)));
  el.querySelectorAll('[data-wdel]').forEach(b => b.addEventListener('click', () => { if (confirm(`不再追蹤「${b.dataset.wdel}」？（價格紀錄會保留）`)) unwatch(b.dataset.wdel); }));
}

// ---------- 購物清單湊免運：好幾樣東西，算在哪個平台一起買（或分開買）總價最低 ----------
let cart = store.get('cart', []); // [{ kw, qty }]
const cartState = { running: false, msg: '', result: null };
const cartCache = new Map(); // 關鍵字 → resMap（這次打開網頁期間重複用）
function addToCart(kw, qty = 1) {
  kw = kw.trim();
  if (!kw) return;
  const c = cart.find(x => normKw(x.kw) === normKw(kw));
  if (c) c.qty += qty; else cart.push({ kw, qty });
  store.set('cart', cart); cartState.result = null; renderCart();
}
// 份量：依比較基準取「總共多少」（抽數、ml、g、個數；只看售價時＝1 件）
const amountOf = (i, M) => ({ sheets: i.q.totalSheets, ml: i.q.totalMl, g: i.q.totalG, unit: unitsOf(i.q, M.domUnit) }[M.m] ?? (M.m === 'price' ? 1 : null));
// 每個平台挑一件：份量跟「一般常見的份量」（中位數）差不多（一半～兩倍）裡單價最低的，避免拿整箱跟一包比總價
function pickForCart(A) {
  const amounts = A.items.filter(i => !i.sus && i.mv != null).map(i => amountOf(i, A.M)).filter(Boolean);
  const ref = amounts.length ? median(amounts) : null;
  const picks = {};
  P_KEYS.forEach(k => {
    const list = A.byPlat[k].filter(i => !i.sus);
    if (!list.length) return;
    const near = ref ? list.filter(i => { const a = amountOf(i, A.M); return a && a >= ref / 2 && a <= ref * 2; }) : [];
    picks[k] = (near.length ? near : list)[0];
  });
  return picks;
}
// 一個平台買一批東西的運費：有填省錢設定才算；全部都標免運就不加；滿門檻免運
// 活動：打折算在每件上，滿額折算在整筆上，免運門檻用折後金額
// 一件商品買 qty 件要多少（有多件優惠時：湊滿的組用優惠價，剩下的用原價）
const lineTotal = (it, qty) => {
  const mb = settings.multiBuy !== false && it.multi;
  return mb ? Math.floor(qty / mb.n) * mb.total + (qty % mb.n) * it.price : it.price * qty;
};
function shipFor(k, picked) {
  const c = settings.cost[k] || {};
  const pp = promoPct(k), pf = promoFree(k);
  const fee = k === 'coupang' && settings.coupangWow ? 0 : +c.fee || 0, free = pf ?? (+c.free || 0), rebate = +c.rebate || 0;
  const raw = picked.reduce((s, x) => s + lineTotal(x.it, x.qty), 0);
  const disc = pp ? Math.round(raw * pp.pct) / 100 : raw;
  const pm = promoMinus(k, disc);
  const sub = Math.max(0, disc - (pm ? +pm.off : 0));
  const allFree = picked.every(x => (x.it.tags || []).some(t => /免運/.test(t)));
  const reached = pf != null ? sub >= pf : free && sub >= free;
  const ship = fee && !allFree && !reached ? fee : 0;
  const back = Math.round(sub * rebate) / 100;
  const next = promoMinusNext(k, disc);
  return { sub, raw, promoSave: Math.round((raw - sub) * 100) / 100, promos: [pp, pm].filter(Boolean).map(promoLabel),
    minusGap: next ? { gap: Math.ceil(+next.min - disc), label: promoLabel(next) } : null,
    ship, back, total: sub + ship - back, gap: ship && free ? free - sub : 0 };
}
async function runCart() {
  if (cartState.running || !cart.length) return;
  if (!MOCK && !(await waitForBridge())) { cartState.msg = '還沒偵測到連線元件'; renderCart(); return; }
  cartState.running = true; cartState.result = null;
  const rows = [];
  for (const [n, c] of cart.entries()) {
    cartState.msg = `搜尋中 ${n + 1}/${cart.length}：${c.kw}`; renderCart();
    let resMap = normKw(c.kw) === normKw(state.kw) && P_KEYS.every(k => state.res[k].status !== 'loading') ? state.res : cartCache.get(normKw(c.kw));
    if (!resMap) {
      resMap = {};
      await Promise.all(P_KEYS.filter(k => settings.platforms[k]).map(async k => {
        try { resMap[k] = await fetchPlatform(k, c.kw, { allowTab: true }) || { items: [] }; } catch { resMap[k] = { items: [] }; }
      }));
      cartCache.set(normKw(c.kw), resMap);
    }
    const A = analyze(resMap, c.kw);
    rows.push({ ...c, M: A.M, picks: pickForCart(A) });
  }
  const plats = P_KEYS.filter(k => settings.platforms[k]);
  // 方案一：全部在同一個平台買
  const single = plats.map(k => {
    const picked = rows.filter(r => r.picks[k]).map(r => ({ it: r.picks[k], qty: r.qty }));
    return { k, missing: rows.length - picked.length, ...shipFor(k, picked) };
  });
  const full = single.filter(s => !s.missing && s.sub).sort((a, b) => a.total - b.total);
  // 方案二：每樣挑最便宜的平台（再試著把同平台的湊在一起算運費）
  const split = {};
  rows.forEach(r => {
    const best = plats.filter(k => r.picks[k]).sort((a, b) => r.picks[a].price - r.picks[b].price)[0];
    if (best) (split[best] ||= []).push({ it: r.picks[best], qty: r.qty, kw: r.kw });
  });
  const splitPlan = Object.entries(split).map(([k, picked]) => ({ k, picked, ...shipFor(k, picked) }));
  const splitTotal = splitPlan.reduce((s, p) => s + p.total, 0);
  const splitMissing = rows.filter(r => !plats.some(k => r.picks[k])).length;
  cartState.result = { rows, plats, single, full, splitPlan, splitTotal, splitMissing, net: useNet() };
  cartState.running = false; cartState.msg = '';
  renderCart();
}
function renderCart() {
  const el = $('#cart');
  if (!el) return;
  const R = cartState.result;
  let resultHtml = '';
  if (R) {
    const f = v => money(v);
    const best = R.full[0];
    const advice = [];
    if (best) advice.push(`一次買齊最省：<b>${esc(PLATFORMS[best.k].name)}</b> 共 <b>${f(best.total)}</b>${best.ship ? `（含運 ${f(best.ship)}${best.gap > 0 ? `，再買 ${f(best.gap)} 就免運` : ''}）` : R.net ? '（免運）' : ''}`);
    else advice.push('沒有一個平台買得齊全部，可以看下面分開買的方案。');
    if (R.splitPlan.length > 1 && (!best || R.splitTotal < best.total)) advice.push(`分開買更省：${R.splitPlan.map(p => `${esc(PLATFORMS[p.k].name)} 買 ${p.picked.map(x => esc(x.kw)).join('、')}`).join('；')}，共 <b>${f(R.splitTotal)}</b>${best ? `，比一次買齊省 ${f(best.total - R.splitTotal)}` : ''}${R.splitMissing ? `（有 ${R.splitMissing} 樣哪裡都沒找到）` : ''}。`);
    else if (best && R.splitPlan.length > 1) advice.push(`分開買要 ${f(R.splitTotal)}，運費加起來反而比較貴，建議一次買齊。`);
    if (!R.net) advice.push('<span class="sub2">還沒填「💰 我的省錢設定」，所以總價沒算運費；填了才算得出湊免運。</span>');
    resultHtml = `<ul class="facts">${advice.map(a => `<li>${a}</li>`).join('')}</ul>
      <div class="tablecard"><table class="spec cartt"><thead><tr><th>商品</th>${R.plats.map(k => `<th class="num" style="color:${PLATFORMS[k].color}">${esc(PLATFORMS[k].name)}</th>`).join('')}</tr></thead><tbody>
      ${R.rows.map(r => {
        const prices = R.plats.map(k => r.picks[k]?.price).filter(Boolean), min = Math.min(...prices);
        remember(Object.values(r.picks));
        return `<tr><td>${esc(r.kw)}${r.qty > 1 ? ` ×${r.qty}` : ''}</td>${R.plats.map(k => { const i = r.picks[k]; return i ? `<td class="num ${i.price === min ? 'cheap' : ''}"><a href="${esc(i.url)}" target="_blank" rel="noopener" title="${esc(i.name)}">${f(lineTotal(i, r.qty))}</a><div class="sub2">${esc(i.q.label)}${i.multi && settings.multiBuy !== false && r.qty >= i.multi.n ? `・🎁${esc(i.multi.label)}` : ''}</div>${buyBtn(i)}</td>` : '<td class="num sub2">沒找到</td>'; }).join('')}</tr>`;
      }).join('')}
      <tr class="sum"><td>小計</td>${R.single.map(s => `<td class="num">${s.raw ? f(s.raw) : '—'}${s.missing ? `<div class="sub2">缺 ${s.missing} 樣</div>` : ''}</td>`).join('')}</tr>
      ${R.single.some(s => s.promoSave > 0 || s.minusGap) ? `<tr class="sum"><td>🎉 活動</td>${R.single.map(s => `<td class="num sub2">${s.promoSave > 0 ? `<span class="promotxt">−${money(s.promoSave, s.promoSave % 1 ? 1 : 0)}</span><br>${esc(s.promos.join('＋'))}` : ''}${s.minusGap && s.raw ? `<br>再買 ${f(s.minusGap.gap)} 可${esc(s.minusGap.label)}` : ''}</td>`).join('')}</tr>` : ''}
      ${R.net ? `<tr class="sum"><td>運費／回饋</td>${R.single.map(s => `<td class="num sub2">${s.sub ? (s.ship ? `+${f(s.ship)}` : '免運') + (s.back ? `<br>−${money(s.back, 1)}` : '') + (s.gap > 0 ? `<br>差 ${f(s.gap)} 免運` : '') : ''}</td>`).join('')}</tr>` : ''}
      <tr class="sum total"><td>總計</td>${R.single.map(s => `<td class="num ${best && s === best ? 'cheap' : ''}"><b>${s.sub ? f(s.total) : '—'}</b></td>`).join('')}</tr>
      </tbody></table></div>
      <div class="sub2">每個平台挑的是「一般常見份量」（一半～兩倍）裡單價最低的那件，份量寫在價格下面；那個平台沒有這種份量時，改挑單價最低的。點價格可以去賣場。折價券沒有算。</div>`;
  }
  el.innerHTML = `<details class="card cartcard" ${cart.length ? 'open' : ''}><summary><b>🛒 購物清單湊免運</b> <span class="sub2">${cart.length ? `${cart.length} 樣` : '把要一起買的東西加進來，算在哪裡一起買最便宜'}</span></summary>
    <form id="cartForm" class="cartform"><input type="text" id="cartKw" placeholder="商品關鍵字，例如：舒潔 袖珍包" size="22"> ×<input type="number" id="cartQty" value="1" min="1" max="20"> <button type="submit">加入</button>
      ${state.kw && !cart.some(c => normKw(c.kw) === normKw(state.kw)) ? `<button type="button" class="link" id="cartAddCur">加入目前搜尋「${esc(state.kw)}」</button>` : ''}</form>
    ${cart.length ? `<div class="cartlist">${cart.map((c, i) => `<span class="citem">${esc(c.kw)} ×<input type="number" min="1" max="20" value="${c.qty}" data-cqty="${i}"><button type="button" class="link" data-cdel="${i}" title="移除">✕</button></span>`).join('')}</div>
      <button type="button" id="cartRun" ${cartState.running ? 'disabled' : ''}>${cartState.running ? '比較中…' : '開始比較'}</button> <span class="sub2">${esc(cartState.msg)}</span>` : ''}
    ${resultHtml}</details>`;
  $('#cartForm').addEventListener('submit', e => { e.preventDefault(); addToCart($('#cartKw').value, Math.max(1, +$('#cartQty').value || 1)); });
  $('#cartAddCur')?.addEventListener('click', () => addToCart(state.kw));
  $('#cartRun')?.addEventListener('click', runCart);
  el.querySelectorAll('[data-cqty]').forEach(inp => inp.addEventListener('change', () => { cart[+inp.dataset.cqty].qty = Math.max(1, +inp.value || 1); store.set('cart', cart); cartState.result = null; renderCart(); }));
  el.querySelectorAll('[data-cdel]').forEach(b => b.addEventListener('click', () => { cart.splice(+b.dataset.cdel, 1); store.set('cart', cart); cartState.result = null; renderCart(); }));
}

// ---------- 已決定要買：放選好的「那一件」商品，依平台分組算小計和運費，買完打勾 ----------
let buy = store.get('buy', []); // [{ key, platform, name, price, url, img, qtyLabel, tags, qty, done, d }]
const itemMap = new Map(); // 畫面上出現過的商品（按「＋要買」時用 key 找回來）
const remember = list => list.forEach(i => i && itemMap.set(itemKey(i), i));
const inBuy = key => buy.some(b => b.key === key);
const buyBtn = i => inBuy(itemKey(i)) ? '<span class="buyed">✓ 要買</span>'
  : `<button type="button" class="buybtn" data-buy="${esc(itemKey(i))}" title="加入「已決定要買」">＋要買</button>`;
function addToBuy(key) {
  const i = itemMap.get(key);
  if (!i || inBuy(key)) return;
  buy.push({ key, platform: i.platform, name: i.name, price: i.price, url: i.url, img: i.img, qtyLabel: i.q?.label || '', tags: (i.tags || []).filter(t => /免運/.test(t)), multi: i.multi || null, qty: i.multi ? i.multi.n : 1, done: false, d: today() });
  store.set('buy', buy); renderBuy();
}
// 「＋要買」按鈕：用事件委派，畫面重畫也不用重新綁
document.addEventListener('click', e => {
  const b = e.target.closest('[data-buy]');
  if (!b) return;
  addToBuy(b.dataset.buy);
  b.outerHTML = '<span class="buyed">✓ 要買</span>';
  render(); // 同一件商品在其他地方的按鈕也一起變成「✓ 要買」
  if (cartState.result) renderCart();
});
// 要買清單的分享文字：還沒買的，依平台分組，附小計、運費和連結
function buyShareText() {
  const net = useNet();
  const d = new Date();
  const lines = [`【比價小幫手・要買清單】${d.getMonth() + 1}/${d.getDate()}`];
  let grand = 0;
  P_KEYS.forEach(k => {
    const todo = buy.filter(b => b.platform === k && !b.done);
    if (!todo.length) return;
    const s = shipFor(k, todo.map(b => ({ it: b, qty: b.qty })));
    grand += s.total;
    const extra = [s.promoSave > 0 ? `活動 −${money(s.promoSave)}` : '', net ? (s.ship ? `運費 +${money(s.ship)}` : '免運') : '', s.back ? `回饋 −${money(s.back)}` : ''].filter(Boolean).join('，');
    lines.push('', `▸ ${PLATFORMS[k].name}：${money(s.total)}${extra ? `（${extra}）` : ''}`);
    todo.forEach(b => {
      const mb = settings.multiBuy !== false && b.multi;
      lines.push(`・${b.name}${b.qtyLabel ? `（${b.qtyLabel}）` : ''} ${money(b.price)} ×${b.qty}${mb ? `，${mb.label}` : ''}`, `  ${b.url}`);
    });
  });
  lines.push('', `預估共 ${money(grand)}${net ? '（含運費、回饋）' : '（沒算運費）'}，價格是加入清單時的價格，下單前請確認。`);
  return lines.join('\n');
}
function renderBuy() {
  const el = $('#buy');
  if (!el) return;
  if (!buy.length) { el.innerHTML = ''; return; }
  const groups = P_KEYS.map(k => ({ k, list: buy.filter(b => b.platform === k) })).filter(g => g.list.length);
  const net = useNet();
  let grand = 0;
  const html = groups.map(g => {
    const todo = g.list.filter(b => !b.done);
    const s = todo.length ? shipFor(g.k, todo.map(b => ({ it: b, qty: b.qty }))) : null;
    if (s) grand += s.total;
    return `<div class="buygroup" style="--pc:${PLATFORMS[g.k].color}">
      <div class="bghead"><b>${esc(PLATFORMS[g.k].name)}</b> ${s ? `小計 ${money(s.raw)}${s.promoSave > 0 ? `・<span class="promotxt">🎉 ${esc(s.promos.join('＋'))} −${money(s.promoSave, s.promoSave % 1 ? 1 : 0)}</span>` : ''}${s.minusGap ? `・<span class="gapnote">再買 ${money(s.minusGap.gap)} 可${esc(s.minusGap.label)}</span>` : ''}${net ? (s.ship ? `・運費 +${money(s.ship)}${s.gap > 0 ? `・<span class="gapnote">再買 ${money(s.gap)} 就免運</span>` : ''}` : '・免運') : ''}${s.back ? `・回饋 −${money(s.back, 1)}` : ''}・<b>${money(s.total)}</b>` : '<span class="sub2">都買好了</span>'}</div>
      ${g.list.map(b => `<div class="bitem ${b.done ? 'done' : ''}">
        <input type="checkbox" data-bdone="${esc(b.key)}" ${b.done ? 'checked' : ''} title="買好了打勾">
        <img src="${esc(b.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">
        <a href="${esc(b.url)}" target="_blank" rel="noopener" title="${esc(b.name)}">${esc(b.name)}</a>
        <span class="sub2">${esc(b.qtyLabel)}・${mmdd(b.d)} 加入${b.multi && settings.multiBuy !== false ? `・<span class="promotxt">🎁 ${esc(b.multi.label)}：買 ${b.multi.n} 件 ${money(b.multi.total)}</span>` : ''}</span>
        <span class="bprice">${money(b.price)} ×<input type="number" min="1" max="50" value="${b.qty}" data-bqty="${esc(b.key)}"></span>
        <button type="button" class="link" data-bdel="${esc(b.key)}" title="移除">✕</button></div>`).join('')}</div>`;
  }).join('');
  const doneN = buy.filter(b => b.done).length;
  el.innerHTML = `<div class="card buycard"><div class="watchhead"><b>✅ 已決定要買</b> <span class="sub2">還沒買 ${buy.length - doneN} 樣，預估 <b>${money(grand)}</b>${net ? '（含運費、回饋）' : ''}</span>
      ${buy.length > doneN ? '<button type="button" id="buyLine">💬 傳到 LINE</button> <button type="button" class="link" id="buyCopy">複製清單</button>' : ''}
      ${doneN ? `<button type="button" class="link" id="buyClear">清掉已買的 ${doneN} 樣</button>` : ''}</div>
    ${html}
    <div class="sub2">價格是加入當時的價格，下單前點商品名稱到賣場確認。${net ? '' : '在「💰 我的省錢設定」填運費，就會幫你算差多少免運。'}</div></div>`;
  const find = k => buy.find(b => b.key === k);
  const save = () => { store.set('buy', buy); renderBuy(); };
  el.querySelectorAll('[data-bdone]').forEach(c => c.addEventListener('change', () => { find(c.dataset.bdone).done = c.checked; save(); }));
  el.querySelectorAll('[data-bqty]').forEach(c => c.addEventListener('change', () => { find(c.dataset.bqty).qty = Math.max(1, +c.value || 1); save(); }));
  el.querySelectorAll('[data-bdel]').forEach(c => c.addEventListener('click', () => { buy = buy.filter(b => b.key !== c.dataset.bdel); save(); render(); }));
  $('#buyClear')?.addEventListener('click', () => { buy = buy.filter(b => !b.done); save(); render(); });
  $('#buyLine')?.addEventListener('click', () => window.open(`https://line.me/R/share?text=${encodeURIComponent(buyShareText())}`, '_blank', 'noopener'));
  $('#buyCopy')?.addEventListener('click', async e => {
    const b = e.target;
    try { await navigator.clipboard.writeText(buyShareText()); b.textContent = '✅ 已複製'; }
    catch { prompt('複製下面的文字：', buyShareText()); }
    setTimeout(() => { b.textContent = '複製清單'; }, 2500);
  });
}

// ---------- 同規格比價：同樣份量在各平台的最低價 ----------
function specGroups(items, M) {
  const keyOf = i => {
    const q = i.q;
    switch (M.m) {
      case 'sheets': return q.sheetsEach && q.totalSheets ? [`s${q.sheetsEach}|${q.totalSheets}`, `每包${q.sheetsEach}抽 × ${Math.round(q.totalSheets / q.sheetsEach)}包`, q.totalSheets] : null;
      case 'unit': { const n = unitsOf(q, M.domUnit); return n ? [`u${n}`, `${n}${M.domUnit}`, n] : null; }
      case 'ml': return q.totalMl ? [`m${Math.round(q.totalMl)}`, q.totalMl >= 1000 ? `共 ${+(q.totalMl / 1000).toFixed(2)} L` : `共 ${Math.round(q.totalMl)} ml`, q.totalMl] : null;
      case 'g': return q.totalG ? [`g${Math.round(q.totalG)}`, q.totalG >= 1000 ? `共 ${+(q.totalG / 1000).toFixed(2)} kg` : `共 ${Math.round(q.totalG)} g`, q.totalG] : null;
      default: return null;
    }
  };
  const groups = new Map();
  for (const i of items) {
    if (i.sus || i.mv == null) continue;
    const k = keyOf(i);
    if (!k) continue;
    const g = groups.get(k[0]) || { label: k[1], size: k[2], cells: {} };
    if (!g.cells[i.platform] || i.pay < g.cells[i.platform].pay) g.cells[i.platform] = i;
    groups.set(k[0], g);
  }
  return [...groups.values()].filter(g => Object.keys(g.cells).length >= 2)
    .sort((a, b) => Object.keys(b.cells).length - Object.keys(a.cells).length || a.size - b.size).slice(0, 10);
}

// 分享用的文字：各平台最划算＋連結（傳到 LINE 或複製）
function buildShareText({ M, byPlat, winner, net }) {
  const f = v => money(v, M.digits);
  const d = new Date();
  const lines = [`【比價小幫手】${state.kw}（${d.getMonth() + 1}/${d.getDate()}，依${M.label}${net ? '・到手價' : ''}）`];
  const mt = i => i.multi ? `，${i.multi.label}要買${i.multi.n}件` : '';
  if (winner) lines.push(`🏆 最划算：${PLATFORMS[winner.platform].name} ${M.m === 'price' ? '' : M.label + ' '}${f(winner.mv)}（${winner.q.label}，${money(winner.price)}${mt(winner)}）`, winner.url);
  P_KEYS.filter(k => settings.platforms[k] && byPlat[k][0] && byPlat[k][0] !== winner).forEach(k => {
    const b = byPlat[k][0];
    lines.push(`・${PLATFORMS[k].name}：${f(b.mv)}（${b.q.label}，${money(b.price)}${mt(b)}）${b.url}`);
  });
  lines.push('', `自己查：${location.origin}${location.pathname}?q=${encodeURIComponent(state.kw)}`);
  return lines.join('\n');
}

// 標籤顏色：預購＝橘色提醒，折扣/免運/折價券＝綠色
const tagCls = t => /預購/.test(t) ? 'w' : /折|免運|贈|送/.test(t) ? 'p' : '';
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

// ---------- 畫面 ----------
// 比較基準選單：固定選項＋「每片／每顆／每捲…」（搜尋結果裡出現過的單位才列出）
let seenUnits = [];
function metricOptions() {
  const units = [...new Set([...seenUnits, ...(settings.metric.startsWith('u:') ? [settings.metric.slice(2)] : [])])];
  const opts = [['auto', '自動判斷'], ['sheets', '每100抽（面紙）'], ['unit', '每單位（自動選最常見的）'], ['ml', '每100ml'], ['g', '每100g'],
    ...units.map(u => [`u:${u}`, `每${u}`]), ['price', '只看售價']];
  return opts.map(([v, t]) => `<option value="${esc(v)}" ${settings.metric === v ? 'selected' : ''}>${esc(t)}</option>`).join('');
}
function refreshMetricOptions(items) {
  const cnt = {};
  items.forEach(i => { if (i.q.unit !== '件') cnt[i.q.unit] = (cnt[i.q.unit] || 0) + 1; });
  const units = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
  if (units.join() === seenUnits.join()) return;
  seenUnits = units;
  const sel = $('#metric');
  if (sel && document.activeElement !== sel) sel.innerHTML = metricOptions();
}
// 🎉 活動折扣：輸入表單＋清單（在「我的省錢設定」裡）
const mdText = d => (d ? `${+d.slice(5, 7)}/${+d.slice(8, 10)}` : '');
function promoBoxHtml() {
  const st = { live: '進行中', soon: '還沒開始', over: '已結束' };
  const rows = settings.promos.map(p => {
    const s = promoStatus(p);
    const period = p.start || p.end ? `${mdText(p.start) || '現在'}～${mdText(p.end) || '不限'}` : '不限期間';
    return `<div class="prow ${s} ${p.on === false ? 'off' : ''}">
      <label><input type="checkbox" data-pon="${esc(p.id)}" ${p.on !== false ? 'checked' : ''} title="勾選＝比價時套用"> <b>${esc(PLATFORMS[p.platform]?.name || p.platform)}</b> ${esc(promoLabel(p))}</label>
      <span class="sub2">${esc(period)}${p.note ? '・' + esc(p.note) : ''}</span>
      <span class="pst">${st[s]}</span>
      <button type="button" class="link" data-pdel="${esc(p.id)}" title="刪除">✕</button></div>`;
  }).join('');
  const over = settings.promos.filter(p => promoStatus(p) === 'over').length;
  return `<div class="promobox"><div><b>🎉 活動折扣</b> <span class="sub2">看到平台在辦活動（例如康是美 1212 全館 85 折、滿千折百）就填進來，比價時會算進到手價；過了結束日自動不算。限 App、要領券、部分商品不適用的，結帳時以實際為準。</span></div>
    ${rows ? `<div class="plist">${rows}</div>` : ''}
    ${over ? `<button type="button" class="link" id="promoClean">清掉已結束的 ${over} 個</button>` : ''}
    <form id="promoForm" class="promoform">
      <select id="pPlat">${P_KEYS.map(k => `<option value="${k}">${esc(PLATFORMS[k].name)}</option>`).join('')}</select>
      <select id="pType"><option value="pct">打折</option><option value="minus">滿額折</option><option value="ship">活動免運</option></select>
      <span data-pt="pct"><input type="number" id="pPct" min="1" max="99" step="0.5" placeholder="85"> 折</span>
      <span data-pt="minus" hidden>滿 $<input type="number" id="pMin" min="0" placeholder="1000"> 折 $<input type="number" id="pOff" min="1" placeholder="100"></span>
      <span data-pt="ship" hidden>滿 $<input type="number" id="pFree" min="0" placeholder="0"> 免運 <span class="sub2">（0＝全館免運）</span></span>
      <span>期間 <input type="date" id="pStart" value="${todayStr()}"> ～ <input type="date" id="pEnd"></span>
      <input type="text" id="pNote" placeholder="備註（可不填），例如：限 App" size="16">
      <button type="submit">新增活動</button> <span class="sub2" id="pErr"></span>
    </form></div>`;
}
function bindPromoBox(done) {
  const form = $('#promoForm');
  if (!form) return;
  const showType = () => form.querySelectorAll('[data-pt]').forEach(s => { s.hidden = s.dataset.pt !== $('#pType').value; });
  $('#pType').addEventListener('change', showType);
  form.addEventListener('submit', e => {
    e.preventDefault();
    const type = $('#pType').value, err = m => { $('#pErr').textContent = m; };
    const p = { id: 'p' + Date.now().toString(36), platform: $('#pPlat').value, type, start: $('#pStart').value, end: $('#pEnd').value, note: $('#pNote').value.trim(), on: true };
    if (type === 'pct') {
      let v = parseFloat($('#pPct').value);
      if (v > 0 && v <= 10) v *= 10; // 「8.5折」也看得懂
      if (!(v > 0 && v < 100)) return err('請填幾折，例如 85（＝85折）或 9（＝9折）');
      p.pct = Math.round(v * 10) / 10;
    } else if (type === 'minus') {
      p.min = Math.max(0, +$('#pMin').value || 0); p.off = +$('#pOff').value || 0;
      if (!(p.off > 0)) return err('請填滿多少折多少，例如滿 1000 折 100');
    } else p.free = Math.max(0, +$('#pFree').value || 0);
    if (p.start && p.end && p.end < p.start) return err('結束日比開始日早');
    settings.promos.push(p); done();
  });
  $('#controls').querySelectorAll('[data-pon]').forEach(c => c.addEventListener('change', () => { settings.promos.find(p => p.id === c.dataset.pon).on = c.checked; done(); }));
  $('#controls').querySelectorAll('[data-pdel]').forEach(b => b.addEventListener('click', () => { settings.promos = settings.promos.filter(p => p.id !== b.dataset.pdel); done(); }));
  $('#promoClean')?.addEventListener('click', () => { settings.promos = settings.promos.filter(p => promoStatus(p) !== 'over'); done(); });
}
function renderControls() {
  $('#controls').innerHTML = `
    <div class="crow"><span class="clabel">🛍️ 要比的平台</span>
      <div class="chips">${P_KEYS.map(k => `<label class="chip" style="--pc:${PLATFORMS[k].color}"><input type="checkbox" data-plat="${k}" ${settings.platforms[k] ? 'checked' : ''}><span class="dot" style="background:${PLATFORMS[k].color}"></span>${esc(PLATFORMS[k].name)}</label>`).join('')}</div></div>
    <div class="crow"><span class="clabel">🔍 篩選</span>
      <label class="inline"><input type="checkbox" id="strict" ${settings.strict ? 'checked' : ''}>標題要包含所有關鍵字</label>
      <label class="inline" title="蝦皮商城＝品牌官方、大型通路等認證賣場，排除個人賣家和代購"><input type="checkbox" id="shopeeMall" ${settings.shopeeMall ? 'checked' : ''}>蝦皮只看商城</label>
      <label class="inline"><input type="checkbox" id="hideAds" ${settings.hideAds ? 'checked' : ''}>隱藏廣告</label>
      <label class="inline" title="平台標籤寫「買一送一」「第2件4折」「2件77折」時，用買到優惠件數的平均每件價格來比"><input type="checkbox" id="multiBuy" ${settings.multiBuy !== false ? 'checked' : ''}>🎁 多件優惠算進單價</label>
      <label class="inline">比較基準 <select id="metric">${metricOptions()}</select></label></div>
    <div class="crow"><span class="clabel">🚫 不要的字</span>
      <span class="inline excl"><input type="text" id="exclude" value="${esc(settings.exclude)}" placeholder="空格分開，例如：濕紙巾 紙手帕" size="20">
      <span class="quick">${EXCLUDE_QUICK.map(w => `<button type="button" data-ex="${esc(w)}" class="${exWords().includes(w) ? 'on' : ''}">${esc(w)}</button>`).join('')}</span></span></div>
    <details class="costbox"><summary>💰 我的省錢設定（算到手價）<span id="costOn">${useNet() ? '・已啟用' : ''}</span>${(() => { const n = settings.promos.filter(p => p.on !== false && promoStatus(p) === 'live').length; return n ? `<span class="promoon">🎉 ${n} 個活動進行中</span>` : ''; })()}</summary>
      <div class="sub2">依你自己的情況填，只存在這個瀏覽器，留空就不算。商品有標「免運」的不加運費；折價券因人而異，不算進去。</div>
      <div class="presetbar"><button type="button" id="costPreset">一鍵填入建議運費（超商取貨）</button>
        <button type="button" class="link" id="costClear">清空運費</button>
        <span class="sub2">建議值是 ${COST_PRESET.checked} 查的各平台一般規則（非付費會員），只會填運費和門檻，不會動你的回饋 %。屈臣氏、康是美、寶雅還沒有建議值，請看結帳頁自己填。有免運券或活動時以結帳頁為準。</span></div>
      <label class="inline wow"><input type="checkbox" id="coupangWow" ${settings.coupangWow ? 'checked' : ''}>我是酷澎 WOW 會員（酷澎不算運費）</label>
      <table class="costtable"><thead><tr><th>平台</th><th>單買運費</th><th>滿多少免運</th><th>信用卡／點數回饋</th></tr></thead><tbody>
      ${P_KEYS.map(k => `<tr><td>${esc(PLATFORMS[k].name)}</td>
        <td>$ <input type="number" min="0" data-cost="${k}" data-f="fee" value="${esc(settings.cost[k].fee)}" placeholder="例如 60"></td>
        <td>$ <input type="number" min="0" data-cost="${k}" data-f="free" value="${esc(settings.cost[k].free)}" placeholder="例如 490"></td>
        <td><input type="number" min="0" max="100" step="0.1" data-cost="${k}" data-f="rebate" value="${esc(settings.cost[k].rebate)}" placeholder="例如 3"> %</td></tr>`).join('')}
      </tbody></table>
      ${promoBoxHtml()}
    </details>`;
  const save = () => { store.set('settings', settings); render(); };
  const fillCost = vals => {
    P_KEYS.forEach(k => Object.assign(settings.cost[k], vals(k)));
    store.set('settings', settings);
    renderControls(); $('#controls .costbox').open = true; render();
  };
  bindPromoBox(() => { store.set('settings', settings); renderControls(); $('#controls .costbox').open = true; render(); renderBuy(); if (cartState.result) renderCart(); });
  $('#costPreset').addEventListener('click', () => fillCost(k => COST_PRESET.values[k] || {}));
  $('#costClear').addEventListener('click', () => fillCost(() => ({ fee: '', free: '' })));
  $('#controls').querySelectorAll('[data-cost]').forEach(inp => inp.addEventListener('input', () => {
    settings.cost[inp.dataset.cost][inp.dataset.f] = inp.value;
    $('#costOn').textContent = useNet() ? '・已啟用' : '';
    save();
  }));
  $('#controls').querySelectorAll('[data-plat]').forEach(cb => cb.addEventListener('change', () => {
    settings.platforms[cb.dataset.plat] = cb.checked; save();
    if (cb.checked && state.kw && state.res[cb.dataset.plat].status !== 'ok') runPlatform(cb.dataset.plat, state.kw, state.token);
  }));
  $('#strict').addEventListener('change', e => { settings.strict = e.target.checked; save(); });
  $('#hideAds').addEventListener('change', e => { settings.hideAds = e.target.checked; save(); });
  $('#multiBuy').addEventListener('change', e => { settings.multiBuy = e.target.checked; save(); renderBuy(); if (cartState.result) renderCart(); });
  $('#shopeeMall').addEventListener('change', e => {
    settings.shopeeMall = e.target.checked; save();
    if (state.kw && settings.platforms.shopee) runPlatform('shopee', state.kw, state.token);
  });
  $('#exclude').addEventListener('input', e => {
    settings.exclude = e.target.value; save();
    $('#controls').querySelectorAll('[data-ex]').forEach(b => b.classList.toggle('on', exWords().includes(b.dataset.ex)));
  });
  $('#controls').querySelectorAll('[data-ex]').forEach(b => b.addEventListener('click', () => {
    const w = exWords(), x = b.dataset.ex;
    settings.exclude = (w.includes(x) ? w.filter(t => t !== x) : [...w, x]).join(' ');
    $('#exclude').value = settings.exclude;
    b.classList.toggle('on', !w.includes(x));
    save();
  }));
  $('#coupangWow').addEventListener('change', e => { settings.coupangWow = e.target.checked; save(); });
  $('#metric').addEventListener('change', e => { settings.metric = e.target.value; save(); });
}
// 常買：自己釘選的關鍵字，放在搜尋框下面，一點就比
let fav = store.get('fav', []);
const isFav = kw => fav.some(f => normKw(f) === normKw(kw));
function toggleFav(kw) {
  kw = kw.trim();
  if (!kw) return;
  fav = isFav(kw) ? fav.filter(f => normKw(f) !== normKw(kw)) : [...fav, kw].slice(-16);
  store.set('fav', fav); renderHistory(); render();
}
function renderHistory() {
  const rest = history.filter(h => !isFav(h));
  $('#history').innerHTML = (fav.length ? `<div class="favrow"><span class="clabel">⭐ 常買</span>${fav.map(h => `<span class="favchip"><button type="button" data-h="${esc(h)}">${esc(h)}</button><button type="button" class="x" data-unfav="${esc(h)}" title="從常買移除">✕</button></span>`).join('')}</div>` : '')
    + (rest.length ? `<div>最近搜尋：${rest.map(h => `<span class="hchip"><button type="button" data-h="${esc(h)}">${esc(h)}</button><button type="button" class="pin" data-fav="${esc(h)}" title="加到常買">☆</button></span>`).join('')}${fav.length ? '' : ' <span class="sub2">按 ☆ 可以加到「常買」，之後一點就比</span>'}</div>` : '');
  $('#history').querySelectorAll('[data-h]').forEach(b => b.addEventListener('click', () => { $('#kw').value = b.dataset.h; search(b.dataset.h); }));
  $('#history').querySelectorAll('[data-fav]').forEach(b => b.addEventListener('click', () => toggleFav(b.dataset.fav)));
  $('#history').querySelectorAll('[data-unfav]').forEach(b => b.addEventListener('click', () => toggleFav(b.dataset.unfav)));
}

function render() {
  const el = $('#results');
  if (!state.kw) {
    const ex = ['舒潔 袖珍包', '洗衣精 補充包', '美若康 保養液', '惹我 眉筆'];
    el.innerHTML = `<div class="empty-hint"><span class="pig" aria-hidden="true">🐷</span>
      <h3>今天想買什麼呢？</h3>
      <div>輸入商品名稱按「比價」，小豬幫你翻遍 7 個平台找最划算的。<br>關鍵字寫「品牌＋品名」最準，例如「舒潔 袖珍包」比「衛生紙」好。</div>
      <div class="examples">${ex.map(k => `<button type="button" data-ex-search="${esc(k)}">🔍 ${esc(k)}</button>`).join('')}</div></div>`;
    el.querySelectorAll('[data-ex-search]').forEach(b => b.addEventListener('click', () => { $('#kw').value = b.dataset.exSearch; search(b.dataset.exSearch); }));
    return;
  }
  if (!MOCK && !bridge.version) {
    el.innerHTML = `<div class="banner" style="border-color:#f5b5ad;background:#fff4f2">
      <h2>⚠ 還沒偵測到「比價小幫手 連線元件」，所以沒辦法搜尋</h2>
      請逐項檢查，每改一項都要<b>重新整理這一頁</b>：
      <ol>
        <li>已安裝 Tampermonkey（篡改猴），而且在 <code>chrome://extensions</code> 裡是開啟的。</li>
        <li>在 <code>chrome://extensions</code> → 篡改猴「詳細資料」→ <b>「允許使用者指令碼」</b>已打開（這個最常漏掉）。</li>
        <li>點瀏覽器右上角的篡改猴圖示，清單裡有「比價小幫手 連線元件」，而且開關是開的。沒有的話點上面的「安裝連線元件」。</li>
        <li>以上都確認了還是不行：<b>把瀏覽器整個關掉（所有視窗）再重開</b>，再打開這個網頁。剛打開「允許使用者指令碼」時通常要這樣才會生效。</li>
      </ol></div>`;
    return;
  }
  const { items, M, byPlat, bests, winner } = analyze(state.res, state.kw);
  const net = useNet();
  refreshMetricOptions(items);
  remember(items);

  // 狀態列
  const statusHtml = `<div class="status">${P_KEYS.map(k => {
    const r = state.res[k], p = PLATFORMS[k];
    const extra = r.status === 'err' ? (r.flags?.needLogin ? ` <a href="${p.home}" target="_blank" rel="noopener">去登入</a>，再` : r.flags?.blocked ? ` <a href="${p.home}" target="_blank" rel="noopener">先開一次首頁</a>，再` : ' ') + `<button class="link" data-retry="${k}">重試</button>` : '';
    const shown = items.filter(i => i.platform === k).length;
    return `<div class="card st ${r.status === 'err' ? 'err' : ''}" style="--pc:${p.color}">
      <b>${r.status === 'loading' ? '<span class="spin"></span>' : ''}${esc(p.name)}</b>
      <span class="msg">${esc(r.msg)}${r.status === 'ok' && r.items.length && shown !== r.items.length ? `，符合條件 ${shown} 筆 <button class="link" data-filtered="${k}">${state.filteredOpen === k ? '收起' : `看被濾掉的 ${r.items.length - shown} 筆`}</button>` : ''}${r.status === 'ok' && r.items.length && !shown && settings.strict && r.items.every(it => !matchesAll(it.name, state.kw)) ? '<br><span class="sub2">都被「標題要包含所有關鍵字」擋掉了，可以取消勾選，或把關鍵字拆短一點（例如「美若康 保養液」）</span>' : ''}${extra}</span>
      ${r.status !== 'off' ? `<a class="sub2" href="${esc(p.searchPage(state.kw, settings))}" target="_blank" rel="noopener">開原始搜尋頁 ↗</a>` : ''}
    </div>`;
  }).join('')}</div>`;

  // 被濾掉的商品（點狀態列的「看被濾掉的 N 筆」）
  let filteredHtml = '';
  const fk = state.filteredOpen;
  if (fk && settings.platforms[fk]) {
    const list = (state.res[fk].items || []).map(it => ({ it, why: filterReason(it, state.kw) })).filter(x => x.why);
    if (list.length) filteredHtml = `<div class="card filtered"><h3>${esc(PLATFORMS[fk].name)} 被濾掉的 ${list.length} 筆 <button class="link" data-filtered="${fk}">收起</button></h3>
      <div class="sub2">這些有搜到，但不符合上面的條件，所以沒有拿來比價。如果裡面有你要的，可以取消勾選「標題要包含所有關鍵字」、調整排除字，或換個關鍵字。</div>
      <ul>${list.slice(0, 40).map(({ it, why }) => `<li><a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.name)}</a> <span class="price">${money(it.price)}</span> <span class="why">${esc(why)}</span></li>`).join('')}</ul>
      ${list.length > 40 ? `<div class="sub2">只列前 40 筆</div>` : ''}</div>`;
  }

  // 各平台最划算
  const fmtM = v => v == null ? '無法換算' : money(v, M.digits);
  const multiNote = i => i.multi ? `<br><span class="promotxt">🎁 ${esc(i.multi.label)}：買 ${i.multi.n} 件 ${money(i.multi.total)}，每件 ${money(i.multi.total / i.multi.n, i.multi.total % i.multi.n ? 1 : 0)}</span>` : '';
  const costNote = i => [i.cost.promoSave > 0 ? `🎉 ${i.cost.promos.join('＋')} −${money(i.cost.promoSave, i.cost.promoSave % 1 ? 1 : 0)}` : '', i.cost.ship ? `含運 ${money(i.cost.ship)}` : '', i.cost.back ? `回饋 −${money(i.cost.back, i.cost.back % 1 ? 1 : 0)}` : '', i.cost.gap > 0 ? `差 ${money(i.cost.gap)} 免運` : '', i.cost.bundle ? `買 ${i.cost.bundle.n} 組免運，每組 ${money(i.cost.bundle.each)}` : ''].filter(Boolean);
  const bestHtml = `<h2 class="sec"><span class="ico">🏆</span>各平台最划算 <small>依「${esc(M.label)}」比較${net ? '・已算進運費和回饋（到手價）' : ''}${settings.metric === 'auto' ? '（自動判斷，可在上方切換）' : ''}${M.fellBack ? `（你選的「每${esc(M.fellBack)}」這次都換算不了，先用自動判斷）` : ''}</small></h2>
    <div class="best">${P_KEYS.filter(k => settings.platforms[k]).map(k => {
      const p = PLATFORMS[k], b = byPlat[k][0], r = state.res[k];
      if (!b) return `<div class="card bc empty" style="--pc:${p.color}"><span class="plat">${esc(p.name)}</span>${r.status === 'loading' ? '<span><span class="spin"></span>搜尋中…</span>' : '沒有可比較的商品'}</div>`;
      const runners = byPlat[k].slice(1, 3);
      return `<div class="card bc ${b === winner && bests.length > 1 ? 'win' : ''}" style="--pc:${p.color}">
        ${b === winner && bests.length > 1 ? '<span class="ribbon">👑 全場最划算</span>' : ''}
        <span class="plat">${esc(p.name)}</span>
        <img src="${esc(b.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">
        <div class="name" title="${esc(b.name)}">${esc(b.name)}</div>
        <div class="metric">${fmtM(b.mv)} <small>${M.m === 'price' ? '' : esc(M.label)}</small></div>
        <div class="price">售價 ${money(b.price)}${b.origPrice && b.origPrice > b.price ? ` <s>${money(b.origPrice)}</s>` : ''}・${esc(b.q.label)}${b.priceRange ? ' ⚠多規格' : ''}${multiNote(b)}
          ${net ? `<br><b>${b.multi ? `買 ${b.multi.n} 件到手` : '到手'} ${money(b.cost.net)}</b>${costNote(b).length ? `（${costNote(b).join('・')}）` : ''}` : ''}<br>${esc(b.shop)}</div>
        ${b.sus ? '<div class="susnote">⚠ 這個平台找不到數量確定的商品，數量或價格請點進去確認</div>' : ''}
        <a class="go" href="${esc(b.url)}" target="_blank" rel="noopener">前往賣場</a>
        <div class="buyrow">${buyBtn(b)}</div>
        <div class="runner">${runners.length ? `<div class="rtitle">這家的第 2、3 便宜</div>${runners.map((x, n) => `<a href="${esc(x.url)}" target="_blank" rel="noopener" title="${esc(x.name)}"><span class="rk">第${n + 2}</span><b>${fmtM(x.mv)}</b><span class="rn">${esc(x.name)}</span></a>`).join('')}` : '<div class="rtitle">這家只有這一件可以比</div>'}</div>
      </div>`;
    }).join('')}</div>`;

  // 分析
  let analysisHtml = '';
  if (bests.length) {
    const rows = P_KEYS.filter(k => byPlat[k].length).map(k => ({ k, best: byPlat[k][0].mv, med: median(byPlat[k].map(i => i.mv)), n: byPlat[k].length }));
    const max = Math.max(...rows.map(r => r.med || r.best)) || 1;
    const worst = bests.reduce((a, b) => (b.mv > a.mv ? b : a));
    const facts = [];
    if (winner) facts.push(`最划算的是 <b>${esc(PLATFORMS[winner.platform].name)}</b>：${esc(M.label)} ${fmtM(winner.mv)}（${esc(winner.q.label)}，售價 ${money(winner.price)}）。`);
    if (winner && worst !== winner) facts.push(`比各平台最佳價中最貴的 ${esc(PLATFORMS[worst.platform].name)}（${fmtM(worst.mv)}）便宜約 <b>${Math.round((1 - winner.mv / worst.mv) * 100)}%</b>。`);
    if (winner && M.m !== 'price') {
      const cheapestTotal = items.filter(i => i.mv != null).sort((a, b) => a.price - b.price)[0];
      if (cheapestTotal && cheapestTotal !== winner) facts.push(`售價最低的是 ${esc(PLATFORMS[cheapestTotal.platform].name)} ${money(cheapestTotal.price)}（${esc(cheapestTotal.q.label)}），但換算後${esc(M.label)} ${fmtM(cheapestTotal.mv)}，買大包裝比較划算。`);
    }
    const unconv = items.filter(i => i.mv == null).length;
    if (unconv) facts.push(`有 ${unconv} 筆商品名稱看不出數量，沒有列入比較（列在表格最下面，可以手動填數量）。`);
    const sus = items.filter(i => i.sus && i.mv != null).length;
    if (sus) facts.push(`有 ${sus} 筆價格比行情便宜一半以上、數量寫成範圍，或是蝦皮多規格，<b>先不選為最划算</b>（表格裡標 ⚠；確認後點數量修正，就會列入比較）。`);
    if (net) facts.push(`已把你填的運費和回饋算進去（到手價）${settings.coupangWow ? '，酷澎以 WOW 會員不算運費' : ''}；折價券沒有算。`);
    const multiN = items.filter(i => i.multi && i.mv != null).length;
    if (multiN) facts.push(`🎁 有 ${multiN} 筆有平台標的多件優惠（買一送一、第2件4折、2件77折…），單價是用「買到優惠件數的平均每件」算的，<b>要一次買那麼多件才有這個價</b>。不想算進去，可以在上面「🔍 篩選」取消勾選「多件優惠算進單價」。`);
    else if (settings.multiBuy !== false && items.some(i => i.platform === 'cosmed' || i.platform === 'poya')) facts.push('康是美、寶雅的搜尋結果不會顯示買一送一這類活動，如果賣場頁有寫，請自己換算。');
    const livePromos = P_KEYS.filter(k => settings.platforms[k]).flatMap(k => activePromos(k));
    if (livePromos.length) facts.push(`🎉 已套用你填的活動：${livePromos.map(p => `${esc(PLATFORMS[p.platform].name)} ${esc(promoLabel(p))}${p.end ? `（到 ${mdText(p.end)}）` : ''}`).join('、')}。活動常有排除商品，結帳時以實際為準。`);
    // 湊免運：一次買幾組到門檻後，有沒有比目前最划算更便宜
    if (winner) {
      const b = items.filter(i => i.bundleMv != null && !i.sus && i.bundleMv < winner.mv).sort((a, c) => a.bundleMv - c.bundleMv)[0];
      if (b) {
        const bd = b.cost.bundle;
        const who = b === winner ? '上面最划算的這件' : `${esc(PLATFORMS[b.platform].name)}「${esc(b.name.slice(0, 30))}${b.name.length > 30 ? '…' : ''}」`;
        facts.push(`💡 <b>湊免運更省</b>：${who}一次買 <b>${bd.n} 組</b>（共 ${money(bd.total)}，到免運門檻），每組到手 ${money(bd.each)}，${esc(M.label)} <b>${fmtM(b.bundleMv)}</b>，比單買的最划算（${fmtM(winner.mv)}）再便宜約 ${Math.round((1 - b.bundleMv / winner.mv) * 100)}%。用得完再買。`);
      }
    }
    const exN = excludedCount();
    if (exN) facts.push(`依排除字（${esc(settings.exclude)}）隱藏了 ${exN} 筆。`);
    // 價格紀錄：跟以前查的比（以售價計）
    const done = P_KEYS.every(k => state.res[k].status !== 'loading');
    const cur = done ? lowFrom({ M, byPlat }) : null;
    const log = logOf(state.kw).filter(e => cur && e.m === cur.m);
    const past = log.filter(e => e.d !== today());
    let histHtml = '';
    if (cur && past.length) {
      const prev = past.at(-1), low = past.reduce((a, e) => (e.low.mv < a.low.mv ? e : a));
      const f = v => money(v, M.digits);
      const pct = Math.round((cur.low.mv / prev.low.mv - 1) * 100);
      facts.push(`上次查（${mmdd(prev.d)}）最低 ${f(prev.low.mv)}，現在 ${f(cur.low.mv)}：${pct < 0 ? `<b class="down">便宜 ${-pct}%</b>` : pct > 0 ? `<b class="up">貴了 ${pct}%</b>` : '一樣'}${net ? '（以售價計）' : ''}。`);
      if (cur.low.mv <= low.low.mv) facts.push('🎉 這是你查過<b>最便宜</b>的一次。');
      else facts.push(`你查過最便宜的是 ${mmdd(low.d)} 在 ${esc(PLATFORMS[low.low.p]?.name || '')}：${f(low.low.mv)}。`);
      histHtml = `<div class="hist">價格紀錄（${esc(M.label)}・售價）：${spark(log, { w: 220, h: 44 })}<br>${[...log.slice(-8)].map(e => `<span>${mmdd(e.d)} <b>${f(e.low.mv)}</b></span>`).join('')}</div>`;
    }
    analysisHtml = `<h2 class="sec"><span class="ico">📊</span>價格分析</h2>
    <div class="analysis">
      <div class="card"><h3>${esc(M.label)}：最低 vs 中位數</h3>
        ${rows.map(r => `<div class="bar-row" style="--pc:${PLATFORMS[r.k].color}">
          <span>${esc(PLATFORMS[r.k].name)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${(r.best / max * 100).toFixed(1)}%"></div>${r.med ? `<div class="bar-med" style="left:${(r.med / max * 100).toFixed(1)}%" title="中位數 ${fmtM(r.med)}"></div>` : ''}</div>
          <span class="v">${fmtM(r.best)}</span></div>`).join('')}
        <div class="legend">色條＝該平台最低；黑線＝該平台的中位數（一般行情）。越短越便宜。</div>
      </div>
      <div class="card"><h3>重點</h3><ul class="facts">${facts.map(f => `<li>${f}</li>`).join('')}</ul>${histHtml}</div>
    </div>`;
  }

  // 同規格比價
  const groups = specGroups(items, M);
  const platsOn = P_KEYS.filter(k => settings.platforms[k]);
  const specHtml = groups.length ? `<h2 class="sec"><span class="ico">📏</span>同規格比價 <small>同樣份量在各平台的最低${net ? '到手價' : '售價'}・綠色＝最便宜</small></h2>
    <div class="card tablecard"><table class="spec">
      <thead><tr><th>規格</th>${platsOn.map(k => `<th class="num" style="color:${PLATFORMS[k].color}">${esc(PLATFORMS[k].name)}</th>`).join('')}<th class="num">價差</th></tr></thead>
      <tbody>${groups.map(g => {
        const cells = Object.values(g.cells), min = Math.min(...cells.map(c => c.pay)), max = Math.max(...cells.map(c => c.pay));
        return `<tr><td>${esc(g.label)}</td>${platsOn.map(k => {
          const c = g.cells[k];
          return c ? `<td class="num ${c.pay === min ? 'cheap' : ''}"><a href="${esc(c.url)}" target="_blank" rel="noopener" title="${esc(c.name)}">${money(c.pay)}</a><div class="sub2">${fmtM(c.mv)}</div></td>` : '<td class="num sub2">—</td>';
        }).join('')}<td class="num">${max > min ? `差 ${money(max - min)}` : '一樣'}</td></tr>`;
      }).join('')}</tbody></table></div>` : '';

  // 全部結果表格
  const tf = state.tf;
  const tfWords = tf.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const tfOn = tfWords.length || tf.min !== '' || tf.max !== '' || tf.free || tf.deal;
  const isDeal = i => !!i.multi || (i.origPrice && i.origPrice > i.price) || (i.tags || []).some(t => /折|送|優惠/.test(t)) || i.cost.promoSave > 0;
  const viewItems = items.filter(i => (state.view === 'all' || i.platform === state.view)
    && tfWords.every(w => i.name.toLowerCase().includes(w))
    && (tf.min === '' || i.pay >= +tf.min) && (tf.max === '' || i.pay <= +tf.max)
    && (!tf.free || (i.tags || []).some(t => /免運/.test(t)) || (net && !i.cost.ship))
    && (!tf.deal || isDeal(i)));
  const sorters = {
    metric: (a, b) => (a.mv ?? Infinity) - (b.mv ?? Infinity),
    price: (a, b) => a.price - b.price,
    pay: (a, b) => a.pay - b.pay,
    rating: (a, b) => (b.ratingCount || 0) - (a.ratingCount || 0),
  };
  viewItems.sort((a, b) => state.sortDir * sorters[state.sortBy](a, b));
  const shownItems = viewItems.slice(0, state.limit);
  const arrow = k => state.sortBy === k ? (state.sortDir > 0 ? ' ▲' : ' ▼') : '';
  const tableHtml = items.length ? `<h2 class="sec"><span class="ico">📋</span>全部結果 <small>${items.length} 筆・點欄位標題可排序・點數量可修正</small></h2>
    <div class="tabs">${['all', ...P_KEYS.filter(k => settings.platforms[k])].map(v => `<button type="button" data-view="${v}" class="${state.view === v ? 'on' : ''}">${v === 'all' ? '全部' : esc(PLATFORMS[v].name)} (${v === 'all' ? items.length : items.filter(i => i.platform === v).length})</button>`).join('')}</div>
    <div class="tfbar">
      <input type="search" id="tfQ" value="${esc(tf.q)}" placeholder="在結果裡找，例如：迪士尼" size="16">
      <span class="tfprice">${net ? '到手價' : '售價'} $<input type="number" id="tfMin" min="0" value="${esc(tf.min)}" placeholder="最低">～$<input type="number" id="tfMax" min="0" value="${esc(tf.max)}" placeholder="最高"></span>
      <label class="inline"><input type="checkbox" id="tfFree" ${tf.free ? 'checked' : ''}>只看免運</label>
      <label class="inline" title="有特價、折扣標籤、買一送一，或套用到你填的活動"><input type="checkbox" id="tfDeal" ${tf.deal ? 'checked' : ''}>只看有優惠</label>
      ${tfOn ? `<span class="sub2">符合 ${viewItems.length} 筆</span> <button type="button" class="link" id="tfClear">清除篩選</button>` : ''}
    </div>
    ${tfOn && !viewItems.length ? '<div class="card sub2">沒有符合篩選的商品，可以按「清除篩選」。</div>' : ''}
    <div class="card tablecard" ${tfOn && !viewItems.length ? 'hidden' : ''}><table>
      <thead><tr><th>平台</th><th>商品</th><th>數量</th><th class="num" data-sort="price">售價${arrow('price')}</th>${net ? `<th class="num" data-sort="pay">到手價${arrow('pay')}</th>` : ''}<th class="num" data-sort="metric">${esc(M.label)}${arrow('metric')}</th><th class="num" data-sort="rating">評價${arrow('rating')}</th></tr></thead>
      <tbody>${shownItems.map((i, idx) => {
        const p = PLATFORMS[i.platform];
        return `<tr class="${idx === 0 && state.sortBy === 'metric' && state.sortDir > 0 && i.mv != null ? 'rank1' : ''}">
          <td><span class="pb" style="--pc:${p.color}">${esc(p.name.split(' ')[0])}</span></td>
          <td class="prod"><img src="${esc(i.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'"><div>
            <a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.name)}</a>
            <div class="sub2">${esc(i.shop)}${i.sold ? '・' + esc(i.sold) : ''} ${buyBtn(i)}</div>
            <div>${(i.tags || []).map(t => `<span class="tag ${tagCls(t)}">${esc(t)}</span>`).join('')}${i.multi ? `<span class="tag p" title="已算進單價：要一次買 ${i.multi.n} 件才有這個價格">🎁 買 ${i.multi.n} 件每件 ${money(i.multi.total / i.multi.n, i.multi.total % i.multi.n ? 1 : 0)}</span>` : ''}${i.priceRange ? '<span class="tag w">⚠ 多規格，顯示最低價</span>' : ''}${i.odd ? '<span class="tag w">⚠ 比行情便宜一半以上，請確認數量</span>' : ''}</div></div></td>
          <td><button type="button" class="qty ${i.q.uncertain || i.priceRange ? 'warn' : ''} ${i.edited ? 'edited' : ''}" data-key="${esc(itemKey(i))}" data-label="${esc(i.q.label)}" title="點一下修正數量">${esc(i.q.label)}${i.q.uncertain ? ' ?' : ''}</button></td>
          <td class="num">${money(i.price)}${i.origPrice && i.origPrice > i.price ? `<div class="sub2"><s>${money(i.origPrice)}</s></div>` : ''}</td>
          ${net ? `<td class="num">${i.multi ? `<span class="sub2">買${i.multi.n}件</span> ` : ''}${money(i.cost.net)}<div class="sub2">${costNote(i).join('<br>')}</div></td>` : ''}
          <td class="num"><b>${fmtM(i.mv)}</b></td>
          <td class="num">${i.rating ? '★' + i.rating : ''}${i.ratingCount ? `<div class="sub2">${i.ratingCount.toLocaleString()} 則</div>` : ''}</td>
        </tr>`;
      }).join('')}</tbody></table></div>
    ${viewItems.length > state.limit ? `<button class="more" type="button" id="more">再顯示 ${Math.min(60, viewItems.length - state.limit)} 筆</button>` : ''}` : '';

  const w = watchOf(state.kw);
  const watchBtn = bests.length ? `<div class="watchbar">${w
    ? `★ 已在追蹤清單${w.target != null ? `（目標 ${esc(M.label)} ${money(w.target, M.digits)}）` : ''} <button class="link" id="wEdit">改目標價</button>`
    : `<button type="button" id="wAdd">⭐ 追蹤「${esc(state.kw)}」的價格</button> <span class="sub2">之後每天打開網頁會自動檢查，降到目標價會標出來</span>`}
    <span class="sharebar"><button type="button" class="${isFav(state.kw) ? 'on' : ''}" id="favToggle" title="常買會放在搜尋框下面，一點就比">${isFav(state.kw) ? '⭐ 已在常買' : '☆ 加到常買'}</button> ${cart.some(c => normKw(c.kw) === normKw(state.kw)) ? '<span class="sub2">🛒 已在購物清單</span>' : '<button type="button" id="cartAdd">🛒 加入購物清單</button>'} <button type="button" id="shareLine">💬 傳到 LINE</button> <button type="button" class="link" id="shareCopy">複製比價結果</button></span></div>` : '';

  el.innerHTML = statusHtml + filteredHtml + watchBtn + bestHtml + analysisHtml + specHtml + tableHtml;
  $('#wAdd')?.addEventListener('click', () => editWatch(state.kw, M.label));
  $('#wEdit')?.addEventListener('click', () => editWatch(state.kw, M.label));
  $('#favToggle')?.addEventListener('click', () => toggleFav(state.kw));
  $('#cartAdd')?.addEventListener('click', () => { addToCart(state.kw); render(); $('#cart').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
  const shareText = () => buildShareText({ M, byPlat, winner, net });
  $('#shareLine')?.addEventListener('click', () => window.open(`https://line.me/R/share?text=${encodeURIComponent(shareText())}`, '_blank', 'noopener'));
  $('#shareCopy')?.addEventListener('click', async e => {
    const b = e.target;
    try { await navigator.clipboard.writeText(shareText()); b.textContent = '✅ 已複製，可以貼到 LINE'; }
    catch { prompt('複製下面的文字：', shareText()); }
    setTimeout(() => { b.textContent = '複製比價結果'; }, 2500);
  });

  el.querySelectorAll('[data-filtered]').forEach(b => b.addEventListener('click', () => {
    state.filteredOpen = state.filteredOpen === b.dataset.filtered ? null : b.dataset.filtered; render();
  }));
  el.querySelectorAll('[data-retry]').forEach(b => b.addEventListener('click', () => runPlatform(b.dataset.retry, state.kw, state.token)));
  el.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { state.view = b.dataset.view; state.limit = 60; render(); }));
  // 快速篩選：打字時重畫表格，游標留在原本的框裡
  const tfSet = (id, key, prop = 'value') => $(id)?.addEventListener(prop === 'value' ? 'input' : 'change', e => {
    state.tf[key] = e.target[prop]; state.limit = 60;
    const pos = prop === 'value' && e.target.type === 'search' ? e.target.selectionStart : null;
    render();
    if (prop === 'value') { const x = $(id); x.focus(); if (pos != null) x.setSelectionRange(pos, pos); }
  });
  tfSet('#tfQ', 'q'); tfSet('#tfMin', 'min'); tfSet('#tfMax', 'max'); tfSet('#tfFree', 'free', 'checked'); tfSet('#tfDeal', 'deal', 'checked');
  $('#tfClear')?.addEventListener('click', () => { state.tf = { q: '', min: '', max: '', free: false, deal: false }; render(); });
  el.querySelectorAll('[data-sort]').forEach(th => th.addEventListener('click', () => {
    const k = th.dataset.sort;
    if (state.sortBy === k) state.sortDir *= -1; else { state.sortBy = k; state.sortDir = 1; }
    render();
  }));
  el.querySelectorAll('.qty').forEach(b => b.addEventListener('click', () => {
    const v = prompt('輸入這個商品「總共」的數量，例如：\n・120包 10抽\n・3瓶 500ml\n・2袋 1kg\n留空＝改回自動判斷', overrides[b.dataset.key] || b.dataset.label);
    if (v === null) return;
    if (v.trim()) overrides[b.dataset.key] = v.trim(); else delete overrides[b.dataset.key];
    store.set('overrides', overrides); render();
  }));
  $('#more')?.addEventListener('click', () => { state.limit += 60; render(); });
}

// ---------- 更新紀錄（每次升版在最上面加一筆）----------
// 新功能寫成 { t: 做了什麼, how: 怎麼用, why: 為什麼要做 }；小修可以只寫一句字串
const CHANGELOG = [
  { v: '2.5.0', d: '2026-12-05', items: [
    { t: '⭐ 常買，一點就比',
      how: '搜尋框下面「最近搜尋」每個關鍵字旁邊有 ☆，按一下就加到「⭐ 常買」；或是搜尋後按結果上方的「☆ 加到常買」。常買會固定排在搜尋框下面，點一下就重新比價，按 ✕ 移除。',
      why: '衛生紙、洗衣精、保養液這種固定會買的東西，不用每次重打關鍵字，也不會被新的搜尋紀錄擠掉。' },
    { t: '全部結果可以快速篩選',
      how: '「📋 全部結果」上面多了一排：可以在結果裡再找字（例如「迪士尼」）、限定價格範圍、只看免運、只看有優惠（特價、折扣標籤、買一送一、你填的活動）。按「清除篩選」就回到全部。換新的關鍵字會自動清空。',
      why: '結果常常有好幾十筆，想找特定款式或預算內的，要一直往下捲。' },
    { t: '蝦皮多規格讀得到了（要更新連線元件）',
      how: '網頁上方出現「連線元件有新版本」時，點「點這裡更新」→ 按「更新」，再重新整理這頁。之後蝦皮多規格的商品會在背景開一個分頁，一次讀完各規格的價格，讀完自動關掉。',
      why: '實際測試發現蝦皮會擋直接讀取規格價格，所以多規格一直沒拆開、只能標 ⚠。改從蝦皮自己的分頁讀就正常了。' },
    '修正：比較基準選了「每入」這類單位後，換搜別的東西（例如面紙）時幾乎全部顯示「無法換算」。現在這種情況會先改用自動判斷，並在標題旁邊說明。',
    '修正：屈臣氏的評分顯示成一長串小數。',
  ] },
  { v: '2.4.0', d: '2026-12-05', items: [
    { t: '🎁 買一送一、第2件折扣算進單價',
      how: '不用做任何事。平台在商品上標「買一送一」「第2件4折」「2件77折」「任2件$399」時，會用「買到優惠件數的平均每件價格」來比，商品下面會寫「🎁 買 2 件每件 $X」，卡片上也會寫要買幾件。按「＋要買」時數量會自動填成優惠件數。不想算進去，在「🔍 篩選」取消勾選「🎁 多件優惠算進單價」。目前屈臣氏最常有；康是美、寶雅的搜尋結果看不到這類活動，要自己看賣場頁。',
      why: '藥妝店常常買一送一，之前只顯示標籤、單價還是用一件算，明明最便宜卻比輸別人。「滿 $588 享 85 折」這種要湊金額的不算進去，因為要看你一起買了什麼。' },
    { t: '💾 備份／搬家',
      how: '網頁最下面「網頁版本」旁邊點「💾 備份／搬家」：按「存成檔案」會下載一個備份檔；或按「複製成文字」傳到 LINE 給自己。到新電腦（或新瀏覽器）打開網頁，同一個地方按「從檔案匯入」選那個檔，或把文字貼上按「匯入文字」，就回來了。',
      why: '設定、活動折扣、追蹤清單、要買清單、價格紀錄都只存在瀏覽器裡，換電腦或清除瀏覽資料就全部不見了。' },
    { t: '💬 要買清單傳到 LINE',
      how: '「✅ 已決定要買」上面按「💬 傳到 LINE」選要傳給誰，或按「複製清單」自己貼。內容是還沒買的商品，依平台分組，有每個平台的小計、運費和商品連結。',
      why: '常常是請家人幫忙下單，或跟朋友一起湊免運，直接傳整份清單最快。' },
  ] },
  { v: '2.3.1', d: '2026-12-05', items: ['「各平台最划算」每張卡片的「前往賣場」按鈕高度對齊；卡片下面原本的「其次」改成「這家的第 2、3 便宜」，每行標「第2」「第3」，意思是同一個平台裡第二、第三划算的商品，可以當備選。'] },
  { v: '2.3.0', d: '2026-12-05', items: [
    { t: '新外觀：溫馨可愛風 🐷',
      how: '不用做任何事。網頁換成奶油色底、珊瑚橘按鈕，最便宜的格子是薄荷綠，全場最划算有 👑 金框。搜尋框下面的設定分成「🛍️ 要比的平台」「🔍 篩選」「🚫 不要的字」三列，每個結果區塊前面都有小圖示。還沒搜尋時，可以直接點下面的範例試試看。',
      why: '功能越來越多，原本的畫面字擠在一起、不好找。新的排版把相同的東西放一起，重要的價格字比較大，看起來也比較舒服。' },
  ] },
  { v: '2.2.0', d: '2026-12-05', items: [
    { t: '🎉 活動折扣',
      how: '點搜尋框下面的「💰 我的省錢設定」，最下面有「🎉 活動折扣」：選平台、選類型（打折／滿額折／活動免運），填數字和期間（例如康是美、打折、85、12/10～12/12），按「新增活動」。之後比價會自動算進到手價，商品下面會寫「🎉 85折 −$15」；購物清單和「已決定要買」也會一起算，還會提醒「再買 $X 可滿千折百」。活動前面的勾勾取消就暫時不算；過了結束日會自動不算。',
      why: '1212、週年慶這種時候，平台全館打折或滿額折，只看標價會比錯。活動只有你看得到（App、會員、信用卡），所以讓你自己填，只存在你的瀏覽器。' },
  ] },
  { v: '2.1.2', d: '2026-12-05', items: ['修正：比較基準選「每入」這類單位時，標題沒寫數量的單品（例如屈臣氏「惹我眉筆(灰)」）不會列入比較。現在沒寫數量的當成 1 個來算。'] },
  { v: '2.1.1', d: '2026-12-04', items: ['修正：比較基準選「每入」這類單位時，標題寫「3支」「1個」的商品算不出單價（例如酷澎的眉筆顯示「沒有可比較的商品」）。現在入、支、個、條、片、顆、瓶…這種一個一個算的單位會一起比。'] },
  { v: '2.1.0', d: '2026-12-04', items: [
    { t: '「已決定要買」清單',
      how: '搜尋結果裡看到想買的，按「＋要買」（在「各平台最划算」卡片的「前往賣場」下面、全部結果表格的賣場名稱旁邊、購物清單比較結果裡都有）。清單會出現在搜尋框下面，依平台分組，顯示每個平台的小計、運費、還差多少免運。可以改數量；買好了打勾，按「清掉已買的」就會清掉。',
      why: '比完價常常要分好幾天、好幾個平台下單，之前選好的商品沒地方記，要再搜一次。現在選好的直接放這裡，下單時點商品名稱就能到賣場。價格是加入當時的價格，下單前記得確認。' },
    { t: '網頁自動更新',
      how: '不用做任何事。以後打開網頁時，如果有新版，網頁會自己重新載入一次變成新版。萬一還是舊版，上方會提示你把分頁關掉重開。',
      why: '瀏覽器會暫存舊網頁，從書籤或 LINE 連結打開時常常拿到舊版，之前要整個關掉重開才會更新。' },
  ] },
  { v: '2.0.0', d: '2026-12-04', items: [
    { t: '新增屈臣氏、康是美、寶雅',
      how: '網頁上方會出現「連線元件有新版本」，點「點這裡更新」→ 在跳出的頁面按「更新」，再重新整理這頁。之後搜尋就會一起比 7 個平台。不想比的平台可以在搜尋框下面取消勾選。屈臣氏偶爾會在背景開一個分頁讀資料，讀完會自動關掉。',
      why: '日用品、保養品常常是藥妝店比較便宜，尤其有買一送一的時候。屈臣氏的「買一送一」會顯示在商品標籤上（2.4.0 起會自動算進單價）。' },
    { t: '蝦皮多規格拆開比',
      how: '不用做任何事（要先更新連線元件）。蝦皮一個賣場有好幾種規格（例如 15包／30包）時，會讀出每個規格各自的價格，拆成一個規格一筆來比，商品名稱後面會寫【規格名稱】。為了不被蝦皮擋，只讀符合條件的前 8 個多規格商品。',
      why: '之前蝦皮多規格只拿得到「最低價」，對不上是哪個規格，只能標 ⚠ 不列入比較，蝦皮常常因此比不到。' },
    { t: '購物清單湊免運',
      how: '搜尋後按「🛒 加入購物清單」，或在追蹤清單下面的「🛒 購物清單湊免運」直接打關鍵字和數量加入。加好幾樣之後按「開始比較」，會列出每個平台各買一份要多少錢、加上運費的總計，並告訴你一次在哪裡買齊最省，或是分開買更省。要先在「💰 我的省錢設定」填運費才算得出湊免運。',
      why: '單買一樣常常要付運費，但衛生紙、洗衣精、保養液一起在同一個平台買，可能就過免運門檻了。每個平台挑的是「一般常見份量」的商品（例如袖珍包挑 30 包左右的，不會拿整箱來比），總價才比得起來。' },
    { t: '價格走勢小圖',
      how: '同一個關鍵字查過兩天以上，「價格分析 → 重點」下面和追蹤清單的「走勢」欄會有一條折線，綠點是最低的那天，黑點是今天。',
      why: '一眼看出現在的價格算高還是低，不用自己比數字。' },
    { t: '分享到 LINE',
      how: '搜尋結果上方按「💬 傳到 LINE」，會打開 LINE 讓你選要傳給誰；或按「複製比價結果」再自己貼上。內容是各平台最划算的價格和連結，最後附上這次搜尋的網址，朋友點了可以自己查。',
      why: '朋友之間常常互相問哪裡買便宜，直接傳結果最快。' },
    { t: '自選比較單位',
      how: '「比較基準」選單多了「每片、每顆、每捲…」這類選項（搜尋結果裡出現過的單位才會列出來），選了就用那個單位算單價。',
      why: '自動判斷有時會選到不是你想要的單位，例如面膜想看每片多少錢，卻被算成每盒。' },
    '修正：有填省錢設定時，便宜的整箱有時會被誤標「⚠ 比行情便宜一半以上」而不列入比較。現在用不含運費的價格判斷行情。',
  ] },
  { v: '1.6.0', d: '2026-12-04', items: [
    { t: '品牌中英文都認得',
      how: '不用做任何事。關鍵字打「美若康」，標題只寫「Miacare」的也會列入；打「Kleenex」也找得到只寫「舒潔」的。目前內建三十幾個常見品牌（舒潔、美若康、博士倫、愛爾康、幫寶適、好奇、高露潔、飛利浦、雀巢、桂格、戴森、象印…）。',
      why: '有勾「標題要包含所有關鍵字」時，賣家只寫英文或只寫中文品牌名的商品會被濾掉，看起來像那個平台沒賣。' },
    { t: '可以看被濾掉的商品',
      how: '搜尋後，上面各平台的狀態寫「找到 7 筆，符合條件 0 筆」時，旁邊有「看被濾掉的 7 筆」，點下去會列出每一筆和被濾掉的原因（例如：標題沒有「保養液」、含排除字「隨身」、廣告）。點商品名稱可以直接去賣場看。',
      why: '之前只看到「符合條件 0 筆」，不知道是平台真的沒賣，還是關鍵字太嚴被濾掉。現在一看就知道要不要換個關鍵字或取消勾選。' },
  ] },
  { v: '1.5.1', d: '2026-12-04', items: ['修正：關鍵字打長詞（例如「隱形眼鏡保養液」）時，標題只寫「保養液」的商品會被濾掉，蝦皮常因此顯示 0 筆。現在長詞只要標題有最後三個字就算符合；某平台全部被濾掉時也會提示原因。'] },
  { v: '1.5.0', d: '2026-12-04', items: [
    { t: '湊免運試算',
      how: '先在「💰 我的省錢設定」填好運費（可以按一鍵填入）。沒到免運門檻的商品，到手價下面會寫「買 2 組免運，每組 $X」；如果湊免運之後比目前的最划算還便宜，「重點」會出現 💡 湊免運更省，告訴你買幾組、每組到手多少。最多算到 5 組。',
      why: '單買一件要付運費，到手價看起來偏貴，但常買的東西一次買 2～3 組湊到免運，平均下來可能反而最便宜。之前只寫「差 $X 免運」，要自己算。' },
    { t: '酷澎 WOW 會員開關',
      how: '在「💰 我的省錢設定」裡勾「我是酷澎 WOW 會員」，酷澎的商品就不加運費。不用再手動把酷澎運費改成 0，按一鍵填入也不會蓋掉。',
      why: 'WOW 會員買酷澎大多免運。之前一律用非會員的「滿 $490 免運」算，會員看到的酷澎到手價會偏貴、選錯平台。' },
    { t: '排除字快速按鈕',
      how: '「排除字」輸入框旁邊多了「二手、福利品、展示品、拆封、試用、隨身」幾個按鈕，點一下就加入（變紅色劃線），再點一下取消。也可以照常自己打字，用空格分開。「重點」會告訴你排除了幾筆。',
      why: '有些商品便宜是因為是二手、福利品或試用包，不是你要的東西，卻會被選成最划算。⚠ 只抓得到價格明顯不合理的，這種要靠排除字。' },
  ] },
  { v: '1.4.0', d: '2026-12-04', items: [
    { t: '省錢設定可以一鍵填入建議運費',
      how: '點搜尋框下面的「💰 我的省錢設定」→ 按「一鍵填入建議運費（超商取貨）」，會自動填好四個平台的運費和免運門檻（momo 滿$290、PChome 滿$350、酷澎 滿$490、蝦皮 滿$199）。填好後還是可以自己改；酷澎 WOW 會員請把酷澎運費改成 0。不想算運費就按「清空運費」。',
      why: '之前要自己查每個平台的運費規則才能算到手價，很麻煩。建議值是查證過的一般規則，不會動你填的信用卡回饋 %。' },
  ] },
  { v: '1.3.1', d: '2026-12-04', items: ['更新後第一次打開時，會依你原本用的版本，把中間所有版本的更新內容一次列出來，不會只看到最新一版。'] },
  { v: '1.3.0', d: '2026-12-04', items: [
    { t: '同規格比價表',
      how: '搜尋後往下捲，「價格分析」下面有一張表，把同樣份量（例如「每包10抽 × 120包」）在各平台的最低價排成一列，綠色是最便宜的，最後一欄是價差。',
      why: '「各平台最划算」比的是單價，可能是 A 平台 120 包對上 B 平台 480 包的整箱，份量不一定是你要的。這張表讓你直接看「同一包」在哪裡買最便宜。' },
    { t: '價格紀錄',
      how: '不用做任何事。每次搜尋會自動記下最低單價，下次查同樣的東西，「重點」會告訴你比上次便宜或貴了多少，以及你查過最便宜是哪天、哪個平台。',
      why: '囤貨最怕買在高點。有紀錄就知道現在的價格算不算便宜，不划算可以等一等。紀錄只存在你自己的瀏覽器，從今天開始累積。' },
    { t: '追蹤清單＋目標價',
      how: '搜尋後按結果上方的「⭐ 追蹤」，可以填目標價（例如每100抽 2.5 元，也可以不填）。追蹤清單會出現在搜尋框下面，每天第一次打開網頁會自動檢查一輪，到價的那一列會變綠、標「✅ 到價了」。也可以按「全部重新檢查」。',
      why: '衛生紙、洗衣精這種常買的東西不用每次重新搜，打開網頁就知道哪個降價了。自動檢查不會開背景分頁，所以酷澎、蝦皮偶爾會漏掉，想看完整結果點商品名稱重新搜尋即可。' },
    { t: '更新紀錄', how: '網頁最下面版本號旁邊點「更新紀錄」，可以看每一版改了什麼。', why: '讓你知道每次更新多了什麼、要怎麼用。' },
  ] },
  { v: '1.2.1', d: '2026-12-04', items: ['PChome 同一個賣場多種規格同價（例如 15~30包都賣 $89）時，改用數量最多的規格計算，並提醒下單選最多的。'] },
  { v: '1.2.0', d: '2026-12-04', items: [
    { t: '「💰 我的省錢設定」算到手價',
      how: '點搜尋框下面的「💰 我的省錢設定」，依自己的情況填各平台的單買運費、滿多少免運、信用卡或點數回饋 %。填了之後就會改用到手價比較，表格多一欄「到手價」，沒到門檻會提示「差 $X 免運」。',
      why: '只比標價常常會選錯：便宜 $10 但要付 $60 運費，或是某個平台你的卡回饋比較多。每個人的卡和會員不同，所以讓你自己填。' },
    { t: '避免選錯最划算',
      how: '不用做任何事。價格比行情便宜一半以上、數量寫成範圍（例如 15~30 包）或蝦皮多規格的商品，會標 ⚠ 並先不選為最划算。確認數量後點表格裡的數量修正，就會列入比較。',
      why: '只要有一筆數量算錯，「最划算」就會選錯，你可能會買到其實比較貴的東西。' },
    { t: '顯示更多賣場資訊',
      how: '表格裡的商品下面會多出標籤：momo 店+ 賣家名稱、預購（橘色）、超取免運、滿額折、PChome 可用折價券（綠色）。',
      why: 'momo 有一半以上的結果其實是店+ 第三方賣家，出貨和運費不同；預購要等比較久；有折價券的結帳時還能再便宜。' },
  ] },
  { v: '1.1.0', d: '2026-12-03', items: ['蝦皮可以只看商城（預設開啟）。', '網頁最下面顯示版本號。'] },
  { v: '1.0.0', d: '2026-12-03', items: ['第一版：一次比 momo、PChome、酷澎、蝦皮，自動換算每100抽、每包等單位價格。'] },
];
const logItem = t => typeof t === 'string' ? `<li>${esc(t)}</li>`
  : `<li><b>${esc(t.t)}</b>${t.how ? `<div class="clhow"><span>怎麼用</span>${esc(t.how)}</div>` : ''}${t.why ? `<div class="clwhy"><span>為什麼</span>${esc(t.why)}</div>` : ''}</li>`;
const logHtml = list => list.map(c => `<div class="cl"><b>${esc(c.v)}</b> <span class="sub2">${esc(c.d)}</span><ul>${c.items.map(logItem).join('')}</ul></div>`).join('');
function renderVersion() {
  $('#ver').innerHTML = `網頁版本 ${APP_VERSION}${bridge.version ? `・連線元件 ${esc(bridge.version)}` : ''}・<button class="link" id="showLog">更新紀錄</button>・<button class="link" id="showBackup">💾 備份／搬家</button><div id="changelog" hidden>${logHtml(CHANGELOG)}</div><div id="backup" hidden></div>`;
  $('#showLog').addEventListener('click', () => { const c = $('#changelog'); c.hidden = !c.hidden; });
  $('#showBackup').addEventListener('click', () => { const b = $('#backup'); b.hidden = !b.hidden; if (!b.hidden) renderBackup(); });
}

// ---------- 備份／搬家：把存在這個瀏覽器的東西（設定、活動、追蹤、要買清單、價格紀錄…）匯出成檔案或文字，換電腦再匯入 ----------
const BACKUP_NAMES = { settings: '設定（平台、篩選、運費、活動折扣）', overrides: '手動修正的數量', history: '搜尋紀錄', pricelog: '價格紀錄', watch: '追蹤清單', cart: '購物清單', buy: '已決定要買', fav: '常買' };
function backupData() {
  const data = {};
  for (let n = 0; n < localStorage.length; n++) {
    const k = localStorage.key(n);
    if (k.startsWith('pc_')) data[k.slice(3)] = localStorage.getItem(k);
  }
  return { app: 'price-compare', v: APP_VERSION, d: todayStr(), data };
}
const backupSummary = data => Object.keys(BACKUP_NAMES).filter(k => data[k]).map(k => {
  let n = ''; try { const v = JSON.parse(data[k]); if (Array.isArray(v)) n = ` ${v.length} 筆`; else if (k !== 'settings' && v && typeof v === 'object') n = ` ${Object.keys(v).length} 筆`; } catch { /* ignore */ }
  return BACKUP_NAMES[k] + n;
}).join('、');
function renderBackup() {
  const b = backupData();
  $('#backup').innerHTML = `<div class="card backupcard"><b>💾 備份／搬家</b>
    <div class="sub2">設定、活動折扣、追蹤清單、要買清單、價格紀錄都只存在<b>這個瀏覽器</b>。換電腦、換瀏覽器或清除瀏覽資料前，先存一份；到新的地方按「匯入」就回來了。</div>
    <div class="sub2">目前有：${esc(backupSummary(b.data)) || '還沒有資料'}</div>
    <div class="bkrow"><button type="button" id="bkSave">⬇ 存成檔案</button> <button type="button" class="link" id="bkCopy">複製成文字（可以傳 LINE 給自己）</button></div>
    <div class="bkrow"><label class="filebtn">⬆ 從檔案匯入<input type="file" id="bkFile" accept=".json,application/json,text/plain" hidden></label>
      <span class="sub2">或把複製的文字貼在這裡：</span><textarea id="bkText" rows="2" placeholder="貼上備份文字"></textarea><button type="button" id="bkPaste">匯入文字</button></div>
    <div class="sub2" id="bkMsg"></div></div>`;
  const msg = t => { $('#bkMsg').innerHTML = t; };
  const text = () => JSON.stringify(backupData());
  $('#bkSave').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text()], { type: 'application/json' }));
    a.download = `比價小幫手備份-${todayStr()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    msg('✅ 已存成檔案（在「下載」資料夾），換電腦時用「從檔案匯入」。');
  });
  $('#bkCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text()); msg('✅ 已複製，可以貼到 LINE 的「Keep 筆記」或傳給自己，新電腦再貼回來。'); }
    catch { $('#bkText').value = text(); $('#bkText').select(); msg('沒辦法自動複製，文字放在上面的框裡了，請自己全選複製。'); }
  });
  const restore = raw => {
    let j;
    try { j = JSON.parse(String(raw).trim()); } catch { return msg('⚠ 看不懂這份備份，請確認是完整的備份檔或文字。'); }
    if (!j || j.app !== 'price-compare' || !j.data || typeof j.data !== 'object') return msg('⚠ 這不是比價小幫手的備份。');
    if (!confirm(`要匯入 ${j.d || ''} 的備份嗎？\n內容：${backupSummary(j.data) || '（空的）'}\n\n這個瀏覽器目前的設定和清單會被備份裡的取代。`)) return;
    Object.keys(localStorage).filter(k => k.startsWith('pc_') && k !== 'pc_seenVersion').forEach(k => localStorage.removeItem(k));
    Object.entries(j.data).forEach(([k, v]) => { if (k !== 'seenVersion' && typeof v === 'string') localStorage.setItem('pc_' + k, v); });
    msg('✅ 匯入完成，重新載入中…');
    setTimeout(() => location.reload(), 600);
  };
  $('#bkFile').addEventListener('change', async e => { const f = e.target.files[0]; if (f) restore(await f.text()); e.target.value = ''; });
  $('#bkPaste').addEventListener('click', () => restore($('#bkText').value));
}
// 朋友更新後第一次打開：顯示這次更新了什麼
// 1.3.0 以前沒有記錄版本，從瀏覽器裡留下的設定推算：
//  設定裡有「省錢設定」→ 用過 1.2.x；有「蝦皮只看商城」→ 用過 1.1.0；只有搜尋紀錄 → 1.0.0
//  推算不準時寧可多列幾版，也不要漏掉
function guessOldVersion() {
  const raw = localStorage.getItem('pc_settings');
  let s = {}; try { s = JSON.parse(raw) || {}; } catch { /* ignore */ }
  if (s.cost) return '1.2.0';
  if ('shopeeMall' in s) return '1.1.0';
  if (raw || history.length || localStorage.getItem('pc_overrides')) return '1.0.0';
  return null; // 第一次來的新朋友
}
function renderWhatsNew() {
  // seenVersion 只有按「知道了」才會更新，所以跳過好幾版的朋友會看到中間全部的更新
  const seen = store.get('seenVersion', null) || guessOldVersion() || APP_VERSION;
  const fresh = CHANGELOG.filter(c => newer(c.v, seen));
  if (!fresh.length) { store.set('seenVersion', APP_VERSION); $('#whatsnew').innerHTML = ''; return; }
  $('#whatsnew').innerHTML = `<div class="banner ok whatsnew"><h2>🆕 已從 ${esc(seen)} 更新到 ${APP_VERSION}，這段期間新增了：</h2>${logHtml(fresh)}
    <button type="button" id="seenOk">知道了</button></div>`;
  $('#seenOk').addEventListener('click', () => { store.set('seenVersion', APP_VERSION); $('#whatsnew').innerHTML = ''; });
}

// ---------- 自動更新：瀏覽器可能用暫存的舊網頁，打開時跳過暫存問伺服器最新版號 ----------
// 有新版就把網頁重新抓一次（更新瀏覽器暫存）再重新載入；同一版只自動重載一次，還是舊的就請朋友關掉重開
async function checkPageUpdate() {
  try {
    const html = await (await fetch('./index.html?nc=' + Date.now(), { cache: 'no-store' })).text();
    const v = (html.match(/app\.js\?v=([\d.]+)/) || [])[1];
    if (!v || !newer(v, APP_VERSION)) return;
    const key = 'pc_autoreload_' + v;
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, '1');
      await Promise.all([location.href, './', './index.html'].map(u => fetch(u, { cache: 'reload' }).catch(() => {})));
      location.reload();
      return;
    }
    $('#whatsnew').insertAdjacentHTML('afterbegin', `<div class="banner">🔄 網頁有新版本 ${esc(v)}（你現在是 ${APP_VERSION}）。請把這個分頁<b>關掉再重新打開</b>，或按 <b>Ctrl+F5</b>（手機：關掉分頁重開）。</div>`);
  } catch { /* 沒網路時略過 */ }
}

// ---------- 啟動 ----------
checkPageUpdate();
$('#search-form').addEventListener('submit', e => { e.preventDefault(); search($('#kw').value); });
renderVersion(); renderWhatsNew();
renderControls(); renderHistory(); renderBuy(); renderWatch(); renderCart(); render();
waitForBridge(2000).then(ok => {
  renderBanner(); renderVersion();
  const q = new URLSearchParams(location.search).get('q');
  if (q && (ok || MOCK)) { $('#kw').value = q; search(q); }
  // 追蹤清單：每天第一次打開自動檢查一次
  if ((ok || MOCK) && watch.length && store.get('watchChecked', '') !== today()) setTimeout(checkWatch, q ? 8000 : 500);
});
