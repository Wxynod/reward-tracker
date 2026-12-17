// Reward Tracker — 十套背景主题的定义（5 套白天 + 5 套夜间）。
// build_skins.mjs 用这里的数据生成 front/skins.css，并逐套核对文字对比度（WCAG AA）。
//
// 每套主题：
//   base   底色（渐变的每个色标都列出来，对比度按最坏的那个算）
//   art    背景图案，从上到下叠：每层是一段 CSS background（渐变或内嵌 SVG），
//          inks 列出这一层用到的颜色和不透明度（核对时把它们叠到底色上，取最坏的情况）
//   pal    主色：paper（实心底，弹窗用）、card（卡片实心色）、ink、muted、seal（强调色）、jade（正数 / 完成）
//   glass  卡片的不透明度 a 和背景模糊 blur（px）；a 越低越通透，核对时按「卡片叠在最坏的背景色上」算
//   css    这套主题独有的小装饰（标题、边框、按钮），只改外观，不改文字颜色
// 其余几十个衍生变量（分隔线、底纹、热力图、提示框……）由 derive() 按主色算出来。

// ---------------------------------------------------------------- 颜色工具
export const hex = (c) => {
  const h = c.replace("#", "");
  const n = h.length === 3 ? h.split("").map((x) => x + x).join("") : h;
  return [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16));
};
export const toHex = (rgb) => "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
// a 盖在 b 上，a 占 t（0–1）
export const mix = (a, b, t) => { const A = hex(a), B = hex(b); return toHex(A.map((v, i) => v * t + B[i] * (1 - t))); };
const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export const lum = (c) => { const [r, g, b] = hex(c).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const rgbTriplet = (c) => hex(c).join(" ");
const rgba = (c, a) => `rgb(${rgbTriplet(c)} / ${a})`;

// 内嵌 SVG → CSS url()
const svg = (body, w, h, extra = "") =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'${extra}>${body}</svg>`).replace(/'/g, "%27")}")`;
// 纸张纤维 / 颗粒噪点（feTurbulence），颜色 c、最大不透明度 a
const noise = (c, a, freq = 0.85) => {
  const [r, g, b] = hex(c).map((v) => (v / 255).toFixed(3));
  return svg(`<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='${freq}' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 ${r} 0 0 0 0 ${g} 0 0 0 0 ${b} 0 0 0 ${a * 2} -${a * 0.6}'/></filter><rect width='100%' height='100%' filter='url(%23n)'/>`, 220, 220);
};

