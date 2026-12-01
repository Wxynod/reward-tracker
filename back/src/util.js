// index.js 和 push.js 共用的小工具：KV 读写、HTTP 错误、base64url、日期

export const getJSON = async (env, key, fallback) => (await env.DB.get(key, "json")) ?? fallback;
export const putJSON = (env, key, value) => env.DB.put(key, JSON.stringify(value));

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

export const enc = new TextEncoder();

export function b64url(buf) {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unb64url(s) {
  const str = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(str, (c) => c.charCodeAt(0));
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const dateOrNull = (v) => (typeof v === "string" && DATE_RE.test(v) ? v : null);
// YYYY-MM-DD 加减 n 天
export const shiftDay = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
