// Reward Tracker 前端：纯静态页面，部署在 GitHub Pages。
// Worker 地址写在 config.js；登录后的会话令牌存在本机 localStorage，到期自动失效。

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const R = window.RT_REWARDS;
const I = window.RT_ICONS;
const B = window.RT_BRANDS;
window.brandLoaded = (img) => img.parentNode.classList.add("has-logo");
window.brandFail = (img) => {
  // data-fallback 里可以有好几个备用地址（空格隔开），依次试
  const [next, ...rest] = (img.dataset.fallback || "").split(" ").filter(Boolean);
  if (next) { if (rest.length) img.dataset.fallback = rest.join(" "); else delete img.dataset.fallback; img.src = next; return; }
  img.parentNode.classList.remove("has-logo");
  img.nextElementSibling?.remove();
  img.remove();
};
const EMPTY_REWARDS = () => ({ cards: {}, rules: {}, balances: {}, closing: {}, cardface: {}, ignore: { ids: {}, names: [] } });

// ---------------------------------------------------------------- 非美元账户（香港 Amex，港币）
// 美元金额用于汇总。Pulse 人民币使用交易日参考价，原币金额保留用于展示和核账。
// 其他账户沿用固定估值；缺少历史报价时，Pulse 也使用 CNY 备用值。
const FX_PER_USD = { HKD: 7.8, CNY: 7.1 };
// 不在这里四舍五入：港卡显示时要乘回港币，保留全精度才能分毫不差（显示时由 fmt 取到分）
const toUSD = (v, rate) => typeof v === "number" ? v / rate : v;
const fmtOrig = (v, cur) => (cur === "HKD"
  ? `${v < 0 ? "−" : ""}HK$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  : fmt(v, cur));
const isManual = (a) => a?.source === "manual";
// 手动导入的香港卡按机构区分说明文案：汇丰（月结单 PDF 导入）/ Amex（月结单 CSV + 网银脚本）
const isHSBC = (x) => /hsbc/i.test(x?.institution || "");
const fxNote = (cur) => `1 USD = ${FX_PER_USD[cur]} ${cur}`;
const isApple = (x) => x?.item_id === "manual:apple_card" || x?.id === "apple_card";
const NOTE_ICO = `<svg class="flag note-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>`;
function manualNote(it) {
  if (isApple(it)) {
    const st = RT_APPLE.status();
    return `<b>没有通过 Plaid 连接。</b>交易来自你上传的 Apple Card CSV${st.count ? `，已更新到 ${+st.last.slice(5, 7)} 月 ${+st.last.slice(8, 10)} 日` : ""}；Daily Cash 按 Apple Pay 2%、Apple 直营及可识别的合作商户 3% 估算。点开卡片上传新的 CSV、看详情。`;
  }
  if (isHSBC(it)) {
    const rates = new Set(it.accounts.filter(a => a.orig_currency).map(a => a.orig_currency === "HKD" ? "交易日的金管局 USD/HKD 收盘价" : a.fx ? "ECB USD/CNY" : fxNote(a.orig_currency)));
    return `<b>没有通过 Plaid 连接。</b>余额、额度和账单信息取自汇丰网银，交易来自网银和月结单（PDF），都在你打开汇丰网银时由脚本推送；金额以原币显示，美元小字按 ${[...rates].join("、")} 换算；结单没有 MCC，本站不估算汇丰积分。点开卡片看详情。`;
  }
  return `<b>没有通过 Plaid 连接。</b>历史交易来自月结单，新交易在你打开 Amex 网银时由脚本推送；金额以港币显示，美元小字按交易日的金管局 USD/HKD 收盘价换算；没有 MCC，本站不估算积分。点开卡片看详情。`;
}
// 问卷里填 N/A 的账单字段：值换成 null（其余代码按「未知」处理），键名记在 L.na 里，界面显示「没有」
const naVal = (L, key, f) => (L?.na?.includes(key) ? "没有" : L?.[key] != null ? f(L[key]) : "—");
const LIAB_MONEY = ["last_statement_balance", "minimum_payment_amount", "last_payment_amount", "remaining_statement_balance"];
function normLiability(L, cur, quote) {
  if (!L) return L;
  const out = { ...L, na: [] };
  for (const [k, v] of Object.entries(L)) if (v === "N/A") { out[k] = null; out.na.push(k); }
  if (L.aprs === "N/A") { out.aprs = []; out.na.push("aprs"); }
  else if (Array.isArray(L.aprs)) out.aprs = L.aprs.map((x) => (x.pct === "N/A" ? { ...x, pct: null, na: true } : x));
  if (FX_PER_USD[cur]) {
    out.orig = {};
    for (const k of LIAB_MONEY) {
      out.orig[k] = out[k];
      if (typeof out[k] !== "number") continue;
      const date = k === "last_payment_amount" ? L.last_payment_date : L.last_statement_issue_date;
      out[k] = toUSD(out[k], quote ? quote(date).rate : FX_PER_USD[cur]);
    }
  }
  return out;
}
// 汇丰网银快照的正负号和其他来源相反：欠款是负数，溢缴是正数（-100 = 欠 100）。
// 在这里统一成「正数 = 欠款」，还款状态、账单日历、截至某天应还、额度条都按这一个方向算。
// 只翻网银快照的数；月结单（PDF）导入的本来就是正数 = 欠款，不动。
const flip = (v) => (typeof v === "number" ? (v ? -v : 0) : v);
const magnitude = (v) => (typeof v === "number" ? Math.abs(v) : v);
function hsbcOwedSign(a, it) {
  if (it.source !== "manual" || !isHSBC(it) || a.type !== "credit") return a;
  const out = a.balance_as_of ? { ...a, balance_current: flip(a.balance_current) } : { ...a };
  const L = a.liability;
  if (L?.source === "hsbc_hk_web") {
    const min = magnitude(L.minimum_payment_amount);
    // 有最低还款就一定是欠款，不看符号
    const stmt = min > 0 ? magnitude(L.last_statement_balance) : flip(L.last_statement_balance);
    out.liability = { ...L, last_payment_amount: magnitude(L.last_payment_amount), last_statement_balance: stmt,
      // 有欠款而最低还款是 0：当作网银没给，不当成「不用还」，也不显示「最低 HK$0.00」
      minimum_payment_amount: min === 0 && stmt > 0 ? null : min };
  }
  return out;
}
function normAccount(raw, it) {
  const a = hsbcOwedSign(raw, it);
  const cur = a.currency;
  const pulse = a.id === pulseCnyId && cur === "CNY";
  const day = a.balance_as_of?.slice(0, 10) || a.liability?.last_statement_issue_date || today();
  // 人民币（仅 Pulse 人民币户口）用 ECB；港币用金管局（未公布的近期日期用 ECB 补），都按日期取
  const quote = pulse ? date => pulseRates.quote(date || day) : cur === "HKD" ? date => hkdRates.quote(date || day) : null;
  const fx = quote?.(day);
  const rate = fx?.rate || FX_PER_USD[cur];
  const base = { ...a, source: it.source || "plaid", region: it.region || null, liability: normLiability(a.liability, cur, quote) };
  if (!FX_PER_USD[cur]) return base;
  return {
    ...base, currency: "USD", orig_currency: cur, fx,
    orig: { balance_current: a.balance_current, balance_available: a.balance_available, limit: a.limit },
    balance_current: pulse ? pulseBalance(a, state.txns, rate) : toUSD(a.balance_current, rate), balance_available: toUSD(a.balance_available, rate), limit: toUSD(a.limit, rate),
  };
}
function normTxn(t) {
  if (!FX_PER_USD[t.currency]) return t;
  const pulse = t.account_id === pulseCnyId && t.currency === "CNY";
  const booked = pulse ? bookedPulseFx(t) : null;
  const fx = pulse ? booked || pulseRates.quote(t.authorized_date || t.date)
    : t.currency === "HKD" ? hkdRates.quote(t.authorized_date || t.date) : null;
  return { ...t, amount: booked?.amount ?? toUSD(t.amount, fx?.rate || FX_PER_USD[t.currency]), currency: "USD", orig_amount: t.amount, orig_currency: t.currency, fx };
}
const FX_SRC = { HKMA: "HKMA", ECB: "ECB" };
function fxDescription(x) {
  if (!x.fx) return `按 1 USD = ${FX_PER_USD[x.orig_currency]} ${x.orig_currency} 换算成美元显示`;
  const { date, rate } = x.fx;
  const cur = x.orig_currency || "CNY";
  const src = FX_SRC[x.fx.src || x.fx.source];
  const source = !date ? RT_I18N.t("估算汇率") : src ? `${src} ${date}` : date;
  return `${source} · 1 USD = ${rate} ${cur} · 1 ${cur} = ${(1 / rate).toFixed(6)} USD`;
}
// 港币原值的小字（没有换算过的账户返回空）
// 港币卡（以及以后的汇丰等香港卡）：主显港币（HK$），美元做小字；其他账户照旧显示美元。
// x 是任何带 orig_currency 的对象：账户、交易、dueInfo 的结果都可以；usd 是换算后的美元金额
// trim：整数金额省掉「.00」（额度、可用额度这类整数，窄屏放得下）
const moneyText = (usd, x, trim = false) => {
  if (!(x?.orig_currency && typeof usd === "number")) return fmt(usd);
  const s = fmtOrig(x.nativeAmounts ? usd : usd * (x.fx?.rate || FX_PER_USD[x.orig_currency]), x.orig_currency);
  return trim ? s.replace(/\.00$/, "") : s;
};
const money = (usd, x, cls = "usd") => (x?.orig_currency && typeof usd === "number"
  ? `${esc(moneyText(usd, x))}<small class="${cls}">${esc(fmt(usd))}</small>` : esc(fmt(usd)));
// 美元小字单独一行（港币卡才有）
const usdLine = (x, usd, cls = "meta orig") => (x?.orig_currency && typeof usd === "number" ? `<div class="${cls}">${esc(fmt(usd))}</div>` : "");
// 交易金额带正负号：港币交易默认显示港币，usd=true 时显示美元
function txnAmt(t, usd = false) {
  const hk = t.orig_currency && !usd;
  const v = Math.abs(hk ? t.orig_amount : t.amount);
  return `${t.amount > 0 ? "−" : "+"}${hk ? fmtOrig(v, t.orig_currency) : fmt(v, usd ? "USD" : t.currency)}`;
}
// 香港区旗（Windows 不显示国旗 emoji，所以用 SVG 画）
const HK_FLAG = `<svg class="flag" viewBox="0 0 30 20" role="img" aria-label="香港"><rect width="30" height="20" rx="2.5" fill="#de2910"/><g fill="#fff" transform="translate(15 10)">${
  [0, 72, 144, 216, 288].map((r) => `<path transform="rotate(${r}) translate(0 -1)" d="M0 0C-3.6-1.4-4.6-4.6-3-7.4c.4 1.8 1.6 2.6 2.7 3C-1.6-5.6-.8-7.6.9-8.3-.5-6.4 1.6-2.4 0 0Z"/>`).join("")}</g></svg>`;
const regionTag = (region) => (region === "HK" ? `<span class="region" title="香港发行">${HK_FLAG}</span>` : "");

// ---------------------------------------------------------------- 账单周期
// 账单日 day（1–31）在某个月的实际日期：小月取月底
const closingIn = (y, m, day) => {
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();   // m 为 1–12
  return `${y}-${String(m).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
};
// 账单日：手动设置优先；否则用 Plaid Liabilities 的「上期出账日」自动推出；都没有按月底
function closingDay(acctId) {
  const manual = Number(state.rewards.closing?.[acctId]);
  if (manual) return { day: manual, source: "manual" };
  const L = state.accounts[acctId]?.liability, iss = L?.last_statement_issue_date;
  if (iss) return { day: L.eom ? 31 : Number(iss.slice(8, 10)), source: "auto", from: iss };   // eom：固定月底出账（Apple Card）
  return { day: 31, source: "default" };
}
// 还款状态：距离还款日几天、本期是否已还
// 还款识别：Plaid 的 LOAN_PAYMENTS，或者名称像还款的转入（Barclays 等把还款记成 TRANSFER_IN；脚本导入的没有类别）；权益返现、年费退回不算
const PAY_RE = /payment|autopay|auto[\s-]?pmt|pymt|thank\s*you/i;
function isCardPayment(t) {
  if (!(t.amount < 0) || R.isBenefitCredit(t) || R.isAnnualFee(t)) return false;
  if (t.category === "LOAN_PAYMENTS") return true;
  return (t.category === "TRANSFER_IN" || !t.category) && PAY_RE.test(`${t.name || ""} ${t.merchant || ""}`);
}
// 上期账单出账之后收到的还款：交易记录（及时，含 Pending）和 Liabilities 的 last_payment（可能滞后几天）取较大者
function paymentsSince(a, since, L) {
  const list = state.txns.filter((t) => t.account_id === a.id && t.date > since && isCardPayment(t))
    .sort((x, y) => (x.date < y.date ? 1 : -1));
  const value = t => a.fx ? t.orig_amount : t.amount;
  let amount = list.reduce((s, t) => s - value(t), 0);
  let last = list[0] ? { date: list[0].date, amount: -value(list[0]), pending: !!list[0].pending } : null;
  if (L?.last_payment_date && L.last_payment_date > since && (L.last_payment_amount ?? 0) > amount) {
    amount = L.last_payment_amount;
    last = { date: L.last_payment_date, amount: L.last_payment_amount, pending: false };
  }
  return { amount, last, list };   // 不取整：港卡要换回港币显示
}
// 上期账单出账之后入账的其他贷记：权益返现（如 CSR 的 $150 餐饮 / StubHub 返现）、退款。
// 它们不算「还款」，但银行算「本期尚欠」时会扣掉（Chase 自动还款只扣了扣掉返现之后的余额），所以也要从应还里减掉。
// 只算已入账的：处理中的退款银行还没扣
function creditsSince(a, since) {
  const value = (t) => (a.fx ? t.orig_amount : t.amount);
  const list = state.txns.filter((t) => t.account_id === a.id && t.date > since && t.amount < 0 && !t.pending && !isCardPayment(t));
  return { amount: list.reduce((s, t) => s - value(t), 0), list };
}
function dueInfo(a) {
  const bill = a?.liability;
  const L = a?.fx && bill ? { ...bill, ...bill.orig } : bill;
  if (!L?.next_payment_due_date) return null;   // 没有还款日（或问卷填了 N/A）
  const days = Math.ceil((new Date(L.next_payment_due_date + "T00:00:00") - new Date(new Date().toDateString())) / 864e5);
  const stmt = L.last_statement_balance ?? 0;
  const since = L.last_statement_issue_date;
  let pay = since ? paymentsSince(a, since, L) : { amount: 0, last: null, list: [] };
  let credits = since ? creditsSince(a, since) : { amount: 0, list: [] };
  // 网银给了「月结单尚欠」（香港 Amex）：以它为准（已经扣过返现），还款交易还没推上来也能判断
  if (L.remaining_statement_balance != null) {
    pay = { ...pay, amount: Math.max(pay.amount, stmt - L.remaining_statement_balance) };
    credits = { amount: 0, list: [] };
  }
  const owed = Math.max(0, stmt - credits.amount);                 // 扣掉返现 / 退款之后真正要还的
  const need = Math.min(L.minimum_payment_amount ?? stmt, owed);   // 返现把欠款抵到最低还款以下时，还清剩下的就够
  const nothing = stmt <= 0;
  const remaining = owed - pay.amount > 0.004 ? owed - pay.amount : 0;
  const fullPaid = !nothing && remaining === 0;
  // 「已还」要么是返现 / 退款把欠款全抵掉了，要么真的有还款；最低还款是 0 而还有余额、也没还过款，不算已还
  const paid = !nothing && (owed <= 0.004 || (pay.amount > 0 && pay.amount >= need - 0.005));
  const level = L.is_overdue && !paid ? "overdue" : paid || nothing ? "paid" : days <= 3 ? "urgent" : days <= 7 ? "soon" : "ok";
  return { ...L, days, paid, fullPaid, nothing, remaining, owed, pay, credits, level, nativeAmounts: !!a.fx, orig_currency: a.orig_currency || null };
}
// 还款状态短文案（账户详情、日历共用）
function dueLabel(d, left = d.days) {
  if (d.level === "overdue") return "已逾期";
  if (d.nothing) return "本期无需还款";
  if (d.fullPaid) return "已还清";
  if (d.paid) return `已还最低 · 余 ${moneyText(d.remaining, d)}`;
  return left < 0 ? "已过还款日" : `剩 ${left} 天`;
}
// 在日期 ref（含）当天或之前最近的一次账单日；没设账单日时按自然月月底
function lastClosing(acctId, ref) {
  const day = closingDay(acctId).day;
  let y = Number(ref.slice(0, 4)), m = Number(ref.slice(5, 7));
  let c = closingIn(y, m, day);
  if (c > ref) { m -= 1; if (!m) { m = 12; y -= 1; } c = closingIn(y, m, day); }
  return c;
}
function nextClosing(acctId, ref) {
  const day = closingDay(acctId).day;
  let y = Number(ref.slice(0, 4)), m = Number(ref.slice(5, 7));
  let c = closingIn(y, m, day);
  if (c < ref) { m += 1; if (m > 12) { m = 1; y += 1; } c = closingIn(y, m, day); }
  return c;
}
const state = {
  env: null, items: [], accounts: {}, txns: [], benefits: [],
  rewards: EMPTY_REWARDS(), earn: new Map(), logos: {},
  editing: false, draft: null, catFilter: "",
};

const cfg = {
  url: (window.RT_CONFIG?.workerUrl || "").replace(/\/+$/, ""),
  get token() {
    const s = JSON.parse(localStorage.getItem("rt_session") || "null");
    return s && s.exp > Date.now() ? s.token : "";
  },
  setSession(token, exp) { localStorage.setItem("rt_session", JSON.stringify({ token, exp })); },
  // 字体令牌不跟着清：它只能用来下载字体，留着让登录页也用 Anthropic Serif（theme.js 里超过 30 天的令牌会自动作废）
  clear() { localStorage.removeItem("rt_session"); },
};

// ---------------------------------------------------------------- api

async function api(path, { method = "GET", body } = {}) {
  if (!cfg.token) { showLogin(); throw new Error("请先登录"); }
  const res = await fetch(cfg.url + path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { cfg.clear(); showLogin(); throw new Error("登录已过期，请重新登录"); }
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

let ingestVersion = 0;
async function ingest(data) {
  const version = ++ingestVersion;
  window.RT_BOOT?.stage("rates");
  await Promise.all([pulseRates.prepare(data), hkdRates.prepare(data)]);
  if (version !== ingestVersion) return;
  window.RT_BOOT?.stage("render");
  state.env = data.env;
  state.txns = data.transactions.map(normTxn);
  state.benefits = data.benefits || [];
  state.trackers = data.trackers || {};
  state.fetchMeta = data.fetch_meta || {};
  state.rewards = { ...EMPTY_REWARDS(), ...(data.rewards || {}) };
  rwSaved = null; rwGood = state.rewards;   // 刚从云端拿到新的一份：下次保存时拿它比对
  state.accounts = {};
  state.items = data.items.map(it => {
    const accounts = it.accounts.map(a => normAccount(window.RT_APPLE?.is(a) ? RT_APPLE.withTerms(a) : a, it));
    for (const a of accounts) state.accounts[a.id] = { ...a, institution: it.institution };
    return { ...it, accounts };
  });
  // Apple Card（CSV 上传）：账单日 / 还款日 / 上期账单按规则现算
  if (window.RT_APPLE) for (const a of Object.values(state.accounts)) if (RT_APPLE.is(a)) a.liability = RT_APPLE.liability(a, state.txns, today());
  tagDetectedCredits();
  $("#fx-warning").hidden = !(pulseRates.estimated || hkdRates.estimated);
  render();
  renderFetchTimes();
}

// 打开页面时（开屏进度条还在）：logo 和卡面图片也等一等（最多 4 秒）再收起开屏，进场动画在收起时播放，
// 不会先看到空白 logo、卡面再一块块冒出来。之后再调用 load()（登录、连接银行后）照旧不等。
async function load() {
  loadFontKey();
  const boot = window.RT_BOOT?.active ? RT_BOOT : null;
  boot?.stage("data");
  await ingest(await api("/api/data"));
  if (boot) {
    const LOGOS = "/api/logos", IMGS = "/api/cardimgs · /api/cardlib";
    boot.stage("extras", [LOGOS, IMGS]);
    const extras = [[LOGOS, loadLogos()], [IMGS, window.RT_CARDS?.loadImages()]]
      .map(([name, p]) => Promise.resolve(p).catch(() => {}).finally(() => boot.tick(name)));
    const all = await Promise.race([Promise.all(extras).then(() => true), new Promise((r) => setTimeout(r, 4000, false))]);
    await boot.done(all);
    animateIn($(".tab.active"));
    return;
  }
  animateIn($(".tab.active"));
  loadLogos();
  window.RT_CARDS?.loadImages();
}

// 非开源字体（Anthropic Sans / Serif、苹方）的下载令牌：每次打开都取一次，换期或第一次登录时 theme.js 换上新的字体 CSS
async function loadFontKey() {
  try { window.RT_THEME?.setFontKey((await api("/api/font-key")).key); } catch { /* 拿不到就先用开源字体 */ }
}

async function loadLogos() {
  try { state.logos = (await api("/api/logos")).logos || {}; renderRewards(); renderAccounts(); }
  catch { /* logo 拿不到时用 favicon / 字母徽章兜底 */ }
}

// 同步：Worker 一次请求同步完所有银行，中间没有进度回报，所以进度条按这台设备最近几次同步的耗时估算：
// 预计时间到时走到约 88%，超时就慢慢逼近 95%；数据回来 → 93%，整理完 → 走满，按钮显示「✓ 已同步」。
// 正在同步时再调用（按钮、刷新流程里定时的那两次）不会重复发请求，直接等这一次的结果（true = 成功）。
const SYNC_MS_KEY = "rt_sync_ms";
const syncExpected = () => { const v = +localStorage.getItem(SYNC_MS_KEY); return v > 500 && v < 120e3 ? v : 9000; };
function syncCurve(t, T) {
  if (t <= T) return 0.03 + 0.85 * (1 - Math.pow(1 - t / T, 2.2));
  return 0.88 + 0.07 * (1 - Math.exp(-(t - T) / (T * 0.8)));
}
let syncing = null;
function sync(opts) {
  if (syncing) return syncing;
  const auto = opts?.auto === true;   // 按钮点击时传进来的是 click 事件，不算自动
  const L = RT_UTIL.L;
  // 第二个候选是空文案：变宽会挤到别的按钮（手机）或让顶部折行时，只显示百分比和 ✓ / ✕
  const lb = { run: [L("同步中", "Syncing"), ""], ok: [L("已同步", "Synced"), ""], bad: [L("同步失败", "Sync failed"), ""] };
  const bar = RT_BTNPROG.run($("#btn-sync"), {
    idle: "同步",
    sizes: [[lb.run, "99%"], [lb.ok, "", "ok"], [lb.bad, "", "bad"]],
  });
  const t0 = performance.now(), T = syncExpected();
  bar.drive(() => ({ p: syncCurve(performance.now() - t0, T), label: lb.run, num: "%" }));
  syncing = (async () => {
    try {
      const data = await api("/api/sync", { method: "POST", body: auto ? { auto: true } : undefined });
      const ms = performance.now() - t0;   // 记下这次的耗时（滑动平均），下次的进度条更准
      try { localStorage.setItem(SYNC_MS_KEY, String(Math.round(0.6 * syncExpected() + 0.4 * ms))); } catch { /* ignore */ }
      bar.set(0.93);
      await ingest(data);
      const errs = state.items.filter((i) => i.error);
      toast(errs.length ? `${errs.length} 个连接需要处理，见「账户」` : auto ? "超过 2 小时未同步，已自动同步" : "已同步");
      bar.finish(lb.ok);
      return true;
    } catch (e) {
      toast(e.message);
      bar.fail(lb.bad);
      return false;
    } finally { syncing = null; }
  })();
  return syncing;
}

// 打开网页（或从后台切回来）时：距上次同步超过 2 小时就马上同步一次。
// 「从银行抓取」由 Worker 每天 06:00（香港时间）定时做，这里不管。时间记在 Worker（KV meta:fetch），所有设备共用。
const AUTO_SYNC_MS = 2 * 3600e3;
function autoSync() {
  if (!cfg.token || !state.fetchMeta) return;
  const last = Date.parse(state.fetchMeta.sync_at || "") || 0;
  if (Date.now() - last > AUTO_SYNC_MS) sync({ auto: true });
}

// 设置「数据」里显示上次同步 / 上次从银行抓取的时间；同步按钮的悬停提示也带上
function renderFetchTimes() {
  const el = $("#fetch-times"), m = state.fetchMeta || {};
  const en = window.RT_I18N?.lang === "en";
  const when = (iso) => {
    const t = Date.parse(iso || "");
    if (!t) return en ? "never" : "尚无记录";
    const d = new Date(t), min = Math.round((Date.now() - t) / 60e3);
    const hm = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const ago = min < 1 ? (en ? "just now" : "刚刚") : min < 60 ? (en ? `${min} min ago` : `${min} 分钟前`)
      : min < 48 * 60 ? (en ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 60)} 小时前`) : "";
    return ago ? (en ? `${hm} (${ago})` : `${hm}（${ago}）`) : hm;
  };
  const by = (b) => ({ manual: en ? "manual" : "手动", auto: en ? "auto" : "自动", cron: en ? "scheduled" : "定时" })[b] || "";
  const line = (label, at, b) => `<div>${label}：${when(at)}${at && by(b) ? ` · ${by(b)}` : ""}</div>`;
  if (el) el.innerHTML = en
    ? line("Last sync", m.sync_at, m.sync_by).replace("：", ": ") + line("Last bank fetch", m.refresh_at, m.refresh_by).replace("：", ": ")
      + "<div>Opening the page syncs if the last sync is over 2 h old; the bank is fetched daily at 06:00 HKT.</div>"
    : line("上次同步", m.sync_at, m.sync_by) + line("上次从银行抓取", m.refresh_at, m.refresh_by)
      + "<div>打开网页时距上次同步超过 2 小时会自动同步；每天香港时间 06:00 自动从银行抓取。</div>";
  const btn = $("#btn-sync");
  if (btn) btn.title = (en ? "Last sync: " : "上次同步：") + when(m.sync_at);
}

