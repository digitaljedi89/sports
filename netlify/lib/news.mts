// Hockey news collector: merges a few public feeds into one small list the app reads.
// We keep headline + a short summary + link back to the source (never full articles).

export type Item = { id: string; src: string; title: string; summary: string; url: string; img?: string; at: number; teams: string[]; kind: "news" | "rumor" | "move"; trade?: boolean };
export type Injury = { team: string; name: string; pos?: string; status: string; date: number; comment?: string; ret?: string };

const TEAMS: [string, RegExp][] = [
  ["ANA", /\b(Ducks|Anaheim)\b/], ["BOS", /\b(Bruins|Boston)\b/], ["BUF", /\b(Sabres|Buffalo)\b/], ["CGY", /\b(Flames|Calgary)\b/],
  ["CAR", /\b(Hurricanes|Carolina)\b/], ["CHI", /\b(Blackhawks|Chicago)\b/], ["COL", /\b(Avalanche|Colorado)\b/], ["CBJ", /\b(Blue Jackets|Columbus)\b/],
  ["DAL", /\b(Dallas|Dallas Stars)\b/], ["DET", /\b(Red Wings|Detroit)\b/], ["EDM", /\b(Oilers|Edmonton)\b/], ["FLA", /\b(Panthers|Florida Panthers)\b/],
  ["LAK", /\b(LA Kings|Los Angeles Kings|Kings)\b/], ["MIN", /\b(Minnesota|Wild(?! card| Card))\b/], ["MTL", /\b(Canadiens|Habs|Montreal|Montréal)\b/], ["NSH", /\b(Predators|Preds|Nashville)\b/],
  ["NJD", /\b(Devils|New Jersey)\b/], ["NYI", /\b(Islanders|Isles)\b/], ["NYR", /\b(Rangers)\b/], ["OTT", /\b(Senators|Sens|Ottawa)\b/],
  ["PHI", /\b(Flyers|Philadelphia)\b/], ["PIT", /\b(Penguins|Pittsburgh)\b/], ["SJS", /\b(Sharks|San Jose)\b/], ["SEA", /\b(Kraken|Seattle)\b/],
  ["STL", /\b(Blues|St\. Louis)\b/], ["TBL", /\b(Lightning|Tampa Bay|Tampa)\b/], ["TOR", /\b(Maple Leafs|Leafs|Toronto)\b/], ["UTA", /\b(Mammoth|Utah)\b/],
  ["VAN", /\b(Canucks|Vancouver)\b/], ["VGK", /\b(Golden Knights|Vegas)\b/], ["WSH", /\b(Capitals|Caps|Washington)\b/], ["WPG", /\b(Jets|Winnipeg)\b/],
];
const ESPN_ABBR: Record<string, string> = { NJ: "NJD", LA: "LAK", SJ: "SJS", TB: "TBL", UTAH: "UTA", WAS: "WSH", MON: "MTL", CLB: "CBJ", NAS: "NSH", VEG: "VGK" };
export const fixAbbr = (a: string) => ESPN_ABBR[a] || a;
export const teamsIn = (...texts: (string | undefined)[]) => { const t = texts.filter(Boolean).join(" \n "); return TEAMS.filter(([, re]) => re.test(t)).map(([a]) => a); };
const RUMOR = /\b(trade|traded|trading|rumou?rs?|shopping|on the block|interest(ed)? in|swap|dealt|deal for|trade deadline|hot seat|could be moved|asking price)\b/i;

const UA = { "user-agent": "Mozilla/5.0 (DarkMatterSports news reader; sports.darkmatterlabs.ca)", accept: "application/json, application/rss+xml, application/xml, text/xml, */*" };
async function get(url: string, type: "json" | "text") {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return type === "json" ? r.json() : r.text();
}
const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&apos;|&#039;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/\s+/g, " ").trim();
const clip = (s: string, n = 220) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "…" : s);
const hash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
const kindOf = (title: string, summary: string): Item["kind"] => (RUMOR.test(title) || /\b(make|making) (a|an|the) (\w+ )?moves?\b/i.test(title) || /\b(trade|traded|rumou?rs?|shopping|on the block|reportedly)\b/i.test(summary) ? "rumor" : "news");

function rss(xml: string, src: string): Item[] {
  const out: Item[] = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g)) {
    const it = m[0];
    const tag = (t: string) => { const x = it.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)); return x ? x[1] : ""; };
    const title = decode(tag("title")), url = decode(tag("link")) || (it.match(/<guid[^>]*>(https?:[^<]+)</) || [])[1] || "";
    if (!title || !url) continue;
    const summary = clip(decode(tag("description")));
    const img = (it.match(/<media:content[^>]+url="([^"]+)"/) || it.match(/<media:thumbnail[^>]+url="([^"]+)"/) || it.match(/<enclosure[^>]+url="([^"]+\.(?:jpe?g|png|webp)[^"]*)"/i) || it.match(/<img[^>]+src="([^"]+)"/) || [])[1];
    const at = Date.parse(decode(tag("pubDate")) || decode(tag("dc:date"))) || Date.now();
    const cats = [...it.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/g)].map((c) => decode(c[1])).join(" ");
    out.push({ id: hash(url), src, title, summary, url, img: img ? img.replace(/&amp;/g, "&") : undefined, at, teams: teamsIn(title, summary, cats), kind: kindOf(title, summary) });
  }
  return out;
}

