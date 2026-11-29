import type { Config, Context } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { bad, groupOk, json } from "../lib/util.mts";

// iPhone walls off a Home Screen web app's storage from Safari. Before someone taps "Add to Home Screen",
// the app saves their setup here under a random restore code; the installed app opens with that code and
// pulls everything back, so there's no second setup.
const store = () => getStore({ name: "profiles", consistency: "strong" });
const TTL = 45 * 864e5;
const okToken = (t: unknown) => typeof t === "string" && /^[a-zA-Z0-9]{20,40}$/.test(t);
function newToken() { const a = new Uint8Array(24); crypto.getRandomValues(a); return [...a].map((b) => "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 56]).join(""); }

export default async (req: Request, context: Context) => {
  const url = new URL(req.url);

  // dynamic manifest whose start_url carries the restore code
  if (url.pathname.startsWith("/api/manifest/")) {
    const t = context.params?.token;
    const start = okToken(t) ? `/?restore=${t}` : "/";
    return new Response(JSON.stringify({
      id: "/", name: "Dark Matter Sports", short_name: "Sports", start_url: start, scope: "/", display: "standalone",
      background_color: "#05060c", theme_color: "#000000",
      icons: [
        { src: "/icons/icon-192.png?v=2", sizes: "192x192", type: "image/png" },
        { src: "/icons/icon-512.png?v=2", sizes: "512x512", type: "image/png" },
        { src: "/icons/icon-maskable-512.png?v=2", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    }), { headers: { "content-type": "application/manifest+json", "cache-control": "no-store" } });
  }

  const s = store();
  if (req.method === "GET") {
    const t = context.params?.token;
    if (!okToken(t)) return bad("bad code", 404);
    const rec = (await s.get(t!, { type: "json" })) as { data: any; exp: number } | null;
    if (!rec || rec.exp < Date.now()) return bad("This restore code has expired.", 404);
    return json(rec.data);
  }

  if (!groupOk(req)) return bad("wrong group code", 403);
  let body: any;
  try { body = await req.json(); } catch { return bad("bad json"); }
  const p = body.profile || {};
  const data = {
    group: String(p.group || "").slice(0, 40),
    nick: String(p.nick || "").slice(0, 24),
    nhl: Array.isArray(p.nhl) ? p.nhl.filter((x: unknown) => typeof x === "string" && /^[A-Z]{3}$/.test(x)).slice(0, 32) : [],
    alerts: typeof p.alerts === "object" && p.alerts ? p.alerts : {},
    deviceId: /^[a-z0-9-]{8,64}$/i.test(String(p.deviceId || "")) ? String(p.deviceId) : "",
  };
  if (!data.deviceId) return bad("missing device");
  const token = okToken(body.token) ? body.token : newToken();
  await s.setJSON(token, { data, exp: Date.now() + TTL });
  return json({ token });
};

export const config: Config = { path: ["/api/profile", "/api/profile/:token", "/api/manifest/:token"], method: ["GET", "POST"] };
