// Reward Tracker — 按钮进度条：点「同步」「立刻从银行刷新」之后，按钮本身变成进度条。
// · 两层一样的文字：底层是「轨道」配色，上层是「已完成」配色，上层按进度从左往右裁出来（clip-path），
//   文字跨过进度边界时自动换色，任何进度下都看得清。
// · 开始时把宽度锁成「原来的宽度」和「各阶段文案」里最宽的那个，进行中文字怎么变按钮都不抖；结束后再缩回去。
// · 文案可以给几个候选（长 → 短）。锁宽度的按钮先按最长的试：变宽之后这一行会折行、旁边的按钮会被挤窄、
//   或者撑出容器，就退一档（更短的文案）再试，直到不影响别的元素为止（手机上的同步按钮就只剩百分比和 ✓ / ✕）。
// · 宽度由布局决定的按钮（手机上 flex 撑开的「立刻从银行刷新」）不锁宽度：挑放得下的最长候选；
//   按钮宽度变了（转屏、旁边的按钮变宽变窄）再挑一次。
// · 文案由调用方按语言给（L(中文, 英文)），这两层都标了 data-i18n-skip，i18n.js 不去逐帧翻译。
(function () {
  const reduce = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const T = (s) => (window.RT_I18N?.t ? RT_I18N.t(s) : s);
  const MORPH = 320;   // 宽度变化的时长（和 CSS 里 .bp-on / .bp-morph 的 transition 一致）

  // 宽度从 from 平滑变到 to（px）
  function morph(btn, from, to) {
    btn.style.width = `${from}px`;
    btn.getBoundingClientRect();           // 先按旧宽度排一次版，下面改成新宽度才会有过渡
    btn.style.width = `${to}px`;
  }

  // run(btn, { idle, variant, sizes })
  //   idle    结束后恢复的原文案（中文原文，恢复时交给 i18n 翻译）
  //   variant "plain"（普通按钮）| "primary"（主按钮）
  //   sizes   各阶段会出现的 [文案, 数字, 标记]，用来锁宽度；数字写最宽的样子（"99%"、"1:58"）
  // 文案：字符串，或候选数组（长 → 短）；标记："ok" 前面打勾，"bad" 前面打叉
  function run(btn, { idle, variant = "plain", sizes = [] } = {}) {
    btn._bp?.kill();                       // 上一轮还在显示「已同步」：立刻收掉
    clearTimeout(btn._bpT);                // 上一轮的宽度回缩还没做完：直接收尾，下面按自然宽度量
    clearTimeout(btn._bpG);
    btn.classList.remove("bp-morph", "bp-grow");
    btn.style.width = ""; btn.style.flexShrink = "";
    const flexed = parseFloat(getComputedStyle(btn).flexGrow) > 0;
    const w0 = btn.getBoundingClientRect().width;
    // 这一行原来的样子：按钮和容器在哪一行、旁边每个元素多宽、容器有没有被撑出去
    const row = btn.parentElement, sibs = row ? [...row.children].filter((e) => e !== btn) : [];
    const snap = () => ({
      top: btn.getBoundingClientRect().top, rowTop: row ? row.getBoundingClientRect().top : 0,
      over: row ? row.scrollWidth - row.clientWidth : 0, ws: sibs.map((e) => e.getBoundingClientRect().width),
    });
    const s0 = snap();
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    btn.classList.add("bp-on", `bp-${variant}`);
    const layer = '<span class="bp-txt"><span class="bp-lbl"></span><span class="bp-num"></span></span>';
    btn.innerHTML = `<span class="bp-base" data-i18n-skip>${layer}</span><span class="bp-fill" data-i18n-skip aria-hidden="true">${layer}</span>`;
    const txts = btn.querySelectorAll(".bp-txt"), lbls = btn.querySelectorAll(".bp-lbl"), nums = btn.querySelectorAll(".bp-num");

    // ---- 文案：两层同时写
    let raw = null, alts = null, key = null, mark = "", label = null, num = null, level = 0;
    const setLbl = (s) => {
      if (s === label) return;
      label = s;
      lbls.forEach((e) => { e.textContent = s; });
      txts.forEach((e) => e.classList.toggle("bp-bare", !s));   // 没有文字、只有数字或图标
    };
    const setNum = (n) => { if (n !== num) { num = n; nums.forEach((e) => { e.textContent = n; e.hidden = !n; }); } };
    // 锁了宽度的按钮：宽度就是按最长的候选量的，直接用第一个；flex 撑开的按钮：挑放得下的最长那个
    function fit() {
      if (!alts) return;
      if (!flexed || alts.length < 2) { setLbl(alts[0]); return; }
      const t = txts[0];
      for (const s of alts) { setLbl(s); if (t.scrollWidth <= t.clientWidth + 0.5) return; }
    }
    function text(l, n = "", mk = "", { fade = true } = {}) {
      const list = Array.isArray(l) ? l.slice(Math.min(level, l.length - 1)) : [l], k = list.join("\n");
      const resized = n.length !== (num ?? "").length;   // 数字变长变短（出现、消失、多一位），候选要重新挑
      setNum(n);
      if (k === key && mk === mark) { if (resized) fit(); return; }
      const changed = key !== null;
      raw = l; key = k; alts = list; mark = mk;
      txts.forEach((e) => { e.classList.toggle("bp-ok", mk === "ok"); e.classList.toggle("bp-bad", mk === "bad"); });
      fit();
      if (changed && fade && !reduce()) txts.forEach((e) => { e.style.animation = "none"; e.getBoundingClientRect(); e.style.animation = ""; });
    }

    // 锁定宽度：原宽度 vs 各阶段文案。量的时候同步改文字再改回来，浏览器不会画出来
    const widest = (base) => {
      const keep = key === null ? null : [raw, num, mark];
      btn.style.width = "";
      let w = base;   // 原宽度不取整：文案都放得下就一点不变
      for (const [l, n = "", mk = ""] of sizes) { text(l, n, mk, { fade: false }); w = Math.max(w, Math.ceil(btn.getBoundingClientRect().width - 0.05)); }
      key = null; alts = null; raw = null;
      if (keep) text(keep[0], keep[1], keep[2], { fade: false });
      else { setLbl(""); setNum(""); mark = ""; txts.forEach((e) => e.classList.remove("bp-ok", "bp-bad")); }
      return w;
    };
    // 宽度改成 w 之后这一行还和原来一样吗：没折行、旁边没被挤窄、容器没被撑出去
    const fitsRow = (w) => {
      btn.style.width = `${w}px`;
      const s = snap();
      btn.style.width = "";
      return Math.abs(s.top - s0.top) < 1 && Math.abs(s.rowTop - s0.rowTop) < 1 && s.over <= s0.over + 0.5
        && s.ws.every((x, i) => x >= s0.ws[i] - 0.5);
    };
    if (!flexed) {
      const levels = Math.max(1, ...sizes.map(([l]) => (Array.isArray(l) ? l.length : 1)));
      btn.classList.add("bp-measure");     // 量的时候不要过渡动画
      let w = w0;
      for (level = 0; level < levels; level++) { w = widest(w0); if (w <= w0 || fitsRow(w)) break; }
      level = Math.min(level, levels - 1);
      // 先在「没有过渡」的状态下把宽度定在原宽度、排一次版，再打开过渡：
      // 不然浏览器记得的是上面试过的宽度，打开过渡的那一下会从试过的宽度往回缩，变宽的动画就没了
      btn.style.width = `${w0}px`;
      btn.getBoundingClientRect();
      btn.classList.remove("bp-measure");
      btn.style.flexShrink = "0";
      if (reduce()) btn.style.width = `${w}px`;
      else {
        morph(btn, w0, w);
        // 按钮要变宽：文字晚一点出来，等宽度差不多到位（宽度不变时文字马上出来，不空一下）
        if (w > w0 + 0.5) { btn.classList.add("bp-grow"); btn._bpG = setTimeout(() => btn.classList.remove("bp-grow"), MORPH); }
      }
    }

    // ---- 进度：target 是该到的位置，shown 是画出来的位置（每帧往 target 靠，跳变也是平滑的）
    let shown = 0, target = 0, raf = 0, last = 0, driver = null, settling = false, onSettle = null, dead = false, refit = false;
    const pct = () => `${Math.min(99, Math.round(shown * 100))}%`;   // 走满时换成「✓」，不显示 100%
    function frame(now) {
      raf = 0;
      if (dead) return;
      if (refit) { refit = false; fit(); }
      let r = null;
      if (driver) { r = driver(); if (r?.p != null) target = Math.max(target, Math.min(1, r.p)); }
      const dt = last ? Math.min(120, now - last) : 16;
      last = now;
      shown += (target - shown) * (1 - Math.exp(-dt / (settling ? 70 : 120)));
      if (Math.abs(target - shown) < 0.003) shown = target;
      btn.style.setProperty("--p", shown.toFixed(4));
      if (r?.label != null) text(r.label, r.num === "%" ? pct() : r.num ?? "");
      else if (num && num.endsWith("%")) text(raw, pct(), mark);
      if (onSettle && shown === target) { const f = onSettle; onSettle = null; f(); }
      if (driver || shown !== target || onSettle) raf = requestAnimationFrame(frame);
    }
    const kick = () => { if (!raf && !dead) { last = 0; raf = requestAnimationFrame(frame); } };

    // flex 撑开的按钮：宽度变了就重新挑文案（在下一帧挑，不在 ResizeObserver 回调里改布局）
    let ro = null;
    if (flexed && window.ResizeObserver) {
      let lastW = -1;
      ro = new ResizeObserver(() => { const w = btn.clientWidth; if (Math.abs(w - lastW) > 0.5) { lastW = w; refit = true; kick(); } });
      ro.observe(btn);
    }
    // 刚打开页面就自动同步时，网页字体可能还没下载完：字体到了按真实字形再量一次
    if (document.fonts && document.fonts.status !== "loaded") {
      document.fonts.ready.then(() => {
        if (dead || btn._bp !== api) return;
        if (flexed) { refit = true; kick(); } else btn.style.width = `${widest(w0)}px`;
      });
    }

    // 结束：按钮恢复原文案（中文原文交给 i18n 翻译后的版本），宽度平滑缩回
    function restore({ instant = false } = {}) {
      if (dead) return;
      dead = true;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      const w1 = btn.getBoundingClientRect().width;
      clearTimeout(btn._bpG);
      btn.classList.remove("bp-on", `bp-${variant}`, "bp-grow", "bp-done", "bp-fail", "bp-out");
      btn.removeAttribute("aria-busy");
      btn.style.removeProperty("--p");
      btn.innerHTML = "";
      const s = document.createElement("span");
      s.className = "bp-back";
      s.textContent = T(idle);
      btn.append(s);
      btn.disabled = false;
      btn.style.width = "";
      if (!flexed && !instant && !reduce()) {
        const w2 = btn.getBoundingClientRect().width;
        btn.classList.add("bp-morph");
        morph(btn, w1, w2);
        clearTimeout(btn._bpT);
        btn._bpT = setTimeout(() => { btn.classList.remove("bp-morph"); btn.style.width = ""; btn.style.flexShrink = ""; }, MORPH + 40);
      } else btn.style.flexShrink = "";
      if (btn._bp === api) btn._bp = null;
    }
    const timers = [];
    const later = (ms, f) => { timers.push(setTimeout(f, ms)); };

    const api = {
      get p() { return shown; },
      // 每帧调用 fn()，返回 { p, label, num }：p 只会往前走；num 写 "%" 表示显示百分比
      drive(fn) { driver = fn; kick(); },
      set(p, l, n) { driver = null; target = Math.max(target, p); if (l != null) text(l, n ?? ""); kick(); },
      // 走满 → 换成「✓ 完成」→ 停留一会儿 → 恢复原样
      finish(l) {
        if (dead) return Promise.resolve();
        driver = null; target = 1; settling = true;
        return new Promise((res) => {
          onSettle = () => {
            text(l, "", "ok");
            btn.classList.add("bp-done");
            later(1250, () => { btn.classList.add("bp-out"); later(260, () => { restore(); res(); }); });
          };
          kick();
        });
      },
      // 失败：进度退回去，显示「✕ 失败」，停留后恢复
      fail(l) {
        if (dead) return Promise.resolve();
        driver = null; target = 0; settling = true; onSettle = null;
        text(l, "", "bad");
        btn.classList.add("bp-fail");
        kick();
        return new Promise((res) => later(1700, () => { btn.classList.add("bp-out"); later(260, () => { restore(); res(); }); }));
      },
      kill() { timers.forEach(clearTimeout); restore({ instant: true }); },
    };
    btn._bp = api;
    return api;
  }

  window.RT_BTNPROG = { run };
})();