// ---------------------------------------------------------------- plaid link

async function connect(itemId = null, { liabilities = false } = {}) {
  try {
    const { link_token } = await api("/api/link-token", { method: "POST", body: { item_id: itemId, add_liabilities: liabilities } });
    sessionStorage.setItem("rt_link", JSON.stringify({ token: link_token, itemId }));
    openLink(link_token, itemId);
  } catch (e) { toast(e.message); }
}

function openLink(token, itemId, receivedRedirectUri) {
  const handler = Plaid.create({
    token,
    receivedRedirectUri,
    onSuccess: async (public_token, metadata) => {
      sessionStorage.removeItem("rt_link");
      try {
        if (!itemId) {
          toast("连接成功，正在保存…");
          await api("/api/exchange", { method: "POST", body: { public_token, institution: metadata.institution } });
        }
        await load();
        toast("连接成功。新连接的交易可能要几分钟后才能同步到");
      } catch (e) { toast(e.message); }
    },
    onExit: (err) => {
      sessionStorage.removeItem("rt_link");
      if (err) toast(err.display_message || err.error_message || "已退出");
    },
  });
  handler.open();
}

// OAuth 银行跳转回来时继续 Link 流程
function resumeOAuth() {
  if (!new URLSearchParams(location.search).has("oauth_state_id")) return false;
  const saved = JSON.parse(sessionStorage.getItem("rt_link") || "null");
  if (!saved) return false;
  openLink(saved.token, saved.itemId, location.href);
  history.replaceState(null, "", location.pathname);
  return true;
}

