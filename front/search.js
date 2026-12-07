// Reward Tracker — 交易的全局搜索：交易页的「搜索」按钮（或按 / 、⌘K / Ctrl+K）打开。
// 在全部交易里按关键词（商户 / 描述，空格分开的几个词都要命中）、卡片、类别和时间段筛选；
// 时间段可以自选起止日期，也有快捷选项（近 30 天、本月、本季度、今年……）。
// 结果列表用交易页同一套行（app.js 的 txnRow），点开是同一个交易详情，左右翻页只在搜索结果里翻。
// 筛选条件在这次打开页面期间保留，关掉再打开还在；不写 localStorage。
// 用到 app.js 的全局：state、I、B、fmt、esc、txnRow、acctLabel。
// 文案：搜索栏、筛选、汇总、日期标题带 data-i18n-skip，按 RT_I18N.lang 直接生成；交易行沿用 i18n.js 的自动翻译。

(function () {
  const { EN, L, T, addDays, dow, todayLocal } = RT_UTIL;
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WD = { zh: ["一", "二", "三", "四", "五", "六", "日"], en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] };
  const PAGE = 300;   // 一次画这么多笔，「显示更多」再往下加
  const SPEND_ONLY = ["payment", "fee", "income", "benefit", "annual_fee"];   // 类别标签只列消费类（和交易页一致）

  const ui = { q: "", acct: "", cat: "", from: "", to: "", preset: "all", shown: PAGE };

  // ------------------------------------------------------------ 时间段快捷选项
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

  // ------------------------------------------------------------ 筛选
  function matches(t, { ignoreCat = false } = {}) {
    if (ui.acct && t.account_id !== ui.acct) return false;
    if (ui.from && t.date < ui.from) return false;
    if (ui.to && t.date > ui.to) return false;
    if (!ignoreCat && ui.cat && I.info(t).key !== ui.cat) return false;
    const words = ui.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      const hay = `${t.merchant || ""} ${t.name || ""}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  }

  // ------------------------------------------------------------ 画面
  const icSearch = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
  const icClose = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`;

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
            <label class="gs-field">${icSearch}<input type="search" id="gs-q" autocomplete="off" enterkeyhint="search"
              placeholder="${L("搜索商户 / 描述，空格分开可以搜几个词", "Search merchants or descriptions")}"></label>
            <button class="d-btn close" data-gs-close aria-label="${L("关闭", "Close")}" title="${L("关闭（Esc）", "Close (Esc)")}">${icClose}</button>
          </div>
          <div class="gs-filters">
            <select id="gs-card" data-cardselect aria-label="${L("卡片", "Card")}"><option value="">${L("全部卡片", "All cards")}</option></select>
            <span class="gs-dates"><input type="date" id="gs-from" aria-label="${L("开始日期", "Start date")}"><i>${L("至", "to")}</i><input type="date" id="gs-to" aria-label="${L("结束日期", "End date")}"></span>
          </div>
          <div class="gs-presets" role="group" aria-label="${L("时间段", "Date range")}"></div>
        </header>
        <div class="gs-scroll">
          <div class="gs-cats cat-bar" data-i18n-skip></div>
          <div class="gs-sum" data-i18n-skip></div>
          <div id="gs-list"></div>
        </div>
      </div>`;
    document.body.appendChild(el);

    let timer;
    el.querySelector("#gs-q").addEventListener("input", (e) => {
      clearTimeout(timer);
      timer = setTimeout(() => { ui.q = e.target.value; ui.shown = PAGE; renderResults(); }, 120);
    });
    el.querySelector("#gs-card").addEventListener("input", (e) => { ui.acct = e.target.value; ui.shown = PAGE; renderResults(); });
    const onDate = () => {
      let from = el.querySelector("#gs-from").value, to = el.querySelector("#gs-to").value;
      if (from && to && from > to) [from, to] = [to, from];   // 起止填反了：自动对调
      ui.from = from; ui.to = to;
      ui.preset = PRESETS().map(([k]) => k).find((k) => { const [a, b] = presetRange(k); return a === from && b === to; }) || "";
      ui.shown = PAGE; syncDates(); renderResults();
    };
    el.querySelector("#gs-from").addEventListener("change", onDate);
    el.querySelector("#gs-to").addEventListener("change", onDate);
    el.addEventListener("click", onClick);
    return el;
  }

  function onClick(e) {
    if (e.target.closest("[data-gs-close]")) return close();
    const p = e.target.closest("[data-gs-preset]");
    if (p) {
      ui.preset = p.dataset.gsPreset;
      [ui.from, ui.to] = presetRange(ui.preset);
      ui.shown = PAGE; syncDates(); return renderResults();
    }
    const c = e.target.closest("[data-gs-cat]");
    if (c) { ui.cat = ui.cat === c.dataset.gsCat ? "" : c.dataset.gsCat; ui.shown = PAGE; return renderResults(); }
    if (e.target.closest("[data-gs-more]")) { ui.shown += PAGE; return renderList(lastList); }
    if (e.target.closest("[data-gs-reset]")) {
      Object.assign(ui, { q: "", acct: "", cat: "", from: "", to: "", preset: "all", shown: PAGE });
      const el = document.getElementById("gsearch");
      el.querySelector("#gs-q").value = ""; el.querySelector("#gs-card").value = "";
      syncDates(); renderResults(); el.querySelector("#gs-q").focus();
    }
  }

  // 卡片下拉：每次打开按当前账户重建（新连的卡也在）
  function fillCards() {
    const sel = document.querySelector("#gs-card");
    const opts = Object.values(state.accounts).map((a) => `<option value="${esc(a.id)}">${esc(acctLabel(a))}</option>`).join("");
    sel.innerHTML = `<option value="">${L("全部卡片", "All cards")}</option>${opts}`;
    if (ui.acct && !state.accounts[ui.acct]) ui.acct = "";
    sel.value = ui.acct;
  }

  function syncDates() {
    const el = document.getElementById("gsearch");
    el.querySelector("#gs-from").value = ui.from;
    el.querySelector("#gs-to").value = ui.to;
    el.querySelector(".gs-presets").innerHTML = PRESETS().map(([k, label]) =>
      `<button type="button" class="gs-chip${ui.preset === k ? " on" : ""}" data-gs-preset="${k}" aria-pressed="${ui.preset === k}">${label}</button>`).join("");
  }

  let lastList = [];
  function renderResults() {
    const el = document.getElementById("gsearch");
    if (!el || el.hidden) return;
    const base = state.txns.filter((t) => matches(t, { ignoreCat: true }));
    // 类别标签：按当前其他条件下的消费额排序
    const sums = new Map();
    for (const t of base) {
      if (t.amount <= 0) continue;
      const ic = I.info(t);
      if (SPEND_ONLY.includes(ic.key)) continue;
      const s = sums.get(ic.key) || { ...ic, total: 0 };
      s.total += t.amount; sums.set(ic.key, s);
    }
    const cats = [...sums.values()].sort((a, b) => b.total - a.total);
    if (ui.cat && !cats.some((c) => c.key === ui.cat)) {
      // 选中的类别在当前条件下没有消费（比如只有退款）：仍然显示这个标签，方便取消
      const t = base.find((x) => I.info(x).key === ui.cat);
      if (t) cats.push({ ...I.info(t), total: 0 });
    }
    el.querySelector(".gs-cats").innerHTML = cats.length ? `<div class="cat-chips">${cats.map((c) => `
      <button type="button" class="cat-chip ${ui.cat === c.key ? "on" : ""}" data-gs-cat="${esc(c.key)}" style="--c:${c.color}">
        <span class="dot">${I.svg(c.icon)}</span>${esc(T(c.label))}<b>${fmt(c.total)}</b></button>`).join("")}
      ${ui.cat ? `<button type="button" class="cat-chip clear" data-gs-cat="${esc(ui.cat)}">${L("清除类别", "Clear category")} ✕</button>` : ""}</div>` : "";

    const list = ui.cat ? base.filter((t) => I.info(t).key === ui.cat) : base;
    const out = list.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
    const inn = list.filter((t) => t.amount < 0).reduce((s, t) => s - t.amount, 0);
    const active = ui.q.trim() || ui.acct || ui.cat || ui.from || ui.to;
    el.querySelector(".gs-sum").innerHTML = `
      <span><b>${list.length.toLocaleString()}</b> ${L("笔", list.length === 1 ? "transaction" : "transactions")}</span>
      <span>${L("支出", "Spent")} <b>${esc(fmt(out))}</b></span>
      <span>${L("退款 / 还款", "Refunds / payments")} <b>${esc(fmt(inn))}</b></span>
      ${active ? `<button type="button" class="gs-reset" data-gs-reset>${L("清空条件", "Reset")}</button>` : ""}`;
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
    fillCards();
    el.querySelector("#gs-q").value = ui.q;
    syncDates();
    el.hidden = false;
    renderResults();
    document.documentElement.classList.add("d-lock");
    requestAnimationFrame(() => {
      el.classList.add("open");
      const q = el.querySelector("#gs-q");
      q.focus({ preventScroll: true }); q.select();
    });
  }
  function close() {
    const el = document.getElementById("gsearch");
    if (!el || el.hidden) return;
    el.classList.remove("open");
    if (!document.querySelector("#weekly:not([hidden])")) document.documentElement.classList.remove("d-lock");
    setTimeout(() => { el.hidden = true; document.getElementById("btn-search")?.focus({ preventScroll: true }); }, 240);
  }
  const isOpen = () => { const el = document.getElementById("gsearch"); return !!el && !el.hidden; };

  document.addEventListener("click", (e) => { if (e.target.closest?.("#btn-search")) open(); });
  document.addEventListener("keydown", (e) => {
    const detail = document.getElementById("txn-detail");
    if (detail && !detail.hidden) return;   // 交易详情叠在上面时，按键交给它
    if (isOpen()) {
      if (e.key === "Escape") { e.stopPropagation(); if (!document.querySelector(".csel-pop.open")) close(); }
      return;
    }
    // ⌘K / Ctrl+K 随处打开；「/」只在交易页、而且没在输入框里时打开
    const typing = e.target.closest?.("input, textarea, select, [contenteditable]");
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); open(); return; }
    if (e.key === "/" && !typing && document.getElementById("tab-txns")?.classList.contains("active") && !document.querySelector(".d-lock")) { e.preventDefault(); open(); }
  }, true);

  window.RT_SEARCH = { open, close, refresh: () => { if (isOpen()) { fillCards(); renderResults(); } } };
})();
