// Reward Tracker — 周报：每周一到周日为一期，周日当天出具。
// 「分析」页顶部是最新一期的入口卡片，点开是完整周报（按周翻页、所有历史周报目录、选卡、按类别 / 按商户、最大几笔、本周积分）。
// 所有周报都由已有交易实时算出，不另外存储；选卡存在 localStorage rt_weekly_excl（存「排除的卡」，以后新加的卡默认算进去）。
// 用到 app.js 的全局：state、R、I、B、fmt、fmtOrig、esc、cardName、creditAccounts、earningsGroup、earningsGroupInfo、programLogo、RT_CARDS、RT_DETAIL。
// 文案：整块带 data-i18n-skip，中英文都在这里按 RT_I18N.lang 直接生成（类别名走 RT_I18N.t）。

(function () {
  const { NO_SPEND, EN, L, T, addDays, dow, todayLocal, settled } = RT_UTIL;   // 日期：本地日历日，周一为一周第一天
  const KEY = "rt_weekly_excl";
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WD = { zh: ["一", "二", "三", "四", "五", "六", "日"], en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] };
  const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ------------------------------------------------------------ 日期
  const weekStart = (s) => addDays(s, -dow(s));
  // 最新一期：周日 ≤ 今天的那一周（周日当天出具当周）
  const latestWeek = () => { const t = todayLocal(); return dow(t) === 6 ? weekStart(t) : addDays(weekStart(t), -7); };
  const nextIssue = () => addDays(latestWeek(), 13);

  const md = (s) => (EN() ? `${MON[+s.slice(5, 7) - 1]} ${+s.slice(8)}` : `${+s.slice(5, 7)}月${+s.slice(8)}日`);
  function rangeLabel(ws, withYear) {
    const we = addDays(ws, 6), sameMonth = ws.slice(0, 7) === we.slice(0, 7);
    const y = withYear || ws.slice(0, 4) !== todayLocal().slice(0, 4) ? we.slice(0, 4) : "";
    if (EN()) return `${md(ws)} – ${sameMonth ? +we.slice(8) : md(we)}${y ? `, ${y}` : ""}`;
    return `${y ? `${y} 年 ` : ""}${md(ws)} – ${sameMonth ? `${+we.slice(8)}日` : md(we)}`;
  }
  const shortRange = (ws) => { const we = addDays(ws, 6); return `${+ws.slice(5, 7)}/${+ws.slice(8)} – ${+we.slice(5, 7)}/${+we.slice(8)}`; };

  // ------------------------------------------------------------ 选卡
  const cards = () => creditAccounts().slice().sort((a, b) =>
    `${a.institution}|${cardName(a)}|${a.mask}`.localeCompare(`${b.institution}|${cardName(b)}|${b.mask}`));
  function excluded() { try { return new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch { return new Set(); } }
  function saveExcluded(set) { try { localStorage.setItem(KEY, JSON.stringify([...set])); } catch { /* 隐私模式 */ } window.RT_PUSH?.sync(); }
  const selected = () => { const ex = excluded(); return cards().filter((a) => !ex.has(a.id)); };

  // ------------------------------------------------------------ 数据
  // 消费 = 信用卡上已入账的购物净额（退款冲减；还款、转账、费用、年费、权益返现、处理中的不算），按刷卡日归周，和「分析」页口径一致
  function spendOf(ids) {
    return settled(state.txns.filter((t) => ids.has(t.account_id) && !NO_SPEND.has(t.category) && !R.isBenefitCredit(t) && !R.isAnnualFee(t) && !window.RT_IGNORE?.isIgnored(t)));
  }
  function weeksIndex(list) {
    const by = new Map();
    for (const t of list) { const w = weekStart(t.date); (by.get(w) || by.set(w, []).get(w)).push(t); }
    return by;
  }
  function weekStats(ws, by) {
    const list = by.get(ws) || [];
    const daily = [0, 0, 0, 0, 0, 0, 0];
    let net = 0, refunds = 0, buys = 0;
    for (const t of list) {
      net += t.amount; daily[dow(t.date)] += t.amount;
      if (t.amount < 0) refunds += t.amount; else buys++;
    }
    return { ws, list, daily, net, refunds, buys };
  }
  function groupBy(list, keyFn) {
    const m = new Map();
    for (const t of list) {
      const k = keyFn(t); const g = m.get(k) || { k, v: 0, n: 0, t };
      g.v += t.amount; if (t.amount > 0) g.n++; m.set(k, g);
    }
    return m;
  }
  const weekTotal = (ws, by) => (by.get(ws) || []).reduce((s, t) => s + t.amount, 0);

  // 比较基准：这一周之前 n 周的平均周消费（滚动，不含这一周）。没有消费的周按 0 算；
  // 数据从周中开始的第一周不完整，不算进去。数据不足 n 周时按已有的完整周平均，k 是实际周数。
  function baseline(ws, by, firstFull, n) {
    let sum = 0, k = 0;
    for (let i = 1; i <= n; i++) {
      const w = addDays(ws, -7 * i);
      if (w < firstFull) break;
      sum += weekTotal(w, by); k++;
    }
    return k ? { n, k, avg: sum / k, from: addDays(ws, -7 * k), to: addDays(ws, -1) } : null;
  }

  // 柱状图的两条参考线：上季度（近 13 周）、过去一年（近 52 周）的日均 = 周平均 ÷ 7
  function benchRefs(bases) {
    const [q, y] = bases;
    return [
      q && { v: q.avg / 7, cls: "q", label: L("上季度日均", "Past quarter avg"), short: L("上季度", "Qtr") },
      y && (!q || y.k > q.k) && { v: y.avg / 7, cls: "y", label: L("过去一年日均", "Past year avg"), short: L("过去一年", "Year") },
    ].filter(Boolean);
  }
  // 数据里第一个完整周（数据从周中开始时，那一周不完整，不算进平均）
  function firstFullWeek(list, fallback) {
    if (!list.length) return fallback;
    const earliest = list.reduce((m, t) => (t.date < m ? t.date : m), fallback);
    return dow(earliest) === 0 ? weekStart(earliest) : addDays(weekStart(earliest), 7);
  }
  const basesOf = (ws, by, firstFull) => [baseline(ws, by, firstFull, 13), baseline(ws, by, firstFull, 52)];

  const catKey = (t) => I.info(t).key;
  const merchKey = (t) => (t.merchant || t.name || "").trim();

  // 本周积分：按积分计划合计（现金返现合并成 Cash Back）
  function weekEarn(list) {
    const m = new Map();
    for (const t of list) {
      const e = state.earn?.get(t.id);
      if (!e || e.cat === "none" || !e.earned) continue;
      const g = earningsGroup(e.program);
      m.set(g, (m.get(g) || 0) + e.earned);
    }
    return [...m].filter(([, v]) => Math.abs(v) > 0.004).sort((a, b) => {
      const ua = earningsGroupInfo(a[0]).unit === "cash", ub = earningsGroupInfo(b[0]).unit === "cash";
      return ua === ub ? b[1] - a[1] : ua ? 1 : -1;
    });
  }

  // ------------------------------------------------------------ 小部件
  const money = (v) => fmt(v);
  const money0 = (v) => fmt(v).replace(/\.00$/, "");
  const deltaChip = (cur, prev, cls = "") => {
    if (!prev && !cur) return "";
    const d = cur - prev;
    if (Math.abs(d) < 0.005) return `<span class="wk-delta flat ${cls}">${L("与上周持平", "Same as last week")}</span>`;
    const pct = prev > 0 ? Math.round((d / prev) * 100) : null;
    const up = d > 0;
    return `<span class="wk-delta ${up ? "up" : "down"} ${cls}">
      <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="${up ? "M6 2.5 10 8H2z" : "M6 9.5 2 4h8z"}" fill="currentColor"/></svg>
      ${L(`比上周${up ? "多" : "少"} `, up ? "Up " : "Down ")}<b>${money(Math.abs(d))}</b>${pct != null && Math.abs(pct) < 1000 ? ` · ${Math.abs(pct)}%` : ""}</span>`;
  };
  const catIcon = (t, ic, size = "") => {
    const srcs = [B.url(t), t.logo].filter(Boolean);
    const brand = srcs.length
      ? `<img class="blogo" src="${esc(srcs[0])}" ${srcs[1] ? `data-fallback="${esc(srcs[1])}"` : ""} alt="" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" onload="brandLoaded(this)" onerror="brandFail(this)"><span class="cat-dot">${I.svg(ic.icon)}</span>`
      : "";
    return `<div class="cat-icon ${size}" style="--c:${ic.color}">${I.svg(ic.icon)}${brand}</div>`;
  };

  // 周一到周日的柱子；refs 是参考线（上季度 / 过去一年的日均）。
  // 标签都靠右：最高那条线的标签放在线上方，其余放在线下方，两条线挨得再近标签也不会叠住
  function bars(st, refs = [], { mini = false } = {}) {
    const vals = st.daily.map((v) => Math.max(0, v));
    refs = refs.filter((r) => r.v > 0);
    const max = Math.max(...vals, ...refs.map((r) => r.v), 1);
    const topV = Math.max(...refs.map((r) => r.v));   // 低的那条贴近底部时（标签会压到星期）也放上方，前提是离高的那条够远
    const top = vals.indexOf(Math.max(...vals));
    const t0 = todayLocal();
    const cols = vals.map((v, i) => {
      const day = addDays(st.ws, i), future = day > t0;
      const h = v > 0 ? Math.max(3, (v / max) * 100) : 0;
      return `<div class="wk-col${i === top && v > 0 ? " top" : ""}${future ? " future" : ""}" title="${esc(md(day))} · ${esc(money(st.daily[i]))}">
        ${mini ? "" : `<span class="wk-v">${v > 0 ? esc(money0(Math.round(v))) : ""}</span>`}
        <span class="wk-bar"><i style="--h:${h}%;--d:${i * 40}ms"></i></span>
        ${mini ? "" : `<span class="wk-d">${WD[EN() ? "en" : "zh"][i]}</span>`}
      </div>`;
    }).join("");
    const refLines = refs.map((r) => `<span class="wk-avg ${r.cls} ${r.v === topV || (r.v / max < 0.12 && (topV - r.v) / max > 0.15) ? "above" : "below"}" style="--y:${(r.v / max).toFixed(4)}" title="${esc(r.label)} ${esc(money(r.v))}">${mini ? "" : `<em data-full="${esc(r.label)} ${esc(money0(Math.round(r.v)))}" data-short="${esc(r.short || r.label)} ${esc(money0(Math.round(r.v)))}">${esc(r.label)} ${esc(money0(Math.round(r.v)))}</em>`}</span>`).join("");
    return `<div class="wk-bars${mini ? " mini" : ""}"><div class="wk-plot">${refLines}${cols}</div></div>`;
  }

  // ------------------------------------------------------------ 参考线标签避让
  // 渲染后按真实尺寸给每条参考线的标签找位置：
  //  1. 先排好线的上下：最高那条首选标在线上方，其余标在线下方；
  //  2. 沿日期找「凹进去」的地方：候选位置对齐到某一天正中、两天之间，或贴图表左右边，
  //     哪里柱子矮、标签盖不到柱子就放哪里（同样干净时靠右）；
  //  3. 首选那一侧找不到干净的位置就翻到另一侧；还放不下才换简短文字（「上季度 $78」）。
  // 金额、星期、另一个标签、图表边界是硬约束（绝不能压）；盖住柱子按面积扣分。
  const LBL = { hard: 1e4, bar: 2, flip: 150, short: 400, far: 0.1, crossLine: 40 };
  function layoutRefs(root) {
    root?.querySelectorAll(".wk-bars:not(.mini) .wk-plot").forEach(placeLabels);
  }
  function placeLabels(plot) {
    const W = plot.clientWidth, H = plot.clientHeight;
    if (!W || !H) return;
    const lines = [...plot.querySelectorAll(".wk-avg")].filter((l) => l.querySelector("em"));
    if (!lines.length) return;
    // 用 getBoundingClientRect 取小数坐标，换算回图表自己的坐标系（面板滑入的 transform 不影响）
    const P = plot.getBoundingClientRect(), k = P.width / plot.offsetWidth || 1;
    const rel = (r) => ({ x: (r.left - P.left) / k, y: (r.top - P.top) / k, w: r.width / k, h: r.height / k });
    const box = (x, y, w, h) => ({ x, y, w, h });
    const grow = (b, dx, dy) => box(b.x - dx, b.y - dy, b.w + 2 * dx, b.h + 2 * dy);
    const inter = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    const texts = [...plot.querySelectorAll(".wk-v, .wk-d")].filter((n) => n.textContent.trim()).map((n) => grow(rel(n.getBoundingClientRect()), 2, 1));
    const cols = [...plot.querySelectorAll(".wk-bar")].map((b) => {
      const r = rel(b.getBoundingClientRect()), h = (b.firstElementChild?.offsetHeight || 0);  // 填充高度不受生长动画影响
      return { cx: r.x + r.w / 2, fill: box(r.x, r.y + r.h - h, r.w, h) };
    });
    const ys = lines.map((l) => rel(l.getBoundingClientRect()).y);
    const order = ys.map((y, i) => i).sort((i, j) => ys[i] - ys[j] || i - j);   // 从上到下
    const cands = lines.map((l, li) => {
      const em = l.querySelector("em"), y0 = ys[li], L0 = rel(l.getBoundingClientRect());
      const preferAbove = order[0] === li;
      const out = [];
      for (const [variant, extra] of [["full", 0], ["short", LBL.short]]) {
        em.textContent = em.dataset[variant] || em.textContent;
        const w = em.offsetWidth, h = em.offsetHeight;
        if (!w) continue;
        const xMin = 0, xMax = W - w, clamp = (x) => Math.min(xMax, Math.max(xMin, x));
        // 候选横向位置：贴右、贴左、对齐某一天、对齐两天之间
        const xs = new Set([xMax, xMin]);
        cols.forEach((c, i) => {
          xs.add(clamp(c.cx - w / 2));
          if (cols[i + 1]) xs.add(clamp((c.cx + cols[i + 1].cx) / 2 - w / 2));
          xs.add(clamp(c.cx - w + 8)); xs.add(clamp(c.cx - 8));          // 右端 / 左端落在这一天
        });
        for (const above of [true, false]) {
          const y = above ? y0 - 3 - h : y0 + 4;
          for (const x of xs) {
            const b = box(x, y, w, h);
            let s = extra + (xMax - x) * LBL.far + (above === preferAbove ? 0 : LBL.flip);
            s += (Math.max(0, -y) + Math.max(0, y + h - H)) * LBL.hard;
            for (const t of texts) s += inter(b, t) * LBL.hard;
            for (const c of cols) s += inter(b, c.fill) * LBL.bar;
            ys.forEach((ly, j) => { if (j !== li && ly > y && ly < y + h) s += LBL.crossLine; });
            out.push({ variant, above, b, s, top: y - y0 - l.clientTop, left: x - L0.x });
          }
        }
      }
      em.textContent = em.dataset.full || em.textContent;
      return out.sort((p, q) => p.s - q.s).slice(0, 24);
    });
    // 所有标签一起挑：各自前 24 个候选组合，标签之间至少留 3px
    let best = null;
    const walk = (i, picked, score) => {
      if (best && score >= best.score) return;
      if (i === cands.length) { best = { picked: picked.slice(), score }; return; }
      for (const c of cands[i]) {
        let s = score + c.s;
        for (const p of picked) s += inter(c.b, grow(p.b, 3, 2)) * LBL.hard;
        picked.push(c); walk(i + 1, picked, s); picked.pop();
      }
    };
    walk(0, [], 0);
    if (!best) return;
    best.picked.forEach((c, i) => {
      const l = lines[i], em = l.querySelector("em");
      em.textContent = em.dataset[c.variant];
      l.classList.toggle("above", c.above); l.classList.toggle("below", !c.above);
      Object.assign(em.style, { left: `${c.left}px`, right: "auto", top: `${c.top}px`, bottom: "auto" });
    });
  }
  // 尺寸变化（旋转屏幕、拖窗口）、字体加载完成后重新排
  const plotRO = typeof ResizeObserver === "function" ? new ResizeObserver((es) => es.forEach((e) => placeLabels(e.target))) : null;
  function watchPlots(root) {
    plotRO?.disconnect();
    root?.querySelectorAll(".wk-bars:not(.mini) .wk-plot").forEach((p) => plotRO?.observe(p));
    layoutRefs(root);
    document.fonts?.ready.then(() => layoutRefs(root));
  }

  // ------------------------------------------------------------ 多选下拉（卡片）
  function mselLabel(sel, all) {
    if (!sel.length) return `<b>${L("未选卡片", "No cards")}</b><small>${L("至少选一张", "Pick at least one")}</small>`;
    if (sel.length === all.length) return `<b>${L("全部卡片", "All cards")}</b><small>${all.length} ${L("张", all.length === 1 ? "card" : "cards")}</small>`;
    if (sel.length === 1) { const a = sel[0]; return `<b class="cname">${esc(cardName(a))}${a.mask ? `&nbsp;<small>··${esc(a.mask)}</small>` : ""}</b><small class="cinst">${esc(a.institution)}</small>`; }
    return `<b>${sel.length} ${L("张卡", "cards")}</b><small class="cinst">${sel.slice(0, 3).map((a) => esc(cardName(a))).join(", ")}${sel.length > 3 ? "…" : ""}</small>`;
  }
  function mselFaces(sel) {
    const show = sel.slice(0, 3);
    if (!show.length) return `<span class="msel-faces none"><span class="cc cc-xs cc-all"><i></i><i></i><i></i></span></span>`;
    return `<span class="msel-faces n${show.length}">${show.map((a) => RT_CARDS.face(a, "xs")).join("")}</span>`;
  }
  function msel(open) {
    const all = cards(), ex = excluded(), sel = all.filter((a) => !ex.has(a.id));
    return `<div class="msel${open ? " open" : ""}" data-msel>
      <button type="button" class="msel-btn" data-msel-toggle aria-haspopup="listbox" aria-expanded="${open ? "true" : "false"}">
        ${mselFaces(sel)}<span class="msel-label">${mselLabel(sel, all)}</span>
        <svg class="caret" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>
      </button>
      <div class="msel-menu" role="listbox" aria-multiselectable="true">
        <div class="msel-head">
          <span>${L("选择卡片", "Cards")} <em>${sel.length}/${all.length}</em></span>
          <span class="msel-quick">
            <button type="button" data-msel-all ${sel.length === all.length ? "disabled" : ""}>${L("全选", "Select all")}</button>
            <button type="button" data-msel-none ${!sel.length ? "disabled" : ""}>${L("全不选", "Clear")}</button>
          </span>
        </div>
        <div class="msel-list">${all.map((a, i) => `
          <button type="button" class="msel-opt${ex.has(a.id) ? "" : " on"}" role="option" aria-selected="${!ex.has(a.id)}" data-msel-id="${esc(a.id)}" style="--i:${i}">
            <span class="msel-check" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg></span>
            ${RT_CARDS.face(a, "xs")}
            <span class="msel-name"><b class="cname">${esc(cardName(a))}${a.mask ? `&nbsp;<small>··${esc(a.mask)}</small>` : ""}</b><small class="cinst">${esc(a.institution)}</small></span>
          </button>`).join("")}
        </div>
      </div>
    </div>`;
  }

  // ------------------------------------------------------------ 入口卡片（分析页顶部）
  function entry() {
    const all = cards();
    if (!all.length) return "";
    const sel = selected(), ids = new Set(sel.map((a) => a.id));
    const ws = latestWeek(), list = spendOf(ids), by = weeksIndex(list);
    const st = weekStats(ws, by), prev = weekStats(addDays(ws, -7), by);
    const refs = benchRefs(basesOf(ws, by, firstFullWeek(list, ws)));
    const body = !sel.length
      ? `<p class="wk-entry-empty">${L("周报里还没选卡片，点开选卡。", "No cards selected for the weekly report — open it to pick cards.")}</p>`
      : `<div class="wk-entry-num"><b class="wk-big">${esc(money(st.net))}</b>${deltaChip(st.net, prev.net)}</div>
         <p class="wk-entry-sub">${st.buys} ${L("笔消费", st.buys === 1 ? "purchase" : "purchases")} · ${L("日均", "daily avg")} ${esc(money(st.net / 7))}</p>`;
    return `<button type="button" class="wk-entry" data-wk-open data-i18n-skip>
      <span class="wk-entry-main">
        <span class="wk-kicker"><i></i>${L("周报 · 每周日出具", "Weekly · every Sunday")}</span>
        <span class="wk-entry-range">${esc(rangeLabel(ws))}</span>
        ${body}
      </span>
      ${sel.length ? bars(st, refs, { mini: true }) : ""}
      <span class="wk-entry-go"><span>${L("查看周报", "Open")}
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg></span>
        <small>${L("下一期", "Next")} ${esc(md(nextIssue()))}</small></span>
    </button>`;
  }

  // ------------------------------------------------------------ 完整周报
  const ui = { ws: null, view: "cat", archive: false, menu: false, dir: 0, all: false };

  function report() {
    const all = cards(), sel = selected(), ids = new Set(sel.map((a) => a.id));
    const latest = latestWeek();
    const list = spendOf(ids), by = weeksIndex(list);
    const first = list.length ? weekStart(list.reduce((m, t) => (t.date < m ? t.date : m), latest)) : latest;
    const firstFull = firstFullWeek(list, latest);
    if (!ui.ws || ui.ws > latest) ui.ws = latest;
    if (ui.ws < first) ui.ws = first;
    const ws = ui.ws, st = weekStats(ws, by), prev = weekStats(addDays(ws, -7), by);
    const atFirst = ws <= first, atLatest = ws >= latest;

    const head = `
      <header class="wk-head">
        <div class="wk-title">
          <span class="wk-kicker"><i></i>${L("周报", "Weekly report")}</span>
          <div class="wk-nav">
            <button class="d-btn" data-wk-step="-1" ${atFirst ? "disabled" : ""} aria-label="${L("上一周", "Previous week")}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg></button>
            <button class="wk-range" data-wk-archive aria-expanded="${ui.archive}">${esc(rangeLabel(ws))}<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg></button>
            <button class="d-btn" data-wk-step="1" ${atLatest ? "disabled" : ""} aria-label="${L("下一周", "Next week")}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg></button>
            ${atLatest ? "" : `<button class="btn small" data-wk-latest>${L("最新一期", "Latest")}</button>`}
          </div>
          ${archive(by, first, latest)}
        </div>
        <div class="wk-tools">${msel(ui.menu)}
          <button class="d-btn close" data-wk-close aria-label="${L("关闭", "Close")}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
        </div>
      </header>`;

    if (!all.length) return head + `<div class="wk-empty">${L("连接信用卡后，这里会生成每周的消费周报。", "Link a credit card to get weekly reports.")}</div>`;
    if (!sel.length) return head + `<div class="wk-empty"><p>${L("选一张或几张卡，生成这一周的周报。", "Pick one or more cards to build this week’s report.")}</p><button class="btn primary" data-msel-all>${L("全选", "Select all")}</button></div>`;

    const cur = [...groupBy(st.list, ui.view === "cat" ? catKey : merchKey).values()];
    const prevG = groupBy(prev.list, ui.view === "cat" ? catKey : merchKey);
    const rows = cur.filter((g) => g.v > 0.004).sort((a, b) => b.v - a.v);
    const cut = ui.all || rows.length <= 10 ? rows.length : 8;
    const shown = rows.slice(0, cut), rest = rows.slice(cut);
    const biggest = st.list.filter((t) => t.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 5);
    const earn = weekEarn(st.list);
    const avg = st.net / 7, pavg = prev.net / 7;
    const avgMax = Math.max(avg, pavg, 0.01);
    const issued = addDays(ws, 6) <= todayLocal();
    const bases = basesOf(ws, by, firstFull);

    const listRow = (g) => {
      const ic = I.info(g.t), p = prevG.get(g.k)?.v || 0, d = g.v - p;
      const name = ui.view === "cat" ? esc(T(ic.label)) : `<span class="wk-merch">${esc(g.k)}</span>`;
      const delta = Math.abs(d) < 0.005 ? "" : `<small class="wk-chg ${d > 0 ? "up" : "down"}">${d > 0 ? "↑" : "↓"} ${esc(money(Math.abs(d)))}</small>`;
      return `<div class="wk-row">${ui.view === "cat" ? `<div class="cat-icon sm" style="--c:${ic.color}">${I.svg(ic.icon)}</div>` : catIcon(g.t, ic, "sm")}
        <div class="wk-row-main"><b>${name}</b><small>${g.n} ${L("笔", g.n === 1 ? "purchase" : "purchases")}</small></div>
        <div class="wk-row-amt"><b>${esc(money(g.v))}</b>${delta}</div></div>`;
    };

    return head + `
      <div class="wk-body${ui.dir ? ` slide-${ui.dir > 0 ? "l" : "r"}` : ""}">
        <section class="wk-hero">
          <div class="wk-hero-l">
            <span class="wk-label">${L("本周消费", "Spent this week")}${issued ? "" : ` · <em>${L(`本周进行中，${md(addDays(ws, 6))}（周日）出具`, `in progress — issued ${md(addDays(ws, 6))} (Sun)`)}</em>`}</span>
            <b class="wk-total" data-count="${st.net}">${esc(money(st.net))}</b>
            ${deltaChip(st.net, prev.net)}
            <p class="wk-sub">${st.buys} ${L("笔消费", st.buys === 1 ? "purchase" : "purchases")}${st.refunds ? ` · ${L("退款", "refunds")} <span class="wk-refund">${esc(money(st.refunds))}</span>` : ""} · ${L("上周", "last week")} ${esc(money(prev.net))}</p>
          </div>
          ${bars(st, benchRefs(bases))}
        </section>

        ${baseCard(st, bases, issued)}

        <div class="wk-grid">
          <section class="wk-card wk-avgcard">
            <h4>${L("日均", "Daily average")}</h4>
            <p class="wk-lede">${Math.abs(avg - pavg) < 0.005 ? L("和前一周每天花得一样多。", "You spent the same per day as the week before.")
              : L(`比前一周每天${avg < pavg ? "少" : "多"}花 <b>${esc(money(Math.abs(avg - pavg)))}</b>。`,
                  `You spent <b>${esc(money(Math.abs(avg - pavg)))}</b> ${avg < pavg ? "less" : "more"} per day than the week before.`)}</p>
            <div class="wk-avgrow"><b>${esc(money(avg))}</b><small>/${L("天", "day")}</small></div>
            <div class="wk-avgbar now" style="--w:${Math.max(4, (Math.max(avg, 0) / avgMax) * 100)}%"><span>${esc(shortRange(ws))}</span></div>
            <div class="wk-avgrow prev"><b>${esc(money(pavg))}</b><small>/${L("天", "day")}</small></div>
            <div class="wk-avgbar" style="--w:${Math.max(4, (Math.max(pavg, 0) / avgMax) * 100)}%"><span>${esc(shortRange(addDays(ws, -7)))}</span></div>
          </section>
          <section class="wk-card wk-earn">
            <h4>${L("本周积分", "Earned this week")}</h4>
            ${earn.length ? `<div class="wk-earn-list">${earn.map(([k, v]) => {
              const p = earningsGroupInfo(k);
              const logo = k === "cash_back" ? `<span class="plogo xs" style="--brand:${p.color}"><i>$</i></span>` : programLogo(k, "plogo xs");
              return `<div class="wk-earn-row">${logo}<span class="wk-earn-name">${esc(p.name)}</span><b style="--brand:${p.color}">${v > 0 ? "+" : ""}${esc(R.fmtEarned(v, p.unit))}<small>${p.unit === "cash" ? "" : L(" 点", " pts")}</small></b></div>`;
            }).join("")}</div><p class="wk-note">${L("按交易估算，含 Pending，以银行账单为准", "Estimated from transactions, incl. pending; the bank statement is authoritative")}</p>`
              : `<p class="wk-none">${L("这一周没有估算到积分。", "No points estimated this week.")}</p>`}
          </section>
        </div>

        <section class="wk-card">
          <div class="wk-card-head">
            <h4>${L("消费去向", "Where it went")}</h4>
            <div class="seg wk-seg">${[["cat", L("按类别", "By category")], ["merch", L("按商户", "By merchant")]].map(([v, l]) =>
              `<button data-wk-view="${v}" class="${ui.view === v ? "on" : ""}">${l}</button>`).join("")}</div>
          </div>
          ${shown.length ? `<div class="wk-rows">${shown.map(listRow).join("")}${rest.length ? `<button class="wk-row more" data-wk-all><span>${ui.view === "cat" ? L(`展开其余 ${rest.length} 个类别`, `Show ${rest.length} more categories`) : L(`展开其余 ${rest.length} 个商户`, `Show ${rest.length} more merchants`)}</span><b>${esc(money(rest.reduce((s, g) => s + g.v, 0)))}</b></button>` : ""}</div>`
            : `<p class="wk-none">${L("这一周没有消费。", "No spending this week.")}</p>`}
        </section>

        ${biggest.length ? `<section class="wk-card">
          <h4>${L("最大几笔", "Largest transactions")}</h4>
          <div class="wk-rows">${biggest.map((t) => {
            const ic = I.info(t), a = state.accounts[t.account_id];
            return `<div class="wk-row wk-txn" data-wk-txn="${esc(t.id)}" role="button" tabindex="0">${catIcon(t, ic, "sm")}
              <div class="wk-row-main"><b class="wk-merch">${esc(t.merchant || t.name)}</b><small>${esc(md(t.date))} · <span class="wk-card-name">${esc(a ? cardName(a) : "")}</span>${t.pending ? ` · ${L("待入账", "Pending")}` : ""}</small></div>
              <div class="wk-row-amt"><b>${esc(t.orig_currency ? fmtOrig(t.orig_amount, t.orig_currency) : money(t.amount))}</b>${t.orig_currency ? `<small>${esc(money(t.amount))}</small>` : ""}</div></div>`;
          }).join("")}</div>
        </section>` : ""}

        <p class="wk-foot">${L("每周一到周日为一期，周日出具 · 按交易日期统计，含 Pending · 消费为退款后的净额，不含还款、年费和权益返现",
          "Weeks run Monday to Sunday and are issued on Sunday · by transaction date, incl. pending · net of refunds; excludes payments, annual fees and statement credits")}</p>
      </div>`;
  }

  // 比较基准卡片：本周 vs 近 13 周（一季度）平均 vs 近 52 周（一年）平均
  function baseCard(st, bases, issued) {
    const ok = bases.filter(Boolean);
    if (ok.length === 2 && ok[1].k === ok[0].k) ok.pop();   // 数据不超过 13 周时两个平均是同一个数，只留一个
    if (!ok.length) return "";
    const max = Math.max(st.net, ...ok.map((b) => b.avg), 0.01);
    const w = (v) => `${Math.max(0, (v / max) * 100).toFixed(2)}%`;
    const nm = (b) => b.n === 13 ? L("上季度平均", "past-quarter average") : L("过去一年平均", "past-year average");
    const cap = (str) => str[0].toUpperCase() + str.slice(1);
    const dr = (b) => `${+b.from.slice(5, 7)}/${+b.from.slice(8)}${b.from.slice(0, 4) !== b.to.slice(0, 4) ? `/${b.from.slice(2, 4)}` : ""} – ${+b.to.slice(5, 7)}/${+b.to.slice(8)}`;
    const span = (b) => b.k < b.n ? L(`近 ${b.n} 周 · 数据只有 ${b.k} 周`, `${b.n} wk · only ${b.k} wk of data`) : `${L(`近 ${b.n} 周`, `${b.n} wk`)} · ${dr(b)}`;
    const diff = (b) => {
      const d = st.net - b.avg;
      if (b.avg <= 0 || Math.abs(d) < 0.005) return { txt: L("持平", "level"), cls: "flat", d };
      const pct = Math.round((d / b.avg) * 100);
      return { txt: `${d > 0 ? "+" : "−"}${Math.abs(pct)}%`, cls: d > 0 ? "up" : "down", d, pct };
    };
    const phrase = (b) => {
      const x = diff(b);
      if (x.cls === "flat") return L(`和${nm(b)}持平`, `level with the ${nm(b)}`);
      return L(`比${nm(b)}${x.d > 0 ? "高" : "低"} <b>${Math.abs(x.pct)}%</b>`, `<b>${Math.abs(x.pct)}%</b> ${x.d > 0 ? "above" : "below"} the ${nm(b)}`);
    };
    const row = (label, sub, v, cls, chip) => `<div class="wk-base-row ${cls}">
        <div class="wk-base-name"><b>${label}</b><small>${esc(sub)}</small></div>
        <div class="wk-base-track"><i style="--w:${w(v)}"></i></div>
        <div class="wk-base-amt"><b>${esc(money(v))}</b>${chip || ""}</div></div>`;
    return `<section class="wk-card wk-base">
      <div class="wk-card-head"><h4>${L("比较基准", "Benchmarks")}</h4><small class="wk-base-cap">${L("滚动平均周消费", "Rolling average weekly spend")}</small></div>
      <p class="wk-lede">${L(`这一周${issued ? "" : "到目前"}`, issued ? "This week was " : "So far this week is ")}${ok.map(phrase).join(L("，", ", and "))}${L("。", ".")}</p>
      <div class="wk-base-rows">
        ${row(L("这一周", "This week"), shortRange(st.ws), st.net, "now")}
        ${ok.map((b) => { const x = diff(b); return row(EN() ? cap(nm(b)) : nm(b), span(b), b.avg, "", `<small class="wk-base-chip ${x.cls}">${L("本周", "this wk")} ${x.txt}</small>`); }).join("")}
      </div>
      <p class="wk-note">${L("平均的是这一周之前的完整周（不含这一周），没有消费的周按 $0 计", "Averages cover the full weeks before this one (this week excluded); weeks with no spending count as $0")}${issued ? "" : L("；这一周还没结束，数字会继续变", "; this week isn’t over yet, so its number will still change")}</p>
    </section>`;
  }

  // 所有历史周报：按月分组，最新的在上面
  function archive(by, first, latest) {
    const weeks = [];
    for (let w = latest; w >= first; w = addDays(w, -7)) weeks.push(w);
    const totals = weeks.map((w) => (by.get(w) || []).reduce((s, t) => s + t.amount, 0));
    const max = Math.max(...totals, 1);
    let lastM = "";
    const rows = weeks.map((w, i) => {
      const m = addDays(w, 6).slice(0, 7);
      const head = m !== lastM ? `<div class="wk-arch-m">${EN() ? `${MON[+m.slice(5) - 1]} ${m.slice(0, 4)}` : `${m.slice(0, 4)} 年 ${+m.slice(5)} 月`}</div>` : "";
      lastM = m;
      return `${head}<button class="wk-arch-row${w === ui.ws ? " on" : ""}" data-wk-go="${w}">
        <span>${esc(shortRange(w))}</span><i style="--w:${Math.max(0, totals[i] / max) * 100}%"></i><b>${esc(money0(Math.round(totals[i])))}</b></button>`;
    }).join("");
    return `<div class="wk-arch${ui.archive ? " open" : ""}" role="listbox">
      <div class="wk-arch-head">${L(`全部周报 · ${weeks.length} 期`, `All reports · ${weeks.length} weeks`)}</div>
      <div class="wk-arch-list">${rows}</div></div>`;
  }

  // ------------------------------------------------------------ 面板
  function shell() {
    let el = document.getElementById("weekly");
    if (el) return el;
    el = document.createElement("div");
    el.id = "weekly";
    el.hidden = true;
    el.setAttribute("data-i18n-skip", "");
    el.innerHTML = `<div class="d-backdrop" data-wk-close></div>
      <div class="d-panel wk-panel" role="dialog" aria-modal="true" aria-label="${RT_UTIL.L("周报", "Weekly report")}" tabindex="-1">
        <div class="d-grab" aria-hidden="true"><span></span></div>
        <div class="wk-scroll"></div>
      </div>`;
    document.body.appendChild(el);
    el.addEventListener("click", onClick);
    el.addEventListener("keydown", (e) => {
      const r = e.target.closest?.("[data-wk-txn]");
      if (r && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openTxn(r.dataset.wkTxn); }
    });
    return el;
  }

  function onClick(e) {
    const el = document.getElementById("weekly");
    if (e.target.closest("[data-wk-close]")) return close();
    // 多选下拉
    if (e.target.closest("[data-msel-toggle]")) { ui.menu = !ui.menu; ui.archive = false; return syncMenus(el); }
    const opt = e.target.closest("[data-msel-id]");
    if (opt) {
      const ex = excluded(), id = opt.dataset.mselId;
      ex.has(id) ? ex.delete(id) : ex.add(id);
      saveExcluded(ex); return refresh({ keepMenu: true });
    }
    if (e.target.closest("[data-msel-all]")) { saveExcluded(new Set()); return refresh({ keepMenu: true }); }
    if (e.target.closest("[data-msel-none]")) { saveExcluded(new Set(cards().map((a) => a.id))); return refresh({ keepMenu: true }); }
    // 周导航
    const step = e.target.closest("[data-wk-step]");
    if (step && !step.disabled) return go(addDays(ui.ws, 7 * +step.dataset.wkStep), +step.dataset.wkStep);
    if (e.target.closest("[data-wk-latest]")) return go(latestWeek(), 1);
    if (e.target.closest("[data-wk-archive]")) {
      ui.archive = !ui.archive; ui.menu = false; syncMenus(el);
      if (ui.archive) el.querySelector(".wk-arch-row.on")?.scrollIntoView({ block: "center" });
      return;
    }
    const g = e.target.closest("[data-wk-go]");
    if (g) { const w = g.dataset.wkGo; ui.archive = false; return go(w, w > ui.ws ? 1 : -1); }
    const v = e.target.closest("[data-wk-view]");
    if (v) { ui.view = v.dataset.wkView; ui.all = false; return paint(); }
    if (e.target.closest("[data-wk-all]")) { ui.all = true; return paint(); }
    const t = e.target.closest("[data-wk-txn]");
    if (t) return openTxn(t.dataset.wkTxn);
    // 点在菜单外面：收起菜单
    if ((ui.menu && !e.target.closest("[data-msel]")) || (ui.archive && !e.target.closest(".wk-arch"))) { ui.menu = false; ui.archive = false; syncMenus(el); }
  }

  function syncMenus(el) {
    el.querySelector("[data-msel]")?.classList.toggle("open", ui.menu);
    el.querySelector("[data-msel-toggle]")?.setAttribute("aria-expanded", String(ui.menu));
    el.querySelector(".wk-arch")?.classList.toggle("open", ui.archive);
    el.querySelector("[data-wk-archive]")?.setAttribute("aria-expanded", String(ui.archive));
  }

  function go(ws, dir) { if (ws === ui.ws) return; ui.ws = ws; ui.dir = dir; ui.menu = false; ui.all = false; paint(); ui.dir = 0; }

  // 只换数据、保留下拉菜单打开的状态（勾选时菜单不闪）
  function refresh({ keepMenu } = {}) {
    const el = document.getElementById("weekly");
    if (el && !el.hidden) {
      const scroll = el.querySelector(".msel-list")?.scrollTop || 0;
      if (keepMenu) ui.menu = true;
      paint({ noAnim: true });
      const list = el.querySelector(".msel-list");
      if (list) list.scrollTop = scroll;
      el.querySelector("[data-msel]")?.classList.add("instant");
      requestAnimationFrame(() => el.querySelector("[data-msel]")?.classList.remove("instant"));
    }
    renderEntry();
  }

  let prevTotal = null;
  function paint({ noAnim = false } = {}) {
    const el = document.getElementById("weekly");
    if (!el || el.hidden) return;
    el.querySelector(".wk-scroll").innerHTML = report();
    watchPlots(el);
    if (noAnim) el.querySelector(".wk-body")?.classList.add("no-anim");
    countUp(el.querySelector(".wk-total"));
  }

  // 总额数字滚动到新值
  function countUp(node) {
    if (!node) return;
    const to = +node.dataset.count, from = prevTotal;
    prevTotal = to;
    if (from == null || reduce() || Math.abs(to - from) < 0.01) return;
    const t0 = performance.now(), dur = 520;
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      node.textContent = money(from + (to - from) * e);
      if (k < 1 && node.isConnected) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function openTxn(id) {
    if (!window.RT_DETAIL) return;
    RT_DETAIL.open(id);
    // 交易详情关掉后，周报还开着：恢复背景锁定
    const d = document.getElementById("txn-detail");
    if (!d) return;
    const mo = new MutationObserver(() => {
      if (d.hidden) { mo.disconnect(); if (!document.getElementById("weekly")?.hidden) document.documentElement.classList.add("d-lock"); }
    });
    mo.observe(d, { attributes: true, attributeFilter: ["hidden"] });
  }

  // ws（可选）：打开指定那一周，例如从推送通知点进来
  function open(ws) {
    const el = shell();
    ui.ws = typeof ws === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ws) ? weekStart(ws) : latestWeek(); ui.menu = false; ui.archive = false; ui.dir = 0; ui.all = false; prevTotal = null;
    el.hidden = false;
    paint();
    document.documentElement.classList.add("d-lock");
    requestAnimationFrame(() => { el.classList.add("open"); el.querySelector(".d-panel").focus({ preventScroll: true }); });
    RT_UTIL.backOpen("weekly", close);
  }
  function close() {
    const el = document.getElementById("weekly");
    if (!el || el.hidden) return;
    RT_UTIL.backClose("weekly");
    el.classList.remove("open");
    document.documentElement.classList.remove("d-lock");
    setTimeout(() => { el.hidden = true; }, 240);
  }

  document.addEventListener("keydown", (e) => {
    const el = document.getElementById("weekly");
    if (!el || el.hidden) return;
    const d = document.getElementById("txn-detail");
    if (d && !d.hidden) return; // 交易详情叠在上面时，按键交给它
    if (e.key === "Escape") {
      e.stopPropagation();
      if (ui.menu || ui.archive) { ui.menu = false; ui.archive = false; return syncMenus(el); }
      return close();
    }
    if (e.target.closest?.("input, textarea")) return;
    if (e.key === "ArrowLeft") el.querySelector('[data-wk-step="-1"]:not([disabled])')?.click();
    if (e.key === "ArrowRight") el.querySelector('[data-wk-step="1"]:not([disabled])')?.click();
  }, true);

  // 手机：左右滑动翻周
  let touchX = null;
  document.addEventListener("touchstart", (e) => { if (e.target.closest?.("#weekly .wk-hero")) touchX = e.touches[0].clientX; }, { passive: true });
  document.addEventListener("touchend", (e) => {
    if (touchX == null) return;
    const dx = e.changedTouches[0].clientX - touchX; touchX = null;
    if (Math.abs(dx) > 60) document.querySelector(`#weekly [data-wk-step="${dx < 0 ? 1 : -1}"]:not([disabled])`)?.click();
  });

  // 分析页顶部的入口
  function renderEntry() {
    const slot = document.getElementById("wk-entry");
    if (slot) slot.innerHTML = entry();
  }
  document.addEventListener("click", (e) => { if (e.target.closest?.("#wk-entry [data-wk-open]")) open(); });

  window.RT_WEEKLY = { open, close, entry, renderEntry, refresh: () => { renderEntry(); paint({ noAnim: true }); } };
})();
