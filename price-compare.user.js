// ==UserScript==
// @name         比價小幫手 連線元件
// @namespace    price-compare-helper
// @version      1.2.0
// @description  讓「比價小幫手」網頁可以讀取 momo、PChome、酷澎、蝦皮、屈臣氏、康是美、寶雅的搜尋結果。只讀搜尋結果和商品規格價格，不會碰你的帳號、購物車或訂單。
// @match        https://blank0304.github.io/price-compare/*
// @match        https://shopee.tw/*
// @match        https://www.tw.coupang.com/*
// @match        https://www.watsons.com.tw/*
// @connect      ecshweb.pchome.com.tw
// @connect      www.momoshop.com.tw
// @connect      www.tw.coupang.com
// @connect      shopee.tw
// @connect      api.watsons.com.tw
// @connect      shop.cosmed.com.tw
// @connect      www.poyabuy.com.tw
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        unsafeWindow
// @run-at       document-start
// @noframes
// ==/UserScript==

/*
 * 這支腳本只做一件事：替比價網頁「代為讀取」各購物網站的搜尋結果。
 * 解析與畫面都在網頁那邊，所以大部分更新都不需要動到這支腳本。
 * 只有網址符合下方 ALLOW 清單（各站的搜尋網址）才會讀取。
 */
