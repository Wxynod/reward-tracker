// Reward Tracker — Cloudflare Worker 后端
// 作用：代理 Plaid API（secret 只存在这里），把 access_token / 交易 / 权益规则存进 KV。
// 登录：POST /api/login 校验 APP_USERNAME / APP_PASSWORD，返回签名会话令牌；
// 其余请求都要带 Authorization: Bearer <会话令牌>。
// 不走 Plaid 的账户（例如香港 Amex）：POST /api/manual/import 写入，item 记为 source: "manual"，同步时跳过 Plaid。
// 可选：Worker secret INGEST_TOKEN 设置后，脚本可以只凭这个令牌调用写入接口（不能读数据）。
// 字体：assets/fonts/ 是 Worker 静态资源（scripts/build_fonts.py 生成，不进 git）。fonts/<版本>/p/ 下是非开源字体，
// wrangler.toml 的 run_worker_first 让这些请求先经过 serveFont，凭 GET /api/font-key 发的字体令牌（?k=）才给。

import { pushRoutes, sendWeekly } from "./push.js";
import { getJSON, putJSON, httpError, enc, b64url, unb64url, dateOrNull, shiftDay } from "./util.js";

const PLAID_HOSTS = {
  sandbox: "https://sandbox.plaid.com",
  production: "https://production.plaid.com",
};

const SESSION_DAYS = 14;   // 登录有效期
const MAX_FAILS = 5;       // 同一 IP 连续失败次数上限
const LOCK_SECONDS = 900;  // 超限后锁定时长

// 定时任务，和 wrangler.toml [triggers] crons 保持一致（另一条 17 1 * * * 是每天刷新港币汇率 + 同步）
const REFRESH_CRON = "0 22 * * *";   // 每天 06:00（香港时间）让 Plaid 去银行抓一次交易
const WEEKLY_CRON = "7 13 * * SUN";  // 周日 21:07（香港时间）推送周报

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    try {
      if (request.method === "POST" && url.pathname === "/api/login") return await login(request, env, cors);
      if (url.pathname.startsWith("/fonts/")) return await serveFont(request, env, url, cors);
      const route = `${request.method} ${url.pathname}`;
      if (!(await verifySession(request, env)) && !(INGEST_ROUTES.has(route) && (await verifyIngest(request, env)))) {
        return json({ error: "请先登录" }, 401, cors);
      }
      const handler = ROUTES[route];
      if (!handler) return json({ error: "not found" }, 404, cors);
      const body = ["POST", "PUT"].includes(request.method)
        ? await request.json().catch(() => ({}))
        : {};
      return json(await handler(env, body, url), 200, cors);
    } catch (err) {
      return json({ error: err.message, plaid: err.plaid || null }, err.status || 500, cors);
    }
  },
  // 定时任务（wrangler.toml [triggers] crons）：每天刷新港币汇率；周日晚上先同步 Plaid 再推送周报
  async scheduled(event, env, ctx) {
    if (event.cron === REFRESH_CRON) {
      ctx.waitUntil(refreshAllItems(env, "cron").catch((e) => console.error("refresh", e.message)));
      return;
    }
    if (event.cron === WEEKLY_CRON) {
      ctx.waitUntil((async () => {
        await syncAllItems(env, "cron").catch((e) => console.error("sync", e.message));
        await sendWeekly(env, loadAll);
      })().catch((e) => console.error("weekly push", e.message)));
      return;
    }
    // 09:17：刷新港币汇率，顺便同步一次（把 06:00 让银行抓到的新交易拉进来）
    ctx.waitUntil(Promise.all([
      refreshHkdRates(env).catch((e) => console.error("hkd fx", e.message)),
      syncAllItems(env, "cron").catch((e) => console.error("sync", e.message)),
    ]));
  },
};

// ---------------------------------------------------------------- routes

// 让 Plaid 去银行抓所有连接的最新交易；至少一个成功才记下抓取时间
async function refreshAllItems(env, by) {
  const ids = await getJSON(env, "items", []);
  const results = [];
  for (const id of ids) {
    const item = await getJSON(env, `item:${id}`, null);
    if (!item || isManual(item)) continue; // 手动导入的账户没有 Plaid 连接
    try {
      await plaid(env, "/transactions/refresh", { access_token: item.access_token });
      results.push({ institution: item.institution, ok: true });
    } catch (e) {
      results.push({ institution: item.institution, ok: false, error: e.plaid?.code || e.message });
    }
  }
  if (results.some((r) => r.ok)) await markFetch(env, "refresh", by);
  return results;
}

// 「同步」和「从银行抓取」的最近时间：KV meta:fetch = { sync_at, sync_by, refresh_at, refresh_by }
// by：manual（点按钮）/ auto（打开网页时自动补）/ cron（定时任务）。随 /api/data 下发，前端据此决定要不要自动同步。
const FETCH_META = "meta:fetch";
async function markFetch(env, kind, by) {
  const meta = await getJSON(env, FETCH_META, {});
  meta[`${kind}_at`] = new Date().toISOString();
  meta[`${kind}_by`] = by;
  await putJSON(env, FETCH_META, meta);
}

// full：cursor 清零、全量重拉（/api/resync）。单个连接失败只记在它自己的 item.error 上
async function syncAllItems(env, by = "manual", { full = false } = {}) {
  const ids = await getJSON(env, "items", []);
  for (const id of ids) {
    const item = await getJSON(env, `item:${id}`, null);
    if (!item || isManual(item)) continue;
    try {
      await syncItem(env, id, { full });
    } catch (e) {
      const it = await getItem(env, id);
      it.error = { code: e.plaid?.code || "UNKNOWN", message: e.message };
      await putJSON(env, `item:${id}`, it);
    }
  }
  await markFetch(env, "sync", by);
}

