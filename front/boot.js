// Reward Tracker — 开屏加载进度条。index.html 里 #boot 紧跟着这个脚本，首帧就能看到。
// 进度按真实的加载阶段走，不是定时器假装：
//   scripts 页面脚本：后面每个 <script src> 加载完（或失败）算一份，总数写在 #boot 的 data-scripts 上
//   data    账户和交易：/api/data（app.js load() 里标记）
//   rates   汇率：ingest() 里人民币 / 港币报价（fx.js）
//   render  画页面
//   extras  商户 logo 和卡面图片（各算一份，最多等 4 秒）
// 没登录时只有 scripts 一段，走满就显示登录页。
// 进度条上每段一个节点（等距），这一段读完节点就点亮，全部点亮才算加载完成；百分比和进度条一致。
// 一段在等网络、中间没有回报时，在这段之内慢慢往前挪，最多挪到这段的 90%，不会越过还没点亮的节点。
// 每段要等多久按这台设备最近几次的耗时（rt_boot_ms，滑动平均）估计，只影响段内往前挪的快慢。
// 节点下面是一个小终端：每开始读一个脚本 / 接口就加一行，读完在行尾打 ✓ 和耗时，旧的行往上滚、在上边缘淡掉。
// 任何一段失败都不会卡住：app.js 出错、加载失败、登录过期都会收起；另外最多 12 秒一定收起。
(function () {
  const el = document.getElementById("boot");
  if (!el) return;
  const KEY = "rt_boot_ms";
  const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let en = false;
  try { en = localStorage.getItem("rt_lang") === "en"; } catch { /* 隐私模式 */ }
  el.setAttribute("lang", en ? "en" : "zh-CN");

  // 和 app.js 的 cfg.token 一样的判断：有没过期的登录就会接着读数据
  let signedIn = false;
  try { const s = JSON.parse(localStorage.getItem("rt_session") || "null"); signedIn = !!(s && s.exp > Date.now() && s.token); } catch { /* ignore */ }
  const ORDER = signedIn ? ["scripts", "data", "rates", "render", "extras"] : ["scripts"];

  // 各段份量：最近耗时（毫秒），没有记录时用默认值
  const DEF = { scripts: 700, data: 900, rates: 400, render: 200, extras: 700 };
  let hist = {};
  try { hist = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { hist = {}; }
  const expect = (k) => { const v = +hist[k]; return v > 30 && v < 30e3 ? v : DEF[k]; };
  // 节点等距：没登录时是「脚本 → 登录」，登录页出来时第二个点亮
  const NODES = signedIn ? ORDER : ["scripts", "login"];
  const N = NODES.length;
  const startOf = {};
  ORDER.forEach((k, i) => { startOf[k] = i / N; });
  const spanOf = () => 1 / N;

  const bar = el.querySelector(".boot-fill"), pct = el.querySelector(".boot-pct"), term = el.querySelector(".boot-term");

  // ---------------------------------------------------------------- 节点
  const NAME = en
    ? { scripts: "scripts", data: "data", rates: "rates", render: "view", extras: "images", login: "sign-in" }
    : { scripts: "脚本", data: "数据", rates: "汇率", render: "渲染", extras: "图片", login: "登录" };
  const nodeEl = {};
  const nodesBox = el.querySelector(".boot-nodes");
  if (nodesBox) NODES.forEach((k, i) => {
    const li = document.createElement("li");
    li.style.left = `${((i + 1) / N) * 100}%`;
    li.innerHTML = "<b></b><span></span>";
    li.querySelector("span").textContent = NAME[k];
    nodesBox.appendChild(li);
    nodeEl[k] = li;
  });
  const mark = (k, cls) => { const li = nodeEl[k]; if (li) { li.classList.remove("cur", "on", "skip"); if (cls) li.classList.add(cls); } };
  mark(NODES[0], "cur");

  // ---------------------------------------------------------------- 终端
  // 每一行：「› 动作 对象」，读完在后面打「✓ 123ms」，失败打「✕」。DOM 里只留最近 8 行，看得见的是最下面三四行。
  const VERB = en
    ? { load: "load", get: "GET", rates: "rates", render: "render", done: "ready" }
    : { load: "加载", get: "GET", rates: "汇率", render: "渲染", done: "完成" };
  const lines = new Map();
  function line(key, verb, what) {
    if (!term || lines.has(key)) return;
    const row = document.createElement("div");
    row.className = "boot-line run";
    row.innerHTML = '<span class="bl-p">›</span> <span class="bl-v"></span> <span class="bl-w"></span><span class="bl-s"></span>';
    row.querySelector(".bl-v").textContent = verb;
    row.querySelector(".bl-w").textContent = what;
    row._t = performance.now();
    term.appendChild(row);
    lines.set(key, row);
    while (term.children.length > 8) term.firstElementChild.remove();
    el.setAttribute("aria-valuetext", `${verb} ${what}`);
  }
  // ms 不给时按这一行出现到现在算；脚本给的是浏览器记下的下载耗时（预加载时下载比插进页面早）
  function end(key, ok = true, ms) {
    const row = lines.get(key);
    if (!row || !row.classList.contains("run")) return;
    row.classList.remove("run");
    row.classList.add(ok ? "ok" : "bad");
    row.querySelector(".bl-s").textContent = ok ? ` ✓ ${Math.max(1, Math.round(ms ?? performance.now() - row._t))}ms` : " ✕";
  }

  // ---------------------------------------------------------------- 进度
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

  // 脚本：解析器插进来时加一行，加载完打勾（开屏自己加行也是 DOM 变化，只理会新插进来的 <script>）
  const fileOf = (src) => { try { return new URL(src, location.href).pathname.split("/").pop() || src; } catch { return src; } };
  const seen = new WeakSet();
  function scanScripts(records) {
    if (records && !records.some((r) => [...r.addedNodes].some((n) => n.nodeName === "SCRIPT"))) return;
    for (const sc of document.querySelectorAll("script[src]")) {
      if (seen.has(sc) || sc === document.currentScript || /boot\.js/.test(sc.src)) continue;
      seen.add(sc);
      // app.js 之后的几个脚本和 /api/data 同时在读，不再加行，免得把正在读的接口挤出终端
      if (!finished && cur === "scripts") line(sc, VERB.load, fileOf(sc.src));
    }
  }
  const mo = typeof MutationObserver === "function" ? new MutationObserver(scanScripts) : null;
  mo?.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", () => mo?.disconnect());

  // 后面的脚本加载完 / 失败（load、error 不冒泡，在捕获阶段听）
  function onRes(e) {
    if (e.target && e.target.tagName === "SCRIPT" && e.target.src) {
      scriptsDone++;
      if (scriptsDone > scriptsTotal) scriptsTotal = scriptsDone;
      let ms;
      try { ms = performance.getEntriesByName(e.target.src, "resource")[0]?.duration; } catch { /* ignore */ }
      end(e.target, e.type === "load", ms || undefined);
    }
  }
  document.addEventListener("load", onRes, true);
  document.addEventListener("error", onRes, true);

  // 各段在终端里的那一行
  const STAGE_LINE = {
    data: [VERB.get, "/api/data"],
    rates: [VERB.rates, "fx.js · CNY / HKD"],
    render: [VERB.render, "app.js"],
  };
  let stageKeys = [];

  // 换到下一段：上一段记下耗时、打勾；只会往前走，不会退回
  // count：这一段分几份；也可以给组件名的数组，每份回来时 tick(名字)，那一行打勾
  function stage(name, count = 0) {
    if (finished || !(name in startOf) || ORDER.indexOf(name) < ORDER.indexOf(cur)) return;
    const now = performance.now();
    if (name !== cur) {
      took[cur] = now - t0; t0 = now;
      // 跳过去的段（理论上不会有）和刚读完的这段都点亮
      for (let i = ORDER.indexOf(cur); i < ORDER.indexOf(name); i++) mark(ORDER[i], "on");
      cur = name;
      mark(cur, "cur");
    }
    for (const k of stageKeys) end(k);
    stageKeys = [];
    parts = Array.isArray(count) ? count.length : count; partsDone = 0;
    if (Array.isArray(count)) for (const n of count) { const k = "x:" + n; line(k, VERB.get, n); stageKeys.push(k); }
    else if (STAGE_LINE[name]) { const k = "s:" + name; line(k, ...STAGE_LINE[name]); stageKeys.push(k); }
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function tick(name) {
    if (finished || cur === "scripts") return;
    partsDone++;
    if (name != null) end("x:" + name);
  }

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
    mo?.disconnect();
    clearTimeout(cap);
    // 正常走完的才记耗时（出错、超时收起的不算，免得把下次的进度条带偏）
    if (record === true && cur === ORDER[ORDER.length - 1]) {
      const next = { ...hist };
      for (const k of ORDER) if (took[k] != null) next[k] = Math.round(hist[k] > 30 ? 0.6 * hist[k] + 0.4 * took[k] : took[k]);
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
    }
    // 读完最后一段才全部点亮；出错、超时、登录过期收起时，没读完的节点保持暗着，正在读的那行打 ✕
    const complete = record === true && cur === ORDER[ORDER.length - 1];
    for (const k of stageKeys) end(k, complete);
    const ci = NODES.indexOf(cur);
    NODES.forEach((k, i) => { if (i >= ci) mark(k, complete ? "on" : "skip"); });
    if (complete) {
      line("done", "✓", VERB.done);
      lines.get("done")?.classList.replace("run", "fin");
      paint(1);
      el.classList.add("boot-full");
    }
    const fill = reduce || !complete ? 0 : 360, fade = reduce ? 120 : 420;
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

  raf = requestAnimationFrame(frame);
  window.RT_BOOT = { active: true, stage, tick, done };
})();
