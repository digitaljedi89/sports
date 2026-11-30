import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { SIGN_IN, authUser, bad, json } from "../lib/util.mts";

// The merged news list the collector keeps fresh every 5 minutes.
export default async (req: Request) => {
  if (!(await authUser(req))) return bad(SIGN_IN, 401);
  const feed = await getStore({ name: "news", consistency: "strong" }).get("feed", { type: "json" });
  return json(feed || { updated: 0, items: [], injuries: [], sources: {} });
};

export const config: Config = { path: "/api/news", method: ["GET"] };
