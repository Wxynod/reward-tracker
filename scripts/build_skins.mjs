// 生成 front/skins.css，并核对每套主题里每种文字颜色在最坏背景上的对比度。
//   node scripts/build_skins.mjs          生成 + 核对，不达标就报错退出
//   node scripts/build_skins.mjs --check  只核对、打印表格
//
// 「最坏背景」怎么算：页面底色的每个色标，分别叠上背景图案里的每一种颜色（按它的不透明度），
// 再加上所有图案颜色全部叠在一起的情况；半透明卡片按「卡片色 × 不透明度」再叠在这些背景上；
// 手机上吸顶的标签栏按 92% 的纸色叠在这些背景上。毛玻璃模糊会把图案抹匀，实际只会比这里算的更好读。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SKINS, derive, mix, contrast } from "./skins.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECK_ONLY = process.argv.includes("--check");

// ---------------------------------------------------------------- 读 style.css 里白天 / 夜间的默认值
const css = fs.readFileSync(path.join(ROOT, "front/style.css"), "utf8");
const block = (re) => {
  const m = css.match(re); if (!m) throw new Error("找不到变量块 " + re);
  const out = {}; for (const [, k, v] of m[1].matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{3,6})\b/g)) out[k] = v; return out;
};
const BASE = { light: block(/:root \{([\s\S]*?)\n\}/), dark: block(/html\[data-theme="dark"\] \{([\s\S]*?)\n\}/) };
BASE.dark = { ...BASE.light, ...BASE.dark };

const TAB_PAPER = 0.92;   // 吸顶标签栏的纸色浓度

// ---------------------------------------------------------------- 核对
function surfaces(s, v) {
  // 每层图案给出几种「这一点上可能是什么颜色」：stack 的层（如层叠的远山）所有颜色会叠在一起，其余的层一次只出现一种颜色；
  // 不同的层可能在任何位置重叠，所以逐层组合，取所有组合
  // 标了 region 的层只在屏幕的那一块（比如远山在下、太阳在右上），不同 region 的层不会重叠
  const art = s.art.filter((l) => !l.speck && l.inks.length);
  const regions = [...new Set(art.map((l) => l.region).filter(Boolean))];
  const scenes = regions.length ? regions.map((r) => art.filter((l) => !l.region || l.region === r)) : [art];
  const uniq = (xs) => [...new Set(xs)];
  let page = [];
  for (const scene of scenes) {
    let pts = [...s.base];
    for (const l of scene) {
      const opts = [null, ...(l.stack ? [l.inks] : l.inks.map((x) => [x]))];
      pts = pts.flatMap((bg) => opts.map((o) => (o ? o.reduce((acc, [c, a]) => mix(c, acc, a), bg) : bg)));
    }
    page.push(...pts);
  }
  page = uniq(page);
  return {
    page,
    glass: uniq(page.map((p) => mix(v["--card"], p, s.glass.a))),
    tab: uniq(page.map((p) => mix(v["--paper"], p, TAB_PAPER))),
    solid: uniq([v["--card"], v["--paper"], v["--pop"]]),
    speck: s.art.filter((l) => l.speck).flatMap((l) => l.inks.map(([c, a]) => mix(c, s.base[0], a))),
  };
}
const worst = (fg, bgs) => bgs.reduce((w, bg) => { const r = contrast(fg, bg); return r < w.r ? { r, bg } : w; }, { r: 99, bg: null });

// 要核对的文字：[变量, 说明, 最低对比度, 出现在哪些底上]
// 直接压在页面背景上的只有：标题（大字）、标签栏、页头小字；列表、表格、数字都在半透明卡片里
const ROLES = [
  ["--ink", "正文", 4.5, ["page", "glass", "tab", "solid"]],
  ["--muted", "次要文字", 4.5, ["page", "glass", "tab", "solid"]],
  ["--muted-2", "次要文字 2", 4.5, ["glass", "solid"]],
  ["--chip-ink", "标签文字", 4.5, ["glass", "solid"]],
  ["--pending-tag", "待入账标签", 4.5, ["glass", "solid"]],
  ["--seal", "强调色文字", 4.5, ["glass", "tab", "solid"]],
  ["--seal", "强调色（页面上只用作线条和大字）", 3, ["page"]],
  ["--jade", "正数 / 完成", 4.5, ["glass", "solid"]],
  ["--gold-ink", "金色文字", 4.5, ["glass", "solid"]],
  ["--chase", "Chase 蓝", 3, ["glass", "solid"]],
  ["--amex", "Amex 蓝", 3, ["glass", "solid"]],
  ["--bonvoy", "Bonvoy 红", 3, ["glass", "solid"]],
  ["--blue", "蓝", 3, ["glass", "solid"]],
  ["--green", "绿", 3, ["glass", "solid"]],
  ["--pink", "粉", 3, ["glass", "solid"]],
  ["--pending-ink", "待入账（故意淡一些）", 2.5, ["glass", "solid"]],
];
const PAIRS = [ // [文字, 底, 最低]
  ["--on-accent", "--seal", 4.5], ["--on-inverse", "--inverse", 4.5], ["--warn-ink", "--warn-bg", 4.5],
  ["--note-ink", "--note-bg", 4.5], ["--ink", "--soon-bg", 4.5], ["--ink", "--jade-bg", 4.5], ["--seal", "--soon-bg", 4.5],
  ["--heat-fg-4", "--heat-4", 4.5], ["--heat-fg-3", "--heat-3", 3],
];