const ROUTES = {
  // 字体令牌：前端拿它去下载 fonts/<版本>/p/ 下的字体（@font-face 的请求带不了 Authorization 头）
  "GET /api/font-key": async (env) => ({ key: await fontKey(env, fontPeriod()), days: FONT_KEY_DAYS }),
  // 临时：探测 Worker 能不能拿到各卡组织的公开汇率（汇率小工具动工前的可行性测试，测完删掉）
  "GET /api/fx-probe": async () => fxProbe(),
  // 创建 Link token；传 item_id 时进入 update mode（重新登录过期的连接）
  "POST /api/link-token": async (env, body) => {
    const req = {
      user: { client_user_id: "owner" },
      client_name: "Reward Tracker",
      country_codes: ["US"],
      language: "en",
    };
    if (env.PLAID_REDIRECT_URI) req.redirect_uri = env.PLAID_REDIRECT_URI;
    if (body.item_id) {
      // 更新模式：重新登录；add_liabilities 时顺便请求 Liabilities 授权（不占新连接名额）
      req.access_token = (await getItem(env, body.item_id)).access_token;
      if (body.add_liabilities) req.additional_consented_products = ["liabilities"];
    } else {
      req.products = ["transactions"];
      req.optional_products = ["liabilities"]; // 银行支持就一起授权，不支持也不影响连接
      req.transactions = { days_requested: 730 };
    }
    const data = await plaid(env, "/link/token/create", req);
    return { link_token: data.link_token };
  },

  // Link 成功后用 public_token 换 access_token，存进 KV
  "POST /api/exchange": async (env, body) => {
    if (!body.public_token) throw httpError(400, "missing public_token");
    const ex = await plaid(env, "/item/public_token/exchange", { public_token: body.public_token });
    const inst = body.institution || {};
    await putJSON(env, `item:${ex.item_id}`, {
      access_token: ex.access_token,
      cursor: null,
      institution: inst.name || "Unknown",
      institution_id: inst.institution_id || null,
      added_at: new Date().toISOString(),
      last_synced: null,
      error: null,
    });
    const ids = await getJSON(env, "items", []);
    if (!ids.includes(ex.item_id)) ids.push(ex.item_id);
    await putJSON(env, "items", ids);
    await syncItem(env, ex.item_id).catch(() => {}); // 首次同步失败不影响连接
    return { item_id: ex.item_id };
  },

  // 拉取所有 Item 的增量交易，然后返回全量数据
  "POST /api/sync": async (env, body) => {
    await syncAllItems(env, body.auto ? "auto" : "manual");
    return loadAll(env);
  },

  "GET /api/data": (env) => loadAll(env),

  "POST /api/items/remove": async (env, body) => {
    const id = body.item_id;
    const item = await getItem(env, id);
    if (!isManual(item)) await plaid(env, "/item/remove", { access_token: item.access_token }).catch(() => {});
    await Promise.all([
      env.DB.delete(`item:${id}`),
      env.DB.delete(`txns:${id}`),
      env.DB.delete(`accounts:${id}`),
      env.DB.delete(`liab:${id}`),
    ]);
    const ids = (await getJSON(env, "items", [])).filter((x) => x !== id);
    await putJSON(env, "items", ids);
    return { ok: true };
  },

  // 让 Plaid 立刻去银行抓最新交易（含 Pending）。异步完成，几十秒后再 /api/sync 就能拿到。
  // Trial 计划含 Refresh；按量付费计划下 /transactions/refresh 按次计费
  "POST /api/refresh": async (env) => ({ results: await refreshAllItems(env, "manual") }),

  // 全量重新拉取：cursor 清零，重建交易缓存（用来补齐旧交易缺的 MCC 等字段；/transactions/sync 不按次计费）
  "POST /api/resync": async (env) => {
    await syncAllItems(env, "manual", { full: true });
    return loadAll(env);
  },

  // 积分设置：卡片对应、学习到的倍数规则、各积分计划余额
  "PUT /api/rewards": async (env, body) => {
    const r = body.rewards;
    if (!r || typeof r !== "object" || Array.isArray(r)) throw httpError(400, "rewards must be an object");
    const obj = (v) => (v && typeof v === "object" ? v : {});
    const clean = {
      cards: obj(r.cards),          // 账户 → 卡型
      rules: obj(r.rules),          // 学到的倍数
      balances: obj(r.balances),    // 各积分计划余额
      closing: obj(r.closing),      // 每张卡的账单日（1–31）
      cardface: obj(r.cardface),    // 每张卡选的卡面样式
      ignore: cleanIgnore(r.ignore), // 「不计入分析」：单笔交易 id / 同名交易（可带日期范围）
    };
    if (JSON.stringify(clean).length > 200_000) throw httpError(413, "rewards too large");
    await putJSON(env, "rewards", clean);
    return { ok: true };
  },

  // 银行 logo（来自 Plaid 机构信息，按机构缓存在 KV 里，30 天刷新一次）
  "GET /api/logos": async (env) => {
    const ids = await getJSON(env, "items", []);
    const out = {};
    for (const id of ids) {
      const item = await getJSON(env, `item:${id}`, null);
      if (!item?.institution_id) continue;
      const key = `inst:${item.institution_id}`;
      let inst = await getJSON(env, key, null);
      if (!inst || Date.now() - (inst.fetched || 0) > 30 * 864e5) {
        try {
          const d = await plaid(env, "/institutions/get_by_id", {
            institution_id: item.institution_id,
            country_codes: ["US"],
            options: { include_optional_metadata: true },
          });
          inst = {
            logo: d.institution.logo || null,
            color: d.institution.primary_color || null,
            url: d.institution.url || null,
            fetched: Date.now(),
          };
          await putJSON(env, key, inst);
        } catch { inst = inst || { logo: null, color: null, url: null }; }
      }
      out[item.institution] = { logo: inst.logo, color: inst.color, url: inst.url };
    }
    return { logos: out };
  },

  // 卡面图库：用 wrangler kv bulk put 从本机导入（cardlib = 名字列表，cardlib:<名字> = 图片），只在登录后返回
  "GET /api/cardlib": async (env) => {
    return { images: await kvImages(env, "cardlib", "cardlib:") };
  },

  // 用户上传的卡面照片（已在浏览器里裁成横版 JPEG），每张卡一个 KV 键
  "GET /api/cardimgs": async (env) => {
    return { images: await kvImages(env, "cardimgs", "cardimg:") };
  },
  "PUT /api/cardimg": async (env, body) => {
    const id = String(body.account_id || "");
    if (!id) throw httpError(400, "missing account_id");
    let ids = await getJSON(env, "cardimgs", []);
    if (!body.data) {
      await env.DB.delete(`cardimg:${id}`);
      ids = ids.filter((x) => x !== id);
    } else {
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(body.data)) throw httpError(400, "bad image");
      if (body.data.length > 600_000) throw httpError(413, "image too large");
      await env.DB.put(`cardimg:${id}`, body.data);
      if (!ids.includes(id)) ids.push(id);
    }
    await putJSON(env, "cardimgs", ids);
    return { ok: true };
  },

  // 不走 Plaid 的账户：脚本把账户 / 账单信息 / 交易推上来。交易按 id 去重：已存在的默认跳过（overwrite: true 才覆盖）。
  // body: { item_id: "manual:<名字>", item?: { institution, region, notice }, accounts?: [...], liabilities?: { <account_id>: {...} },
  //         transactions?: [...], remove?: [<txn id>], overwrite?: false, replace_pending?: [<account_id>], dedupe?: "date_amount" }
  // dedupe: "date_amount"：id 不同但「同账户、同日期、同金额」的交易按数量去重（网银 3 笔、库里已有 2 笔 → 只补 1 笔）。
  //   用于不同来源（结单 PDF / 网银）交易描述不一致、没有共同参考号的情况
  // replace_pending：这次带来的是这些账户「完整的」待入账列表，存着但不在列表里的待入账交易（已入账或被撤销）删掉
  // balances：{ <account_id>: { balance_current, balance_available, limit, as_of } } 网银上的实时余额（总结欠 / 可用额度），优先于交易累计
  // liabilities 按字段合并：只更新这次带来的字段，其余（如 APR）保留
  "POST /api/manual/import": async (env, body) => manualImport(env, body),
  // 网页脚本用：每个账户最后一笔（已入账）交易的日期和笔数。只返回日期，不返回交易内容
  "POST /api/manual/state": async (env, body) => {
    const id = String(body.item_id || "");
    const accounts = await getJSON(env, `accounts:${id}`, []);
    const store = await getJSON(env, `txns:${id}`, {});
    const out = {};
    for (const a of accounts) out[a.id] = { last_date: null, count: 0 };
    for (const t of Object.values(store)) {
      if (t.pending || !out[t.account_id]) continue;
      const o = out[t.account_id];
      o.count++;
      if (!o.last_date || t.date > o.last_date) o.last_date = t.date;
    }
    return { item_id: id, accounts: out, pulse_cny_fx: true };
  },

  // Amex HK Tracker 脚本推来的季度汇总（各类别加赏积分 / 折算签账额 / 上限），按季度保存，只留最近 8 个季度
  "POST /api/manual/tracker": async (env, body) => saveTracker(env, body),

  "PUT /api/benefits": async (env, body) => {
    if (!Array.isArray(body.benefits)) throw httpError(400, "benefits must be an array");
    await putJSON(env, "benefits", body.benefits);
    return { ok: true };
  },
};

