import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { allDevices, push } from "../lib/push.mts";
import { Injury, Item, SOURCES, injuries, merge } from "../lib/news.mts";

// Every 5 minutes: pull the news feeds, merge them into one list, and buzz people when their team makes a trade or signing.
type Feed = { updated: number; items: Item[]; injuries: Injury[]; injAt: number; sources: Record<string, string> };
const store = () => getStore({ name: "news", consistency: "strong" });

export default async () => {
  const s = store();
  const prev = ((await s.get("feed", { type: "json" })) as Feed | null) || { updated: 0, items: [], injuries: [], injAt: 0, sources: {} };
  const sources: Record<string, string> = {};
  const got = await Promise.all(SOURCES.map(async (src) => {
    try { const r = await src.run(); sources[src.name] = `ok ${r.length}`; return r; }
    catch (e: any) {
      sources[src.name] = "error: " + String(e?.message || e).slice(0, 80);
      return prev.items.filter((i) => (src.name === "Transactions" ? i.kind === "move" : i.src === src.name || (src.name === "Winnipeg Free Press" && i.src === "Free Press")));
    }
  }));
  let inj = prev.injuries, injAt = prev.injAt;
  if (Date.now() - injAt > 30 * 60e3) {
    try { inj = await injuries(); injAt = Date.now(); sources.Injuries = `ok ${inj.length}`; } catch (e: any) { sources.Injuries = "error: " + String(e?.message || e).slice(0, 80); }
  } else sources.Injuries = prev.sources?.Injuries || "cached";

  const items = merge(got.flat());
  await s.setJSON("feed", { updated: Date.now(), items, injuries: inj, injAt, sources } satisfies Feed);

  // alerts: official trades and signings for teams people follow (first run just records what's already out there)
  const seen = new Set(((await s.get("seen", { type: "json" })) as string[] | null) || []);
  const first = seen.size === 0;
  const fresh = items.filter((i) => i.kind === "move" && !seen.has(i.id) && (i.trade || /\b(signed|extension)\b/i.test(i.title)) && Date.now() - i.at < 3 * 864e5);
  items.filter((i) => i.kind === "move").forEach((i) => seen.add(i.id));
  await s.setJSON("seen", [...seen].slice(-600));
  if (first || !fresh.length) return;
  const devices = await allDevices();
  const jobs: Promise<unknown>[] = [];
  for (const it of fresh.slice(0, 6)) for (const d of devices) {
    if (d.prefs?.trades === false || !it.teams.some((t) => d.nhl.includes(t))) continue;
    jobs.push(push(d, { title: `${it.trade ? "🔄 TRADE" : "✍️ Signing"} · ${it.src}`, body: it.title, tag: `move-${it.id}`, url: "/#news/moves" }));
  }
  await Promise.all(jobs);
};

export const config: Config = { schedule: "*/5 * * * *" };
