// Reward Tracker — 主题预览用的假数据（只给 preview/index.html 用，不会部署到 GitHub Pages）。
// 打开方式：preview/index.html?skin=<主题 id>&mode=light|dark&lang=zh|en&tab=rewards|txns|benefits|accounts|analytics&hsbc=all
// 拦截发往 Worker 的 /api/* 请求，返回一份虚构的账户和交易；页面其余部分（样式、渲染、主题）全部是真代码。
(function () {
  const q = new URLSearchParams(location.search);
  const ls = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
  // 登录态（假令牌，只对这里的假接口有效）
  ls("rt_session", JSON.stringify({ token: "preview", exp: Date.now() + 864e5 }));
  ls("rt_boot_ms", JSON.stringify({ scripts: 200, data: 100, rates: 50, render: 50, extras: 50 }));
  const mode = q.get("mode") === "dark" ? "dark" : "light";
  ls("rt_theme", JSON.stringify({ mode, auto: false }));
  if (q.has("skin")) {
    let cur = {};
    try { cur = JSON.parse(localStorage.getItem("rt_skin") || "{}") || {}; } catch { /* ignore */ }
    cur[mode] = q.get("skin");
    ls("rt_skin", JSON.stringify(cur));
  }
  ls("rt_lang", q.get("lang") === "en" ? "en" : "zh");
  if (q.has("font")) ls("rt_font", q.get("font"));

  // ---------------------------------------------------------------- 假数据（日期按今天往回推）
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
  const ahead = (n) => day(-n);
  const credit = (id, name, official, mask, bal, limit, due, stmt) => ({
    id, name, official_name: official, mask, type: "credit", subtype: "credit card",
    balance_current: bal, balance_available: limit - bal, limit, currency: "USD",
    liability: { last_statement_balance: stmt, last_statement_issue_date: day(14), minimum_payment_amount: Math.min(stmt, 40),
      next_payment_due_date: ahead(due), last_payment_amount: 412.55, last_payment_date: day(20), is_overdue: false },
  });
  const items = [
    { item_id: "chase", institution: "Chase", source: "plaid", last_synced: new Date().toISOString(), liab_status: "ok", accounts: [
      credit("csr", "Sapphire Reserve", "Chase Sapphire Reserve", "4821", 608.13, 20000, 6, 331.12),
      credit("cfu", "Freedom Unlimited", "Chase Freedom Unlimited", "7730", 152.4, 9000, 11, 88.2),
      { id: "chk", name: "Total Checking", official_name: "Chase Total Checking", mask: "0193", type: "depository", subtype: "checking",
        balance_current: 6240.55, balance_available: 6240.55, limit: null, currency: "USD" },
    ] },
    { item_id: "citi", institution: "Citi", source: "plaid", last_synced: new Date().toISOString(), liab_status: "ok", accounts: [
      credit("sp", "Strata Premier", "Citi Strata Premier", "5512", 245.9, 12000, 15, 199.0),
    ] },
    { item_id: "amex", institution: "American Express", source: "plaid", last_synced: new Date().toISOString(), liab_status: "ok", accounts: [
      credit("gold", "Gold Card", "American Express Gold Card", "1008", 381.77, 0, 9, 260.33),
      credit("bril", "Marriott Bonvoy Brilliant", "Marriott Bonvoy Brilliant American Express Card", "3006", 129.04, 15000, 3, 29.04),
    ] },
  ];
  // 香港卡（港币）：看账单日历里「截至某天应还」的港币合计
  const hk = (id, name, official, mask, bal, limit, due, stmt, issued) => {
    const a = credit(id, name, official, mask, bal, limit, due, stmt);
    a.currency = "HKD";
    Object.assign(a.liability, { last_statement_issue_date: day(issued), minimum_payment_amount: Math.round(stmt * 0.01 * 100) / 100, last_payment_amount: 9800, last_payment_date: day(issued + 12) });
    return a;
  };
  // 汇丰网银推送的快照：余额、结单结欠照抄网银（负数 = 欠款，正数 = 溢缴），带 as_of 和 source
  // min 不填时按欠款 1%；网银有时给 0（有欠款也是 0）
  const hsbcWeb = (id, name, official, mask, bal, limit, due, stmt, issued, min = Math.max(0, Math.round(-stmt * 0.01 * 100) / 100)) => {
    const a = hk(id, name, official, mask, bal, limit, due, stmt, issued), as_of = new Date().toISOString();
    a.balance_available = limit + Math.min(0, bal); a.balance_as_of = as_of;
    Object.assign(a.liability, { as_of, source: "hsbc_hk_web", minimum_payment_amount: min });
    return a;
  };
  items.push({ item_id: "amexhk", institution: "American Express", source: "manual", region: "HK", last_synced: new Date().toISOString(), accounts: [
    hk("hkplat", "Platinum Card", "American Express Platinum Card (HK)", "2009", 23480.6, 200000, 12, 18240.5, 10),
  ] });
  items.push({ item_id: "hsbchk", institution: "HSBC", source: "manual", region: "HK", last_synced: new Date().toISOString(), accounts: [
    // 和汇丰网银快照一样的正负号：欠款是负数
    hsbcWeb("hsred", "Red Credit Card", "HSBC Red Credit Card", "6631", -4210.0, 60000, 24, -3120.8, 4, 0),
    // &hsbc=all：再加几种情况（欠款且已还一部分 / 真的溢缴 / 没有欠款 / 只导入过月结单 / 人民币已还清）
    ...(q.get("hsbc") === "all" ? [
      hsbcWeb("hsmile", "EveryMile Credit Card", "HSBC EveryMile Credit Card", "7742", -1500.0, 80000, 9, -2400.0, 6),
      hsbcWeb("hsgold", "Gold Credit Card", "HSBC Gold Credit Card", "8853", 250.0, 50000, 13, 250.0, 6),
      hsbcWeb("hssig", "Visa Signature Card", "HSBC Visa Signature Card", "9964", 0, 70000, 17, 0, 6),
      hk("hseasy", "easy Credit Card", "HSBC easy Credit Card", "1175", 900.0, 40000, 20, 640.0, 5),
      { ...hsbcWeb("hsbc_pulse_cny", "Pulse RMB", "HSBC Pulse Dual Currency Card", "2086", -300.0, 50000, 7, -500.0, 18), currency: "CNY" },
    ] : []),
  ] });
  // [天数前, 账户, 商户, 金额, 类别, 细类, MCC, 渠道, pending]
  const T = [
    [0, "csr", "Blue Bottle Coffee", 6.75, "FOOD_AND_DRINK", "FOOD_AND_DRINK_COFFEE", "5814", "in store", true],
    [0, "gold", "Whole Foods Market", 84.32, "FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES", "5411", "in store", true],
    [1, "csr", "United Airlines", 412.6, "TRAVEL", "TRAVEL_FLIGHTS", "3000", "online", false],
    [1, "cfu", "CVS Pharmacy", 23.18, "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_PHARMACIES", "5912", "in store", false],
    [1, "gold", "Nobu", 186.4, "FOOD_AND_DRINK", "FOOD_AND_DRINK_RESTAURANT", "5812", "in store", false],
    [2, "sp", "Shell", 48.9, "TRANSPORTATION", "TRANSPORTATION_GAS", "5541", "in store", false],
    [2, "csr", "Uber", 18.44, "TRANSPORTATION", "TRANSPORTATION_TAXIS_AND_RIDE_SHARES", "4121", "online", false],
    [3, "bril", "Marriott Marquis", 329.0, "TRAVEL", "TRAVEL_LODGING", "3509", "in store", false],
    [3, "cfu", "Amazon", 57.99, "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_ONLINE_MARKETPLACES", "5942", "online", false],
    [4, "gold", "Trader Joe's", 41.27, "FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES", "5411", "in store", false],
    [4, "csr", "Spotify", 11.99, "ENTERTAINMENT", "ENTERTAINMENT_MUSIC_AND_AUDIO", "5815", "online", false],
    [5, "sp", "Delta Air Lines", 268.3, "TRAVEL", "TRAVEL_FLIGHTS", "3058", "online", false],
    [5, "chk", "Payroll", -3200, "INCOME", "INCOME_WAGES", null, "other", false],
    [6, "csr", "Sweetgreen", 16.85, "FOOD_AND_DRINK", "FOOD_AND_DRINK_RESTAURANT", "5812", "in store", false],
    [6, "cfu", "Apple", 2.99, "ENTERTAINMENT", "ENTERTAINMENT_TV_AND_MOVIES", "5818", "online", false],
    [7, "gold", "DoorDash", 34.6, "FOOD_AND_DRINK", "FOOD_AND_DRINK_RESTAURANT", "5814", "online", false],
    [8, "csr", "MTA", 34.0, "TRANSPORTATION", "TRANSPORTATION_PUBLIC_TRANSIT", "4111", "in store", false],
    [9, "bril", "Marriott Bonvoy Brilliant Dining Credit", -25, "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE", null, "other", false],
    [10, "sp", "Costco", 152.12, "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_SUPERSTORES", "5300", "in store", false],
    [11, "csr", "Chase Travel Hotel", 540.0, "TRAVEL", "TRAVEL_LODGING", "4722", "online", false],
    [12, "gold", "Starbucks", 7.45, "FOOD_AND_DRINK", "FOOD_AND_DRINK_COFFEE", "5814", "in store", false],
    [13, "cfu", "Target", 63.5, "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_SUPERSTORES", "5310", "in store", false],
    [14, "chk", "Chase Card Payment", 412.55, "LOAN_PAYMENTS", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT", null, "other", false],
    [16, "csr", "Le Bernardin", 245.0, "FOOD_AND_DRINK", "FOOD_AND_DRINK_RESTAURANT", "5812", "in store", false],
    [18, "sp", "Exxon", 39.2, "TRANSPORTATION", "TRANSPORTATION_GAS", "5541", "in store", false],
    [20, "gold", "Whole Foods Market", 102.8, "FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES", "5411", "in store", false],
    [22, "csr", "Airbnb", 380.0, "TRAVEL", "TRAVEL_LODGING", "7011", "online", false],
    [25, "cfu", "Walgreens", 14.3, "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_PHARMACIES", "5912", "in store", false],
    [28, "gold", "Shake Shack", 22.1, "FOOD_AND_DRINK", "FOOD_AND_DRINK_FAST_FOOD", "5814", "in store", false],
    [32, "csr", "Lyft", 26.7, "TRANSPORTATION", "TRANSPORTATION_TAXIS_AND_RIDE_SHARES", "4121", "online", false],
    [36, "sp", "Hilton", 288.0, "TRAVEL", "TRAVEL_LODGING", "3504", "in store", false],
    [40, "gold", "Eataly", 64.9, "FOOD_AND_DRINK", "FOOD_AND_DRINK_RESTAURANT", "5812", "in store", false],
    [48, "cfu", "Best Buy", 199.99, "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_ELECTRONICS", "5732", "in store", false],
    [55, "csr", "Japan Airlines", 1240.0, "TRAVEL", "TRAVEL_FLIGHTS", "3006", "online", false],
    [62, "bril", "Marriott Bonvoy", 510.0, "TRAVEL", "TRAVEL_LODGING", "3509", "online", false],
    [75, "gold", "Whole Foods Market", 96.4, "FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES", "5411", "in store", false],
    [90, "csr", "Delta Air Lines", 620.0, "TRAVEL", "TRAVEL_FLIGHTS", "3058", "online", false],
    [120, "sp", "Costco", 210.5, "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_SUPERSTORES", "5300", "in store", false],
    [160, "gold", "Nobu", 240.0, "FOOD_AND_DRINK", "FOOD_AND_DRINK_RESTAURANT", "5812", "in store", false],
    [220, "csr", "Four Seasons", 890.0, "TRAVEL", "TRAVEL_LODGING", "3640", "online", false],
  ];
  T.push(
    [0, "hkplat", "Cathay Pacific", 4680, "TRAVEL", "TRAVEL_FLIGHTS", "3099", "online", true],
    [2, "hkplat", "Wellcome", 412.3, "FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES", "5411", "in store", false],
    [6, "hkplat", "Tim Ho Wan", 286, "FOOD_AND_DRINK", "FOOD_AND_DRINK_RESTAURANT", "5812", "in store", false],
    [1, "hsred", "HKTVmall", 1088.5, "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_ONLINE_MARKETPLACES", "5964", "online", false],
  );
  if (q.get("hsbc") === "all") T.push([2, "hsmile", "PAYMENT - THANK YOU", -900, null, null, null, "other", false],
    [3, "hsbc_pulse_cny", "PAYMENT - THANK YOU", -500, null, null, null, "other", false]);
  const HKD_ACCTS = new Set(["hkplat", "hsred", "hsmile", "hsgold", "hssig", "hseasy"]);
  const transactions = T.map(([n, acct, merchant, amount, category, category_detail, mcc, channel, pending], i) => ({
    id: "tx" + i, account_id: acct, date: day(n), authorized_date: day(n), name: merchant.toUpperCase(), merchant,
    amount, currency: acct === "hsbc_pulse_cny" ? "CNY" : HKD_ACCTS.has(acct) ? "HKD" : "USD", category, category_detail, mcc, channel, website: null, pending,
    detail: { personal_finance_category: { primary: category, detailed: category_detail, confidence_level: "VERY_HIGH" } }, logo: null,
  }));
  // 商户 logo 选择面板的例子：香港商场里的小店（Plaid 只给了银行描述，品牌库里有好几个同名品牌）
  transactions.unshift({
    id: "txhana", account_id: "sp", date: day(0), authorized_date: day(0), name: "HANA 90600 HONGKONG HKG", merchant: "Hana",
    amount: 14.33, currency: "USD", category: "FOOD_AND_DRINK", category_detail: "FOOD_AND_DRINK_RESTAURANT", mcc: "5812",
    channel: "in store", website: null, pending: true, logo: null,
    detail: { original_description: "HANA 90600 HONGKONG HKG",
      personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_RESTAURANT", confidence_level: "LOW" },
      counterparties: [{ name: "Hana", type: "merchant", website: null, logo_url: null, confidence_level: "LOW" }] },
  });
  // Plaid 认得很准的例子：交易对手可信度高，另外还有一个低可信度的付款机构
  Object.assign(transactions.find((t) => t.merchant === "Blue Bottle Coffee").detail, {
    counterparties: [
      { name: "Blue Bottle Coffee", type: "merchant", website: "bluebottlecoffee.com", logo_url: null, confidence_level: "VERY_HIGH" },
      { name: "Square", type: "payment_terminal", website: "squareup.com", logo_url: null, confidence_level: "LOW" },
    ] });
  // &mmine=1：加一笔 Praise House 的交易，你之前给它上传过 logo（看「你加过的」排在搜索结果最前）
  let mineRec = null;
  if (q.has("mmine")) {
    transactions.splice(3, 0, {
      id: "txpraise", account_id: "gold", date: day(4), authorized_date: day(4), name: "PRAISE HOUSE TSING YI HK", merchant: "Praise House",
      amount: 38.5, currency: "USD", category: "FOOD_AND_DRINK", category_detail: "FOOD_AND_DRINK_COFFEE", mcc: "5814",
      channel: "in store", website: null, pending: false, logo: null,
      detail: { original_description: "PRAISE HOUSE TSING YI HK", personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_COFFEE", confidence_level: "LOW" } },
    });
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const g = c.getContext("2d");
    g.fillStyle = "#7a2e8c"; g.fillRect(0, 0, 128, 128);
    g.fillStyle = "#fff"; g.font = "bold 30px serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("Praise", 64, 52); g.font = "18px serif"; g.fillText("HOUSE", 64, 84);
    // 同一张图又用在 Praise House 的另一种银行描述上（以前选择面板只显示最新那一家）
    transactions.splice(4, 0, {
      id: "txpraise2", account_id: "gold", date: day(6), authorized_date: day(6), name: "PRAISE HOUSE KOWLOON BAY HK", merchant: "Praise House Kowloon Bay",
      amount: 41, currency: "USD", category: "FOOD_AND_DRINK", category_detail: "FOOD_AND_DRINK_COFFEE", mcc: "5814",
      channel: "in store", website: null, pending: false, logo: null,
      detail: { original_description: "PRAISE HOUSE KOWLOON BAY HK", personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_COFFEE", confidence_level: "LOW" } },
    }, {
      // 还没有 logo 的第三家分店：按描述相似度自动配上
      id: "txpraise3", account_id: "gold", date: day(1), authorized_date: day(1), name: "PRAISE HOUSE 88 MONGKOK HK", merchant: "Praise House",
      amount: 29, currency: "USD", category: "FOOD_AND_DRINK", category_detail: "FOOD_AND_DRINK_COFFEE", mcc: "5814",
      channel: "in store", website: null, pending: false, logo: null,
      detail: { original_description: "PRAISE HOUSE 88 MONGKOK HK", personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_COFFEE", confidence_level: "LOW" } },
    });
    const img = c.toDataURL("image/png");
    mineRec = { praisehousetsingyihk: { img, name: "上传的图片", at: Date.now() - 864e5 }, praisehousekowloonbayhk: { img, name: "Praise House", at: Date.now() - 3600e3 } };
  }
  // &lthr=0.5：预览里临时指定 logo 库自动匹配的阈值（正式阈值写在 logolib.js）
  if (q.has("lthr")) window.RT_LLIB_T = Number(q.get("lthr"));
  // &llib=1 打开设置里的「商户 logo 库」，&llib=bt 直接看回测
  if (q.has("llib")) addEventListener("load", () => setTimeout(() => window.RT_LOGOLIB?.open(), 1300));
  const data = {
    env: "production", items, transactions,
    benefits: [{ id: "b1", name: "Amex Gold 开卡消费", account_id: "gold", type: "spend", target: 6000, start: day(60), end: ahead(30), keywords: "", note: "" }],
    rewards: { cards: {}, rules: {}, closing: {}, cardface: {}, ignore: { ids: {}, names: [] },
      balances: { chase_ur: { value: 164328, updated: day(40) }, citi_ty: { value: 74771, updated: day(40) },
        amex_mr: { value: 52310, updated: day(40) }, marriott: { value: 98400, updated: day(40) } },
      ...(mineRec ? { merchants: mineRec } : {}) },
    trackers: {}, fetch_meta: { sync_at: new Date().toISOString(), fetch_at: new Date().toISOString() }, fx: null,
  };
  const replies = {
    "/api/data": data, "/api/logos": { logos: {} }, "/api/cardimgs": { images: {} }, "/api/cardlib": { cards: {} },
    "/api/font-key": { key: "" }, "/api/sync": data,
  };
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = String(input && input.url || input);
    const m = url.match(/^https:\/\/[^/]+\.workers\.dev(\/api\/[a-z-]+)/);
    if (!m) return real(input, init);
    const body = replies[m[1]] || {};
    return new Promise((r) => setTimeout(() => r(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })), 30));
  };
  // 直接打开账单日历（&cal=1），再加 &due=天数 选好「截至」日期，&dueopen=1 展开明细
  if (q.has("cal")) {
    addEventListener("load", () => setTimeout(() => {
      window.RT_CAL?.open();
      setTimeout(() => {
        if (q.has("due")) document.querySelector(`#bill-cal [data-due-days="${q.get("due")}"]`)?.click();
        if (q.has("dueopen")) document.querySelector("#bill-cal [data-due-toggle]")?.click();
      }, 300);
    }, 900));
  }
  // 直接打开某笔交易的详情（&detail=txhana），再加 &mpick=1 打开商户 logo 选择面板
  if (q.has("detail")) {
    addEventListener("load", () => setTimeout(() => {
      window.RT_DETAIL?.open(q.get("detail"));
      if (q.has("mpick")) setTimeout(() => window.RT_MERCHANT?.open(state.txns.find((t) => t.id === q.get("detail"))), 500);
      // 再加 &mq=关键词：在搜索框里输入
      if (q.has("mq")) setTimeout(() => {
        const box = document.querySelector("#mpick [data-mp-q]");
        if (box) { box.value = q.get("mq"); box.dispatchEvent(new Event("input", { bubbles: true })); }
      }, 1300);
      // 再加 &mpaste=1：模拟按 ⌘V 粘贴一张示例图片（走真正的 paste 事件）
      if (q.has("mpaste")) setTimeout(() => {
        const c = document.createElement("canvas"); c.width = 240; c.height = 160;
        const g = c.getContext("2d");
        g.fillStyle = "#0f5c4a"; g.fillRect(0, 0, 240, 160);
        g.fillStyle = "#fff"; g.font = "bold 44px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText("MALL", 120, 80);
        c.toBlob((blob) => {
          const dt = new DataTransfer();
          dt.items.add(new File([blob], "paste.png", { type: "image/png" }));
          document.querySelector("#mpick .d-panel")?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
        }, "image/png");
      }, 1400);
    }, 1200));
  }
  // 打开指定标签页
  if (q.has("tab")) {
    addEventListener("load", () => setTimeout(() => document.querySelector(`.tabs [data-tab="${q.get("tab")}"]`)?.click(), 400));
  }
})();

// ---------------------------------------------------------------- 模拟 iPhone 顶上的状态栏（只在 preview 里）
// ?phone=cover：页面画到状态栏底下（Safari，viewport-fit=cover）；?phone=band：主屏幕 App 的实心状态栏（颜色 = theme-color）。
// 桌面浏览器里 (pointer: coarse) 不成立、safe-area 是 0，所以这里把手机专用的 CSS 规则搬出来直接生效，再画一条假的状态栏。
(function () {
  const q = new URLSearchParams(location.search), kind = q.get("phone");
  if (kind !== "cover" && kind !== "band") return;
  const H = 59, root = document.documentElement;
  if (kind === "cover") root.style.setProperty("--sat", H + "px");
  function unwrapCoarse() {
    for (const sh of document.styleSheets) {
      let rules; try { rules = sh.cssRules; } catch { continue; }
      for (const r of [...rules]) {
        if (r.media && /pointer:\s*coarse/.test(r.conditionText || r.media.mediaText)) {
          for (const inner of [...r.cssRules]) { try { sh.insertRule(inner.cssText, sh.cssRules.length); } catch { /* ignore */ } }
        }
      }
    }
  }
  function bar() {
    const dark = root.dataset.theme === "dark";
    const fg = dark ? "#fff" : "#000";
    const meta = document.querySelector('meta[name="theme-color"]');
    const el = document.createElement("div");
    el.style.cssText = `position:fixed;z-index:100000;left:0;right:0;top:0;height:${H}px;pointer-events:none;display:flex;align-items:center;justify-content:space-between;padding:6px 32px 0 46px;box-sizing:border-box;font:600 17px -apple-system,system-ui,sans-serif;color:${fg};` +
      (kind === "band" ? `background:${meta ? meta.content : "#fff"};` : "");
    el.innerHTML = `<span>16:26</span><span style="display:flex;gap:6px;align-items:center"><svg width="18" height="12" viewBox="0 0 18 12" fill="${fg}"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5" width="3" height="7" rx="1"/><rect x="10" y="2.5" width="3" height="9.5" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg><svg width="17" height="12" viewBox="0 0 17 12" fill="${fg}"><path d="M8.5 2.2c2.4 0 4.6.9 6.3 2.5l1.2-1.2A10.6 10.6 0 0 0 8.5.5 10.6 10.6 0 0 0 1 3.5l1.2 1.2A9 9 0 0 1 8.5 2.2Zm0 3.4c1.5 0 2.9.6 4 1.5l1.2-1.2a7.3 7.3 0 0 0-10.4 0l1.2 1.2c1.1-.9 2.5-1.5 4-1.5Zm0 3.4c.7 0 1.3.3 1.8.7L8.5 11.5 6.7 9.7c.5-.4 1.1-.7 1.8-.7Z"/></svg><span style="display:inline-flex;align-items:center;justify-content:center;width:27px;height:13px;border-radius:4px;background:${fg};color:${dark ? "#000" : "#fff"};font-size:10.5px;font-weight:700">91</span></span>`;
    document.body.appendChild(el);
    if (kind === "band") {
      // 实心状态栏下面才是页面：整页往下挪一条状态栏的高度（固定在顶上的背景图案、吸顶标签栏也一样）
      document.body.style.marginTop = H + "px";
      const st = document.createElement("style");
      st.textContent = `body::before { top: ${H}px !important; } .tabs { top: ${H}px !important; }`;
      document.head.appendChild(st);
    }
  }
  window.addEventListener("load", () => { unwrapCoarse(); bar(); });
})();