// 周报推送：GET /api/push/key、POST /api/push/subscribe | unsubscribe | test（见 push.js）
Object.assign(ROUTES, pushRoutes(loadAll));

// 图片列表键（名字数组）+ 每张图一个键 → { 名字: dataURL }
async function kvImages(env, listKey, prefix) {
  const names = await getJSON(env, listKey, []);
  const vals = await Promise.all(names.map((n) => env.DB.get(prefix + n)));
  return Object.fromEntries(names.map((n, i) => [n, vals[i]]).filter(([, v]) => v));
}

// ---------------------------------------------------------------- sync

async function syncItem(env, itemId, { full = false } = {}) {
  const item = await getItem(env, itemId);
  if (isManual(item)) return; // 手动导入的账户只能由 /api/manual/import 更新
  if (full) item.cursor = null;
  let result;
  // 分页期间数据变动时，Plaid 要求从本轮起始 cursor 重来
  for (let attempt = 0; ; attempt++) {
    try {
      result = await pullAll(env, item);
      break;
    } catch (e) {
      if (e.plaid?.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" && attempt < 2) continue;
      throw e;
    }
  }

  // 全量重拉也不清空旧数据：只用 Plaid 返回的新增 / 修改覆盖、按 removed 删除。
  // （Apple Card 这类经 FinanceKit 的连接，Plaid 不一定能重新返回全部历史，清空会把交易弄丢）
  const store = await getJSON(env, `txns:${itemId}`, {});
  for (const t of [...result.added, ...result.modified]) store[t.transaction_id] = slimTxn(t);
  for (const r of result.removed) delete store[r.transaction_id];

  // 账户列表每次都用 /accounts/get（免费）取全量，避免交易对应的账户缺失
  let accounts;
  try { accounts = (await plaid(env, "/accounts/get", { access_token: item.access_token })).accounts; }
  catch { accounts = result.accounts || []; }
  // 这次没拿到账户时保留上次的账户列表，避免账户「消失」
  if (!accounts?.length) {
    const prev = await getJSON(env, `accounts:${itemId}`, []);
    if (prev.length) accounts = null;
  }

  // 信用卡负债：账单金额 / 出账日 / 最低还款 / 还款日 / APR。拿不到不影响交易同步
  const liab = await pullLiabilities(env, item);

  item.cursor = result.cursor;
  item.last_synced = new Date().toISOString();
  item.error = null;
  await Promise.all([
    liab ? putJSON(env, `liab:${itemId}`, liab) : null,
    putJSON(env, `txns:${itemId}`, store),
    accounts ? putJSON(env, `accounts:${itemId}`, accounts.map(slimAccount)) : null,
    putJSON(env, `item:${itemId}`, item),
  ]);
}

async function pullLiabilities(env, item) {
  try {
    const d = await plaid(env, "/liabilities/get", { access_token: item.access_token });
    item.liab_status = "ok";
    const out = {};
    for (const c of d.liabilities?.credit || []) {
      out[c.account_id] = {
        last_statement_balance: c.last_statement_balance ?? null,
        last_statement_issue_date: c.last_statement_issue_date || null,
        minimum_payment_amount: c.minimum_payment_amount ?? null,
        next_payment_due_date: c.next_payment_due_date || null,
        last_payment_amount: c.last_payment_amount ?? null,
        last_payment_date: c.last_payment_date || null,
        is_overdue: c.is_overdue ?? null,
        aprs: (c.aprs || []).map((a) => ({
          type: a.apr_type, pct: a.apr_percentage, balance: a.balance_subject_to_apr ?? null, interest: a.interest_charge_amount ?? null,
        })),
      };
    }
    return out;
  } catch (e) {
    const code = e.plaid?.code || "";
    // 需要用户在更新模式里补授权 / 银行不支持 / 其他错误
    item.liab_status = /CONSENT|NOT_AUTHORIZED|INVALID_PRODUCT/.test(code) ? "consent_required"
      : /NOT_SUPPORTED|NO_LIABILITY_ACCOUNTS|PRODUCTS_NOT_SUPPORTED/.test(code) ? "unsupported" : `error:${code || e.message}`;
    return null;
  }
}

async function pullAll(env, item) {
  const out = { added: [], modified: [], removed: [], accounts: null, cursor: item.cursor };
  let hasMore = true;
  while (hasMore) {
    const req = { access_token: item.access_token, count: 500, options: { include_original_description: true } };
    if (out.cursor) req.cursor = out.cursor;
    const d = await plaid(env, "/transactions/sync", req);
    out.added.push(...d.added);
    out.modified.push(...d.modified);
    out.removed.push(...d.removed);
    if (d.accounts?.length) out.accounts = d.accounts;
    out.cursor = d.next_cursor;
    hasMore = d.has_more;
  }
  return out;
}

async function loadAll(env) {
  const ids = await getJSON(env, "items", []);
  const items = [];
  let transactions = [];
  for (const id of ids) {
    const [item, accounts, txns, liab] = await Promise.all([
      getJSON(env, `item:${id}`, null),
      getJSON(env, `accounts:${id}`, []),
      getJSON(env, `txns:${id}`, {}),
      getJSON(env, `liab:${id}`, {}),
    ]);
    for (const a of accounts) if (liab[a.id]) a.liability = liab[a.id];
    if (!item) continue;
    if (isManual(item)) manualBalances(accounts, Object.values(txns));
    items.push({
      item_id: id,
      institution: item.institution,
      source: item.source || "plaid",
      region: item.region || null,
      notice: item.notice || null,
      last_synced: item.last_synced,
      error: item.error,
      liab_status: isManual(item) ? (Object.keys(liab).length ? "manual" : "none") : item.liab_status || null,
      accounts,
    });
    transactions = transactions.concat(Object.values(txns));
  }
  transactions.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const [benefits, rewards, amexHk, fetchMeta] = await Promise.all([
    getJSON(env, "benefits", []),
    getJSON(env, "rewards", { cards: {}, rules: {}, balances: {}, closing: {}, cardface: {}, ignore: { ids: {}, names: [] } }),
    getJSON(env, "tracker:amex_hk", null),
    getJSON(env, FETCH_META, {}),
  ]);
  return { env: env.PLAID_ENV || "sandbox", items, transactions, benefits, rewards, trackers: { amex_hk: amexHk }, fetch_meta: fetchMeta,
    fx: { usd_hkd: await hkdRatesForData(env) } };
}

// ---- 港币每日汇率（每 1 美元兑多少港币）----
// KV fx:usd_hkd = { rates: { 日期: [汇率, "H" | "E"] }, hkma_through, ecb_dates, updated_at }
// H = 香港金管局收盘价；E = 金管局还没公布时用的 ECB 参考价（ecb_dates 记录这些日期）。
// 每天刷新：重新拉 ecb_dates 一带的金管局数据，金管局一公布就覆盖掉对应的 E；
// 金管局最后日期之前的 E 一律删除（节假日按金管局前一日收盘价算），之后的近期日期继续用 ECB 补。
const HKD_FX_KEY = "fx:usd_hkd";
const HKD_FX_START = "2022-12-15";

async function fetchUsdRates(provider, currency, from, to, timeout = 15000) {
  const params = new URLSearchParams({ base: "USD", quotes: currency, providers: provider, from, to });
  const res = await fetch("https://api.frankfurter.dev/v2/rates?" + params, { signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`${provider} ${res.status}`);
  return (await res.json()).filter(r => r.base === "USD" && r.quote === currency &&
    dateOrNull(r.date) && Number.isFinite(r.rate) && r.rate > 0);
}

async function refreshHkdRates(env, store) {
  store = store || await getJSON(env, HKD_FX_KEY, null);
  const rates = { ...(store?.rates || {}) };
  const today = new Date().toISOString().slice(0, 10);
  const pending = Object.keys(rates).filter(d => rates[d][1] === "E").sort();
  const anchor = pending[0] || store?.hkma_through;
  const hkmaFrom = anchor ? shiftDay(anchor < today ? anchor : today, -31) : HKD_FX_START;
  let changed = false;
  try {
    for (const r of await fetchUsdRates("HKMA", "HKD", hkmaFrom, today)) {
      const cur = rates[r.date];
      if (!cur || cur[0] !== r.rate || cur[1] !== "H") { rates[r.date] = [r.rate, "H"]; changed = true; }
    }
  } catch (e) { console.error("HKMA", e.message); }
  let hkmaThrough = null;
  for (const d of Object.keys(rates)) if (rates[d][1] === "H" && (!hkmaThrough || d > hkmaThrough)) hkmaThrough = d;
  for (const d of Object.keys(rates)) if (rates[d][1] === "E" && hkmaThrough && d <= hkmaThrough) { delete rates[d]; changed = true; }
  try {
    const ecbFrom = hkmaThrough ? shiftDay(hkmaThrough, 1) : HKD_FX_START;
    if (ecbFrom <= today) for (const r of await fetchUsdRates("ECB", "HKD", ecbFrom, today)) {
      if (rates[r.date]?.[1] === "H") continue;
      const cur = rates[r.date];
      if (!cur || cur[0] !== r.rate) { rates[r.date] = [r.rate, "E"]; changed = true; }
    }
  } catch (e) { console.error("ECB", e.message); }
  const next = {
    rates, hkma_through: hkmaThrough,
    ecb_dates: Object.keys(rates).filter(d => rates[d][1] === "E").sort(),
    updated_at: new Date().toISOString(),
  };
  if (changed || !store || Date.now() - Date.parse(store.updated_at || 0) > 6 * 3600000) await putJSON(env, HKD_FX_KEY, next);
  return next;
}

// /api/data 带上整张表；定时任务没跑过或超过两天没更新时，当场刷新一次
async function hkdRatesForData(env) {
  let store = await getJSON(env, HKD_FX_KEY, null);
  if (!store || Date.now() - Date.parse(store.updated_at || 0) > 2 * 86400000) {
    try { store = await refreshHkdRates(env, store); } catch (e) { console.error("hkd fx", e.message); }
  }
  if (!store || !Object.keys(store.rates || {}).length) return null;
  const out = {};
  for (const [d, [rate]] of Object.entries(store.rates)) out[d] = rate;
  return { rates: out, updated_at: store.updated_at };
}

// 「不计入分析」规则：ids = { 交易 id: true }；names = [{ name, label, from, to }]，from/to 为 YYYY-MM-DD 或都为 null（全部同名）
function cleanIgnore(v) {
  const out = { ids: {}, names: [] };
  if (!v || typeof v !== "object") return out;
  if (v.ids && typeof v.ids === "object" && !Array.isArray(v.ids)) {
    for (const id of Object.keys(v.ids).slice(0, 5000)) if (id.length <= 200 && v.ids[id]) out.ids[id] = true;
  }
  if (Array.isArray(v.names)) {
    for (const r of v.names.slice(0, 500)) {
      if (!r || typeof r.name !== "string" || !r.name.trim() || r.name.length > 200) continue;
      const all = r.from == null && r.to == null;
      if (!all && !(dateOrNull(r.from) && dateOrNull(r.to) && r.from <= r.to)) throw httpError(400, "ignore range: start must be on or before end");
      out.names.push({ name: r.name.trim().toLowerCase(), label: String(r.label || r.name).slice(0, 200), from: all ? null : r.from, to: all ? null : r.to });
    }
  }
  return out;
}

const slimTxn = (t) => ({
  id: t.transaction_id,
  account_id: t.account_id,
  date: t.date,
  authorized_date: t.authorized_date || null,
  name: t.name,
  merchant: t.merchant_name || null,
  amount: t.amount, // Plaid：正数 = 支出，负数 = 退款 / 还款
  currency: t.iso_currency_code || t.unofficial_currency_code || "USD",
  category: t.personal_finance_category?.primary || null,
  category_detail: t.personal_finance_category?.detailed || null,
  mcc: t.merchant_category_code || null, // 4 位 MCC（Plaid beta 字段，部分交易为空）
  channel: t.payment_channel || null,
  website: t.website || t.counterparties?.find((c) => c.website)?.website || null, // 用来找品牌 logo
  detail: txnDetail(t), // 交易明细弹窗用：Plaid 返回的其余字段（空值省略）
  pending: !!t.pending,
  logo: t.logo_url || null,
});

// 去掉 null / 空字符串 / 空数组 / 空对象，减小 KV 体积
function compact(v) {
  if (Array.isArray(v)) { const a = v.map(compact).filter((x) => x !== undefined); return a.length ? a : undefined; }
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) { const c = compact(x); if (c !== undefined) o[k] = c; }
    return Object.keys(o).length ? o : undefined;
  }
  return v === null || v === "" ? undefined : v;
}

