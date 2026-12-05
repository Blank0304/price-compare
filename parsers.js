// 各平台的搜尋網址與解析器。網站改版時，通常只需要改這個檔案。
// 這個檔案放在 GitHub Pages，推上去後朋友重新整理網頁就是新版，不用更新腳本。

const enc = encodeURIComponent;

export const PLATFORMS = {
  momo: {
    key: 'momo', name: 'momo', color: '#d6006f',
    home: 'https://www.momoshop.com.tw/',
    searchPage: kw => `https://www.momoshop.com.tw/search/searchShop.jsp?keyword=${enc(kw)}`,
    requests: kw => [1, 2].map(p => `https://www.momoshop.com.tw/search/${enc(kw)}?searchType=1&curPage=${p}&_isFuzzy=0`),
    tabFallback: false,
    parse: parseMomo,
  },
  pchome: {
    key: 'pchome', name: 'PChome 24h', color: '#e0261b',
    home: 'https://24h.pchome.com.tw/',
    searchPage: kw => `https://24h.pchome.com.tw/search/?q=${enc(kw)}`,
    requests: kw => [1, 2].map(p => `https://ecshweb.pchome.com.tw/search/v4.3/all/results?q=${enc(kw)}&page=${p}&sort=rnk/dc`),
    tabFallback: false,
    parse: parsePchome,
  },
  coupang: {
    key: 'coupang', name: '酷澎 Coupang', color: '#0073e9',
    home: 'https://www.tw.coupang.com/',
    searchPage: kw => `https://www.tw.coupang.com/search?q=${enc(kw)}`,
    requests: kw => [`https://www.tw.coupang.com/search?q=${enc(kw)}`],
    tabFallback: true,
    parse: parseCoupang,
  },
  shopee: {
    key: 'shopee', name: '蝦皮 Shopee', color: '#ee4d2d',
    home: 'https://shopee.tw/',
    // opts.shopeeMall = true → 只搜「蝦皮商城」（官方/品牌/大型通路賣場）
    searchPage: (kw, opts = {}) => opts.shopeeMall ? `https://shopee.tw/mall/search?keyword=${enc(kw)}` : `https://shopee.tw/search?keyword=${enc(kw)}`,
    requests: (kw, opts = {}) => [`https://shopee.tw/api/v4/search/search_items?by=relevancy&keyword=${enc(kw)}&limit=60&newest=0&order=desc&page_type=search&version=2`
      + (opts.shopeeMall ? '&scenario=PAGE_MALL_SEARCH&official_mall=1' : '&scenario=PAGE_GLOBAL_SEARCH')],
    tabFallback: true,
    parse: parseShopee,
  },
  // 以下三個平台需要連線元件 1.1.0 以上
  watsons: {
    key: 'watsons', name: '屈臣氏', color: '#00a29a', minBridge: '1.1.0',
    home: 'https://www.watsons.com.tw/',
    searchPage: kw => `https://www.watsons.com.tw/search?text=${enc(kw)}`,
    requests: kw => [`https://api.watsons.com.tw/api/v2/wtctw/products/search?query=${enc(kw)}&fields=FULL&lang=zh_TW&curr=TWD&pageSize=48&currentPage=0`],
    tabFallback: true,
    parse: parseWatsons,
  },
  cosmed: {
    key: 'cosmed', name: '康是美', color: '#c8102e', minBridge: '1.1.0',
    home: 'https://shop.cosmed.com.tw/',
    searchPage: kw => `https://shop.cosmed.com.tw/v2/Search?q=${enc(kw)}`,
    requests: kw => [`https://shop.cosmed.com.tw/v2/Search?q=${enc(kw)}`],
    tabFallback: false,
    parse: html => parse91app(html, 'cosmed', 'https://shop.cosmed.com.tw', '康是美網路商店'),
  },
  poya: {
    key: 'poya', name: '寶雅', color: '#e8730c', minBridge: '1.1.0',
    home: 'https://www.poyabuy.com.tw/',
    searchPage: kw => `https://www.poyabuy.com.tw/v2/Search?q=${enc(kw)}`,
    requests: kw => [`https://www.poyabuy.com.tw/v2/Search?q=${enc(kw)}`],
    tabFallback: false,
    parse: html => parse91app(html, 'poya', 'https://www.poyabuy.com.tw', 'POYA寶雅線上買'),
  },
};
// 蝦皮單一商品的規格價格 API（連線元件 1.1.0 以上）
export const shopeeDetailUrl = (shopid, itemid) => `https://shopee.tw/api/v4/pdp/get_pc?item_id=${itemid}&shop_id=${shopid}&tz_offset_minutes=480&detail_level=0`;

