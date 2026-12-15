// Reward Tracker — 交易的全局搜索：交易页的「搜索交易」按钮（或按 / 、⌘K / Ctrl+K）打开。
// 顶部固定：搜索框 + 四个筛选按钮（时间 / 类别 / 卡片 / 金额），等宽一排；点哪个就在下面展开它的设置，
// 按钮上直接显示当前条件，设了条件的按钮高亮。下面只有结果列表在滚动。
// · 时间：快捷选项（近 30 / 90 天、本月、上月、本季度、上季度、今年、去年）或自选起止日期
// · 类别：可多选；每个类别后面是当前其他条件下的消费额
// · 卡片：勾选框列表，按美国 / 香港分组；快速选择：全选、全不选、美国卡、香港卡、只看信用卡。存「排除的卡」，新连的卡默认算进去
// · 金额：大于 / 小于 / 介于，按金额大小（支出、退款都算），可以按美元或港币填
// 结果用交易页同一套行（app.js 的 txnRow），点开交易详情只在搜索结果里左右翻。
// 条件在这次打开页面期间保留，关掉再打开还在；不写 localStorage。
// 用到 app.js 的全局：state、I、B、fmt、esc、txnRow、cardName、FX_PER_USD、RT_CARDS。
// 文案：顶部和日期标题带 data-i18n-skip，按 RT_I18N.lang 直接生成；交易行沿用 i18n.js 的自动翻译。

