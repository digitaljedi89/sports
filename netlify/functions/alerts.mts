import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { allDevices, push, type Device } from "../lib/push.mts";

// Runs every minute. Cheap exit when nobody's team is playing soon.
type GameState = { st: string; goals: number; close?: boolean };
type State = { nextCheck: number; games: Record<string, GameState>; series: Record<string, number>; day?: string };

const LIVE = new Set(["LIVE", "CRIT"]);
const DONE = new Set(["OFF", "FINAL"]);
const ord = (n: number) => (n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : "OT");

export default async (req: Request) => {
  const st = getStore({ name: "alerts", consistency: "strong" });
  const state: State = ((await st.get("state", { type: "json" })) as State) || { nextCheck: 0, games: {}, series: {} };
  const now = Date.now();
  if (now < state.nextCheck) return;

  const devices = await allDevices();
  if (!devices.length) { state.nextCheck = now + 15 * 60e3; await st.setJSON("state", state); return; }

  const followed = new Set(devices.flatMap((d) => d.nhl));
  let data: any;
  try { data = await (await fetch("https://api-web.nhle.com/v1/score/now")).json(); } catch { return; }
  const games: any[] = (data.games || []).filter((g: any) => followed.has(g.awayTeam.abbrev) || followed.has(g.homeTeam.abbrev));

  const jobs: Promise<unknown>[] = [];
  const send = (g: any, kind: keyof Device["prefs"], build: (d: Device) => Record<string, unknown>) => {
    for (const d of devices) {
      if (!d.prefs?.[kind]) continue;
      if (!d.nhl.includes(g.awayTeam.abbrev) && !d.nhl.includes(g.homeTeam.abbrev)) continue;
      jobs.push(push(d, { url: `/#game/nhl/${g.id}`, ...build(d) }));
    }
  };
  const line = (g: any, a = g.awayTeam.score ?? 0, h = g.homeTeam.score ?? 0) => `${g.awayTeam.abbrev} ${a} – ${h} ${g.homeTeam.abbrev}`;

  let soonest = Infinity;
  for (const g of games) {
    const id = String(g.id);
    const goals: any[] = g.goals || [];
    const prev = state.games[id];
    if (!prev) {
      state.games[id] = { st: g.gameState, goals: goals.length };
      if (LIVE.has(g.gameState)) soonest = now;
      else if (!DONE.has(g.gameState)) soonest = Math.min(soonest, Date.parse(g.startTimeUTC));
      continue;
    }

    if (!LIVE.has(prev.st) && !DONE.has(prev.st) && LIVE.has(g.gameState)) {
      send(g, "start", () => ({ title: `Puck drop · ${g.awayTeam.name.default} at ${g.homeTeam.name.default}`, body: g.venue?.default || "Game on.", tag: `start-${id}` }));
    }
    for (const goal of goals.slice(prev.goals)) {
      const team = goal.teamAbbrev?.default ?? goal.teamAbbrev;
      const club = team === g.awayTeam.abbrev ? g.awayTeam.name.default : g.homeTeam.name.default;
      const assists = (goal.assists || []).map((a: any) => a.name?.default).filter(Boolean).join(", ");
      const tags = [goal.strength === "pp" ? "PPG" : goal.strength === "sh" ? "SHG" : "", goal.goalModifier === "empty-net" ? "EN" : ""].filter(Boolean).join(" ");
      send(g, "goals", (d) => ({
        title: d.nhl.includes(team) ? `🚨 ${club.toUpperCase()} GOAL${tags ? " · " + tags : ""}` : `${club} goal${tags ? " · " + tags : ""}`,
        body: `${goal.name?.default}${assists ? ` (${assists})` : " (unassisted)"}\n${line(g, goal.awayScore, goal.homeScore)} · ${ord(goal.period)} ${goal.timeInPeriod}`,
        tag: `goal-${id}-${goal.awayScore}-${goal.homeScore}`,
      }));
    }
    const pd = g.periodDescriptor || {};
    const secs = g.clock?.secondsRemaining ?? 9999;
    const diff = Math.abs((g.awayTeam.score ?? 0) - (g.homeTeam.score ?? 0));
    if (!prev.close && LIVE.has(g.gameState) && pd.number === 3 && secs <= 300 && !g.clock?.inIntermission && diff <= 1) {
      prev.close = true;
      const mm = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
      send(g, "close", () => ({ title: diff ? "One-goal game, late" : "Tied up, late", body: `${line(g)} · ${mm} left in the 3rd`, tag: `close-${id}` }));
    }
    if (!DONE.has(prev.st) && DONE.has(g.gameState)) {
      const a = g.awayTeam, h = g.homeTeam, win = (a.score ?? 0) > (h.score ?? 0) ? a : h;
      const suffix = g.gameOutcome?.lastPeriodType === "OT" ? " (OT)" : g.gameOutcome?.lastPeriodType === "SO" ? " (SO)" : "";
      send(g, "final", (d) => ({ title: d.nhl.includes(win.abbrev) ? `✅ ${win.name.default} win${suffix}` : `Final${suffix}`, body: `${a.name.default} ${a.score}, ${h.name.default} ${h.score}`, tag: `final-${id}` }));
    }
    prev.st = g.gameState; prev.goals = goals.length;
    if (LIVE.has(g.gameState)) soonest = now;
    else if (!DONE.has(g.gameState)) soonest = Math.min(soonest, Date.parse(g.startTimeUTC));
  }

  // pool: series results during the playoffs (April–June)
  const m = new Date().getUTCMonth();
  if (m >= 3 && m <= 5 && devices.some((d) => d.nick && d.prefs?.pool)) {
    try { await poolAlerts(state, devices, jobs); } catch (e) { console.log("pool alerts", e); }
    soonest = Math.min(soonest, now + 10 * 60e3);
  }

  // forget games from previous days
  const ids = new Set((data.games || []).map((g: any) => String(g.id)));
  for (const k of Object.keys(state.games)) if (!ids.has(k)) delete state.games[k];

  state.nextCheck = soonest === Infinity ? now + 20 * 60e3 : Math.max(now, soonest - 10 * 60e3);
  await Promise.allSettled(jobs);
  await st.setJSON("state", state);
};