// ---------------------------------------------------------------- 十套主题
export const SKINS = [
  // ============================================================ 白天
  {
    id: "inkwash", mode: "light", zh: "水墨", en: "Ink Wash",
    note: "宣纸底，远山三层淡墨，右上一枚朱砂日",
    base: ["#f2eee4", "#ebe5d8"],
    baseCss: "linear-gradient(180deg, #f2eee4 0%, #ebe5d8 100%)",
    art: [
      { css: `${noise("#2a261e", 0.05)} 0 0 / 220px 220px repeat`, inks: [["#2a261e", 0.05]] },
      { css: `${svg(`<g fill='%231f1d19'>
          <path fill-opacity='.04' d='M0 300 C160 230 250 150 380 190 C470 215 540 120 660 150 C800 185 860 90 1000 130 C1120 165 1220 110 1440 170 L1440 600 L0 600Z'/>
          <path fill-opacity='.055' d='M0 390 C140 330 230 300 330 330 C430 360 520 260 640 290 C760 320 840 380 960 340 C1100 295 1200 250 1440 320 L1440 600 L0 600Z'/>
          <path fill-opacity='.07' d='M0 480 C120 440 220 420 320 445 C420 470 500 410 620 430 C760 455 880 500 1000 470 C1120 440 1260 420 1440 455 L1440 600 L0 600Z'/>
        </g>`, 1440, 600, " preserveAspectRatio='xMidYMax slice'")} center bottom / max(100vw, 1100px) auto no-repeat`,
        inks: [["#1f1d19", 0.04], ["#1f1d19", 0.055], ["#1f1d19", 0.07]], stack: true, region: "bottom" },
      { css: "radial-gradient(circle at 84% 14%, rgb(181 48 42 / .10) 0 70px, rgb(181 48 42 / .05) 72px, transparent 120px) no-repeat fixed",
        inks: [["#b5302a", 0.10]], region: "top" },
    ],
    pal: { paper: "#f4f0e7", card: "#fcfaf4", ink: "#1b1a17", muted: "#514c45", seal: "#ae2c25", jade: "#2b6450" },
    glass: { a: 0.82, blur: 14 },
    css: `
      .brand h1 { letter-spacing: .18em; }
      .masthead { border-bottom: 2px solid var(--ink); }`,
  },
  {
    id: "haze", mode: "light", zh: "晨雾", en: "Morning Haze",
    note: "桃色、淡紫、薄荷、天蓝四团柔光，毛玻璃卡片",
    base: ["#f4f1f8", "#ffd9c7", "#ddd5ff", "#cdf1e3", "#d3e7ff"],
    baseCss: "#f4f1f8",
    art: [
      { css: `radial-gradient(45vmax 40vmax at 8% 6%, #ffd9c7 0%, rgb(255 217 199 / 0) 70%) no-repeat fixed,
              radial-gradient(48vmax 42vmax at 92% 18%, #ddd5ff 0%, rgb(221 213 255 / 0) 70%) no-repeat fixed,
              radial-gradient(50vmax 45vmax at 18% 88%, #cdf1e3 0%, rgb(205 241 227 / 0) 70%) no-repeat fixed,
              radial-gradient(46vmax 40vmax at 88% 92%, #d3e7ff 0%, rgb(211 231 255 / 0) 70%) no-repeat fixed`,
        inks: [] },
      { css: `${noise("#5a4f7a", 0.035, 0.9)} 0 0 / 220px 220px repeat`, inks: [["#5a4f7a", 0.035]] },
    ],
    pal: { paper: "#f7f5fb", card: "#ffffff", ink: "#221f33", muted: "#58546b", seal: "#c0345f", jade: "#1b7059" },
    glass: { a: 0.6, blur: 26 },
    radius: "16px",
    css: `
      .card, .stat, .an-card, .program { border-color: rgb(255 255 255 / .75); box-shadow: 0 8px 30px rgb(80 60 140 / .08), inset 0 1px 0 rgb(255 255 255 / .9); }
      .masthead { border-bottom-color: rgb(34 31 51 / .25); }
      .btn.primary { background: linear-gradient(135deg, #c0345f, #9b3fbf); border-color: transparent; }`,
  },
  {
    id: "blueprint", mode: "light", zh: "蓝图", en: "Blueprint",
    note: "工程制图纸：细网格 + 粗网格，角落一组圆规弧线",
    base: ["#edf3f9"],
    baseCss: "#edf3f9",
    art: [
      { css: `linear-gradient(rgb(37 99 170 / .07) 1px, transparent 1px) 0 0 / 12px 12px,
              linear-gradient(90deg, rgb(37 99 170 / .07) 1px, transparent 1px) 0 0 / 12px 12px`,
        inks: [["#2563aa", 0.07], ["#2563aa", 0.07]] },
      { css: `linear-gradient(rgb(37 99 170 / .12) 1px, transparent 1px) 0 0 / 60px 60px,
              linear-gradient(90deg, rgb(37 99 170 / .12) 1px, transparent 1px) 0 0 / 60px 60px`,
        inks: [["#2563aa", 0.12], ["#2563aa", 0.12]] },
      { css: `${svg(`<g fill='none' stroke='%231c4f8a' stroke-opacity='.13' stroke-width='1.2'>
          <circle cx='520' cy='520' r='120'/><circle cx='520' cy='520' r='190' stroke-dasharray='6 5'/><circle cx='520' cy='520' r='260'/>
          <path d='M520 220 V600 M220 520 H600 M330 330 L600 600'/><path d='M410 520 A110 110 0 0 1 520 410' stroke-width='2.4'/></g>`, 600, 600)} right bottom / min(60vw, 520px) auto no-repeat fixed`,
        inks: [["#1c4f8a", 0.13]], region: "corner" },
    ],
    pal: { paper: "#f1f6fb", card: "#fbfdff", ink: "#0e2645", muted: "#3d5069", seal: "#a8360a", jade: "#0f6e52" },
    glass: { a: 0.9, blur: 6 },
    radius: "4px",
    css: `
      .brand h1 { font-family: var(--font-mono); font-weight: 600; letter-spacing: -.02em; text-transform: uppercase; font-size: 26px; }
      .masthead { border-bottom: 2px solid #1c4f8a; }
      .card, .stat, .an-card, .program { border-color: #b7cbe2; }
      .section-title, .rewards-head h2 { font-family: var(--font-mono); text-transform: uppercase; letter-spacing: .06em; font-size: 15px; }`,
  },
  {
    id: "bauhaus", mode: "light", zh: "包豪斯", en: "Bauhaus",
    note: "奶油底上的红圆、蓝四分之一圆、黄方块和黑色细线，直角粗边框",
    base: ["#f1eadb"],
    baseCss: "#f1eadb",
    art: [
      { css: `${svg(`<g>
          <circle cx='1180' cy='130' r='150' fill='%23d23a2c' fill-opacity='.13'/>
          <path d='M0 760 A260 260 0 0 1 260 1020 L0 1020Z' fill='%231e4c9a' fill-opacity='.13'/>
          <rect x='1010' y='700' width='220' height='220' fill='%23f0b400' fill-opacity='.2'/>
          <rect x='70' y='90' width='26' height='340' fill='%23161514' fill-opacity='.08'/>
          <path d='M600 1020 L1440 420' stroke='%23161514' stroke-opacity='.1' stroke-width='3'/>
          <circle cx='300' cy='560' r='60' fill='none' stroke='%231e4c9a' stroke-opacity='.16' stroke-width='10'/>
        </g>`, 1440, 1020, " preserveAspectRatio='xMidYMid slice'")} center / cover no-repeat fixed`,
        inks: [["#d23a2c", 0.13], ["#1e4c9a", 0.13], ["#f0b400", 0.2], ["#161514", 0.1], ["#1e4c9a", 0.16]] },
      { css: `${noise("#3a3226", 0.04)} 0 0 / 220px 220px repeat`, inks: [["#3a3226", 0.04]] },
    ],
    pal: { paper: "#f4eee2", card: "#fffdf7", ink: "#141312", muted: "#57524a", seal: "#c22f1e", jade: "#1d6644" },
    glass: { a: 0.86, blur: 10 },
    radius: "0px",
    css: `
      .card, .stat, .an-card, .program, .filters > *, .month { border: 1.5px solid #141312; }
      .program, .stat, .an-card, .card { box-shadow: 5px 5px 0 rgb(20 19 18 / .85); }
      .btn { border-radius: 0; border-color: #141312; }
      .brand h1 { font-family: var(--font-sans); font-weight: 800; letter-spacing: -.01em; }
      .masthead { border-bottom: 4px solid #141312; }
      .tabs .tab-ink { height: 4px; border-radius: 0; background: #f0b400; }`,
  },
  {
    id: "sakura", mode: "light", zh: "樱", en: "Sakura",
    note: "淡粉渐变，飘落的花瓣，左上一枝樱花",
    base: ["#fcf2f3", "#f6e5ea"],
    baseCss: "linear-gradient(170deg, #fcf2f3 0%, #f6e5ea 100%)",
    art: [
      { css: `${svg(`<g>
          <path d='M40 60 c10 -14 30 -12 30 4 c-2 12 -18 18 -30 -4z' fill='%23e597aa' fill-opacity='.28' transform='rotate(18 55 60)'/>
          <path d='M170 30 c8 -10 24 -9 24 3 c-1 9 -14 13 -24 -3z' fill='%23f2bccb' fill-opacity='.4' transform='rotate(-30 182 30)'/>
          <path d='M120 170 c10 -14 30 -12 30 4 c-2 12 -18 18 -30 -4z' fill='%23e597aa' fill-opacity='.22' transform='rotate(70 135 170)'/>
          <path d='M230 140 c8 -10 24 -9 24 3 c-1 9 -14 13 -24 -3z' fill='%23e597aa' fill-opacity='.3' transform='rotate(140 242 140)'/>
          <path d='M60 250 c8 -10 24 -9 24 3 c-1 9 -14 13 -24 -3z' fill='%23f2bccb' fill-opacity='.42' transform='rotate(-80 72 250)'/>
          <path d='M260 270 c10 -14 30 -12 30 4 c-2 12 -18 18 -30 -4z' fill='%23f2bccb' fill-opacity='.36' transform='rotate(40 275 270)'/>
        </g>`, 320, 320)} 0 0 / 320px 320px repeat`,
        inks: [["#e597aa", 0.3], ["#f2bccb", 0.42]] },
      { css: `${svg(`<g fill='none' stroke='%235e3f42' stroke-opacity='.14' stroke-linecap='round'>
          <path d='M-10 40 C80 70 150 60 230 120 C290 165 330 170 400 160' stroke-width='9'/>
          <path d='M150 75 C190 30 230 20 270 10' stroke-width='5'/><path d='M260 140 C280 190 300 210 330 230' stroke-width='4'/></g>
        <g fill='%23e48aa1' fill-opacity='.3'>
          <circle cx='270' cy='12' r='16'/><circle cx='330' cy='230' r='14'/><circle cx='400' cy='160' r='18'/><circle cx='205' cy='95' r='12'/></g>`, 440, 260)} left top / min(70vw, 440px) auto no-repeat`,
        inks: [["#5e3f42", 0.14], ["#e48aa1", 0.3]], region: "top" },
    ],
    pal: { paper: "#fcf4f5", card: "#fffafb", ink: "#2e2125", muted: "#5c4650", seal: "#b02f56", jade: "#26704f" },
    glass: { a: 0.84, blur: 12 },
    radius: "14px",
    css: `
      .card, .stat, .an-card, .program { border-color: #f0d3da; box-shadow: 0 6px 22px rgb(176 47 86 / .07); }
      .masthead { border-bottom-color: #d9a4b2; }`,
  },

  // ============================================================ 夜间
  {
    id: "aurora", mode: "dark", zh: "极光", en: "Aurora",
    note: "深蓝夜空，绿、青、紫三条极光，稀疏的星点",
    base: ["#070b18", "#0b1631"],
    baseCss: "linear-gradient(180deg, #0b1631 0%, #070b18 70%)",
    art: [
      { css: `${svg(`<g fill='%23ffffff'>
          <circle cx='20' cy='30' r='.9' fill-opacity='.5'/><circle cx='140' cy='80' r='.7' fill-opacity='.4'/><circle cx='260' cy='20' r='1' fill-opacity='.5'/>
          <circle cx='330' cy='140' r='.6' fill-opacity='.35'/><circle cx='80' cy='190' r='.8' fill-opacity='.45'/><circle cx='210' cy='240' r='.6' fill-opacity='.35'/>
          <circle cx='380' cy='300' r='.9' fill-opacity='.45'/><circle cx='30' cy='340' r='.6' fill-opacity='.35'/><circle cx='170' cy='370' r='.8' fill-opacity='.4'/></g>`, 400, 400)} 0 0 / 400px 400px repeat`,
        inks: [["#ffffff", 0.5]], speck: true },
      { css: `radial-gradient(60vmax 22vmax at 25% 12%, rgb(63 224 160 / .2) 0%, rgb(63 224 160 / 0) 70%) no-repeat fixed,
              radial-gradient(55vmax 20vmax at 70% 6%, rgb(41 182 216 / .16) 0%, rgb(41 182 216 / 0) 70%) no-repeat fixed,
              radial-gradient(50vmax 26vmax at 88% 28%, rgb(138 92 255 / .2) 0%, rgb(138 92 255 / 0) 70%) no-repeat fixed`,
        inks: [["#3fe0a0", 0.2], ["#29b6d8", 0.16], ["#8a5cff", 0.2]], stack: true },
    ],
    pal: { paper: "#0b1226", card: "#121b36", ink: "#e9eef8", muted: "#bfc8dc", seal: "#c2adff", jade: "#58e3a8" },
    glass: { a: 0.74, blur: 20 },
    radius: "14px",
    css: `
      .card, .stat, .an-card, .program { border-color: rgb(160 190 255 / .14); }
      .brand h1 { background: linear-gradient(90deg, #8af0c8, #9fd3ff 45%, #c9b4ff); -webkit-background-clip: text; background-clip: text; color: transparent; }
      .masthead { border-bottom-color: rgb(160 190 255 / .3); }`,
  },
  {
    id: "neon", mode: "dark", zh: "霓虹", en: "Synthwave",
    note: "紫黑天幕，地平线上一轮条纹落日，透视网格地面",
    base: ["#10041c", "#2a0b3d", "#3b0d45"],
    baseCss: "linear-gradient(180deg, #10041c 0%, #2a0b3d 62%, #3b0d45 100%)",
    art: [
      { css: `${svg(`<defs><linearGradient id='s' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='%23ffcf5c'/><stop offset='.55' stop-color='%23ff4f9a'/><stop offset='1' stop-color='%23b23ad8'/></linearGradient>
          <mask id='m'><rect width='400' height='400' fill='white'/><g fill='black'><rect y='230' width='400' height='8'/><rect y='262' width='400' height='11'/><rect y='296' width='400' height='14'/><rect y='330' width='400' height='18'/></g></mask></defs>
          <circle cx='200' cy='200' r='170' fill='url(%23s)' fill-opacity='.2' mask='url(%23m)'/>`, 400, 400)} center 56vh / min(80vw, 520px) auto no-repeat fixed`,
        inks: [["#ffcf5c", 0.2], ["#ff4f9a", 0.2], ["#b23ad8", 0.2]] },
      { css: `${svg(`<g stroke='%23ff3fa4' stroke-opacity='.26' stroke-width='1.4' fill='none'>
          <path d='M0 2 H1000'/><path d='M0 14 H1000'/><path d='M0 32 H1000'/><path d='M0 58 H1000'/><path d='M0 96 H1000'/><path d='M0 150 H1000'/><path d='M0 230 H1000'/><path d='M0 340 H1000'/>
          <path d='M500 0 L500 400'/><path d='M450 0 L250 400'/><path d='M550 0 L750 400'/><path d='M400 0 L0 400'/><path d='M600 0 L1000 400'/>
          <path d='M350 0 L-250 400'/><path d='M650 0 L1250 400'/><path d='M300 0 L-500 400'/><path d='M700 0 L1500 400'/></g>`, 1000, 400, " preserveAspectRatio='none'")} center bottom / 100% 34vh no-repeat fixed,
              linear-gradient(180deg, transparent calc(66vh - 2px), rgb(255 63 164 / .2) 66vh, rgb(59 13 69 / .5) calc(66vh + 30px), transparent 100vh) no-repeat fixed`,
        inks: [["#ff3fa4", 0.26], ["#ff3fa4", 0.2]] },
    ],
    pal: { paper: "#170826", card: "#1d0b30", ink: "#fbf4ff", muted: "#dcc8ee", seal: "#ff80ca", jade: "#3ff2cc" },
    glass: { a: 0.8, blur: 14 },
    radius: "10px",
    css: `
      .card, .stat, .an-card, .program { border-color: rgb(80 240 255 / .28); box-shadow: 0 0 0 1px rgb(255 92 184 / .08), 0 0 24px rgb(80 240 255 / .08); }
      .brand h1 { color: #ffe6f6; text-shadow: 0 0 6px rgb(255 92 184 / .8), 0 0 18px rgb(255 92 184 / .5); font-style: italic; }
      .masthead { border-bottom: 1px solid rgb(80 240 255 / .55); box-shadow: 0 1px 12px rgb(80 240 255 / .25); }
      .btn.primary { box-shadow: 0 0 14px rgb(255 92 184 / .45); }
      .tabs .tab-ink { box-shadow: 0 0 10px var(--seal); }`,
  },
  {
    id: "deco", mode: "dark", zh: "墨金", en: "Art Deco",
    note: "近黑底上一层金色扇形鳞纹，四角暗角，金边卡片",
    base: ["#0e0d0b", "#16130d"],
    baseCss: "radial-gradient(120% 90% at 50% 30%, #16130d 0%, #0e0d0b 70%)",
    art: [
      { css: `${svg(`<g fill='none' stroke='%23c9a24a' stroke-opacity='.11' stroke-width='1'>
          <path d='M0 40 A40 40 0 0 1 80 40'/><path d='M8 40 A32 32 0 0 1 72 40'/><path d='M16 40 A24 24 0 0 1 64 40'/><path d='M24 40 A16 16 0 0 1 56 40'/>
          <path d='M-40 80 A40 40 0 0 1 40 80'/><path d='M-32 80 A32 32 0 0 1 32 80'/><path d='M-24 80 A24 24 0 0 1 24 80'/><path d='M-16 80 A16 16 0 0 1 16 80'/>
          <path d='M40 80 A40 40 0 0 1 120 80'/><path d='M48 80 A32 32 0 0 1 112 80'/><path d='M56 80 A24 24 0 0 1 104 80'/><path d='M64 80 A16 16 0 0 1 96 80'/></g>`, 80, 80)} 0 0 / 80px 80px repeat`,
        inks: [["#c9a24a", 0.11]] },
      { css: "radial-gradient(130% 100% at 50% 40%, transparent 55%, rgb(0 0 0 / .55) 100%) no-repeat fixed", inks: [] },
    ],
    pal: { paper: "#12100c", card: "#1a1711", ink: "#f2e9d3", muted: "#b5a98c", seal: "#dcb45c", jade: "#93cfa4" },
    glass: { a: 0.88, blur: 8 },
    radius: "6px",
    css: `
      .card, .stat, .an-card, .program { border-color: rgb(220 180 92 / .38); box-shadow: inset 0 0 0 3px rgb(18 16 12 / .9), inset 0 0 0 4px rgb(220 180 92 / .16); }
      .brand h1 { color: #e7c675; letter-spacing: .2em; text-transform: uppercase; font-size: 26px; }
      .masthead { border-bottom: 1px solid #dcb45c; box-shadow: 0 3px 0 -2px rgb(220 180 92 / .5); padding-bottom: 18px; }
      .section-title, .rewards-head h2 { letter-spacing: .16em; text-transform: uppercase; color: #e7c675; }`,
  },
  {
    id: "abyss", mode: "dark", zh: "深海", en: "Deep Sea",
    note: "上浅下深的海水，顶上透下来的光束，缓缓上浮的气泡",
    base: ["#06293a", "#031823", "#020a10"],
    baseCss: "linear-gradient(180deg, #06293a 0%, #031823 45%, #020a10 100%)",
    art: [
      { css: `linear-gradient(100deg, transparent 18%, rgb(110 225 255 / .06) 22%, transparent 27%, transparent 40%, rgb(110 225 255 / .06) 44%, transparent 50%, transparent 62%, rgb(110 225 255 / .07) 66%, transparent 71%) 0 0 / 100% 75vh no-repeat fixed`,
        inks: [["#6ee1ff", 0.07]] },
      { css: `${svg(`<g fill='none' stroke='%238fe9ff' stroke-width='1.2'>
          <circle cx='40' cy='60' r='7' stroke-opacity='.16'/><circle cx='62' cy='110' r='4' stroke-opacity='.16'/><circle cx='190' cy='40' r='10' stroke-opacity='.14'/>
          <circle cx='230' cy='200' r='5' stroke-opacity='.15'/><circle cx='110' cy='260' r='12' stroke-opacity='.12'/><circle cx='260' cy='330' r='6' stroke-opacity='.15'/>
          <circle cx='30' cy='360' r='4' stroke-opacity='.16'/><circle cx='150' cy='380' r='3' stroke-opacity='.16'/></g>`, 300, 400)} 0 0 / 300px 400px repeat`,
        inks: [["#8fe9ff", 0.16]] },
    ],
    pal: { paper: "#05202d", card: "#072634", ink: "#e6f7fb", muted: "#aed0db", seal: "#ffa184", jade: "#4fe3c1" },
    glass: { a: 0.76, blur: 16 },
    radius: "16px",
    css: `
      .card, .stat, .an-card, .program { border-color: rgb(143 233 255 / .15); box-shadow: 0 10px 30px rgb(0 0 0 / .35); }
      .masthead { border-bottom-color: rgb(143 233 255 / .35); }`,
  },
  {
    id: "phosphor", mode: "dark", zh: "磷光终端", en: "Phosphor",
    note: "老式 CRT：扫描线、中间微微发亮、角落一列淡淡的字符雨，标题后面有闪烁光标",
    base: ["#040805", "#07120a"],
    baseCss: "radial-gradient(90% 80% at 50% 45%, #07120a 0%, #040805 75%)",
    art: [
      { css: "repeating-linear-gradient(180deg, rgb(57 255 136 / .035) 0 1px, transparent 1px 3px) fixed", inks: [["#39ff88", 0.035]] },
      { css: `${svg(`<g fill='%2339ff88' fill-opacity='.08' font-family='monospace' font-size='14'>
          <text x='6' y='20'>7</text><text x='6' y='44'>F</text><text x='6' y='68'>3</text><text x='6' y='92'>ｱ</text><text x='6' y='116'>0</text><text x='6' y='140'>ﾈ</text>
          <text x='36' y='60'>1</text><text x='36' y='84'>ﾐ</text><text x='36' y='108'>C</text><text x='36' y='132'>9</text><text x='36' y='156'>ｴ</text>
          <text x='66' y='30'>ﾃ</text><text x='66' y='54'>4</text><text x='66' y='78'>B</text></g>`, 96, 180)} 0 0 / 96px 180px repeat-y`,
        inks: [["#39ff88", 0.08]] },
    ],
    pal: { paper: "#06100a", card: "#09160d", ink: "#c8f7d2", muted: "#82b190", seal: "#ffb43d", jade: "#3dff8e" },
    glass: { a: 0.9, blur: 4 },
    radius: "3px",
    css: `
      .card, .stat, .an-card, .program { border-color: rgb(61 255 142 / .28); }
      .brand h1 { font-family: var(--font-mono); font-weight: 500; letter-spacing: 0; color: #3dff8e; text-shadow: 0 0 8px rgb(61 255 142 / .45); }
      .brand h1::after { content: "▍"; margin-left: 4px; animation: skBlink 1.1s steps(1) infinite; }
      .masthead { border-bottom: 1px dashed rgb(61 255 142 / .6); }
      .section-title, .rewards-head h2 { font-family: var(--font-mono); font-weight: 500; }
      .section-title::before, .rewards-head h2::before { content: "> "; color: var(--jade); }`,
  },
];

