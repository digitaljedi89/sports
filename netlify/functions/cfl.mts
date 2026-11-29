import type { Config, Context } from "@netlify/functions";
import { bad, cachedProxy } from "../lib/util.mts";

// Read-only proxy to the CFL's stats backend (the same one cfl.ca uses).
const ALLOW: [RegExp, number][] = [
  [/^teams$/, 86400],
  [/^seasons$/, 3600],
  [/^standings\/\d{4}$/, 300],
  [/^seasons\/\d+\/fixtures$/, 60],
  [/^fixtures\/\d+$/, 20],
];

export default async (req: Request, context: Context) => {
  const u = new URL(req.url);
  const path = u.pathname.replace(/^\/api\/cfl\//, "");
  const hit = ALLOW.find(([re]) => re.test(path));
  if (!hit) return bad("not allowed", 404);
  const qs = new URLSearchParams();
  for (const k of ["limit", "page", "with"]) if (u.searchParams.has(k)) qs.set(k, u.searchParams.get(k)!);
  return cachedProxy(`https://echo.pims.cfl.ca/api/${path}${qs.size ? "?" + qs : ""}`, hit[1]);
};

export const config: Config = { path: "/api/cfl/*", method: "GET" };
