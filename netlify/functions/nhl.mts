import type { Config, Context } from "@netlify/functions";
import { bad, cachedProxy } from "../lib/util.mts";

// Read-only proxy to the NHL's public feed, cached at Netlify's CDN so friends share fetches.
const ALLOW: [RegExp, number][] = [
  [/^v1\/score\/(now|\d{4}-\d{2}-\d{2})$/, 8],
  [/^v1\/schedule\/(now|\d{4}-\d{2}-\d{2})$/, 60],
  [/^v1\/gamecenter\/\d+\/(landing|boxscore|play-by-play|right-rail)$/, 8],
  [/^v1\/standings\/(now|\d{4}-\d{2}-\d{2})$/, 300],
  [/^v1\/standings-season$/, 86400],
  [/^v1\/club-schedule-season\/[A-Z]{3}\/(now|\d{8})$/, 600],
  [/^v1\/club-stats\/[A-Z]{3}\/now$/, 600],
  [/^v1\/playoff-bracket\/\d{4}$/, 120],
  [/^v1\/playoff-series\/carousel\/\d{8}$/, 60],
];

export default async (req: Request, context: Context) => {
  const path = new URL(req.url).pathname.replace(/^\/api\/nhl\//, "");
  const hit = ALLOW.find(([re]) => re.test(path));
  if (!hit) return bad("not allowed", 404);
  // finished seasons' brackets never change
  let ttl = hit[1];
  if (path.startsWith("v1/playoff-bracket/") && +path.split("/").pop()! < new Date().getFullYear()) ttl = 86400;
  return cachedProxy(`https://api-web.nhle.com/${path}`, ttl);
};

export const config: Config = { path: "/api/nhl/*", method: "GET" };