// ---------- 共用小工具 ----------
const num = v => {
  if (v == null) return null;
  const n = parseFloat(String(v).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : null;
};

function grabJsonAfter(s, key, open = '[') {
  const i = s.indexOf(`"${key}":${open}`);
  if (i < 0) return null;
  const st = s.indexOf(open, i);
  let depth = 0, inStr = false;
  for (let k = st; k < s.length; k++) {
    const c = s[k];
    if (inStr) { if (c === '\\') k++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (depth === 0) { try { return JSON.parse(s.slice(st, k + 1)); } catch { return null; } } }
  }
  return null;
}

// ---------- momo：搜尋頁是 Next.js 伺服器渲染，資料藏在 self.__next_f.push 裡 ----------
export function parseMomo(html) {
  let flight = '';
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m;
  while ((m = re.exec(html))) { try { flight += JSON.parse(m[1]); } catch { /* skip */ } }
  const list = grabJsonAfter(flight, 'goodsInfoList') || grabJsonAfter(html, 'goodsInfoList');
  if (!list) return { items: [], error: html.length < 2000 ? '回應異常' : null };
  const items = list.map(g => {
    const price = num(g.SALE_PRICE) ?? num(g.goodsPriceModel?.basePrice?.price) ?? num(g.goodsPrice);
    const gTags = (g.goodsTag || []).map(t => t.content);
    // 副標只留促銷字樣（最高折100、滿1099折200…），行銷文案和偏遠地區提醒不顯示
    const sub = String(g.goodsSubName || '');
    const promo = /折|免運|贈|送/.test(sub) && !/偏遠|不配/.test(sub) ? sub : '';
    return {
      platform: 'momo',
      id: g.goodsCode,
      name: g.goodsName,
      price,
      origPrice: num(g.marketPriceModel?.basePrice?.price),
      url: `https://www.momoshop.com.tw/goods/GoodsDetail.jsp?i_code=${g.goodsCode}`,
      img: g.imgUrl || (g.imgUrlArray || [])[0] || '',
      // 有 shopName 的是「momo 店+」第三方賣家，出貨和運費跟 momo 自營不同
      shop: g.shopName ? `${g.shopName}（momo 店+）` : 'momo 購物網',
      sold: g.totalSalesInfo?.text || '',
      rating: num(g.rating),
      ratingCount: num(g.ratingTimes),
      tags: [gTags.includes('預') ? '預購' : '', ...(g.goodsActivityTag || []).map(t => t.content), promo,
        g.isSpeedArrive === 'true' ? '快速到貨' : ''].filter(Boolean),
    };
  }).filter(i => i.price);
  return { items };
}

// ---------- PChome：有公開 JSON API ----------
export function parsePchome(text) {
  let j;
  try { j = JSON.parse(text); } catch { return { items: [], error: 'PChome 回應不是 JSON' }; }
  // PChome 同一個商品頁的各規格是同一個價格（例如「10抽x15~30包」的 30包和15包都賣 $89），
  // 所以名稱寫成範圍時，用最多的那個數量來算（rangeMax），並提醒下單選數量最多的規格
  const items = (j.Prods || []).map(p => ({
    rangeMax: hasRange(toHalf(p.Name || '')),
    platform: 'pchome',
    id: p.Id,
    name: p.Name,
    price: num(p.Price),
    origPrice: num(p.OriginPrice),
    url: `https://24h.pchome.com.tw/prod/${p.Id}`,
    img: p.PicS ? `https://img.pchome.com.tw/cs${p.PicS}` : '',
    shop: p.isPChome ? 'PChome 24h 購物' : 'PChome 商店街',
    sold: '',
    rating: num(p.ratingValue),
    ratingCount: num(p.reviewCount),
    tags: [p.CouponActId?.length ? '可用折價券' : '', hasRange(toHalf(p.Name || '')) ? '多規格同價，下單請選數量最多的' : ''].filter(Boolean),
  })).filter(i => i.price);
  return { items, totalPage: j.TotalPage || 1 };
}

// ---------- 酷澎：伺服器渲染 HTML，需要瀏覽器的 cookie ----------
export function parseCoupang(html) {
  if (/沒有權限存取|Access Denied/i.test(html)) return { items: [], blocked: true };
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lis = [...doc.querySelectorAll('li[class*="ProductUnit_productUnit"]')];
  if (!lis.length) return { items: [], blocked: !/ProductUnit|search/i.test(doc.title + html.slice(0, 5000)) };
  const items = lis.map(li => {
    const a = li.querySelector('a[href*="/products/"]');
    if (!a) return null;
    const u = new URL(a.getAttribute('href'), 'https://www.tw.coupang.com');
    const keep = new URLSearchParams();
    for (const k of ['itemId', 'vendorItemId']) if (u.searchParams.get(k)) keep.set(k, u.searchParams.get(k));
    const imgs = [...li.querySelectorAll('img')];
    const img = imgs.find(i => /thumbnail|\/retail\/|vendor_inventory/.test(i.getAttribute('src') || '')) || imgs.find(i => i.getAttribute('alt'));
    const name = (li.querySelector('[class*="productName"]')?.textContent || img?.getAttribute('alt') || '').trim();
    const priceBox = li.querySelector('[class*="PriceArea_priceArea"], [class*="priceArea"]');
    const priceText = priceBox?.textContent || '';
    // 逐個文字節點找「$數字」，避免把原價和折扣%黏在一起（例如 $232 + 5%）
    const prices = [];
    if (priceBox) {
      const walker = doc.createTreeWalker(priceBox, 4 /* SHOW_TEXT */);
      let inParen = false;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = n.textContent.trim();
        if (t.startsWith('(')) inParen = true;
        if (!inParen) { const mm = t.match(/^\$\s?([\d,]+)$/); if (mm) prices.push(num(mm[1])); }
        if (t.endsWith(')')) inParen = false;
      }
    }
    if (!prices.length) [...priceText.replace(/\([^)]*\)/g, ' ').matchAll(/\$\s?([\d,]+)/g)].forEach(m => prices.push(num(m[1])));
    const price = prices.length ? prices[prices.length - 1] : null;
    const orig = prices.length > 1 ? Math.max(...prices) : null;
    const unitHint = (priceText.match(/\(([^)]*\/[^)]*)\)/) || [])[1] || '';
    const hm = unitHint.replace(/\s/g, '').match(/^\$([\d,.]+)\/([\d.]+)(抽|張|ml|g|個|入|包)$/i);
    const ratingBox = li.querySelector('[class*="ProductRating_productRating"]');
    const full = ratingBox ? ratingBox.querySelectorAll('[class*="fullRating"]').length : 0;
    const half = ratingBox ? ratingBox.querySelectorAll('[class*="halfRating"]').length : 0;
    const info = [...li.querySelectorAll('span')].map(s => s.textContent.trim()).find(t => t.includes('∙')) || '';
    const imgSrc = img?.getAttribute('src') || '';
    return {
      platform: 'coupang',
      id: u.pathname.split('-').pop() + (keep.get('vendorItemId') ? '_' + keep.get('vendorItemId') : ''),
      name,
      price,
      origPrice: orig && orig > price ? orig : null,
      url: u.origin + u.pathname + (keep.toString() ? '?' + keep : ''),
      img: imgSrc.startsWith('//') ? 'https:' + imgSrc : imgSrc,
      shop: info.split('∙')[0].trim() || '酷澎',
      sold: '',
      rating: full ? full + half * 0.5 : null,
      ratingCount: num(ratingBox?.textContent),
      unitHint: hm ? { price: num(hm[1]), qty: parseFloat(hm[2]), unit: hm[3] } : null,
      tags: [unitHint ? `酷澎標示 ${unitHint}` : '', /免運/.test(info) ? '免運' : '', /廣告|^AD$/.test(li.textContent) ? '廣告' : ''].filter(Boolean),
    };
  }).filter(i => i && i.price && i.name);
  return { items };
}

