// Reward Tracker — 开屏加载进度条。index.html 里 #boot 紧跟着这个脚本，首帧就能看到。
// 进度按真实的加载阶段走，不是定时器假装：
//   scripts 页面脚本：后面每个 <script src> 加载完（或失败）算一份，总数写在 #boot 的 data-scripts 上
//   data    账户和交易：/api/data（app.js load() 里标记）
//   rates   汇率：ingest() 里人民币 / 港币报价
//   render  画页面
//   extras  商户 logo 和卡面图片（各算一份，最多等 4 秒）
// 没登录时只有 scripts 一段，走满就显示登录页。
// 每段的份量按这台设备最近几次的耗时（rt_boot_ms，滑动平均）分配，进度条走得比较匀；
// 一段在等网络、中间没有回报时，在这段之内慢慢往前挪，最多挪到这段的 90%，不会越过还没完成的阶段。
// 任何一段失败都不会卡住：app.js 出错、加载失败、登录过期都会收起；另外最多 12 秒一定收起。
(function () {
  const el = document.getElementById("boot");
  if (!el) return;
  const KEY = "rt_boot_ms";
  const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let en = false;
  try { en = localStorage.getItem("rt_lang") === "en"; } catch { /* 隐私模式 */ }
  const LABEL = {
    scripts: ["正在加载页面", "Loading the app"],
    data: ["正在读取账户和交易", "Loading accounts and transactions"],
    rates: ["正在获取汇率", "Getting exchange rates"],
    render: ["正在整理页面", "Laying out your dashboard"],
    extras: ["正在载入卡面和商户图标", "Loading card images and logos"],
    done: ["完成", "Ready"],
  };
  const label = (k) => LABEL[k][en ? 1 : 0];

  // 和 app.js 的 cfg.token 一样的判断：有没过期的登录就会接着读数据
  let signedIn = false;
  try { const s = JSON.parse(localStorage.getItem("rt_session") || "null"); signedIn = !!(s && s.exp > Date.now() && s.token); } catch { /* ignore */ }
  const ORDER = signedIn ? ["scripts", "data", "rates", "render", "extras"] : ["scripts"];

  // 各段份量：最近耗时（毫秒），没有记录时用默认值
  const DEF = { scripts: 700, data: 900, rates: 400, render: 200, extras: 700 };
  let hist = {};
  try { hist = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { hist = {}; }
  const expect = (k) => { const v = +hist[k]; return v > 30 && v < 30e3 ? v : DEF[k]; };
  const weight = (k) => Math.max(expect(k), 150);
  const total = ORDER.reduce((s, k) => s + weight(k), 0);
  const startOf = {};
  { let acc = 0; for (const k of ORDER) { startOf[k] = acc / total; acc += weight(k); } }
  const spanOf = (k) => weight(k) / total;

  const bar = el.querySelector(".boot-fill"), txt = el.querySelector(".boot-stage"), pct = el.querySelector(".boot-pct");
  el.setAttribute("lang", en ? "en" : "zh-CN");

  let cur = "scripts", t0 = performance.now(), parts = 0, partsDone = 0;
  let shown = 0, finished = false, raf = 0;
  const took = {};

  let scriptsTotal = +el.dataset.scripts || 1, scriptsDone = 0;
  parts = scriptsTotal;

  // 这一段已经完成的比例：有份数的按份数；在等网络的按时间慢慢挪（最多 90%）
  function inStage() {
    const t = performance.now() - t0;
    const creep = 0.9 * (1 - Math.exp(-t / (expect(cur) * 0.7)));
    if (cur === "scripts") return Math.min(1, scriptsDone / scriptsTotal);
    if (parts > 0) return Math.max(Math.min(1, partsDone / parts) * 0.98, Math.min(creep, (partsDone + 0.9) / parts));
    return creep;
  }
  function paint(p) {
    shown = Math.max(shown, Math.min(1, p));
    const n = Math.round(shown * 100);
    bar.style.transform = `scaleX(${shown})`;
    pct.textContent = `${n}%`;
    el.setAttribute("aria-valuenow", String(n));
  }
  function frame() {
    raf = 0;
    if (finished) return;
    paint(startOf[cur] + spanOf(cur) * inStage());
    raf = requestAnimationFrame(frame);
  }
  function setLabel(k) {
    txt.textContent = label(k);
    el.setAttribute("aria-valuetext", label(k));
  }

  // 换到下一段：上一段记下耗时；只会往前走，不会退回
  function stage(name, count = 0) {
    if (finished || !(name in startOf) || ORDER.indexOf(name) < ORDER.indexOf(cur)) return;
    const now = performance.now();
    if (name !== cur) { took[cur] = now - t0; t0 = now; cur = name; }
    parts = count; partsDone = 0;
    setLabel(name);
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function tick() { if (!finished && cur !== "scripts") partsDone++; }

  // 后面的脚本加载完 / 失败（load、error 不冒泡，在捕获阶段听）
  function onRes(e) {
    if (e.target && e.target.tagName === "SCRIPT" && e.target.src) {
      scriptsDone++;
      if (scriptsDone > scriptsTotal) scriptsTotal = scriptsDone;
    }
  }
  document.addEventListener("load", onRes, true);
  document.addEventListener("error", onRes, true);

  let doneP = null;
  // done(false)：这一段是等超时才收起的，耗时不记
  function done(record = true) {
    if (doneP) return doneP;
    finished = true;
    window.RT_BOOT.active = false;
    took[cur] = performance.now() - t0;
    if (raf) cancelAnimationFrame(raf);
    document.removeEventListener("load", onRes, true);
    document.removeEventListener("error", onRes, true);
    clearTimeout(cap);
    // 正常走完的才记耗时（出错、超时收起的不算，免得把下次的进度条带偏）
    if (record === true && cur === ORDER[ORDER.length - 1]) {
      const next = { ...hist };
      for (const k of ORDER) if (took[k] != null) next[k] = Math.round(hist[k] > 30 ? 0.6 * hist[k] + 0.4 * took[k] : took[k]);
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
    }
    setLabel("done");
    paint(1);
    el.classList.add("boot-full");
    const fill = reduce ? 0 : 240, fade = reduce ? 120 : 420;
    doneP = new Promise((resolve) => setTimeout(() => {
      el.classList.add("boot-out");
      el.setAttribute("aria-busy", "false");
      resolve();
      setTimeout(() => el.remove(), fade);
    }, fill));
    return doneP;
  }

  // 保险：最多 12 秒（之后数据回来照样会画出来）；app.js 没接手（加载失败或出错）时，页面解析完就收起
  const cap = setTimeout(() => done(false), 12e3);
  document.addEventListener("DOMContentLoaded", () => setTimeout(() => {
    if (finished) return;
    if (cur === "scripts") done(false);
  }, 0));

  setLabel("scripts");
  raf = requestAnimationFrame(frame);
  window.RT_BOOT = { active: true, stage, tick, done };
})();
