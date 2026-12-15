// Reward Tracker — 各模块共用的小工具，在其他模块之前加载：
// 本地日期（全部按本地日历日 YYYY-MM-DD，周一为一周第一天）、不算消费的类别、中英文文案、抽屉面板的下拉关闭。
(function () {
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const dow = (s) => (parse(s).getDay() + 6) % 7;   // 周一 = 0
  const todayLocal = () => iso(new Date());
  const WEEK = ["一", "二", "三", "四", "五", "六", "日"];

  // 还款 / 转账 / 收入 / 银行费用：不算消费
  const NO_SPEND = new Set(["LOAN_PAYMENTS", "TRANSFER_IN", "TRANSFER_OUT", "INCOME", "BANK_FEES"]);

  // 自己按语言出文案的模块用（其余模块写中文，由 i18n.js 翻译）
  const EN = () => window.RT_I18N?.lang === "en";
  const LOC = () => (EN() ? "en-US" : "zh-CN");
  const L = (zh, en) => (EN() ? en : zh);
  const T = (s) => (window.RT_I18N?.t ? RT_I18N.t(s) : s);

  // 手机上的抽屉面板（交易明细、账户详情）：按住顶部把手或内容顶部往下拖，超过 100px 或甩得快就关闭
  function swipeToClose(el, close, { fadeBackdrop = false } = {}) {
    const panel = el.querySelector(".d-panel"), body = el.querySelector(".d-body"), backdrop = el.querySelector(".d-backdrop");
    let y0 = null, dy = 0, t0 = 0;
    panel.addEventListener("touchstart", (e) => {
      if (!matchMedia("(max-width: 640px)").matches) return;
      if (body.scrollTop > 0 && !e.target.closest(".d-grab, .d-nav")) return;
      y0 = e.touches[0].clientY; dy = 0; t0 = Date.now(); panel.style.transition = "none";
    }, { passive: true });
    panel.addEventListener("touchmove", (e) => {
      if (y0 == null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      panel.style.transform = `translateY(${dy}px)`;
      if (fadeBackdrop) backdrop.style.opacity = String(Math.max(0, 1 - dy / 400));
    }, { passive: true });
    panel.addEventListener("touchend", () => {
      if (y0 == null) return;
      panel.style.transition = ""; backdrop.style.opacity = "";
      const fast = dy / Math.max(1, Date.now() - t0) > 0.6;
      if (dy > 100 || (fast && dy > 30)) close(); else panel.style.transform = "";
      y0 = null;
    });
  }

  window.RT_UTIL = { pad, iso, parse, addDays, dow, todayLocal, WEEK, NO_SPEND, EN, LOC, L, T, swipeToClose };
})();