const txnDetail = (t) => compact({
  original_description: t.original_description,
  authorized_datetime: t.authorized_datetime,
  datetime: t.datetime,
  pending_transaction_id: t.pending_transaction_id,
  transaction_type: t.transaction_type,
  transaction_code: t.transaction_code,
  check_number: t.check_number,
  account_owner: t.account_owner,
  merchant_entity_id: t.merchant_entity_id,
  unofficial_currency_code: t.unofficial_currency_code,
  location: t.location,
  payment_meta: t.payment_meta,
  personal_finance_category: t.personal_finance_category,
  category_icon: t.personal_finance_category_icon_url,
  counterparties: t.counterparties?.map((c) => ({
    name: c.name, type: c.type, entity_id: c.entity_id, website: c.website, logo_url: c.logo_url,
    confidence_level: c.confidence_level, phone_number: c.phone_number,
  })),
}) || {};

const slimAccount = (a) => ({
  id: a.account_id,
  name: a.name,
  official_name: a.official_name || null,
  mask: a.mask || null,
  type: a.type,
  subtype: a.subtype,
  balance_current: a.balances?.current ?? null,
  balance_available: a.balances?.available ?? null,
  limit: a.balances?.limit ?? null,
  currency: a.balances?.iso_currency_code || "USD",
});

