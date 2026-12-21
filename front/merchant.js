// Reward Tracker — 商户 logo 选择面板：在交易详情里点 logo 或「更换」打开。
// 列出几个候选（Plaid 识别的交易对手和可信度、Plaid 给的网站 / logo、品牌对照表、Brandfetch 同名品牌），
// 也可以自己搜品牌英文名、直接输入网址、上传或粘贴一张图片，或者干脆不显示 logo。
// 选好后按银行原始描述记住（去掉门店号等数字），这家店以后的交易都用它。数据存取在 brands.js。
// 用到 app.js 的全局：state、esc、toast、saveRewards、render；以及 RT_BRANDS、RT_DETAIL、RT_UTIL。
(function () {
  const B = window.RT_BRANDS;
  const { L } = RT_UTIL;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const confText = (c) => ({ VERY_HIGH: L("非常高", "very high"), HIGH: L("高", "high"), MEDIUM: L("中", "medium"), LOW: L("低", "low") }[c] || L("未知", "unknown"));
  const ICO = {
    close: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    none: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><path d="m6.5 6.5 11 11"/></svg>',
    upload: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>',
    paste: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4.5" width="12" height="16" rx="2"/><path d="M9.5 4.5V4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v.5"/><path d="M9.5 11h5M9.5 14.5h5"/></svg>',
    globe: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.6 5.6 3.6 9s-1.1 6.4-3.6 9c-2.5-2.6-3.6-5.6-3.6-9s1.1-6.4 3.6-9Z"/></svg>',
  };

  // 面板状态
  let txn = null;         // 正在改的交易
  let cands = [];         // 推荐候选
  let found = [];         // 搜索结果
  let mine = [];          // 搜索时匹配到的、你之前自己加过的 logo
  let sel = null;         // 选中项的 id（cand:… / found:… / none / img）
  let upload = null;      // 上传的图片（data URL）
  let pasted = null;      // 粘贴的图片（data URL）
  let srcOf = { img: null, paste: null };   // 上传 / 粘贴的原图（只留在本机内存，点「调整范围」时用）
  let pasteNote = "", pasting = false;   // 粘贴那一行的提示（读不到剪贴板时说明原因）
  const touch = matchMedia("(pointer: coarse)").matches;
  const pasteKey = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘V" : "Ctrl+V";
  let query = "", searching = false, searchMsg = "", timer = 0, seq = 0;

  // ---------------------------------------------------------------- 候选
  const idOf = (c) => (c.key ? `k:${c.key}` : c.domain ? `d:${c.domain}` : `i:${c.img}`);
  function tagText(c) {
    if (c.via === "plaid") return `Plaid · ${L("可信度", "confidence")} ${confText(c.conf)}`;
    if (c.via === "plaid-site") return L("Plaid 提供的网站", "Website from Plaid");
    if (c.via === "plaid-logo") return L("Plaid 提供的 logo", "Logo from Plaid");
    if (c.via === "table") return L("品牌对照表", "Built-in brand list");
    if (c.via === "exact") return L("名称完全一致", "Exact name match");
    if (c.via === "similar") return L("名称相近", "Similar name");
    if (c.via === "url") return L("你输入的网址", "The website you typed");
    if (c.via === "mine") return (c.img ? L("你加过的图片", "Your image") : L("你之前选的", "Your earlier pick")) + (c.count > 1 ? L(` · 用在 ${c.count} 种描述`, ` · used for ${c.count} descriptions`) : "");
    if (c.via === "lib" && c.nm) return L(`商户名「${c.nm}」`, `Merchant name "${c.nm}"`);
    if (c.via === "lib") return L(`描述相似 ${Math.round(c.score * 100)}%`, `${Math.round(c.score * 100)}% similar description`);
    return "";
  }
  // 越可靠越靠前：Plaid 高可信度 > 品牌表 > Plaid 网站 / logo > 同名品牌（认证过的在前）> 相近名称 > Plaid 低可信度
  function rank(c) {
    const confScore = { VERY_HIGH: 100, HIGH: 95, MEDIUM: 70, LOW: 20, UNKNOWN: 15 };
    if (c.via === "plaid") return confScore[c.conf] ?? 15;
    if (c.via === "lib") return c.sure ? 85 : 35 + c.score * 10;
    return { table: 90, "plaid-site": 80, "plaid-logo": 75, exact: c.verified ? 50 : 45, similar: 30, url: 99 }[c.via] ?? 10;
  }
  function addTo(list, c) {
    if (!c.domain && !c.img) return;
    const id = idOf(c), old = list.find((x) => idOf(x) === id);
    if (!old) list.push(c);
    else if (rank(c) > rank(old)) Object.assign(old, c);
  }
  function baseCandidates(t) {
    const list = [];
    const auto = B.autoMatch(t, { queueSearch: false });
    if (auto.src === "table") addTo(list, { domain: auto.domain, via: "table" });
    for (const c of B.merchantCps(t)) {
      if (c.website) addTo(list, { domain: B.domainOf(c.website), name: c.name, via: "plaid", conf: c.confidence_level || "UNKNOWN" });
      else if (c.logo_url) addTo(list, { img: c.logo_url, name: c.name, via: "plaid", conf: c.confidence_level || "UNKNOWN" });
    }
    if (t.website) addTo(list, { domain: B.domainOf(t.website), via: "plaid-site" });
    if (t.logo) addTo(list, { img: t.logo, name: t.merchant, via: "plaid-logo" });
    // logo 库里描述最像的几张（自动匹配用的就是第一张，达到阈值才会自动用）
    for (const c of window.RT_LOGOLIB?.suggest(t, 3) || []) if (c.sure || c.score >= 0.2) addTo(list, { ...c, via: "lib" });
    return list;
  }
  function fromSearch(results, name) {
    const key = B.norm(name);
    return results.map((b) => ({ domain: b.domain, name: b.name, via: key && B.norm(b.name) === key ? "exact" : "similar", verified: b.verified }));
  }
  const sortList = (list) => list.sort((a, b) => rank(b) - rank(a));

  // 「https://www.Foo.com.hk/zh/」→「foo.com.hk」；不像网址就返回 null
  function asDomain(q) {
    const s = q.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) && /\.[a-z]{2,}$/.test(s) ? s : null;
  }

  // ---------------------------------------------------------------- 你自己加过的 logo
  // 搜索时最先显示：按商户名、银行描述和你起的名字匹配（中文也算），同一张图 / 同一个网站只出现一次
  const nk = (s) => String(s || "").toLowerCase().replace(/[0-9]+/g, "").replace(/[^a-z\u3400-\u9fff]/g, "");
  const GENERIC = new Set(["上传的图片", "粘贴的图片", "uploaded image", "pasted image"]);
  let labels = null;      // 记录 key → 用过这条记录的商户名
  function mineLabels() {
    if (labels) return labels;
    labels = new Map();
    for (const t of state.txns || []) {
      const k = B.keyOf(t);
      if (!k || !t.merchant) continue;
      const set = labels.get(k) || labels.set(k, new Set()).get(k);
      set.add(t.merchant);
    }
    return labels;
  }
  // 同一张图 / 同一个网站只出现一行，副标题列出它用过的全部商户（以前只显示最新那一家，看起来像把前一家盖掉了）
  function mineFor(q) {
    const want = nk(q);
    if (want.length < 2) return [];
    const LIB = window.RT_LOGOLIB?.build();
    const recs = B.saved();
    const out = [];
    const groups = LIB ? [...LIB.logos.values()].filter((g) => g.manual && (g.img || g.domain)) : [];
    groups.sort((a, b) => (b.img ? 1 : 0) - (a.img ? 1 : 0) || (b.at || 0) - (a.at || 0));
    for (const g of groups) {
      const keys = [...g.keys];
      const names = [...g.merchants];
      const own = [...new Set(keys.map((k) => recs[k]?.name).filter((n) => n && !GENERIC.has(String(n).toLowerCase())))];
      const hay = [...keys, ...own, ...names].map(nk);
      if (!hay.some((h) => h.includes(want))) continue;
      const label = names.length ? names : own.length ? own : keys;
      out.push({ key: keys[0], ...(g.img ? { img: g.img } : { domain: g.domain }), name: label[0] || g.domain || "",
        sub: label.length > 1 ? label.join(" · ") : g.domain || "", count: keys.length, via: "mine" });
      if (out.length >= 5) break;
    }
    return out;
  }

  // ---------------------------------------------------------------- 现在选的是哪个
  function currentSel(t) {
    const m = B.current(t);
    if (m.src === "manual-none") return "none";
    if (m.manual && m.img && !m.domain) { upload = m.img; return "img"; }
    const id = m.domain ? `d:${m.domain}` : m.img ? `i:${m.img}` : null;
    return id && cands.some((c) => idOf(c) === id) ? `cand:${id}` : m.src === "none" ? "none" : null;
  }
  function selected() {
    if (sel === "none") return { none: 1 };
    if (sel === "img") return upload ? { img: upload, name: L("上传的图片", "Uploaded image") } : null;
    if (sel === "paste") return pasted ? { img: pasted, name: L("粘贴的图片", "Pasted image") } : null;
    const [kind, id] = [sel?.slice(0, sel.indexOf(":")), sel?.slice(sel.indexOf(":") + 1)];
    const c = (kind === "cand" ? cands : kind === "mine" ? mine : found).find((x) => idOf(x) === id);
    return c ? { ...(c.domain ? { d: c.domain } : { img: c.img }), name: c.name || c.domain || "" } : null;
  }

  // ---------------------------------------------------------------- 画面
  function thumb(c, size = 40) {
    const srcs = c.domain ? B.candidateSrcs({ domain: c.domain }) : [c.img];
    const letter = esc(String(c.name || c.domain || "?").replace(/^www\./, "")[0] || "?").toUpperCase();
    return `<span class="mp-thumb" style="--s:${size}px"><i>${letter}</i>${srcs[0] ? `<img src="${esc(srcs[0])}" ${srcs.length > 1 ? `data-fallback="${esc(srcs.slice(1).join(" "))}"` : ""} alt="" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" onload="this.parentNode.classList.add('ok')" onerror="dIconFail(this)">` : ""}</span>`;
  }
  function optRow(c, group) {
    const id = `${group}:${idOf(c)}`;
    const title = c.name || c.domain || L("Plaid 提供的 logo", "Logo from Plaid");
    const sub = c.domain && c.name && !c.sub ? c.domain : "";
    return `<button type="button" class="mp-opt${sel === id ? " on" : ""}" role="radio" aria-checked="${sel === id}" data-pick="${esc(id)}">
        ${thumb(c)}
        <span class="mp-txt"><b>${esc(title)}</b>${c.sub ? `<small class="mp-all">${esc(c.sub)}</small>` : ""}<small>${sub ? `${esc(sub)} · ` : ""}<span class="mp-tag t-${esc(c.via)}">${esc(tagText(c))}</span></small></span>
        <span class="mp-radio">${ICO.check}</span>
      </button>`;
  }
  function previewHTML() {
    const s = selected();
    const t = txn;
    let icon, name, note;
    if (!s || s.none) {
      icon = `<span class="mp-thumb none" style="--s:56px">${ICO.none}</span>`;
      name = s?.none ? L("不显示 logo", "No logo") : L("还没选", "Nothing selected");
      note = s?.none ? L("这家店会显示类别图标", "This merchant will show its category icon") : L("从下面选一个，或者搜索", "Pick one below, or search");
    } else {
      icon = thumb({ domain: s.d, img: s.img, name: s.name }, 56);
      name = s.name || s.d || "";
      note = s.d ? s.d : sel === "img" || sel === "paste" ? L("已从中间裁成正方形", "Cropped to a centred square") : L("图片", "Image");
    }
    const adj = (sel === "img" || sel === "paste") && srcOf[sel]
      ? `<button type="button" class="btn ghost mp-adjust" data-mp-adjust>${L("调整范围", "Adjust")}</button>` : "";
    return `<div class="mp-preview">${icon}<div class="mp-pv-txt"><b>${esc(name)}</b><small>${esc(note)}</small></div>${adj}</div>
      <p class="mp-scope">${L("银行描述是", "Applies to every charge described as")} <code>${esc(t.detail?.original_description || t.name || t.merchant)}</code>${L(" 的交易都会用这个（门店号等数字不算）", " (numbers such as store IDs are ignored)")}</p>`;
  }
  function listsHTML() {
    const mineBlock = query.trim() && mine.length
      ? `<h4>${L("你加过的", "Added by you")}</h4><div class="mp-list">${mine.map((c) => optRow(c, "mine")).join("")}</div>`
      : "";
    const searchBlock = query.trim()
      ? `${mineBlock}<h4>${L("品牌库", "Brand library")}</h4>
         <div class="mp-list">${found.map((c) => optRow(c, "found")).join("")}</div>
         ${searching ? `<p class="mp-msg">${L("搜索中…", "Searching…")}</p>` : searchMsg ? `<p class="mp-msg">${esc(searchMsg)}</p>` : ""}`
      : "";
    const candBlock = cands.length
      ? `<h4>${L("推荐", "Suggestions")}</h4><div class="mp-list">${cands.map((c) => optRow(c, "cand")).join("")}</div>`
      : `<h4>${L("推荐", "Suggestions")}</h4><p class="mp-msg">${L("Plaid 和品牌库都没有认出这家店。可以搜品牌英文名、输入网址，或者上传、粘贴一张图片。", "Neither Plaid nor the brand library recognised this merchant. Search an English brand name, type a website, or upload or paste an image.")}</p>`;
    return `${searchBlock}${candBlock}
      <h4>${L("其他", "Other")}</h4>
      <div class="mp-list">
        <label class="mp-opt mp-up${sel === "img" ? " on" : ""}" role="radio" aria-checked="${sel === "img"}">
          <input type="file" accept="image/*" hidden data-mp-file>
          ${upload ? thumb({ img: upload, name: "?" }) : `<span class="mp-thumb plain" style="--s:40px">${ICO.upload}</span>`}
          <span class="mp-txt"><b>${upload ? L("上传的图片", "Uploaded image") : L("上传图片", "Upload an image")}</b><small>${upload ? L("点这里换一张", "Tap to choose another") : L("例如商场 logo 的截图，会裁成正方形", "For example a screenshot of the mall's logo, cropped square")}</small></span>
          <span class="mp-radio">${ICO.check}</span>
        </label>
        <button type="button" class="mp-opt mp-paste${sel === "paste" ? " on" : ""}" role="radio" aria-checked="${sel === "paste"}" data-mp-paste>
          ${pasted ? thumb({ img: pasted, name: "?" }) : `<span class="mp-thumb plain" style="--s:40px">${ICO.paste}</span>`}
          <span class="mp-txt"><b>${pasted ? L("粘贴的图片", "Pasted image") : L("粘贴图片", "Paste an image")}</b><small class="${pasteNote ? "mp-warn" : ""}">${esc(pasteSub())}</small></span>
          <span class="mp-radio">${ICO.check}</span>
        </button>
        <button type="button" class="mp-opt${sel === "none" ? " on" : ""}" role="radio" aria-checked="${sel === "none"}" data-pick="none">
          <span class="mp-thumb plain" style="--s:40px">${ICO.none}</span>
          <span class="mp-txt"><b>${L("不显示 logo", "No logo")}</b><small>${L("用彩色类别图标", "Use the coloured category icon")}</small></span>
          <span class="mp-radio">${ICO.check}</span>
        </button>
      </div>`;
  }
  function footHTML() {
    const manual = !!B.getOverride(txn);
    const changed = JSON.stringify(selected() || null) !== JSON.stringify(savedSel || null);
    return `${manual ? `<button type="button" class="btn ghost mp-reset" data-mp-reset>${L("恢复自动匹配", "Back to automatic")}</button>` : `<span class="mp-foot-note">${L("自动匹配：", "Automatic: ")}${esc(autoNote())}</span>`}
      <button type="button" class="btn primary mp-save" data-mp-save ${selected() && changed ? "" : "disabled"}>${L("使用这个", "Use this")}</button>`;
  }
  function autoNote() {
    const m = B.autoMatch(txn, { queueSearch: false });
    return { table: L("品牌对照表", "brand list"), plaid: "Plaid", "plaid-site": L("Plaid 网站", "Plaid website"), "plaid-logo": L("Plaid logo", "Plaid logo"), name: L("同名品牌", "same-name brand"), similar: m.nm ? L(`商户名「${m.nm}」`, `merchant name "${m.nm}"`) : L(`描述相似 ${Math.round((m.score || 0) * 100)}%`, `${Math.round((m.score || 0) * 100)}% similar description`), none: L("没有匹配到", "no match") }[m.src] || "";
  }
  let savedSel = null;

  function paint({ lists = true } = {}) {
    const el = document.getElementById("mpick");
    if (!el) return;
    el.querySelector(".mp-pv").innerHTML = previewHTML();
    if (lists) el.querySelector(".mp-lists").innerHTML = listsHTML();
    el.querySelector(".mp-foot").innerHTML = footHTML();
  }

  // ---------------------------------------------------------------- 搜索
  function onQuery(q) {
    query = q;
    clearTimeout(timer);
    // 输入的像网址：直接作为第一个结果，不用等搜索
    const dom = asDomain(q);
    found = dom ? [{ domain: dom, via: "url" }] : [];
    mine = mineFor(q);
    if (sel?.startsWith("mine:") && !mine.some((c) => `mine:${idOf(c)}` === sel)) sel = null;
    searchMsg = "";
    if (!q.trim()) { searching = false; paint(); return; }
    searching = true;
    paint();
    timer = setTimeout(() => runSearch(q), 380);
  }
  async function runSearch(q) {
    const my = ++seq;
    const dom = asDomain(q);
    // 输入的是网址：搜品牌库时用去掉后缀的名字（「maritimesquare.com.hk」→「maritimesquare」）
    const term = dom ? dom.split(".")[0] : q.trim();
    try {
      const res = B.enabled && term.length >= 2 ? fromSearch(await B.search(term), term) : [];
      if (my !== seq) return;
      found = [...(dom ? [{ domain: dom, via: "url" }] : []), ...res.filter((c) => c.domain !== dom)];
      searchMsg = !found.length && !dom && mine.length
        ? L("品牌库里没找到，上面是你之前加过的。", "Nothing in the brand library. Your own logos are above.")
        : !found.length && !dom
        ? (/[\u3400-\u9fff]/.test(q)
          ? L("品牌库里几乎只有英文名，中文名很难搜到。换成英文名或网址试试。", "The brand library is almost all English names. Try an English name or a website.")
          : L("没找到。试试别的英文写法，或者直接输入网址。", "Nothing found. Try another English spelling, or type the website."))
        : "";
    } catch (e) {
      if (my !== seq) return;
      searchMsg = e.rate ? L("搜得太快了，等几秒再试", "Too many searches. Wait a few seconds and try again.") : L("搜索失败，检查网络后再试", "Search failed. Check your connection and try again.");
    }
    searching = false;
    // 如果选中的是搜索结果，新的结果里没有它了就清掉
    if (sel?.startsWith("found:") && !found.some((c) => `found:${idOf(c)}` === sel)) sel = null;
    paint();
  }

  // ---------------------------------------------------------------- 上传 / 粘贴：在浏览器里裁成正方形，再压成 128px WebP（白底，透明 PNG 也不会变黑）
  // 默认直接从中间裁出最大的正方形，不用一张张手动裁；想换位置时点预览旁的「调整范围」打开裁切框
  // （拖动选位置，滑块 / 滚轮 / 双指缩放；可以缩到整张图放进框里，旁边补白）。
  // 只有裁好的 128px 小图会存到云端，原图不上传。
  const OUT = 128;
  function decode(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => { URL.revokeObjectURL(img.src); reject(new Error(L("读不了这张图片", "Couldn't read that image"))); };
      img.src = URL.createObjectURL(file);
    });
  }
  function drawLogo(img, g, W, v) {   // v = { s: 缩放（原图像素 → 画布像素）, x, y: 图片中心相对画布中心的偏移 }
    g.fillStyle = "#fff"; g.fillRect(0, 0, W, W);
    const w = img.naturalWidth * v.s, h = img.naturalHeight * v.s;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, W / 2 + v.x - w / 2, W / 2 + v.y - h / 2, w, h);
  }
  function exportLogo(img, v, W) {
    // 大图一步缩到 128 会有锯齿：先画到 128 的 2^n 倍（不超过原图在框里的像素），再逐次减半
    let T = OUT;
    while (T * 2 <= W / v.s && T < 2048) T *= 2;
    let c = document.createElement("canvas"); c.width = T; c.height = T;
    const k = T / W;
    drawLogo(img, c.getContext("2d"), T, { s: v.s * k, x: v.x * k, y: v.y * k });
    while (T > OUT) {
      T /= 2;
      const h = document.createElement("canvas"); h.width = T; h.height = T;
      const hg = h.getContext("2d"); hg.imageSmoothingQuality = "high";
      hg.drawImage(c, 0, 0, T, T);
      c = h;
    }
    // 优先 WebP（同样清晰度比 JPEG 小三到五成），浏览器不支持时退回 JPEG
    const webp = c.toDataURL("image/webp", 0.82);
    return webp.startsWith("data:image/webp") ? webp : c.toDataURL("image/jpeg", 0.82);
  }
  let cropDone = null;   // 裁切框开着时：关掉它的函数（Esc / 关面板时用）
  async function processLogo(file) {   // 默认：从中间裁最大的正方形，压到 128px，不弹框。file 也可以是剪贴板里的 Blob
    const img = await decode(file);
    try { return exportLogo(img, { s: 480 / Math.min(img.naturalWidth, img.naturalHeight), x: 0, y: 0 }, 480); }
    finally { URL.revokeObjectURL(img.src); }
  }
  async function cropLogo(file) {   // 「调整范围」：手动裁切框。取消时返回 null
    const img = await decode(file);
    const panel = document.querySelector("#mpick .mp-panel");
    if (!panel) { URL.revokeObjectURL(img.src); return null; }
    const W = 480;                                   // 画布像素（显示时按 CSS 缩小，高分屏也清楚）
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const cover = W / Math.min(iw, ih), contain = W / Math.max(iw, ih);
    const v = { s: cover, x: 0, y: 0 };              // 从默认的中间正方形开始调
    const minS = contain, maxS = cover * 4;
    const clamp = () => {
      v.s = Math.min(maxS, Math.max(minS, v.s));
      for (const [a, len] of [["x", iw], ["y", ih]]) {
        const lim = Math.abs(len * v.s - W) / 2;   // 图比框大：边不能露进来；图比框小：图不能出框
        v[a] = Math.min(lim, Math.max(-lim, v[a]));
      }
    };
    const box = document.createElement("div");
    box.className = "mp-crop";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", L("裁切 logo", "Crop logo"));
    box.innerHTML = `<header class="mp-head"><div><h3>${L("调整 logo 范围", "Adjust the logo")}</h3>
        <p class="mp-sub">${L("拖动图片选位置，用滑块放大缩小", "Drag to move, use the slider to zoom")}</p></div></header>
      <div class="mp-crop-main">
        <div class="mp-crop-stage" data-noswipe><canvas width="${W}" height="${W}"></canvas><span class="mp-crop-ring" aria-hidden="true"></span></div>
        <label class="mp-crop-zoom"><span>${L("缩小", "Out")}</span>
          <input type="range" min="0" max="1000" step="1" aria-label="${L("缩放", "Zoom")}" data-crop-zoom><span>${L("放大", "In")}</span></label>
        <p class="mp-hint">${L(`只会保存裁好的 ${OUT}px 小图，原图不上传。`, `Only the cropped ${OUT}px image is saved; the original isn't uploaded.`)}</p>
      </div>
      <footer class="mp-foot"><button type="button" class="btn ghost" data-crop-cancel>${L("取消", "Cancel")}</button>
        <button type="button" class="btn primary mp-save" data-crop-ok>${L("用这个范围", "Use this crop")}</button></footer>`;
    panel.appendChild(box);
    const cv = box.querySelector("canvas"), g = cv.getContext("2d"), zoom = box.querySelector("[data-crop-zoom]");
    // 滑块按对数走，放大缩小手感均匀
    const toSlider = () => { zoom.value = String(Math.round(1000 * Math.log(v.s / minS) / Math.log(maxS / minS))); };
    const draw = () => { clamp(); drawLogo(img, g, W, v); };
    const zoomTo = (s, cx = 0, cy = 0) => {          // cx, cy：以画布上这一点为中心缩放
      const r = Math.min(maxS, Math.max(minS, s)) / v.s;
      v.x = cx - (cx - v.x) * r; v.y = cy - (cy - v.y) * r; v.s *= r;
      draw(); toSlider();
    };
    draw(); toSlider();
    zoom.addEventListener("input", () => { zoomTo(minS * Math.pow(maxS / minS, zoom.value / 1000)); });

    const scale = () => W / cv.getBoundingClientRect().width;   // 屏幕像素 → 画布像素
    const at = (e) => { const r = cv.getBoundingClientRect(), k = scale(); return [(e.clientX - r.left) * k - W / 2, (e.clientY - r.top) * k - W / 2]; };
    const pts = new Map();
    let pinch = null;
    const stage = box.querySelector(".mp-crop-stage");
    stage.addEventListener("touchstart", (e) => e.stopPropagation(), { passive: true });   // 不触发面板的下滑关闭
    stage.addEventListener("pointerdown", (e) => {
      stage.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: v.s };
      }
    });
    stage.addEventListener("pointermove", (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      if (pts.size >= 2 && pinch) {
        pts.set(e.pointerId, [e.clientX, e.clientY]);
        const [a, b] = [...pts.values()];
        const mid = at({ clientX: (a[0] + b[0]) / 2, clientY: (a[1] + b[1]) / 2 });
        zoomTo(pinch.s * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d, mid[0], mid[1]);
        return;
      }
      const k = scale();
      v.x += (e.clientX - p[0]) * k; v.y += (e.clientY - p[1]) * k;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      draw();
    });
    const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; };
    stage.addEventListener("pointerup", up);
    stage.addEventListener("pointercancel", up);
    stage.addEventListener("wheel", (e) => {
      e.preventDefault();
      const [cx, cy] = at(e);
      zoomTo(v.s * Math.exp(-e.deltaY / 400), cx, cy);
    }, { passive: false });

    requestAnimationFrame(() => box.classList.add("open"));
    box.querySelector("[data-crop-ok]").focus({ preventScroll: true });
    return new Promise((resolve) => {
      const finish = (ok) => {
        if (!cropDone) return;
        cropDone = null;
        const out = ok ? exportLogo(img, v, W) : null;
        URL.revokeObjectURL(img.src);
        box.remove();
        panel.focus({ preventScroll: true });
        resolve(out);
      };
      cropDone = finish;
      box.addEventListener("click", (e) => {
        e.stopPropagation();   // 不让面板的点击处理当成选项
        if (e.target.closest("[data-crop-ok]")) finish(true);
        else if (e.target.closest("[data-crop-cancel]")) finish(false);
      });
    });
  }

  // ---------------------------------------------------------------- 粘贴：点这一行读剪贴板，或者面板开着时直接按 ⌘V / Ctrl+V
  function pasteSub() {
    if (pasting) return L("读取剪贴板…", "Reading the clipboard…");
    if (pasteNote) return pasteNote;
    if (pasted) return touch ? L("点这里换成剪贴板里的新图", "Tap to use the image on your clipboard instead") : L(`点这里或按 ${pasteKey} 换成剪贴板里的新图`, `Click or press ${pasteKey} to use the image on your clipboard instead`);
    return touch ? L("先复制一张图片，再点这里", "Copy an image first, then tap here") : L(`先复制一张图片，再点这里或直接按 ${pasteKey}`, `Copy an image first, then click here or press ${pasteKey}`);
  }
  async function usePasted(blob) {
    pasting = true; pasteNote = ""; paint();
    try { const out = await processLogo(blob); if (out) { pasted = out; srcOf.paste = blob; sel = "paste"; } }
    catch (err) { pasteNote = err.message; }
    pasting = false; paint();
  }
  async function readClipboard() {
    if (!navigator.clipboard?.read) {
      pasteNote = touch ? L("这个浏览器不能直接读剪贴板，换「上传图片」吧", "This browser can't read the clipboard. Use Upload an image instead.") : L(`这个浏览器不能直接读剪贴板，请按 ${pasteKey}`, `This browser can't read the clipboard directly. Press ${pasteKey} instead.`);
      return paint();
    }
    // 浏览器可能先弹窗问要不要允许读剪贴板：等的时候显示「读取中」，太久没回应就提示改按快捷键（之后允许了照样能用）
    pasting = true; pasteNote = ""; paint();
    const slow = setTimeout(() => {
      pasting = false;
      pasteNote = touch ? L("没读到剪贴板，可以改用「上传图片」", "Couldn't read the clipboard. Try Upload an image instead.") : L(`没读到剪贴板，可以直接按 ${pasteKey}`, `Couldn't read the clipboard. Press ${pasteKey} instead.`);
      paint();
    }, 12000);
    try {
      const items = await navigator.clipboard.read();
      clearTimeout(slow); pasting = false;
      for (const item of items) {
        const type = item.types.find((x) => x.startsWith("image/"));
        if (type) return usePasted(await item.getType(type));
      }
      pasteNote = L("剪贴板里没有图片，先复制一张再试", "There's no image on the clipboard. Copy one and try again.");
    } catch (err) {
      clearTimeout(slow); pasting = false;
      pasteNote = err?.name === "NotAllowedError"
        ? (touch ? L("没能读到剪贴板。再点一次，出现「粘贴」时点它", "Couldn't read the clipboard. Tap again and choose Paste when it appears.") : L(`浏览器没允许读剪贴板，可以直接按 ${pasteKey}`, `The browser didn't allow reading the clipboard. Press ${pasteKey} instead.`))
        : L("剪贴板里没有图片，先复制一张再试", "There's no image on the clipboard. Copy one and try again.");
    }
    paint();
  }
  // 面板开着时按 ⌘V / Ctrl+V：剪贴板里是图片就用它；是文字就照常粘进搜索框
  window.addEventListener("paste", (e) => {
    const el = document.getElementById("mpick");
    if (!el || el.hidden || cropDone) return;
    const file = [...(e.clipboardData?.items || [])].find((i) => i.kind === "file" && i.type.startsWith("image/"))?.getAsFile();
    if (!file) return;
    e.preventDefault();
    usePasted(file);
    el.querySelector(".mp-paste")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });

  // ---------------------------------------------------------------- 保存
  async function save(val) {
    const t = txn, k = B.keyOf(t);
    if (!k) return toast(L("这笔交易没有可用的商户描述", "This transaction has no merchant description to match on"));
    if (val) val = { ...val, at: Date.now() };
    const before = B.getOverride(t);
    B.setLocal(k, val);
    const next = structuredClone(state.rewards);
    next.merchants = { ...(next.merchants || {}) };
    if (val) next.merchants[k] = val; else delete next.merchants[k];
    if (!Object.keys(next.merchants).length) delete next.merchants;
    close();
    const ok = await saveRewards(next, val ? L("商户 logo 已更新", "Merchant logo updated") : L("已恢复自动匹配", "Back to automatic matching"));
    if (!ok) { B.setLocal(k, before); render(); }   // 没存上：本机这份也退回去
    window.RT_DETAIL?.refresh();
  }

  // ---------------------------------------------------------------- 打开 / 关闭
  // 每次打开都重建，界面语言切换后文字跟着变
  function shell() {
    document.getElementById("mpick")?.remove();
    const el = document.createElement("div");
    el.id = "mpick";
    el.hidden = true;
    el.setAttribute("data-i18n-skip", "");
    el.innerHTML = `<div class="d-backdrop" data-mp-close></div>
      <div class="d-panel mp-panel" role="dialog" aria-modal="true" aria-labelledby="mp-title" tabindex="-1">
        <div class="d-grab" aria-hidden="true"><span></span></div>
        <header class="mp-head">
          <div><h3 id="mp-title">${L("选择商户 logo", "Choose merchant logo")}</h3><p class="mp-sub"></p></div>
          <button type="button" class="d-btn close" data-mp-close aria-label="${L("关闭", "Close")}">${ICO.close}</button>
        </header>
        <div class="mp-pv"></div>
        <div class="mp-searchbar">
          <label class="gs-field mp-field">${ICO.search}<input type="search" enterkeyhint="search" autocomplete="off" spellcheck="false" data-mp-q
            placeholder="${L("搜品牌英文名，或直接输入网址", "Search an English brand name, or type a website")}"></label>
          <p class="mp-hint">${L("品牌库以英文品牌为主；小店、商场多半搜不到，知道网址就直接输入网址，或者上传、粘贴图片。", "The library is mostly English brand names. Small shops and malls are often missing, so type the website, or upload or paste an image.")}</p>
        </div>
        <div class="d-body mp-body"><div class="mp-lists"></div></div>
        <footer class="mp-foot"></footer>
      </div>`;
    document.body.appendChild(el);

    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-mp-close]")) return close();
      // 已经上传过一张：先点是选中它，选中后再点才是换一张
      if (e.target.closest(".mp-up") && upload && sel !== "img") { e.preventDefault(); sel = "img"; return paint(); }
      if (e.target.closest("[data-mp-paste]")) {
        if (pasting) return;
        if (pasted && sel !== "paste") { sel = "paste"; pasteNote = ""; return paint(); }   // 已经粘过一张：先点是选中它
        return readClipboard();
      }
      const p = e.target.closest("[data-pick]");
      if (p) { sel = p.dataset.pick; return paint(); }
      if (e.target.closest("[data-mp-adjust]")) {
        const k = sel, src = srcOf[k];
        if (!src || cropDone) return;
        cropLogo(src).then((out) => {
          if (!out) return;
          if (k === "img") upload = out; else pasted = out;
          sel = k; paint();
        }).catch((err) => toast(err.message));
        return;
      }
      if (e.target.closest("[data-mp-save]")) { const s = selected(); if (s) save(s); return; }
      if (e.target.closest("[data-mp-reset]")) return save(null);
    });
    el.addEventListener("input", (e) => { if (e.target.matches("[data-mp-q]")) onQuery(e.target.value); });
    el.addEventListener("change", async (e) => {
      if (!e.target.matches("[data-mp-file]")) return;
      const f = e.target.files?.[0];
      e.target.value = "";
      if (!f) return;
      try { const out = await processLogo(f); if (out) { upload = out; srcOf.img = f; sel = "img"; } paint(); }
      catch (err) { toast(err.message); }
    });
    RT_UTIL.swipeToClose(el, close, { fadeBackdrop: true });
    return el;
  }

  // 面板开着时，键盘事件不再传给下面的交易详情（← → 会翻到别的交易，Esc 会把详情一起关掉）
  window.addEventListener("keydown", (e) => {
    const el = document.getElementById("mpick");
    if (!el || el.hidden) return;
    e.stopPropagation();
    if (cropDone) {   // 裁切框开着：Esc 只关裁切框，Enter 确认
      if (e.key === "Escape") { e.preventDefault(); cropDone(false); }
      else if (e.key === "Enter" && !e.target.matches?.("button")) { e.preventDefault(); cropDone(true); }
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); close(); }
    if (e.key === "Enter" && e.target.matches?.("[data-mp-q]")) { e.preventDefault(); clearTimeout(timer); if (query.trim()) runSearch(query); }
  }, true);

  function open(t) {
    txn = t;
    labels = null; mine = [];
    upload = null; pasted = null; srcOf = { img: null, paste: null }; pasteNote = ""; pasting = false; query = ""; found = []; searchMsg = ""; searching = false; seq++;
    cands = sortList(baseCandidates(t));
    sel = currentSel(t);
    savedSel = B.getOverride(t) ? selected() : null;
    const el = shell();
    el.querySelector(".mp-sub").textContent = t.merchant || t.name || "";
    el.querySelector("[data-mp-q]").value = "";
    paint();
    el.querySelector(".mp-body").scrollTop = 0;
    el.hidden = false;
    document.documentElement.classList.add("d-lock");
    requestAnimationFrame(() => { el.classList.add("open"); el.querySelector(".d-panel").focus({ preventScroll: true }); });
    RT_UTIL.backOpen("mpick", close);

    // 按商户名搜一次品牌库，把同名 / 相近的品牌也列进候选
    const name = t.merchant || "";
    if (B.enabled && B.norm(name).length >= 2) {
      const my = seq;
      B.search(name).then((res) => {
        if (my !== seq || txn !== t) return;
        for (const c of fromSearch(res, name)) addTo(cands, c);
        sortList(cands);
        if (!sel) sel = currentSel(t);
        paint();
      }).catch(() => {});
    }
  }

  function close() {
    const el = document.getElementById("mpick");
    if (!el || el.hidden) return;
    cropDone?.(false);
    RT_UTIL.backClose("mpick");
    el.classList.remove("open");
    const panel = el.querySelector(".d-panel");
    panel.style.transform = "";
    clearTimeout(timer); seq++;
    // 下面的交易详情还开着，背景继续锁住
    if (document.querySelector("#txn-detail:not([hidden]), #weekly:not([hidden]), #gsearch:not([hidden])") == null) document.documentElement.classList.remove("d-lock");
    setTimeout(() => { el.hidden = true; document.querySelector("#txn-detail .d-panel")?.focus({ preventScroll: true }); }, 220);
  }

  window.RT_MERCHANT = { open, close };
})();
