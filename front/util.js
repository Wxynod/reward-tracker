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

  // 交易日期 = 刷卡那天。Plaid 的 date 是入账日（晚 1–3 天），authorized_date 才是刷卡日；
  // 没有授权日的（Citi 经 Plaid 不给）只能用入账日。香港 Amex / 汇丰导入时 date 本来就是交易日
  const txDay = (t) => t.authorized_date || t.date;
  // 统计用的交易（分析、周报、交易页汇总）：
  // · 去掉处理中（Pending）的：很多是预授权（酒店、加油、餐厅小费前），金额偏高，还可能撤销，入账后再算
  // · 日期换成刷卡日；原来的入账日留在 post_date
  const settled = (list) => list.filter((t) => !t.pending)
    .map((t) => (t.authorized_date && t.authorized_date !== t.date ? { ...t, date: t.authorized_date, post_date: t.date } : t));

  // 还款 / 转账 / 收入 / 银行费用：不算消费
  const NO_SPEND = new Set(["LOAN_PAYMENTS", "TRANSFER_IN", "TRANSFER_OUT", "INCOME", "BANK_FEES"]);

  // 自己按语言出文案的模块用（其余模块写中文，由 i18n.js 翻译）
  const EN = () => window.RT_I18N?.lang === "en";
  const LOC = () => (EN() ? "en-US" : "zh-CN");
  const L = (zh, en) => (EN() ? en : zh);
  const T = (s) => (window.RT_I18N?.t ? RT_I18N.t(s) : s);

  // ---- 手机手势的小工具（mobile.js 和各个抽屉共用）
  const narrowTouch = () => matchMedia("(max-width: 640px)").matches;
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  // 手指按下的地方在一个能横向滚动的区域里（积分卡轮播、类别、英文标签栏…）：横滑留给它自己
  function inHScroll(el, stop) {
    for (; el && el !== stop && el.nodeType === 1; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
    }
    return false;
  }
  // 轻触感：Android 用震动；iPhone（iOS 18 起）点一下隐藏的系统开关会有一下轻触感，旧系统什么都不发生
  let hapEl = null;
  function haptic() {
    try {
      if (navigator.vibrate) { navigator.vibrate(8); return; }
      if (!/iP(hone|ad|od)/.test(navigator.userAgent)) return;
      if (!hapEl) {
        hapEl = document.createElement("label");
        hapEl.setAttribute("aria-hidden", "true");
        hapEl.style.cssText = "position:fixed;left:-99px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden";
        hapEl.innerHTML = '<input type="checkbox" switch tabindex="-1">';
        document.body.appendChild(hapEl);
      }
      hapEl.click();
    } catch { /* 没有就算了 */ }
  }

  // ---- 手机返回键 / 返回手势：先关掉最上面的抽屉，而不是直接退出 App
  // 打开抽屉时 backOpen(名字, 关闭函数) 记一条历史；用按钮关掉时 backClose(名字) 把这条历史退掉
  const layers = [];
  let popping = false, skipPops = 0;
  const backOn = () => matchMedia("(pointer: coarse)").matches;
  function backOpen(key, close) {
    if (!backOn() || layers.some((l) => l.key === key)) return;
    layers.push({ key, close });
    try { history.pushState({ rtLayer: layers.length }, ""); } catch { layers.pop(); }
  }
  function backClose(key) {
    const i = layers.findIndex((l) => l.key === key);
    if (i < 0) return;
    layers.splice(i, 1);
    if (!popping) { skipPops++; history.back(); }
  }
  addEventListener("popstate", () => {
    if (skipPops > 0) { skipPops--; return; }
    const top = layers.pop();
    if (!top) return;
    popping = true;
    try { top.close(); } finally { popping = false; }
  });

  // 手机上的抽屉面板（交易明细、账户详情）：
  // 按住顶部把手或内容顶部往下拖，超过 100px 或甩得快就关闭；
  // 给了 step 时，左右滑翻上一笔 / 下一笔（step.can(±1) 判断还有没有，step.go(±1) 翻过去），内容跟着手指走。
  // 手指先走 10px 再定方向：竖着走就是下拉关闭，横着走就是翻页，不会两个一起动。
  function swipeToClose(el, close, { fadeBackdrop = false, step = null } = {}) {
    const panel = el.querySelector(".d-panel"), body = el.querySelector(".d-body"), backdrop = el.querySelector(".d-backdrop");
    let x0 = null, y0 = 0, dx = 0, dy = 0, t0 = 0, mode = null, canDown = false;
    panel.addEventListener("touchstart", (e) => {
      if (!narrowTouch() || e.touches.length > 1) return;
      canDown = !(body.scrollTop > 0 && !e.target.closest(".d-grab, .d-nav"));
      const canSide = step && !e.target.closest(".d-nav, input, select, textarea, [data-noswipe]") && !inHScroll(e.target, panel);
      if (!canDown && !canSide) return;
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = dy = 0; t0 = Date.now();
      mode = null; panel._side = canSide;
    }, { passive: true });
    panel.addEventListener("touchmove", (e) => {
      if (x0 == null) return;
      dx = e.touches[0].clientX - x0; dy = e.touches[0].clientY - y0;
      if (!mode) {
        if (Math.hypot(dx, dy) < 10) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.2 && panel._side) mode = "side";
        else if (dy > 0 && Math.abs(dy) >= Math.abs(dx) && canDown) { mode = "down"; panel.style.transition = "none"; }
        else { x0 = null; return; }
      }
      if (mode === "down") {
        if (e.cancelable) e.preventDefault();
        const d = Math.max(0, dy);
        panel.style.transform = `translateY(${d}px)`;
        if (fadeBackdrop) backdrop.style.opacity = String(Math.max(0, 1 - d / 400));
      } else {
        if (e.cancelable) e.preventDefault();
        const dir = dx < 0 ? 1 : -1;
        // 到头了：只给一点点阻尼，表示翻不过去
        const k = step.can(dir) ? 1 : 0.25;
        if (!reduced()) { body.style.transition = "none"; body.style.transform = `translateX(${dx * k}px)`; body.style.opacity = String(1 - Math.min(0.5, Math.abs(dx * k) / 600)); }
      }
    }, { passive: false });
    const end = () => {
      if (x0 == null) return;
      x0 = null;
      const ms = Math.max(1, Date.now() - t0);
      if (mode === "down") {
        panel.style.transition = ""; backdrop.style.opacity = "";
        const fast = dy / ms > 0.6;
        if (dy > 100 || (fast && dy > 30)) close(); else panel.style.transform = "";
      } else if (mode === "side") {
        const dir = dx < 0 ? 1 : -1, fast = Math.abs(dx) / ms > 0.5;
        if ((Math.abs(dx) > 70 || (fast && Math.abs(dx) > 30)) && step.can(dir)) {
          haptic();
          if (reduced()) { body.style.transform = body.style.opacity = ""; step.go(dir); }
          else {
            // 旧内容往手指方向滑出去，新内容从另一边滑进来
            body.style.transition = "transform .16s ease-in, opacity .16s ease-in";
            body.style.transform = `translateX(${dir * -60}%)`; body.style.opacity = "0";
            setTimeout(() => {
              step.go(dir);
              body.style.transition = "none"; body.style.transform = `translateX(${dir * 40}%)`;
              void body.offsetWidth;
              body.style.transition = "transform .3s cubic-bezier(.2, .85, .25, 1), opacity .24s ease";
              body.style.transform = ""; body.style.opacity = "";
            }, 150);
          }
        } else {
          body.style.transition = "transform .3s cubic-bezier(.2, .85, .25, 1), opacity .2s ease";
          body.style.transform = ""; body.style.opacity = "";
        }
      }
      mode = null;
    };
    panel.addEventListener("touchend", end);
    panel.addEventListener("touchcancel", end);
  }

  // 手机上左右滑 = 按一下「上一个 / 下一个」箭头（交易列表翻月、周报翻周、账单日历翻月、日期 / 月份选择器翻页）。
  // 手指先走 10px 再定方向：横着走才算翻页，竖着走（上下滚动）和点按都不触发；内容跟着手指走，
  // 松手超过 60px 或甩一下就翻。在这些区域里起手的横滑不再切换标签页（mobile.js 认 [data-swipe-step]）。
  // can(dir) 判断那个方向还能不能翻，go(dir) 翻过去，move() 返回跟手移动的元素（翻页后会再取一次），skip(target) 为真时不接管。
  function swipeStep(area, { can = () => true, go, move = () => area, skip = null }) {
    area.setAttribute("data-swipe-step", "");
    let g = null;
    const settle = (el) => {
      if (!el) return;
      el.style.transition = "transform .3s cubic-bezier(.2, .85, .25, 1), opacity .2s ease";
      el.style.transform = ""; el.style.opacity = "";
    };
    area.addEventListener("touchstart", (e) => {
      g = null;
      if (e.touches.length > 1) return;
      const t = e.target, p = e.touches[0];
      if (t.closest("input, select, textarea, [contenteditable], [data-noswipe]") || inHScroll(t, area) || skip?.(t)) return;
      if (p.clientX < 22 || p.clientX > innerWidth - 22) return;   // 屏幕边缘留给 iPhone 的返回手势
      g = { x0: p.clientX, y0: p.clientY, t0: Date.now(), dx: 0, mode: null, el: null };
    }, { passive: true });
    area.addEventListener("touchmove", (e) => {
      if (!g) return;
      const p = e.touches[0];
      g.dx = p.clientX - g.x0;
      const dy = p.clientY - g.y0;
      if (!g.mode) {
        if (Math.hypot(g.dx, dy) < 10) return;
        if (Math.abs(g.dx) > Math.abs(dy) * 1.2) { g.mode = "side"; g.el = move(); }
        else { g = null; return; }
      }
      if (e.cancelable) e.preventDefault();
      const dir = g.dx < 0 ? 1 : -1, k = can(dir) ? 1 : 0.25;   // 到头了：只给一点点阻尼
      if (g.el && !reduced()) {
        g.el.style.transition = "none";
        g.el.style.transform = `translateX(${g.dx * k}px)`;
        g.el.style.opacity = String(1 - Math.min(0.5, Math.abs(g.dx * k) / 600));
      }
    }, { passive: false });
    const end = () => {
      if (!g || !g.mode) { g = null; return; }
      const { dx, el } = g, ms = Math.max(1, Date.now() - g.t0);
      g = null;
      const dir = dx < 0 ? 1 : -1, fast = Math.abs(dx) / ms > 0.5;
      if (!((Math.abs(dx) > 60 || (fast && Math.abs(dx) > 30)) && can(dir))) return settle(el);
      haptic();
      if (!el || reduced()) { if (el) el.style.transform = el.style.opacity = ""; return go(dir); }
      // 旧内容往手指方向滑出去，新内容从另一边滑进来
      el.style.transition = "transform .14s ease-in, opacity .14s ease-in";
      el.style.transform = `translateX(${dir * -40}%)`; el.style.opacity = "0";
      setTimeout(() => {
        el.style.transition = "none"; el.style.transform = ""; el.style.opacity = "";
        go(dir);
        const n = move();
        if (!n) return;
        n.style.transition = "none"; n.style.transform = `translateX(${dir * 30}%)`; n.style.opacity = "0";
        void n.offsetWidth;
        settle(n);
      }, 130);
    };
    area.addEventListener("touchend", end);
    area.addEventListener("touchcancel", end);
  }

  window.RT_UTIL = { pad, iso, parse, addDays, dow, todayLocal, WEEK, NO_SPEND, EN, LOC, L, T, txDay, settled, swipeToClose, swipeStep, inHScroll, haptic, backOpen, backClose, narrowTouch, reduced };
})();