// ---------------------------------------------------------------- 手动导入（不走 Plaid）

const INGEST_ROUTES = new Set(["POST /api/manual/import", "POST /api/manual/state", "POST /api/manual/tracker"]);

const MONTH_RE = /^20\d{2}-(0[1-9]|1[0-2])$/;
async function saveTracker(env, body) {
  if (body?.source !== "amex_hk_tracker") throw httpError(400, "source 不认识");
  const quarter = String(body.quarter || "");
  if (!/^20\d{2}-Q[1-4]$/.test(quarter)) throw httpError(400, "quarter 不合法");
  const months = Array.isArray(body.months) ? body.months.filter((m) => MONTH_RE.test(m)).slice(0, 3) : [];
  if (months.length !== 3) throw httpError(400, "months 不合法");
  const n0 = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const cards = {};
  for (const key of ["platinum", "explorer"]) {
    const c = body.cards?.[key];
    if (!c || typeof c !== "object") continue;
    const categories = {};
    for (const [ck, v] of Object.entries(c.categories || {}).slice(0, 8)) {
      if (!/^[a-z]{1,20}$/.test(ck) || !v || typeof v !== "object") continue;
      const monthly = {};
      for (const m of months) { const x = v.monthly?.[m] || {}; monthly[m] = { points: n0(x.points), spend: n0(x.spend), count: n0(x.count) }; }
      categories[ck] = {
        label: str(v.label, 40) || ck, period: v.period === "month" ? "month" : "quarter", cap: num(v.cap),
        points: n0(v.points), spend: n0(v.spend), count: n0(v.count), complete: !!v.complete,
        note: str(v.note, 200) || "", unknown: n0(v.unknown), monthly,
      };
    }
    const scanned = {};
    for (const m of months) scanned[m] = num(c.scanned?.[m]);
    cards[key] = { tail: /^\d{4,5}$/.test(String(c.tail || "")) ? String(c.tail) : null, categories, scanned };
  }
  if (!Object.keys(cards).length) throw httpError(400, "cards 为空");
  const store = await getJSON(env, "tracker:amex_hk", { quarters: {} });
  store.quarters[quarter] = { quarter, months, cards, pushed_at: new Date().toISOString() };
  for (const k of Object.keys(store.quarters).sort().slice(0, -8)) delete store.quarters[k];
  store.updated_at = store.quarters[quarter].pushed_at;
  await putJSON(env, "tracker:amex_hk", store);
  return { ok: true, quarter, quarters: Object.keys(store.quarters).length };
}
const isManual = (item) => item?.source === "manual";

async function verifyIngest(request, env) {
  if (!env.INGEST_TOKEN) return false;
  const h = request.headers.get("Authorization") || "";
  return h.startsWith("Bearer ") && safeEqual(h.slice(7), env.INGEST_TOKEN);
}

// 当前欠款 = 已导入的全部交易之和（开卡时余额为 0；还款是负数）。额度扣掉欠款就是可用额度
function manualBalances(accounts, txns) {
  for (const a of accounts) {
    if (!a.balance_from_txns || a.balance_as_of) continue; // 有网银快照时用快照（和 Amex 显示的一致）
    // opening_balance：第一份导入结单之前的结余（更早的结单没导入时，例如汇丰 EveryMile）
    const bal = (a.opening_balance || 0) + txns.filter((t) => t.account_id === a.id && !t.pending).reduce((s, t) => s + t.amount, 0);
    a.balance_current = round2(bal);
    a.balance_available = typeof a.limit === "number" ? round2(a.limit - bal) : null;
  }
}
const round2 = (n) => Math.round(n * 100) / 100;

const str = (v, max = 200) => (v == null ? null : String(v).slice(0, max));
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
// 问卷里的「N/A」原样保留（前端显示为「没有」）；空着的是 null（显示为「—」）
const numOrNA = (v) => (v === "N/A" ? "N/A" : num(v));