type Source = { name: string; run: () => Promise<Item[]> };
export const SOURCES: Source[] = [
  { name: "ESPN", run: async () => {
    const d: any = await get("https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/news?limit=40", "json");
    return (d.articles || []).filter((a: any) => a.links?.web?.href && a.type !== "Preview").map((a: any) => {
      const cats = (a.categories || []).map((c: any) => c.description || "").join(" ");
      return { id: hash(a.links.web.href), src: "ESPN", title: a.headline, summary: clip(a.description || ""), url: a.links.web.href, img: a.images?.[0]?.url, at: Date.parse(a.published) || Date.now(), teams: teamsIn(a.headline, cats), kind: kindOf(a.headline, a.description || "") } as Item;
    });
  } },
  { name: "NHL.com", run: async () => {
    const d: any = await get("https://forge-dapi.d3.nhle.com/v2/content/en-us/stories?$limit=30", "json");
    return (d.items || []).filter((s: any) => s.slug).map((s: any) => {
      const url = `https://www.nhl.com/news/${s.slug}`, title = s.headline || s.title, summary = clip(decode(s.summary || ""));
      const tags = (s.tags || []).map((t: any) => t.title || "").join(" ");
      return { id: hash(url), src: "NHL.com", title, summary, url, img: s.thumbnail?.thumbnailUrl, at: Date.parse(s.contentDate) || Date.now(), teams: teamsIn(title, tags), kind: kindOf(title, summary) } as Item;
    });
  } },
  { name: "Daily Faceoff", run: async () => rss(await get("https://www.dailyfaceoff.com/feed", "text"), "Daily Faceoff") },
  { name: "Sportsnet", run: async () => rss(await get("https://www.sportsnet.ca/hockey/nhl/feed/", "text"), "Sportsnet") },
  { name: "Transactions", run: async () => {
    const d: any = await get("https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/transactions", "json");
    return (d.transactions || []).slice(0, 80).map((t: any) => {
      const team = fixAbbr(t.team?.abbreviation || ""), desc = String(t.description || "").trim();
      const teams = [...new Set([team, ...teamsIn(desc)].filter(Boolean))];
      const trade = /\b(trade|traded|acquired)\b/i.test(desc);
      return { id: "tx" + hash(t.date + desc + team), src: t.team?.displayName || "Transaction", title: desc, summary: "", url: "", at: Date.parse(t.date) || Date.now(), teams, kind: "move", trade } as Item;
    });
  } },
];

export async function injuries(): Promise<Injury[]> {
  const d: any = await get("https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/injuries", "json");
  const out: Injury[] = [];
  for (const t of d.injuries || []) for (const i of t.injuries || []) {
    const a = i.athlete || {};
    out.push({ team: fixAbbr(a.team?.abbreviation || ""), name: a.displayName || "", pos: a.position?.abbreviation, status: i.status || i.type?.description || "", date: Date.parse(i.date) || 0, comment: clip(i.shortComment || i.longComment || "", 200) || undefined, ret: i.details?.returnDate || undefined });
  }
  return out.filter((x) => x.team && x.name);
}

// NHL hockey only: a story has to name an NHL team or be clearly about the NHL (no PWHL, other sports, TV polls…)
const HOCKEY = /\b(NHL|hockey|Stanley Cup|goalie|goaltender|defen[cs]eman|power play|hat trick|AHL|trade deadline|Hart Trophy|Vezina|Norris|Selke|Calder|4 Nations|Olympic)\b/i;
const NOT_NHL = /\b(PWHL|NCAA|CHL|OHL|WHL|QMJHL|NFL|NBA|MLB|MLS|WNBA|CFL|soccer|basketball|baseball|football|Ted Lasso|TV shows?)\b/i;
export const isHockey = (it: Item) => it.kind === "move" || (!NOT_NHL.test(it.title) && (it.teams.length > 0 || HOCKEY.test(it.title + " " + it.summary)));

export function merge(items: Item[]): Item[] {
  const seen = new Set<string>(), out: Item[] = [];
  for (const it of items.filter(isHockey).sort((a, b) => b.at - a.at)) {
    const k = it.kind === "move" ? it.id : it.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);
    if (seen.has(k) || seen.has(it.id)) continue;
    seen.add(k); seen.add(it.id); out.push(it);
  }
  const moves = out.filter((i) => i.kind === "move").slice(0, 80);
  const news = out.filter((i) => i.kind !== "move" && i.at > Date.now() - 10 * 864e5).slice(0, 160);
  return [...news, ...moves].sort((a, b) => b.at - a.at);
}
