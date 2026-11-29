import type { Config, Context } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { SIGN_IN, adminKeyOk, authUser, bad, isAdminUser, json } from "../lib/util.mts";

// Profile pictures.
// - The admin can pre-load a picture for any nickname (works before that person has even signed up).
// - Anyone can upload their own (overrides the admin's), go back to the admin's pick, or choose no picture.
// Images are small JPEGs (resized on the phone) kept in Blobs and served from versioned, cache-forever URLs.
type Index = { own: Record<string, string>; admin: Record<string, string>; names?: Record<string, string> }; // own: uid -> version | "none"; admin: nickKey -> version
const store = () => getStore({ name: "avatars", consistency: "strong" });
const nickKey = (n: unknown) => String(n || "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 20);
const ver = () => Date.now().toString(36);
const okImage = (s: unknown) => typeof s === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s) && s.length < 400_000;

export default async (req: Request, context: Context) => {
  const s = store();
  const { kind, key } = context.params || {};

  // image bytes: no sign-in needed (an <img> can't send one); URLs are versioned so they cache forever
  if (kind && key) {
    if (!["own", "admin"].includes(kind) || !/^[\w .-]{1,40}$/.test(key)) return bad("not found", 404);
    const rec = (await s.get(`${kind}/${key}`, { type: "json" })) as { img: string } | null;
    if (!rec) return bad("not found", 404);
    const [, type, b64] = rec.img.match(/^data:([^;]+);base64,(.*)$/)!;
    return new Response(Buffer.from(b64, "base64"), {
      headers: { "content-type": type, "cache-control": "public, max-age=31536000, immutable", "netlify-cdn-cache-control": "public, durable, max-age=31536000, immutable" },
    });
  }

  const user = await authUser(req);
  if (!user) return bad(SIGN_IN, 401);
  if (req.method === "GET") return json(((await s.get("index", { type: "json" })) as Index | null) || { own: {}, admin: {} });

  let body: any;
  try { body = await req.json(); } catch { return bad("bad json"); }
  const a = body.action;
  const adminAct = a === "setadmin" || a === "clearadmin";
  if (adminAct && !(adminKeyOk(body.adminKey) || (await isAdminUser(user)))) return bad("Only the admin can set other people's pictures.", 403);
  if ((a === "setown" || a === "setadmin") && !okImage(body.image)) return bad("That picture didn't work — try another.");
  const nk = nickKey(body.nick);
  if (adminAct && !nk) return bad("Which person?");

  const v = ver();
  if (a === "setown") await s.setJSON(`own/${user.id}`, { img: body.image });
  if (a === "setadmin") await s.setJSON(`admin/${nk}`, { img: body.image });

  for (let attempt = 0; attempt < 4; attempt++) {
    const got = await s.getWithMetadata("index", { type: "json" });
    const idx = ((got && got.data) as Index) || { own: {}, admin: {} };
    if (a === "setown") idx.own[user.id] = v;
    else if (a === "clearown") delete idx.own[user.id];          // back to the admin's pick (or initials)
    else if (a === "hideown") idx.own[user.id] = "none";          // no picture at all, even if the admin set one
    else if (a === "setadmin") { idx.admin[nk] = v; (idx.names ||= {})[nk] = String(body.nick).trim().slice(0, 20); }
    else if (a === "clearadmin") { delete idx.admin[nk]; if (idx.names) delete idx.names[nk]; }
    else return bad("unknown action");
    const { modified } = await s.setJSON("index", idx, got ? { onlyIfMatch: got.etag } : { onlyIfNew: true });
    if (modified) {
      if (a === "clearown" || a === "hideown") await s.delete(`own/${user.id}`);
      if (a === "clearadmin") await s.delete(`admin/${nk}`);
      return json(idx);
    }
  }
  return bad("Busy — try again.", 409);
};

export const config: Config = { path: ["/api/avatars", "/api/avatars/img/:kind/:key"], method: ["GET", "POST"] };