function cleanManualAccount(a) {
  if (!a || typeof a !== "object") throw httpError(400, "account 必须是对象");
  const id = str(a.id, 64);
  if (!id || !/^[A-Za-z0-9_:-]+$/.test(id)) throw httpError(400, `account id 不合法：${a.id}`);
  const currency = str(a.currency, 3) || "USD";
  if (!/^[A-Z]{3}$/.test(currency)) throw httpError(400, `币种不合法：${a.currency}`);
  return {
    id,
    name: str(a.name) || id,
    official_name: str(a.official_name),
    mask: str(a.mask, 8),
    type: ["credit", "depository", "investment", "loan"].includes(a.type) ? a.type : "credit",
    subtype: str(a.subtype, 40),
    balance_current: num(a.balance_current),
    balance_available: num(a.balance_available),
    limit: num(a.limit),
    currency,
    balance_from_txns: !!a.balance_from_txns,
    opening_balance: num(a.opening_balance),
    opened: dateOrNull(a.opened),
    balance_as_of: str(a.balance_as_of, 40),
  };
}

function cleanManualLiability(L) {
  if (!L || typeof L !== "object") return null;
  const aprs = L.aprs === "N/A" ? "N/A" : Array.isArray(L.aprs)
    ? L.aprs.slice(0, 6).map((x) => ({ type: str(x?.type, 40), pct: numOrNA(x?.pct), balance: null, interest: null })).filter((x) => x.type)
    : [];
  return {
    last_statement_balance: num(L.last_statement_balance),
    last_statement_issue_date: dateOrNull(L.last_statement_issue_date),
    minimum_payment_amount: numOrNA(L.minimum_payment_amount),
    next_payment_due_date: L.next_payment_due_date === "N/A" ? "N/A" : dateOrNull(L.next_payment_due_date),
    last_payment_amount: num(L.last_payment_amount),
    last_payment_date: dateOrNull(L.last_payment_date),
    is_overdue: typeof L.is_overdue === "boolean" ? L.is_overdue : null,
    aprs,
    statement_day: num(L.statement_day),
    due_day: numOrNA(L.due_day),
    remaining_statement_balance: num(L.remaining_statement_balance), // 月结单还没还的部分（网银「尚欠」）
    as_of: str(L.as_of, 40),
    source: str(L.source, 80),
  };
}

function cleanManualTxn(t, acctIds) {
  if (!t || typeof t !== "object") return "不是对象";
  const id = str(t.id, 80);
  if (!id) return "缺少 id";
  if (!acctIds.has(t.account_id)) return `账户 ${t.account_id} 不存在`;
  if (!dateOrNull(t.date)) return `日期不合法：${t.date}`;
  if (num(t.amount) == null) return `金额不合法：${t.amount}`;
  const currency = str(t.currency, 3) || "USD";
  if (!/^[A-Z]{3}$/.test(currency)) return `币种不合法：${t.currency}`;
  if (t.account_id === "hsbc_pulse_cny" && currency !== "CNY") return "Pulse 人民币账户需要 CNY 金额";
  const detail = t.detail && typeof t.detail === "object" ? t.detail : {};
  if (JSON.stringify(detail).length > 4000) return "detail 太大";
  return {
    id,
    account_id: t.account_id,
    date: t.date,
    authorized_date: dateOrNull(t.authorized_date),
    name: str(t.name) || "",
    merchant: str(t.merchant),
    amount: t.amount, // 和 Plaid 一致：正数 = 支出，负数 = 退款 / 还款
    currency,
    category: str(t.category, 60),
    category_detail: str(t.category_detail, 80),
    mcc: str(t.mcc, 4),
    channel: str(t.channel, 20),
    website: str(t.website),
    detail,
    pending: !!t.pending,
    logo: null,
    source: str(t.source, 40),
  };
}

// Lock the daily ECB USD/CNY reference quote when a Pulse transaction is imported.
// The lookup receives calendar dates only. Original CNY drives deduplication and reconciliation.
async function settlePulseTransactions(transactions) {
  if (!transactions.length) return;
  const byYear = new Map();
  for (const t of transactions) {
    const day = t.authorized_date || t.date;
    const year = day.slice(0, 4);
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push(t);
  }
  for (const [year, batch] of byYear) {
    const dates = batch.map(t => t.authorized_date || t.date).sort();
    let rows;
    try {
      rows = (await fetchUsdRates("ECB", "CNY", shiftDay(dates[0], -14), dates.at(-1), 8000)).sort((a, b) => a.date.localeCompare(b.date));
    } catch {
      throw httpError(503, `暂时无法获取 ${year} 年人民币参考汇率，请稍后重试导入`);
    }
    for (const t of batch) {
      const day = t.authorized_date || t.date;
      const quote = rows.findLast(r => r.date <= day);
      if (!quote || Date.parse(day) - Date.parse(quote.date) > 7 * 86400000)
        throw httpError(503, `缺少 ${day} 的可用人民币参考汇率，请稍后重试导入`);
      t.usd_fx = { source: "ECB", date: quote.date, rate: quote.rate, amount: t.amount / quote.rate };
    }
  }
}