async function removeItem(itemId, name) {
  if (!confirm(`断开 ${name}？本地存的该银行交易也会删除。`)) return;
  try { await api("/api/items/remove", { method: "POST", body: { item_id: itemId } }); await load(); toast("已断开"); }
  catch (e) { toast(e.message); }
}

// ---------------------------------------------------------------- render

const fmt = (n, cur = "USD") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format(n);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// 卡片显示名：认出（或手动选了）卡型就用卡名，例如 Chase 的「CREDIT CARD」显示成「Freedom Flex」
function cardName(a) {
  if (!a) return "";
  const full = state.accounts[a.id] || a;
  if (full.type === "credit") {
    const pk = productOf(full);
    if (pk && !/_other$/.test(pk)) return R.PRODUCTS[pk].name;
  }
  return full.name;
}
const cardNameMask = (a) => (a ? `${cardName(a)}${a.mask ? "\u00a0··" + a.mask : ""}` : "");
const acctLabel = (a) => (a ? `${a.institution} · ${cardNameMask(a)}` : "未知账户");
const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

function render() {
  const badge = $("#env-badge");
  badge.hidden = state.env !== "sandbox";
  badge.textContent = "SANDBOX";
  state.earn = R.compute(state.txns, state.accounts, state.rewards);
  document.body.classList.toggle("editing", state.editing);
  renderAccountSelects();
  renderRewards();
  renderSettings();
  renderTxns();
  renderBenefits();
  renderAccounts();
  window.RT_ANALYTICS?.render();
  window.RT_CARDS?.enhanceAll();
  window.RT_ACCT?.refresh();
  window.RT_CAL?.refresh();
  window.RT_WEEKLY?.refresh();
  window.RT_SEARCH?.refresh();
}

function renderAccountSelects() {
  const opts = Object.values(state.accounts)
    .map((a) => `<option value="${esc(a.id)}">${esc(acctLabel(a))}</option>`).join("");
  for (const sel of [$("#f-account"), $('#benefit-form [name="account_id"]')]) {
    const keep = sel.value;
    const first = sel.options[0].outerHTML;
    sel.innerHTML = first + opts;
    sel.value = keep;
  }
}

// 交易页：按刷卡日（授权日）归月、分组、排序——Plaid 的 date 是入账日，月底刷的卡会被算到下个月
const txDay = RT_UTIL.txDay;
function filteredTxns({ ignoreCat = false } = {}) {
  const cat = ignoreCat ? "" : state.catFilter;
  const acct = $("#f-account").value;
  const month = $("#f-month").value;
  return state.txns.filter((t) =>
    (!acct || t.account_id === acct) &&
    (!month || txDay(t).startsWith(month)) &&
    (!cat || I.info(t).key === cat)
  ).sort((a, b) => (txDay(a) < txDay(b) ? 1 : txDay(a) > txDay(b) ? -1 : 0));   // 稳定排序：同一天保持原来的顺序
}

