// Reward Tracker — 统一的自绘下拉：<select>、<input type="month">、<input type="date"> 全部换成同一套按钮 + 弹层。
// 原生控件留在页面里（视觉隐藏），value、FormData、input / change 事件都照旧，其他模块不用改。
// · 桌面：弹层贴着按钮出现，下方放不下就往上翻；手机（≤560px）：底部抽屉。
// · 新渲染出来的控件由 MutationObserver 自动接管；代码里直接赋值 el.value = … 也会同步到按钮上。
// · 卡片下拉（select[data-cardselect]）由 cards.js 注册 "card" 外观，带卡面缩略图。
(function () {
  const { L, pad, iso, parse, addDays, todayLocal, WEEK } = RT_UTIL;
  const SEL = "select:not([data-native]), input[type=month]:not([data-native]), input[type=date]:not([data-native])";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const caret = `<svg class="caret" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
  const calIco = `<svg class="csel-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>`;
  const check = `<svg class="csel-check" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`;
  const arrow = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d < 0 ? "m15 6-6 6 6 6" : "m9 6 6 6-6 6"}"/></svg>`;
  const MON_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WK_EN = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
  const narrow = () => matchMedia("(max-width: 560px)").matches;

  const kinds = {};                 // 外观：name → { valueHTML(sel, opt), optionHTML(sel, opt), cls }
  const wraps = new WeakMap();      // 原生控件 → 外层 .csel
  const typeOf = (el) => (el.tagName === "SELECT" ? "select" : el.type);   // select / month / date
  const kindOf = (el) => (el.hasAttribute("data-cardselect") ? kinds.card : null);

  // ---------------------------------------------------------------- 文案格式
  const monthText = (v) => (v ? L(`${v.slice(0, 4)} 年 ${+v.slice(5, 7)} 月`, `${MON_EN[+v.slice(5, 7) - 1]} ${v.slice(0, 4)}`) : "");
  const dateText = (v) => (v ? L(`${v.slice(0, 4)} 年 ${+v.slice(5, 7)} 月 ${+v.slice(8, 10)} 日`, `${MON_EN[+v.slice(5, 7) - 1]} ${+v.slice(8, 10)}, ${v.slice(0, 4)}`) : "");
  // 「Sapphire Reserve · UR」→ 名字 + 右侧小标签
  function splitLabel(text) {
    const i = text.lastIndexOf(" · ");
    // 带计划标签的是卡名（Sapphire Reserve），和全站卡名一样用 Instrument Serif
    return i > 0 ? `<b class="cname">${esc(text.slice(0, i))}</b><em>${esc(text.slice(i + 3))}</em>` : `<b>${esc(text)}</b>`;
  }
  function labelText(el) {
    const lab = el.closest("label");
    const t = lab ? [...lab.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim() : "";
    return t || el.getAttribute("aria-label") || el.dataset.title || "";
  }

  // ---------------------------------------------------------------- 接管原生控件
  // 代码里 el.value = x / el.selectedIndex = n 时同步按钮（form.reset() 另外监听）
  function hook(el) {
    const proto = Object.getPrototypeOf(el);
    for (const prop of el.tagName === "SELECT" ? ["value", "selectedIndex"] : ["value", "valueAsDate"]) {
      const d = Object.getOwnPropertyDescriptor(proto, prop);
      if (!d?.set) continue;
      Object.defineProperty(el, prop, { configurable: true, get() { return d.get.call(this); }, set(v) { d.set.call(this, v); queue(this); } });
    }
  }
  function enhance(el) {
    const old = wraps.get(el);
    if (old && old.isConnected && old.previousElementSibling === el) return paint(el);
    const kind = kindOf(el), type = typeOf(el);
    const wrap = document.createElement("span");
    wrap.className = `csel csel-${type}${kind?.cls ? " " + kind.cls : ""}`;
    wrap.innerHTML = `<button type="button" class="csel-btn" aria-haspopup="${type === "select" ? "listbox" : "dialog"}" aria-expanded="false"></button>`;
    el.after(wrap);
    el.classList.add("csel-native");
    el.tabIndex = -1;
    el.setAttribute("aria-hidden", "true");
    wraps.set(el, wrap);
    if (!el.__rtHooked) {
      el.__rtHooked = true;
      hook(el);
      // 点 <label> 文字、表单校验聚焦原生控件时，把焦点交给按钮
      el.addEventListener("focus", () => wraps.get(el)?.querySelector(".csel-btn")?.focus());
      el.addEventListener("change", () => queue(el));
    }
    const btn = wrap.firstChild;
    btn.addEventListener("click", (e) => {
      // 用键盘（Enter / 空格）刚选完、焦点回到按钮时，松开按键产生的 click 不要再把它打开
      if (!e.detail && performance.now() - closedAt < 400) return;
      cur?.el === el ? close() : open(el);
    });
    btn.addEventListener("keydown", (e) => {
      if (cur?.el === el) return;
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); open(el); }
    });
    paint(el);
  }
  function paint(el) {
    const wrap = wraps.get(el);
    if (!wrap) return;
    const btn = wrap.querySelector(".csel-btn"), type = typeOf(el), kind = kindOf(el);
    let html;
    if (type === "select") {
      const o = el.selectedOptions[0] || el.options[0];
      html = kind ? kind.valueHTML(el, o) : `<span class="csel-label">${o ? splitLabel(o.textContent) : ""}</span>`;
    } else {
      const v = el.value, ph = el.getAttribute("placeholder") || (type === "month" ? L("选择月份", "Pick a month") : L("选择日期", "Pick a date"));
      html = `${calIco}<span class="csel-label">${v ? `<b>${esc(type === "month" ? monthText(v) : dateText(v))}</b>` : `<b class="ph">${esc(ph)}</b>`}</span>`;
    }
    btn.innerHTML = html + caret;
    btn.disabled = el.disabled;
    const t = labelText(el);
    if (t) btn.setAttribute("aria-label", t); else btn.removeAttribute("aria-label");
    if (cur?.el === el) render();
  }
  const pending = new Set();
  function queue(el) {
    if (!pending.size) queueMicrotask(() => { const l = [...pending]; pending.clear(); l.forEach((x) => x.isConnected && paint(x)); });
    pending.add(el);
  }
  function enhanceAll(root = document) {
    if (root.matches?.(SEL)) enhance(root);
    root.querySelectorAll?.(SEL).forEach(enhance);
  }

  // ---------------------------------------------------------------- 弹层（全局一个）
  const pop = document.createElement("div");
  pop.className = "csel-pop"; pop.hidden = true;
  const scrim = document.createElement("div");
  scrim.className = "csel-scrim"; scrim.hidden = true;
  document.body.append(scrim, pop);
  let cur = null;       // { el, type, view, active }
  let closeTimer, closedAt = 0;

  function open(el) {
    if (el.disabled) return;
    if (cur) close(false);
    clearTimeout(closeTimer);
    const type = typeOf(el), v = el.value || "";
    cur = { el, type, sheet: narrow(), active: -1, view: type === "month" ? +(v || todayLocal()).slice(0, 4) : (v || todayLocal()).slice(0, 7) };
    if (type === "date") cur.focus = v || todayLocal();
    if (type === "month") cur.focus = v || todayLocal().slice(0, 7);
    pop.className = `csel-pop csel-pop-${type}${kindOf(el)?.cls ? " " + kindOf(el).cls : ""}${cur.sheet ? " sheet" : ""}`;
    pop.setAttribute("role", type === "select" ? "listbox" : "dialog");
    pop.hidden = false; scrim.hidden = !cur.sheet;
    render();
    place();
    wraps.get(el)?.classList.add("open");
    wraps.get(el)?.querySelector(".csel-btn")?.setAttribute("aria-expanded", "true");
    if (type === "select") {
      cur.active = Math.max(0, items().findIndex((o) => o.classList.contains("on")));
      mark(true);
    }
    void pop.offsetWidth;
    pop.classList.add("open"); scrim.classList.add("open");
  }
  function close(refocus = true) {
    if (!cur) return;
    const { el } = cur;
    const wrap = wraps.get(el);
    wrap?.classList.remove("open");
    wrap?.querySelector(".csel-btn")?.setAttribute("aria-expanded", "false");
    pop.classList.remove("open"); scrim.classList.remove("open");
    closedAt = performance.now();
    closeTimer = setTimeout(() => { if (!cur) { pop.hidden = true; scrim.hidden = true; pop.innerHTML = ""; } }, 220);
    cur = null;
    if (refocus && el.isConnected) wrap?.querySelector(".csel-btn")?.focus({ preventScroll: true });
  }
  function choose(v) {
    const { el } = cur;
    close();
    if (el.value === v) return;
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // ---- 内容
  function render() {
    const { el, type, sheet } = cur;
    const title = sheet ? `<div class="csel-sheet-head"><span class="csel-grab"></span><b>${esc(labelText(el) || (type === "select" ? L("请选择", "Choose") : type === "month" ? L("选择月份", "Choose month") : L("选择日期", "Choose date")))}</b></div>` : "";
    if (type === "select") {
      const kind = kindOf(el);
      let html = "";
      for (const node of el.children) {
        if (node.tagName === "OPTGROUP") {
          html += `<div class="csel-group" role="presentation">${esc(node.label)}</div>`;
          for (const o of node.children) html += optHTML(el, o, kind, true);
        } else html += optHTML(el, node, kind, false);
      }
      pop.innerHTML = `${title}<div class="csel-list">${html}</div>`;
      const list = pop.querySelector(".csel-list");
      list.addEventListener("scroll", () => fade(list), { passive: true });
      requestAnimationFrame(() => fade(list));
    } else if (type === "month") pop.innerHTML = title + monthHTML();
    else pop.innerHTML = title + dateHTML();
  }
  function optHTML(el, o, kind, inGroup) {
    const on = o.value === el.value && o.selected;
    return `<div class="csel-opt${on ? " on" : ""}${inGroup ? " in-group" : ""}${o.disabled ? " off" : ""}" role="option" aria-selected="${on}" data-v="${esc(o.value)}">${kind ? kind.optionHTML(el, o) : `<span class="csel-label">${splitLabel(o.textContent)}</span>`}${check}</div>`;
  }
  function monthHTML() {
    const { el, view, focus } = cur;
    const v = el.value, now = todayLocal().slice(0, 7);
    const mon = L(["1 月", "2 月", "3 月", "4 月", "5 月", "6 月", "7 月", "8 月", "9 月", "10 月", "11 月", "12 月"], MON_EN);
    const cells = mon.map((m, i) => {
      const k = `${view}-${pad(i + 1)}`;
      return `<button type="button" class="cp-cell${k === v ? " on" : ""}${k === now ? " now" : ""}${k === focus ? " focus" : ""}" data-v="${k}" ${outOfRange(k) ? "disabled" : ""}>${m}</button>`;
    }).join("");
    return `<div class="cp-head"><button type="button" class="cp-nav" data-nav="-1" aria-label="${L("上一年", "Previous year")}">${arrow(-1)}</button><b>${view}${L(" 年", "")}</b><button type="button" class="cp-nav" data-nav="1" aria-label="${L("下一年", "Next year")}">${arrow(1)}</button></div>
      <div class="cp-months">${cells}</div>
      <div class="cp-foot"><button type="button" class="cp-link" data-v="${now}">${L("本月", "This month")}</button></div>`;
  }
  function dateHTML() {
    const { el, view, focus } = cur;
    const v = el.value, t = todayLocal();
    const first = `${view}-01`;
    const start = addDays(first, -((parse(first).getDay() + 6) % 7));
    let cells = "";
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i);
      cells += `<button type="button" class="cp-day${d.slice(0, 7) !== view ? " out" : ""}${d === v ? " on" : ""}${d === t ? " now" : ""}${d === focus ? " focus" : ""}" data-v="${d}" ${outOfRange(d) ? "disabled" : ""}>${+d.slice(8)}</button>`;
    }
    const head = L(`${view.slice(0, 4)} 年 ${+view.slice(5)} 月`, `${MON_EN[+view.slice(5) - 1]} ${view.slice(0, 4)}`);
    return `<div class="cp-head"><button type="button" class="cp-nav" data-nav="-1" aria-label="${L("上个月", "Previous month")}">${arrow(-1)}</button><b>${head}</b><button type="button" class="cp-nav" data-nav="1" aria-label="${L("下个月", "Next month")}">${arrow(1)}</button></div>
      <div class="cp-dow">${L(WEEK, WK_EN).map((w, i) => `<span${i > 4 ? ' class="wk"' : ""}>${w}</span>`).join("")}</div>
      <div class="cp-days">${cells}</div>
      <div class="cp-foot"><button type="button" class="cp-link" data-v="${t}" ${outOfRange(t) ? "disabled" : ""}>${L("今天", "Today")}</button>${el.required ? "" : `<button type="button" class="cp-link muted" data-v="">${L("清除", "Clear")}</button>`}</div>`;
  }
  function outOfRange(v) {
    const { el, type } = cur, n = type === "month" ? 7 : 10;
    return (el.min && v < el.min.slice(0, n)) || (el.max && v > el.max.slice(0, n));
  }
  function shiftView(d) {
    if (cur.type === "month") cur.view += d;
    else { const p = parse(`${cur.view}-01`); p.setMonth(p.getMonth() + d); cur.view = iso(p).slice(0, 7); }
    render();
  }
  function fade(list) {
    list.classList.toggle("fade-top", list.scrollTop > 2);
    list.classList.toggle("fade-bot", list.scrollTop + list.clientHeight < list.scrollHeight - 2);
  }

  // ---- 位置：桌面贴按钮（放不下就翻到上方），手机是底部抽屉
  function place() {
    if (!cur) return;
    if (cur.sheet) { pop.style.cssText = ""; return; }
    const btn = wraps.get(cur.el)?.querySelector(".csel-btn");
    if (!btn) return close(false);
    const r = btn.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return close(false);
    // 下拉列表至少和按钮一样宽；月份、日期面板用固定宽度（日期格是正方形，太宽会显得空）
    const w = Math.min(innerWidth - 16, cur.type === "select" ? Math.max(r.width, kindOf(cur.el) ? 260 : 200) : cur.type === "month" ? 280 : 304);
    pop.style.width = `${w}px`;
    pop.style.maxHeight = "";
    const left = Math.min(Math.max(8, r.left), innerWidth - w - 8);
    const h = pop.scrollHeight;
    const below = innerHeight - r.bottom - 12, above = r.top - 12;
    const up = h > below && above > below;
    const room = Math.max(160, up ? above : below);
    pop.style.left = `${left}px`;
    pop.style.top = up ? "" : `${r.bottom + 6}px`;
    pop.style.bottom = up ? `${innerHeight - r.top + 6}px` : "";
    pop.style.maxHeight = `${Math.min(room, 420)}px`;
    pop.classList.toggle("up", up);
    const list = pop.querySelector(".csel-list");
    if (list) fade(list);
  }

  // ---- 键盘焦点（下拉列表）
  const items = () => [...pop.querySelectorAll(".csel-opt:not(.off)")];
  function mark(scroll) {
    const list = items();
    list.forEach((o, i) => o.classList.toggle("active", i === cur.active));
    if (scroll && list[cur.active]) list[cur.active].scrollIntoView({ block: "nearest" });
  }

  // ---------------------------------------------------------------- 事件
  // 手机上在月份 / 日期选择器里左右滑 = 按一下上一个 / 下一个箭头（月份翻年、日期翻月）；下拉列表不接管
  RT_UTIL.swipeStep(pop, {
    skip: () => !cur || cur.type === "select",
    go: (dir) => cur && shiftView(dir),
    move: () => pop.querySelector(".cp-months, .cp-days"),
  });
  pop.addEventListener("click", (e) => {
    e.stopPropagation();                       // 别让设置面板、「不计入分析」弹窗把这次点击当成点在外面
    if (!cur) return;
    const nav = e.target.closest("[data-nav]");
    if (nav) return shiftView(+nav.dataset.nav);
    const o = e.target.closest("[data-v]");
    if (o && !o.disabled && !o.classList.contains("off")) choose(o.dataset.v);
  });
  pop.addEventListener("mousemove", (e) => {
    const o = e.target.closest(".csel-opt");
    if (!o || !cur) return;
    const i = items().indexOf(o);
    if (i >= 0 && i !== cur.active) { cur.active = i; mark(false); }
  });
  scrim.addEventListener("click", (e) => { e.stopPropagation(); close(); });
  // 点在弹层和按钮以外的地方：关闭（pointerdown，比别的 click 处理先到）
  document.addEventListener("pointerdown", (e) => {
    if (!cur || pop.contains(e.target) || e.target === scrim) return;
    if (wraps.get(cur.el)?.contains(e.target)) return;
    close(false);
  }, true);
  // 键盘：捕获阶段处理，Esc 只关下拉，不连带关掉外面的弹窗
  addEventListener("keydown", (e) => {
    if (!cur) return;
    const k = e.key;
    if (k === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); return close(); }
    if (k === "Tab") return close(false);
    if (cur.type === "select") {
      const n = items().length;
      if (!n) return;
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[k];
      if (step) cur.active = Math.min(n - 1, Math.max(0, cur.active + step));
      else if (k === "Home") cur.active = 0;
      else if (k === "End") cur.active = n - 1;
      else if (k === "Enter" || k === " ") { const o = items()[cur.active]; if (o) choose(o.dataset.v); }
      else if (k.length === 1 && /\S/.test(k)) {
        // 按首字母跳转
        const list = items(), q = k.toLowerCase();
        const j = list.findIndex((o, i) => i > cur.active && o.textContent.trim().toLowerCase().startsWith(q));
        const f = j >= 0 ? j : list.findIndex((o) => o.textContent.trim().toLowerCase().startsWith(q));
        if (f >= 0) cur.active = f;
      } else return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (cur) mark(true);
      return;
    }
    // 月份 / 日期：方向键移动，Enter 选中，PageUp / PageDown 翻页
    const month = cur.type === "month";
    const mv = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: month ? -3 : -7, ArrowDown: month ? 3 : 7 }[k];
    if (mv) {
      if (month) { const p = parse(`${cur.focus}-01`); p.setMonth(p.getMonth() + mv); cur.focus = iso(p).slice(0, 7); cur.view = +cur.focus.slice(0, 4); }
      else { cur.focus = addDays(cur.focus, mv); cur.view = cur.focus.slice(0, 7); }
      render();
    } else if (k === "PageUp" || k === "PageDown") shiftView(k === "PageUp" ? -1 : 1);
    else if (k === "Enter" || k === " ") { if (!outOfRange(cur.focus)) choose(cur.focus); }
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);
  addEventListener("scroll", (e) => { if (cur && !cur.sheet && !pop.contains(e.target)) place(); }, true);
  addEventListener("resize", () => { if (cur) { if (cur.sheet !== narrow()) close(false); else place(); } });
  // form.reset() 不走 value 属性，单独补一次
  document.addEventListener("reset", (e) => setTimeout(() => e.target.querySelectorAll?.(".csel-native").forEach(paint)), true);

  // 新渲染的控件自动接管；select 里的选项变了（重画、翻译）就重画按钮
  new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === "childList") {
        m.addedNodes.forEach((n) => { if (n.nodeType === 1 && n !== pop && n !== scrim && !pop.contains(n)) enhanceAll(n); });
        const s = m.target.closest?.("select");
        if (s && wraps.has(s)) queue(s);
      } else if (m.type === "characterData") {
        const s = m.target.parentElement?.closest("select");
        if (s && wraps.has(s)) queue(s);
      } else if (m.type === "attributes" && wraps.has(m.target)) queue(m.target);
    }
    if (cur && !cur.el.isConnected) close(false);
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["disabled"] });

  enhanceAll();

  window.RT_SELECT = {
    enhanceAll,
    refresh: (root = document) => root.querySelectorAll(".csel-native").forEach(paint),
    kind: (name, def) => { kinds[name] = def; document.querySelectorAll("select[data-cardselect]").forEach((s) => { wraps.delete(s); s.nextElementSibling?.classList.contains("csel") && s.nextElementSibling.remove(); enhance(s); }); },
    close: () => close(false),
  };
})();
