import type { Config, Context } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { bad, groupOk, json } from "../lib/util.mts";

// Pool records: past champions the admin types in (everything else is computed from the pools themselves).
type Past = { id: string; year: number; name: string; second?: string; note?: string; added: number };
const store = () => getStore({ name: "records", consistency: "strong" });
const adminOk = (k: unknown) => { const want = (Netlify.env.get("POOL_ADMIN_KEY") || "").trim(); return !!want && String(k || "").trim() === want; };

export default async (req: Request, context: Context) => {
  if (!groupOk(req)) return bad("wrong group code", 403);
  const s = store();
  if (req.method === "GET") return json({ past: ((await s.get("past", { type: "json" })) as Past[] | null) || [] });

  let body: any;
  try { body = await req.json(); } catch { return bad("bad json"); }
  if (!adminOk(body.adminKey)) return bad("Only the admin can edit records.", 403);
  for (let attempt = 0; attempt < 4; attempt++) {
    const got = await s.getWithMetadata("past", { type: "json" });
    const past = ((got && got.data) as Past[]) || [];
    if (body.action === "addwinner") {
      const year = Math.round(Number(body.year)), name = String(body.name || "").trim().slice(0, 20);
      if (!(year >= 1990 && year <= 2100)) return bad("Enter a year like 2024.");
      if (!name) return bad("Enter a name.");
      past.push({ id: crypto.randomUUID().slice(0, 8), year, name, second: String(body.second || "").trim().slice(0, 20) || undefined, note: String(body.note || "").slice(0, 60) || undefined, added: Date.now() });
      past.sort((a, b) => b.year - a.year);
    } else if (body.action === "removewinner") {
      const i = past.findIndex((p) => p.id === body.id); if (i < 0) return bad("not found", 404); past.splice(i, 1);
    } else return bad("unknown action");
    const opts = got ? { onlyIfMatch: got.etag } : { onlyIfNew: true };
    const { modified } = await s.setJSON("past", past, opts);
    if (modified) return json({ past });
  }
  return bad("Busy — try again.", 409);
};

export const config: Config = { path: "/api/records", method: ["GET", "POST"] };
