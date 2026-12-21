// Reward Tracker — 商户 logo 库：每张 logo 用过的全部银行描述，以及按描述相似度给新交易自动配 logo。
//
// 库里的每一条是一张 logo，分成三类：
//   brandfetch  按网站域名从 Brandfetch 取的 logo（你在选择面板选的网站，或品牌对照表 / Plaid 高可信度网站自动配上的）
//   upload      你自己上传或粘贴的图片
//   plaid       Plaid 直接给的 logo 图片地址（少数）
// 每条记下用过它的全部银行描述（按 brands.js 的 keyOf：去掉门店号等数字后的描述），以及这些描述对应的商户名。
//
// 这个库不单独存：它由已经存在云端的手动选择记录（rewards.merchants / Worker 的 merchants 索引）和交易本身算出来，
// 每次数据变了重新算。这样不多占 Cloudflare 免费版每天 1,000 次的 KV 写入，也不会出现两份数据对不上。
//
// 自动匹配：一笔交易用别的办法都没配上 logo 时，拿它的银行描述和库里所有描述比相似度（IDF 加权的词重合度），
// 最高的那张 logo 分数达到 THRESHOLD 就用它。阈值是用已有数据回测（每次拿掉一种描述，看能不能从其余描述里配回正确的 logo）
// 按混淆矩阵定的，设置里「商户 logo 库」可以随时重新回测。
(function () {
  const B = window.RT_BRANDS;
  const { L } = RT_UTIL;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // 回测选出来的参数（见设置 → 商户 logo 库 → 回测）
  const METRIC = "jaccard";
  // 2026-12-21 用 Tom 的 583 种已配 logo 描述回测（去掉地址和地名后）：35% 时 330 对 / 29 错 / 100 漏，精确率 92%，召回率 77%，F0.5 0.884（最高）；40% 是 314 / 26 / 117，F0.5 0.877
  // 2026-12-21 Tom 的想法：给每张 logo 总结出商户名，新交易的描述以这个名字开头（或者大部分字母一样）就直接配上；
  // 相似度 90% 以上的直接用；两样都没有，再用相似度兜底，兜底阈值也是回测选的（见下面 backtest 的「商户名」那张表）
  const NAMES = window.RT_LLIB_NAMES ?? true;
  const SURE = 0.9;
  const THRESHOLD = window.RT_LLIB_T ?? (NAMES ? 0.5 : 0.35);

  // ---------------------------------------------------------------- 分词
  // 「SQ *HANA CAFE 90600 HONGKONG HKG」→ [hana, cafe]：去掉数字、单个字母、付款渠道前缀和地名这类到处都有的词；
  // 中文按两个字一组切（「青衣城」→ 青衣、衣城）。剩下的常见词由 IDF 自动降低权重。
  const STOP = new Set([
    "sq", "tst", "sp", "pp", "py", "pos", "www", "com", "net", "org", "http", "https",
    "hk", "hkg", "hong", "kong", "hongkong", "kowloon", "kln", "sar", "china", "cn", "chn",
    "us", "usa", "ny", "nyc", "ca", "uk", "gb", "gbr", "jp", "jpn", "sg", "sgp", "tw", "mo", "mac",
    "tsing", "yi", "tsuen", "kwai", "shatin", "tsim", "tsui", "mongkok", "mong", "kok", "causeway", "wanchai", "chai", "tuen", "mun",
    "yuen", "tseung", "kwan", "sheung", "shui", "aberdeen", "lantau", "tko", "admiralty", "nt", "hksar",
    "ltd", "limited", "co", "inc", "llc", "corp", "company", "the", "and", "of",
    // 付款渠道、币种、内地城市、银行填的占位词（回测里这些词让不相干的商户互相配上）
    "wan", "road", "rd", "street", "alipayhk", "alipay", "wechat", "wechatpay", "weixin", "payme", "sales", "unknown", "na", "nil",
    "cny", "rmb", "hkd", "usd", "mop", "twd", "beijing", "shanghai", "shenzhen", "shenzhenshi", "guangzhou", "guangzhoushi",
    "beijingshi", "shanghaishi", "hangzhou", "hangzhoushi", "city", "taipei", "taoyuan", "taichung", "kaohsiung", "macau", "macao", "singapore", "tokyo", "osaka", "london",
  ]);
  // 描述里的地址从这里开始（「…27/F, TOWER ONE, TIMES SQUARE…」「SHOP 209 LEVEL 2…」），后面的不算商户名。
  // AlipayHK 的交易都带着支付宝香港自己的办公地址，不去掉的话所有 AlipayHK 商户都长得很像。
  const ADDR = /\d+\s*\/\s*F\b|\bG\s*\/\s*F\b|\bSHOPS?\s+(?:UNITS?\s+)?[A-Z]?\d|\bLEVEL\s+\d|\bUNITS?\s+[A-Z]?\d|\bTOWER\s+(?:ONE|TWO|THREE|\d)|\bFLOOR\b/i;
  function stripAddr(s) {
    const m = ADDR.exec(s);
    return m && m.index >= 3 ? s.slice(0, m.index) : s;
  }
  const descOf = (t) => String(t.detail?.original_description || t.name || t.merchant || "");
  function tokens(s) {
    const out = new Set();
    for (const w of stripAddr(String(s)).toLowerCase().replace(/[0-9]+/g, " ").match(/[a-z]+|[\u3400-\u9fff]+/g) || []) {
      if (/^[a-z]/.test(w)) { if (w.length >= 2 && !STOP.has(w)) out.add(w); }
      else if (w.length === 1) out.add(w);
      else for (let i = 0; i < w.length - 1; i++) out.add(w.slice(i, i + 2));
    }
    return [...out];
  }

  // ---------------------------------------------------------------- 相似度
  // 两个词算一样：完全相同，或者一个是另一个的开头且至少 4 个字母（银行描述常被截断：STARBUCKS COFF）
  const same = (a, b) => a === b || (/^[a-z]/.test(a) && Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
  // 返回 0–1。jaccard：重合部分 ÷ 两边合起来；overlap：重合部分 ÷ 较短的一边
  function similarity(A, Bt, w, metric = METRIC) {
    if (!A.length || !Bt.length) return 0;
    let wa = 0, wb = 0, inter = 0;
    for (const a of A) wa += w(a);
    for (const b of Bt) wb += w(b);
    if (!wa || !wb) return 0;
    const used = new Set();
    for (const a of A) {
      let hit = null;
      for (const b of Bt) { if (used.has(b) || !same(a, b)) continue; hit = b; if (a === b) break; }
      if (hit) { used.add(hit); inter += Math.min(w(a), w(hit)); }
    }
    return metric === "overlap" ? inter / Math.min(wa, wb) : inter / (wa + wb - inter);
  }

  // ---------------------------------------------------------------- 建库
  // 图片按内容算一个短哈希做 id，同一张图（不管存了几份）只算一条
  function hashStr(s) {
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 + c, 2246822519); }
    return (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16);
  }
  // 一笔交易「直接」配上的 logo（不算相似度匹配本身，也不算只在本次打开页面期间缓存的 Brandfetch 名称搜索）
  function direct(t) {
    const o = B.getOverride(t);
    if (o) {
      if (o.none) return null;
      if (o.d) return { id: `d:${o.d}`, src: "brandfetch", domain: o.d, name: o.name, manual: true };
      if (o.img) return /^data:/.test(o.img)
        ? { id: `i:${hashStr(o.img)}`, src: "upload", img: o.img, name: o.name, manual: true }
        : { id: `u:${o.img}`, src: "plaid", img: o.img, name: o.name, manual: true };
      return null;
    }
    const m = B.autoMatch(t, { queueSearch: false, lib: false });
    if (m.domain && (m.src === "table" || m.src === "plaid" || m.src === "plaid-site")) return { id: `d:${m.domain}`, src: "brandfetch", domain: m.domain, name: m.name };
    if (m.img && m.src === "plaid-logo") return { id: `u:${m.img}`, src: "plaid", img: m.img, name: m.name };
    return null;
  }

  // ---------------------------------------------------------------- 商户名
  // 描述开头的付款渠道（「ALP*」「WEIXIN*」「SAMS_PAY」「AplPay KPAY*」…）不算商户名，跳过
  const PREFIX = new Set(["applepay", "aplpay", "gglpay", "sampay", "alipay", "alipayhk", "alp", "weixin", "wechat", "wechatpay", "bea", "bancilchn", "kpay", "kpayhkg",
    "qfpay", "sq", "tst", "ums", "ocl", "cko", "bbmsl", "cpayment", "paypal", "sales", "offer", "fh", "bt", "cl", "ctlp", "fp", "hsbcpclo", "metapay", "qr", "sp", "ubr",
    "zettle", "py", "pp", "google", "boc", "gcag"]);
  // 单独做商户名太泛的词（地名、公司后缀）
  const NGEN = new Set(["hk", "hkg", "hong", "kong", "hongkong", "kowloon", "kln", "china", "cn", "chn", "us", "usa", "the", "and", "of", "ltd", "limited", "co", "inc",
    "llc", "corp", "company", "shanghai", "beijing", "shenzhen", "shenzhenshi", "shanghaishi", "beijingshi", "city", "taipei", "tokyo", "london", "macau", "singapore",
    "new", "san", "los", "las", "north", "south", "west", "east", "central"]);
  const CJK = /[\u3400-\u9fff]/;
  // 「AplPay KPAY*SILK TEA HONG KONG HK」→ [silk, tea, hong, kong, hk]：去掉地址、数字和开头的付款渠道
  function nameToks(s) {
    s = String(s);
    const m = ADDR.exec(s);
    if (m && m.index >= 3) s = s.slice(0, m.index);
    const toks = s.toLowerCase().replace(/['’]/g, "").replace(/[0-9]+/g, " ").match(/[a-z]+|[\u3400-\u9fff]+/g) || [];
    let i = 0;
    while (i < toks.length - 1 && (PREFIX.has(toks[i]) || (toks[i] === "sams" && toks[i + 1] === "pay") || (toks[i] === "pay" && i > 0))) i++;
    const out = toks.slice(i);
    if (out[0]) for (const p of ["alipayhk", "alipay", "weixin", "applepay"]) if (out[0].startsWith(p) && out[0].length >= p.length + 3) { out[0] = out[0].slice(p.length); break; }
    return out;
  }
  const ngen = (t) => (CJK.test(t) ? t.length < 2 : t.length <= 2 || NGEN.has(t));
  const nameOk = (c) => (CJK.test(c) ? c.length >= 2 : c.length >= 4);
  const sameTok = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));
  const lcp = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
  // 一张 logo 的商户名：把它的描述按开头分组，每组取共同的开头几个词；只有一条描述的组取第一个词（太短再带上第二个）。
  // Brandfetch 的品牌名如果正好是描述的开头，也算一个名字。skip：回测时拿掉的那个描述 key
  function namesOf(L0, id, skip = null) {
    if (!skip && L0.names.has(id)) return L0.names.get(id);
    const g0 = L0.logos.get(id);
    const list = [...g0.keys].filter((k) => k !== skip).map((k) => ({ k, t: L0.keys.get(k).nt.slice(0, 4) })).filter((x) => x.t.length);
    const groups = [];
    for (const { k, t } of list) {
      const g = groups.find((g) => sameTok(g.toks[0], t[0]) || lcp(g.c, t.join("")) >= 5);
      if (!g) { groups.push({ toks: t.slice(0, 3), c: t.slice(0, 3).join(""), n: 1, key: k }); continue; }
      g.n++;
      let j = 0;
      while (j < g.toks.length && j < t.length && sameTok(g.toks[j], t[j])) j++;
      g.toks = g.toks.slice(0, Math.max(1, j)).map((x, i) => (t[i] && t[i].length < x.length ? t[i] : x));
      g.c = g.toks.join("");
    }
    const out = [];
    for (const g of groups) {
      let h = g.toks;
      if (g.n === 1) { h = [h[0]]; if (h[0].length < 6 && g.toks[1] && !ngen(g.toks[1])) h.push(g.toks[1]); }
      while (h.length > 1 && ngen(h[h.length - 1])) h = h.slice(0, -1);
      const c = h.join("");
      if (!nameOk(c) || h.every(ngen) || out.some((o) => o.c === c)) continue;
      out.push({ h, c, n: g.n, key: g.key });
    }
    const bn = String(g0.name || "").toLowerCase().replace(/[^a-z]/g, "");
    const hit = bn.length >= 4 && !/^(pasted|uploaded)image/.test(bn) && list.find((x) => x.t.join("").startsWith(bn));
    if (hit && !out.some((o) => o.c === bn)) out.push({ h: [bn], c: bn, n: list.length, key: hit.k });
    out.sort((a, b) => b.n - a.n);
    if (!skip) L0.names.set(id, out);
    return out;
  }
  // 描述 dt（已分好词）里有没有这个名字：要从描述开头算起（名字 10 个字母以上的，出现在中间也算）；
  // 完全一样要在词的边界结束（短名字「best」不会配上「BESTWAY」），或者开头 85% 以上的字母一样
  function nameHit(dt, g) {
    const whole = dt.join("");
    if (whole.length >= 4 && dt.length <= 2 && !dt.every(ngen) && g.c.startsWith(whole)) return { len: whole.length, i: 0 };
    for (let i = 0; i < dt.length; i++) {
      if (i > 0 && g.c.length < 10) break;
      const c = dt.slice(i).join(""), l = lcp(c, g.c);
      if (l === g.c.length) {
        let acc = 0, edge = false;
        for (const t of dt.slice(i)) { acc += t.length; if (acc === l) { edge = true; break; } if (acc > l) break; }
        if (edge || l >= 6) return { len: l, i };
      } else if (l >= 5 && l >= 0.85 * g.c.length) return { len: l, i };
    }
    return null;
  }
  // 名字配得最长的那张 logo
  function nameMatch(L0, dt, skip = null, own = null) {
    if (!dt.length) return null;
    let best = null;
    for (const id of L0.logos.keys()) {
      for (const g of namesOf(L0, id, id === own ? skip : null)) {
        const h = nameHit(dt, g);
        if (!h) continue;
        const s = h.len - h.i * 0.5;
        if (!best || s > best.s) best = { id, s, name: g.h.join(" "), key: g.key };
      }
    }
    return best;
  }
  // 最后的决定：相似度 ≥ 90% → 名字 → 相似度 ≥ 阈值
  function decide(L0, toks, dt, { skip = null, own = null, T = THRESHOLD, top } = {}) {
    if (top === undefined) top = rankFor(toks, L0, { skip })[0] || null;
    if (NAMES && top && top.score >= SURE) return { ...top, how: "sure" };
    const nm = NAMES ? nameMatch(L0, dt, skip, own) : null;
    if (nm) return { id: nm.id, key: nm.key, desc: L0.keys.get(nm.key)?.desc || "", score: top?.id === nm.id ? top.score : null, how: "name", nm: nm.name };
    if (top && T != null && top.score >= T) return { ...top, how: "sim" };
    return null;
  }

  let lib = null, libSig = null, matchCache = new Map();
  function signature() {
    const s = typeof state !== "undefined" ? state : null;
    return [s?.txns, s?.txns?.length, s?.rewards?.merchants, B.localVer?.()];
  }
  function sigEq(a, b) { return a && b && a.length === b.length && a.every((x, i) => x === b[i]); }

  // keys：描述 key → { key, desc, toks, logo }；logos：logo id → { id, src, domain?, img?, name, keys:Set, descs:Set, merchants:Set, manual }
  function build() {
    const sig = signature();
    if (lib && sigEq(sig, libSig)) return lib;
    const keys = new Map(), logos = new Map(), all = new Map(), nts = new Map();   // all：全部描述 key（算 IDF 用）；nts：商户名用的分词
    const txns = (typeof state !== "undefined" ? state.txns : null) || [];
    for (const t of txns) {
      const k = B.keyOf(t);
      if (!k) continue;
      if (!all.has(k)) { all.set(k, tokens(descOf(t))); nts.set(k, nameToks(descOf(t))); }
      if (keys.has(k)) { const e = keys.get(k); e.descs.add(descOf(t)); if (t.merchant) e.merchants.add(t.merchant); continue; }
      const d = direct(t);
      if (!d) continue;
      const e = { key: k, desc: descOf(t), toks: all.get(k), nt: nts.get(k), logo: d.id, descs: new Set([descOf(t)]), merchants: new Set(t.merchant ? [t.merchant] : []) };
      keys.set(k, e);
      let g = logos.get(d.id);
      if (!g) logos.set(d.id, g = { ...d, keys: new Set(), descs: new Set(), merchants: new Set(), manual: false, at: 0 });
      g.keys.add(k);
      if (d.manual) g.manual = true;
      if (!g.name && d.name) g.name = d.name;
    }
    // 手动记录里还没有交易对上的（交易已经过了 Plaid 保留期，或者只在别的设备上有）：也放进库，描述就是 key 本身
    for (const [k, o] of Object.entries(B.saved())) {
      if (!o || o.none || keys.has(k)) continue;
      const d = o.d ? { id: `d:${o.d}`, src: "brandfetch", domain: o.d } : o.img ? (/^data:/.test(o.img) ? { id: `i:${hashStr(o.img)}`, src: "upload", img: o.img } : { id: `u:${o.img}`, src: "plaid", img: o.img }) : null;
      if (!d) continue;
      const toks = tokens(k.replace(/[\u3400-\u9fff]+/g, (m) => ` ${m} `));
      keys.set(k, { key: k, desc: k, toks, nt: nameToks(k), logo: d.id, descs: new Set(), merchants: new Set(), orphan: true });
      if (!all.has(k)) { all.set(k, toks); nts.set(k, nameToks(k)); }
      let g = logos.get(d.id);
      if (!g) logos.set(d.id, g = { ...d, name: o.name, keys: new Set(), descs: new Set(), merchants: new Set(), manual: true, at: 0 });
      g.keys.add(k); g.manual = true;
    }
    const recs = B.saved();
    for (const e of keys.values()) {
      const g = logos.get(e.logo);
      for (const s of e.descs) g.descs.add(s);
      for (const m of e.merchants) g.merchants.add(m);
      const rec = recs[e.key];
      if (rec?.at > g.at) g.at = rec.at;
    }
    // IDF：在多少种描述里出现过。到处都有的词（城市名、CAFE 之类）权重低
    const df = new Map();
    for (const toks of all.values()) for (const x of toks) df.set(x, (df.get(x) || 0) + 1);
    const N = all.size || 1;
    const w = (x) => Math.log((N + 1) / ((df.get(x) || 0) + 0.5));
    lib = { keys, logos, all, nts, w, N, names: new Map() };
    libSig = sig; matchCache = new Map();
    return lib;
  }

  // 给一组词找最像的 logo。skip：回测时拿掉的那个描述 key
  function rankFor(toks, L0, { skip = null, metric = METRIC } = {}) {
    const best = new Map();   // logo id → { score, key }
    for (const e of L0.keys.values()) {
      if (e.key === skip) continue;
      const s = similarity(toks, e.toks, L0.w, metric);
      if (s <= 0) continue;
      const b = best.get(e.logo);
      if (!b || s > b.score) best.set(e.logo, { id: e.logo, score: s, key: e.key, desc: e.desc });
    }
    return [...best.values()].sort((a, b) => b.score - a.score);
  }

  // 配上的那条描述对应的商户名（同一张图可能用在几家店上，显示最像的那一家）
  function nameOf(L0, r) {
    const e = L0.keys.get(r.key), g = L0.logos.get(r.id);
    return [...(e?.merchants || [])][0] || B.saved()[r.key]?.name || g.name || [...g.merchants][0] || g.domain || "";
  }

  // 列表 / 详情用：没别的 logo 的交易，分数够就配上
  function match(t) {
    if (THRESHOLD == null) return null;
    const L0 = build();
    const k = B.keyOf(t);
    if (!k) return null;
    if (matchCache.has(k)) return matchCache.get(k);
    const r = decide(L0, L0.all.get(k) || tokens(descOf(t)), L0.nts.get(k) || nameToks(descOf(t)));
    let out = null;
    if (r) {
      const g = L0.logos.get(r.id);
      out = { ...(g.domain ? { domain: g.domain } : { img: g.img }), name: nameOf(L0, r), score: r.score, from: r.desc, lib: g.src, how: r.how, nm: r.nm };
    }
    matchCache.set(k, out);
    return out;
  }
  // 选择面板用：最像的几张（不管有没有达到阈值），带分数
  function suggest(t, n = 3) {
    const L0 = build();
    const k = B.keyOf(t);
    const toks = (k && L0.all.get(k)) || tokens(descOf(t));
    const ranked = rankFor(toks, L0, { skip: k });
    const pick = decide(L0, toks, (k && L0.nts.get(k)) || nameToks(descOf(t)), { skip: k, top: ranked[0] || null });
    let list = ranked.slice(0, n);
    if (pick?.how === "name") list = [{ ...pick, score: pick.score ?? ranked.find((r) => r.id === pick.id)?.score ?? 0 }, ...list.filter((r) => r.id !== pick.id)].slice(0, n);
    return list.map((r) => {
      const g = L0.logos.get(r.id);
      return { ...(g.domain ? { domain: g.domain } : { img: g.img }), name: nameOf(L0, r), score: r.score, from: r.desc, sure: pick?.id === r.id, nm: pick?.id === r.id ? pick.nm : undefined };
    });
  }

  const pct = (x) => `${Math.round(x * 100)}%`;
  // ---------------------------------------------------------------- 回测
  // 每种「已经配上 logo」的描述 key 轮流拿出来，只用其余描述去配，看配上的 logo 对不对。
  //   该配上：这张 logo 在库里还有别的描述（拿掉这条后仍然存在）；不该配上：这张 logo 只用在这一种描述上
  //   TP 配上了、而且是对的 logo；FP 配上了、但 logo 不对（其中又分「认错成别家」和「本不该配」）；
  //   FN 该配上却没配上；TN 不该配、也没配。
  const GRID = Array.from({ length: 15 }, (_, i) => +(0.25 + i * 0.05).toFixed(2));
  const score = (table, tol = 0.005) => {
    for (const x of table) {
      x.fp = x.wrong + x.spurious;
      x.precision = x.tp + x.fp ? x.tp / (x.tp + x.fp) : 1; x.recall = x.tp + x.fn ? x.tp / (x.tp + x.fn) : 0;
      x.f05 = x.precision + x.recall ? (1.25 * x.precision * x.recall) / (0.25 * x.precision + x.recall) : 0;
    }
    // 选 F0.5 最高的阈值（认错 logo 比漏配更糟，所以精确率的权重是召回率的 2 倍）；
    // F0.5 和最高值相差不到 0.005 的算打平，打平取较大的阈值（错配更少）。商户名那张表直接取最高分（「不兜底」和 50% 只差 0.001，但 50% 多配对 8 个）
    const top = Math.max(...table.map((r) => r.f05));
    return table.filter((r) => r.f05 >= top - tol).reduce((a, b) => ((b.T ?? 9) > (a.T ?? 9) ? b : a));
  };
  const tally = (T, rows, pick) => {
    const x = { T, tp: 0, wrong: 0, spurious: 0, fn: 0, tn: 0 };
    for (const r of rows) {
      const p = pick(r);
      if (p && p === r.truth) x.tp++;
      else if (p && r.peers) x.wrong++;
      else if (p) x.spurious++;
      else if (r.peers) x.fn++;
      else x.tn++;
    }
    return x;
  };
  // method：jaccard（算法 A，只看相似度）/ names（先看商户名：相似度 ≥ 90% 直接用 → 商户名 → 相似度兜底，阈值见 grid）
  function backtest({ metric = METRIC, method = metric, grid } = {}) {
    const L0 = build();
    const names = method === "names";
    const m = names ? "jaccard" : method;
    grid = grid || (names ? [null, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7] : GRID);
    const rows = [];
    for (const e of L0.keys.values()) {
      if (e.orphan) continue;
      const peers = L0.logos.get(e.logo).keys.size > 1;
      const top = rankFor(e.toks, L0, { skip: e.key, metric: m })[0] || null;
      const nm = names ? (top && top.score >= SURE ? null : nameMatch(L0, e.nt, e.key, e.logo)) : null;
      rows.push({ key: e.key, desc: e.desc, truth: e.logo, peers, pred: top?.id || null, score: top?.score || 0, via: top?.desc || "",
        nm: nm && { id: nm.id, name: nm.name, via: L0.keys.get(nm.key)?.desc || "" } });
    }
    // 还没有 logo 的描述：真实答案不知道，只能数一数在每个阈值下会被配上多少
    const open = [];
    for (const [k, toks] of L0.all) {
      if (L0.keys.has(k)) continue;
      const top = rankFor(toks, L0, { metric: m })[0];
      const s = top?.score || 0;
      open.push({ s, nm: names && s < SURE && !!nameMatch(L0, L0.nts.get(k) || []) });
    }
    const pickAt = (T) => (r) => {
      if (names && r.pred && r.score >= SURE) return r.pred;
      if (r.nm) return r.nm.id;
      return r.pred && T != null && r.score >= T ? r.pred : null;
    };
    const table = grid.map((T) => ({ ...tally(T, rows, pickAt(T)), newly: open.filter((o) => (names && o.s >= SURE) || o.nm || (T != null && o.s >= T)).length }));
    const best = score(table, names ? 0 : 0.005);
    const sel = pickAt(best.T);
    const misses = rows.filter((r) => { const p = sel(r); return p && p !== r.truth; })
      .map((r) => (names && r.nm && !(r.pred && r.score >= SURE) ? { desc: r.desc, via: r.nm.via, how: `「${r.nm.name}」` } : { desc: r.desc, via: r.via, how: pct(r.score) }));
    return { metric: m, method, rows, table, best, misses, labelled: rows.length, positives: rows.filter((r) => r.peers).length, open: open.length };
  }

  // ---------------------------------------------------------------- 设置里的「商户 logo 库」
  const SRC_TXT = { brandfetch: () => L("Brandfetch", "Brandfetch"), upload: () => L("你上传的", "Uploaded by you"), plaid: () => L("Plaid 图片", "Plaid image") };
  function counts() {
    const L0 = build();
    const c = { brandfetch: 0, upload: 0, plaid: 0 };
    for (const g of L0.logos.values()) c[g.src]++;
    return { ...c, logos: L0.logos.size, keys: L0.keys.size };
  }
  function settingsHTML() {
    const c = counts();
    const th = THRESHOLD == null ? L("还没开启", "off") : `${Math.round(THRESHOLD * 100)}%`;
    return `<p class="hint">${L(`${c.logos} 张 logo，用在 ${c.keys} 种银行描述上：Brandfetch ${c.brandfetch} 张，你上传的 ${c.upload} 张${c.plaid ? `，Plaid 图片 ${c.plaid} 张` : ""}。${NAMES ? `每张 logo 都从它的描述里总结出商户名。没有 logo 的新交易：和某条描述相似度 ${Math.round(SURE * 100)}% 以上直接配上；否则描述以某个商户名开头就配上；再不行，相似度达到 ${th} 也配上。` : `没有 logo 的新交易会和这些描述比相似度，达到 ${th} 自动配上。`}`,
      `${c.logos} logos used across ${c.keys} bank descriptions: ${c.brandfetch} from Brandfetch, ${c.upload} uploaded by you${c.plaid ? `, ${c.plaid} Plaid images` : ""}. ${NAMES ? `Each logo gets merchant names summarised from its descriptions. A new transaction without a logo takes a logo at ${Math.round(SURE * 100)}%+ similarity, else when its description starts with a merchant name, else at ${th} similarity.` : `New transactions without a logo are compared with these descriptions and matched at ${th} similarity or above.`}`)}</p>
      <button type="button" class="btn wide" data-llib-open>${L("查看 logo 库和回测", "View the logo library and backtest")}</button>`;
  }

  function thumb(g, size = 36) {
    const srcs = g.domain ? B.candidateSrcs({ domain: g.domain }) : [g.img];
    const letter = esc(String(g.name || g.domain || "?").replace(/^www\./, "")[0] || "?").toUpperCase();
    return `<span class="mp-thumb" style="--s:${size}px"><i>${letter}</i>${srcs[0] ? `<img src="${esc(srcs[0])}" ${srcs.length > 1 ? `data-fallback="${esc(srcs.slice(1).join(" "))}"` : ""} alt="" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" onload="this.parentNode.classList.add('ok')" onerror="dIconFail(this)">` : ""}</span>`;
  }
  let view = "lib", bt = null, filter = "all";
  function libHTML() {
    const L0 = build();
    const list = [...L0.logos.values()].filter((g) => filter === "all" || g.src === filter)
      .sort((a, b) => (b.manual - a.manual) || b.at - a.at || b.keys.size - a.keys.size || String(a.name || a.domain).localeCompare(String(b.name || b.domain)));
    const c = counts();
    const seg = ["all", "upload", "brandfetch", ...(c.plaid ? ["plaid"] : [])].map((f) =>
      `<button type="button" data-llib-filter="${f}" class="${filter === f ? "on" : ""}">${f === "all" ? L("全部", "All") : SRC_TXT[f]()} ${f === "all" ? c.logos : c[f]}</button>`).join("");
    return `<div class="seg llib-seg" role="group">${seg}</div>
      <div class="llib-list">${list.map((g) => {
        const descs = [...g.keys].map((k) => L0.keys.get(k)).map((e) => e.orphan ? e.key : [...e.descs][0]);
        const names = namesOf(L0, g.id);
        return `<div class="llib-row">${thumb(g)}<div class="llib-txt">
          <b>${esc(g.name || [...g.merchants][0] || g.domain || L("上传的图片", "Uploaded image"))}</b>
          <small>${esc(SRC_TXT[g.src]())}${g.domain ? ` · ${esc(g.domain)}` : ""}${g.manual ? ` · ${L("你选的", "your pick")}` : ""} · ${L(`${g.keys.size} 种描述`, `${g.keys.size} description${g.keys.size > 1 ? "s" : ""}`)}</small>
          ${NAMES && names.length ? `<small class="llib-names">${L("商户名：", "Merchant names: ")}${names.map((n) => `<b>${esc(n.h.join(" "))}</b>`).join(" · ")}</small>` : ""}
          <ul>${descs.map((d) => `<li><code>${esc(d)}</code></li>`).join("")}</ul>
        </div></div>`;
      }).join("") || `<p class="mp-msg">${L("这一类还没有 logo", "No logos of this kind yet")}</p>`}</div>`;
  }
  const TITLE = {
    names: () => L("商户名 + 相似度兜底（新）", "Merchant name + similarity fallback (new)"),
    jaccard: () => L("只看相似度：算法 A（重合 ÷ 合计）", "Similarity only: method A (overlap ÷ union)"),
    overlap: () => L("只看相似度：算法 B（重合 ÷ 较短一边）", "Similarity only: method B (overlap ÷ shorter side)"),
  };
  function btHTML() {
    if (!bt) return `<p class="mp-msg">${L("正在回测…", "Running the backtest…")}</p>`;
    const a = bt[0];
    const row = (x) => `${x.tp} / ${x.fp} / ${x.fn}，${L("精确率", "precision")} ${pct(x.precision)}，${L("召回率", "recall")} ${pct(x.recall)}，F0.5 ${x.f05.toFixed(3)}`;
    const nm = bt.find((r) => r.method === "names"), sim = bt.find((r) => r.method === "jaccard");
    const old = sim?.table.find((x) => Math.abs(x.T - 0.35) < 1e-9);
    const cmp = nm && old ? `<p class="hint"><b>${L("对比（对 / 错 / 漏）", "Compare (right / wrong / missed)")}</b><br>
      ${L("之前：只看相似度 35%：", "Before: similarity only at 35%: ")}${row(old)}<br>
      ${L(`现在：商户名${nm.best.T == null ? "，不兜底" : `，相似度兜底 ${pct(nm.best.T)}`}：`, `Now: merchant name${nm.best.T == null ? ", no fallback" : `, similarity fallback ${pct(nm.best.T)}`}: `)}${row(nm.best)}</p>` : "";
    const sections = bt.map((r) => {
      const b = r.best, names = r.method === "names";
      return `<h4>${TITLE[r.method]()}</h4>
        <p class="hint">${names ? L(`顺序：相似度 ${pct(SURE)} 以上直接用 → 描述以某张 logo 的商户名开头（或开头大部分字母一样）→ 相似度达到兜底阈值。每张 logo 的商户名由它的全部描述总结出来（在 logo 库里能看到）。回测时拿掉的那条描述不参与总结。按 F0.5 选兜底阈值：${b.T == null ? "不兜底" : pct(b.T)}。`,
          `Order: ${pct(SURE)}+ similarity wins → the description starts with a logo's merchant name (or most of its letters) → similarity fallback. Each logo's merchant names are summarised from all its descriptions (see the library); the held-out description is left out. Fallback chosen by F0.5: ${b.T == null ? "none" : pct(b.T)}.`)
          : L(`${r.labelled} 种已有 logo 的描述轮流拿出来，用其余描述去配；其中 ${r.positives} 种的 logo 在别的描述上也用过（应该配上），其余 ${r.labelled - r.positives} 种不应配上。按 F0.5（精确率权重是召回率的 2 倍）选阈值，和最高分相差不到 0.005 的取较大的那个：${pct(b.T)}。`,
          `${r.labelled} descriptions that already have a logo were each held out and matched against the rest; ${r.positives} share their logo with another description (should match), ${r.labelled - r.positives} don't. Threshold by F0.5 (precision weighted twice recall), taking the higher one when within 0.005 of the best: ${pct(b.T)}.`)}</p>
        <div class="llib-tablewrap"><table class="llib-table">
          <thead><tr><th>${names ? L("兜底", "Fallback") : L("阈值", "Threshold")}</th><th title="${L("配上且对", "Matched, right logo")}">TP</th><th title="${L("配上但不对", "Matched, wrong logo")}">FP</th><th title="${L("该配没配", "Should match, didn't")}">FN</th><th title="${L("不该配也没配", "Correctly left alone")}">TN</th><th>${L("精确率", "Precision")}</th><th>${L("召回率", "Recall")}</th><th>F0.5</th><th>${L("新配上", "New")}</th></tr></thead>
          <tbody>${r.table.map((x) => `<tr class="${x === b ? "on" : ""}"><td>${x.T == null ? L("不兜底", "none") : pct(x.T)}</td><td>${x.tp}</td><td>${x.fp}${x.fp ? `<small> (${x.wrong}/${x.spurious})</small>` : ""}</td><td>${x.fn}</td><td>${x.tn}</td><td>${pct(x.precision)}</td><td>${pct(x.recall)}</td><td>${x.f05.toFixed(3)}</td><td>${x.newly}</td></tr>`).join("")}</tbody>
        </table></div>
        ${r.misses.length ? `<details class="llib-missbox"><summary>${L(`选定设置下认错的 ${r.misses.length} 个`, `${r.misses.length} wrong matches at the chosen setting`)}</summary><ul class="llib-miss">${r.misses.slice(0, 20).map((x) => `<li><code>${esc(x.desc)}</code> → <code>${esc(x.via)}</code> ${esc(x.how)}</li>`).join("")}</ul></details>` : ""}`;
    }).join("");
    const now = THRESHOLD == null ? "" : `<p class="hint"><b>${NAMES ? L(`现在用的：商户名，相似度 ${pct(SURE)} 以上直接用，兜底 ${pct(THRESHOLD)}`, `In use: merchant names, ${pct(SURE)}+ similarity wins, fallback ${pct(THRESHOLD)}`) : L(`现在用的：算法 ${METRIC === "jaccard" ? "A" : "B"}，阈值 ${pct(THRESHOLD)}`, `In use: method ${METRIC === "jaccard" ? "A" : "B"} at ${pct(THRESHOLD)}`)}</b></p>`;
    return now + cmp + `<p class="hint">${L(`FP 括号里是「认错成别家 / 本不该配」。「新配上」是现在还没有 logo 的 ${a.open} 种描述里会被自动配上的数量（没有正确答案，只是数量）。`,
      `FP in brackets: wrong brand / should not have matched. "New" counts how many of the ${a.open} descriptions that have no logo today would be matched (no ground truth, count only).`)}</p>
      ${sections}`;
  }

  function paint() {
    const el = document.getElementById("llib");
    if (!el) return;
    el.querySelectorAll("[data-llib-view]").forEach((b) => b.classList.toggle("on", b.dataset.llibView === view));
    el.querySelector(".mp-lists").innerHTML = view === "lib" ? libHTML() : btHTML();
  }
  function open() {
    document.getElementById("llib")?.remove();
    view = "lib"; filter = "all";
    const el = document.createElement("div");
    el.id = "llib"; el.hidden = true; el.setAttribute("data-i18n-skip", "");
    el.innerHTML = `<div class="d-backdrop" data-llib-close></div>
      <div class="d-panel mp-panel" role="dialog" aria-modal="true" aria-labelledby="llib-title" tabindex="-1">
        <div class="d-grab" aria-hidden="true"><span></span></div>
        <header class="mp-head">
          <div><h3 id="llib-title">${L("商户 logo 库", "Merchant logo library")}</h3><p class="mp-sub">${L("每张 logo 用过的全部银行描述", "Every bank description each logo is used for")}</p></div>
          <button type="button" class="d-btn close" data-llib-close aria-label="${L("关闭", "Close")}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
        </header>
        <div class="mp-searchbar"><div class="seg llib-tabs" role="group"><button type="button" data-llib-view="lib">${L("logo 库", "Library")}</button><button type="button" data-llib-view="bt">${L("回测", "Backtest")}</button></div></div>
        <div class="d-body mp-body"><div class="mp-lists"></div></div>
      </div>`;
    document.body.appendChild(el);
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-llib-close]")) return close();
      const v = e.target.closest("[data-llib-view]");
      if (v) {
        view = v.dataset.llibView; paint();
        if (view === "bt" && !bt) setTimeout(() => { bt = [backtest({ method: "names" }), backtest({ method: "jaccard" })]; paint(); }, 30);
        return;
      }
      const f = e.target.closest("[data-llib-filter]");
      if (f) { filter = f.dataset.llibFilter; paint(); }
    });
    RT_UTIL.swipeToClose(el, close, { fadeBackdrop: true });
    bt = null;
    paint();
    el.hidden = false;
    document.documentElement.classList.add("d-lock");
    requestAnimationFrame(() => { el.classList.add("open"); el.querySelector(".d-panel").focus({ preventScroll: true }); });
    RT_UTIL.backOpen("llib", close);
    if (new URLSearchParams(location.search).get("llib") === "bt") el.querySelector('[data-llib-view="bt"]').click();
  }
  function close() {
    const el = document.getElementById("llib");
    if (!el || el.hidden) return;
    RT_UTIL.backClose("llib");
    el.classList.remove("open");
    if (document.querySelector("#txn-detail:not([hidden]), #weekly:not([hidden]), #gsearch:not([hidden])") == null) document.documentElement.classList.remove("d-lock");
    setTimeout(() => { el.hidden = true; }, 220);
  }
  window.addEventListener("keydown", (e) => {
    const el = document.getElementById("llib");
    if (!el || el.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  }, true);
  document.addEventListener("click", (e) => { if (e.target.closest("[data-llib-open]")) { e.preventDefault(); open(); } });

  window.RT_LOGOLIB = {
    get threshold() { return THRESHOLD; }, metric: METRIC,
    get names() { return NAMES; }, sure: SURE,
    build, match, suggest, backtest, settingsHTML, open, close, namesOf: (id) => namesOf(build(), id),
    _tokens: tokens, _similarity: similarity, _nameToks: nameToks,   // 测试用
  };
})();
