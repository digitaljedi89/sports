// Shared helpers for the sports functions.

export const json = (data: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(data), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", ...(init.headers || {}) },
  });

export const bad = (msg: string, status = 400) => json({ error: msg }, { status });

/** Friends-only gate: the app sends the group code in a header. */
export function groupOk(req: Request): boolean {
  const want = (Netlify.env.get("GROUP_CODE") || "").trim().toLowerCase();
  if (!want) return true;
  const got = (req.headers.get("x-group") || "").trim().toLowerCase();
  return got === want;
}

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