async function manualImport(env, body) {
  const id = String(body.item_id || "");
  if (!/^manual:[a-z0-9_-]{1,40}$/.test(id)) throw httpError(400, "item_id 必须形如 manual:<小写名字>");
  const prev = await getJSON(env, `item:${id}`, null);
  if (prev && !isManual(prev)) throw httpError(409, "这个 item_id 已被 Plaid 连接占用");
  if (!prev && !body.item) throw httpError(400, "首次导入需要提供 item（机构名等）");
  const now = new Date().toISOString();
  const meta = body.item || {};
  const item = {
    ...(prev || { added_at: now, cursor: null, error: null }),
    source: "manual",
    institution: str(meta.institution) || prev?.institution || "Manual",
    region: str(meta.region, 8) ?? prev?.region ?? null,
    notice: str(meta.notice, 600) ?? prev?.notice ?? null,
    last_synced: now,
  };

  // 账户：按 id 覆盖，没提到的账户保留
  let accounts = await getJSON(env, `accounts:${id}`, []);
  if (Array.isArray(body.accounts)) {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    for (const a of body.accounts.slice(0, 20)) {
      const c = cleanManualAccount(a), old = byId.get(c.id);
      // 重新导入结单时保留网银快照
      if (old?.balance_as_of && !c.balance_as_of) Object.assign(c, { balance_current: old.balance_current, balance_available: old.balance_available, balance_as_of: old.balance_as_of, limit: old.limit ?? c.limit });
      byId.set(c.id, c);
    }
    accounts = [...byId.values()];
  }
  const acctIds = new Set(accounts.map((a) => a.id));
  if (body.balances && typeof body.balances === "object") {
    for (const [aid, b] of Object.entries(body.balances)) {
      const a = accounts.find((x) => x.id === aid);
      if (!a || !b || typeof b !== "object") continue;
      if (num(b.balance_current) != null) a.balance_current = b.balance_current;
      if (num(b.balance_available) != null) a.balance_available = b.balance_available;
      if (num(b.limit) != null) a.limit = b.limit;
      a.balance_as_of = str(b.as_of, 40) || new Date().toISOString();
    }
  }

  // 账单信息：按账户覆盖
  const liab = await getJSON(env, `liab:${id}`, {});
  if (body.liabilities && typeof body.liabilities === "object") {
    for (const [aid, L] of Object.entries(body.liabilities)) {
      if (!acctIds.has(aid)) throw httpError(400, `账单信息里的账户 ${aid} 不存在`);
      const c = cleanManualLiability(L);
      if (!c) continue;
      const old = liab[aid];
      // 已有网银快照（带 as_of）时，结单导入不能用同一期或更早的结单把它盖回去
      if (old?.as_of && !c.as_of && (!c.last_statement_issue_date || c.last_statement_issue_date <= (old.last_statement_issue_date || ""))) {
        const keep = new Set(["aprs", "due_day"]);   // 网银没有的字段（APR 等）仍按结单更新
        for (const k of Object.keys(c)) if (!keep.has(k) || !Object.hasOwn(L, k)) delete L[k];
        if (!Object.keys(L).length) continue;
      }
      const merged = { ...(old || {}) };
      for (const k of Object.keys(c)) if (Object.hasOwn(L, k)) merged[k] = c[k];
      liab[aid] = merged;
    }
  }

  // 交易：已有的跳过（或 overwrite 时覆盖）；remove 用来删掉被正式入账取代的待入账交易
  const list = Array.isArray(body.transactions) ? body.transactions : [];
  if (list.length > 5000) throw httpError(413, "一次最多 5000 笔交易");
  const store = await getJSON(env, `txns:${id}`, {});
  let added = 0, skipped = 0, updated = 0, removed = 0;
  // 按「账户|日期|金额」统计库里已有的已入账交易，以及这次要新增的
  const dkey = (t) => `${t.account_id}|${t.date}|${Math.round(Number(t.amount) * 100)}`;
  const existing = new Map(), incoming = new Map();
  if (body.dedupe === "date_amount") {
    for (const t of Object.values(store)) if (!t.pending) existing.set(dkey(t), (existing.get(dkey(t)) || 0) + 1);
    for (const t of list) if (t && !t.pending) incoming.set(dkey(t), (incoming.get(dkey(t)) || 0) + 1);
  }
  const room = new Map();   // 每个键还能新增几笔 = 这次的笔数 − 库里已有的笔数
  const rejected = [];
  const pulseKeys = new Set();
  for (const t of list) {
    const c = cleanManualTxn(t, acctIds);
    if (typeof c === "string") { rejected.push({ id: t?.id ?? null, reason: c }); continue; }
    if (c.account_id === "hsbc_pulse_cny") {
      pulseKeys.add(dkey(c));
      const previous = store[c.id];
      if (previous?.usd_fx && previous.amount === c.amount &&
          (previous.authorized_date || previous.date) === (c.authorized_date || c.date)) c.usd_fx = previous.usd_fx;
    }
    // 已存在的跳过；但待入账的可以被更新（金额 / 状态会变）
    if (store[c.id] && !body.overwrite && !store[c.id].pending) { skipped++; continue; }
    if (body.dedupe === "date_amount" && !store[c.id] && !c.pending) {
      const k = dkey(c);
      if (!room.has(k)) room.set(k, Math.max(0, (incoming.get(k) || 0) - (existing.get(k) || 0)));
      if (room.get(k) <= 0) { skipped++; continue; }
      room.set(k, room.get(k) - 1);
    }
    if (store[c.id]) updated++; else added++;
    store[c.id] = c;
  }
  for (const rid of Array.isArray(body.remove) ? body.remove : []) {
    if (store[rid]) { delete store[rid]; removed++; }
  }
  if (Array.isArray(body.replace_pending)) {
    const accts = new Set(body.replace_pending), incoming = new Set(list.map((t) => t?.id));
    for (const [k, v] of Object.entries(store)) {
      if (v.pending && accts.has(v.account_id) && !incoming.has(k)) { delete store[k]; removed++; }
    }
  }

  if (pulseKeys.size) {
    // Includes legacy statement rows matched by date/amount even when the incoming ID differs.
    await settlePulseTransactions(Object.values(store).filter(t =>
      t.account_id === "hsbc_pulse_cny" && t.currency === "CNY" && !t.usd_fx && pulseKeys.has(dkey(t))));
  }
  const ids = await getJSON(env, "items", []);
  if (!ids.includes(id)) ids.push(id);
  await Promise.all([
    putJSON(env, `item:${id}`, item),
    putJSON(env, `accounts:${id}`, accounts),
    putJSON(env, `liab:${id}`, liab),
    putJSON(env, `txns:${id}`, store),
    putJSON(env, "items", ids),
  ]);
  return { ok: true, item_id: id, added, skipped, updated, removed, rejected, total: Object.keys(store).length };
}

// ---------------------------------------------------------------- helpers

async function plaid(env, path, body) {
  const host = PLAID_HOSTS[env.PLAID_ENV || "sandbox"];
  if (!host) throw httpError(500, `unknown PLAID_ENV: ${env.PLAID_ENV}`);
  const res = await fetch(host + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, ...body }),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = httpError(502, data.display_message || data.error_message || "Plaid error");
    err.plaid = { code: data.error_code, type: data.error_type, request_id: data.request_id };
    throw err;
  }
  return data;
}

async function getItem(env, id) {
  const item = await getJSON(env, `item:${id}`, null);
  if (!item) throw httpError(404, "item not found");
  return item;
}

// ---------------------------------------------------------------- auth

async function login(request, env, cors) {
  if (!env.APP_USERNAME || !env.APP_PASSWORD || !env.SESSION_SECRET) {
    return json({ error: "Worker 未配置登录信息" }, 500, cors);
  }
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const failKey = `fail:${ip}`;
  const fails = Number(await env.DB.get(failKey)) || 0;
  if (fails >= MAX_FAILS) return json({ error: "尝试次数过多，请 15 分钟后再试" }, 429, cors);

  const body = await request.json().catch(() => ({}));
  const userOk = await safeEqual(String(body.username || ""), env.APP_USERNAME);
  const passOk = await safeEqual(String(body.password || ""), env.APP_PASSWORD);
  if (!(userOk && passOk)) {
    await env.DB.put(failKey, String(fails + 1), { expirationTtl: LOCK_SECONDS });
    return json({ error: "账号或密码错误" }, 401, cors);
  }

  await env.DB.delete(failKey);
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const token = await signSession(env, { sub: env.APP_USERNAME, exp });
  return json({ token, exp }, 200, cors);
}