(function () {
  'use strict';
  const VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '0';
  const ALLOW = [
    /^https:\/\/ecshweb\.pchome\.com\.tw\/search\//,
    /^https:\/\/www\.momoshop\.com\.tw\/search\//,
    /^https:\/\/www\.tw\.coupang\.com\/search\?/,
    /^https:\/\/shopee\.tw\/api\/v4\/search\/search_items\?/,
    /^https:\/\/shopee\.tw\/api\/v4\/pdp\/get_pc\?/, // 蝦皮單一商品的各規格價格（只讀）
    /^https:\/\/api\.watsons\.com\.tw\/api\/v2\/wtctw\/products\/search\?/,
    /^https:\/\/shop\.cosmed\.com\.tw\/v2\/Search\?/,
    /^https:\/\/www\.poyabuy\.com\.tw\/v2\/Search\?/,
  ];
  const allowed = url => typeof url === 'string' && ALLOW.some(r => r.test(url));
  const shopeeHeaders = { accept: 'application/json' };
  const isApi = url => /\/api\//.test(url);
  // 背景分頁要開在哪個網站（屈臣氏的資料在 api 子網域，但要從主網站讀才不會被擋）
  const TAB_HOST = { 'api.watsons.com.tw': 'www.watsons.com.tw' };
  const tabHostOf = url => { const h = new URL(url).hostname; return TAB_HOST[h] || h; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const host = location.hostname;

  // ---------- 在蝦皮/酷澎/屈臣氏分頁裡：替比價頁讀取（用網站自己的連線，最不容易被擋）----------
  if (host === 'shopee.tw' || host === 'www.tw.coupang.com' || host === 'www.watsons.com.tw') {
    const m = location.hash.match(/^#pcb=([\w-]+)/);
    let id = m && m[1];
    if (!id) {
      const p = GM_getValue('pcb_pending_' + host);
      if (p && Date.now() - p.t < 30000) id = p.id;
    }
    if (!id) return;
    const req = GM_getValue('pcb_req_' + id);
    const urls = req && (req.urls || [req.url]);
    if (!urls || !urls.length || !urls.every(u => allowed(u) && tabHostOf(u) === host) || Date.now() - req.t > 60000) return;
    GM_deleteValue('pcb_pending_' + host);
    const one = async url => {
      try {
        const r = await unsafeWindow.fetch(url, { credentials: 'include', headers: isApi(url) ? shopeeHeaders : {} });
        return { ok: true, status: r.status, text: await r.text(), via: 'tab' };
      } catch (e) {
        return { ok: false, error: String(e), via: 'tab' };
      }
    };
    const run = async () => {
      await sleep(1200);
      let out;
      if (!req.urls) out = await one(req.url);
      else { // 一次讀好幾個（蝦皮多規格），一個一個慢慢讀，出錯就停
        const results = [];
        for (const u of req.urls) {
          const r = await one(u);
          results.push(r);
          if (!r.ok || r.status >= 400) break;
          await sleep(400);
        }
        out = { ok: true, results, via: 'tab' };
      }
      GM_setValue('pcb_res_' + id, out);
    };
    if (document.readyState === 'complete') run(); else window.addEventListener('load', run);
    return;
  }

  // ---------- 在比價網頁上：接收網頁的請求 ----------
  // 雙重保險：只在自己的比價網址上回應（@match 之外再檢查一次）
  const APP_PREFIX = 'https://blank0304.github.io/price-compare/';
  const isApp = () => location.href.startsWith(APP_PREFIX) && !!document.querySelector('meta[name="price-compare-app"]');
  const post = msg => window.postMessage(msg, location.origin);

  function direct(url) {
    return new Promise(resolve => {
      GM_xmlhttpRequest({
        method: 'GET', url, timeout: 20000,
        headers: isApi(url) ? shopeeHeaders : { accept: 'text/html,application/json;q=0.9,*/*;q=0.8' },
        onload: r => resolve({ ok: true, status: r.status, text: r.responseText, via: 'direct' }),
        onerror: () => resolve({ ok: false, error: 'network', via: 'direct' }),
        ontimeout: () => resolve({ ok: false, error: 'timeout', via: 'direct' }),
      });
    });
  }

  // url 可以是一個網址，或同一個網站的好幾個網址（陣列，一個分頁讀完）
  function viaTab(url) {
    return new Promise(resolve => {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const many = Array.isArray(url);
      const tabHost = tabHostOf(many ? url[0] : url);
      const origin = 'https://' + tabHost;
      const resKey = 'pcb_res_' + id;
      GM_setValue('pcb_req_' + id, many ? { urls: url, t: Date.now() } : { url, t: Date.now() });
      GM_setValue('pcb_pending_' + tabHost, { id, t: Date.now() });
      let tab = null;
      const finish = v => {
        clearTimeout(timer);
        GM_removeValueChangeListener(listener);
        GM_deleteValue(resKey);
        GM_deleteValue('pcb_req_' + id);
        try { tab && tab.close(); } catch (e) { /* ignore */ }
        resolve(v);
      };
      const listener = GM_addValueChangeListener(resKey, (k, oldV, newV) => { if (newV) finish(newV); });
      const timer = setTimeout(() => finish({ ok: false, error: 'tab-timeout', via: 'tab' }), many ? 55000 : 40000);
      tab = GM_openInTab(origin + '/#pcb=' + id, { active: false, insert: true, setParent: true });
    });
  }

  window.addEventListener('message', async e => {
    if (e.origin !== location.origin) return;
    const d = e.data;
    if (!d || typeof d !== 'object' || !isApp()) return;
    if (d.pc === 'pc-ping') return post({ pc: 'pc-hello', version: VERSION });
    if (d.pc !== 'pc-req') return;
    // 一次好幾個網址：只能用背景分頁、同一個網站、最多 10 個
    if (Array.isArray(d.urls)) {
      const okList = d.urls.length && d.urls.length <= 10 && d.urls.every(allowed) && new Set(d.urls.map(tabHostOf)).size === 1;
      if (!okList) return post({ pc: 'pc-res', id: d.id, ok: false, error: 'not-allowed' });
      return post({ pc: 'pc-res', id: d.id, ...(await viaTab(d.urls)) });
    }
    if (!allowed(d.url)) return post({ pc: 'pc-res', id: d.id, ok: false, error: 'not-allowed' });
    const res = d.mode === 'tab' ? await viaTab(d.url) : await direct(d.url);
    post({ pc: 'pc-res', id: d.id, ...res });
  });

  const hello = () => { if (isApp()) { document.documentElement.dataset.pcBridge = VERSION; post({ pc: 'pc-hello', version: VERSION }); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hello); else hello();
})();
