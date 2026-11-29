// Shared helpers for the sports functions.
import { getStore } from "@netlify/blobs";

export const json = (data: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(data), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", ...(init.headers || {}) },
  });

export const bad = (msg: string, status = 400) => json({ error: msg }, { status });

/** Who's calling: the app sends the Supabase sign-in token; we ask Supabase who it belongs to (cached 5 min). */
const SB_URL = () => Netlify.env.get("SUPABASE_URL") || "https://sfiebsfnhchgvheijrrn.supabase.co";
const SB_ANON = () => Netlify.env.get("SUPABASE_ANON_KEY") || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNmaWVic2ZuaGNoZ3ZoZWlqcnJuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIzMzU0MzMsImV4cCI6MjEwNzkxMTQzM30.Igt9hetGj_L9f1ePXeR0rqW9mNI9k8NT44e5-3-UGM8";
export type User = { id: string; email: string };
const seen = new Map<string, { u: User | null; t: number }>();
export async function authUser(req: Request): Promise<User | null> {
  const h = req.headers.get("authorization") || "";
  const tok = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (tok.length < 20) return null;
  const c = seen.get(tok);
  if (c && Date.now() - c.t < 3e5) return c.u;
  let u: User | null = null;
  try {
    const r = await fetch(SB_URL() + "/auth/v1/user", { headers: { apikey: SB_ANON(), authorization: "Bearer " + tok } });
    if (r.ok) { const d = await r.json(); if (d && d.id) u = { id: d.id, email: d.email || "" }; }
    else if (r.status >= 500) return null; // don't cache Supabase hiccups
  } catch { return null; }
  if (seen.size > 500) seen.clear();
  seen.set(tok, { u, t: Date.now() });
  return u;
}

/** Admin = an account that once entered the admin key (stored in Blobs), or the key itself. */
export const adminKeyOk = (k: unknown) => { const want = (Netlify.env.get("POOL_ADMIN_KEY") || "").trim(); return !!want && String(k || "").trim() === want; };
export const accounts = () => getStore({ name: "accounts", consistency: "strong" });
export async function isAdminUser(u: User | null) {
  if (!u) return false;
  const a = (await accounts().get("admins", { type: "json" })) as string[] | null;
  return !!a && a.includes(u.id);
}
export const SIGN_IN = "Sign in to use the app.";

/** CDN-cached JSON passthrough. ttl in seconds. */
export async function cachedProxy(url: string, ttl: number, headers: Record<string, string> = {}) {
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (DarkMatterSports)", ...headers } });
  } catch (e) {
    return bad("upstream unreachable", 502);
  }
  const body = await res.text();
  return new Response(body, {
    status: res.status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=0, must-revalidate",
      "netlify-vary": "query",
      ...(res.ok ? { "netlify-cdn-cache-control": `public, durable, s-maxage=${ttl}, stale-while-revalidate=${ttl * 3}` } : {}),
    },
  });
}

/** Current hockey "day" in Eastern time (games after midnight still belong to yesterday until 6am). */
export function hockeyDate(d = new Date()) {
  const et = new Date(d.toLocaleString("en-US", { timeZone: "America/Toronto" }));
  et.setHours(et.getHours() - 6);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${et.getFullYear()}-${p(et.getMonth() + 1)}-${p(et.getDate())}`;
}