// ---------- 蝦皮：JSON API，需要登入狀態 ----------
export function parseShopee(text) {
  let j;
  try { j = JSON.parse(text); } catch { return { items: [], blocked: true }; }
  if (j.error && !j.items) return { items: [], needLogin: [90309999, 19, 4].includes(j.error), error: `蝦皮錯誤碼 ${j.error}` };
  const toPrice = raw => raw ? Math.round(raw / 1000) / 100 : null;
  const items = (j.items || []).map(it => {
    const b = it.item_basic;
    if (!b) return it.item_data ? shopeeNewFormat(it, toPrice) : null;
    let disp = b.item_card_display_price;
    if (typeof disp === 'string') { try { disp = JSON.parse(disp); } catch { disp = null; } }
    const raw = disp?.price ?? b.price_min ?? b.price;
    const rating = b.item_rating?.rating_star;
    return {
      platform: 'shopee',
      id: `${b.shopid}_${b.itemid}`,
      name: b.name,
      price: raw ? Math.round(raw / 1000) / 100 : null,
      origPrice: b.price_before_discount ? Math.round(b.price_before_discount / 1000) / 100 : null,
      url: `https://shopee.tw/product/${b.shopid}/${b.itemid}`,
      img: b.image ? `https://down-tw.img.susercontent.com/file/${b.image}_tn` : '',
      shop: (b.shop_name || '蝦皮賣家') + (b.is_official_shop ? '（官方）' : ''),
      sold: b.historical_sold ? `已售 ${b.historical_sold.toLocaleString()}` : '',
      rating: rating ? Math.round(rating * 10) / 10 : null,
      ratingCount: b.item_rating?.rating_count?.[0] ?? b.cmt_count ?? null,
      priceRange: b.price_min !== b.price_max,
      tags: [b.show_free_shipping ? '免運' : '', it.adsid ? '廣告' : '', b.shop_location || ''].filter(Boolean),
    };
  }).filter(i => i && i.price);
  return { items };
}

