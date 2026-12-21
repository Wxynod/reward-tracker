// Reward Tracker — 商户品牌 logo（Brandfetch Logo API）。
// 自动匹配的顺序：
//   ⓪ 你在交易详情里手动指定的（merchant.js 的选择面板，按银行原始描述记住，同一家店以后都用它）
//   ① 下面的连锁品牌对照表
//   ② Plaid 识别出的交易对手（可信度「高 / 非常高」）的网站
//   ③ Plaid 返回的商户网站（只来自低可信度交易对手的不算）
//   ④ Plaid 按商户 ID 给的 logo
//   ⑤ logo 库：银行描述和已经配过 logo 的描述足够相似（logolib.js，阈值由回测定）
//   ⑥ Brandfetch 按名称搜索：名称完全一致的品牌只有一个时才采用。同名的有好几个（Hana 有 5 个）就当没找到，
//      免得把青衣城的餐厅 Hana 认成同名的加密项目 hana.network。
// 都没有就显示彩色类别图标。

(function () {
  const CLIENT_ID = window.RT_CONFIG?.brandfetchClientId || "";

  // 连锁品牌 → 官网域名。按商户名 / 交易描述匹配，随时可以往里加
  const BRANDS = [
    // 咖啡 / 餐饮 / 外卖
    [/starbucks/i, "starbucks.com"], [/blue bottle/i, "bluebottlecoffee.com"], [/dunkin/i, "dunkindonuts.com"],
    [/peet'?s/i, "peets.com"], [/% ?arabica/i, "arabica.coffee"], [/pacific coffee/i, "pacificcoffee.com"],
    [/mcdonald/i, "mcdonalds.com"], [/chipotle/i, "chipotle.com"], [/sweetgreen/i, "sweetgreen.com"],
    [/shake shack/i, "shakeshack.com"], [/in-n-out/i, "in-n-out.com"], [/chick-fil-a/i, "chick-fil-a.com"],
    [/burger king/i, "bk.com"], [/subway/i, "subway.com"], [/taco bell/i, "tacobell.com"], [/kfc/i, "kfc.com"],
    [/domino'?s/i, "dominos.com"], [/pizza hut/i, "pizzahut.com"], [/panera/i, "panerabread.com"],
    [/uber\s*eats/i, "ubereats.com"], [/doordash/i, "doordash.com"], [/grubhub/i, "grubhub.com"],
    [/foodpanda/i, "foodpanda.com"], [/keeta/i, "keeta.com"], [/deliveroo/i, "deliveroo.com"],
    // 出行
    [/\buber\b/i, "uber.com"], [/\blyft\b/i, "lyft.com"], [/\bmta\b|omny/i, "mta.info"], [/\bmtr\b/i, "mtr.com.hk"],
    [/octopus/i, "octopus.com.hk"], [/airbnb/i, "airbnb.com"], [/booking\.com/i, "booking.com"],
    [/expedia/i, "expedia.com"], [/marriott/i, "marriott.com"], [/hilton/i, "hilton.com"], [/hyatt/i, "hyatt.com"],
    [/\bihg\b|intercontinental|holiday inn/i, "ihg.com"], [/delta air/i, "delta.com"], [/united air/i, "united.com"],
    [/american air/i, "aa.com"], [/southwest/i, "southwest.com"], [/jetblue/i, "jetblue.com"],
    [/cathay/i, "cathaypacific.com"], [/hertz/i, "hertz.com"], [/enterprise rent/i, "enterprise.com"],
    [/shell\b/i, "shell.com"], [/exxon|\bmobil\b/i, "exxon.com"], [/chevron/i, "chevron.com"],
    [/chargepoint/i, "chargepoint.com"], [/tesla/i, "tesla.com"],
    // 购物 / 超市
    [/amazon|amzn/i, "amazon.com"], [/apple\.com|apple store|\bapple\b/i, "apple.com"], [/target/i, "target.com"],
    [/walmart/i, "walmart.com"], [/costco/i, "costco.com"], [/whole ?foods/i, "wholefoodsmarket.com"],
    [/trader joe/i, "traderjoes.com"], [/safeway/i, "safeway.com"], [/kroger/i, "kroger.com"],
    [/\bcvs\b/i, "cvs.com"], [/walgreens/i, "walgreens.com"], [/best ?buy/i, "bestbuy.com"],
    [/home ?depot/i, "homedepot.com"], [/lowe'?s/i, "lowes.com"], [/ikea/i, "ikea.com"],
    [/nike/i, "nike.com"], [/uniqlo/i, "uniqlo.com"], [/\bzara\b/i, "zara.com"], [/sephora/i, "sephora.com"],
    [/petco/i, "petco.com"], [/chewy/i, "chewy.com"], [/wellcome/i, "wellcome.com.hk"],
    [/lululemon/i, "lululemon.com"], [/\bcoach\b/i, "coach.com"], [/farfetch/i, "farfetch.com"], [/moncler/i, "moncler.com"],
    [/pinduoduo/i, "pinduoduo.com"], [/taobao/i, "taobao.com"], [/disneyland/i, "hongkongdisneyland.com"], [/marks ?& ?spencer/i, "marksandspencer.com"],
    [/don don donki/i, "dondondonki.com"], [/mannings/i, "mannings.com.hk"], [/sa sa cosmetic/i, "sasa.com"], [/city ?super/i, "citysuper.com.hk"],
    [/kee wah/i, "keewah.com"], [/on sportswear/i, "on.com"], [/yohji yamamoto/i, "yohjiyamamoto.co.jp"], [/best mart/i, "bestmart360.com"],
    [/big bus/i, "bigbustours.com"], [/\btfl\b/i, "tfl.gov.uk"], [/heytea/i, "heytea.com"], [/coca-co/i, "coca-cola.com"], [/suica/i, "jreast.co.jp"],
    [/park ?n ?shop/i, "parknshop.com"], [/hktv ?mall/i, "hktvmall.com"], [/7-?eleven/i, "7-eleven.com"],
    // 订阅 / 通讯 / 软件
    [/netflix/i, "netflix.com"], [/spotify/i, "spotify.com"], [/hulu/i, "hulu.com"], [/disney\s*\+|disney plus/i, "disneyplus.com"],
    [/youtube/i, "youtube.com"], [/\bhbo\b|max\.com/i, "max.com"], [/verizon/i, "verizon.com"], [/at&t|\batt\b/i, "att.com"],
    [/t-mobile/i, "t-mobile.com"], [/xfinity|comcast/i, "xfinity.com"], [/google/i, "google.com"],
    [/microsoft|xbox/i, "microsoft.com"], [/adobe/i, "adobe.com"], [/openai|chatgpt/i, "openai.com"],
    [/anthropic|claude\.ai/i, "anthropic.com"], [/equinox/i, "equinox.com"],
  ];

  const domainOf = (url) => {
    try { return new URL(/^https?:/.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, ""); }
    catch { return null; }
  };
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

  // 按名称搜索的结果只在本次打开页面期间保存（Brandfetch 要求不要长期缓存搜索结果）
  const searched = new Map(); // name → domain | null
  const results = new Map();  // name → 原始搜索结果（选择面板里列候选用）
  const queue = [];
  let busy = false, onFound = null;

  const HIGH = new Set(["VERY_HIGH", "HIGH"]);
  const merchantCps = (t) => (t.detail?.counterparties || []).filter((c) => c && c.type !== "financial_institution" && c.type !== "payment_app" && c.type !== "payment_terminal");

  // ---------------------------------------------------------------- 手动指定（按银行原始描述记住）
  // 记录格式：{ d: "domain" } 用这个网站的 logo / { img: "data:…" } 上传的图片 / { none: 1 } 不显示 logo
  // 额外带 name（品牌名，显示用）和 at（时间）。云端在 rewards.merchants，本机 localStorage 再存一份：
  // Worker 还没更新、不认识 merchants 时，本机这份照样能用。
  const LS = "rt_merchants";
  let local = {};
  try { local = JSON.parse(localStorage.getItem(LS) || "{}") || {}; } catch { local = {}; }
  // 「HANA 90600 HONGKONG HKG」→「hanahongkonghkg」：去掉门店号等数字，同一家店 pending / 入账、换个日期都对得上
  function keyOf(t) {
    const raw = t.detail?.original_description || t.name || t.merchant || "";
    const k = String(raw).toLowerCase().replace(/[0-9]+/g, "").replace(/[^a-z\u3400-\u9fff]/g, "");
    return k || norm(t.merchant);
  }
  function getOverride(t) {
    const k = keyOf(t);
    if (!k) return null;
    const cloud = (typeof state !== "undefined" ? state : null)?.rewards?.merchants;   // app.js 的全局 state
    if (cloud && Object.prototype.hasOwnProperty.call(cloud, k)) return cloud[k];
    return local[k] || null;
  }
  // 用户自己选过的全部记录（云端优先，本机补上云端还没有的）
  function saved() {
    const cloud = (typeof state !== "undefined" ? state : null)?.rewards?.merchants || {};
    return { ...local, ...cloud };
  }
  // 存回云端前：新版 Worker 读出来的图片带 ref（图片在云端分片里），只传 ref 不再整张图传回去
  function pack(rewards) {
    const m = rewards?.merchants;
    if (!m || !Object.values(m).some((v) => v?.ref && v.img)) return rewards;
    const out = {};
    for (const [k, v] of Object.entries(m)) {
      if (v?.ref && v.img) { const { img, ...rest } = v; out[k] = rest; } else out[k] = v;
    }
    return { ...rewards, merchants: out };
  }
  let localVer = 0;   // 本机记录每改一次加 1（logo 库据此知道要重算）
  function setLocal(k, v) {
    localVer++;
    if (v) local[k] = v; else delete local[k];
    try { localStorage.setItem(LS, JSON.stringify(local)); } catch { /* 存满了也不影响云端 */ }
  }

  // ---------------------------------------------------------------- 自动匹配
  // 返回 { domain?, img?, src, conf?, name? }：src = table / plaid / plaid-site / plaid-logo / name / none
  // lib = false：不查 logo 库（logo 库建库时自己调用，避免绕回来）
  function autoMatch(t, { queueSearch = true, lib = true } = {}) {
    const text = `${t.merchant || ""} ${t.name || ""}`;
    for (const [re, d] of BRANDS) if (re.test(text)) return { domain: d, src: "table" };
    const cps = merchantCps(t);
    const sure = cps.find((c) => c.website && HIGH.has(c.confidence_level));
    if (sure) return { domain: domainOf(sure.website), src: "plaid", conf: sure.confidence_level, name: sure.name };
    if (t.website) {
      const dom = domainOf(t.website);
      // 网站只来自一个低可信度的交易对手：不自动用，放进候选里让你自己选
      const onlyWeak = cps.some((c) => c.website && domainOf(c.website) === dom && !HIGH.has(c.confidence_level) && c.confidence_level !== "MEDIUM");
      if (dom && !onlyWeak) return { domain: dom, src: "plaid-site" };
    }
    const sureLogo = cps.find((c) => c.logo_url && HIGH.has(c.confidence_level));
    if (sureLogo) return { img: sureLogo.logo_url, src: "plaid-logo", conf: sureLogo.confidence_level, name: sureLogo.name };
    if (t.logo) return { img: t.logo, src: "plaid-logo" };
    // ⑤ logo 库：和已经配过 logo 的银行描述足够相似（logolib.js，阈值由回测定）
    const sim = lib ? window.RT_LOGOLIB?.match(t) : null;
    if (sim) return { ...(sim.domain ? { domain: sim.domain } : { img: sim.img }), src: "similar", score: sim.score, from: sim.from, name: sim.name, nm: sim.nm };
    const key = norm(t.merchant);
    if (key && searched.has(key)) return searched.get(key) ? { domain: searched.get(key), src: "name" } : { src: "none" };
    if (queueSearch && key && CLIENT_ID && !queue.includes(t.merchant)) queue.push(t.merchant);
    return { src: "none" };
  }

  // 现在用的是哪个：手动指定优先，其次自动匹配
  function current(t) {
    const o = getOverride(t);
    if (o) {
      if (o.none) return { src: "manual-none", manual: true };
      if (o.img) return { img: o.img, src: "manual", manual: true, name: o.name };
      if (o.d) return { domain: o.d, src: "manual", manual: true, name: o.name };
    }
    return autoMatch(t);
  }

  // 图片地址（按顺序试，前一个加载失败就换下一个）
  function srcsOf(m, t) {
    if (!m || m.src === "manual-none" || m.src === "none") return m?.src === "none" && t?.logo ? [t.logo] : [];
    const list = [];
    if (m.img) list.push(m.img);
    if (m.domain) {
      list.push(logoUrl(m.domain));
      if (m.manual) list.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(m.domain)}&sz=128`);
    }
    if (!m.manual && t?.logo && !list.includes(t.logo)) list.push(t.logo);
    return list.filter(Boolean);
  }

  // 依次搜索没有域名的商户（只有一个品牌名称完全一致时才采用）
  async function search(name) {
    const key = norm(name) || String(name).trim().toLowerCase();
    if (results.has(key)) return results.get(key);
    const r = await fetch(`https://api.brandfetch.io/v2/search/${encodeURIComponent(name)}?c=${encodeURIComponent(CLIENT_ID)}`);
    if (r.status === 429) { const e = new Error("rate"); e.rate = true; throw e; }
    const list = r.ok ? await r.json() : [];
    const clean = Array.isArray(list) ? list.filter((b) => b && b.domain).map((b) => ({ name: String(b.name || b.domain), domain: String(b.domain).toLowerCase(), verified: !!b.verified, quality: +b.qualityScore || 0 })) : [];
    results.set(key, clean);
    return clean;
  }
  async function drain() {
    if (busy || !queue.length) return;
    busy = true;
    let found = false;
    while (queue.length) {
      const name = queue.shift();
      const key = norm(name);
      if (searched.has(key)) continue;
      try {
        searched.set(key, pickByName(await search(name), key));
        if (searched.get(key)) found = true;
      } catch (e) {
        if (e.rate) { queue.unshift(name); break; }
        searched.set(key, null);
      }
      await new Promise((res) => setTimeout(res, 400));
    }
    busy = false;
    if (found && onFound) onFound();
  }

  // 搜索结果里名称完全一致、域名不同的品牌只有一个时才采用，否则不知道是哪一家，宁可不显示
  function pickByName(list, key) {
    if (!Array.isArray(list)) return null;
    const domains = new Set(list.filter((b) => b && b.domain && norm(b.name) === key).map((b) => String(b.domain).toLowerCase()));
    return domains.size === 1 ? [...domains][0] : null;
  }

  function logoUrl(domain, size = 96) {
    if (!domain || !CLIENT_ID) return null;
    return `https://cdn.brandfetch.io/domain/${encodeURIComponent(domain)}/w/${size}/h/${size}/fallback/404/type/icon?c=${encodeURIComponent(CLIENT_ID)}`;
  }

  window.RT_BRANDS = {
    enabled: !!CLIENT_ID,
    // 列表 / 详情用：按顺序试的图片地址
    srcs: (t) => srcsOf(current(t), t),
    url: (t) => srcsOf(current(t), t)[0] || null,
    domainUrl: (domain, size = 128) => logoUrl(domain, size),
    searchPending: (cb) => { onFound = cb; drain(); },
    // 选择面板（merchant.js）用
    current, autoMatch, keyOf, localVer: () => localVer, getOverride, setLocal, saved, pack, search, domainOf, merchantCps, norm,
    candidateSrcs: (m) => srcsOf({ ...m, manual: true }),
    _pickByName: (list, name) => pickByName(list, norm(name)),   // 测试用
  };
})();
