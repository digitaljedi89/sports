import type { Config, Context } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { bad, groupOk, json } from "../lib/util.mts";

// Playoff pool. Friends join from a shared link (their phone claims their seat), the commissioner
// locks it and the server draws a random order. Pick 1 also gets the last pick, pick 2 the second-last, etc.
type Pick = { n: number; member: number; team: string; at: number };
type Pool = {
  id: string; name: string; season: number; demo: boolean;
  members: string[]; seats?: (string | null)[]; // seats[i] = hash of the device that claimed member i
  adminHash: string;
  order: number[] | null; drawnAt: number | null;
  picks: Pick[]; created: number; updated: number;
  buyIn?: number; paid?: number[];
};

const adminKeyOk = (k: unknown) => { const want = (Netlify.env.get("POOL_ADMIN_KEY") || "").trim(); return !!want && String(k || "").trim() === want; };
const store = () => getStore({ name: "pools", consistency: "strong" });
const MAX = 8;

async function sha(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const devHash = (id: string) => sha("seat:" + id);
const seatsOf = (p: Pool) => p.members.map((_, i) => (p.seats || [])[i] || null);
function pub(p: Pool, dev: string | null) {
  const { adminHash, seats, ...rest } = p;
  const s = seatsOf(p);
  const me = dev ? s.indexOf(dev) : -1;
  return { ...rest, claimed: s.map(Boolean), me: me >= 0 ? me : null };
}
const totalPicks = (p: Pool) => p.members.length * 2;
function ownerOfPick(p: Pool, n: number) {
  const N = p.members.length;
  return n <= N ? p.order![n - 1] : p.order![2 * N - n];
}
function randInt(max: number) { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % max; }
const cleanName = (x: unknown) => String(x || "").trim().replace(/\s+/g, " ").slice(0, 20);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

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
  const devId = (req.headers.get("x-device") || "").trim();
  const dev = /^[a-z0-9-]{8,64}$/i.test(devId) ? await devHash(devId) : null;

  if (req.method === "GET") {
    if (!id) {
      const { blobs } = await s.list();
      const pools = (await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })))).filter(Boolean) as Pool[];
      return json(pools.sort((a, b) => b.created - a.created).map((p) => ({ id: p.id, name: p.name, season: p.season, demo: p.demo, members: p.members.length, picks: p.picks.length, drawn: !!p.order, mine: !!dev && seatsOf(p).includes(dev) })));
    }
    const p = (await s.get(id, { type: "json" })) as Pool | null;
    return p ? json(pub(p, dev)) : bad("pool not found", 404);
  }

  let body: any;
  try { body = await req.json(); } catch { return bad("bad json"); }

  if (!id) {
    if (body.action === "checkadmin") return adminKeyOk(body.adminKey) ? json({ ok: true }) : bad("That admin key isn't right.", 403);
    if (body.action !== "create") return bad("unknown action");
    if (!adminKeyOk(body.adminKey)) return bad("Only the admin can create pools.", 403);
    const pin = String(body.pin || "");
    if (!/^\d{4,8}$/.test(pin)) return bad("Commissioner PIN must be 4–8 digits.");
    const season = Number(body.season);
    if (!(season >= 2020 && season <= 2040)) return bad("bad season");
    const nick = cleanName(body.nick);
    const pid = (body.demo ? "demo-" : "pool-") + season + "-" + crypto.randomUUID().slice(0, 6);
    const p: Pool = {
      id: pid, name: String(body.name || "Playoff Pool").slice(0, 40), season, demo: !!body.demo,
      members: nick ? [nick] : [], seats: nick && dev ? [dev] : [],
      adminHash: await sha(pin + pid), order: null, drawnAt: null, picks: [], created: Date.now(), updated: Date.now(),
      buyIn: Math.max(0, Math.min(500, Math.round(Number(body.buyIn) || 0))), paid: [],
    };
    await s.setJSON(pid, p, { onlyIfNew: true });
    return json(pub(p, dev));
  }

  // mutate an existing pool with optimistic concurrency (several friends acting at once)
  for (let attempt = 0; attempt < 5; attempt++) {
    const got = await s.getWithMetadata(id, { type: "json" });
    if (got === null) return bad("pool not found", 404);
    const p = got.data as Pool;
    p.seats = seatsOf(p);
    const isAdmin = adminKeyOk(body.adminKey) || (body.pin != null && (await sha(String(body.pin) + p.id)) === p.adminHash);
    const needAdmin = ["draw", "undo", "reset", "delete", "rename", "buyin", "paid", "add", "remove", "unclaim"].includes(body.action);
    if (needAdmin && !isAdmin) return bad("Commissioner PIN is wrong.", 403);
    const mySeat = dev ? p.seats.indexOf(dev) : -1;
    const preDraw = !p.order;

    if (body.action === "delete") { await s.delete(id); return json({ ok: true, deleted: true }); }

    if (body.action === "join") {
      if (!dev) return bad("missing device");
      if (mySeat >= 0) return json(pub(p, dev)); // already in
      const nick = cleanName(body.nick);
      if (!nick) return bad("Set a nickname first.");
      const match = p.members.findIndex((m) => same(m, nick));
      if (match >= 0) {
        // Same nickname → it's the same person on a new phone, or in the Home Screen app after joining in Safari
        // (iPhone keeps their storage separate). Move the spot to this device.
        p.seats[match] = dev;
      } else {
        if (!preDraw) return bad("The draft order is already drawn. Ask the commissioner to add you.");
        if (p.members.length >= MAX) return bad("The pool is full (8 people max).");
        p.members.push(nick); p.seats.push(dev);
      }
    } else if (body.action === "claim") {
      if (!dev) return bad("missing device");
      const m = Number(body.member);
      if (!(m >= 0 && m < p.members.length)) return bad("bad member");
      if (mySeat >= 0 && mySeat !== m) return bad("This phone is already linked to someone else in this pool.");
      if (p.seats[m] && p.seats[m] !== dev) return bad(`${p.members[m]} is already linked to another phone.`);
      p.seats[m] = dev;
    } else if (body.action === "leave") {
      if (mySeat < 0) return bad("You're not in this pool.");
      if (!preDraw) { p.seats[mySeat] = null; } // keep the seat, just unlink the phone
      else { p.members.splice(mySeat, 1); p.seats.splice(mySeat, 1); p.paid = (p.paid || []).filter((x) => x !== mySeat).map((x) => (x > mySeat ? x - 1 : x)); }
    } else if (body.action === "add") {
      if (!preDraw) return bad("Reset the draft to change who's in.");
      const name = cleanName(body.name);
      if (!name) return bad("Enter a name.");
      if (p.members.some((m) => same(m, name))) return bad("That name's already in.");
      if (p.members.length >= MAX) return bad("The pool is full (8 people max).");
      p.members.push(name); p.seats.push(null);
    } else if (body.action === "remove") {
      if (!preDraw) return bad("Reset the draft to change who's in.");
      const m = Number(body.member);
      if (!(m >= 0 && m < p.members.length)) return bad("bad member");
      p.members.splice(m, 1); p.seats.splice(m, 1); p.paid = (p.paid || []).filter((x) => x !== m).map((x) => (x > m ? x - 1 : x));
    } else if (body.action === "unclaim") {
      const m = Number(body.member);
      if (!(m >= 0 && m < p.members.length)) return bad("bad member");
      p.seats[m] = null;
    } else if (body.action === "draw") {
      if (p.picks.length) return bad("The draft has started; reset it to redraw.");
      if (p.members.length < 2) return bad("Need at least 2 people to draw.");
      const order = p.members.map((_, i) => i);
      for (let i = order.length - 1; i > 0; i--) { const j = randInt(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
      p.order = order; p.drawnAt = Date.now();
    } else if (body.action === "pick") {
      if (!p.order) return bad("Draw the draft order first.");
      const n = p.picks.length + 1;
      if (n > totalPicks(p)) return bad("The draft is complete.");
      const onClock = ownerOfPick(p, n);
      if (mySeat !== onClock && !isAdmin) return bad(`It's ${p.members[onClock]}'s pick.`);
      const team = String(body.team || "").toUpperCase();
      const field = await playoffTeams(p.season);
      if (!field.length) return bad("The playoff field isn't set yet. The draft opens once the bracket is out in April.");
      if (!field.includes(team)) return bad("That team isn't in the playoffs.");
      if (p.picks.some((x) => x.team === team)) return bad("Already taken.");
      p.picks.push({ n, member: onClock, team, at: Date.now() });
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
    if (modified) return json(pub(p, dev));
  }
  return bad("Busy — try again.", 409);
};

export const config: Config = { path: ["/api/pool", "/api/pool/:id"], method: ["GET", "POST"] };