// 蝦皮商品頁 API → 各規格 [{ id, name, price }]
export function parseShopeeModels(text) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  const models = j?.data?.item?.models;
  if (!Array.isArray(models)) return null;
  return models.map(m => ({ id: m.model_id ?? m.modelid, name: String(m.name || '').trim(), price: m.price ? Math.round(m.price / 1000) / 100 : null,
    soldOut: m.stock === 0 || m.normal_stock === 0 }))
    .filter(m => m.price && m.name && !m.soldOut);
}

// ---------- 屈臣氏：SAP Commerce JSON API，要從瀏覽器讀 ----------
export function parseWatsons(text) {
  let j;
  try { j = JSON.parse(text); } catch { return { items: [], blocked: true }; }
  const val = p => (p && typeof p === 'object' ? num(p.value) : num(p));
  const items = (j.products || []).map(p => {
    const brand = p.masterBrand?.name || '';
    const name = String(p.name || '');
    const price = val(p.price);
    const strike = val(p.strikeThroughPrice) ?? val(p.elabOldPrice);
    const img = p.images?.[0]?.url || '';
    const promo = [p.promotionFirstTag, ...(Array.isArray(p.promotionTags) ? p.promotionTags : [])]
      .map(t => (typeof t === 'string' ? t : t?.name || t?.description || '')).filter(Boolean);
    return {
      platform: 'watsons',
      id: p.code,
      name: brand && !name.includes(brand) ? `${brand} ${name}` : name,
      price,
      origPrice: strike && strike > price ? strike : null,
      url: 'https://www.watsons.com.tw' + (p.url || `/p/${p.code}`),
      img: img.startsWith('/') ? 'https://api.watsons.com.tw' + img : img,
      shop: '屈臣氏',
      sold: '',
      rating: num(p.averageRating) ? Math.round(num(p.averageRating) * 10) / 10 : null,
      ratingCount: null,
      outOfStock: p.stock?.stockLevelStatus === 'outOfStock',
      tags: [...new Set(promo)].slice(0, 3),
    };
  }).filter(i => i.price && !i.outOfStock);
  return { items };
}