let failed = 0; const report = [];
const all = SKINS.map((s) => {
  const v = { ...BASE[s.mode], ...derive(s) };
  const sf = surfaces(s, v);
  const rows = [];
  for (const [k, label, min, on] of ROLES) {
    const w = worst(v[k], on.flatMap((x) => sf[x]));
    const ok = w.r >= min; if (!ok) failed++;
    rows.push({ k: min < 4.5 && k === "--seal" ? "--seal (页面)" : k, label, min, r: w.r, bg: w.bg, ok });
  }
  for (const [fg, bg, min] of PAIRS) {
    const r = contrast(v[fg], v[bg]); const ok = r >= min; if (!ok) failed++;
    rows.push({ k: `${fg} / ${bg}`, label: "", min, r, bg: v[bg], ok });
  }
  report.push({ s, rows, sf, v });
  return { s, v, sf };
});

for (const { s, rows, sf } of report) {
  console.log(`\n${s.mode === "light" ? "☀" : "☾"} ${s.zh} (${s.id})  卡片不透明度 ${s.glass.a}  背景样本 ${sf.page.length} 个`);
  for (const r of rows) console.log(`  ${r.ok ? "✓" : "✗"} ${r.k.padEnd(26)} ${r.r.toFixed(2).padStart(5)} ≥ ${r.min}  最坏底 ${r.bg}  ${r.label}`);
}
// 给预览页 / 回复用的摘要：每套主题正文和次要文字的最低值
const summary = report.map(({ s, rows }) => {
  const g = (k) => rows.find((r) => r.k === k).r;
  return { id: s.id, mode: s.mode, zh: s.zh, ink: +g("--ink").toFixed(1), muted: +g("--muted").toFixed(1), seal: +g("--seal").toFixed(1),
    min: +Math.min(...rows.filter((r) => r.min >= 4.5).map((r) => r.r)).toFixed(2) };
});
fs.writeFileSync(path.join(ROOT, "scripts/skins-contrast.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(`\n${failed ? "✗ " + failed + " 项不达标" : "✓ 全部达标"}`);
if (CHECK_ONLY) process.exit(failed ? 1 : 0);
if (failed) process.exit(1);

// ---------------------------------------------------------------- 生成 CSS
const sel = (id) => `html[data-skin="${id}"]`;
const prefix = (id, extra) => extra.replace(/([^{}]+)\{/g, (m, sels) =>
  sels.trim().startsWith("@") ? m : sels.split(",").map((x) => `${sel(id)} ${x.trim()}`).join(",\n") + " {");
const noFixed = (x) => x.replace(/\s+fixed\b/g, "");

let out = `/* 由 scripts/build_skins.mjs 根据 scripts/skins.mjs 生成，别直接改这个文件。
   十套背景主题：5 套白天（水墨、晨雾、蓝图、包豪斯、樱）+ 5 套夜间（极光、霓虹、墨金、深海、磷光终端）。
   theme.js 按当前是白天还是夜间，把选中的主题写到 <html data-skin="…">；没选（经典）就不写，样式照旧。
   每套主题的文字对比度都按最坏的背景核对过（正文、次要文字、强调色 ≥ 4.5:1），见 scripts/skins-contrast.json。 */

/* ---- 所有主题共用：背景图案铺在固定的一层上，大卡片半透明 + 毛玻璃，弹出层保持实心 */
html[data-skin] body { background: transparent; }
html[data-skin] body::before {
  content: ""; position: fixed; inset: 0; z-index: -1; pointer-events: none;
  background: var(--sk-art);
}
html[data-skin] :where(.card, .stat, .program, .an-card, .wk-card, .acct-toolbar, .ad-sec, .d-strip, .d-sec) {
  background-color: var(--card-glass);
  -webkit-backdrop-filter: blur(var(--sk-blur)) saturate(1.15); backdrop-filter: blur(var(--sk-blur)) saturate(1.15);
}
html[data-skin] :where(.card, .an-card, .wk-card, .program, .ad-sec) :where(.card, .an-card, .wk-card) {
  -webkit-backdrop-filter: none; backdrop-filter: none;
}
html[data-skin] :is(.login-card, .settings, .picker, .csel-pop, #an-tip, .wk-arch, .msel-menu, #ign-pop) { background: var(--pop); }
@media (max-width: 640px) and (pointer: coarse) {
  html[data-skin] .tabs { background: color-mix(in srgb, var(--paper) ${Math.round(TAB_PAPER * 100)}%, transparent); }
  /* 手机顶上的状态栏：图案在最上面一小段里淡进主题的顶色（--sk-bar，也是 theme-color），
     状态栏是实心色块时（主屏幕 App）两者接得上，不会把花枝、网格一刀切断；
     页面画到状态栏底下时（viewport-fit=cover），状态栏里是同色的柔和过渡，时间和电量也看得清 */
  html[data-skin] body::before {
    background:
      linear-gradient(180deg, var(--sk-bar) 0, color-mix(in srgb, var(--sk-bar) 55%, transparent) calc(var(--sat, env(safe-area-inset-top, 0px)) + 10px), transparent calc(var(--sat, env(safe-area-inset-top, 0px)) + 64px)) 0 0 / 100% calc(var(--sat, env(safe-area-inset-top, 0px)) + 64px) no-repeat,
      var(--sk-art);
  }
}
/* 交易列表本来直接写在页面上，有背景主题时给它也垫一层半透明卡片 */
html[data-skin] #txn-list:not(:empty) {
  background-color: var(--card-glass); border: 1px solid var(--line); border-radius: var(--radius); padding: 4px 16px 10px;
  -webkit-backdrop-filter: blur(var(--sk-blur)) saturate(1.15); backdrop-filter: blur(var(--sk-blur)) saturate(1.15);
}
@media (max-width: 640px) { html[data-skin] #txn-list:not(:empty) { padding: 2px 12px 8px; } }
@keyframes skBlink { 50% { opacity: 0; } }

/* ---- 设置里的主题选择器（没有背景主题时也要用，所以不加 [data-skin]） */
.skin-picker { margin-top: 12px; display: grid; gap: 10px; }
.sk-row { display: grid; gap: 6px; }
.sk-label { font-size: 12px; color: var(--muted); letter-spacing: .04em; }
.sk-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 6px; }
.sk-btn {
  display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 4px 2px 3px; min-width: 0;
  border: 1px solid transparent; border-radius: 10px; background: none; cursor: pointer; color: var(--muted); font-size: 11.5px; line-height: 1.2;
  transition: border-color .15s, color .15s, background .15s;
}
.sk-btn span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sk-btn:hover { color: var(--ink); background: rgb(var(--hov) / .05); }
.sk-btn.on { color: var(--ink); border-color: var(--rule); }
.sk-btn.live { border-color: var(--seal); font-weight: 600; }
.sk-sw {
  position: relative; display: block; width: 100%; max-width: 44px; aspect-ratio: 1; border-radius: 9px; overflow: hidden;
  background: linear-gradient(135deg, var(--s0) 0 55%, var(--s1) 55%); box-shadow: inset 0 0 0 1px rgb(127 127 127 / .3);
}
.sk-sw b { position: absolute; border-radius: 50%; width: 30%; aspect-ratio: 1; }
.sk-sw b:nth-child(1) { left: 14%; top: 16%; background: var(--s2); }
.sk-sw b:nth-child(2) { left: 50%; top: 16%; background: var(--s3); }
.sk-sw b:nth-child(3) { left: 14%; bottom: 14%; width: 66%; height: 9%; aspect-ratio: auto; border-radius: 2px; background: var(--s4); opacity: .85; }

@media (prefers-reduced-motion: reduce) { html[data-skin] .brand h1::after { animation: none; } }
`;

for (const { s, v } of all) {
  const own = derive(s);
  const art = [...s.art.map((l) => noFixed(l.css)), s.baseCss].join(",\n    ");
  out += `\n/* ================================================ ${s.mode === "light" ? "白天" : "夜间"} · ${s.zh}（${s.en}）：${s.note} */\n`;
  out += `${sel(s.id)} {\n  color-scheme: ${s.mode};\n  background-color: ${s.base[0]};\n  --sk-bar: ${s.bar || s.base[0]};\n`;
  for (const [k, val] of Object.entries(own)) out += `  ${k}: ${val};\n`;
  out += `  --sk-art:\n    ${art};\n}\n`;
  if (s.css) out += prefix(s.id, s.css.trim().replace(/\n\s+/g, "\n")).replace(/\}(?!\n)/g, "}\n") + "\n";
}
fs.writeFileSync(path.join(ROOT, "front/skins.css"), out);

// theme.js 用的清单（id、名字、模式、预览色、地址栏 / 状态栏颜色 = 页面顶上的颜色）
const list = SKINS.map((s) => ({ id: s.id, mode: s.mode, zh: s.zh, en: s.en, paper: s.bar || s.base[0], swatch: [s.base[0], s.pal.card, s.pal.seal, s.pal.jade, s.pal.ink] }));
fs.writeFileSync(path.join(ROOT, "front/skins.js"),
  `// 由 scripts/build_skins.mjs 生成：背景主题清单，theme.js 用它画选择器和设置地址栏颜色\nwindow.RT_SKINS = ${JSON.stringify(list)};\n`);
console.log(`写出 front/skins.css（${(out.length / 1024).toFixed(1)} KB）和 front/skins.js`);
