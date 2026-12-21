// Reward Tracker — 手机上的手势（只在触屏、窄屏时生效，电脑上什么都不改）：
// 1. 在页面内容上左右滑：切换上一个 / 下一个标签页。内容和标签下划线跟着手指走，松手过一半（或甩一下）就切过去。
//    从屏幕最左 / 最右边缘起手的不算（留给 iPhone 的返回手势）；在能横向滚动的区域（积分卡轮播、类别、英文标签栏）、
//    图表、输入框里起手的也不算；交易列表里起手的横滑是翻上 / 下一个月（[data-swipe-step]，见 util.js swipeStep）。
// 2. 在页面最顶上往下拉：同步（和「同步」按钮一样，只从 Worker 取最新数据，不去银行刷新）。
// 3. 标签栏吸顶：往下翻时贴在屏幕顶上，加一条细线。
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const U = window.RT_UTIL;
  const app = $("#app"), nav = $(".tabs"), main = $("main");
  if (!app || !nav || !main) return;

  // iPhone：输入框字号小于 16px 时，一点进去整页会自动放大，还得手动缩回来。加 maximum-scale=1 只关掉这个自动放大，
  // iOS 上双指缩放照样能用（Android 上这个设置会禁止缩放，所以只给 iPhone / iPad）
  if (/iP(hone|ad|od)/.test(navigator.userAgent)) {
    const vp = document.querySelector('meta[name="viewport"]');
    if (vp && !/maximum-scale/.test(vp.content)) vp.content += ", maximum-scale=1";
  }

  const phone = () => matchMedia("(max-width: 640px) and (pointer: coarse)").matches;
  const busy = () => document.documentElement.classList.contains("d-lock") || document.body.classList.contains("editing")
    || $("#settings.open") || $("#app").hidden;
  const EDGE = 22;          // 屏幕边缘这么宽的地方起手不算（iOS 返回手势）
  const LOCK = 10;          // 手指走这么远再判断方向
  const PULL = 72;          // 下拉超过这么多（阻尼之后）松手就同步

  // ---------------------------------------------------------------- 标签栏吸顶时加一条细线
  const sentinel = document.createElement("div");
  sentinel.className = "tabs-sentinel"; sentinel.setAttribute("aria-hidden", "true");
  nav.before(sentinel);
  if (window.IntersectionObserver) {
    new IntersectionObserver(([e]) => nav.classList.toggle("stuck", !e.isIntersecting && e.boundingClientRect.top < 0)).observe(sentinel);
  }
  // 状态栏那一条：一往下翻就换成毛玻璃（style.css「手机顶上的状态栏」），翻回最顶上又变透明，露出主题图案
  let sbRaf = 0;
  const sbSync = () => { sbRaf = 0; document.documentElement.classList.toggle("sb-under", window.scrollY > 2); };
  window.addEventListener("scroll", () => { if (!sbRaf) sbRaf = requestAnimationFrame(sbSync); }, { passive: true });
  sbSync();

  // ---------------------------------------------------------------- 下拉同步的小圆圈
  const ptr = document.createElement("div");
  ptr.className = "ptr"; ptr.setAttribute("aria-hidden", "true"); ptr.dataset.i18nSkip = "";
  ptr.innerHTML = `<span class="ptr-dot"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle class="ptr-ring" cx="12" cy="12" r="8" pathLength="100"/><path class="ptr-arrow" d="M12 8v8m-3.5-3.5L12 16l3.5-3.5"/></svg></span><span class="ptr-txt"></span>`;
  document.body.appendChild(ptr);
  const ring = $(".ptr-ring", ptr), txt = $(".ptr-txt", ptr);
  function showPull(d, armed) {
    ptr.classList.add("on");
    ptr.classList.toggle("armed", armed);
    ptr.style.transform = `translate(-50%, ${Math.min(d, PULL + 24) - 44}px)`;
    ptr.style.opacity = String(Math.min(1, d / 40));
    ring.style.strokeDasharray = `${Math.min(100, (d / PULL) * 100)} 100`;
    txt.textContent = armed ? U.L("松开同步", "Release to sync") : U.L("下拉同步", "Pull to sync");
  }
  function hidePull() {
    ptr.classList.remove("on", "armed", "spin");
    ptr.style.transform = ""; ptr.style.opacity = "";
  }
  async function pullSync() {
    ptr.classList.add("spin"); ptr.classList.remove("armed");
    ptr.style.transform = `translate(-50%, ${PULL - 44}px)`; ptr.style.opacity = "1";
    ring.style.strokeDasharray = "";
    txt.textContent = U.L("同步中", "Syncing");
    U.haptic();
    try { await window.sync?.(); } finally { setTimeout(hidePull, 250); }
  }

  // ---------------------------------------------------------------- 左右滑切标签
  const tabs = () => $$(".tabs button");
  const curIdx = () => tabs().findIndex((b) => b.classList.contains("active"));
  const ink = () => $(".tabs .tab-ink");
  // 下划线跟着手指：在当前标签和要去的标签之间按比例插值
  function moveInk(p, dir) {
    const t = tabs(), i = curIdx(), a = t[i], b = t[i + dir], el = ink();
    if (!a || !el) return;
    if (!b) { el.style.transition = "none"; el.style.transform = `translateX(${a.offsetLeft + dir * p * 18}px)`; return; }
    const x = a.offsetLeft + (b.offsetLeft - a.offsetLeft) * p, w = a.offsetWidth + (b.offsetWidth - a.offsetWidth) * p;
    el.style.transition = "none"; el.style.width = `${w}px`; el.style.transform = `translateX(${x}px)`;
  }
  function resetInk() { const el = ink(); if (el) el.style.transition = ""; window.placeTabInk?.(); }

  let g = null;   // 当前这一下手势
  app.addEventListener("touchstart", (e) => {
    g = null;
    if (!phone() || e.touches.length > 1 || busy()) return;
    const t = e.touches[0], target = e.target;
    if (target.closest("input, select, textarea, [contenteditable], [data-noswipe], .csel-pop, .settings")) return;
    const inMain = main.contains(target) || nav.contains(target);
    const side = inMain && t.clientX > EDGE && t.clientX < innerWidth - EDGE && !target.closest(".chart, [data-swipe-step]") && !U.inHScroll(target, app);
    const pull = scrollY <= 0;
    if (!side && !pull) return;
    g = { x0: t.clientX, y0: t.clientY, t0: Date.now(), side, pull, mode: null, dx: 0, dy: 0, page: $(".tab.active") };
  }, { passive: true });

  app.addEventListener("touchmove", (e) => {
    if (!g) return;
    const t = e.touches[0];
    g.dx = t.clientX - g.x0; g.dy = t.clientY - g.y0;
    if (!g.mode) {
      if (Math.hypot(g.dx, g.dy) < LOCK) return;
      if (g.side && Math.abs(g.dx) > Math.abs(g.dy) * 1.2) g.mode = "side";
      else if (g.pull && g.dy > 0 && g.dy > Math.abs(g.dx) && scrollY <= 0 && !syncing) g.mode = "pull";
      else { g = null; return; }
    }
    if (e.cancelable) e.preventDefault();
    if (g.mode === "side") {
      const dir = g.dx < 0 ? 1 : -1, has = !!tabs()[curIdx() + dir];
      const w = innerWidth, p = Math.min(1, Math.abs(g.dx) / w);
      // 到第一个 / 最后一个标签：阻尼很大，表示没有了
      const shift = has ? g.dx : g.dx * 0.18;
      if (!U.reduced()) {
        g.page.style.transition = "none";
        g.page.style.transform = `translateX(${shift}px)`;
        g.page.style.opacity = String(1 - Math.min(0.6, Math.abs(shift) / w));
        moveInk(has ? p : Math.min(1, Math.abs(shift) / 60), dir);
      }
      if (has && !g.armed && Math.abs(g.dx) > w * 0.3) { g.armed = true; U.haptic(); }
      if (Math.abs(g.dx) < w * 0.3) g.armed = false;
    } else {
      // 阻尼：越往下越拉不动
      const d = Math.max(0, g.dy) * 0.55;
      const armed = d >= PULL;
      if (armed && !g.armed) U.haptic();
      g.armed = armed;
      showPull(d, armed);
    }
  }, { passive: false });

  function end() {
    if (!g || !g.mode) { g = null; return; }
    const { mode, dx, dy, page } = g, ms = Math.max(1, Date.now() - g.t0);
    if (mode === "side") {
      const dir = dx < 0 ? 1 : -1, target = tabs()[curIdx() + dir];
      const go = target && (Math.abs(dx) > innerWidth * 0.3 || (Math.abs(dx) / ms > 0.45 && Math.abs(dx) > 40));
      page.style.transition = ""; page.style.transform = ""; page.style.opacity = "";
      if (go) { window.switchTab(target, dir); if (!g.armed) U.haptic(); }
      else if (!U.reduced()) {
        // 没切过去：弹回原位
        page.animate([{ transform: `translateX(${dx * (target ? 1 : 0.18)}px)` }, { transform: "none" }], { duration: 280, easing: "cubic-bezier(.2, .85, .25, 1)" });
      }
      resetInk();
    } else if (mode === "pull") {
      if (Math.max(0, dy) * 0.55 >= PULL && !syncing) pullSync();
      else hidePull();
    }
    g = null;
  }
  app.addEventListener("touchend", end);
  app.addEventListener("touchcancel", end);
})();