// ---------- 康是美、寶雅：都是 91APP 商店，搜尋結果在網頁裡的 serverRenderData ----------
export function parse91app(html, platform, origin, shopName) {
  const sr = grabJsonAfter(html, 'searchResult', '{');
  const list = sr?.SalePageList;
  if (!Array.isArray(list)) return { items: [], error: html.length < 2000 ? '回應異常' : null };
  const items = list.map(s => ({
    platform,
    id: String(s.Id),
    name: s.Title || '',
    price: num(s.Price),
    origPrice: num(s.SuggestPrice) > num(s.Price) ? num(s.SuggestPrice) : null,
    url: `${origin}/SalePage/Index/${s.Id}`,
    img: s.PicUrl ? (s.PicUrl.startsWith('//') ? 'https:' + s.PicUrl : s.PicUrl) : '',
    shop: shopName,
    sold: '',
    rating: null,
    ratingCount: null,
    tags: [s.IsFreeFee ? '免運' : ''].filter(Boolean),
    soldOut: !!s.IsSoldOut,
  })).filter(i => i.price && i.name && !i.soldOut);
  return { items };
}

// ---------- 多件優惠：從商品標籤看出「買一送一」「第2件4折」「2件77折」「任2件$399」----------
// 只看平台給的促銷標籤，不看商品名稱（名稱寫「買一送一」通常是已經包好的組合，價格已經含贈品）
// 回傳 { n: 要買幾件, total: n 件總共多少, label }；看不出來回傳 null
const CN_NUM = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
const toN = s => CN_NUM[s] ?? +s;
const pctOf = s => { // 「4折」→0.4、「77折」→0.77、「8.5折」→0.85、「半價」→0.5
  if (/半價/.test(s)) return 0.5;
  const v = parseFloat(s);
  if (!(v > 0)) return null;
  return v < 10 ? v / 10 : v / 100;
};
export function parseMultiBuy(tags, price) {
  if (!price || !Array.isArray(tags)) return null;
  const deals = [];
  for (const raw of tags) {
    const t = toHalf(String(raw || '')).replace(/\s+/g, '');
    let m;
    // 買一送一、買2送1
    if ((m = t.match(/買([一二兩三四五\d])送([一二兩三\d])(?![\d元$])/))) {
      const a = toN(m[1]), b = toN(m[2]);
      if (a > 0 && b > 0 && a + b <= 6) deals.push({ n: a + b, total: price * a, label: m[0] });
    }
    // 第2件4折、第二件半價、第2件1元
    if ((m = t.match(/第([二兩三2-5])件(半價|\d+(?:\.\d)?折|\d+元)/))) {
      const n = toN(m[1]);
      const extra = /元$/.test(m[2]) ? parseInt(m[2], 10) : price * pctOf(m[2]);
      if (n >= 2 && extra >= 0) deals.push({ n, total: price * (n - 1) + extra, label: m[0] });
    }
    // 2件77折、任選3件85折、滿2件9折（前面不能是「第」）
    if ((m = t.match(/(?<![第\d$])([二兩三2-5])件(\d+(?:\.\d)?)折/))) {
      const n = toN(m[1]), p = pctOf(m[2]);
      if (n >= 2 && p) deals.push({ n, total: price * n * p, label: m[0] });
    }
    // 任2件$399、2件499元
    if ((m = t.match(/(?<![第滿\d$])([二兩三2-5])件\$?(\d{2,5})元?(?!折)/))) {
      const n = toN(m[1]), total = +m[2];
      if (n >= 2) deals.push({ n, total, label: m[0] });
    }
  }
  // 合理性：要比原價買 n 件便宜，而且不會便宜到不合理（低於 3 折）
  const ok = deals.filter(d => d.total < price * d.n && d.total >= price * d.n * 0.3);
  if (!ok.length) return null;
  const best = ok.reduce((a, b) => (b.total / b.n < a.total / a.n ? b : a));
  return { ...best, total: Math.round(best.total * 100) / 100 };
}