// 令牌格式：base64url(payload).base64url(HMAC-SHA256(payload))
// 更换 SESSION_SECRET 即可让所有已登录设备失效
async function signSession(env, payload) {
  const data = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(env), enc.encode(data));
  return `${data}.${b64url(sig)}`;
}

async function verifySession(request, env) {
  if (!env.SESSION_SECRET) return false;
  const h = request.headers.get("Authorization") || "";
  const [data, sig] = (h.startsWith("Bearer ") ? h.slice(7) : "").split(".");
  if (!data || !sig) return false;
  try {
    const ok = await crypto.subtle.verify(
      "HMAC", await hmacKey(env), unb64url(sig), enc.encode(data)
    );
    if (!ok) return false;
    const p = JSON.parse(new TextDecoder().decode(unb64url(data)));
    return p.exp > Date.now() && p.sub === env.APP_USERNAME;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- 字体
// 令牌 = HMAC(SESSION_SECRET, 用户名 + 第几个 30 天)，当期和上一期都认：前端每次打开页面都会换成当期的，
// 同一期内 URL 不变，浏览器缓存一直有效。更换 SESSION_SECRET 时字体令牌和会话一起作废。
const FONT_KEY_DAYS = 30;
const fontPeriod = () => Math.floor(Date.now() / (FONT_KEY_DAYS * 864e5));
async function fontKey(env, period) {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(env), enc.encode(`fonts:${env.APP_USERNAME}:${period}`));
  return b64url(sig).slice(0, 32);
}
async function verifyFontKey(env, k) {
  if (!env.SESSION_SECRET || !k || k.length !== 32) return false;
  const p = fontPeriod();
  for (const period of [p, p - 1]) if (await safeEqual(k, await fontKey(env, period))) return true;
  return false;
}

// 只有 fonts/<版本>/p/ 会走到这里（其余字体是公开静态资源，直接由静态资源层返回）
async function serveFont(request, env, url, cors) {
  if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405, headers: cors });
  if (!/^\/fonts\/v\d+\/p\/[\w./-]+\.(woff2|css)$/.test(url.pathname) || url.pathname.includes("..")) {
    return new Response("not found", { status: 404, headers: cors });
  }
  const k = url.searchParams.get("k") || "";
  if (!(await verifyFontKey(env, k))) return new Response("forbidden", { status: 403, headers: { ...cors, "Cache-Control": "no-store" } });
  const asset = await env.ASSETS.fetch(new Request(new URL(url.pathname, url.origin), { method: request.method }));
  if (!asset.ok) return new Response("not found", { status: 404, headers: cors });
  const css = url.pathname.endsWith(".css");
  const h = new Headers(asset.headers);
  for (const [name, v] of Object.entries(cors)) h.set(name, v);
  h.set("Cache-Control", css ? "private, max-age=86400" : "private, max-age=31536000, immutable");
  h.set("X-Content-Type-Options", "nosniff");
  if (!css || request.method === "HEAD") return new Response(asset.body, { status: 200, headers: h });
  // CSS 里的字体地址带上同一个令牌
  const text = (await asset.text()).replaceAll("__K__", encodeURIComponent(k));
  h.delete("Content-Length"); h.delete("ETag");
  h.set("Content-Type", "text/css; charset=utf-8");
  return new Response(text, { status: 200, headers: h });
}

const hmacKey = (env) =>
  crypto.subtle.importKey(
    "raw", enc.encode(env.SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]
  );

async function safeEqual(a, b) {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  return crypto.subtle.timingSafeEqual(x, y);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const h = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (allowed.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8" },
  });
}

// ---------------------------------------------------------------- 临时：卡组织汇率可行性探测（只读，测完删掉）
async function fxProbe() {
  const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const p2 = (n) => String(n).padStart(2, "0");
  const day = (off) => { const d = new Date(Date.now() - off * 864e5); return { mdy: `${p2(d.getUTCMonth() + 1)}/${p2(d.getUTCDate())}/${d.getUTCFullYear()}`, iso: d.toISOString().slice(0, 10) }; };
  const t = day(0), y = day(1);
  const visa = (host, d) => `https://${host}/cmsapi/fx/rates?amount=100&fee=0&utcConvertedDate=${encodeURIComponent(d.mdy)}&exchangedate=${encodeURIComponent(d.mdy)}&fromCurr=USD&toCurr=HKD`;
  const mcOld = (host) => `https://${host}/settlement/currencyrate/conversion-rate?fxDate=0000-00-00&transCurr=HKD&crdhldBillCurr=USD&bankFee=0&transAmt=100`;
  const cands = {
    visa_us: [visa("usa.visa.com", t), "https://usa.visa.com/support/consumer/travel-support/exchange-rate-calculator.html"],
    visa_us_yday: [visa("usa.visa.com", y), "https://usa.visa.com/support/consumer/travel-support/exchange-rate-calculator.html"],
    visa_hk: [visa("www.visa.com.hk", t), "https://www.visa.com.hk/en_HK/support/consumer/travel-support/exchange-rate-calculator.html"],
    visa_uk: [visa("www.visa.co.uk", t), "https://www.visa.co.uk/support/consumer/travel-support/exchange-rate-calculator.html"],
    mc_us: [mcOld("www.mastercard.us"), "https://www.mastercard.us/en-us/personal/get-support/convert-currency.html"],
    mc_com: [mcOld("www.mastercard.com"), "https://www.mastercard.com/global/en/personal/get-support/convert-currency.html"],
    mc_new: [`https://www.mastercard.com/marketingservices/public/mccom-services/currency-conversions/conversion-rates?exchange_date=0000-00-00&transaction_currency=HKD&cardholder_billing_currency=USD&bank_fee=0&transaction_amount=100`, "https://www.mastercard.com/us/en/personal/get-support/currency-exchange-rate-converter.html"],
  };
  const out = {};
  await Promise.all(Object.entries(cands).map(async ([k, [u, ref]]) => {
    const t0 = Date.now();
    try {
      const r = await fetch(u, { headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9", Referer: ref }, signal: AbortSignal.timeout(12000) });
      const body = await r.text();
      out[k] = { status: r.status, type: r.headers.get("content-type"), ms: Date.now() - t0, body: body.slice(0, 500) };
    } catch (e) { out[k] = { error: String(e), ms: Date.now() - t0 }; }
  }));
  return { at: new Date().toISOString(), results: out };
}