async function poolAlerts(state: State, devices: Device[], jobs: Promise<unknown>[]) {
  const year = new Date().getUTCFullYear();
  const pools = getStore({ name: "pools", consistency: "strong" });
  const { blobs } = await pools.list();
  const live = (await Promise.all(blobs.map((b) => pools.get(b.key, { type: "json" })))).filter((p: any) => p && !p.demo && p.season === year && p.picks?.length) as any[];
  if (!live.length) return;
  const br = await (await fetch(`https://api-web.nhle.com/v1/playoff-bracket/${year}`)).json();
  for (const s of br.series || []) {
    if (!s.winningTeamId || state.series[`${year}-${s.seriesLetter}`]) continue;
    state.series[`${year}-${s.seriesLetter}`] = s.winningTeamId;
    const win = s.topSeedTeam.id === s.winningTeamId ? s.topSeedTeam : s.bottomSeedTeam;
    const lose = win === s.topSeedTeam ? s.bottomSeedTeam : s.topSeedTeam;
    for (const p of live) {
      const owner = (abbr: string) => { const pk = p.picks.find((x: any) => x.team === abbr); return pk ? p.members[pk.member] : null; };
      const wo = owner(win.abbrev), lo = owner(lose.abbrev);
      const cup = s.playoffRound === 4;
      for (const d of devices) {
        if (!d.nick || !d.prefs?.pool) continue;
        const me = d.nick.toLowerCase();
        let title = "", body = "";
        if (wo && wo.toLowerCase() === me) { title = cup ? `🏆 ${win.commonName.default} win the Cup — you win ${p.name}!` : `🎉 Your ${win.commonName.default} advance`; body = `${win.commonName.default} beat ${lo ? lo + "'s " : ""}${lose.commonName.default} ${Math.max(s.topSeedWins, s.bottomSeedWins)}–${Math.min(s.topSeedWins, s.bottomSeedWins)}`; }
        else if (lo && lo.toLowerCase() === me) { title = `💀 Your ${lose.commonName.default} are out`; body = `Eliminated by ${wo ? wo + "'s " : ""}${win.commonName.default}`; }
        else continue;
        jobs.push(push(d, { title, body, tag: `pool-${p.id}-${s.seriesLetter}`, url: `/#pool/${p.id}` }));
      }
    }
  }
}

export const config: Config = { schedule: "* * * * *" };