// 蝦皮另一種回應格式（item_basic 是 null，資料在 item_data / item_card_displayed_asset）
function shopeeNewFormat(it, toPrice) {
  const d = it.item_data, a = it.item_card_displayed_asset || {};
  const disp = d.item_card_display_price || {};
  const sold = d.item_card_display_sold_count || {};
  const rating = d.item_rating?.rating_star;
  const isAd = it.bff_item_tracking?.is_ads || it.search_item_tracking?.is_ads;
  return {
    platform: 'shopee',
    id: `${d.shopid}_${d.itemid}`,
    name: a.name || '',
    price: toPrice(disp.price),
    origPrice: toPrice(disp.strikethrough_price || disp.original_price),
    url: `https://shopee.tw/product/${d.shopid}/${d.itemid}`,
    img: a.image ? `https://down-tw.img.susercontent.com/file/${a.image}_tn` : '',
    shop: d.shop_data?.shop_name || '蝦皮賣家',
    sold: sold.historical_sold_count_text || sold.monthly_sold_count_text || '',
    rating: rating ? Math.round(rating * 10) / 10 : null,
    ratingCount: d.item_rating?.rating_count?.[0] ?? null,
    priceRange: false,
    tags: [isAd ? '廣告' : '', a.shop_location || ''].filter(Boolean),
  };
}

// ---------- 從商品名稱推算數量，用來算「單位價格」 ----------
const COUNT_UNITS = ['包', '串', '袋', '入', '組', '盒', '箱', '件', '顆', '瓶', '罐', '捲', '卷', '片', '條', '個', '支', '雙', '錠', '粒', '球', '桶', '提'];
const SHEET_UNITS = ['抽', '張'];
const VOL = { ml: 1, ML: 1, mL: 1, Ml: 1, 毫升: 1, l: 1000, L: 1000, 公升: 1000 };
const WGT = { g: 1, G: 1, 克: 1, 公克: 1, kg: 1000, KG: 1000, Kg: 1000, 公斤: 1000 };

// 數量範圍，例如「15~30包」
const RANGE_RE = /(\d+(?:\.\d+)?)\s*[~～]\s*(\d+(?:\.\d+)?)(?=\s*[包抽張入串袋盒組片])/g;
// 把範圍換成較大的數字：「10抽x15~30包」→「10抽x30包」
const hasRange = s => new RegExp(RANGE_RE.source).test(s);
export function useRangeMax(name) { return toHalf(String(name || '')).replace(RANGE_RE, '$2'); }

function toHalf(s) {
  return s.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
}

