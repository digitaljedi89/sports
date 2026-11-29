import type { Config, Context } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { bad, groupOk, json } from "../lib/util.mts";

// Playoff pool: random draft order, "1st pick also gets last pick" pairing, picks stored per pool.
type Pick = { n: number; member: number; team: string; at: number };
type Pool = {
  id: string; name: string; season: number; demo: boolean;
  members: string[]; adminHash: string;
  order: number[] | null; drawnAt: number | null;
  picks: Pick[]; created: number; updated: number;
  buyIn?: number; paid?: number[];
};

const store = () => getStore({ name: "pools", consistency: "strong" });

async function sha(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const pub = (p: Pool) => { const { adminHash, ...rest } = p; return rest; };
const totalPicks = (p: Pool) => p.members.length * 2;
/** member index whose turn it is for pick n (1-based). */
function ownerOfPick(p: Pool, n: number) {
  const N = p.members.length;
  return n <= N ? p.order![n - 1] : p.order![2 * N - n];
}
function randInt(max: number) { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % max; }

async function playoffTeams(season: number): Promise<string[]> {
  try {
    const r = await fetch(`https://api-web.nhle.com/v1/playoff-bracket/${season}`);
    if (!r.ok) return [];
    const d = await r.json();
    const t = new Set<string>();
    for (const s of d.series || []) if (s.playoffRound === 1) { s.topSeedTeam?.abbrev && t.add(s.topSeedTeam.abbrev); s.bottomSeedTeam?.abbrev && t.add(s.bottomSeedTeam.abbrev); }
    return [...t];
  } catch { return []; }
}

export default async (req: Request, context: Context) => {
  if (!groupOk(req)) return bad("wrong group code", 403);
  const id = context.params?.id;
  const s = store();

  if (req.method === "GET") {
    if (!id) {
      const { blobs } = await s.list();
      const pools = (await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })))).filter(Boolean) as Pool[];
      return json(pools.sort((a, b) => b.created - a.created).map((p) => ({ id: p.id, name: p.name, season: p.season, demo: p.demo, members: p.members.length, picks: p.picks.length })));
    }
    const p = (await s.get(id, { type: "json" })) as Pool | null;
    return p ? json(pub(p)) : bad("pool not found", 404);
  }

  let body: any;
  try { body = await req.json(); } catch { return bad("bad json"); }

  if (!id) {
    if (body.action !== "create") return bad("unknown action");
    const members = (Array.isArray(body.members) ? body.members : []).map((m: unknown) => String(m || "").trim().slice(0, 20)).filter(Boolean);
    if (members.length < 2 || members.length > 8) return bad("Pools need 2–8 people (16 playoff teams, 2 each).");
    if (new Set(members.map((m: string) => m.toLowerCase())).size !== members.length) return bad("Every name needs to be different.");
    const pin = String(body.pin || "");
    if (!/^\d{4,8}$/.test(pin)) return bad("Commissioner PIN must be 4–8 digits.");
    const season = Number(body.season);
    if (!(season >= 2020 && season <= 2040)) return bad("bad season");
    const pid = (body.demo ? "demo-" : "pool-") + season + "-" + crypto.randomUUID().slice(0, 6);
    const p: Pool = {
      id: pid, name: String(body.name || "Playoff Pool").slice(0, 40), season, demo: !!body.demo,
      members, adminHash: await sha(pin + pid), order: null, drawnAt: null, picks: [], created: Date.now(), updated: Date.now(),
      buyIn: Math.max(0, Math.min(500, Math.round(Number(body.buyIn) || 0))), paid: [],
    };
    await s.setJSON(pid, p, { onlyIfNew: true });
    return json(pub(p));
  }

  // mutate an existing pool with optimistic concurrency (two friends picking at once)
  for (let attempt = 0; attempt < 4; attempt++) {
    const got = await s.getWithMetadata(id, { type: "json" });
    if (got === null) return bad("pool not found", 404);
    const p = got.data as Pool;
    const isAdmin = body.pin != null && (await sha(String(body.pin) + p.id)) === p.adminHash;
    const needAdmin = ["draw", "undo", "reset", "delete", "rename", "buyin", "paid"].includes(body.action);
    if (needAdmin && !isAdmin) return bad("Commissioner PIN is wrong.", 403);

    if (body.action === "delete") { await s.delete(id); return json({ ok: true, deleted: true }); }
    if (body.action === "draw") {
      if (p.picks.length) return bad("The draft has started; reset it to redraw.");
      const order = p.members.map((_, i) => i);
      for (let i = order.length - 1; i > 0; i--) { const j = randInt(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
      p.order = order; p.drawnAt = Date.now();
    } else if (body.action === "pick") {
      if (!p.order) return bad("Draw the draft order first.");
      const n = p.picks.length + 1;
      if (n > totalPicks(p)) return bad("The draft is complete.");
      const member = Number(body.member);
      if (member !== ownerOfPick(p, n) && !isAdmin) return bad(`It's ${p.members[ownerOfPick(p, n)]}'s pick.`);
      const team = String(body.team || "").toUpperCase();
      const field = await playoffTeams(p.season);
      if (!field.length) return bad("The playoff field isn't set yet. The draft opens once the bracket is out in April.");
      if (!field.includes(team)) return bad("That team isn't in the playoffs.");
      if (p.picks.some((x) => x.team === team)) return bad("Already taken.");
      p.picks.push({ n, member: ownerOfPick(p, n), team, at: Date.now() });
    } else if (body.action === "undo") {
      p.picks.pop();
    } else if (body.action === "reset") {
      p.picks = []; p.order = null; p.drawnAt = null;
    } else if (body.action === "buyin") {
      p.buyIn = Math.max(0, Math.min(500, Math.round(Number(body.buyIn) || 0)));
    } else if (body.action === "paid") {
      const m = Number(body.member);
      if (!(m >= 0 && m < p.members.length)) return bad("bad member");
      const set = new Set(p.paid || []); set.has(m) ? set.delete(m) : set.add(m); p.paid = [...set].sort();
    } else if (body.action === "rename") {
      p.name = String(body.name || p.name).slice(0, 40);
    } else return bad("unknown action");

    p.updated = Date.now();
    const { modified } = await s.setJSON(id, p, { onlyIfMatch: got.etag });
    if (modified) return json(pub(p));
  }
  return bad("Busy — try again.", 409);
};

export const config: Config = { path: ["/api/pool", "/api/pool/:id"], method: ["GET", "POST"] };
