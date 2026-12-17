// 从 front/index.html 生成 preview/index.html：资源路径改到 ../front/，开头加 mock.js（假数据），去掉 Plaid。
// 用法：node scripts/build_preview.mjs
import { readFileSync, writeFileSync } from "node:fs";
const root = new URL("..", import.meta.url);
let html = readFileSync(new URL("front/index.html", root), "utf8");
html = html.replace(/<script src="https:\/\/cdn\.plaid\.com[^>]*><\/script>\n?/, "");
html = html.replace(/data-scripts="(\d+)"/, (_, n) => `data-scripts="${Number(n) - 1}"`);
html = html.replace(/\b(src|href)="(?!https?:|#|data:|\/)([^"]+)"/g, (_, a, p) => `${a}="../front/${p}"`);
html = html.replace(/(<script src="\.\.\/front\/config\.js)/, `<script src="mock.js"></script>\n  $1`);
html = html.replace("<head>", "<head>\n  <!-- 自动生成（scripts/build_preview.mjs），别手改。主题预览：假数据，不连 Worker。 -->");
writeFileSync(new URL("preview/index.html", root), html);
console.log("preview/index.html written");