// ---------------------------------------------------------------- 衍生变量
// 白天 / 夜间各自的「不随主题变」的值沿用 style.css 里的，只把和底色、墨色相关的重新按这套主题算
const best = (bg, cands) => cands.reduce((b, c) => (contrast(c, bg) > contrast(b, bg) ? c : b));
export function derive(s) {
  const { paper, card, ink, muted, seal, jade } = s.pal;
  const dark = s.mode === "dark";
  const m = (t) => mix(ink, card, t);           // 墨色在卡片上的浓度
  const onSeal = contrast("#ffffff", seal) >= contrast(dark ? paper : "#111111", seal) ? "#ffffff" : (dark ? mix(paper, "#000000", 0.5) : "#111111");
  const v = {
    "--paper": paper, "--ink": ink, "--muted": muted, "--seal": seal, "--jade": jade,
    "--card": card, "--card-glass": rgba(card, s.glass.a), "--pop": dark ? mix(ink, card, 0.05) : card,
    "--line": mix(ink, card, dark ? 0.16 : 0.13),
    "--rule-strong": dark ? mix(ink, paper, 0.32) : ink,
    "--field": dark ? mix(card, paper, 0.5) : "#ffffff", "--tint": card, "--tile": m(0.035),
    "--on-accent": onSeal, "--seal-hover": dark ? mix(seal, "#ffffff", 0.82) : mix(seal, "#000000", 0.84),
    "--inverse": dark ? m(0.18) : ink, "--on-inverse": dark ? ink : paper,
    "--track": m(0.08), "--sunk": m(0.06), "--sunk-2": m(0.08), "--cell": m(0.045), "--conf": m(0.075),
    "--rule": m(0.22), "--rule-2": m(0.23), "--rule-3": m(0.34), "--rule-4": m(0.3), "--rule-hover": m(0.3), "--rule-drop": m(0.22),
    "--muted-2": muted, "--pending-ink": mix(muted, card, 0.82), "--pending-tag": muted, "--chip-ink": mix(ink, muted, 0.4),
    "--note-bg": mix(dark ? "#d9a84e" : "#e7b04a", card, dark ? 0.1 : 0.14), "--note-line": mix(dark ? "#d9a84e" : "#c98500", card, 0.28),
    "--soon-bg": mix(seal, card, dark ? 0.1 : 0.07), "--soon-line": mix(seal, card, 0.24),
    "--jade-bg": mix(jade, card, dark ? 0.12 : 0.1), "--jade-bg-2": mix(jade, card, 0.05),
    "--heat-z": m(0.04), "--heat-0": mix(seal, card, 0.07), "--heat-1": mix(seal, card, 0.25), "--heat-2": mix(seal, card, 0.5),
    "--heat-3": mix(seal, card, 0.75), "--heat-4": seal,
    "--heat-fg-3": best(mix(seal, card, 0.75), ["#ffffff", ink, paper, "#141312"]),
    "--heat-fg-4": onSeal,
    "--warn-ink": dark ? "#e8b850" : "#875a00", "--gold-ink": dark ? "#e4bf68" : mix("#9a7215", ink, 0.72),
    "--stripe": rgba(muted, dark ? 0.03 : 0.05),
    "--hov": dark ? "255 255 255" : rgbTriplet(ink), "--sh": dark ? "0 0 0" : rgbTriplet(mix(ink, "#000000", 0.6)),
    "--sk-blur": s.glass.blur + "px",
  };
  if (s.radius) v["--radius"] = s.radius;
  return v;
}

// 核对用：哪些文字颜色、最低要求多少
// 4.5 = 正文（WCAG AA）；3 = 大号粗体数字 / 图形（品牌色的 Pending 积分是 20px 以上粗体）
export const TEXT_ROLES = [
  ["--ink", "正文", 4.5], ["--muted", "次要文字", 4.5], ["--chip-ink", "标签文字", 4.5],
  ["--seal", "强调色文字", 4.5], ["--jade", "正数 / 完成", 4.5],
];
