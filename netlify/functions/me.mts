import type { Config } from "@netlify/functions";
import { SIGN_IN, accounts, adminKeyOk, authUser, bad, isAdminUser, json } from "../lib/util.mts";

// Who am I + admin. Entering the admin key once (from the hidden #admin screen) makes your *account* an admin,
// so it follows you to any phone you sign in on.
export default async (req: Request) => {
  const user = await authUser(req);
  if (!user) return bad(SIGN_IN, 401);
  if (req.method === "GET") return json({ id: user.id, email: user.email, admin: await isAdminUser(user) });
  let body: any;
  try { body = await req.json(); } catch { return bad("bad json"); }
  const s = accounts();
  for (let attempt = 0; attempt < 4; attempt++) {
    const got = await s.getWithMetadata("admins", { type: "json" });
    let list = ((got && got.data) as string[]) || [];
    if (body.action === "claimadmin") {
      if (!adminKeyOk(body.adminKey)) return bad("That admin key isn't right.", 403);
      if (!list.includes(user.id)) list.push(user.id);
    } else if (body.action === "dropadmin") list = list.filter((x) => x !== user.id);
    else return bad("unknown action");
    const { modified } = await s.setJSON("admins", list, got ? { onlyIfMatch: got.etag } : { onlyIfNew: true });
    if (modified) return json({ id: user.id, email: user.email, admin: list.includes(user.id) });
  }
  return bad("Busy — try again.", 409);
};

export const config: Config = { path: "/api/me", method: ["GET", "POST"] };