(function () {
  const { EN, L, T, addDays, dow, todayLocal } = RT_UTIL;
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WD = { zh: ["一", "二", "三", "四", "五", "六", "日"], en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] };
  const PAGE = 300;   // 一次画这么多笔，「显示更多」再往下加
  const NON_SPEND = ["payment", "fee", "income", "benefit", "annual_fee"];   // 这些类别显示笔数而不是消费额

  const fresh = () => ({ q: "", cats: new Set(), excl: new Set(), from: "", to: "", preset: "all",
    amt: { mode: "any", a: "", b: "", cur: "USD" }, open: null, shown: PAGE });
  let ui = fresh();

  // ------------------------------------------------------------ 时间段
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const lastDay = (y, m) => new Date(y, m, 0).getDate();   // m 为 1–12
  function presetRange(key) {
    const t = todayLocal(), y = +t.slice(0, 4), m = +t.slice(5, 7);
    const q0 = Math.floor((m - 1) / 3) * 3 + 1;   // 本季度第一个月
    switch (key) {
      case "d30": return [addDays(t, -29), t];
      case "d90": return [addDays(t, -89), t];
      case "month": return [ymd(y, m, 1), t];
      case "lastMonth": { const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1]; return [ymd(py, pm, 1), ymd(py, pm, lastDay(py, pm))]; }
      case "quarter": return [ymd(y, q0, 1), t];
      case "lastQuarter": { const [py, pm] = q0 === 1 ? [y - 1, 10] : [y, q0 - 3]; return [ymd(py, pm, 1), ymd(py, pm + 2, lastDay(py, pm + 2))]; }
      case "year": return [ymd(y, 1, 1), t];
      case "lastYear": return [ymd(y - 1, 1, 1), ymd(y - 1, 12, 31)];
      default: return ["", ""];
    }
  }
  const PRESETS = () => [
    ["all", L("全部时间", "All time")], ["d30", L("近 30 天", "Last 30 days")], ["d90", L("近 90 天", "Last 90 days")],
    ["month", L("本月", "This month")], ["lastMonth", L("上月", "Last month")],
    ["quarter", L("本季度", "This quarter")], ["lastQuarter", L("上季度", "Last quarter")],
    ["year", L("今年", "This year")], ["lastYear", L("去年", "Last year")],
  ];
  const shortDate = (s) => { const y = s.slice(0, 4) !== todayLocal().slice(0, 4); return EN() ? `${MON[+s.slice(5, 7) - 1]} ${+s.slice(8)}${y ? ` ’${s.slice(2, 4)}` : ""}` : `${y ? `${s.slice(2, 4)}/` : ""}${+s.slice(5, 7)}/${+s.slice(8)}`; };

  // ------------------------------------------------------------ 卡片
  const isHK = (a) => a.region === "HK";
  function accounts() {
    return Object.values(state.accounts).sort((a, b) =>
      (isHK(a) - isHK(b)) || (a.type === "credit" ? 0 : 1) - (b.type === "credit" ? 0 : 1) ||
      `${a.institution}|${cardName(a)}|${a.mask}`.localeCompare(`${b.institution}|${cardName(b)}|${b.mask}`));
  }
  const selectedAccts = () => accounts().filter((a) => !ui.excl.has(a.id));

  // ------------------------------------------------------------ 金额
  const HKD = () => FX_PER_USD.HKD;
  const amtIn = (t, cur) => Math.abs(cur === "HKD" ? (t.orig_currency === "HKD" ? t.orig_amount : t.amount * HKD()) : t.amount);
  const num = (s) => { const v = parseFloat(String(s).replace(/[,\s$]/g, "")); return Number.isFinite(v) && v >= 0 ? v : null; };
  function amtRange() {
    const { mode, a, b } = ui.amt, x = num(a), y = num(b);
    if (mode === "gt" && x != null) return [x, Infinity];
    if (mode === "lt" && x != null) return [0, x];
    if (mode === "between" && (x != null || y != null)) { const lo = x ?? 0, hi = y ?? Infinity; return lo <= hi ? [lo, hi] : [hi, lo]; }
    return null;
  }
  const curSym = () => (ui.amt.cur === "HKD" ? "HK$" : "$");
  const fmtAmt = (v) => `${curSym()}${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

  // ------------------------------------------------------------ 筛选
  function matches(t, { ignoreCat = false } = {}) {
    if (ui.excl.has(t.account_id)) return false;
    if (ui.from && t.date < ui.from) return false;
    if (ui.to && t.date > ui.to) return false;
    if (!ignoreCat && ui.cats.size && !ui.cats.has(I.info(t).key)) return false;
    const r = amtRange();
    if (r) { const v = amtIn(t, ui.amt.cur); if (v < r[0] - 1e-9 || v > r[1] + 1e-9) return false; }
    const words = ui.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      const hay = `${t.merchant || ""} ${t.name || ""}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  }

  // ------------------------------------------------------------ 四个筛选按钮上的摘要
  function summary(kind) {
    if (kind === "time") {
      if (ui.preset && ui.preset !== "all") return { set: true, v: PRESETS().find(([k]) => k === ui.preset)[1] };
      if (ui.from || ui.to) return { set: true, v: `${ui.from ? shortDate(ui.from) : "…"} – ${ui.to ? shortDate(ui.to) : "…"}` };
      return { set: false, v: L("全部时间", "All time") };
    }
    if (kind === "cat") {
      if (!ui.cats.size) return { set: false, v: L("全部类别", "All") };
      if (ui.cats.size === 1) { const k = [...ui.cats][0], t = state.txns.find((x) => I.info(x).key === k); return { set: true, v: t ? T(I.info(t).label) : k }; }
      return { set: true, v: L(`${ui.cats.size} 个类别`, `${ui.cats.size} categories`) };
    }
    if (kind === "card") {
      const all = accounts(), sel = selectedAccts();
      if (sel.length === all.length) return { set: false, v: L("全部卡片", "All cards") };
      if (!sel.length) return { set: true, v: L("未选卡片", "None") };
      if (sel.length === 1) return { set: true, v: cardName(sel[0]) };
      const us = all.filter((a) => !isHK(a)), hk = all.filter(isHK);
      const same = (xs) => xs.length === sel.length && xs.every((a) => !ui.excl.has(a.id));
      if (us.length && same(us)) return { set: true, v: L("美国卡", "US cards") };
      if (hk.length && same(hk)) return { set: true, v: L("香港卡", "HK cards") };
      return { set: true, v: L(`${sel.length} 张卡`, `${sel.length} cards`) };
    }
    const r = amtRange();
    if (!r) return { set: false, v: L("不限", "Any") };
    if (r[1] === Infinity) return { set: true, v: `> ${fmtAmt(r[0])}` };
    if (r[0] === 0 && ui.amt.mode === "lt") return { set: true, v: `< ${fmtAmt(r[1])}` };
    return { set: true, v: `${fmtAmt(r[0])}–${r[1] === Infinity ? "∞" : fmtAmt(r[1]).replace(curSym(), "")}` };
  }

  const IC = {
    search: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
    close: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`,
    time: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>`,
    cat: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><circle cx="16.75" cy="16.75" r="3.25"/></svg>`,
    card: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3 10h18M7 15h3"/></svg>`,
    amt: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M5 9h14M5 15h14M9.5 4.5 8 19.5M16 4.5l-1.5 15"/></svg>`,
    caret: `<svg class="gs-caret" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>`,
    check: `<span class="msel-check" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg></span>`,
  };
  const KINDS = () => [["time", L("时间", "Date")], ["cat", L("类别", "Category")], ["card", L("卡片", "Cards")], ["amt", L("金额", "Amount")]];

  // ------------------------------------------------------------ 面板骨架
  function shell() {
    let el = document.getElementById("gsearch");
    if (el) return el;
    el = document.createElement("div");
    el.id = "gsearch";
    el.hidden = true;
    el.innerHTML = `<div class="d-backdrop" data-gs-close></div>
      <div class="d-panel gs-panel" role="dialog" aria-modal="true" aria-label="${L("搜索交易", "Search transactions")}" tabindex="-1">
        <header class="gs-head" data-i18n-skip>
          <div class="gs-bar">
            <label class="gs-field">${IC.search}<input type="search" id="gs-q" autocomplete="off" enterkeyhint="search"
              placeholder="${L("搜索商户 / 描述", "Search merchants")}"></label>
            <button class="d-btn close" data-gs-close aria-label="${L("关闭", "Close")}" title="${L("关闭（Esc）", "Close (Esc)")}">${IC.close}</button>
          </div>
          <div class="gs-tabs" role="tablist"></div>
          <div class="gs-drawer" hidden></div>
          <div class="gs-sum"></div>
        </header>
        <div class="gs-body">
          <div class="gs-scroll"><div id="gs-list"></div></div>
          <div class="gs-scrim" data-gs-fold hidden></div>
        </div>
      </div>`;
    document.body.appendChild(el);

    let timer;
    el.querySelector("#gs-q").addEventListener("input", (e) => {
      clearTimeout(timer);
      timer = setTimeout(() => { ui.q = e.target.value; ui.shown = PAGE; renderResults(); }, 120);
    });
    el.querySelector("#gs-q").addEventListener("focus", () => { if (ui.open) fold(); });
    el.addEventListener("click", onClick);
    el.addEventListener("input", onInput);
    el.addEventListener("change", onChange);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.closest?.(".gs-amt input")) { e.preventDefault(); fold(); }
    });
    return el;
  }

  // ------------------------------------------------------------ 顶部：筛选按钮 + 展开的设置
  function renderTabs() {
    const el = document.getElementById("gsearch");
    el.querySelector(".gs-tabs").innerHTML = KINDS().map(([k, label]) => {
      const s = summary(k);
      return `<button type="button" class="gs-ft${s.set ? " set" : ""}${ui.open === k ? " open" : ""}" data-gs-open="${k}" role="tab" aria-selected="${ui.open === k}" aria-expanded="${ui.open === k}">
        <span class="gs-ft-l">${IC[k]}${label}${IC.caret}</span><b class="gs-ft-v">${esc(s.v)}</b></button>`;
    }).join("");
  }

  function renderDrawer() {
    const el = document.getElementById("gsearch"), box = el.querySelector(".gs-drawer");
    el.querySelector(".gs-scrim").hidden = !ui.open;
    if (!ui.open) { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    const foot = (k) => `<div class="gs-dfoot">
      <button type="button" class="gs-link" data-gs-clear="${k}" ${summary(k).set ? "" : "disabled"}>${L("清除此项", "Clear")}</button>
      <button type="button" class="btn primary small" data-gs-fold>${L("完成", "Done")}</button></div>`;
    let body = "";
    if (ui.open === "time") {
      body = `<div class="gs-presets">${PRESETS().map(([k, label]) =>
        `<button type="button" class="gs-chip${ui.preset === k ? " on" : ""}" data-gs-preset="${k}" aria-pressed="${ui.preset === k}">${label}</button>`).join("")}</div>
        <div class="gs-dlabel">${L("自选起止日期", "Custom range")}</div>
        <div class="gs-dates"><input type="date" id="gs-from" value="${esc(ui.from)}" aria-label="${L("开始日期", "Start date")}"><i>${L("至", "to")}</i><input type="date" id="gs-to" value="${esc(ui.to)}" aria-label="${L("结束日期", "End date")}"></div>`;
    } else if (ui.open === "cat") {
      const base = state.txns.filter((t) => matches(t, { ignoreCat: true }));
      const m = new Map();
      for (const t of base) {
        const ic = I.info(t), g = m.get(ic.key) || { ...ic, spend: 0, n: 0 };
        g.n++; if (t.amount > 0) g.spend += t.amount; m.set(ic.key, g);
      }
      for (const k of ui.cats) if (!m.has(k)) { const t = state.txns.find((x) => I.info(x).key === k); if (t) m.set(k, { ...I.info(t), spend: 0, n: 0 }); }
      const cats = [...m.values()].sort((a, b) => (NON_SPEND.includes(a.key) - NON_SPEND.includes(b.key)) || b.spend - a.spend || b.n - a.n);
      body = `<div class="gs-dhead"><span>${ui.cats.size ? L(`已选 ${ui.cats.size} 个`, `${ui.cats.size} selected`) : L("不选 = 全部类别", "None selected = all")}</span></div>
        <div class="gs-cats">${cats.map((c) => `
        <button type="button" class="cat-chip ${ui.cats.has(c.key) ? "on" : ""}" data-gs-cat="${esc(c.key)}" style="--c:${c.color}" aria-pressed="${ui.cats.has(c.key)}">
          <span class="dot">${I.svg(c.icon)}</span>${esc(T(c.label))}<b>${NON_SPEND.includes(c.key) || !c.spend ? `${c.n}${L(" 笔", "")}` : fmt(c.spend)}</b></button>`).join("") || `<p class="gs-none">${L("当前条件下没有交易", "No transactions under the current filters")}</p>`}</div>`;
    } else if (ui.open === "card") {
      const all = accounts(), sel = selectedAccts();
      const us = all.filter((a) => !isHK(a)), hk = all.filter(isHK), credit = all.filter((a) => a.type === "credit");
      const onlyIs = (xs) => xs.length > 0 && sel.length === xs.length && xs.every((a) => !ui.excl.has(a.id));
      const quick = [["all", L("全选", "All"), sel.length === all.length], ["none", L("全不选", "None"), !sel.length],
        ...(us.length && hk.length ? [["us", L("美国卡", "US cards"), onlyIs(us)], ["hk", L("香港卡", "HK cards"), onlyIs(hk)]] : []),
        ...(credit.length < all.length ? [["credit", L("只看信用卡", "Credit cards only"), onlyIs(credit)]] : [])];
      const opt = (a, i) => `<button type="button" class="msel-opt${ui.excl.has(a.id) ? "" : " on"}" role="option" aria-selected="${!ui.excl.has(a.id)}" data-gs-acct="${esc(a.id)}" style="--i:${i}">
          ${IC.check}${RT_CARDS.face(a, "xs")}
          <span class="msel-name"><b class="cname">${esc(cardName(a))}${a.mask ? `&nbsp;<small>··${esc(a.mask)}</small>` : ""}</b><small class="cinst">${esc(a.institution)}${a.type === "credit" ? "" : ` · ${L("非信用卡", "not a credit card")}`}</small></span></button>`;
      const group = (title, xs) => xs.length ? `<div class="gs-cgroup"><div class="gs-cgtitle">${title}<em>${xs.filter((a) => !ui.excl.has(a.id)).length}/${xs.length}</em></div>${xs.map(opt).join("")}</div>` : "";
      body = `<div class="gs-quick">${quick.map(([k, l, on]) => `<button type="button" class="gs-chip${on ? " on" : ""}" data-gs-quick="${k}" aria-pressed="${on}">${l}</button>`).join("")}
          <span class="gs-count">${L(`已选 ${sel.length} / ${all.length}`, `${sel.length} of ${all.length}`)}</span></div>
        <div class="gs-cards" role="listbox" aria-multiselectable="true">${group(L("美国", "United States"), us)}${group(L("香港", "Hong Kong"), hk)}</div>`;
    } else if (ui.open === "amt") {
      const { mode, a, b, cur } = ui.amt;
      const modes = [["any", L("不限", "Any")], ["gt", L("大于", "Over")], ["lt", L("小于", "Under")], ["between", L("介于", "Between")]];
      const inp = (key, val, ph) => `<label class="gs-num"><span>${cur === "HKD" ? "HK$" : "$"}</span><input type="text" inputmode="decimal" data-gs-amt="${key}" value="${esc(val)}" placeholder="${ph}" aria-label="${ph}"></label>`;
      body = `<div class="gs-amt">
          <div class="seg gs-seg">${modes.map(([k, l]) => `<button type="button" data-gs-mode="${k}" class="${mode === k ? "on" : ""}">${l}</button>`).join("")}</div>
          ${mode === "any" ? `<p class="gs-hint">${L("选「大于」「小于」或「介于」，再填金额。", "Pick Over, Under or Between, then enter an amount.")}</p>` : `<div class="gs-amt-row">
            ${mode === "between" ? `${inp("a", a, L("最低", "Min"))}<i>–</i>${inp("b", b, L("最高", "Max"))}` : inp("a", a, mode === "gt" ? L("大于多少", "More than") : L("小于多少", "Less than"))}
          </div>`}
          <div class="gs-amt-cur"><span>${L("币种", "Currency")}</span><div class="seg gs-seg sm">${[["USD", "US$"], ["HKD", "HK$"]].map(([k, l]) => `<button type="button" data-gs-cur="${k}" class="${cur === k ? "on" : ""}">${l}</button>`).join("")}</div></div>
          <p class="gs-hint">${L("按金额大小比较，支出和退款都算。港币卡的交易按港币原值；其他交易按美元换算。", "Compares the size of each amount, spending and refunds alike. HKD card transactions use their HKD amount; others are converted from USD.")}</p>
        </div>`;
    }
    box.innerHTML = `<div class="gs-dinner" data-kind="${ui.open}">${body}${foot(ui.open)}</div>`;
    if (ui.open === "amt" && ui.amt.mode !== "any") requestAnimationFrame(() => box.querySelector('[data-gs-amt="a"]')?.focus({ preventScroll: true }));
  }

  function paintHead() { renderTabs(); renderDrawer(); }
  function fold() { ui.open = null; renderTabs(); renderDrawer(); }

  function onClick(e) {
    if (e.target.closest("[data-gs-close]")) return close();
    if (e.target.closest("[data-gs-fold]")) return fold();
    const tab = e.target.closest("[data-gs-open]");
    if (tab) { ui.open = ui.open === tab.dataset.gsOpen ? null : tab.dataset.gsOpen; return paintHead(); }
    const clr = e.target.closest("[data-gs-clear]");
    if (clr) {
      const k = clr.dataset.gsClear, f = fresh();
      if (k === "time") Object.assign(ui, { from: "", to: "", preset: "all" });
      if (k === "cat") ui.cats = new Set();
      if (k === "card") ui.excl = new Set();
      if (k === "amt") ui.amt = f.amt;
      return update();
    }
    if (e.target.closest("[data-gs-reset]")) {
      const q = ui.q; ui = fresh(); ui.q = q;   // 清空筛选条件，保留搜索词
      return update();
    }
    const p = e.target.closest("[data-gs-preset]");
    if (p) { ui.preset = p.dataset.gsPreset; [ui.from, ui.to] = presetRange(ui.preset); return update(); }
    const c = e.target.closest("[data-gs-cat]");
    if (c) { const k = c.dataset.gsCat; ui.cats.has(k) ? ui.cats.delete(k) : ui.cats.add(k); return update({ keepScroll: true }); }
    const a = e.target.closest("[data-gs-acct]");
    if (a) { const id = a.dataset.gsAcct; ui.excl.has(id) ? ui.excl.delete(id) : ui.excl.add(id); return update({ keepScroll: true }); }
    const qk = e.target.closest("[data-gs-quick]");
    if (qk) {
      const all = accounts(), keep = { all: () => true, none: () => false, us: (x) => !isHK(x), hk: isHK, credit: (x) => x.type === "credit" }[qk.dataset.gsQuick];
      ui.excl = new Set(all.filter((x) => !keep(x)).map((x) => x.id));
      return update({ keepScroll: true });
    }
    const md = e.target.closest("[data-gs-mode]");
    if (md) { ui.amt.mode = md.dataset.gsMode; if (ui.amt.mode !== "between") ui.amt.b = ""; return update(); }
    const cu = e.target.closest("[data-gs-cur]");
    if (cu) { ui.amt.cur = cu.dataset.gsCur; return update({ keepFocus: true }); }
    if (e.target.closest("[data-gs-more]")) { ui.shown += PAGE; return renderList(lastList); }
  }

  // 金额输入：边打边筛，不重画输入框（保住光标）
  function onInput(e) {
    const f = e.target.closest?.("[data-gs-amt]");
    if (!f) return;
    ui.amt[f.dataset.gsAmt] = f.value;
    ui.shown = PAGE; renderTabs(); renderResults();
    const clr = document.querySelector('#gsearch [data-gs-clear="amt"]');
    if (clr) clr.disabled = !summary("amt").set;
  }
  function onChange(e) {
    if (!e.target.matches?.("#gs-from, #gs-to")) return;
    const el = document.getElementById("gsearch");
    let from = el.querySelector("#gs-from").value, to = el.querySelector("#gs-to").value;
    if (from && to && from > to) [from, to] = [to, from];   // 起止填反了：自动对调
    ui.from = from; ui.to = to;
    ui.preset = PRESETS().map(([k]) => k).find((k) => { const [a, b] = presetRange(k); return a === from && b === to; }) || "";
    update();
  }

  // 条件变了：按钮摘要、展开的设置、结果都重画
  function update({ keepScroll = false } = {}) {
    const box = document.querySelector("#gsearch .gs-drawer");
    const inner = box?.querySelector(".gs-cards, .gs-cats");
    const st = inner?.scrollTop || 0, st2 = box?.scrollTop || 0;
    ui.shown = PAGE;
    renderTabs(); renderDrawer(); renderResults();
    if (keepScroll) {
      const n = box?.querySelector(".gs-cards, .gs-cats");
      if (n) n.scrollTop = st;
      if (box) box.scrollTop = st2;
    }
  }

  // ------------------------------------------------------------ 结果
  let lastList = [];
  function renderResults() {
    const el = document.getElementById("gsearch");
    if (!el || el.hidden) return;
    const list = state.txns.filter((t) => matches(t));
    const out = list.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
    const inn = list.filter((t) => t.amount < 0).reduce((s, t) => s - t.amount, 0);
    const active = ["time", "cat", "card", "amt"].some((k) => summary(k).set);
    el.querySelector(".gs-sum").innerHTML = `
      <span><b>${list.length.toLocaleString()}</b> ${L("笔", list.length === 1 ? "transaction" : "transactions")}</span>
      <span>${L("支出", "Spent")} <b>${esc(fmt(out))}</b></span>
      <span class="gs-sum-in">${L("退款 / 还款", "Refunds / payments")} <b>${esc(fmt(inn))}</b></span>
      ${active ? `<button type="button" class="gs-link gs-reset" data-gs-reset>${L("清空筛选", "Reset filters")}</button>` : ""}`;
    lastList = list;
    renderList(list);
  }

  // 日期标题：不是今年的带年份
  function dayLabel(date) {
    const y = date.slice(0, 4), m = +date.slice(5, 7), d = +date.slice(8), w = dow(date);
    const thisYear = y === todayLocal().slice(0, 4);
    return EN() ? `${WD.en[w]}, ${MON[m - 1]} ${d}${thisYear ? "" : `, ${y}`}` : `${thisYear ? "" : `${y} 年 `}${m}月${d}日 · 周${WD.zh[w]}`;
  }

  function renderList(list) {
    const box = document.getElementById("gs-list");
    if (!box) return;
    if (!list.length) {
      box.innerHTML = `<div class="empty" data-i18n-skip>${state.txns.length ? L("没有符合条件的交易", "No matching transactions") : L("还没有交易", "No transactions yet")}</div>`;
      return;
    }
    const shown = list.slice(0, ui.shown);
    const groups = new Map();
    for (const t of shown) { if (!groups.has(t.date)) groups.set(t.date, []); groups.get(t.date).push(t); }
    box.innerHTML = [...groups].map(([date, ts]) => {
      const dayOut = ts.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
      return `<div class="day"><div class="day-head" data-i18n-skip><span>${esc(dayLabel(date))}</span><span>${dayOut ? "−" + fmt(dayOut) : ""}</span></div>
        ${ts.map(txnRow).join("")}</div>`;
    }).join("") + (list.length > shown.length
      ? `<button type="button" class="btn gs-more" data-gs-more data-i18n-skip>${L(`显示更多（还有 ${list.length - shown.length} 笔）`, `Show more (${list.length - shown.length} left)`)}</button>` : "");
    // 没有域名的商户：后台按名称找 logo，找到后重画
    B.searchPending(() => renderList(lastList));
  }

  // ------------------------------------------------------------ 打开 / 关闭
  function open() {
    const el = shell();
    for (const id of [...ui.excl]) if (!state.accounts[id]) ui.excl.delete(id);   // 已断开的卡
    ui.open = null;
    el.querySelector("#gs-q").value = ui.q;
    el.hidden = false;
    paintHead(); renderResults();
    el.querySelector(".gs-scroll").scrollTop = 0;
    document.documentElement.classList.add("d-lock");
    requestAnimationFrame(() => {
      el.classList.add("open");
      const q = el.querySelector("#gs-q");
      // 手机上不自动弹键盘（会挡住筛选按钮）；有实体键盘的设备直接聚焦
      if (matchMedia("(hover: hover) and (pointer: fine)").matches) { q.focus({ preventScroll: true }); q.select(); }
      else el.querySelector(".d-panel").focus({ preventScroll: true });
    });
    RT_UTIL.backOpen("search", close);
  }
  function close() {
    const el = document.getElementById("gsearch");
    if (!el || el.hidden) return;
    RT_UTIL.backClose("search");
    el.classList.remove("open");
    if (!document.querySelector("#weekly:not([hidden])")) document.documentElement.classList.remove("d-lock");
    setTimeout(() => { el.hidden = true; ui.open = null; document.getElementById("btn-search")?.focus({ preventScroll: true }); }, 240);
  }
  const isOpen = () => { const el = document.getElementById("gsearch"); return !!el && !el.hidden; };

  document.addEventListener("click", (e) => { if (e.target.closest?.("#btn-search")) open(); });
  document.addEventListener("keydown", (e) => {
    const detail = document.getElementById("txn-detail");
    if (detail && !detail.hidden) return;   // 交易详情叠在上面时，按键交给它
    if (isOpen()) {
      if (e.key === "Escape" && !document.querySelector(".csel-pop.open")) {
        e.stopPropagation();
        if (ui.open) fold(); else close();   // 先收起展开的筛选，再关面板
      }
      return;
    }
    // ⌘K / Ctrl+K 随处打开；「/」只在交易页、而且没在输入框里时打开
    const typing = e.target.closest?.("input, textarea, select, [contenteditable]");
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); open(); return; }
    if (e.key === "/" && !typing && document.getElementById("tab-txns")?.classList.contains("active") && !document.documentElement.classList.contains("d-lock")) { e.preventDefault(); open(); }
  }, true);

  window.RT_SEARCH = { open, close, refresh: () => { if (isOpen()) { paintHead(); renderResults(); } } };
})();
