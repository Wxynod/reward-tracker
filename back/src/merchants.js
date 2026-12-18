// 商户 logo 的存储：和 rewards 分开放，图片再分片存
//
// 以前所有手动选的商户 logo（包括上传 / 粘贴的图片）都塞在 KV 的 rewards 里，
// rewards 有 200KB 的上限，存几张图就满了（报 rewards too large）。现在拆成：
//   merchants         索引：{ v: 2, recs: { 银行描述 key: { d } | { none: 1 } | { img: "https://…" } | { ref }, name, at } }
//   mlogo:<0-f>       图片分片：{ ref: "data:image/…" }，按图片哈希的第一个字符分到 16 个分片里
// 同一张图只存一份（ref = 图片内容的 SHA-256 前 20 位），没有记录再用到的图片会在保存时清掉。
// 读的时候只读用得到的分片（最多 16 次 KV 读取），拼回 { img, ref } 交给前端，前端用法不变。
// 前端保存时，已经有 ref 的记录可以只传 ref 不传图片，省流量。
// 写入只写真正变了的 key：免费版 KV 每天只有 1,000 次写入，内容一样的分片、索引都不重写。

import { getJSON, httpError } from "./util.js";

const INDEX = "merchants";
const SHARD = (c) => `mlogo:${c}`;
const MAX_RECS = 2000;
const MAX_IMG = 60_000;            // 单张图片（data URL 字符数）
const MAX_INDEX = 400_000;         // 索引本身
const MAX_SHARD = 20_000_000;      // 单个分片，离 KV 单值 25 MiB 留足余量
const DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i;
const REF = /^[0-9a-f]{20}$/;

async function hashOf(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 20);
}
const shardOf = (ref) => ref[0];

// 前端传来的记录 → 干净的记录（图片还是 data URL，或者只有 ref）
export function cleanMerchants(v) {
  const out = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, m] of Object.entries(v).slice(0, MAX_RECS)) {
    if (!k || k.length > 120 || !m || typeof m !== "object") continue;
    const rec = {};
    if (m.none) rec.none = 1;
    else if (typeof m.d === "string" && /^[a-z0-9.-]{3,253}$/i.test(m.d)) rec.d = m.d.toLowerCase();
    else if (typeof m.img === "string" && m.img.length <= MAX_IMG && (DATA_URL.test(m.img) || /^https:\/\/\S{1,2000}$/.test(m.img))) rec.img = m.img;
    else if (typeof m.ref === "string" && REF.test(m.ref)) rec.ref = m.ref;
    else continue;
    if (typeof m.name === "string") rec.name = m.name.slice(0, 80);
    if (Number.isFinite(m.at)) rec.at = m.at;
    out[k] = rec;
  }
  return out;
}

const refsIn = (recs) => new Set(Object.values(recs || {}).map((r) => r.ref).filter(Boolean));

// 整体替换：input 就是前端现在的全部记录（和 rewards 一样整份写回）
export async function saveMerchants(env, input, legacy = null) {
  const recs = cleanMerchants(input);
  const oldText = await env.DB.get(INDEX);
  let old = null;
  try { old = oldText ? JSON.parse(oldText) : null; } catch { old = null; }
  const oldRefs = refsIn(old?.recs);

  // 先把新图片算出哈希，记录里只留 ref
  const add = new Map();                     // ref → data URL
  for (const rec of Object.values(recs)) {
    if (rec.img && rec.img.startsWith("data:")) {
      rec.ref = await hashOf(rec.img);
      add.set(rec.ref, rec.img);
      delete rec.img;
    }
  }
  const newRefs = refsIn(recs);

  // 只读要动的分片：要加图的、要删图的、以及只传了 ref 需要确认图片还在的
  const touch = new Set();
  for (const r of add.keys()) touch.add(shardOf(r));
  for (const r of oldRefs) if (!newRefs.has(r)) touch.add(shardOf(r));
  for (const r of newRefs) if (!add.has(r)) touch.add(shardOf(r));
  const shards = {}, before = {};             // before：读到的原文，用来判断写不写
  await Promise.all([...touch].map(async (c) => {
    before[c] = await env.DB.get(SHARD(c));
    try { shards[c] = (before[c] && JSON.parse(before[c])) || {}; } catch { shards[c] = {}; }
  }));

  // 旧版把图片直接存在 rewards 里：只传 ref 的记录在分片里找不到时，从旧数据里补
  const legacyImg = new Map();
  if (legacy && typeof legacy === "object") {
    for (const m of Object.values(legacy)) {
      if (m && typeof m.img === "string" && DATA_URL.test(m.img) && m.img.length <= MAX_IMG) legacyImg.set(await hashOf(m.img), m.img);
    }
  }

  for (const [ref, img] of add) shards[shardOf(ref)][ref] = img;
  for (const [k, rec] of Object.entries(recs)) {
    if (!rec.ref || add.has(rec.ref)) continue;
    const c = shardOf(rec.ref);
    if (shards[c][rec.ref]) continue;
    if (legacyImg.has(rec.ref)) { shards[c][rec.ref] = legacyImg.get(rec.ref); continue; }
    delete recs[k];                          // 图片已经不在了：这条记录没法用，丢掉
  }
  // 清掉没人用的图
  const keep = refsIn(recs);
  for (const c of touch) for (const ref of Object.keys(shards[c])) if (!keep.has(ref)) delete shards[c][ref];

  // 字段顺序固定，内容一样时文本也一样，才能判断出「没变，不用写」
  const ORDER = ["none", "d", "img", "ref", "name", "at"];
  for (const k of Object.keys(recs)) {
    const r = recs[k], o = {};
    for (const f of ORDER) if (r[f] !== undefined) o[f] = r[f];
    recs[k] = o;
  }
  const indexText = JSON.stringify({ v: 2, recs });
  if (indexText.length > MAX_INDEX) throw httpError(413, "商户 logo 记录太多了");
  const writes = [];
  for (const c of touch) {
    const empty = !Object.keys(shards[c]).length;
    const body = JSON.stringify(shards[c]);
    if (body.length > MAX_SHARD) throw httpError(413, "商户 logo 图片存储已满");
    if (empty) { if (before[c] != null) writes.push(env.DB.delete(SHARD(c))); }
    else if (body !== before[c]) writes.push(env.DB.put(SHARD(c), body));
  }
  // 先写图片再写索引：中途失败时索引不会指向不存在的图
  await Promise.all(writes);
  if (indexText !== oldText) await env.DB.put(INDEX, indexText);
  return recs;
}

// 读出来交给前端：{ key: { img: data URL, ref, name, at } | { d, … } | { none: 1 } }
// 还没迁移过（没有索引）时，用旧版存在 rewards 里的那份
export async function loadMerchants(env, legacy) {
  const index = await getJSON(env, INDEX, null);
  if (!index) return legacy && typeof legacy === "object" ? legacy : {};
  const recs = index.recs || {};
  const need = new Set([...refsIn(recs)].map(shardOf));
  const shards = {};
  await Promise.all([...need].map(async (c) => { shards[c] = (await getJSON(env, SHARD(c), null)) || {}; }));
  const out = {};
  for (const [k, rec] of Object.entries(recs)) {
    if (rec.ref) {
      const img = shards[shardOf(rec.ref)]?.[rec.ref];
      if (!img) continue;
      out[k] = { ...rec, img };
    } else out[k] = rec;
  }
  return out;
}
