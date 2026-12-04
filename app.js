// 每次更新網頁：把下面這行和 index.html 裡的 ?v= 一起改成新版本號
import { PLATFORMS, parseQty, matchesAll, containsAny, useRangeMax } from './parsers.js?v=1.2.1';

const APP_VERSION = '1.2.1';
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
  strict: true, exclude: '', metric: 'auto', hideAds: false, shopeeMall: true, cost: {},
}, store.get('settings', {}));
// 我的省錢設定：各平台單買運費、滿多少免運、信用卡/點數回饋%（留空＝不算）
settings.cost ||= {};
P_KEYS.forEach(k => { settings.cost[k] = Object.assign({ fee: '', free: '', rebate: '' }, settings.cost[k]); });
const useNet = () => P_KEYS.some(k => +settings.cost[k].fee > 0 || +settings.cost[k].rebate > 0);
let overrides = store.get('overrides', {});
let history = store.get('history', []);

const state = {
  kw: '', token: 0,
  res: Object.fromEntries(P_KEYS.map(k => [k, { status: 'idle', items: [], msg: '' }])),
  view: 'all', sortBy: 'metric', sortDir: 1, limit: 60,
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
async function runPlatform(key, kw, token) {
  const p = PLATFORMS[key];
  const r = state.res[key];
  Object.assign(r, { status: 'loading', items: [], msg: '搜尋中…', flags: {} });
  render();
  try {
    let items = [];
    if (MOCK) {
      const all = await loadMock();
      await new Promise(s => setTimeout(s, 300 + Math.random() * 700));
      items = all[key] || [];
    } else {
      const urls = p.requests(kw, settings);
      for (let i = 0; i < urls.length; i++) {
        let res = await bridge.request(urls[i], 'direct');
        let parsed = res.ok && res.status < 400 ? p.parse(res.text) : { items: [], error: res.error || `HTTP ${res.status}`, blocked: res.status === 403 };
        if (p.tabFallback && !parsed.items.length && i === 0) {
          if (token !== state.token) return;
          r.msg = '改從背景分頁讀取…'; render();
          res = await bridge.request(urls[i], 'tab');
          parsed = res.ok && res.status < 400 ? p.parse(res.text) : { items: [], error: res.error || `HTTP ${res.status}`, blocked: res.status === 403 };
        }
        items.push(...parsed.items);
        if (i === 0 && !parsed.items.length) { r.flags = parsed; break; }
        if (!parsed.items.length || (parsed.totalPage && i + 1 >= parsed.totalPage)) break;
      }
    }
    if (token !== state.token) return;
    const seen = new Set();
    r.items = items.filter(it => !seen.has(it.id) && seen.add(it.id));
    if (r.items.length) { r.status = 'ok'; r.msg = `找到 ${r.items.length} 筆`; }
    else {
      r.status = r.flags?.needLogin || r.flags?.blocked || r.flags?.error ? 'err' : 'ok';
      r.msg = r.flags?.needLogin ? '要先登入蝦皮' : r.flags?.blocked ? '被網站擋住了' : r.flags?.error ? `讀取失敗（${r.flags.error}）` : '沒有找到商品';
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
  state.kw = kw; state.token++; state.limit = 60; state.view = 'all';
  history = [kw, ...history.filter(h => h !== kw)].slice(0, 8); store.set('history', history); renderHistory();
  const url = new URL(location.href); url.searchParams.set('q', kw); window.history.replaceState(null, '', url);
  if (!MOCK && !(await waitForBridge())) { renderBanner(); render(); return; }
  const token = state.token;
  P_KEYS.forEach(k => { if (!settings.platforms[k]) Object.assign(state.res[k], { status: 'off', items: [], msg: '未勾選' }); });
  await Promise.all(P_KEYS.filter(k => settings.platforms[k]).map(k => runPlatform(k, kw, token)));
}

// ---------- 換算與分析 ----------
const itemKey = it => it.platform + ':' + it.id;
function enrich(it) {
  const ov = overrides[itemKey(it)];
  // PChome 多規格同價：用範圍裡最多的數量算（例如 15~30包 → 30包）
  const q = parseQty(ov || (it.rangeMax ? useRangeMax(it.name) : it.name));
  if (!ov && it.rangeMax) q.label += '（選最多的規格）';
  // 酷澎會自己標「$1.93/10張」，名稱看不出抽數時用它反推
  const h = it.unitHint;
  if (!ov && h && h.price && it.price) {
    const total = it.price / h.price * h.qty;
    if ((h.unit === '抽' || h.unit === '張') && !q.totalSheets) { q.totalSheets = Math.round(total); q.label += `・約${q.totalSheets}抽`; }
    else if (/^ml$/i.test(h.unit) && !q.totalMl) q.totalMl = total;
    else if (/^g$/i.test(h.unit) && !q.totalG) q.totalG = total;
  }
  const cost = costOf(it);
  return { ...it, q, edited: !!ov, cost, pay: useNet() ? cost.net : it.price };
}
// 到手價＝售價＋運費（沒到免運門檻、商品也沒標免運時）−回饋
function costOf(it) {
  const c = settings.cost[it.platform] || {};
  const fee = +c.fee || 0, free = +c.free || 0, rebate = +c.rebate || 0;
  const freeTag = (it.tags || []).some(t => /免運/.test(t));
  const ship = fee && !freeTag && !(free && it.price >= free) ? fee : 0;
  const back = Math.round(it.price * rebate) / 100;
  return { ship, back, net: it.price + ship - back, gap: ship && free ? free - it.price : 0 };
}
function visibleItems() {
  const out = [];
  for (const k of P_KEYS) {
    if (!settings.platforms[k]) continue;
    for (const it of state.res[k].items) {
      if (settings.strict && !matchesAll(it.name, state.kw)) continue;
      if (settings.exclude && containsAny(it.name, settings.exclude)) continue;
      if (settings.hideAds && it.tags?.includes('廣告')) continue;
      out.push(enrich(it));
    }
  }
  return out;
}
function decideMetric(items) {
  const n = items.length || 1;
  const share = f => items.filter(f).length / n;
  const unitCount = {};
  items.forEach(i => { if (i.q.unit !== '件') unitCount[i.q.unit] = (unitCount[i.q.unit] || 0) + 1; });
  const domUnit = Object.entries(unitCount).sort((a, b) => b[1] - a[1])[0]?.[0] || '件';
  let m = settings.metric;
  if (m === 'auto') {
    m = share(i => i.q.totalSheets) >= 0.5 ? 'sheets'
      : share(i => i.q.totalMl) >= 0.5 ? 'ml'
        : share(i => i.q.totalG) >= 0.5 ? 'g'
          : share(i => i.q.unit === domUnit) >= 0.4 && domUnit !== '件' ? 'unit' : 'price';
  }
  const label = { sheets: '每100抽', unit: `每${domUnit}`, ml: '每100ml', g: '每100g', price: useNet() ? '到手價' : '售價' }[m];
  // i.pay：有填省錢設定時是到手價，否則是售價
  const value = i => {
    switch (m) {
      case 'sheets': return i.q.totalSheets ? i.pay / i.q.totalSheets * 100 : null;
      case 'ml': return i.q.totalMl ? i.pay / i.q.totalMl * 100 : null;
      case 'g': return i.q.totalG ? i.pay / i.q.totalG * 100 : null;
      case 'unit': return i.q.unit === domUnit ? i.pay / i.q.count : null;
      default: return i.pay;
    }
  };
  const digits = m === 'price' ? 0 : m === 'unit' ? 2 : 1;
  return { m, label, value, digits, domUnit };
}
// 標籤顏色：預購＝橘色提醒，折扣/免運/折價券＝綠色
const tagCls = t => /預購/.test(t) ? 'w' : /折|免運|贈|送/.test(t) ? 'p' : '';
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

// ---------- 畫面 ----------
function renderControls() {
  $('#controls').innerHTML = `
    <div class="chips">${P_KEYS.map(k => `<label class="chip" style="--pc:${PLATFORMS[k].color}"><input type="checkbox" data-plat="${k}" ${settings.platforms[k] ? 'checked' : ''}><span class="dot" style="background:${PLATFORMS[k].color}"></span>${esc(PLATFORMS[k].name)}</label>`).join('')}</div>
    <label class="inline"><input type="checkbox" id="strict" ${settings.strict ? 'checked' : ''}>標題要包含所有關鍵字</label>
    <label class="inline" title="蝦皮商城＝品牌官方、大型通路等認證賣場，排除個人賣家和代購"><input type="checkbox" id="shopeeMall" ${settings.shopeeMall ? 'checked' : ''}>蝦皮只看商城</label>
    <label class="inline"><input type="checkbox" id="hideAds" ${settings.hideAds ? 'checked' : ''}>隱藏廣告</label>
    <label class="inline">排除字 <input type="text" id="exclude" value="${esc(settings.exclude)}" placeholder="例如：濕紙巾 紙手帕" size="16"></label>
    <label class="inline">比較基準 <select id="metric">
      ${[['auto', '自動判斷'], ['sheets', '每100抽（面紙）'], ['unit', '每單位（包/瓶/個…）'], ['ml', '每100ml'], ['g', '每100g'], ['price', '只看售價']].map(([v, t]) => `<option value="${v}" ${settings.metric === v ? 'selected' : ''}>${t}</option>`).join('')}
    </select></label>
    <details class="costbox"><summary>💰 我的省錢設定（算到手價）<span id="costOn">${useNet() ? '・已啟用' : ''}</span></summary>
      <div class="sub2">依你自己的情況填，只存在這個瀏覽器，留空就不算。商品有標「免運」的不加運費；折價券因人而異，不算進去。</div>
      <table class="costtable"><thead><tr><th>平台</th><th>單買運費</th><th>滿多少免運</th><th>信用卡／點數回饋</th></tr></thead><tbody>
      ${P_KEYS.map(k => `<tr><td>${esc(PLATFORMS[k].name)}</td>
        <td>$ <input type="number" min="0" data-cost="${k}" data-f="fee" value="${esc(settings.cost[k].fee)}" placeholder="例如 60"></td>
        <td>$ <input type="number" min="0" data-cost="${k}" data-f="free" value="${esc(settings.cost[k].free)}" placeholder="例如 490"></td>
        <td><input type="number" min="0" max="100" step="0.1" data-cost="${k}" data-f="rebate" value="${esc(settings.cost[k].rebate)}" placeholder="例如 3"> %</td></tr>`).join('')}
      </tbody></table>
    </details>`;
  const save = () => { store.set('settings', settings); render(); };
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
  $('#shopeeMall').addEventListener('change', e => {
    settings.shopeeMall = e.target.checked; save();
    if (state.kw && settings.platforms.shopee) runPlatform('shopee', state.kw, state.token);
  });
  $('#exclude').addEventListener('input', e => { settings.exclude = e.target.value; save(); });
  $('#metric').addEventListener('change', e => { settings.metric = e.target.value; save(); });
}
function renderHistory() {
  $('#history').innerHTML = history.length ? `最近搜尋：${history.map(h => `<button type="button" data-h="${esc(h)}">${esc(h)}</button>`).join('')}` : '';
  $('#history').querySelectorAll('[data-h]').forEach(b => b.addEventListener('click', () => { $('#kw').value = b.dataset.h; search(b.dataset.h); }));
}

function render() {
  const el = $('#results');
  if (!state.kw) { el.innerHTML = `<div class="empty-hint">輸入商品名稱後按「比價」。關鍵字越精準結果越好，例如「舒潔 袖珍包」比「衛生紙」好。</div>`; return; }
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
  const items = visibleItems();
  const M = decideMetric(items);
  items.forEach(i => { i.mv = M.value(i); });
  const net = useNet();
  // 防誤判：比整體行情（中位數）便宜一半以上、數量是範圍（15~30包）、蝦皮多規格 → 先不選為最划算
  // 手動修正過數量的視為已確認
  const withMv = items.filter(i => i.mv != null);
  const medAll = withMv.length >= 5 ? median(withMv.map(i => i.mv)) : null;
  items.forEach(i => {
    i.odd = !i.edited && !!medAll && i.mv != null && i.mv < medAll * 0.5;
    i.sus = !i.edited && (i.odd || i.q.uncertain || !!i.priceRange);
  });

  // 狀態列
  const statusHtml = `<div class="status">${P_KEYS.map(k => {
    const r = state.res[k], p = PLATFORMS[k];
    const extra = r.status === 'err' ? (r.flags?.needLogin ? ` <a href="${p.home}" target="_blank" rel="noopener">去登入</a>，再` : r.flags?.blocked ? ` <a href="${p.home}" target="_blank" rel="noopener">先開一次首頁</a>，再` : ' ') + `<button class="link" data-retry="${k}">重試</button>` : '';
    const shown = items.filter(i => i.platform === k).length;
    return `<div class="card st ${r.status === 'err' ? 'err' : ''}" style="--pc:${p.color}">
      <b>${r.status === 'loading' ? '<span class="spin"></span>' : ''}${esc(p.name)}</b>
      <span class="msg">${esc(r.msg)}${r.status === 'ok' && r.items.length && shown !== r.items.length ? `，符合條件 ${shown} 筆` : ''}${extra}</span>
      ${r.status !== 'off' ? `<a class="sub2" href="${esc(p.searchPage(state.kw, settings))}" target="_blank" rel="noopener">開原始搜尋頁 ↗</a>` : ''}
    </div>`;
  }).join('')}</div>`;

  // 各平台最划算
  const byPlat = {};
  P_KEYS.forEach(k => {
    const all = items.filter(i => i.platform === k && i.mv != null).sort((a, b) => a.mv - b.mv);
    const clean = all.filter(i => !i.sus);
    byPlat[k] = clean.length ? clean : all; // 整個平台都可疑時才退而求其次，卡片會標 ⚠
  });
  const bests = P_KEYS.filter(k => settings.platforms[k] && byPlat[k].length).map(k => byPlat[k][0]);
  const winner = bests.reduce((a, b) => (!a || b.mv < a.mv ? b : a), null);
  const fmtM = v => v == null ? '無法換算' : money(v, M.digits);
  const costNote = i => [i.cost.ship ? `含運 ${money(i.cost.ship)}` : '', i.cost.back ? `回饋 −${money(i.cost.back, i.cost.back % 1 ? 1 : 0)}` : '', i.cost.gap > 0 ? `差 ${money(i.cost.gap)} 免運` : ''].filter(Boolean);
  const bestHtml = `<h2 class="sec">各平台最划算 <small>依「${esc(M.label)}」比較${net ? '・已算進運費和回饋（到手價）' : ''}${settings.metric === 'auto' ? '（自動判斷，可在上方切換）' : ''}</small></h2>
    <div class="best">${P_KEYS.filter(k => settings.platforms[k]).map(k => {
      const p = PLATFORMS[k], b = byPlat[k][0], r = state.res[k];
      if (!b) return `<div class="card bc empty" style="--pc:${p.color}"><span class="plat">${esc(p.name)}</span>${r.status === 'loading' ? '<span><span class="spin"></span>搜尋中…</span>' : '沒有可比較的商品'}</div>`;
      const runners = byPlat[k].slice(1, 3);
      return `<div class="card bc ${b === winner && bests.length > 1 ? 'win' : ''}" style="--pc:${p.color}">
        ${b === winner && bests.length > 1 ? '<span class="ribbon">全場最划算</span>' : ''}
        <span class="plat">${esc(p.name)}</span>
        <img src="${esc(b.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">
        <div class="name" title="${esc(b.name)}">${esc(b.name)}</div>
        <div class="metric">${fmtM(b.mv)} <small>${M.m === 'price' ? '' : esc(M.label)}</small></div>
        <div class="price">售價 ${money(b.price)}${b.origPrice && b.origPrice > b.price ? ` <s>${money(b.origPrice)}</s>` : ''}・${esc(b.q.label)}${b.priceRange ? ' ⚠多規格' : ''}
          ${net ? `<br><b>到手 ${money(b.cost.net)}</b>${costNote(b).length ? `（${costNote(b).join('・')}）` : ''}` : ''}<br>${esc(b.shop)}</div>
        ${b.sus ? '<div class="susnote">⚠ 這個平台找不到數量確定的商品，數量或價格請點進去確認</div>' : ''}
        <a class="go" href="${esc(b.url)}" target="_blank" rel="noopener">前往賣場</a>
        ${runners.length ? `<div class="runner">其次：${runners.map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener" title="${esc(x.name)}">${fmtM(x.mv)}・${esc(x.name)}</a>`).join('')}</div>` : ''}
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
    if (net) facts.push('已把你填的運費和回饋算進去（到手價）；折價券沒有算。');
    analysisHtml = `<h2 class="sec">價格分析</h2>
    <div class="analysis">
      <div class="card"><h3>${esc(M.label)}：最低 vs 中位數</h3>
        ${rows.map(r => `<div class="bar-row" style="--pc:${PLATFORMS[r.k].color}">
          <span>${esc(PLATFORMS[r.k].name)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${(r.best / max * 100).toFixed(1)}%"></div>${r.med ? `<div class="bar-med" style="left:${(r.med / max * 100).toFixed(1)}%" title="中位數 ${fmtM(r.med)}"></div>` : ''}</div>
          <span class="v">${fmtM(r.best)}</span></div>`).join('')}
        <div class="legend">色條＝該平台最低；黑線＝該平台的中位數（一般行情）。越短越便宜。</div>
      </div>
      <div class="card"><h3>重點</h3><ul class="facts">${facts.map(f => `<li>${f}</li>`).join('')}</ul></div>
    </div>`;
  }

  // 全部結果表格
  const viewItems = items.filter(i => state.view === 'all' || i.platform === state.view);
  const sorters = {
    metric: (a, b) => (a.mv ?? Infinity) - (b.mv ?? Infinity),
    price: (a, b) => a.price - b.price,
    pay: (a, b) => a.pay - b.pay,
    rating: (a, b) => (b.ratingCount || 0) - (a.ratingCount || 0),
  };
  viewItems.sort((a, b) => state.sortDir * sorters[state.sortBy](a, b));
  const shownItems = viewItems.slice(0, state.limit);
  const arrow = k => state.sortBy === k ? (state.sortDir > 0 ? ' ▲' : ' ▼') : '';
  const tableHtml = items.length ? `<h2 class="sec">全部結果 <small>${items.length} 筆・點欄位標題可排序・點數量可修正</small></h2>
    <div class="tabs">${['all', ...P_KEYS.filter(k => settings.platforms[k])].map(v => `<button type="button" data-view="${v}" class="${state.view === v ? 'on' : ''}">${v === 'all' ? '全部' : esc(PLATFORMS[v].name)} (${v === 'all' ? items.length : items.filter(i => i.platform === v).length})</button>`).join('')}</div>
    <div class="card tablecard"><table>
      <thead><tr><th>平台</th><th>商品</th><th>數量</th><th class="num" data-sort="price">售價${arrow('price')}</th>${net ? `<th class="num" data-sort="pay">到手價${arrow('pay')}</th>` : ''}<th class="num" data-sort="metric">${esc(M.label)}${arrow('metric')}</th><th class="num" data-sort="rating">評價${arrow('rating')}</th></tr></thead>
      <tbody>${shownItems.map((i, idx) => {
        const p = PLATFORMS[i.platform];
        return `<tr class="${idx === 0 && state.sortBy === 'metric' && state.sortDir > 0 && i.mv != null ? 'rank1' : ''}">
          <td><span class="pb" style="--pc:${p.color}">${esc(p.name.split(' ')[0])}</span></td>
          <td class="prod"><img src="${esc(i.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'"><div>
            <a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.name)}</a>
            <div class="sub2">${esc(i.shop)}${i.sold ? '・' + esc(i.sold) : ''}</div>
            <div>${(i.tags || []).map(t => `<span class="tag ${tagCls(t)}">${esc(t)}</span>`).join('')}${i.priceRange ? '<span class="tag w">⚠ 多規格，顯示最低價</span>' : ''}${i.odd ? '<span class="tag w">⚠ 比行情便宜一半以上，請確認數量</span>' : ''}</div></div></td>
          <td><button type="button" class="qty ${i.q.uncertain || i.priceRange ? 'warn' : ''} ${i.edited ? 'edited' : ''}" data-key="${esc(itemKey(i))}" data-label="${esc(i.q.label)}" title="點一下修正數量">${esc(i.q.label)}${i.q.uncertain ? ' ?' : ''}</button></td>
          <td class="num">${money(i.price)}${i.origPrice && i.origPrice > i.price ? `<div class="sub2"><s>${money(i.origPrice)}</s></div>` : ''}</td>
          ${net ? `<td class="num">${money(i.cost.net)}<div class="sub2">${costNote(i).join('<br>')}</div></td>` : ''}
          <td class="num"><b>${fmtM(i.mv)}</b></td>
          <td class="num">${i.rating ? '★' + i.rating : ''}${i.ratingCount ? `<div class="sub2">${i.ratingCount.toLocaleString()} 則</div>` : ''}</td>
        </tr>`;
      }).join('')}</tbody></table></div>
    ${viewItems.length > state.limit ? `<button class="more" type="button" id="more">再顯示 ${Math.min(60, viewItems.length - state.limit)} 筆</button>` : ''}` : '';

  el.innerHTML = statusHtml + bestHtml + analysisHtml + tableHtml;

  el.querySelectorAll('[data-retry]').forEach(b => b.addEventListener('click', () => runPlatform(b.dataset.retry, state.kw, state.token)));
  el.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { state.view = b.dataset.view; state.limit = 60; render(); }));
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

// ---------- 啟動 ----------
$('#search-form').addEventListener('submit', e => { e.preventDefault(); search($('#kw').value); });
$('#ver').textContent = `網頁版本 ${APP_VERSION}`;
renderControls(); renderHistory(); render();
waitForBridge(2000).then(ok => {
  renderBanner();
  if (bridge.version) $('#ver').textContent = `網頁版本 ${APP_VERSION}・連線元件 ${bridge.version}`;
  const q = new URLSearchParams(location.search).get('q');
  if (q && (ok || MOCK)) { $('#kw').value = q; search(q); }
});