// 交易页的月份往前 / 往后翻 n 个月（没选月份时从本月算起）
function stepTxnMonth(n) {
  const el = $("#f-month");
  const [y, m] = (el.value || today().slice(0, 7)).split("-").map(Number);
  const k = y * 12 + (m - 1) + n;
  el.value = `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function renderTxns() {
  const list = filteredTxns();
  // 顶部汇总只算已入账的：处理中的多是预授权（酒店押金、加油、小费前的餐费），金额偏高、还可能撤销
  const done = list.filter((t) => !t.pending), pend = list.length - done.length;
  const out = done.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
  const inn = done.filter((t) => t.amount < 0).reduce((s, t) => s - t.amount, 0);
  $("#summary").innerHTML = `
    <div class="stat"><div class="label">支出</div><div class="value">${fmt(out)}</div></div>
    <div class="stat"><div class="label">退款 / 还款</div><div class="value">${fmt(inn)}</div></div>
    <div class="stat"><div class="label">笔数</div><div class="value">${done.length}</div>${pend ? `<div class="stat-sub" data-i18n-skip title="${esc(RT_UTIL.L("处理中的交易入账后才计入", "Pending transactions are counted once they post"))}">${esc(RT_UTIL.L(`+${pend} 笔处理中`, `+${pend} pending`))}</div>` : ""}</div>`;

  renderCatBar();

  if (!state.items.length) {
    $("#txn-list").innerHTML = `<div class="empty">还没有连接银行。点击右上角「设置」→「连接银行」开始。</div>`;
    return;
  }
  if (!list.length) { $("#txn-list").innerHTML = `<div class="empty">没有符合条件的交易</div>`; return; }

  const groups = new Map();
  for (const t of list) { const k = txDay(t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }

  $("#txn-list").innerHTML = [...groups].map(([date, ts]) => {
    const d = new Date(date + "T00:00:00");
    const dayOut = ts.filter((t) => t.amount > 0 && !t.pending).reduce((s, t) => s + t.amount, 0);
    return `<div class="day">
      <div class="day-head"><span>${d.getMonth() + 1}月${d.getDate()}日 · 周${WEEK[d.getDay()]}</span><span>${dayOut ? "−" + fmt(dayOut) : ""}</span></div>
      ${ts.map(txnRow).join("")}
    </div>`;
  }).join("");
  // 对照表和 Plaid 都没给出域名的商户，后台按名称搜索，找到后再刷新一次列表
  B.searchPending(() => renderTxns());
}

const CHANNELS = {
  "in store": { cls: "store", label: "线下", tip: "In store：在实体店刷卡 / 拍卡",
    icon: '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v10h16V10M3 10l2-6h14l2 6M9 20v-6h6v6"/></svg>' },
  online: { cls: "online", label: "线上", tip: "Online：网购、App 或订阅扣款",
    icon: '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.6 5.6 3.6 9s-1.1 6.4-3.6 9c-2.5-2.6-3.6-5.6-3.6-9s1.1-6.4 3.6-9Z"/></svg>' },
  other: { cls: "other", label: "其他", tip: "Other：无法判断渠道，常见于还款、转账、费用",
    icon: '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><circle cx="6" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18" cy="12" r="1.8"/></svg>' },
};

function txnRow(t) {
  const title = t.merchant || t.name;
  const a = state.accounts[t.account_id];
  const ic = I.info(t);
  const amt = txnAmt(t);
  // 左侧：有品牌 logo 就显示品牌 logo（右下角带类别小圆点），否则显示彩色类别图标
  const srcs = B.srcs(t);
  const brand = srcs.length
    ? `<img class="blogo" src="${esc(srcs[0])}" ${srcs.length > 1 ? `data-fallback="${esc(srcs.slice(1).join(" "))}"` : ""} alt="" loading="lazy"
         referrerpolicy="strict-origin-when-cross-origin" onload="brandLoaded(this)" onerror="brandFail(this)">
       <span class="cat-dot">${I.svg(ic.icon)}</span>`
    : "";
  // 支付渠道（Plaid payment_channel）：in store 线下 / online 线上 / other 其他；待入账整行变灰
  const ch = CHANNELS[t.channel] || null;
  const ignored = window.RT_IGNORE?.match(t, state.editing ? state.draft?.ignore : undefined);
  const tags = `${t.pending ? '<span class="ttag pending" title="Pending：银行已授权、尚未入账，金额和商户名可能还会变">待入账</span>' : ""}` + (window.RT_IGNORE?.tag(t) || "") +
    (ch ? `<span class="ttag ${ch.cls}" title="${ch.tip}">${ch.icon}${ch.label}</span>` : "");
  return `<div class="txn${t.pending ? " is-pending" : ""}${ignored ? " is-ignored" : ""}" data-txn="${esc(t.id)}" tabindex="0" role="button" aria-label="查看 ${esc(title)} 的明细">
    <div class="cat-icon" style="--c:${ic.color}" title="${esc(ic.label)}${t.mcc ? " · MCC " + esc(t.mcc) : ""}">${I.svg(ic.icon)}${brand}</div>
    <div class="txn-main">
      <div class="title"><span class="tname">${esc(title)}</span>${tags ? `<span class="ttags">${tags}</span>` : ""}</div>
      <div class="meta"><span class="cat-name" style="--c:${ic.color}">${esc(ic.label)}</span>${a ? esc(` · ${cardNameMask(a)}`) : ' · <span class="warn" title="这笔交易的账户不在当前账户列表里，点 ⚙ → 重新拉取全部交易">未知账户</span>'}</div>
    </div>
    <div class="right">
      <div class="amt ${t.amount < 0 ? "in" : ""}">${amt}</div>
      ${t.orig_currency ? `<div class="amt-orig">${esc(txnAmt(t, true))}</div>` : ""}
      ${earnCell(t)}
      ${window.RT_IGNORE?.cell(t) || ""}
    </div>
  </div>`;
}

// ---------------------------------------------------------------- benefits

// 权益任务卡片头左边的卡面：一眼认出是哪张卡；「任意卡片」显示一叠卡
const benefitFace = (a) => `<span class="bf-face" aria-hidden="true">${RT_CARDS.face(a || null, "sm")}</span>`;
// 日期 2026-12-31 不在「-」后面断行（窄屏时会断成「2026-12-」「31」）：连字符后加不可见的 U+2060 word joiner
const keepDates = (html) => html.replace(/(\d{4})-(\d{2})-(\d{2})/g, "$1-\u2060$2-\u2060$3");

function benefitProgress(b) {
  const kws = (b.keywords || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const hits = state.txns.filter((t) =>
    (!b.account_id || t.account_id === b.account_id) &&
    t.date >= b.start && t.date <= b.end &&
    (!kws.length || kws.some((k) => `${t.merchant || ""} ${t.name}`.toLowerCase().includes(k)))
  );
  if (b.type === "count") return { value: hits.filter((t) => t.amount > 0).length, hits };
  // 消费金额按净额算：退款会抵扣
  return { value: Math.max(0, hits.reduce((s, t) => s + t.amount, 0)), hits };
}

// 自动任务：信用卡季度轮换类别的额度进度（目前是 Freedom Flex），由积分引擎算出来
function rotationCards(today) {
  const shown = [];
  for (const a of creditAccounts()) {
    const pk = productOf(a);
    const product = R.PRODUCTS[pk];
    if (!product) continue;
    for (const r of product.rules) {
      if (!r.rotation || today > r.to) continue;
      // 下季预告：生效前一个月起就显示（类别、激活开放日、截止日），生效后换成进度卡
      const upcoming = today < r.from;
      if (upcoming && today < RT_UTIL.addDays(r.from, -31)) continue;
      const hit = (state.earn.rotations || []).find((x) => x.account_id === a.id && x.title === r.rotation.title);
      shown.push({ a, product, r, upcoming, used: hit ? hit.used : 0 });
    }
  }
  const mdOf = (s) => `${+s.slice(5, 7)}/${+s.slice(8)}`;
  return shown.map(({ a, product, r, upcoming, used }) => {
    if (upcoming) {
      const act = r.rotation.activateFrom;
      const actTxt = act && today < act ? `${mdOf(act)} 起可激活，${mdOf(r.rotation.activateBy)} 截止` : `可以激活了，${mdOf(r.rotation.activateBy)} 截止`;
      return `<div class="card benefit auto upcoming">
      <div class="benefit-head">
        ${benefitFace(a)}
        <div class="bf-title"><h3>${esc(product.name)} · ${esc(r.rotation.title)}</h3><span class="tag auto-tag next-tag">下季预告</span></div>
        <div class="meta">${esc(cardNameMask(a))} · ${esc(r.from)} 至 ${esc(r.to)} · 合计 ${fmt(r.cap)}</div>
      </div>
      <div class="nums"><span>${mdOf(r.from)} 起生效</span><span class="left">${actTxt}</span></div>
      <ul class="rotation-items">${r.rotation.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    </div>`;
    }
    const pct = Math.min(100, (used / r.cap) * 100);
    const done = used >= r.cap;
    const daysLeft = Math.ceil((new Date(r.to) - new Date(today)) / 864e5);
    const actLeft = Math.ceil((new Date(r.rotation.activateBy) - new Date(today)) / 864e5);
    return `<div class="card benefit auto ${done ? "done" : ""}">
      <div class="benefit-head">
        ${benefitFace(a)}
        <div class="bf-title"><h3>${esc(product.name)} · ${esc(r.rotation.title)}</h3><span class="tag auto-tag">自动</span></div>
        <div class="meta">${esc(cardNameMask(a))} · ${esc(r.from)} 至 ${esc(r.to)}${actLeft >= 0 ? ` · 记得在 ${esc(r.rotation.activateBy)} 前激活` : ""}</div>
      </div>
      <div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>
      <div class="nums"><span>${fmt(used)} / ${fmt(r.cap)}</span><span class="left">${done ? "额度已用满" : `还差 ${fmt(r.cap - used)} · 剩 ${daysLeft} 天`}</span></div>
      <ul class="rotation-items">${r.rotation.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    </div>`;
  }).join("");
}

// 自动任务：Marriott Bonvoy Brilliant 每个自然月 $25 餐饮报销
const DINING_CREDIT = 25;
function brilliantCreditCards(today) {
  const ym = today.slice(0, 7);
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7);
  const monthEnd = `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
  const daysLeft = Math.ceil((new Date(monthEnd) - new Date(today)) / 864e5);
  return creditAccounts().filter((a) => productOf(a) === "bonvoy_brilliant").map((a) => {
    const ts = state.txns.filter((t) => t.account_id === a.id && t.date.startsWith(ym));
    const dining = ts.filter((t) => t.amount > 0 && state.earn.get(t.id)?.cat === "dining");
    const spent = dining.reduce((s, t) => s + t.amount, 0);
    const credited = -ts.filter((t) => R.isBenefitCredit(t) && /dining/i.test(`${t.name} ${t.merchant || ""}`)).reduce((s, t) => s + t.amount, 0);
    const used = Math.min(spent, DINING_CREDIT);
    const pct = (used / DINING_CREDIT) * 100;
    const done = spent >= DINING_CREDIT;
    const status = credited >= DINING_CREDIT - 0.01 ? `已报销 ${fmt(credited)}`
      : done ? (credited > 0 ? `已到账 ${fmt(credited)}，其余等待入账` : "已刷满，等待报销入账（通常几天内）")
      : `还差 ${fmt(DINING_CREDIT - spent)} · 本月剩 ${daysLeft} 天`;
    return `<div class="card benefit auto bonvoy ${credited >= DINING_CREDIT - 0.01 ? "done" : ""}">
      <div class="benefit-head">
        ${benefitFace(a)}
        <div class="bf-title"><h3>Brilliant 每月 $25 餐饮报销 · ${m} 月</h3><span class="tag auto-tag">自动</span></div>
        <div class="meta">${esc(cardNameMask(a))} · 每个自然月用这张卡在餐厅消费，报销最多 $25 · ${ym}-01 至 ${monthEnd}</div>
      </div>
      <div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>
      <div class="nums"><span>${fmt(used)} / ${fmt(DINING_CREDIT)}</span><span class="left">${esc(status)}</span></div>
      ${dining.length ? `<ul class="rotation-items">${dining.slice(0, 5).map((t) => `<li>${+t.date.slice(5, 7)}/${+t.date.slice(8)} ${esc(t.merchant || t.name)} · ${fmt(t.amount)}</li>`).join("")}</ul>`
        : `<p class="hint" style="margin-top:8px">本月还没有用这张卡吃饭，记得刷一次 $25 以上的餐厅消费。</p>`}
    </div>`;
  }).join("");
}

// 自动任务：卡片自带的报销额度（目前是 Sapphire Reserve），额度定义在 rewards.js 的 PRODUCTS[*].credits，
// 用了多少按这张卡上的权益返现入账算；按自然年 / 半年自动换到下一期，不用每年重新设
function creditWindow(period, t0) {
  const y = t0.slice(0, 4);
  if (period === "half") {
    const h1 = t0.slice(5, 7) <= "06";
    return h1 ? { start: `${y}-01-01`, end: `${y}-06-30`, label: `${y} 上半年（1–6 月）` }
      : { start: `${y}-07-01`, end: `${y}-12-31`, label: `${y} 下半年（7–12 月）` };
  }
  return { start: `${y}-01-01`, end: `${y}-12-31`, label: `${y} 全年` };
}

// 额度带 detect 的（入账名认不出是返现，例如 Amex HK 白金卡 Local Dining Credit 记成餐厅名）：载入时按卡认一遍，
// 打上 benefit_credit = 额度 key，之后 isBenefitCredit（分析、周报不算消费）和权益任务都认这个标记
function tagDetectedCredits() {
  for (const a of Object.values(state.accounts)) {
    const defs = R.PRODUCTS[productOf(a)]?.credits?.filter((d) => d.detect);
    if (!defs?.length) continue;
    const ts = state.txns.filter((t) => t.account_id === a.id);
    for (const t of ts) {
      const d = defs.find((x) => x.detect(t, ts));
      if (d) t.benefit_credit = d.key;
    }
  }
}

function cardCreditUsage(a, defs, t0) {
  const defOf = (t) => (t.benefit_credit ? defs.find((d) => d.key === t.benefit_credit)
    : defs.find((d) => d.match?.test(`${t.name || ""} ${t.merchant || ""}`)));
  const posted = state.txns.filter((t) => t.account_id === a.id && R.isBenefitCredit(t))
    .map((t) => ({ t, def: defOf(t) }))
    .filter((x) => x.def);
  return defs.map((d) => {
    const w = creditWindow(d.period, t0);
    const hits = posted.filter((x) => x.def === d && x.t.date >= w.start && x.t.date <= w.end).map((x) => x.t)
      .sort((x, y) => (x.date < y.date ? 1 : -1));
    const total = d.amount * (d.times || 1);
    // 港币额度按港币原额算（state.txns 里已经换成美元，orig_amount 是原币）
    const val = (t) => (d.currency && t.orig_currency === d.currency ? t.orig_amount : t.amount);
    const used = Math.max(0, Math.min(total, -hits.reduce((s, t) => s + val(t), 0)));
    return { d, w, hits, total, used, done: used >= total - 0.01 };
  });
}

function cardCreditCards(t0) {
  const mdOf = (s) => `${+s.slice(5, 7)}/${+s.slice(8)}`;
  return creditAccounts().map((a) => {
    const product = R.PRODUCTS[productOf(a)];
    if (!product?.credits?.length) return "";
    const rows = cardCreditUsage(a, product.credits, t0);
    const allDone = rows.every((r) => r.done);
    const periods = new Set(product.credits.map((d) => d.period));
    const reset = [periods.has("year") && "全年额度 1/1 重置", periods.has("half") && "半年额度 1/1、7/1 重置"].filter(Boolean).join("，");
    return `<div class="card benefit auto credits ${allDone ? "done" : ""}">
      <div class="benefit-head">
        ${benefitFace(a)}
        <div class="bf-title"><h3>${esc(product.name)} 报销额度 · ${t0.slice(0, 4)}</h3><span class="tag auto-tag">自动</span></div>
        <div class="meta">${esc(cardNameMask(a))} · 按这张卡的报销入账自动统计 · ${reset}</div>
      </div>
      <div class="credit-rows n${rows.length}">${rows.map(({ d, w, hits, total, used, done }) => {
        const daysLeft = Math.ceil((new Date(w.end) - new Date(t0)) / 864e5);
        const parts = [];
        if (d.times > 1) parts.push(`${Math.min(hits.length, d.times)} / ${d.times} 次`);
        const cur = d.currency || "USD";
        parts.push(done ? "额度已用满" : `可用 ${fmt(total - used, cur)}`);
        if (!done) parts.push(`剩 ${daysLeft} 天`);
        if (hits.length) parts.push(`最近到账 ${mdOf(hits[0].date)}`);
        if (hits.length && d.detect) parts.push(hits[0].name);   // 入账名就是餐厅名，顺手写上在哪用的
        return `<div class="credit-row ${done ? "done" : ""}">
        <div class="credit-name"><b>${esc(d.name)}</b><span>${esc(w.label)}</span></div>
        <div class="bar"><i style="width:${((used / total) * 100).toFixed(1)}%"></i></div>
        <div class="nums"><span>${fmt(used, cur)} / ${fmt(total, cur)}</span><span class="left">${esc(parts.join(" · "))}</span></div>
        ${d.note ? `<div class="credit-note">${esc(d.note)}</div>` : ""}
      </div>`;
      }).join("")}</div>
    </div>`;
  }).join("");
}

function renderBenefits() {
  const t0 = today();
  const auto = cardCreditCards(t0) + brilliantCreditCards(t0) + rotationCards(t0);
  const list = [...state.benefits].sort((a, b) => a.end.localeCompare(b.end));
  if (!list.length) {
    $("#benefit-list").innerHTML = keepDates(auto) + `<div class="empty">还没有自定义权益任务。例如开卡奖励的消费门槛、每月 Uber / 餐饮 credit。</div>`;
    return;
  }
  $("#benefit-list").innerHTML = keepDates(auto + list.map((b) => {
    const { value } = benefitProgress(b);
    const target = Number(b.target) || 0;
    const pct = target ? Math.min(100, (value / target) * 100) : 0;
    const done = value >= target && target > 0;
    const daysLeft = Math.ceil((new Date(b.end) - new Date(t0)) / 864e5);
    const show = (n) => (b.type === "count" ? `${n} 笔` : fmt(n));
    const a = state.accounts[b.account_id];
    const status = done ? "已完成" : daysLeft < 0 ? "已过期" : `还差 ${show(Math.max(0, target - value))} · 剩 ${daysLeft} 天`;
    return `<div class="card benefit ${done ? "done" : ""}">
      <div class="benefit-head">
        ${benefitFace(a)}
        <div class="bf-title"><h3>${esc(b.name)}</h3><button class="btn small ghost" data-del="${esc(b.id)}">删除</button></div>
        <div class="meta">${esc(a ? acctLabel(a) : "任意卡片")} · ${esc(b.start)} 至 ${esc(b.end)}${b.keywords ? " · 关键词：" + esc(b.keywords) : ""}${b.note ? " · " + esc(b.note) : ""}</div>
      </div>
      <div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>
      <div class="nums"><span>${show(value)} / ${show(target)}</span><span class="left">${status}</span></div>
    </div>`;
  }).join(""));
}

async function saveBenefits(next) {
  const prev = state.benefits;
  state.benefits = next; renderBenefits();
  try { await api("/api/benefits", { method: "PUT", body: { benefits: next } }); }
  catch (e) { state.benefits = prev; renderBenefits(); toast(e.message); }
}

// ---------------------------------------------------------------- accounts

function renderAccounts() {
  const tb = $(".acct-toolbar");
  tb.hidden = !creditAccounts().length;
  if (window.RT_CAL && creditAccounts().length) {
    $("#acct-sum").innerHTML = RT_CAL.tiles();
    const ico = $(".cal-ico b"); if (ico) ico.textContent = new Date().getDate();
  }
  const onboarding = window.RT_APPLE?.onboardHTML() || "";
  if (!state.items.length) { $("#account-list").innerHTML = onboarding || `<div class="empty">还没有连接银行</div>`; return; }
  const items = [...state.items].sort((a, b) => Number(isApple(b)) - Number(isApple(a)));
  $("#account-list").innerHTML = onboarding + items.map((it) => `
    <div class="card${it.source === "manual" ? " manual" : ""}">
      <div class="inst-head">
        <h3 class="with-logo">${instLogo(it.institution)}<span class="inst-name">${esc(it.institution)}</span>${regionTag(it.region)}</h3>
        <div class="inst-actions">
          ${isApple(it) ? `<button class="btn small" data-apple-open>上传 CSV</button>` : ""}
          ${it.source === "manual" ? `<span class="src-tag" title="没有通过 Plaid 连接，交易由脚本或 CSV 导入">非 Plaid</span>` : `
          ${it.error ? `<button class="btn small primary" data-relink="${esc(it.item_id)}">重新连接</button>` : ""}
          ${!it.error && it.liab_status === "consent_required" ? `<button class="btn small" data-liab="${esc(it.item_id)}" title="授权后可自动获取账单日、还款日、最低还款和 APR">授权账单信息</button>` : ""}
          <button class="btn small ghost" data-remove="${esc(it.item_id)}" data-name="${esc(it.institution)}">断开</button>`}
        </div>
      </div>
      ${it.source === "manual" ? `<div class="manual-note">${it.region === "HK" ? HK_FLAG : NOTE_ICO}<span>${manualNote(it)}</span></div>` : ""}
      ${it.error ? `<div class="err">${esc(it.error.code)}：${esc(it.error.message)}</div>` : ""}
      ${it.accounts.map((a) => {
        const name = cardName(a);
        const sub = name !== a.name ? a.name : (a.official_name || a.subtype || "");
        return `
        <div class="acct${["credit", "depository", "investment"].includes(a.type) ? " has-face" : ""}" data-acct="${esc(a.id)}" tabindex="0" role="button" aria-label="查看 ${esc(name)} 的账户详情">
          ${["credit", "depository", "investment"].includes(a.type) ? `<span class="acct-face">${RT_CARDS.face(state.accounts[a.id] || a, "sm")}</span>` : ""}
          <div class="acct-info"><div class="acct-name">${esc(name)}${a.mask ? `&nbsp;<span class="mask">··${esc(a.mask)}</span>` : ""}</div><div class="meta">${esc(sub)}</div>${dueChip(state.accounts[a.id] || a)}</div>
          <div class="acct-amt">
            <div>${a.balance_current != null ? esc(balanceText(a)) : "—"}</div>
            ${usdLine(a, a.balance_current)}
            <div class="meta">${a.limit ? "额度 " + esc(moneyText(a.limit, a, true)) : ""}${a.limit && a.orig_currency ? `<span class="orig"> · ${esc(fmt(a.limit))}</span>` : ""}</div>
          </div>
          ${a.type === "credit" && a.limit ? limitBar(a) : ""}
        </div>`;
      }).join("")}
      <div class="hint" style="margin-top:8px">${it.source === "manual" ? "上次导入" : "上次同步"}：${it.last_synced ? new Date(it.last_synced).toLocaleString(RT_UTIL.LOC()) : "尚未同步"}</div>
    </div>`).join("");
}

// 按类别的支出分布：一条彩色比例条 + 可点击筛选的类别标签
function renderCatBar() {
  const sums = new Map();
  for (const t of filteredTxns({ ignoreCat: true })) {
    if (t.amount <= 0 || t.pending) continue;   // 和顶部汇总一样，处理中的不算
    const ic = I.info(t);
    if (["payment", "fee", "income", "benefit", "annual_fee"].includes(ic.key)) continue;
    const s = sums.get(ic.key) || { ...ic, total: 0 };
    s.total += t.amount; sums.set(ic.key, s);
  }
  const list = [...sums.values()].sort((a, b) => b.total - a.total);
  const total = list.reduce((s, x) => s + x.total, 0);
  const el = $("#cat-bar");
  if (!total) { el.innerHTML = ""; return; }
  el.innerHTML = `
    <div class="cat-stack">${list.map((c) =>
      `<i style="--c:${c.color};flex:${c.total}" title="${esc(c.label)} ${fmt(c.total)}"></i>`).join("")}</div>
    <div class="cat-chips">${(state.catAll ? list : list.filter((c, i) => i < 8 || c.key === state.catFilter)).map((c) => `
      <button class="cat-chip ${state.catFilter === c.key ? "on" : ""}" data-cat="${c.key}" style="--c:${c.color}">
        <span class="dot">${I.svg(c.icon)}</span>${esc(c.label)}<b>${fmt(c.total)}</b><small>${Math.round(c.total / total * 100)}%</small>
      </button>`).join("")}
      ${list.length > 8 ? `<button class="cat-chip clear" data-more="1">${state.catAll ? "收起" : `更多 ${list.length - 8} 类`}</button>` : ""}
      ${state.catFilter ? `<button class="cat-chip clear" data-cat="">清除筛选 ✕</button>` : ""}
    </div>`;
}

// ---------------------------------------------------------------- rewards

const today = RT_UTIL.todayLocal;   // 本地日期（香港早上 8 点前按 UTC 算会差一天）
const creditAccounts = () => Object.values(state.accounts).filter((a) => a.type === "credit");
const productOf = (a) => (Object.hasOwn(state.rewards.cards, a.id) ? state.rewards.cards[a.id] || null : R.guessProduct(a));
const unitWord = (prog) => (R.PROGRAMS[prog].unit === "cash" ? "" : " 点");
const fmtBal = (v, prog) => R.fmtEarned(v, R.PROGRAMS[prog].unit) + unitWord(prog);

// logo：优先用 Plaid 返回的机构 logo，其次银行官网 favicon，最后是品牌色字母徽章
function logoSources(issuer, domain) {
  const hit = state.logos[issuer]?.logo || Object.entries(state.logos).find(([name, v]) => R.issuerOf(name) === issuer && v.logo)?.[1].logo;
  const list = [];
  // Brandfetch 高清图标优先：徽章最大 48px，3 倍屏要 144px；这几家原图最大约 400px，直接要 400，图很小（几 KB）
  const bf = domain && B.domainUrl(domain, 400);
  if (bf) list.push(bf);
  if (hit) list.push(`data:image/png;base64,${hit}`);
  if (domain) list.push(`https://www.google.com/s2/favicons?domain=${domain}&sz=256`);
  return list;
}

// Brandfetch 给这几家的图标本身就是满版的品牌色方块：不留白边、不垫白底，铺满徽章。
// 换成备用来源（Plaid / favicon）时 logoFail 会去掉 full，恢复留白。
const FULL_BLEED = new Set(["Chase", "American Express", "Citi"]);

function logoHTML(issuer, domain, color, letter, cls) {
  const [src, ...rest] = logoSources(issuer, domain);
  if (src && FULL_BLEED.has(issuer) && src.startsWith("https://cdn.brandfetch.io/")) cls += " full";
  const img = src
    ? `<img src="${esc(src)}" alt="${esc(issuer)}" ${rest.length ? `data-fallback="${esc(rest.join(" "))}"` : ""} referrerpolicy="strict-origin-when-cross-origin" onerror="logoFail(this)">`
    : "";
  return `<span class="${cls}" style="--brand:${esc(color || "#8a8276")}">${img}<i>${esc(letter)}</i></span>`;
}

window.logoFail = (img) => {
  const [next, ...rest] = (img.dataset.fallback || "").split(" ").filter(Boolean);
  img.parentElement?.classList.remove("full");
  if (!next) return img.remove();
  if (rest.length) img.dataset.fallback = rest.join(" "); else delete img.dataset.fallback;
  img.src = next;
};

function programLogo(key, cls = "plogo") {
  const p = R.PROGRAMS[key];
  return logoHTML(p.issuer, p.domain, p.color, p.issuer[0], cls);
}

function instLogo(institution) {
  const issuer = R.issuerOf(institution);
  const prog = Object.values(R.PROGRAMS).find((p) => p.issuer === issuer);
  const color = state.logos[institution]?.color || prog?.color;
  let domain = prog?.domain;
  if (/\bschwab\b/i.test(institution)) domain = "schwab.com";
  if (/\bhsbc\b|汇丰|滙豐|匯豐/i.test(institution)) {
    return '<span class="ilogo ilogo-hsbc"><img src="hsbc-logo.png" alt=""></span>';
  }
  return logoHTML(issuer || institution, domain, color, String(institution || "?")[0], "ilogo");
}

function earnCell(t) {
  const e = state.earn.get(t.id);
  if (!e) return "";
  const prog = R.PROGRAMS[e.program];
  if (state.editing && e.cat !== "none") {
    const v = state.draft.rates[t.id] ?? Math.round(e.rate * 100) / 100;
    return `<label class="rate-edit" title="${esc(e.source)}">
      <input type="number" step="0.5" min="0" inputmode="decimal" data-rate="${esc(t.id)}" value="${esc(v)}">
      <span>${prog.unit === "cash" ? "%" : "x"}</span>
    </label>`;
  }
  if (e.cat === "none" || !e.earned) return "";
  const amt = R.fmtEarned(e.earned, prog.unit);
  return `<div class="earn" style="--brand:${prog.color}" title="${esc(e.source)}">
    ${e.earned > 0 ? "+" : ""}${amt}${prog.unit === "cash" ? "" : " " + prog.short}<span>${R.fmtRate(e.rate, prog.unit)}</span>
  </div>`;
}

// Amex HK Tracker 脚本推来的季度加赏汇总（记账本自己不重算，完全以脚本结果为准）
function renderHkTracker() {
  const el = $("#hk-tracker");
  if (!el) return;
  const qs = state.trackers?.amex_hk?.quarters || {};
  const keys = Object.keys(qs).sort();
  if (!keys.length) { el.innerHTML = ""; return; }
  const t0 = today(), curM = t0.slice(0, 7), curQ = `${t0.slice(0, 4)}-Q${Math.ceil(+t0.slice(5, 7) / 3)}`;
  const q = qs[curQ] || qs[keys[keys.length - 1]];
  const isCur = q.quarter === curQ;
  const pts = (n) => Math.round(n).toLocaleString("en-US");
  const hk = (n) => `HK$${Math.round(n).toLocaleString("en-US")}`;
  const when = new Date(q.pushed_at).toLocaleString(RT_UTIL.LOC(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  const NAMES = { platinum: "Platinum", explorer: "Explorer" };
  const cards = ["platinum", "explorer"].filter((k) => q.cards[k]).map((k) => {
    const c = q.cards[k], cats = Object.values(c.categories);
    const qPts = cats.reduce((s, x) => s + q.months.reduce((s2, m) => s2 + (x.monthly[m]?.points || 0), 0), 0);
    const mPts = isCur ? cats.reduce((s, x) => s + (x.monthly[curM]?.points || 0), 0) : null;
    const missing = q.months.filter((m) => m <= curM && !c.scanned[m]);
    const acct = Object.values(state.accounts).find((a) => a.source === "manual" && c.tail && String(a.mask || "").endsWith(c.tail.slice(-4)));
    const rows = cats.map((x) => {
      const pct = x.cap ? Math.max(0, Math.min(100, (x.spend / x.cap) * 100)) : 0;
      const full = x.cap && x.spend >= x.cap;
      return `<div class="hkt-row">
        <div class="hkt-rhead"><span>${esc(x.label)}${x.period === "month" ? `<small>按月</small>` : ""}</span><b>${hk(x.spend)}${x.cap ? `<small> / ${hk(x.cap)}</small>` : ""}</b></div>
        ${x.cap ? `<div class="bar hkt-bar${full ? " full" : ""}"><i style="width:${pct.toFixed(1)}%"></i></div>` : ""}
        <div class="hkt-rfoot"><span>${x.cap ? (full ? "已满" : `尚余 ${hk(x.cap - x.spend)}`) : "无上限资料"}</span><span>${pts(x.points)} 分 · ${x.count} 笔${x.unknown ? `<em> · 有未识别记录</em>` : ""}</span></div>
        ${x.note ? `<div class="hkt-note">${esc(x.note)}</div>` : ""}
      </div>`;
    }).join("");
    return `<div class="card hkt-card">
      <div class="hkt-head">
        ${acct ? `<span class="hkt-face">${RT_CARDS.face(acct, "sm")}</span>` : ""}
        <div class="hkt-title"><h3>${NAMES[k]}</h3><span class="meta">American Express HK${c.tail ? `\u00a0··${esc(c.tail)}` : ""}</span></div>
        <div class="hkt-nums">
          ${mPts != null ? `<div><small>本月加赏</small><b>${pts(mPts)}<i>分</i></b></div>` : ""}
          <div><small>本季加赏</small><b>${pts(qPts)}<i>分</i></b></div>
        </div>
      </div>
      ${rows}
      ${missing.length ? `<div class="hkt-note warn">${missing.map((m) => `${+m.slice(5)} 月`).join("、")}还没扫描，数字可能不全</div>` : ""}
    </div>`;
  }).join("");
  el.innerHTML = `<h3 class="section-title">Amex HK 加赏进度 · ${esc(q.quarter.replace("-", " "))}<span class="hkt-src">来自 Amex HK Tracker 脚本 · 更新于 ${esc(when)}${isCur ? "" : " · 不是本季度"}</span></h3>
    <div class="hkt-grid">${cards}</div>`;
}

function renderRewards() {
  renderHkTracker();
  const month = $("#r-month").value;
  const editing = state.editing;
  const balances = state.rewards.balances || {};

  // 汇总：每个积分计划 / 每张卡
  const progs = {};
  const cards = {};
  for (const a of creditAccounts()) {
    const pk = productOf(a);
    if (!pk || R.PRODUCTS[pk].noEarn) continue;   // 香港卡：积分不在本站估算
    const prog = R.PRODUCTS[pk].program;
    progs[prog] = progs[prog] || { month: 0, posted: 0, pending: 0, next: null };
    const nc = nextClosing(a.id, today());
    if (!progs[prog].next || nc < progs[prog].next) progs[prog].next = nc;
    cards[a.id] = { a, pk, prog, spend: 0, earned: 0, cats: {} };
  }
  for (const t of state.txns) {
    const e = state.earn.get(t.id);
    if (!e || e.cat === "none") continue;
    // 账单周期：本期（上次账单日之后）= Pending；录入余额之后结算过的周期 = 已入账，加进 Balance
    const g = progs[e.program];
    if (g) {
      const closedAt = lastClosing(t.account_id, today());
      if (t.date > closedAt) g.pending += e.earned;
      else {
        const upd = balances[e.program]?.updated;
        if (upd && t.date > lastClosing(t.account_id, upd)) g.posted += e.earned;
      }
    }
    if (!t.date.startsWith(month)) continue;
    progs[e.program].month += e.earned;
    const c = cards[t.account_id];
    if (!c) continue;
    c.spend += t.amount; c.earned += e.earned;
    const label = R.catLabel(e.cat);
    c.cats[label] = (c.cats[label] || 0) + e.earned;
  }

  // 只显示有关联卡片的积分计划
  const keys = Object.keys(R.PROGRAMS).filter((k) => progs[k]);
  const [y, m] = month.split("-");
  $("#r-note").textContent = `Pending = 本期账单（上次账单日之后）的估算积分，过了账单日自动加进 Balance · 以银行账单为准`;

  const unknown = creditAccounts().filter((a) => /_other$/.test(productOf(a) || ""));
  $("#r-unknown").innerHTML = unknown.length ? `<div class="unknown-bar">
      <b>${unknown.length} 张卡没认出卡型</b>，暂按 1x 计算。银行给的账户名太笼统时需要手动选一下：
      ${unknown.map((a) => `<label class="unknown-row"><span>${esc(a.institution)} · ${esc(a.name)}${a.mask ? "\u00a0··" + esc(a.mask) : ""}</span>
        <select data-map="${esc(a.id)}" aria-label="卡型"><option value="">不计积分</option>${productOptions(productOf(a))}</select></label>`).join("")}
    </div>` : "";

  $("#program-list").innerHTML = !keys.length ? `<div class="empty">连接信用卡后，这里会按积分计划汇总。</div>` : keys.map((k) => {
    const p = R.PROGRAMS[k], g = progs[k], b = balances[k];
    const unitTxt = p.unit === "cash" ? "" : "点";
    const balView = editing
      ? `<label class="bal-edit"><span>${p.unit === "cash" ? "$" : ""}</span><input type="number" step="${p.unit === "cash" ? "0.01" : "1"}" min="0" inputmode="decimal" data-bal="${k}" value="${esc(state.draft.balances[k] ?? b?.value ?? "")}" placeholder="输入总积分"><span>${unitTxt}</span></label>`
      : b
        ? `<div class="pbal">${esc(R.fmtEarned(b.value + (g?.posted || 0), p.unit))}<small>${unitWord(k)}</small></div>`
        : `<div class="pbal empty-bal">—<small>点 ⚙ →「更新」录入</small></div>`;
    const posted = g?.posted || 0;
    const metaLine = editing
      ? "保存后记为今天的余额（填银行显示的已入账积分）"
      : b
        ? `<span class="nw">${esc(b.updated)} 录入 ${esc(fmtBal(b.value, k))}</span>${posted ? ` · <span class="nw">之后已结算 +${esc(fmtBal(posted, k))}</span>` : ""}`
        : "&nbsp;";
    return `<article class="program" style="--brand:${p.color}">
      <header>${programLogo(k)}<div><div class="pname">${esc(p.name)}</div><div class="pissuer">${esc(p.issuer)}</div></div></header>
      <div class="plabel">Balance · 总积分</div>
      ${balView}
      <div class="pmeta">${metaLine}</div>
      <div class="pmonth">
        <span>Pending${g?.next ? ` · ${Number(g.next.slice(5, 7))}/${Number(g.next.slice(8))} 结算` : ""}</span>
        ${g ? `<b>${g.pending >= 0 ? "+" : ""}${esc(fmtBal(g.pending, k))}</b>` : `<em>未关联卡片</em>`}
      </div>
    </article>`;
  }).join("");
  updateScrollButtons();
  const groups = [...new Set(keys.map(earningsGroup))];
  renderPointsPeriods(groups);
  renderPointsDrill(groups);

  // 只列本月有积分入账的卡（退款冲减成负数也算）；没有入账的卡不占位置
  const rows = Object.values(cards).filter((c) => Math.abs(c.earned) >= 0.005)
    .sort((x, y) => y.earned - x.earned || y.spend - x.spend);
  $("#card-earn").innerHTML = rows.length ? `<div class="card earn-table">${rows.map((c) => {
    const p = R.PROGRAMS[c.prog];
    const eff = c.spend > 0 ? (c.earned / c.spend) * (p.unit === "cash" ? 100 : 1) : 0;
    const chips = Object.entries(c.cats).sort((a, b) => b[1] - a[1]).slice(0, 4)
      .map(([n, v]) => `<span class="chip">${esc(n)} ${esc(R.fmtEarned(v, p.unit))}</span>`).join("");
    return `<div class="earn-row">
      <button class="row-face" data-face-acct="${esc(c.a.id)}" title="更换卡面">${RT_CARDS.face(c.a, "xs")}</button>
      <div class="er-main">
        <div class="er-title">${esc(R.PRODUCTS[c.pk].name)}${/_other$/.test(c.pk) ? '<span class="tag warn-tag">未识别卡型</span>' : ""}<span class="meta er-inst"><span class="er-sep"> · </span>${esc(c.a.institution)}${c.a.mask ? "\u00a0··" + esc(c.a.mask) : ""}</span></div>
        <div class="chips">${chips || '<span class="meta">本月暂无消费</span>'}</div>
      </div>
      <div class="er-num">
        <div><b>${c.earned >= 0 ? "+" : ""}${esc(fmtBal(c.earned, c.prog))}</b></div>
        <div class="meta">消费 ${fmt(c.spend)}${c.spend > 0 ? ` · 平均 ${esc(R.fmtRate(eff, p.unit))}` : ""}</div>
      </div>
    </div>`;
  }).join("")}</div>` : `<div class="empty">本月还没有积分入账</div>`;
}

function productOptions(sel) {
  const groups = {};
  for (const [k, p] of Object.entries(R.PRODUCTS)) (groups[p.issuer] = groups[p.issuer] || []).push([k, p]);
  return Object.entries(groups).map(([iss, list]) =>
    `<optgroup label="${esc(iss)}">${list.map(([k, p]) =>
      `<option value="${k}" ${k === sel ? "selected" : ""}>${esc(p.name)} · ${esc(R.PROGRAMS[p.program].short)}</option>`).join("")}</optgroup>`).join("");
}

function updateScrollButtons() {
  const el = $("#program-list");
  const max = el.scrollWidth - el.clientWidth;
  $("#p-prev").disabled = el.scrollLeft <= 2;
  $("#p-next").disabled = el.scrollLeft >= max - 2;
  $(".program-scroller").classList.toggle("scrollable", max > 2);
}

// ---------------------------------------------------------------- 积分进账：今日 / 本周 / 本月 / 本季 / 本年
const pointsUI = { prog: null, node: { lv: "year", k: String(new Date().getFullYear()) } };

function periodStarts(t0) {
  const { addDays, dow, pad } = RT_UTIL;
  const q = Math.floor((+t0.slice(5, 7) - 1) / 3) * 3;
  return [
    ["今日", t0], ["本周", addDays(t0, -dow(t0))], ["本月", `${t0.slice(0, 7)}-01`],
    ["本季", `${t0.slice(0, 4)}-${pad(q + 1)}-01`], ["本年", `${t0.slice(0, 4)}-01-01`],
  ];
}

const cashBackGroup = { name: "Cash Back", unit: "cash", color: "#00AEEF" };
const earningsGroup = (program) => R.PROGRAMS[program].unit === "cash" ? "cash_back" : program;
const earningsGroupInfo = (key) => key === "cash_back" ? cashBackGroup : R.PROGRAMS[key];

function renderPointsPeriods(keys) {
  const el = $("#points-periods");
  if (!keys.length) { el.innerHTML = ""; return; }
  const t0 = today(), starts = periodStarts(t0);
  const sums = Object.fromEntries(keys.map((k) => [k, starts.map(() => 0)]));
  for (const t of state.txns) {
    const e = state.earn.get(t.id);
    if (!e || e.cat === "none" || t.date > t0) continue;
    const row = sums[earningsGroup(e.program)];
    if (row) starts.forEach(([, s], i) => { if (t.date >= s) row[i] += e.earned; });
  }
  el.innerHTML = `<div class="card period-table"><table>
    <thead><tr><th></th>${starts.map(([l, s]) => `<th>${l}<small>${l === "今日" ? `${+s.slice(5, 7)}/${+s.slice(8)}` : `${+s.slice(5, 7)}/${+s.slice(8)} 起`}</small></th>`).join("")}</tr></thead>
    <tbody>${keys.map((k) => {
      const p = earningsGroupInfo(k);
      const logo = k === "cash_back" ? `<span class="plogo xs" style="--brand:${p.color}"><i>$</i></span>` : programLogo(k, "plogo xs");
      return `<tr><th>${logo}<span>${esc(p.name)}</span></th>${sums[k].map((v, i) =>
        `<td class="${v ? "" : "zero"}" data-label="${starts[i][0]}">${v ? (v > 0 ? "+" : "") + esc(R.fmtEarned(v, p.unit)) : "—"}</td>`).join("")}</tr>`;
    }).join("")}</tbody>
  </table><p class="hint">按交易日期统计的估算积分（含 Pending），以银行账单为准</p></div>`;
}

function renderPointsDrill(keys) {
  const wrap = $(".points-drill");
  if (!keys.length) { wrap.hidden = true; return; }
  wrap.hidden = false;
  if (!keys.includes(pointsUI.prog)) pointsUI.prog = keys[0];
  $("#points-prog").innerHTML = keys.map((k) => `<button data-points-prog="${k}" class="${k === pointsUI.prog ? "on" : ""}">${esc(earningsGroupInfo(k).name)}</button>`).join("");
  const k = pointsUI.prog, p = earningsGroupInfo(k);
  const entries = [];
  for (const t of state.txns) {
    const e = state.earn.get(t.id);
    if (e && e.cat !== "none" && earningsGroup(e.program) === k) entries.push({ date: t.date, s: k, v: e.earned });
  }
  const fmtP = (v) => R.fmtEarned(v, p.unit) + (p.unit === "cash" ? "" : " 点");
  const shortP = (v) => (p.unit === "cash" ? `$${Math.round(v)}` : Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : String(Math.round(v)));
  $("#points-drill").innerHTML = RT_DRILL.chart({
    id: "pts", node: pointsUI.node, entries, fmt: fmtP, short: shortP,
    series: [{ id: k, label: p.name, color: p.color }],
  });
  RT_DRILL.bind($(".points-drill"), "pts", (n) => { pointsUI.node = n; renderPointsDrill(keys); });
}

function renderSettings() {
  const accts = creditAccounts();
  $("#card-map").innerHTML = accts.length ? accts.map((a) => `
    <label class="map-row">
      <span class="map-title"><button type="button" class="row-face" data-face-acct="${esc(a.id)}" title="更换卡面">${RT_CARDS.face(a, "xs")}</button>${esc(a.institution)} · ${esc(cardNameMask(a))}${cardName(a) !== a.name ? `（${esc(a.name)}）` : ""}</span>
      <span class="map-controls">
        <select data-map="${esc(a.id)}" aria-label="卡型"><option value="">不计积分</option>${productOptions(productOf(a))}</select>
      </span>
    </label>`).join("") : `<p class="hint">还没有信用卡账户</p>`;

  const rules = [];
  for (const [acct, map] of Object.entries(state.rewards.rules || {})) {
    for (const [key, rate] of Object.entries(map)) rules.push({ acct, key, rate });
  }
  $("#rule-list").innerHTML = rules.length ? rules.map((r) => {
    const a = state.accounts[r.acct];
    const pk = a && productOf(a);
    const unit = pk ? R.PROGRAMS[R.PRODUCTS[pk].program].unit : "pts";
    return `<div class="rule-row">
      <span>${esc(a ? cardNameMask(a) : "已断开的卡")} · ${esc(R.ruleKeyLabel(r.key))}</span>
      <b>${esc(R.fmtRate(r.rate, unit))}</b>
      <button class="btn small ghost" data-unrule="${esc(r.acct)}|${esc(r.key)}">删除</button>
    </div>`;
  }).join("") : `<p class="hint">还没有。编辑模式下改过的倍数会出现在这里。</p>`;
  const il = $("#ignore-list");
  if (il && window.RT_IGNORE) il.innerHTML = RT_IGNORE.settingsList();
  const ll = $("#logolib-sum");
  if (ll && window.RT_LOGOLIB) ll.innerHTML = RT_LOGOLIB.settingsHTML();
}

// 写积分设置：免费版 Cloudflare KV 每天只能写 1,000 次，所以
// ① 内容和上次存好的一样就不发；② 前一次还在路上时，后面连着的几次合并成一次，只发最新那份。
const rwPack = (r) => JSON.stringify(window.RT_BRANDS?.pack ? RT_BRANDS.pack(r) : r);
let rwSaved = null, rwBusy = false, rwNext = null;
let rwGood = null;   // 云端确定存好了的那份（state.rewards 对象）；保存失败时退回到它
function putRewards(text) {
  return new Promise((res, rej) => {
    if (rwNext) { rwNext.text = text; rwNext.waiters.push({ res, rej }); }
    else rwNext = { text, waiters: [{ res, rej }] };
    if (!rwBusy) rwDrain();
  });
}
async function rwDrain() {
  rwBusy = true;
  await new Promise((r) => setTimeout(r, 250));   // 稍等一下，连点几次只写一次
  while (rwNext) {
    const { text, waiters } = rwNext; rwNext = null;
    try {
      if (text !== rwSaved) { await api("/api/rewards", { method: "PUT", body: { rewards: JSON.parse(text) } }); rwSaved = text; }
      waiters.forEach((w) => w.res());
    } catch (e) { waiters.forEach((w) => w.rej(e)); }
  }
  rwBusy = false;
}

async function saveRewards(next, okMsg) {
  const prev = state.rewards;
  if (rwSaved === null && prev) rwSaved = rwPack(prev);   // 页面载入时的那份就是云端现有的
  state.rewards = next; render();
  try { await putRewards(rwPack(next)); rwGood = next; if (okMsg) toast(okMsg); return true; }
  catch (e) {
    state.rewards = rwGood || prev; render();
    // 旧版 Worker 把商户 logo 图片和积分设置放在一起，有 200KB 上限；新版分开存
    // Cloudflare 免费版 KV 每天 1,000 次写入，用完后到 UTC 零点（香港时间早上 8 点）才恢复
    toast(/rewards too large/.test(e.message) ? RT_UTIL.L("云端存不下更多 logo 图片了：部署新版 Worker 后图片会分开存", "No room for more logo images: deploy the new Worker so images are stored separately")
      : /limit exceeded|too many requests|\b429\b/i.test(e.message) ? RT_UTIL.L("Cloudflare 今天的免费写入次数用完了，香港时间早上 8 点后再保存", "Cloudflare's free daily write quota is used up. Try again after 00:00 UTC.")
      : e.message);
    return false;
  }
}

function setEditing(on) {
  state.editing = on;
  // ignore：「不计入分析」规则的草稿，保存时整体写回
  state.draft = on ? { rates: {}, balances: {}, ignore: structuredClone(state.rewards.ignore || { ids: {}, names: [] }) } : null;
  $("#editbar").hidden = !on;
  $("#btn-edit").textContent = on ? "保存" : "更新";
  render();
}

async function saveEdit() {
  const next = structuredClone(state.rewards);
  let changed = 0;
  for (const [tid, raw] of Object.entries(state.draft.rates)) {
    if (raw === "") continue;
    const v = Number(raw), e = state.earn.get(tid), t = state.txns.find((x) => x.id === tid);
    if (!e || !t || !Number.isFinite(v) || v < 0 || Math.abs(v - e.rate) < 1e-9) continue;
    (next.rules[t.account_id] = next.rules[t.account_id] || {})[e.key] = v;
    changed++;
  }
  let bal = 0;
  for (const [k, raw] of Object.entries(state.draft.balances)) {
    if (raw === "") { if (next.balances[k]) { delete next.balances[k]; bal++; } continue; }
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0) continue;
    if (next.balances[k]?.value === v) continue;
    next.balances[k] = { value: v, updated: today() };
    bal++;
  }
  const ign = JSON.stringify(state.draft.ignore) !== JSON.stringify(state.rewards.ignore || { ids: {}, names: [] });
  if (ign) next.ignore = state.draft.ignore;
  state.editing = false; state.draft = null;
  $("#editbar").hidden = true; $("#btn-edit").textContent = "更新";
  if (!changed && !bal && !ign) { render(); return toast("没有改动"); }
  const parts = [];
  if (changed) parts.push(`${changed} 条倍数已记住`);
  if (bal) parts.push(`${bal} 个余额已更新`);
  if (ign) parts.push("不计入分析的设置已更新");
  await saveRewards(next, `已保存：${parts.join("，")}`);
}

// 让 Plaid 马上去银行抓数据，然后分两次自动同步（银行慢的话第二次能补上）。
// 按钮变成进度条，按真实时间走：请求 → 等银行（第 45 秒先同步一次）→ 第 2 分钟最后同步 → 「✓ 已刷新」。
// 时间按墙上时钟算：页面在后台被暂停、回来时定时器晚到，也会马上补上该做的同步。
const REFRESH_FIRST_MS = 45000, REFRESH_TOTAL_MS = 120000;
let refreshing = false;
async function refreshFromBank() {
  if (refreshing) return;
  refreshing = true;
  const L = RT_UTIL.L;
  // 文案给几个候选（长 → 短）：手机上按钮宽度由布局决定，挑放得下的最长那个
  const lb = {
    req: L("请求中", ["Requesting", "Request"]),
    wait: L(["银行刷新中", "刷新中", ""], ["Refreshing", "Refresh", ""]),
    fin: L(["收尾同步", "同步中"], ["Finishing", "Syncing"]),
    ok: L("已刷新", ["Refreshed", "Done"]),
    bad: L(["刷新失败", "失败"], ["Refresh failed", "Failed"]),
    syncBad: L(["同步失败", "失败"], ["Sync failed", "Failed"]),
  };
  const bar = RT_BTNPROG.run($("#btn-refresh"), {
    idle: "立刻从银行刷新", variant: "primary",
    sizes: [[lb.req], [lb.wait, "1:58"], [lb.fin], [lb.ok, "", "ok"], [lb.bad, "", "bad"], [lb.syncBad, "", "bad"]],
  });
  const t0 = Date.now();
  let phase = "request", tReq = 0, tFinal = 0;
  const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  bar.drive(() => {
    const t = Date.now() - t0;
    if (phase === "request") return { p: 0.05 * (1 - Math.exp(-t / 700)), label: lb.req, num: "" };
    if (phase === "wait") return { p: 0.05 + 0.9 * Math.min(1, (t - tReq) / Math.max(1, REFRESH_TOTAL_MS - tReq)), label: lb.wait, num: clock(REFRESH_TOTAL_MS - t) };
    return { p: 0.95 + 0.04 * (1 - Math.exp(-(Date.now() - tFinal) / 4000)), label: lb.fin, num: "" };
  });
  const until = (ms) => new Promise((res) => {
    const check = () => { if (Date.now() - t0 >= ms) { document.removeEventListener("visibilitychange", check); res(); } else setTimeout(check, Math.min(1000, ms - (Date.now() - t0))); };
    document.addEventListener("visibilitychange", check);
    check();
  });
  try {
    let results;
    try { ({ results } = await api("/api/refresh", { method: "POST" })); }
    catch (e) { toast(e.message); bar.fail(lb.bad); return; }
    const bad = results.filter((r) => !r.ok);
    if (!results.length || bad.length === results.length) {   // 一家都没请求成功：不用再等两分钟
      toast(bad.length ? `${bad.map((r) => r.institution).join("、")} 刷新失败：${bad[0].error}` : "没有可以刷新的银行连接");
      bar.fail(lb.bad);
      return;
    }
    toast(bad.length ? `${bad.map((r) => r.institution).join("、")} 刷新失败：${bad[0].error}` : "已请求刷新，约 1 分钟后自动同步");
    tReq = Date.now() - t0; phase = "wait";
    until(REFRESH_FIRST_MS).then(() => sync());
    await until(REFRESH_TOTAL_MS);
    phase = "final"; tFinal = Date.now();
    if (await sync()) bar.finish(lb.ok);
    else bar.fail(lb.syncBad);
  } finally { refreshing = false; }
}

async function resync() {
  const btn = $("#btn-resync");
  if (!confirm("重新拉取所有银行的全部交易？需要一点时间。")) return;
  btn.disabled = true; btn.textContent = "拉取中…";
  try { await ingest(await api("/api/resync", { method: "POST" })); toast("已重新拉取全部交易"); }
  catch (e) { toast(e.message); }
  finally { btn.disabled = false; btn.textContent = "重新拉取全部交易"; }
}

// 设置面板：先去掉 hidden 再加 .open，让 CSS 做"拉下"过渡；关闭时等过渡结束再隐藏
let settingsTimer;
const settingsOpen = () => $("#settings").classList.contains("open");
function toggleSettings(open) {
  const panel = $("#settings"), btn = $("#btn-settings");
  const show = open ?? !settingsOpen();
  if (show === settingsOpen()) return;
  clearTimeout(settingsTimer);
  btn.setAttribute("aria-expanded", String(show));
  if (show) {
    renderFetchTimes();   // 「x 分钟前」随打开时刻更新
    // 手机上面板是 fixed：贴着按钮下沿 8px 打开（刘海屏、换行后的按钮高度都不一样）
    panel.style.setProperty("--settings-top", `${Math.round(btn.getBoundingClientRect().bottom + 8)}px`);
    panel.hidden = false;
    // 中等宽度时按钮会换到标题下方靠左，右对齐的面板会伸出屏幕左侧：往右挪回来
    panel.style.right = "";
    const left = panel.getBoundingClientRect().left;
    if (left < 16) panel.style.right = `${Math.round(left - 16)}px`;
    panel.scrollTop = 0;
    void panel.offsetHeight; // 强制重排，保证过渡从收起状态开始
    panel.classList.add("open");
    RT_UTIL.backOpen("settings", () => toggleSettings(false));
  } else {
    RT_UTIL.backClose("settings");
    panel.classList.remove("open");
    settingsTimer = setTimeout(() => { if (!settingsOpen()) panel.hidden = true; }, 300);
  }
}

function bindRewards() {
  $("#r-month").addEventListener("input", renderRewards);
  $("#points-prog").addEventListener("click", (e) => {
    const b = e.target.closest("[data-points-prog]");
    if (b) { pointsUI.prog = b.dataset.pointsProg; renderRewards(); }
  });
  const pl = $("#program-list");
  const step = () => (pl.querySelector(".program")?.offsetWidth || 280) + 12;
  $("#p-prev").addEventListener("click", () => pl.scrollBy({ left: -step(), behavior: "smooth" }));
  $("#p-next").addEventListener("click", () => pl.scrollBy({ left: step(), behavior: "smooth" }));
  pl.addEventListener("scroll", updateScrollButtons, { passive: true });
  window.addEventListener("resize", updateScrollButtons);
  $("#btn-settings").addEventListener("click", (e) => { e.stopPropagation(); toggleSettings(); });
  document.addEventListener("click", (e) => {
    if (settingsOpen() && !e.target.closest(".settings-wrap")) toggleSettings(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (settingsOpen()) toggleSettings(false);
    else if (state.editing) setEditing(false);
  });
  $("#btn-edit").addEventListener("click", () => { toggleSettings(false); state.editing ? saveEdit() : setEditing(true); });
  $("#btn-edit-save").addEventListener("click", saveEdit);
  $("#btn-edit-cancel").addEventListener("click", () => setEditing(false));
  $("#btn-resync").addEventListener("click", resync);
  $("#btn-cal").addEventListener("click", () => {
    if (window.RT_CAL) RT_CAL.open();
    else toast("日历脚本没加载到，请下拉刷新或清一下浏览器缓存");
  });
  // 「下个还款 / 出账 / 年费」小卡：打开日历并选中那一天
  $("#acct-sum").addEventListener("click", (e) => {
    const t = e.target.closest("[data-cal-date]");
    if (t && window.RT_CAL) RT_CAL.open(t.dataset.calDate);
  });
  $("#btn-refresh").addEventListener("click", refreshFromBank);

  document.addEventListener("input", (e) => {
    const el = e.target;
    if (el.dataset.rate && state.draft) state.draft.rates[el.dataset.rate] = el.value;
    if (el.dataset.bal && state.draft) state.draft.balances[el.dataset.bal] = el.value;
  });
  document.addEventListener("change", (e) => {
    const el = e.target;
    if (el.dataset.closing) {
      const v = el.value === "" ? null : Math.round(Number(el.value));
      if (v !== null && !(v >= 1 && v <= 31)) { toast("账单日填 1–31"); return; }
      const next = structuredClone(state.rewards);
      next.closing = next.closing || {};
      if (v === null) delete next.closing[el.dataset.closing]; else next.closing[el.dataset.closing] = v;
      return saveRewards(next, v === null ? "已清除账单日（按月底结算）" : `账单日已设为每月 ${v} 号`);
    }
    if (!el.dataset.map) return;
    const next = structuredClone(state.rewards);
    next.cards[el.dataset.map] = el.value;
    saveRewards(next, "卡片对应已更新");
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-unrule]");
    if (!b) return;
    const [acct, ...rest] = b.dataset.unrule.split("|");
    const key = rest.join("|");
    const next = structuredClone(state.rewards);
    if (next.rules[acct]) { delete next.rules[acct][key]; if (!Object.keys(next.rules[acct]).length) delete next.rules[acct]; }
    saveRewards(next, "已删除，恢复按卡片默认倍数");
  });
}

// 账户行上的还款提醒小标签
function dueChip(a) {
  const d = dueInfo(a);
  if (!d) return "";
  const md = `${+d.next_payment_due_date.slice(5, 7)}/${+d.next_payment_due_date.slice(8)}`;
  const pd = d.pay.last ? `${+d.pay.last.date.slice(5, 7)}/${+d.pay.last.date.slice(8)}` : "";
  const txt = d.level === "overdue" ? "已逾期" : d.nothing ? `本期无需还款` :
    d.fullPaid && !(d.pay.amount > 0) ? `已由返现抵清` :
    d.fullPaid ? `已还清 ${moneyText(d.pay.amount, d)}${d.credits.amount > 0.004 ? ` + 抵扣 ${moneyText(d.credits.amount, d)}` : ""}${pd ? ` · ${pd}` : ""}${d.pay.last?.pending ? " · 处理中" : ""}` :
    d.paid ? `已还最低 · 余 ${moneyText(d.remaining, d)} · ${md} 前` :
    d.days < 0 ? `还款日 ${md} 已过` : `${md} 还款 · 剩 ${d.days} 天${d.minimum_payment_amount != null ? ` · 最低 ${moneyText(d.minimum_payment_amount, d)}` : ""}`;
  return `<span class="due-chip ${d.level}">${esc(txt)}</span>`;
}

// 额度进度：已用 / 额度，30% 以内绿色、30–70% 琥珀、70% 以上红色（信用分常看 30% 这条线）
function balanceText(a) {
  return a.fx ? fmtOrig(a.orig.balance_current, a.orig_currency) : moneyText(a.balance_current, a);
}
// 已用额度：正数 = 欠款（汇丰网银的符号在 hsbcOwedSign 里统一过）；负数是多还了钱，按 0 算
function usedCredit(a) {
  return Math.max(0, (a.fx ? toUSD(a.orig.balance_current, a.fx.rate) : a.balance_current) || 0);
}
function limitBar(a) {
  const used = usedCredit(a), lim = a.limit;
  const pct = Math.min(100, (used / lim) * 100);
  const avail = a.balance_available != null ? a.balance_available : lim - used;
  const level = pct < 30 ? "ok" : pct < 70 ? "mid" : "high";
  return `<div class="limit ${level}">
    <div class="limit-track"><i style="width:${pct.toFixed(1)}%"></i><span class="mark" title="30% 使用率"></span></div>
    <div class="limit-nums"><span>已用 ${pct > 0 && pct < 0.5 ? "&lt;1" : pct.toFixed(0)}%${level === "high" ? " · 偏高" : ""}</span><span>可用 ${esc(moneyText(avail, a, true))}</span></div>
  </div>`;
}

// ---------------------------------------------------------------- login

function showLogin(msg) {
  ingestVersion++;
  state.items = []; state.txns = []; state.benefits = []; state.accounts = {};
  state.rewards = EMPTY_REWARDS(); state.earn = new Map(); state.logos = {};
  state.editing = false; state.draft = null; $("#editbar").hidden = true;
  $("#app").hidden = true;
  $("#login").hidden = false;
  const err = $("#login-err");
  err.hidden = !msg; err.textContent = msg || "";
  $('#login-form [name="password"]').value = "";
  $('#login-form [name="username"]').focus();
  window.RT_BOOT?.done();
}

function showApp() {
  $("#login").hidden = true;
  $("#app").hidden = false;
}

async function doLogin(e) {
  e.preventDefault();
  const f = e.target, btn = f.querySelector("button");
  if (!cfg.url) return showLogin("config.js 里还没有填 Worker 地址");
  btn.disabled = true; btn.textContent = "登录中…";
  try {
    const res = await fetch(cfg.url + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: f.username.value.trim(), password: f.password.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `登录失败 (${res.status})`);
    cfg.setSession(data.token, data.exp);
    f.password.value = "";
    showApp();
    await load();
    autoSync();
  } catch (err) {
    showLogin(err.message === "Failed to fetch" ? "连不上 Worker，请检查 config.js 和 ALLOWED_ORIGINS" : err.message);
  } finally {
    btn.disabled = false; btn.textContent = "登录";
  }
}

function logout() {
  cfg.clear();
  render();
  showLogin();
}

function placeTabInk(instant) {
  const ink = $(".tabs .tab-ink"), b = $(".tabs button.active");
  if (!ink || !b || !b.offsetWidth) return;
  if (instant) ink.style.transition = "none";
  ink.style.width = `${b.offsetWidth}px`;
  ink.style.transform = `translateX(${b.offsetLeft}px)`;
  ink.classList.add("ready");
  if (instant) { void ink.offsetWidth; ink.style.transition = ""; }
}

// 进入一个标签页（或首次拿到数据）时，给它 1 秒的 anim-in：进度条、额度条、柱子在这段时间里长出来。
// 只在进入时播放——之后搜索、筛选引起的重画不会让动画重放。
// 动画进行中数据又重画（logo、卡面图片、自动同步回来都会整块重画 innerHTML）时，新画出来的条会从 0 重新长、
// 1.1 秒一到 anim-in 被去掉又直接跳满，看起来就是一顿一顿的。所以重画后把新元素的进场动画拨到已经走到的时间点，接着播。
const animTimers = new WeakMap(), animStart = new WeakMap();
const ENTER_ANIMS = new Set(["growX", "colIn", "riseY", "appIn"]);
function catchUpAnims() {
  if (!document.timeline || !document.body.getAnimations) return;
  for (const tab of document.querySelectorAll(".anim-in")) {
    const t0 = animStart.get(tab);
    if (t0 == null) continue;
    const elapsed = document.timeline.currentTime - t0;
    for (const an of tab.getAnimations({ subtree: true })) {
      if (!ENTER_ANIMS.has(an.animationName)) continue;
      if (an.currentTime != null && an.currentTime < elapsed - 20) an.currentTime = elapsed;
    }
  }
}
const animObs = typeof MutationObserver === "function" ? new MutationObserver(catchUpAnims) : null;
function animateIn(el) {
  if (!el) return;
  clearTimeout(animTimers.get(el));
  el.classList.remove("anim-in"); void el.offsetWidth; el.classList.add("anim-in");
  animStart.set(el, document.timeline?.currentTime ?? null);
  animObs?.observe(el, { childList: true, subtree: true });
  animTimers.set(el, setTimeout(() => {
    el.classList.remove("anim-in");
    if (!document.querySelector(".anim-in")) animObs?.disconnect();
  }, 1100));
}

// 切换标签页。dir = 1 / -1：手机左右滑过来的，新页面从对应那一侧滑进来（没有 dir 时照旧从下往上淡入）。
// 每个标签页记住自己的滚动位置：从交易翻到很下面再切去积分，积分从头看；切回交易还在原来的地方。
const tabScroll = {};
function switchTab(b, dir = 0) {
  const cur = $(".tabs button.active");
  if (!b || b === cur) return;
  // 标签栏吸顶时的位置（用标签栏前面那个不动的占位量，吸住以后标签栏自己的位置不准）：新页面至少从这里开始
  const anchor = $(".tabs-sentinel") || $(".tabs");
  const stick = anchor.getBoundingClientRect().top + scrollY;
  if (cur) tabScroll[cur.dataset.tab] = scrollY;
  $$(".tabs button").forEach((x) => { x.classList.toggle("active", x === b); x.setAttribute("aria-selected", String(x === b)); });
  $$(".tab").forEach((t) => { t.classList.toggle("active", t.id === `tab-${b.dataset.tab}`); t.classList.remove("slide-next", "slide-prev"); });
  const page = $(`#tab-${b.dataset.tab}`);
  if (dir) page.classList.add(dir > 0 ? "slide-next" : "slide-prev");
  const saved = tabScroll[b.dataset.tab];
  const top = scrollY > stick ? Math.max(stick, Math.min(saved ?? stick, document.documentElement.scrollHeight)) : Math.min(scrollY, saved ?? scrollY);
  scrollTo({ top, behavior: "auto" });
  animateIn(page);
  placeTabInk();
  // 窄屏英文标签栏可横向滑动：切到边缘的标签时把它滑进视野
  b.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
}

let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

function bind() {
  $$(".tabs button").forEach((b) => b.addEventListener("click", () => {
    // 再点一下当前标签：回到这一页顶部（手机上标签栏吸顶，翻到很下面时一点就回去）
    if (b.classList.contains("active")) {
      if (scrollY > 0) scrollTo({ top: 0, behavior: RT_UTIL.reduced() ? "auto" : "smooth" });
      return;
    }
    switchTab(b);
  }));
  // 标签下划线滑动：可见、换语言、窗口变化时都重新定位
  const nav = $(".tabs");
  nav.insertAdjacentHTML("beforeend", '<span class="tab-ink" aria-hidden="true"></span>');
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => placeTabInk(true));
    ro.observe(nav); $$(".tabs button").forEach((b) => ro.observe(b));
  } else window.addEventListener("resize", () => placeTabInk(true));
  $("#btn-sync").addEventListener("click", sync);
  $("#btn-link").addEventListener("click", () => { toggleSettings(false); connect(); });
  $("#btn-logout").addEventListener("click", logout);
  $("#login-form").addEventListener("submit", doLogin);
  ["#f-account", "#f-month"].forEach((s) => $(s).addEventListener("input", renderTxns));
  // 月份两边的 ‹ › 翻一个月、« » 翻一年；手机上在交易列表里左右滑也是翻一个月
  $(".mnav").addEventListener("click", (e) => { const b = e.target.closest("[data-mstep]"); if (b) stepTxnMonth(+b.dataset.mstep); });
  RT_UTIL.swipeStep($("#txn-list"), { go: (dir) => stepTxnMonth(dir) });
  bindRewards();
  window.RT_ANALYTICS?.bind();
  $("#cat-bar").addEventListener("click", (e) => {
    if (e.target.closest("[data-more]")) { state.catAll = !state.catAll; return renderCatBar(); }
    const b = e.target.closest("[data-cat]");
    if (!b) return;
    state.catFilter = state.catFilter === b.dataset.cat ? "" : b.dataset.cat;
    renderTxns();
  });

  $("#benefit-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (f.end < f.start) return toast("截止日期早于开始日期");
    saveBenefits([...state.benefits, { id: crypto.randomUUID(), ...f, target: Number(f.target) }]);
    e.target.reset(); $("#benefit-editor").open = false;
  });

  document.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.del && confirm("删除这个任务？")) saveBenefits(state.benefits.filter((b) => b.id !== t.dataset.del));
    if (t.dataset.relink) connect(t.dataset.relink);
    if (t.dataset.liab) connect(t.dataset.liab, { liabilities: true });
    if (t.dataset.remove) removeItem(t.dataset.remove, t.dataset.name);
  });
}

bind();
// 从后台切回来（手机主屏幕 App 常常不重新加载页面）也按 2 小时规则补同步
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") autoSync(); });
// 窗口宽度跨过手机断点时重画图表（图表按宽度选择不同的画布比例）
let wasNarrow = innerWidth < 560;
addEventListener("resize", () => { const n = innerWidth < 560; if (n !== wasNarrow) { wasNarrow = n; render(); } });
$("#f-month").value = today().slice(0, 7);
$("#r-month").value = $("#f-month").value;
render();
if (cfg.token) {
  showApp();
  if (!resumeOAuth()) load().then(autoSync).catch((e) => { window.RT_BOOT?.done(); toast(e.message); });
  else window.RT_BOOT?.done();
} else {
  showLogin();
}