export function parseQty(name) {
  const s = toHalf(String(name || ''));
  const unitAlt = [...SHEET_UNITS, ...COUNT_UNITS, ...Object.keys(VOL), ...Object.keys(WGT)]
    .sort((a, b) => b.length - a.length).map(u => u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const re = new RegExp(`(共|總共|合計)?\\s*(\\d+(?:\\.\\d+)?)\\s*(?:[~～-]\\s*(\\d+(?:\\.\\d+)?))?\\s*(${unitAlt})(?![月日天])`, 'g');
  const seen = new Map();
  let total = null, uncertain = false, m;
  while ((m = re.exec(s))) {
    const [, isTotal, a, b, unit] = m;
    const v = parseFloat(a);
    if (!v) continue;
    if (b) uncertain = true;
    if (isTotal && COUNT_UNITS.includes(unit)) { total = { v, unit }; continue; }
    if (!seen.has(unit)) seen.set(unit, v);
  }
  const counts = [...seen].filter(([u]) => COUNT_UNITS.includes(u));
  let count = counts.reduce((p, [, v]) => p * v, 1);
  let unit = counts.length ? counts[0][0] : '件';
  if (total) { count = total.v; unit = total.unit; }
  const sheetEntry = [...seen].find(([u]) => SHEET_UNITS.includes(u));
  const sheets = sheetEntry ? sheetEntry[1] : null;
  const volEntry = [...seen].find(([u]) => u in VOL);
  const wgtEntry = [...seen].find(([u]) => u in WGT);
  // 只有「抽/張」沒有包數時（例如「100抽」），視為 1 包
  return {
    count, unit,
    sheetsEach: sheets,
    totalSheets: sheets ? sheets * count : null,
    totalMl: volEntry ? volEntry[1] * VOL[volEntry[0]] * count : null,
    totalG: wgtEntry ? wgtEntry[1] * WGT[wgtEntry[0]] * count : null,
    uncertain,
    label: [counts.length || total ? `${count}${unit}` : '', sheets ? `每包${sheets}抽` : '',
      volEntry ? `${volEntry[1]}${volEntry[0]}` : '', wgtEntry ? `${wgtEntry[1]}${wgtEntry[0]}` : ''].filter(Boolean).join('・') || '1件',
  };
}

// 蝦皮規格名稱 → 拿來算數量的文字。規格名常只寫「30包」「2瓶」，每包幾抽、每瓶幾 ml 要從商品名補
// 規格名看不出數量時回傳 null（改用商品名）
export function variantQtyText(variant, baseName) {
  const q = parseQty(variant);
  if (q.uncertain || q.label === '1件') return null;
  if (!q.sheetsEach && !q.totalMl && !q.totalG) {
    const base = parseQty(baseName);
    if (base.sheetsEach) return `${base.sheetsEach}抽 ${variant}`;
    const m = toHalf(String(baseName || '')).match(/(\d+(?:\.\d+)?)\s*(ml|毫升|公升|kg|公斤|g|公克|克)(?![a-z])/i);
    if (m) return `${m[1]}${m[2]} ${variant}`;
  }
  return variant;
}

// 關鍵字是否都出現在標題（不分大小寫、全半形）
// 品牌中英文對照：關鍵字打其中一個，標題寫另一個也算符合（全部小寫；只放確定是同一個品牌的）
const BRAND_ALIASES = [
  ['舒潔', 'kleenex'], ['美若康', 'miacare'], ['博士倫', 'bausch'], ['愛爾康', 'alcon'], ['海昌', 'hydron'],
  ['嬌生', 'johnson'], ['好奇', 'huggies'], ['幫寶適', 'pampers'], ['滿意寶寶', 'mamypoko'], ['妙而舒', 'merries'],
  ['舒適', 'schick'], ['吉列', 'gillette'], ['高露潔', 'colgate'], ['黑人', 'darlie'], ['舒酸定', 'sensodyne'],
  ['歐樂b', 'oral-b', 'oral b'], ['飛利浦', 'philips'], ['潘婷', 'pantene'], ['多芬', 'dove'], ['妮維雅', 'nivea'],
  ['舒特膚', 'cetaphil'], ['理膚寶水', 'la roche'], ['貝膚黛瑪', 'bioderma'], ['雀巢', 'nestle', 'nestlé'],
  ['桂格', 'quaker'], ['三得利', 'suntory'], ['星巴克', 'starbucks'], ['戴森', 'dyson'], ['國際牌', 'panasonic'],
  ['日立', 'hitachi'], ['象印', 'zojirushi'], ['虎牌', 'tiger'], ['樂扣樂扣', 'lock&lock', 'locknlock'],
];
const aliasesOf = t => BRAND_ALIASES.find(g => g.includes(t)) || [t];
// 標題缺了哪些關鍵字（空陣列＝都有）
// 很長的中文詞（5 字以上，例如「隱形眼鏡保養液」）賣家常只寫後半段（「保養液」），所以標題有最後 3 個字也算符合
export function missingWords(name, kw) {
  const n = toHalf(name).toLowerCase();
  return toHalf(kw).toLowerCase().split(/\s+/).filter(Boolean).filter(t => !(
    aliasesOf(t).some(a => n.includes(a)) || (/^[一-鿿]{5,}$/.test(t) && n.includes(t.slice(-3)))));
}
export function matchesAll(name, kw) { return !missingWords(name, kw).length; }
export function containsAny(name, words) {
  const n = toHalf(name).toLowerCase();
  return toHalf(words || '').toLowerCase().split(/[\s,，]+/).filter(Boolean).some(t => n.includes(t));
}
