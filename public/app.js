/* Dark Matter Sports — NHL scores, alerts, chat and the playoff pool. */
(() => {
'use strict';

/* ============ tiny helpers ============ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const buzz = (ms = 8) => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} };
const isMobile = () => innerWidth < 700;
const store = {
  get(k, d) { try { const v = localStorage.getItem('dms.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('dms.' + k, JSON.stringify(v)); } catch (e) {} },
};
const dkey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const hockeyToday = () => { const d = new Date(); d.setHours(d.getHours() - 5); return dkey(d); };
const timeStr = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const dayStr = (iso, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => new Date(iso).toLocaleDateString(undefined, opts);
const DOW = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/* ============ team data ============ */
const NHL_COLORS = { ANA: '#F47A38', BOS: '#FFB81C', BUF: '#2F64C4', CGY: '#D2001C', CAR: '#CE1126', CHI: '#CF0A2C', COL: '#8A2B4F', CBJ: '#2D5BAA', DAL: '#00A651', DET: '#CE1126', EDM: '#FF4C00', FLA: '#C8102E', LAK: '#A2AAAD', MIN: '#2E7D4F', MTL: '#AF1E2D', NSH: '#FFB81C', NJD: '#CE1126', NYI: '#00539B', NYR: '#1E5AD2', OTT: '#DA1A32', PHI: '#F74902', PIT: '#FCB514', SJS: '#00A3AD', SEA: '#68A2B9', STL: '#2C5DB8', TBL: '#2056B5', TOR: '#2A5CC4', UTA: '#6CACE4', VAN: '#1D4FA0', VGK: '#B4975A', WSH: '#D3203A', WPG: '#1F6FC5' };
const nhlLogo = (a) => `https://assets.nhle.com/logos/nhl/svg/${a}_dark.svg`;
const nhlColor = (a) => NHL_COLORS[a] || '#555';
const NHL_ALT = { ANA: '#B9975B', BOS: '#E5E5E5', BUF: '#FCB514', CGY: '#F1BE48', CAR: '#A2AAAD', CHI: '#FFD100', COL: '#6CACE4', CBJ: '#CE1126', DAL: '#A5ACAF', DET: '#E5E5E5', EDM: '#2D5BAA', FLA: '#B9975B', LAK: '#E5E5E5', MIN: '#EAAA00', MTL: '#2D5BAA', NSH: '#2D5BAA', NJD: '#E5E5E5', NYI: '#F47D30', NYR: '#CE1126', OTT: '#C69214', PHI: '#E5E5E5', PIT: '#E5E5E5', SJS: '#EA7200', SEA: '#E9072B', STL: '#FCB514', TBL: '#E5E5E5', TOR: '#E5E5E5', UTA: '#E5E5E5', VAN: '#00843D', VGK: '#B4B4B4', WSH: '#2D5BAA', WPG: '#AC162C' };
const rgb = (hx) => { const n = parseInt(hx.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const colorDist = (x, y) => { const [a, b, c] = rgb(x), [d, e, f] = rgb(y); return Math.hypot(a - d, b - e, c - f); };
/** colours for a matchup that are guaranteed to look different (e.g. OTT vs CAR are both red) */
function gameColors(away, home) {
  const ch = nhlColor(home); let ca = nhlColor(away);
  if (colorDist(ca, ch) < 130) {
    const alt = NHL_ALT[away];
    ca = alt && colorDist(alt, ch) >= 130 ? alt : '#E5E5E5';
  }
  return [ca, ch];
}
const NHL = { teams: [], byAbbr: {} }; // filled from standings

/* ============ state ============ */
const ME = Object.assign({ group: '', nick: '', nhl: [], cfl: [], alerts: { goals: true, start: true, final: true, close: true, pool: true }, deviceId: '', subscribed: false, onboarded: false }, store.get('me', {}));
ME.cfl = []; // CFL removed
ME.alerts = Object.assign({ goals: true, start: true, final: true, close: true, pool: true, chat: true, trades: true }, ME.alerts || {});
if (!ME.deviceId) ME.deviceId = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const saveMe = () => { store.set('me', ME); queueSubSync(); queueProfile(); };
const S = {
  tab: 'scores', league: 'nhl', date: hockeyToday(),
  standView: store.get('standView', 'div'), page: null, poll: null,
  prevScores: {}, scoreCache: {},
};

/* ============ network ============ */
const memo = new Map();
async function api(path, { ttl = 0, method = 'GET', body } = {}) {
  const key = method + path;
  if (method === 'GET' && ttl) { const m = memo.get(key); if (m && Date.now() - m.t < ttl) return m.v; }
  const auth = path.startsWith('/api/nhl') ? {} : { authorization: 'Bearer ' + (await accessToken()) };
  const r = await fetch(path, { method, headers: { 'x-device': ME.deviceId, ...auth, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch (e) {}
  if (r.status === 401 && !$('.ob') && booted) { onboarding(0); }
  if (!r.ok) { const err = new Error((data && data.error) || `Request failed (${r.status})`); err.status = r.status; throw err; }
  if (method === 'GET') memo.set(key, { t: Date.now(), v: data });
  return data;
}

/* ============ account (Supabase sign-in) ============ */
const SB_URL = 'https://sfiebsfnhchgvheijrrn.supabase.co';
const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNmaWVic2ZuaGNoZ3ZoZWlqcnJuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIzMzU0MzMsImV4cCI6MjEwNzkxMTQzM30.Igt9hetGj_L9f1ePXeR0rqW9mNI9k8NT44e5-3-UGM8';
const AUTH = { sb: null, session: null, admin: store.get('isAdmin', false), recovering: false };
let booted = false;
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }); }
let sbLoading = null;
function sbClient() {
  if (AUTH.sb) return Promise.resolve(AUTH.sb);
  return sbLoading || (sbLoading = (async () => {
    if (!window.supabase) await loadScript('/vendor/supabase-2.119.2.js');
    const sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'dms.auth' } });
    sb.auth.onAuthStateChange((ev, session) => { AUTH.session = session; if (ev === 'PASSWORD_RECOVERY') { AUTH.recovering = true; setTimeout(() => passwordSheet(true), 500); } });
    const { data } = await sb.auth.getSession(); AUTH.session = data.session;
    AUTH.sb = sb; return sb;
  })().catch((e) => { sbLoading = null; throw e; }));
}
async function accessToken() { try { const sb = await sbClient(); const { data } = await sb.auth.getSession(); AUTH.session = data.session; return (data.session && data.session.access_token) || ''; } catch (e) { return ''; } }
const myId = () => (AUTH.session && AUTH.session.user.id) || ME.deviceId;
const myEmail = () => (AUTH.session && AUTH.session.user.email) || '';
const isPoolAdmin = () => !!AUTH.admin || !!store.get('adminKey', null);
async function refreshWho() { try { const d = await api('/api/me'); AUTH.admin = !!d.admin; store.set('isAdmin', AUTH.admin); } catch (e) {} }
async function fetchProfile() {
  const sb = await sbClient(); if (!AUTH.session) return null;
  const { data } = await sb.from('sports_profiles').select('nick,nhl,alerts').eq('id', AUTH.session.user.id).maybeSingle();
  return data || null;
}
function applyProfile(d) {
  if (!d) return false;
  const before = JSON.stringify([ME.nick, ME.nhl, ME.alerts]);
  if (d.nick) ME.nick = d.nick;
  if (Array.isArray(d.nhl)) ME.nhl = d.nhl;
  if (d.alerts) ME.alerts = Object.assign({}, ME.alerts, d.alerts);
  store.set('me', ME);
  return before !== JSON.stringify([ME.nick, ME.nhl, ME.alerts]);
}
let profT, profDirty = false;
function queueProfile() { profDirty = true; clearTimeout(profT); profT = setTimeout(saveProfile, 700); }
async function saveProfile() {
  clearTimeout(profT); profDirty = false;
  if (!AUTH.session || !ME.nick) return true;
  try {
    const { error } = await AUTH.sb.from('sports_profiles').upsert({ id: AUTH.session.user.id, nick: ME.nick, nhl: ME.nhl, alerts: ME.alerts, updated_at: new Date().toISOString() });
    if (error) { toast(/duplicate|unique/i.test(error.message) ? `Someone already goes by “${ME.nick}”` : 'Couldn’t save your settings: ' + error.message); return false; }
  } catch (e) { return false; }
  return true;
}
async function nickTaken(nick) {
  const sb = await sbClient();
  const { data } = await sb.from('sports_profiles').select('id').ilike('nick', nick.replace(/[%_\\]/g, '\\$&')).limit(1);
  return !!(data && data.length && (!AUTH.session || data[0].id !== AUTH.session.user.id));
}
function passwordSheet(recovery) {
  sheet(`<h3>${recovery ? 'Set a new password' : 'Change password'}</h3><p>${recovery ? 'You’re signed in from the reset link. Pick a new password.' : 'At least 6 characters.'}</p>
    <form id="pwForm"><input type="email" autocomplete="username" value="${esc(myEmail())}" style="display:none"><input class="field" id="pwNew" type="password" autocomplete="new-password" minlength="6" placeholder="New password"><button class="btn block" style="margin-top:12px">Save password</button></form>`, (sh) => {
    $('#pwForm', sh).onsubmit = async (e) => {
      e.preventDefault(); const pw = $('#pwNew', sh).value;
      if (pw.length < 6) return toast('At least 6 characters');
      const { error } = await AUTH.sb.auth.updateUser({ password: pw });
      if (error) return toast(error.message);
      closeSheet(); toast('Password saved'); AUTH.recovering = false;
      if (!ME.onboarded) onboarding(ME.nhl.length ? 2 : 1); else if ($('.ob')) $('.ob').remove();
    };
  });
}
async function signOut() {
  try { await AUTH.sb.auth.signOut(); } catch (e) {}
  AUTH.session = null; AUTH.admin = false; store.set('isAdmin', false); store.set('adminKey', null);
  ME.onboarded = false; ME.nick = ''; store.set('me', ME);
  if (CHAT.ch) { try { CHAT.sb.removeChannel(CHAT.ch); } catch (e) {} } CHAT.sb = null; CHAT.ch = null; CHAT.ready = false; CHAT.msgs = {};
  onboarding(0);
}

async function loadNhlTeams() {
  if (NHL.teams.length && S.standings) return;
  const cached = store.get('nhlTeams');
  if (!NHL.teams.length && cached && Date.now() - cached.t < 864e5 * 3) setNhlTeams(cached.v);
  try {
    const d = await api('/api/nhl/v1/standings/now', { ttl: 3e5 });
    S.standings = d.standings || [];
    const teams = S.standings.map((t) => ({ abbr: t.teamAbbrev.default, name: t.teamName.default, common: (t.teamCommonName || t.teamName).default, place: (t.placeName || {}).default || '', conf: t.conferenceName, div: t.divisionName }));
    if (teams.length) { setNhlTeams(teams); store.set('nhlTeams', { t: Date.now(), v: teams }); }
    computeRecs();
  } catch (e) { if (!NHL.teams.length) throw e; }
}
function setNhlTeams(list) { NHL.teams = list.slice().sort((a, b) => a.name.localeCompare(b.name)); NHL.byAbbr = Object.fromEntries(NHL.teams.map((t) => [t.abbr, t])); }

/* ============ status text ============ */
const LIVE = new Set(['LIVE', 'CRIT']);
const DONE = new Set(['OFF', 'FINAL']);
function periodLabel(pd) {
  if (!pd) return '';
  if (pd.periodType === 'SO') return 'SO';
  if (pd.periodType === 'OT') { const n = pd.number - (pd.maxRegulationPeriods || 3); return n > 1 ? `${n}OT` : 'OT'; }
  return ['', '1st', '2nd', '3rd'][pd.number] || `P${pd.number}`;
}
function nhlStatus(g) {
  if (LIVE.has(g.gameState)) {
    const c = g.clock || {};
    if (c.inIntermission) return { live: true, text: `INT · ${periodLabel(g.periodDescriptor)}` };
    if (g.periodDescriptor && g.periodDescriptor.periodType === 'SO') return { live: true, text: 'Shootout' };
    return { live: true, text: `${periodLabel(g.periodDescriptor)} · ${c.timeRemaining || ''}` };
  }
  if (DONE.has(g.gameState)) { const lp = (g.gameOutcome || {}).lastPeriodType; return { done: true, text: lp === 'OT' ? 'Final/OT' : lp === 'SO' ? 'Final/SO' : 'Final' }; }
  if (g.gameScheduleState === 'PPD') return { text: 'Postponed' };
  return { pre: true, text: timeStr(g.startTimeUTC) };
}
/* ============ toast & sheet ============ */
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600); }
function sheet(html, onMount) {
  const sh = $('#sheet'); sh.innerHTML = '<div class="grab"></div>' + html;
  $('#scrim').classList.add('on'); requestAnimationFrame(() => sh.classList.add('on')); buzz(6);
  onMount && onMount(sh);
  return sh;
}
function closeSheet() { $('#sheet').classList.remove('on'); $('#scrim').classList.remove('on'); }

/* ============ segmented control ============ */
function segHTML(id, opts, val, wide) { return `<div class="seg${wide ? ' wide' : ''}" data-seg="${id}"><i></i>${opts.map(([v, l]) => `<button data-v="${v}" class="${v === val ? 'on' : ''}">${l}</button>`).join('')}</div>`; }
function placeSegs(root = document) {
  $$('.seg', root).forEach((s) => { const b = $('button.on', s) || $('button', s), i = $('i', s); if (!b) return; i.style.left = b.offsetLeft + 'px'; i.style.width = b.offsetWidth + 'px'; });
}

/* ============ router ============ */
function route() {
  closeSheet();
  const h = location.hash.slice(1);
  const [a, b, c] = h.split('/');
  if (a === 'admin') { history.replaceState(null, '', '#pool'); setTimeout(adminSheet, 300); return showTab('pool'); }
  if (a === 'game' && b && c) return openGame(b, c);
  closePage();
  const tab = ['scores', 'news', 'standings', 'pool', 'chat', 'you'].includes(a) ? a : 'scores';
  if (a === 'news' && b) S.newsSeg = b;
  S.poolId = a === 'pool' ? b || null : null;
  if (a === 'chat') CHAT.room = b || CHAT.room || 'general';
  showTab(tab);
}
function go(h) { if (location.hash !== '#' + h) location.hash = h; else route(); }

function showTab(tab) {
  const changed = tab !== S.tab || !$('.view');
  S.tab = tab;
  $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
  document.body.classList.toggle('in-chat', tab === 'chat');
  const v = $('#view');
  if (changed) { v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter'); v.scrollTop = 0; }
  render();
}
function render() {
  const v = $('#view');
  if (S.tab === 'scores') renderScores(v);
  else if (S.tab === 'news') renderNews(v);
  else if (S.tab === 'standings') renderStandings(v);
  else if (S.tab === 'pool') renderPool(v);
  else if (S.tab === 'chat') renderChat(v);
  else renderYou(v);
}

/* ============ SCORES ============ */
function renderScores(v) {
  v.innerHTML = `<div class="wrap">
    <div class="head"><div><div class="sub">${new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase()}</div><h1>Scores</h1></div></div>
    <div id="heroes" class="heroes"></div>
    <div id="sc-body"></div></div>`;
  placeSegs(v);
  renderDates(); loadNhlDay(true);
  renderHeroes();
}

function renderDates() {
  const box = document.createElement('div'); box.className = 'dates'; box.id = 'dates';
  const today = hockeyToday(), sel = S.date;
  for (let i = -10; i <= 14; i++) {
    const d = addDays(fromKey(today), i), k = dkey(d);
    box.insertAdjacentHTML('beforeend', `<button data-date="${k}" class="${k === sel ? 'on' : ''} ${k === today ? 'today' : ''}"><span class="fd"></span><small>${i === 0 ? 'TODAY' : DOW[d.getDay()]}</small><b>${d.getDate()}</b><em>${d.getDate() === 1 || i === -10 ? d.toLocaleDateString(undefined, { month: 'short' }).toUpperCase() : ''}</em></button>`);
  }
  const body = $('#sc-body'); body.before(box);
  requestAnimationFrame(() => { const on = $('button.on', box); if (on) box.scrollLeft = on.offsetLeft - box.clientWidth / 2 + on.offsetWidth / 2; });
  markGameDays();
}
/** a coloured dot above each day one of your teams plays */
async function markGameDays() {
  if (!ME.nhl.length) return;
  const days = {};
  await Promise.all(ME.nhl.map(async (abbr) => {
    try { for (const g of await teamSchedule(abbr)) { const k = g.gameDate || dkey(new Date(g.startTimeUTC)); (days[k] = days[k] || []).push(abbr); } } catch (e) {}
  }));
  $$('#dates button[data-date]').forEach((b) => {
    const teams = days[b.dataset.date] || [];
    $('.fd', b).innerHTML = teams.slice(0, 3).map((a) => `<i style="background:${nhlColor(a)}" title="${a}"></i>`).join('');
  });
}
function setDate(k, dir) {
  if (k === S.date) return;
  S.date = k; buzz(5);
  $$('#dates button').forEach((b) => b.classList.toggle('on', b.dataset.date === k));
  const on = $('#dates button.on'); if (on) on.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  const body = $('#sc-body');
  if (body && dir) body.animate([{ opacity: 0, transform: `translateX(${dir * 40}px)` }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.32,.72,0,1)' });
  loadNhlDay(true);
}

async function loadNhlDay(first) {
  const body = $('#sc-body'); if (!body) return;
  const date = S.date;
  if (first && !S.scoreCache[date]) body.innerHTML = '<div class="games">' + '<div class="skel"></div>'.repeat(4) + '</div>';
  else if (first) drawNhlDay(S.scoreCache[date]);
  try {
    const d = await api(`/api/nhl/v1/score/${date}`);
    S.scoreCache[date] = d;
    if (S.tab === 'scores' && S.league === 'nhl' && S.date === date) drawNhlDay(d);
    if (date === hockeyToday()) renderHeroes();
  } catch (e) { if (first && !S.scoreCache[date]) body.innerHTML = `<div class="empty"><div class="big">📡</div>Couldn't reach the scores feed.<br><small>${esc(e.message)}</small></div>`; }
}
function gameCard(g) {
  const st = nhlStatus(g), a = g.awayTeam, h = g.homeTeam;
  const fav = ME.nhl.find((t) => t === a.abbrev || t === h.abbrev);
  const showScore = !st.pre;
  const aw = st.done && a.score < h.score, hw = st.done && h.score < a.score;
  const name = (t) => (NHL.byAbbr[t.abbrev] || {}).common || (t.name && t.name.default) || t.abbrev;
  const rec = (t) => (S.recs && S.recs[t.abbrev]) ? `<small>${S.recs[t.abbrev]}</small>` : '';
  const series = g.seriesStatus ? `<div style="font-size:11px;color:var(--dim);margin-top:2px">${esc(g.seriesStatus.seriesAbbrev || '')} · ${esc(g.seriesStatus.gameNumberOfSeries ? 'Gm ' + g.seriesStatus.gameNumberOfSeries : '')}</div>` : '';
  return `<div class="game ${fav ? 'fav' : ''}" style="--c:${nhlColor(fav || '')}" data-game="nhl/${g.id}">
    <div class="rows">
      <div class="trow ${aw ? 'lose' : ''}"><img src="${nhlLogo(a.abbrev)}" alt="" loading="lazy"><span class="nm">${esc(name(a))}${showScore ? '' : rec(a)}</span>${showScore ? `<span class="s" data-s="${g.id}-a">${a.score ?? 0}</span>` : ''}</div>
      <div class="trow ${hw ? 'lose' : ''}"><img src="${nhlLogo(h.abbrev)}" alt="" loading="lazy"><span class="nm">${esc(name(h))}${showScore ? '' : rec(h)}</span>${showScore ? `<span class="s" data-s="${g.id}-h">${h.score ?? 0}</span>` : ''}</div>
    </div>
    <div class="meta">${st.live ? `<span class="live"><span class="livedot"></span>LIVE</span><b>${esc(st.text)}</b>` : st.pre ? `<b>${esc(st.text)}</b>${esc(tvLine(g))}` : `<b>${esc(st.text)}</b>${showScore ? `${a.sog != null ? `SOG ${a.sog}–${h.sog}` : ''}` : ''}`}${series}</div>
  </div>`;
}
const tvLine = (g) => { const ca = (g.tvBroadcasts || []).filter((b) => b.countryCode === 'CA').map((b) => b.network); return ca.slice(0, 2).join(' · '); };
function drawNhlDay(d) {
  const body = $('#sc-body'); if (!body) return;
  const games = (d.games || []).slice();
  if (!games.length) { body.innerHTML = `<div class="empty"><div class="big">🏒</div>No NHL games ${S.date === hockeyToday() ? 'today' : 'on ' + fromKey(S.date).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}.</div>`; return; }
  const favFirst = (x) => (ME.nhl.includes(x.awayTeam.abbrev) || ME.nhl.includes(x.homeTeam.abbrev) ? 0 : 1);
  const live = games.filter((g) => LIVE.has(g.gameState)).sort((a, b) => favFirst(a) - favFirst(b));
  const up = games.filter((g) => !LIVE.has(g.gameState) && !DONE.has(g.gameState)).sort((a, b) => favFirst(a) - favFirst(b) || Date.parse(a.startTimeUTC) - Date.parse(b.startTimeUTC));
  const fin = games.filter((g) => DONE.has(g.gameState)).sort((a, b) => favFirst(a) - favFirst(b));
  const sec = (t, list) => list.length ? `<div class="sect"><span>${t}</span><span>${list.length}</span></div><div class="games">${list.map(gameCard).join('')}</div>` : '';
  body.innerHTML = sec('Live', live) + sec('Upcoming', up) + sec('Final', fin);
  bumpScores(games.map((g) => [g.id, g.awayTeam.score, g.homeTeam.score, g.awayTeam.abbrev, g.homeTeam.abbrev]));
}
function bumpScores(rows) {
  for (const [id, a, h, aa, ha] of rows) {
    const k = String(id), prev = S.prevScores[k], now = `${a ?? 0}-${h ?? 0}`;
    if (prev && prev !== now) {
      const [pa, ph] = prev.split('-').map(Number);
      if ((a ?? 0) !== pa) $$(`[data-s="${k}-a"]`).forEach((el) => el.classList.add('bump'));
      if ((h ?? 0) !== ph) $$(`[data-s="${k}-h"]`).forEach((el) => el.classList.add('bump'));
      if (ME.nhl.includes(aa) || ME.nhl.includes(ha)) { $$(`[data-game="nhl/${k}"]`).forEach((el) => el.classList.add('flash')); buzz([20, 40, 20]); }
    }
    S.prevScores[k] = now;
  }
}

/* --- hero cards for your teams --- */
const schedCache = {};
async function teamSchedule(abbr) {
  const c = schedCache[abbr];
  if (c && Date.now() - c.t < 3e5) return c.v;
  const d = await api(`/api/nhl/v1/club-schedule-season/${abbr}/now`);
  schedCache[abbr] = { t: Date.now(), v: d.games || [] };
  return d.games || [];
}
async function renderHeroes() {
  const box = $('#heroes'); if (!box) return;
  if (!ME.nhl.length) { box.innerHTML = ''; box.style.display = 'none'; return; }
  box.style.display = '';
  const today = S.scoreCache[hockeyToday()];
  const cards = await Promise.all(ME.nhl.map(async (abbr) => {
    let g = today && (today.games || []).find((x) => x.awayTeam.abbrev === abbr || x.homeTeam.abbrev === abbr);
    let last = null;
    try {
      const sched = await teamSchedule(abbr);
      const past = sched.filter((x) => DONE.has(x.gameState)); last = past[past.length - 1];
      if (!g) g = sched.find((x) => !DONE.has(x.gameState)) || last;
    } catch (e) {}
    return g ? heroCard(abbr, g, last) : '';
  }));
  if (!$('#heroes')) return;
  box.innerHTML = cards.join('');
  bumpScores([]);
}
function heroCard(abbr, g, last) {
  const st = nhlStatus(g), a = g.awayTeam, h = g.homeTeam, t = NHL.byAbbr[abbr] || { common: abbr };
  const when = st.pre ? (dkey(new Date(g.startTimeUTC)) === dkey(new Date()) ? 'Tonight' : dayStr(g.startTimeUTC)) : '';
  const lastLine = last && last.id !== g.id ? (() => { const us = last.awayTeam.abbrev === abbr ? last.awayTeam : last.homeTeam, them = us === last.awayTeam ? last.homeTeam : last.awayTeam; const w = us.score > them.score; return `Last: ${w ? 'W' : 'L'} ${us.score}–${them.score} ${us === last.awayTeam ? '@' : 'vs'} ${them.abbrev}`; })() : '';
  return `<div class="hero" style="--c:${nhlColor(abbr)};--logo:url('${nhlLogo(abbr)}')" data-game="nhl/${g.id}">
    <div class="tag"><img class="lg" src="${nhlLogo(abbr)}" alt="">${esc(t.common)} · ${st.live ? 'Live' : st.pre ? 'Next game' : 'Last game'}</div>
    <div class="mu">
      <div class="side"><img src="${nhlLogo(a.abbrev)}" alt="">${a.abbrev}</div>
      <div class="mid">${st.pre ? `<div class="sc" style="font-size:26px">${esc(st.text)}</div><div class="st">${esc(when)}</div>` : `<div class="sc"><span data-s="${g.id}-a">${a.score ?? 0}</span><span class="dash">–</span><span data-s="${g.id}-h">${h.score ?? 0}</span></div><div class="st ${st.live ? 'live' : ''}">${st.live ? '<span class="livedot"></span>' : ''}${esc(st.text)}</div>`}</div>
      <div class="side"><img src="${nhlLogo(h.abbrev)}" alt="">${h.abbrev}</div>
    </div>
    <div class="foot"><span>${esc(st.pre ? tvLine(g) || (g.venue && g.venue.default) || '' : (g.venue && g.venue.default) || '')}</span><span>${esc(lastLine)}</span></div>
  </div>`;
}

/* ============ GAME CENTRE ============ */
let pageEl = null;
function closePage() {
  if (!pageEl) return;
  const p = pageEl; pageEl = null; S.page = null;
  $('#app').classList.remove('pushed'); $('.tabs').classList.remove('hide');
  p.classList.remove('in'); p.classList.add('out');
  setTimeout(() => p.remove(), 360);
}
function pushPage(html) {
  if (pageEl) { pageEl.innerHTML = html; return pageEl; }
  const p = document.createElement('div'); p.className = 'page in'; p.innerHTML = html;
  document.body.appendChild(p); pageEl = p;
  $('#app').classList.add('pushed'); $('.tabs').classList.add('hide');
  bindEdgeSwipe(p);
  return p;
}
const backBtn = `<button class="back" data-back><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>Back</button>`;
function goBack() { if (history.length > 1 && S.cameFromApp) history.back(); else go(S.tab); }
function bindEdgeSwipe(p) {
  let x0 = null, y0 = 0, dx = 0;
  p.addEventListener('touchstart', (e) => { const t = e.touches[0]; if (t.clientX < 28) { x0 = t.clientX; y0 = t.clientY; dx = 0; } }, { passive: true });
  p.addEventListener('touchmove', (e) => { if (x0 == null) return; const t = e.touches[0]; dx = t.clientX - x0; if (Math.abs(t.clientY - y0) > 60 && dx < 40) { x0 = null; p.style.transform = ''; return; } if (dx > 0) p.style.transform = `translateX(${dx}px)`; }, { passive: true });
  p.addEventListener('touchend', () => { if (x0 == null) return; x0 = null; if (dx > innerWidth * 0.3) { p.style.transition = 'transform .25s ease-out'; p.style.transform = 'translateX(100%)'; setTimeout(goBack, 200); } else { p.style.transition = 'transform .35s cubic-bezier(.32,.72,0,1)'; p.style.transform = ''; setTimeout(() => (p.style.transition = ''), 360); } });
}

async function openGame(league, id) {
  S.page = { league, id, tab: (S.page && S.page.id === id && S.page.tab) || 'summary' };
  const p = pushPage(`<div class="nav">${backBtn}<span class="t">Game Centre</span><button class="back" data-gchat="${id}" style="font-size:15px;white-space:nowrap">💬 Chat</button></div><div id="gc"><div class="wrap"><div class="skel" style="height:220px;border-radius:26px"></div></div></div>`);
  p.scrollTop = 0;
  await loadGame(true);
}
async function loadGame(first) {
  const pg = S.page; if (!pg || pg.league !== 'nhl') return;
  try {
    const land = await api(`/api/nhl/v1/gamecenter/${pg.id}/landing`);
    if (!S.page || S.page.id !== pg.id) return;
    pg.land = land;
    const pre = nhlStatus(land).pre;
    if (!pre && (['shots', 'stats', 'feed'].includes(pg.tab) || first)) pg.pbp = await api(`/api/nhl/v1/gamecenter/${pg.id}/play-by-play`).catch(() => pg.pbp);
    if (!pre && pg.tab === 'stats') pg.rail = await api(`/api/nhl/v1/gamecenter/${pg.id}/right-rail`).catch(() => pg.rail);
    if (!pre && (pg.tab === 'players' || (pg.tab === 'stats' && (!pg.box || Date.now() - (pg.boxT || 0) > 30000)))) { pg.box = await api(`/api/nhl/v1/gamecenter/${pg.id}/boxscore`).catch(() => pg.box); pg.boxT = Date.now(); }
    drawGame();
  } catch (e) { const gc = $('#gc'); if (gc) gc.innerHTML = `<div class="empty"><div class="big">📡</div>Couldn't load this game.<br><small>${esc(e.message)}</small></div>`; }
}
function drawGame() {
  const pg = S.page, g = pg.land, gc = $('#gc'); if (!gc || !g) return;
  const a = g.awayTeam, h = g.homeTeam, st = nhlStatus(g);
  const nm = (t) => (t.commonName && t.commonName.default) || t.abbrev;
  const place = (t) => (t.placeName && t.placeName.default) || '';
  const sogA = a.sog ?? 0, sogH = h.sog ?? 0, tot = sogA + sogH || 1;
  const pre = st.pre;
  const prev = pg.lastScore; pg.lastScore = `${a.score}-${h.score}`;
  const [gca, gch] = gameColors(a.abbrev, h.abbrev);
  gc.innerHTML = `<div class="board" style="--ca:${gca};--ch:${gch}">
      <div class="mu">
        <div class="tm"><img src="${nhlLogo(a.abbrev)}" alt=""><b>${esc(nm(a))}</b><small>${esc(place(a))}</small></div>
        <div>${pre ? `<div class="sc" style="font-size:30px">${esc(timeStr(g.startTimeUTC))}</div>` : `<div class="sc"><span data-s="${g.id}-a">${a.score ?? 0}</span><i>–</i><span data-s="${g.id}-h">${h.score ?? 0}</span></div>`}</div>
        <div class="tm"><img src="${nhlLogo(h.abbrev)}" alt=""><b>${esc(nm(h))}</b><small>${esc(place(h))}</small></div>
      </div>
      <div class="st ${st.live ? 'live' : ''}">${st.live ? '<span class="livedot"></span>' : ''}${pre ? esc(dayStr(g.startTimeUTC, { weekday: 'long', month: 'long', day: 'numeric' })) : esc(st.text)}</div>
      ${pre ? '' : `<div class="sog"><span><b>${sogA}</b> shots</span><span>shots <b>${sogH}</b></span></div><div class="bar2"><i style="width:${(sogA / tot) * 100}%;background:${gca}"></i><i style="width:${(sogH / tot) * 100}%;background:${gch}"></i></div>`}
    </div>
    <div class="wrap" style="margin-bottom:12px">${segHTML('gctab', [['summary', 'Summary'], ['stats', 'Stats'], ['shots', 'Ice'], ['players', 'Players'], ['feed', 'Feed']], pg.tab, true)}</div>
    <div id="gcbody">${pg.tab === 'summary' ? gameSummary(g) : pg.tab === 'stats' ? statsTab(g, pg) : pg.tab === 'shots' ? shotMap(g, pg.pbp) : pg.tab === 'feed' ? feedTab(g, pg.pbp) : playersTab(pg.box, g)}</div>`;
  placeSegs(gc);
  if (prev && prev !== pg.lastScore) bumpScores([[g.id, a.score, h.score, a.abbrev, h.abbrev]]), (S.prevScores[g.id] = pg.lastScore);
}
function gameSummary(g) {
  if (nhlStatus(g).pre) {
    const tv = (g.tvBroadcasts || []).map((b) => `${b.network}${b.countryCode === 'US' ? ' (US)' : ''}`).join(' · ');
    const recA = S.recs && S.recs[g.awayTeam.abbrev], recH = S.recs && S.recs[g.homeTeam.abbrev];
    return `<div class="panel"><h4>Game info</h4><div class="list" style="background:none;box-shadow:none">
      <div class="li" style="padding-left:0"><span class="grow">Puck drop</span><b>${esc(timeStr(g.startTimeUTC))}</b></div>
      <div class="li" style="padding-left:0"><span class="grow">Arena</span><b>${esc((g.venue || {}).default || '—')}</b></div>
      ${tv ? `<div class="li" style="padding-left:0"><span class="grow">TV</span><b style="text-align:right">${esc(tv)}</b></div>` : ''}
      ${recA && recH ? `<div class="li" style="padding-left:0"><span class="grow">Records</span><b>${g.awayTeam.abbrev} ${recA} · ${g.homeTeam.abbrev} ${recH}</b></div>` : ''}
    </div></div>`;
  }
  const scoring = (g.summary && g.summary.scoring) || [];
  let html = '';
  for (const per of scoring) {
    const goals = per.goals || [];
    html += `<div class="panel"><h4>${periodLabel(per.periodDescriptor) === 'OT' ? 'Overtime' : periodLabel(per.periodDescriptor) === 'SO' ? 'Shootout' : periodLabel(per.periodDescriptor) + ' period'}</h4>${goals.length ? goals.map((x) => goalRow(x, g)).join('') : '<div class="goal" style="color:var(--dim);font-size:14px">No scoring</div>'}</div>`;
  }
  const stars = (g.summary && g.summary.threeStars) || [];
  if (stars.length) html += `<div class="panel"><h4>Three stars</h4>${stars.map((s) => `<div class="goal"><div class="hs" style="--c:${nhlColor(abbrOf(s.teamAbbrev))};background-image:url('${s.headshot || ''}')"></div><div class="tx"><b>${'★'.repeat(s.star)} ${esc((s.name && s.name.default) || '')}</b><small>${esc(abbrOf(s.teamAbbrev))} · ${s.position === 'G' ? `${s.savePctg != null ? (+s.savePctg).toFixed(3) + ' SV%' : 'Goalie'}` : `${s.goals ?? 0}G ${s.assists ?? 0}A`}</small></div></div>`).join('')}</div>`;
  return html || '<div class="empty">No goals yet.</div>';
}
const abbrOf = (x) => (x && x.default) || x || '';
function goalRow(x, g) {
  const team = abbrOf(x.teamAbbrev);
  const who = (x.name && x.name.default) || `${(x.firstName || {}).default || ''} ${(x.lastName || {}).default || ''}`;
  const as = (x.assists || []).map((y) => `${(y.name || y.firstName || {}).default || ''}${y.assistsToDate ? ` (${y.assistsToDate})` : ''}`).join(', ');
  const tag = x.strength === 'pp' ? '<span class="pill pp">PPG</span>' : x.strength === 'sh' ? '<span class="pill sh">SHG</span>' : '';
  const en = x.goalModifier === 'empty-net' ? '<span class="pill en">EN</span>' : '';
  return `<div class="goal"><div class="hs" style="--c:${nhlColor(team)};background-image:url('${x.headshot || x.mugshot || ''}')"></div>
    <div class="tx"><b>${esc(who)}${x.goalsToDate ? ` <span style="color:var(--dim);font-weight:500">(${x.goalsToDate})</span>` : ''}${tag}${en}</b><small>${as ? esc(as) : 'Unassisted'}</small></div>
    <div class="r"><b>${x.awayScore}–${x.homeScore}</b>${esc(x.timeInPeriod || '')}</div></div>`;
}
function shotMap(g, pbp) {
  if (nhlStatus(g).pre) return '<div class="empty"><div class="big">🎯</div>The shot map fills in once the puck drops.</div>';
  if (!pbp) return '<div class="wrap"><div class="skel" style="height:240px"></div></div>';
  const hid = (pbp.homeTeam || {}).id, aid = (pbp.awayTeam || {}).id;
  const [ca, ch] = gameColors(g.awayTeam.abbrev, g.homeTeam.abbrev);
  const marks = [], timeline = { a: [[0, 0]], h: [[0, 0]] };
  let na = 0, nh = 0;
  for (const p of pbp.plays || []) {
    const t = p.typeDescKey, d = p.details || {};
    if (!['shot-on-goal', 'goal', 'missed-shot'].includes(t) || d.xCoord == null) continue;
    const home = d.eventOwnerTeamId === hid;
    let x = d.xCoord, y = d.yCoord;
    const side = p.homeTeamDefendingSide;
    if (side) { const attacksRight = home ? side === 'left' : side === 'right'; if ((home && !attacksRight) || (!home && attacksRight)) { x = -x; y = -y; } }
    else if ((home && x < 0) || (!home && x > 0)) { x = -x; y = -y; }
    marks.push({ x, y, t, home });
    if (t !== 'missed-shot') {
      const [mm, ss] = (p.timeInPeriod || '0:0').split(':').map(Number);
      const el = ((p.periodDescriptor || {}).number - 1) * 1200 + mm * 60 + ss;
      if (home) timeline.h.push([el, ++nh]); else timeline.a.push([el, ++na]);
    }
  }
  const dot = (m) => m.t === 'goal'
    ? `<g transform="translate(${m.x},${-m.y})"><circle r="3.6" fill="${m.home ? ch : ca}" stroke="#fff" stroke-width="1"/><path d="M-1.6 0h3.2M0-1.6v3.2" stroke="#fff" stroke-width=".9"/></g>`
    : `<circle cx="${m.x}" cy="${-m.y}" r="${m.t === 'missed-shot' ? 1.6 : 2.2}" fill="${m.home ? ch : ca}" fill-opacity="${m.t === 'missed-shot' ? .35 : .85}"/>`;
  const rink = `<svg class="rink" viewBox="-102 -45 204 90">
    <rect x="-100" y="-42.5" width="200" height="85" rx="28" fill="#f2f4f7" fill-opacity=".05" stroke="rgba(255,255,255,.35)" stroke-width=".8"/>
    <line x1="0" y1="-42.5" x2="0" y2="42.5" stroke="#ff453a" stroke-opacity=".6" stroke-width="1"/>
    <line x1="-25" y1="-42.5" x2="-25" y2="42.5" stroke="#0a84ff" stroke-opacity=".6" stroke-width="1"/>
    <line x1="25" y1="-42.5" x2="25" y2="42.5" stroke="#0a84ff" stroke-opacity=".6" stroke-width="1"/>
    <line x1="-89" y1="-39" x2="-89" y2="39" stroke="#ff453a" stroke-opacity=".5" stroke-width=".5"/>
    <line x1="89" y1="-39" x2="89" y2="39" stroke="#ff453a" stroke-opacity=".5" stroke-width=".5"/>
    <path d="M-89-4a6 4 0 0 1 0 8z" fill="#0a84ff" fill-opacity=".25"/><path d="M89-4a6 4 0 0 0 0 8z" fill="#0a84ff" fill-opacity=".25"/>
    <circle r="15" fill="none" stroke="#0a84ff" stroke-opacity=".4" stroke-width=".5"/>
    ${[[-69, 22], [-69, -22], [69, 22], [69, -22]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="15" fill="none" stroke="#ff453a" stroke-opacity=".35" stroke-width=".5"/><circle cx="${x}" cy="${y}" r="1" fill="#ff453a" fill-opacity=".6"/>`).join('')}
    <text x="-60" y="2" font-size="7" fill="rgba(255,255,255,.12)" text-anchor="middle" font-weight="800">${g.awayTeam.abbrev}</text>
    <text x="60" y="2" font-size="7" fill="rgba(255,255,255,.12)" text-anchor="middle" font-weight="800">${g.homeTeam.abbrev}</text>
    ${S.iceView === 'heat' ? `<defs><filter id="hb" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4"/></filter><clipPath id="rc"><rect x="-100" y="-42.5" width="200" height="85" rx="28"/></clipPath></defs><g clip-path="url(#rc)" filter="url(#hb)">${marks.map((m) => `<circle cx="${m.x}" cy="${-m.y}" r="${m.t === 'goal' ? 9 : 7}" fill="${m.home ? ch : ca}" fill-opacity="${m.t === 'goal' ? .55 : .3}"/>`).join('')}</g>${marks.filter((m) => m.t === 'goal').map(dot).join('')}` : marks.map(dot).join('')}
  </svg>`;
  const maxT = Math.max(3600, ...timeline.a.map((p) => p[0]), ...timeline.h.map((p) => p[0])), maxN = Math.max(5, na, nh);
  const pl = (arr, c) => `<polyline fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" points="${arr.concat([[Math.min(maxT, arr[arr.length - 1][0] + 1), arr[arr.length - 1][1]]]).map(([t, n]) => `${(t / maxT) * 300},${100 - (n / maxN) * 94}`).join(' ')}"/>`;
  const lbl = [600, 1800, 3000].map((t, i) => `<text x="${(t / maxT) * 300}" y="114" font-size="8" fill="rgba(255,255,255,.45)" text-anchor="middle" font-weight="600">${['1st', '2nd', '3rd'][i]}</text>`).join('') + (maxT > 3600 ? `<text x="${((3600 + maxT) / 2 / maxT) * 300}" y="114" font-size="8" fill="rgba(255,255,255,.45)" text-anchor="middle" font-weight="600">OT</text>` : '');
  const chart = `<svg viewBox="0 0 300 118" style="width:100%;display:block">${lbl}${[1, 2, 3].filter((i) => i * 1200 < maxT).map((i) => `<line x1="${(i * 1200 / maxT) * 300}" x2="${(i * 1200 / maxT) * 300}" y1="0" y2="100" stroke="rgba(255,255,255,.1)" stroke-dasharray="2 3"/>`).join('')}<line x1="0" x2="300" y1="100" y2="100" stroke="rgba(255,255,255,.15)"/>${pl(timeline.a, ca)}${pl(timeline.h, ch)}</svg>`;
  return `<div class="wrap" style="margin-bottom:10px">${segHTML('icev', [['dots', 'Every shot'], ['heat', 'Heat map']], S.iceView || 'dots', true)}</div><div class="panel">${rink}<div class="legend"><span><i style="background:${ca}"></i>${g.awayTeam.abbrev} attacks ←</span><span>${g.homeTeam.abbrev} attacks →<i style="background:${ch}"></i></span><span>⊕ goal · faded = missed</span></div></div>
    <div class="panel"><h4>Shot momentum</h4>${chart}<div class="legend" style="padding-top:8px"><span><i style="background:${ca}"></i>${g.awayTeam.abbrev} ${na}</span><span><i style="background:${ch}"></i>${g.homeTeam.abbrev} ${nh}</span></div></div>`;
}
function playersTab(box, g) {
  if (g && nhlStatus(g).pre) return '<div class="empty"><div class="big">🧑‍🤝‍🧑</div>Player stats show up once the puck drops.</div>';
  if (!box) return '<div class="wrap"><div class="skel" style="height:300px"></div></div>';
  const side = S.page.side || 'awayTeam';
  const pb = (box.playerByGameStats || {})[side] || {};
  const nm = (p) => (p.name && p.name.default) || '';
  const sk = [...(pb.forwards || []), ...(pb.defense || [])].sort((x, y) => (y.points ?? 0) - (x.points ?? 0) || (y.sog ?? 0) - (x.sog ?? 0));
  const gl = pb.goalies || [];
  const ab = (box[side] || {}).abbrev || '';
  return `<div class="wrap" style="margin-bottom:10px">${segHTML('side', [['awayTeam', (box.awayTeam || {}).abbrev || 'Away'], ['homeTeam', (box.homeTeam || {}).abbrev || 'Home']], side, true)}</div>
    <div class="panel" style="overflow-x:auto"><table class="t"><thead><tr><th>Skater</th><th>G</th><th>A</th><th>P</th><th>SOG</th><th>+/−</th><th>HIT</th><th>BLK</th><th>FO%</th><th>SHF</th><th>TOI</th></tr></thead><tbody>
    ${sk.map((p) => `<tr><td class="nm"><span class="rk">${p.sweaterNumber ?? ''}</span>${esc(nm(p))}</td><td>${p.goals ?? 0}</td><td>${p.assists ?? 0}</td><td><b>${p.points ?? 0}</b></td><td>${p.sog ?? 0}</td><td>${p.plusMinus ?? 0}</td><td>${p.hits ?? 0}</td><td>${p.blockedShots ?? 0}</td><td>${p.faceoffWinningPctg ? Math.round(p.faceoffWinningPctg * 100) : '—'}</td><td>${p.shifts ?? ''}</td><td>${p.toi || ''}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="panel" style="overflow-x:auto"><table class="t"><thead><tr><th>Goalie</th><th>SV/SA</th><th>SV%</th><th>EV</th><th>PP</th><th>SH</th><th>TOI</th></tr></thead><tbody>
    ${gl.map((p) => `<tr><td class="nm"><span class="rk">${p.sweaterNumber ?? ''}</span>${esc(nm(p))}</td><td>${p.saveShotsAgainst || '—'}</td><td>${p.savePctg != null ? (+p.savePctg).toFixed(3) : '—'}</td><td>${p.evenStrengthShotsAgainst || '—'}</td><td>${p.powerPlayShotsAgainst || '—'}</td><td>${p.shorthandedShotsAgainst || '—'}</td><td>${p.toi || ''}</td></tr>`).join('')}
    </tbody></table></div>`;
}

/* ============ STANDINGS ============ */
async function renderStandings(v) {
  v.innerHTML = `<div class="wrap"><div class="head"><div><div class="sub">NHL 2026–27</div><h1>Standings</h1></div></div>
    <div style="margin-bottom:12px">${segHTML('stand', [['div', 'Division'], ['wc', 'Wild Card'], ['league', 'League']], S.standView, true)}</div>
    <div id="st-body"><div class="skel" style="height:400px"></div></div></div>`;
  placeSegs(v);
  try {
    await loadNhlTeams(); drawNhlStandings();
  } catch (e) { $('#st-body').innerHTML = `<div class="empty">Couldn't load standings.<br><small>${esc(e.message)}</small></div>`; }
}
function nhlRow(t, i, cut) {
  const ab = t.teamAbbrev.default, fav = ME.nhl.includes(ab);
  const diff = t.goalDifferential ?? (t.goalFor - t.goalAgainst);
  return `<tr class="${fav ? 'fav' : ''} ${cut ? 'cut' : ''}"><td class="nm"><div class="tm2"><span class="rk">${i}</span><img src="${nhlLogo(ab)}" alt=""><span>${esc((t.teamCommonName || t.teamName).default)}</span>${t.clinchIndicator ? `<span class="flag">${esc(t.clinchIndicator)}</span>` : ''}</div></td><td>${t.gamesPlayed}</td><td>${t.wins}</td><td>${t.losses}</td><td>${t.otLosses}</td><td><b>${t.points}</b></td><td style="color:${diff > 0 ? 'var(--good)' : diff < 0 ? '#ff6961' : 'inherit'}">${diff > 0 ? '+' : ''}${diff}</td><td>${t.streakCode ? t.streakCode + t.streakCount : ''}</td></tr>`;
}
const nhlHead = (title) => `<thead><tr><th>${title}</th><th>GP</th><th>W</th><th>L</th><th>OT</th><th>PTS</th><th>DIFF</th><th>STRK</th></tr></thead>`;
function drawNhlStandings() {
  const all = (S.standings || []).slice();
  const box = $('#st-body'); if (!box) return;
  const table = (title, rows, cutAfter) => `<div class="panel" style="overflow-x:auto;padding:4px 10px"><table class="t">${nhlHead(title)}<tbody>${rows.map((t, i) => nhlRow(t, i + 1, cutAfter && i === cutAfter)).join('')}</tbody></table></div>`;
  if (S.standView === 'league') { box.innerHTML = table('League', all.sort((a, b) => a.leagueSequence - b.leagueSequence)); return; }
  const divs = {}; for (const t of all) (divs[t.divisionName] = divs[t.divisionName] || []).push(t);
  if (S.standView === 'div') {
    const order = ['Central', 'Pacific', 'Atlantic', 'Metropolitan'];
    box.innerHTML = Object.keys(divs).sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((d) => table(d, divs[d].sort((a, b) => a.divisionSequence - b.divisionSequence), 3)).join('');
    return;
  }
  let html = '';
  for (const conf of ['Western', 'Eastern']) {
    const ct = all.filter((t) => t.conferenceName === conf);
    const dnames = [...new Set(ct.map((t) => t.divisionName))];
    const top = dnames.map((d) => ct.filter((t) => t.divisionName === d).sort((a, b) => a.divisionSequence - b.divisionSequence).slice(0, 3));
    const topIds = new Set(top.flat().map((t) => t.teamAbbrev.default));
    const wc = ct.filter((t) => !topIds.has(t.teamAbbrev.default)).sort((a, b) => (a.wildcardSequence || 99) - (b.wildcardSequence || 99) || b.points - a.points);
    html += `<div class="sect"><span>${conf} Conference</span></div>` + top.map((rows, i) => table(dnames[i], rows)).join('') + table('Wild Card', wc, 2);
  }
  box.innerHTML = html;
}
/* ============ POOL ============ */
const poolMe = () => (S.pool && S.pool.me != null ? S.pool.me : null);
const poolPin = (id) => store.get('pool.' + id + '.pin', null) || store.get('adminKey', null) || (AUTH.admin ? 'admin' : null);
const bracketCache = {};
async function bracket(season) {
  if (bracketCache[season] && Date.now() - bracketCache[season].t < 6e4) return bracketCache[season].v;
  let v = null; try { v = await api(`/api/nhl/v1/playoff-bracket/${season}`); } catch (e) {}
  bracketCache[season] = { t: Date.now(), v }; return v;
}
const ROUNDS = ['Round 1', 'Round 2', 'Conf. Finals', 'Cup Final'];
function ownerOfPick(p, n) { const N = p.members.length; return n <= N ? p.order[n - 1] : p.order[2 * N - n]; }

async function renderPool(v) {
  if (S.poolId) return renderPoolDetail(v, S.poolId);
  const top = S.poolTop || 'pools';
  v.innerHTML = `<div class="wrap"><div class="head"><div><div class="sub">STANLEY CUP PLAYOFFS</div><h1>${top === 'records' ? 'Records' : 'Pool'}</h1></div></div><div style="margin-bottom:14px">${segHTML('pooltop', [['pools', 'Pools'], ['records', 'Records']], top, true)}</div><div id="pl"><div class="skel"></div></div></div>`;
  placeSegs(v);
  if (top === 'records') return renderRecords($('#pl'));
  let pools = [];
  try { pools = await api('/api/pool'); } catch (e) { $('#pl').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  const season = new Date().getMonth() >= 6 ? new Date().getFullYear() + 1 : new Date().getFullYear();
  $('#pl').innerHTML = `
    ${pools.length ? `<div class="lbl">Your group's pools</div><div class="list">${pools.map((p) => `<div class="li" data-open-pool="${p.id}" style="cursor:pointer"><span style="font-size:24px">${p.demo ? '🧪' : '🏆'}</span><div class="grow"><b>${esc(p.name)}</b><small>${p.season} playoffs · ${p.members} people · ${p.drawn ? `${p.picks}/${p.members * 2} picks` : 'joining'}${p.demo ? ' · practice' : ''}</small></div>${p.mine ? '<span class="owner" style="margin-right:6px">you’re in</span>' : ''}<span style="color:var(--dim)">›</span></div>`).join('')}</div>` : `<div class="banner" style="margin-top:6px"><div class="k">HOW IT WORKS</div><h3>Pick 2 teams. Win the Cup.</h3><p>Everyone gets a random draft spot. Pick 1 also gets the last pick, pick 2 gets second-last, and so on. The app tracks every series, who's facing whom, and who's still alive.</p>${isPoolAdmin() ? '' : '<p style="margin-top:10px;color:var(--text)">When a pool starts, the commissioner will send you a link to join.</p>'}</div>`}
    ${isPoolAdmin() ? `    <div class="lbl">Start one</div>
    <div class="list">
      <div class="li" data-new-pool="${season}" style="cursor:pointer"><span style="font-size:24px">🏒</span><div class="grow"><b>${season} Playoff Pool</b><small>The real thing. The draft opens when the bracket is set in April.</small></div><span style="color:var(--dim)">›</span></div>
      <div class="li" data-new-pool="2026" data-demo="1" style="cursor:pointer"><span style="font-size:24px">🧪</span><div class="grow"><b>Practice run: 2026 playoffs</b><small>Draft last spring's 16 teams and replay how it would've gone.</small></div><span style="color:var(--dim)">›</span></div>
    </div>` : ''}`;
}
function newPoolSheet(season, demo) {
  sheet(`<h3>${demo ? 'Practice pool' : season + ' Playoff Pool'}</h3><p>${demo ? 'Uses the real 2026 bracket, so you can test the draft and then replay each round.' : 'You can draw the order any time; the draft opens once the bracket is set in April.'} After you create it, share the link and everyone joins themselves.</p>
    <input class="field" id="pName" value="${demo ? 'Practice Pool' : 'The Boys ' + season}" placeholder="Pool name" style="margin-bottom:10px">
    ${ME.nick ? '' : '<input class="field" id="pNick" placeholder="Your nickname" maxlength="20" style="margin-bottom:10px">'}
    <div class="lbl">Buy-in per person</div>
    <div style="display:flex;align-items:center;gap:8px"><span style="font-size:22px;font-weight:700;color:var(--dim)">$</span><input class="field" id="pBuy" inputmode="numeric" pattern="[0-9]*" maxlength="3" value="20" style="flex:1"></div>
    <div class="lbl">Backup commissioner PIN (optional)</div>
    <input class="field" id="pPin" inputmode="numeric" pattern="[0-9]*" maxlength="8" placeholder="Lets someone else run the draft">
    <button class="btn block" id="pCreate" style="margin-top:16px">Create & invite</button>`, (sh) => {
    $('#pCreate', sh).onclick = async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      const nf = $('#pNick', sh); if (nf) { ME.nick = nf.value.trim(); saveMe(); }
      if (!ME.nick) { toast('Add your nickname'); btn.disabled = false; return; }
      const pin = $('#pPin', sh).value.trim();
      try {
        const p = await api('/api/pool', { method: 'POST', body: { action: 'create', adminKey: store.get('adminKey', null), name: $('#pName', sh).value, season, demo, nick: ME.nick, pin, buyIn: +($('#pBuy', sh).value || 0) } });
        store.set('pool.' + p.id + '.pin', pin);
        closeSheet(); S.reveal = null; S.poolView = null; S.bRound = null; go('pool/' + p.id);
        setTimeout(() => sharePool(p), 600);
      } catch (err) { toast(err.message); btn.disabled = false; }
    };
  });
}
function sharePool(p) {
  const url = location.origin + '/#pool/' + p.id, text = `Join “${p.name}” — our ${p.season} playoff pool`;
  if (navigator.share) navigator.share({ title: p.name, text, url }).catch(() => {});
  else navigator.clipboard.writeText(url).then(() => toast('Invite link copied')).catch(() => prompt('Copy this invite link:', url));
}
function adminSheet() {
  const has = !!AUTH.admin;
  sheet(`<h3>Admin</h3><p>${has ? `Your account (${esc(myEmail())}) is an admin: you can create pools, run every pool as commissioner and edit records, on any phone you sign in on.` : 'Enter the admin key once and your account becomes an admin on every device you sign in on.'}</p>
    ${has ? '<button class="btn block" id="adPics" style="margin-bottom:10px">🖼️ Player pictures</button><button class="btn block ghost" id="adOff">Remove admin from my account</button>' : '<input class="field" id="adKey" autocapitalize="off" autocomplete="off" placeholder="Admin key"><button class="btn block" id="adOk" style="margin-top:12px">Unlock</button>'}`, (sh) => {
    const ok = $('#adOk', sh);
    if (ok) ok.onclick = async () => { try { const d = await api('/api/me', { method: 'POST', body: { action: 'claimadmin', adminKey: $('#adKey', sh).value.trim() } }); AUTH.admin = !!d.admin; store.set('isAdmin', AUTH.admin); closeSheet(); toast('Admin unlocked'); render(); } catch (e) { toast(e.message); } };
    const pics = $('#adPics', sh); if (pics) pics.onclick = () => adminPicsSheet();
    const off = $('#adOff', sh); if (off) off.onclick = async () => { try { await api('/api/me', { method: 'POST', body: { action: 'dropadmin' } }); } catch (e) {} AUTH.admin = false; store.set('isAdmin', false); store.set('adminKey', null); closeSheet(); toast('Admin removed'); render(); };
  });
}
function claimSheet() {
  const p = S.pool, open = p.members.map((m, i) => [m, i]).filter(([, i]) => !p.claimed[i]);
  sheet(`<h3>Which one's you?</h3><p>Your phone isn't linked to this pool yet. Tap your name. You only do this once.</p><div class="list">${open.map(([m, i]) => `<div class="li" data-claim="${i}" style="cursor:pointer"><span class="grow"><b>${esc(m)}</b></span><span style="color:var(--accent)">That's me</span></div>`).join('') || '<div class="li"><span class="grow" style="color:var(--dim)">Everyone is already linked. Ask the commissioner to add you.</span></div>'}</div>`);
}

let poolPoll = null;
async function renderPoolDetail(v, id, quiet) {
  if (!quiet) v.innerHTML = `<div class="wrap"><div class="nav" style="padding-left:0;padding-right:0;position:relative;background:none">${backBtn.replace('data-back', 'data-pool-back')}<span></span>${poolPin(id) ? '<button class="back" data-pool-menu style="font-size:15px">Commish</button>' : ''}</div><div id="pd"><div class="skel" style="height:300px"></div></div></div>`;
  let p, br;
  try { [p, br] = await Promise.all([api('/api/pool/' + id), null]); br = await bracket(p.season); }
  catch (e) { $('#pd').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (S.tab !== 'pool' || S.poolId !== id) return;
  const prev = S.pool && S.pool.id === id ? S.pool : null;
  S.pool = p; S.br = br;
  const field = teamsInField(br);
  const done = p.order && p.picks.length >= p.members.length * 2;
  if (!S.poolView || !prev) S.poolView = done ? 'bracket' : 'draft';
  if (p.demo && S.reveal == null) S.reveal = 0;
  const me = p.me;
  // phone not linked yet but the nickname matches a name the commish typed in → link it silently
  if (me == null && ME.nick && !S.autoJoined) { const k = p.members.findIndex((m, i) => !p.claimed[i] && m.toLowerCase() === ME.nick.toLowerCase()); if (k >= 0) { S.autoJoined = true; api('/api/pool/' + id, { method: 'POST', body: { action: 'join', nick: ME.nick } }).then(() => renderPoolDetail(v, id, true)).catch(() => {}); } }
  const nickSeat = me == null && ME.nick ? p.members.findIndex((m) => m.toLowerCase() === ME.nick.toLowerCase()) : -1;
  const meLine = me != null ? `<span class="owner">You: ${esc(p.members[me])}</span>` : nickSeat >= 0 ? '' : p.order && p.claimed.includes(false) ? `<button class="owner" data-claimme style="background:rgba(10,132,255,.2);color:#8cc4ff">Link my phone</button>` : '';
  const relink = nickSeat >= 0 && p.claimed[nickSeat] ? `<div class="clock" style="margin-bottom:12px"><div class="k">ALREADY IN THIS POOL</div><h3>You're ${esc(p.members[nickSeat])} on another phone or browser</h3><p>Use this one from now on? Your teams and picks stay the same.</p><button class="btn" data-join style="margin-top:10px;height:42px">Use this phone</button></div>` : '';
  const html = `<div class="head" style="padding-top:2px"><div><div class="sub">${p.season} PLAYOFFS${p.demo ? ' · PRACTICE' : ''}</div><h1 style="font-size:28px">${esc(p.name)}</h1></div>${meLine}</div>
    ${relink}<div style="margin-bottom:14px">${segHTML('poolv', [['draft', 'Draft'], ['bracket', 'Bracket'], ['table', 'Standings'], ['pot', 'Pot']], S.poolView, true)}</div>
    <div id="pv"></div>`;
  $('#pd').innerHTML = html; placeSegs($('#pd'));
  const pv = $('#pv');
  if (S.poolView === 'draft') { if (p.order && field.length && !S.poolStand?.[p.season]) await poolStandings(p.season); if (S.tab !== 'pool' || S.poolId !== id) return; drawDraft(pv, p, field, prev); }
  else if (S.poolView === 'bracket') drawBracket(pv, p, br);
  else if (S.poolView === 'pot') drawPot(pv, p, br);
  else drawTable(pv, p, br);
  clearTimeout(poolPoll);
  if (!done || (!p.demo && br && !br.series?.find((s) => s.playoffRound === 4 && s.winningTeamId))) poolPoll = setTimeout(() => { if (S.tab === 'pool' && S.poolId === id && !$('#sheet.on')) renderPoolDetail(v, id, true); else poolPoll = setTimeout(() => renderPoolDetail(v, id, true), 4000); }, done ? 60000 : 3500);
}
function teamsInField(br) {
  const out = [];
  for (const s of (br && br.series) || []) if (s.playoffRound === 1) { if (s.topSeedTeam) out.push({ ...s.topSeedTeam, seed: s.topSeedRankAbbrev }); if (s.bottomSeedTeam) out.push({ ...s.bottomSeedTeam, seed: s.bottomSeedRankAbbrev }); }
  return out;
}
/** regular-season final standings for a playoff year, so the draft list can be ranked */
async function poolStandings(season) {
  S.poolStand = S.poolStand || {};
  if (S.poolStand[season]) return S.poolStand[season];
  try {
    const ss = await api('/api/nhl/v1/standings-season', { ttl: 864e5 });
    const sid = Number(`${season - 1}${season}`);
    const row = (ss.seasons || []).find((x) => x.id === sid);
    const date = row && row.standingsEnd ? row.standingsEnd : 'now';
    const d = await api(`/api/nhl/v1/standings/${date}`, { ttl: 36e5 });
    S.poolStand[season] = Object.fromEntries((d.standings || []).map((t) => [t.teamAbbrev.default, t]));
  } catch (e) { S.poolStand[season] = {}; }
  return S.poolStand[season];
}
const ORD = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
function seedLabel(seed, st) {
  if (!seed) return '';
  const m = /^WC(\d)$/.exec(seed); if (m) return `Wild card ${m[1]}`;
  const d = /^D(\d)$/.exec(seed); if (d) return `${st ? st.divisionName : 'Division'} ${ORD(+d[1])}`;
  return seed;
}
function draftList(p, field, canPick) {
  const stand = (S.poolStand && S.poolStand[p.season]) || {};
  const own = ownerMap(p);
  const rows = field.map((t) => ({ t, st: stand[t.abbrev] }));
  const confs = {};
  for (const r of rows) { const c = (r.st && r.st.conferenceName) || 'Playoff'; (confs[c] = confs[c] || []).push(r); }
  const order = ['Eastern', 'Western', 'Playoff'];
  return Object.keys(confs).sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((c) => {
    const list = confs[c].sort((a, b) => (b.st ? b.st.points : 0) - (a.st ? a.st.points : 0) || (a.st ? a.st.leagueSequence : 99) - (b.st ? b.st.leagueSequence : 99));
    return `<div class="lbl">${c === 'Playoff' ? 'Playoff teams' : c + ' Conference'}</div><div class="list dl">${list.map(({ t, st }, i) => {
      const taken = own[t.abbrev];
      return `<button class="li drow ${taken ? 'taken' : ''}" style="--c:${nhlColor(t.abbrev)}" data-draft="${t.abbrev}" ${canPick && !taken ? '' : 'disabled'}>
        <span class="rk">${i + 1}</span><img src="${nhlLogo(t.abbrev)}" alt="">
        <span class="grow"><b>${esc((t.commonName && t.commonName.default) || t.abbrev)}</b><small>${esc(seedLabel(t.seed, st))}${st ? ` · ${st.wins}-${st.losses}-${st.otLosses}` : ''}</small></span>
        ${taken ? `<span class="owner">${esc(taken)}</span>` : `<span class="pts">${st ? `<b>${st.points}</b><small>PTS</small>` : ''}</span>`}
      </button>`; }).join('')}</div>`;
  }).join('');
}
function drawDraft(pv, p, field, prev) {
  const N = p.members.length, total = 2 * N, me = p.me, admin = !!poolPin(p.id);
  if (!p.order) return drawLobby(pv, p, admin);
  // first time seeing the order on this device → reveal animation
  const fresh = prev && !prev.order;
  const n = p.picks.length + 1, onClock = n <= total ? ownerOfPick(p, n) : null;
  const byPick = Object.fromEntries(p.picks.map((x) => [x.n, x]));
  const taken = new Set(p.picks.map((x) => x.team));
  const canPick = onClock != null && (me === onClock || admin);
  const orderHTML = `<div class="lbl" style="margin-top:4px">Draft order</div><div class="order" id="ordr">${p.order.map((mi, i) => `<div class="slot ${fresh ? 'reveal' : ''}" style="animation-delay:${i * 280}ms"><span class="n">${i + 1}</span>${av(p.members[mi], 26)}<span class="nm">${esc(p.members[mi])}</span><span class="pp">picks ${i + 1} & ${total - i}</span></div>`).join('')}</div>`;
  const clock = onClock != null
    ? `<div class="clock"><div class="k">ON THE CLOCK · PICK ${n} OF ${total}</div><h3>${av(p.members[onClock], 30)} ${esc(p.members[onClock])}${me === onClock ? ' — that’s you!' : ''}</h3><p>${field.length ? (canPick ? 'Tap a team below to draft it.' : `Waiting for ${esc(p.members[onClock])}…`) : 'The draft opens once the playoff bracket is set (mid-April).'}</p></div>`
    : `<div class="clock" style="background:linear-gradient(135deg,rgba(48,209,88,.3),rgba(48,209,88,.05));box-shadow:inset 0 0 0 1px rgba(48,209,88,.45)"><div class="k" style="color:#8ef0a7">DRAFT COMPLETE</div><h3>All ${total} teams are spoken for</h3><p>Head to the Bracket tab to follow every series.</p></div>`;
  const boardHTML = `<div class="lbl">Board</div><div class="board16">${Array.from({ length: total }, (_, i) => { const k = i + 1, pk = byPick[k], who = p.members[ownerOfPick(p, k)]; return `<div class="pk ${k === n ? 'now' : ''} ${pk && prev && !prev.picks.find((x) => x.n === k) ? 'new' : ''}"><span class="n">${k}</span>${pk ? `<img src="${nhlLogo(pk.team)}" alt="">` : ''}<span class="who">${pk ? esc(pk.team) + ' · ' : ''}<span style="color:var(--dim)">${esc(who)}</span></span></div>`; }).join('')}</div>`;
  const grid = field.length && onClock != null ? draftList(p, field, canPick) : '';
  pv.innerHTML = clock + (onClock != null ? grid + boardHTML + orderHTML : boardHTML + orderHTML) + (admin && p.picks.length ? `<button class="btn block ghost" data-undo style="margin-top:14px">↶ Undo last pick</button>` : '');
  if (fresh) { buzz([30, 60, 30]); toast('The order is in 🎲'); }
}
function drawLobby(pv, p, admin) {
  const me = p.me, full = p.members.length >= 8;
  if (me == null && ME.nick && p.members.some((m, i) => p.claimed[i] && m.toLowerCase() === ME.nick.toLowerCase())) { pv.innerHTML = `<div class="order">${p.members.map((m, i) => `<div class="slot"><span class="n">${i + 1}</span>${av(m, 26)}<span class="nm">${esc(m)}</span><span class="pp">${p.claimed[i] ? '<span style="color:var(--good)">● joined</span>' : 'not on the app yet'}</span></div>`).join('')}</div>`; return; }
  pv.innerHTML = `<div class="clock"><div class="k">${p.members.length} OF 8 IN</div><h3>${me == null ? 'You’re invited' : 'Waiting for the guys'}</h3><p>${me == null ? 'Join and your phone is linked to your spot. You’ll get pinged when it’s your pick.' : 'Share the link in the group chat. Everyone taps Join, then the commissioner draws the order.'}</p>
      <div style="display:flex;gap:8px;margin-top:12px">${me == null ? `<button class="btn" data-join style="flex:2;height:44px" ${full ? 'disabled' : ''}>${full ? 'Pool is full' : `Join as ${esc(ME.nick || '…')}`}</button>` : ''}<button class="btn ghost" data-sharepool style="flex:1;height:44px">Invite</button></div></div>
    <div class="lbl">In the pool</div>
    <div class="order">${p.members.map((m, i) => `<div class="slot"><span class="n">${i + 1}</span>${av(m, 26)}<span class="nm">${esc(m)}${i === me ? ' <span class="owner">you</span>' : ''}</span><span class="pp">${p.claimed[i] ? '<span style="color:var(--good)">● joined</span>' : 'not on the app yet'}</span>${admin && i !== me ? `<button class="xbtn" data-remove="${i}" aria-label="Remove">×</button>` : ''}</div>`).join('') || '<div class="empty">Nobody yet.</div>'}</div>
    ${admin ? `<div style="display:flex;gap:8px;margin-top:12px"><button class="btn ghost" data-addname style="flex:1;height:44px">+ Add</button><button class="btn gold" data-draw style="flex:1.4;height:44px" ${p.members.length < 2 ? 'disabled' : ''}>🎲 Lock it & draw</button></div>` : `<div class="empty" style="padding:16px;font-size:13px">The commissioner draws the order when everyone’s in.</div>`}
    ${me != null && !admin ? '<button class="linkbtn" data-leave>Leave this pool</button>' : ''}`;
}
function seriesState(br, reveal) {
  // reveal: null = show everything; k = only rounds <= k have results, round k+1 matchups visible
  const out = [];
  for (const s of (br && br.series) || []) {
    const r = s.playoffRound;
    if (reveal != null && r > reveal + 1) { out.push({ ...s, hidden: true }); continue; }
    if (reveal != null && r === reveal + 1) { out.push({ ...s, topSeedWins: 0, bottomSeedWins: 0, winningTeamId: null, upnext: true }); continue; }
    out.push(s);
  }
  return out;
}
function ownerMap(p) { const m = {}; for (const x of p.picks) m[x.team] = p.members[x.member]; return m; }
function drawBracket(pv, p, br) {
  if (!br || !(br.series || []).length) { pv.innerHTML = `<div class="empty"><div class="big">🗓️</div>The ${p.season} bracket isn't set yet. It appears here automatically in April.</div>`; return; }
  const own = ownerMap(p), reveal = p.demo ? S.reveal : null;
  const ss = seriesState(br, reveal);
  const maxRound = Math.max(...ss.map((s) => s.playoffRound));
  if (S.bRound == null || S.bRound > maxRound) S.bRound = reveal != null ? Math.min(reveal + 1, 4) : (ss.filter((s) => !s.hidden && s.topSeedTeam && s.bottomSeedTeam).reduce((m, s) => Math.max(m, s.playoffRound), 1));
  const replay = p.demo ? `<div class="clock" style="margin-bottom:12px"><div class="k">REPLAY THE 2026 PLAYOFFS</div><h3>${['Draft day', 'After Round 1', 'After Round 2', 'After the Conference Finals', 'Cup awarded 🏆'][S.reveal]}</h3><div style="display:flex;gap:8px;margin-top:10px"><button class="btn ghost" data-reveal="-1" ${S.reveal === 0 ? 'disabled' : ''} style="flex:1;height:42px">◀ Back</button><button class="btn" data-reveal="1" ${S.reveal === 4 ? 'disabled' : ''} style="flex:2;height:42px">${S.reveal === 4 ? 'Done' : 'Play next round ▶'}</button></div></div>` : '';
  const tabs = `<div class="rounds">${ROUNDS.map((r, i) => `<button data-bround="${i + 1}" class="${S.bRound === i + 1 ? 'on' : ''}">${r}</button>`).join('')}</div>`;
  const list = ss.filter((s) => s.playoffRound === S.bRound);
  const card = (s) => {
    if (s.hidden || !s.topSeedTeam || !s.bottomSeedTeam) return `<div class="series"><div class="vs"><span>${esc(s.seriesTitle || '')}</span></div><div style="color:var(--dim);padding:10px 0;font-size:14px">To be decided</div></div>`;
    const t = s.topSeedTeam, b = s.bottomSeedTeam, ot = own[t.abbrev], ob = own[b.abbrev];
    const tw = s.topSeedWins ?? 0, bw = s.bottomSeedWins ?? 0;
    const winId = s.winningTeamId, lead = tw === bw ? (tw ? `Tied ${tw}–${bw}` : 'Starting soon') : `${(tw > bw ? t : b).commonName.default} ${winId ? 'win' : 'lead'} ${Math.max(tw, bw)}–${Math.min(tw, bw)}`;
    const row = (x, w, o) => `<div class="row ${winId && winId !== x.id ? 'out' : ''}"><img src="${nhlLogo(x.abbrev)}" alt=""><span class="nm"><span>${esc(x.commonName.default)}</span>${o ? `<span class="owner">${esc(o)}</span>` : ''}</span><span class="w">${s.upnext ? '' : w}</span></div>`;
    return `<div class="series"><div class="vs"><span>${ot || ob ? `<b>${esc(ot || '—')}</b> vs <b>${esc(ob || '—')}</b>` : esc(s.seriesTitle || '')}</span><span>${s.upnext ? 'Up next' : esc(lead)}</span></div>${row(t, tw, ot)}${row(b, bw, ob)}${ot && ot === ob ? `<div class="lock">🔒 ${esc(ot)} is guaranteed a team in the next round</div>` : ''}</div>`;
  };
  pv.innerHTML = replay + tabs + (list.map(card).join('') || '<div class="empty">Nothing here yet.</div>');
}
function poolTable(p, br) {
  const reveal = p.demo ? S.reveal : null, ss = seriesState(br, reveal);
  const rows = p.members.map((name, mi) => {
    const teams = p.picks.filter((x) => x.member === mi).map((x) => x.team);
    let won = 0, alive = 0, best = 0, champ = false;
    const status = teams.map((ab) => {
      let out = false, reached = 1;
      for (const s of ss) {
        if (s.hidden || !s.winningTeamId || !s.topSeedTeam || !s.bottomSeedTeam) continue;
        const inS = s.topSeedTeam.abbrev === ab || s.bottomSeedTeam.abbrev === ab; if (!inS) continue;
        const me = s.topSeedTeam.abbrev === ab ? s.topSeedTeam : s.bottomSeedTeam;
        if (s.winningTeamId === me.id) { won++; reached = Math.max(reached, s.playoffRound + 1); if (s.playoffRound === 4) champ = true; } else out = true;
      }
      if (!out) alive++; best = Math.max(best, reached);
      return { ab, out };
    });
    return { name, mi, teams: status, won, alive, best, champ };
  });
  rows.sort((a, b) => b.champ - a.champ || b.best - a.best || b.won - a.won || b.alive - a.alive);
  return rows;
}
function drawTable(pv, p, br) {
  if (!p.picks.length) { pv.innerHTML = '<div class="empty"><div class="big">📋</div>Standings show up once teams are drafted.</div>'; return; }
  const rows = poolTable(p, br);
  pv.innerHTML = (p.demo ? `<div class="empty" style="padding:0 6px 10px;text-align:left;font-size:13px">Showing: <b style="color:var(--text)">${['Draft day', 'After Round 1', 'After Round 2', 'After the Conference Finals', 'Final results'][S.reveal]}</b> — step through it on the Bracket tab.</div>` : '') +
    `<div class="list lb">${rows.map((r, i) => `<div class="li ${r.champ ? 'champ' : ''}"><span class="pos">${r.champ ? '🏆' : i + 1}</span>${av(r.name, 34)}<div class="grow"><b>${esc(r.name)}</b><small>${r.won} series won · ${r.alive ? `<span class="alive">${r.alive} alive</span>` : 'eliminated'}</small></div><div class="tms">${r.teams.map((t) => `<img src="${nhlLogo(t.ab)}" class="${t.out ? 'dead' : ''}" alt="${t.ab}">`).join('')}</div></div>`).join('')}</div>`;
}
async function poolAction(action, extra = {}) {
  const p = S.pool; if (!p) return;
  let pin = poolPin(p.id);
  if (['draw', 'undo', 'reset', 'delete', 'paid', 'buyin', 'add', 'remove', 'unclaim'].includes(action) && !pin) { toast('Commissioner PIN needed'); return; }
  try {
    S.pool = await api('/api/pool/' + p.id, { method: 'POST', body: { action, pin, adminKey: store.get('adminKey', null), ...extra } });
    buzz(12);
    if (action === 'delete') { go('pool'); toast('Pool deleted'); return; }
    if (action === 'draw') await drawAnimation(S.pool);
    renderPoolDetail($('#view'), p.id, true);
  } catch (e) { toast(e.message); if (e.status === 403 && /PIN/.test(e.message)) store.set('pool.' + p.id + '.pin', null); }
}
async function drawAnimation(p) {
  const slots = $$('#pv .slot'); if (!slots.length) return;
  const names = p.members;
  for (let k = 0; k < 14; k++) { slots.forEach((s, i) => { s.classList.add('spin'); $('.nm', s).textContent = names[(i + k + Math.floor(Math.random() * names.length)) % names.length]; }); await sleep(70 + k * 6); }
  for (let i = 0; i < slots.length; i++) { const s = slots[i]; s.classList.remove('spin'); $('.nm', s).textContent = names[p.order[i]]; $('.n', s).textContent = i + 1; s.classList.remove('reveal'); void s.offsetWidth; s.classList.add('reveal'); buzz(10); await sleep(260); }
  await sleep(500);
}
function commishSheet() {
  const p = S.pool, pin = poolPin(p.id);
  sheet(`<h3>Commissioner</h3><p>${pin ? 'You have commissioner controls on this device.' : 'Enter the PIN set when this pool was created.'}</p>
    ${pin ? '' : `<input class="field" id="cPin" inputmode="numeric" maxlength="8" placeholder="PIN"><button class="btn block" id="cOk" style="margin-top:10px">Unlock</button>`}
    ${pin ? `<div class="list"><div class="li" data-cm="share" style="cursor:pointer"><span class="grow">Share invite link</span></div><div class="li" data-cm="unlink" style="cursor:pointer"><span class="grow">Fix who's who (unlink a phone)</span></div><div class="li" data-cm="reset" style="cursor:pointer"><span class="grow" style="color:#ff9f0a">Reset draft (redraw order, clear picks)</span></div><div class="li" data-cm="delete" style="cursor:pointer"><span class="grow" style="color:#ff453a">Delete pool</span></div><div class="li" data-cm="lock" style="cursor:pointer"><span class="grow" style="color:var(--dim)">Remove commissioner access from this device</span></div></div>` : ''}`, (sh) => {
    const ok = $('#cOk', sh); if (ok) ok.onclick = () => { store.set('pool.' + p.id + '.pin', $('#cPin', sh).value.trim()); closeSheet(); toast('Unlocked — actions will check the PIN'); renderPoolDetail($('#view'), p.id, true); };
  });
}


/* ============ profile pictures ============ */
// Displayed picture for a nickname: their own upload → else the admin's pre-loaded pick → else initials.
const AV = { idx: store.get('avIdx', { own: {}, admin: {} }), uid: store.get('avUid', {}) };
const avKey = (n) => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 20);
async function loadAvatars(rerender) {
  try {
    const sb = await sbClient();
    const [idx, prof] = await Promise.all([api('/api/avatars'), sb.from('sports_profiles').select('id,nick')]);
    AV.idx = idx || { own: {}, admin: {} };
    AV.uid = Object.fromEntries(((prof && prof.data) || []).map((r) => [avKey(r.nick), r.id]));
    store.set('avIdx', AV.idx); store.set('avUid', AV.uid);
    if (rerender && ['pool', 'chat', 'you'].includes(S.tab) && !$('#sheet.on')) render();
  } catch (e) {}
}
function avatarState(nick) {
  const k = avKey(nick), uid = AV.uid[k] || (AUTH.session && k === avKey(ME.nick) ? AUTH.session.user.id : null), own = uid && AV.idx.own[uid], adm = AV.idx.admin[k];
  return { k, uid, own, adm, url: own === 'none' ? null : own ? `/api/avatars/img/own/${uid}?v=${own}` : adm ? `/api/avatars/img/admin/${encodeURIComponent(k)}?v=${adm}` : null };
}
function av(nick, size = 28) {
  const { url } = avatarState(nick);
  let h = 0; for (const c of avKey(nick)) h = (h * 31 + c.charCodeAt(0)) % 360;
  const ini = String(nick || '?').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return `<span class="av" style="--s:${size}px;--h:${h}">${url ? `<img src="${url}" alt="" loading="lazy" onerror="this.remove()">` : ''}<i>${esc(ini)}</i></span>`;
}
let picInput = null;
function pickImage() {
  // iPhone drops the "chosen" event for a file input that isn't in the page, so keep one hidden in the DOM
  return new Promise((resolve) => {
    if (picInput) picInput.remove();
    const inp = (picInput = document.createElement('input'));
    inp.type = 'file'; inp.accept = 'image/*';
    inp.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
    document.body.appendChild(inp);
    let done = false;
    const handle = async () => {
      if (done) return; const f = inp.files && inp.files[0]; if (!f) return; done = true;
      toast('Uploading…');
      try {
        let src;
        try { src = await createImageBitmap(f); } catch (e) {
          const url = URL.createObjectURL(f), img = new Image();
          await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
          src = img; setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
        const S2 = 320, c = document.createElement('canvas'); c.width = c.height = S2;
        const m = Math.min(w, h);
        c.getContext('2d').drawImage(src, (w - m) / 2, (h - m) / 2, m, m, 0, 0, S2, S2);
        resolve(c.toDataURL('image/jpeg', 0.85));
      } catch (e) { toast('That picture didn’t open — try another'); resolve(null); }
      finally { inp.remove(); if (picInput === inp) picInput = null; }
    };
    inp.addEventListener('change', handle);
    inp.addEventListener('input', handle);
    inp.click();
  });
}
async function avatarAction(body, msg) {
  try { AV.idx = await api('/api/avatars', { method: 'POST', body }); store.set('avIdx', AV.idx); if (msg) toast(msg); render(); } catch (e) { toast(e.message); }
}
function myPicSheet() {
  const st = avatarState(ME.nick), adm = !!st.adm;
  sheet(`<div style="display:flex;justify-content:center;margin:6px 0 12px">${av(ME.nick, 96)}</div><h3 style="text-align:center">Your picture</h3>
    <p style="text-align:center">${st.own === 'none' ? 'You’ve chosen no picture.' : st.own ? 'Using your own photo.' : adm ? 'The commish picked this one for you. Keep it, or swap in your own.' : 'Add a photo so the guys see your face in the pool and chat.'}</p>
    <div class="list">
      <div class="li" data-pic="own" style="cursor:pointer"><span class="grow">📷 Choose a photo</span></div>
      ${st.own && adm ? `<div class="li" data-pic="useadmin" style="cursor:pointer"><span class="grow">↩️ Use the commish’s pick</span></div>` : ''}
      ${st.own && st.own !== 'none' && !adm ? `<div class="li" data-pic="clear" style="cursor:pointer"><span class="grow">Remove my photo</span></div>` : ''}
      ${st.own !== 'none' && (st.url) ? `<div class="li" data-pic="hide" style="cursor:pointer"><span class="grow" style="color:#ff6961">No picture (show my initials)</span></div>` : ''}
    </div>`, (sh) => {
    $$('[data-pic]', sh).forEach((b) => (b.onclick = async () => {
      const a = b.dataset.pic; closeSheet();
      if (a === 'own') { const img = await pickImage(); if (img) avatarAction({ action: 'setown', image: img }, 'Picture updated'); }
      else if (a === 'useadmin' || a === 'clear') avatarAction({ action: 'clearown' }, a === 'clear' ? 'Photo removed' : 'Back to the commish’s pick');
      else if (a === 'hide') avatarAction({ action: 'hideown' }, 'Picture hidden');
    }));
  });
}
async function adminPicsSheet() {
  await loadAvatars();
  let pools = []; try { pools = await api('/api/pool'); } catch (e) {}
  const names = new Map();
  try { const sb = await sbClient(); const { data } = await sb.from('sports_profiles').select('nick'); (data || []).forEach((r) => names.set(avKey(r.nick), r.nick)); } catch (e) {}
  await Promise.all(pools.filter((x) => !x.demo).map(async (x) => { try { const p = await api('/api/pool/' + x.id); p.members.forEach((m) => names.has(avKey(m)) || names.set(avKey(m), m)); } catch (e) {} }));
  Object.keys(AV.idx.admin).forEach((k) => names.has(k) || names.set(k, (AV.idx.names || {})[k] || k));
  const rows = [...names.values()].sort((a, b) => a.localeCompare(b));
  sheet(`<h3>Player pictures</h3><p>Pre-load a picture for anyone, even before they sign up. If they upload their own it replaces yours, and they can switch back.</p>
    <div class="list">${rows.map((n) => { const st = avatarState(n); return `<div class="li">${av(n, 36)}<span class="grow"><b>${esc(n)}</b><small>${st.own === 'none' ? 'chose no picture' : st.own ? 'using their own photo' : st.adm ? 'your pick' : 'no picture'}</small></span><button class="btn ghost" style="height:32px;padding:0 12px;font-size:13px" data-apic="${esc(n)}">${st.adm ? 'Change' : 'Set'}</button>${st.adm ? `<button class="xbtn" data-apicx="${esc(n)}" aria-label="Remove">×</button>` : ''}</div>`; }).join('') || '<div class="li"><span class="grow" style="color:var(--dim)">Nobody yet.</span></div>'}</div>
    <div style="display:flex;gap:8px;margin-top:10px"><input class="field" id="apNew" maxlength="20" placeholder="Someone not listed (nickname)" style="flex:1"><button class="btn" id="apAdd" style="height:48px">Set</button></div>`, (sh) => {
    const setFor = async (n) => { const img = await pickImage(); if (!img) return; await avatarAction({ action: 'setadmin', nick: n, image: img, adminKey: store.get('adminKey', null) }, `Picture set for ${n}`); adminPicsSheet(); };
    $$('[data-apic]', sh).forEach((b) => (b.onclick = () => setFor(b.dataset.apic)));
    $$('[data-apicx]', sh).forEach((b) => (b.onclick = async () => { await avatarAction({ action: 'clearadmin', nick: b.dataset.apicx, adminKey: store.get('adminKey', null) }, 'Removed'); adminPicsSheet(); }));
    $('#apAdd', sh).onclick = () => { const n = $('#apNew', sh).value.trim(); if (n) setFor(n); };
  });
}

/* ============ NEWS ============ */
const NEWS = { data: store.get('newsCache', null), t: 0, q: '', mine: store.get('newsMine', false) };
async function loadNews(force) {
  if (!force && NEWS.data && Date.now() - NEWS.t < 60e3) return NEWS.data;
  const d = await api('/api/news'); NEWS.data = d; NEWS.t = Date.now();
  try { store.set('newsCache', { ...d, items: d.items.slice(0, 80), injuries: [] }); } catch (e) {}
  return d;
}
const sinceStr = (t) => { const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? 'now' : m < 60 ? m + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; };
const mineFirst = (teams) => (teams || []).some((t) => ME.nhl.includes(t));
const teamDots = (teams) => (teams || []).slice(0, 4).map((t) => `<img class="tl" src="${nhlLogo(t)}" alt="${t}" title="${t}">`).join('');
function newsCard(it) {
  return `<a class="nc" href="${esc(it.url)}" target="_blank" rel="noopener"><div class="nb"><div class="nm">${it.kind === 'rumor' ? '<span class="rum">TRADE TALK</span>' : ''}<b>${esc(it.src)}</b> · ${sinceStr(it.at)}${teamDots(it.teams)}</div><div class="nt">${esc(it.title)}</div>${it.summary ? `<div class="ns">${esc(it.summary)}</div>` : ''}</div>${it.img ? `<img class="ni" src="${esc(it.img)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</a>`;
}
function moveRow(it) {
  const t = it.teams && it.teams[0];
  return `<div class="mv ${it.trade ? 'trade' : ''}">${t ? `<img class="tl lg" src="${nhlLogo(t)}" alt="">` : ''}<div class="grow"><div class="nm">${it.trade ? '<span class="rum hot">TRADE</span>' : ''}<b>${esc(it.src)}</b> · ${sinceStr(it.at)}</div><div class="md">${esc(it.title)}</div></div></div>`;
}
function injRow(i) { return `<div class="mv"><div class="grow"><div class="md"><b>${esc(i.name)}</b>${i.pos ? ` <span class="dim">${esc(i.pos)}</span>` : ''} <span class="st ${/out|ir|reserve/i.test(i.status) ? 'out' : ''}">${esc(i.status)}</span></div>${i.comment ? `<div class="ns">${esc(i.comment)}</div>` : ''}${i.ret ? `<div class="nm">Expected back ${esc(new Date(String(i.ret).slice(0, 10) + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}</div>` : ''}</div></div>`; }
async function renderNews(v) {
  const seg = S.newsSeg || 'latest';
  v.innerHTML = `<div class="wrap"><div class="head"><div><div class="sub">AROUND THE LEAGUE</div><h1>News</h1></div></div>
    <input class="field search" id="nq" type="search" placeholder="Search a player or team" value="${esc(NEWS.q)}" autocomplete="off">
    <div style="margin:12px 0">${segHTML('newsseg', [['latest', 'Latest'], ['moves', 'Trade Watch'], ['injuries', 'Injuries']], seg, true)}</div>
    ${ME.nhl.length ? `<label class="rtoggle mine"><input type="checkbox" id="nmine" ${NEWS.mine ? 'checked' : ''}><span>Only my teams (${ME.nhl.join(', ')})</span></label>` : ''}
    <div id="nl">${NEWS.data ? '' : '<div class="skel"></div><div class="skel"></div>'}</div></div>`;
  placeSegs(v);
  const draw = () => {
    const el = $('#nl'); if (!el || !NEWS.data) return;
    const d = NEWS.data, q = NEWS.q.trim().toLowerCase();
    const match = (...xs) => !q || xs.join(' ').toLowerCase().includes(q);
    const mineOk = (teams) => !NEWS.mine || mineFirst(teams);
    const items = d.items || [];
    let html = '';
    if (q) {
      const n = items.filter((i) => match(i.title, i.summary, (i.teams || []).join(' '), i.src));
      const inj = (d.injuries || []).filter((i) => match(i.name, i.team, i.status, i.comment || ''));
      html = (inj.length ? `<div class="lbl">Injuries</div><div class="list">${inj.slice(0, 20).map((i) => injRow(i).replace('<div class="grow">', `<img class="tl lg" src="${nhlLogo(i.team)}" alt=""><div class="grow">`)).join('')}</div>` : '')
        + (n.length ? `<div class="lbl">Stories & moves</div>${n.slice(0, 60).map((i) => (i.kind === 'move' ? `<div class="list">${moveRow(i)}</div>` : newsCard(i))).join('')}` : '')
        || `<div class="empty">Nothing on “${esc(NEWS.q)}” in the last 10 days.</div>`;
    } else if (seg === 'latest') {
      const n = items.filter((i) => i.kind !== 'move' && mineOk(i.teams));
      const mine = NEWS.mine ? [] : n.filter((i) => mineFirst(i.teams)).slice(0, 3);
      html = (mine.length ? `<div class="lbl">Your teams</div>${mine.map(newsCard).join('')}<div class="lbl">Everything</div>` : '') + (n.filter((i) => !mine.includes(i)).map(newsCard).join('') || '<div class="empty">No stories yet.</div>');
    } else if (seg === 'moves') {
      const mv = items.filter((i) => i.kind === 'move' && mineOk(i.teams));
      const trades = mv.filter((i) => i.trade), rum = items.filter((i) => i.kind === 'rumor' && mineOk(i.teams));
      html = (trades.length ? `<div class="lbl">Trades</div><div class="list">${trades.slice(0, 15).map(moveRow).join('')}</div>` : '')
        + `<div class="lbl">Rumours & reports</div>${rum.slice(0, 25).map(newsCard).join('') || '<div class="empty" style="padding:14px 6px;text-align:left">Quiet on the rumour front.</div>'}`
        + `<div class="lbl">All roster moves</div><div class="list">${mv.filter((i) => !i.trade).slice(0, 40).map(moveRow).join('') || '<div class="li"><span class="grow" style="color:var(--dim)">No moves yet.</span></div>'}</div>`;
    } else {
      const by = {};
      (d.injuries || []).filter((i) => mineOk([i.team])).forEach((i) => (by[i.team] = by[i.team] || []).push(i));
      const teams = Object.keys(by).sort((a, b) => (ME.nhl.includes(b) - ME.nhl.includes(a)) || a.localeCompare(b));
      html = teams.map((t) => `<div class="lbl inj"><img class="tl lg" src="${nhlLogo(t)}" alt="">${esc((NHL.teams.find((x) => x.abbrev === t) || {}).name || t)} <span class="dim">${by[t].length}</span></div><div class="list">${by[t].sort((a, b) => b.date - a.date).map(injRow).join('')}</div>`).join('') || '<div class="empty">No injuries listed.</div>';
    }
    el.innerHTML = html + `<div class="empty" style="padding:18px 6px 4px;font-size:12px;text-align:left">From ESPN, NHL.com, Daily Faceoff, Sportsnet and the Free Press. Tap a story to read it at the source. Updated ${d.updated ? (sinceStr(d.updated) === 'now' ? 'just now' : sinceStr(d.updated) + ' ago') : '—'}.</div>`;
  };
  draw();
  const qi = $('#nq'); qi.oninput = () => { NEWS.q = qi.value; draw(); };
  const mi = $('#nmine'); if (mi) mi.onchange = () => { NEWS.mine = mi.checked; store.set('newsMine', NEWS.mine); draw(); };
  try { await loadNews(); if (S.tab === 'news') draw(); } catch (e) { const el = $('#nl'); if (el && !NEWS.data) el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
setInterval(() => { if (S.tab === 'news' && document.visibilityState === 'visible') loadNews(true).then(() => { if (S.tab === 'news' && !$('#sheet.on') && document.activeElement?.id !== 'nq') renderNews($('#view')); }).catch(() => {}); }, 180000);

/* ============ POOL RECORDS ============ */
// Game W-L = every playoff game your teams play (from the series score, e.g. 4–2). Series W-L = series your teams win or lose.
const rkey = (n) => String(n || '').trim().toLowerCase();
function poolRecord(p, br) {
  const own = ownerMap(p), per = {};
  const get = (n) => per[rkey(n)] || (per[rkey(n)] = { name: n, gw: 0, gl: 0, sw: 0, sl: 0, r1: 0, sweeps: 0, swept: 0, civil: 0, h2h: {} });
  p.members.forEach(get);
  let champ = null, finalDone = false;
  for (const s of (br && br.series) || []) {
    const t = s.topSeedTeam, b = s.bottomSeedTeam; if (!t || !b) continue;
    const tw = s.topSeedWins || 0, bw = s.bottomSeedWins || 0, done = !!s.winningTeamId;
    const ot = own[t.abbrev], ob = own[b.abbrev];
    const side = (o, team, w, l, opp) => {
      if (!o) return; const r = get(o), won = done && s.winningTeamId === team.id;
      r.gw += w; r.gl += l;
      if (done) { if (won) { r.sw++; if (l === 0) r.sweeps++; } else { r.sl++; if (w === 0) r.swept++; if (s.playoffRound === 1) r.r1++; } }
      if (opp && rkey(opp) !== rkey(o)) { const h = r.h2h[rkey(opp)] || (r.h2h[rkey(opp)] = { name: opp, gw: 0, gl: 0, sw: 0, sl: 0 }); h.gw += w; h.gl += l; if (done) won ? h.sw++ : h.sl++; }
    };
    side(ot, t, tw, bw, ob); side(ob, b, bw, tw, ot);
    if (ot && ob && rkey(ot) === rkey(ob)) get(ot).civil++;
    if (s.playoffRound === 4 && done) { finalDone = true; champ = own[(s.winningTeamId === t.id ? t : b).abbrev] || null; }
  }
  let second = null;
  if (finalDone) { const tbl = poolTable({ ...p, demo: false }, br); second = tbl[1] ? tbl[1].name : null; }
  return { id: p.id, name: p.name, season: p.season, demo: !!p.demo, per, champ, second, done: finalDone };
}
async function loadRecords() {
  const [list, rec] = await Promise.all([api('/api/pool'), api('/api/records')]);
  const practice = isPoolAdmin() && store.get('recPractice', false);
  const use = list.filter((x) => x.drawn && x.picks > 0 && (practice || !x.demo));
  const pools = (await Promise.all(use.map(async (x) => { try { const p = await api('/api/pool/' + x.id); const br = await bracket(p.season); return br && (br.series || []).length ? poolRecord(p, br) : null; } catch (e) { return null; } }))).filter(Boolean);
  return { past: rec.past || [], pools, practice };
}
function aggregateRecords({ past, pools }) {
  const all = {};
  const get = (n) => all[rkey(n)] || (all[rkey(n)] = { name: canon[rkey(n)] || n, titles: 0, seconds: 0, years: 0, gw: 0, gl: 0, sw: 0, sl: 0, r1: 0, sweeps: 0, swept: 0, civil: 0, h2h: {} });
  // champions wall: typed-in winners, plus finished pools (a typed-in year wins over a pool of the same year)
  // spell names the way they appear in the pools ("dan" typed in → "Dan")
  const canon = {}; for (const x of [...past].sort((a, b) => a.year - b.year)) for (const n of [x.name, x.second]) if (n) canon[rkey(n)] = n; if (ME.nick) canon[rkey(ME.nick)] = ME.nick; for (const pr of [...pools].sort((a, b) => a.season - b.season)) for (const r of Object.values(pr.per)) canon[rkey(r.name)] = r.name;
  const nm = (n) => (n ? canon[rkey(n)] || n : n);
  const wall = past.map((x) => ({ ...x, name: nm(x.name), second: nm(x.second), manual: true }));
  const typedYears = new Set(past.map((x) => x.year));
  for (const pr of pools) if (pr.done && pr.champ && !typedYears.has(pr.season)) wall.push({ year: pr.season, name: pr.champ, second: pr.second, demo: pr.demo, pool: pr.name });
  wall.sort((a, b) => b.year - a.year);
  for (const w of wall) { get(w.name).titles++; if (w.second) get(w.second).seconds++; }
  for (const pr of pools) for (const r of Object.values(pr.per)) {
    const a = get(r.name); a.years++;
    for (const k of ['gw', 'gl', 'sw', 'sl', 'r1', 'sweeps', 'swept', 'civil']) a[k] += r[k];
    for (const [ok, h] of Object.entries(r.h2h)) { const x = a.h2h[ok] || (a.h2h[ok] = { name: h.name, gw: 0, gl: 0, sw: 0, sl: 0 }); for (const k of ['gw', 'gl', 'sw', 'sl']) x[k] += h[k]; }
  }
  const people = Object.values(all);
  for (const a of people) { a.gp = a.gw + a.gl; a.pct = a.gp ? a.gw / a.gp : null; a.sp = a.sw + a.sl; a.spct = a.sp ? a.sw / a.sp : null; a.hw = 0; a.hl = 0; for (const h of Object.values(a.h2h)) { a.hw += h.gw; a.hl += h.gl; } }
  return { wall, people };
}
const pct3 = (x) => (x == null ? '—' : x === 1 ? '1.000' : x.toFixed(3).replace(/^0/, ''));
const wl = (w, l) => `${w}–${l}`;
function awardsFor(people) {
  const played = people.filter((a) => a.gp > 0);
  // tb = tie-breaker: among people tied on the main number, the highest tb takes it
  const pick = (arr, val, dir = 1, tb) => { const vals = arr.map(val).filter((v) => v != null); if (!vals.length) return null; const best = dir > 0 ? Math.max(...vals) : Math.min(...vals); let who = arr.filter((a) => val(a) === best); if (tb && who.length > 1) { const m = Math.max(...who.map(tb)); who = who.filter((a) => tb(a) === m); } return { best, who }; };
  const defs = [
    ['👑', 'The Dynasty', 'Most pool titles', () => pick(people, (a) => a.titles || null, 1, (a) => a.seconds), (a, v) => `${v} title${v > 1 ? 's' : ''}`],
    ['💐', 'Always the Bridesmaid', 'Most second-place finishes', () => pick(people, (a) => a.seconds || null), (a, v) => `${v}× runner-up`],
    ['🔥', 'Hot Hand', 'Best game win %', () => pick(played, (a) => a.pct, 1, (a) => a.gw), (a) => `${wl(a.gw, a.gl)} · ${pct3(a.pct)}`],
    ['🍁', 'The Leafs Award', 'Worst game win % — a proud tradition', () => pick(played.filter((a) => a.gl), (a) => a.pct, -1, (a) => a.gl), (a) => `${wl(a.gw, a.gl)} · ${pct3(a.pct)}`],
    ['🥊', 'Punching Bag', 'Most games lost', () => pick(played, (a) => a.gl || null, 1, (a) => -a.gw), (a) => `${a.gl} losses`],
    ['🏁', 'The Closer', 'Most series won', () => pick(played, (a) => a.sw || null, 1, (a) => a.gw - a.gl), (a) => `${wl(a.sw, a.sl)} in series`],
    ['🚪', 'Exit Interview', 'Most series lost', () => pick(played, (a) => a.sl || null, 1, (a) => -a.sw * 100 - (a.gw - a.gl)), (a) => `${a.sl} series lost`],
    ['⛳', 'Early Tee Time', 'Most first-round exits', () => pick(played, (a) => a.r1 || null, 1, (a) => -a.sw * 100 - (a.gw - a.gl)), (a) => `${a.r1} out in Round 1`],
    ['🧹', 'Broom Closet', 'Most sweeps', () => pick(played, (a) => a.sweeps || null, 1, (a) => a.sw), (a) => `${a.sweeps} sweep${a.sweeps > 1 ? 's' : ''}`],
    ['🫠', 'Swept Under the Rug', 'Most times swept', () => pick(played, (a) => a.swept || null, 1, (a) => -a.sw), (a) => `swept ${a.swept}×`],
    ['😈', 'Head-to-Head Bully', 'Best record against the boys', () => pick(played.filter((a) => a.hw + a.hl), (a) => a.hw - a.hl || null, 1, (a) => a.hw), (a) => `${wl(a.hw, a.hl)} head-to-head`],
    ['⚔️', 'Civil War', 'Own two teams met each other', () => pick(played, (a) => a.civil || null), (a) => `${a.civil}×`],
  ];
  return defs.map(([icon, title, desc, f, line]) => { const r = f(); return r && r.who.length ? { icon, title, desc, who: r.who, line: (a) => line(a, r.best) } : null; }).filter(Boolean);
}
async function renderRecords(el) {
  let data;
  try { data = await loadRecords(); } catch (e) { el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (S.tab !== 'pool' || S.poolTop !== 'records') return;
  S.rec = data;
  const { wall, people } = aggregateRecords(data);
  const admin = isPoolAdmin();
  const latest = [...data.pools].sort((a, b) => b.season - a.season || a.demo - b.demo)[0];
  const meK = rkey(ME.nick);
  const nameCell = (a) => `${av(a.name, 22)} <b>${esc(a.name)}</b>${rkey(a.name) === meK ? ' <span class="owner">you</span>' : ''}`;
  const yearRows = latest ? Object.values(latest.per).map((r) => ({ ...r, gp: r.gw + r.gl, pct: r.gw + r.gl ? r.gw / (r.gw + r.gl) : null })).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || b.gw - a.gw || b.sw - a.sw) : [];
  const games = people.filter((a) => a.gp).sort((a, b) => b.pct - a.pct || b.gw - a.gw || b.titles - a.titles);
  const series = people.filter((a) => a.sp).sort((a, b) => b.sw - a.sw || (b.spct ?? 0) - (a.spct ?? 0) || a.sl - b.sl);
  const awards = awardsFor(people);
  const table = (head, rows) => `<div class="rt"><div class="rh">${head}</div>${rows.join('')}</div>`;
  el.innerHTML = `
    ${admin ? `<label class="rtoggle"><input type="checkbox" id="recPr" ${data.practice ? 'checked' : ''}><span>Include practice pools <small>(admin preview, only you see this)</small></span></label>` : ''}
    <div class="lbl">🏆 Champions</div>
    ${wall.length ? `<div class="list wall">${wall.map((w) => `<div class="li"><span class="yr">${w.year}</span>${av(w.name, 34)}<div class="grow"><b>${esc(w.name)}</b><small>${w.second ? `Runner-up: ${esc(w.second)}` : w.manual ? 'Added by the commish' : ''}${w.demo ? ' · practice' : ''}${w.note ? ' · ' + esc(w.note) : ''}</small></div>${admin && w.manual ? `<button class="xbtn" data-rec-del="${w.id}" aria-label="Remove">×</button>` : '<span style="font-size:20px">🏆</span>'}</div>`).join('')}</div>` : `<div class="empty" style="padding:14px 6px;text-align:left">No champions yet. ${admin ? 'Add past winners below.' : 'The first one gets crowned in June.'}</div>`}
    ${admin ? '<button class="btn ghost block" data-rec-add style="margin-top:10px;height:44px">+ Add past winner</button>' : ''}

    <div class="lbl">${latest ? `${latest.season} pool${latest.demo ? ' (practice)' : ''}` : 'This year'}</div>
    ${latest ? table('<span>#</span><span class="g">Name</span><span>Games</span><span>Pct</span><span>Series</span>', yearRows.map((r, i) => `<div class="rr" data-rec-person="${esc(rkey(r.name))}"><span class="pos">${latest.champ && rkey(latest.champ) === rkey(r.name) ? '🏆' : i + 1}</span><span class="g">${nameCell(r)}</span><span>${wl(r.gw, r.gl)}</span><span>${pct3(r.pct)}</span><span>${wl(r.sw, r.sl)}</span></div>`)) : '<div class="empty" style="padding:14px 6px;text-align:left">Records start counting once this year’s pool is drafted and games are played.</div>'}

    <div class="lbl">All-time · games</div>
    ${games.length ? table('<span>#</span><span class="g">Name</span><span>W–L</span><span>Pct</span><span>🏆</span>', games.map((a, i) => `<div class="rr" data-rec-person="${esc(rkey(a.name))}"><span class="pos">${i + 1}</span><span class="g">${nameCell(a)}<small>${a.years} pool${a.years > 1 ? 's' : ''}</small></span><span>${wl(a.gw, a.gl)}</span><span>${pct3(a.pct)}</span><span>${a.titles || ''}</span></div>`)) : '<div class="empty" style="padding:14px 6px;text-align:left">Nothing yet. Every playoff game your teams play counts from here on.</div>'}

    <div class="lbl">All-time · series</div>
    ${series.length ? table('<span>#</span><span class="g">Name</span><span>W–L</span><span>Pct</span><span>R1 out</span>', series.map((a, i) => `<div class="rr" data-rec-person="${esc(rkey(a.name))}"><span class="pos">${i + 1}</span><span class="g">${nameCell(a)}</span><span>${wl(a.sw, a.sl)}</span><span>${pct3(a.spct)}</span><span>${a.r1 || ''}</span></div>`)) : '<div class="empty" style="padding:14px 6px;text-align:left">Series records show up once the first series ends.</div>'}
    ${games.length ? '<div class="empty" style="padding:6px 6px 0;text-align:left;font-size:12px">Tap a name for their head-to-head record.</div>' : ''}

    <div class="lbl">Awards</div>
    ${awards.length ? `<div class="awards">${awards.map((w) => `<div class="aw"><div class="ai">${w.icon}<span class="avs">${w.who.slice(0, 3).map((a) => av(a.name, 26)).join('')}</span></div><div class="at">${w.title}</div><div class="aw-who">${w.who.length > 3 ? `${w.who.length}-way tie<small>${w.who.map((a) => esc(a.name)).join(', ')}</small>` : w.who.map((a) => esc(a.name)).join(' & ')}</div><div class="as">${esc(w.line(w.who[0]))}</div><div class="ad">${w.desc}</div></div>`).join('')}</div>` : '<div class="empty" style="padding:14px 6px;text-align:left">Awards get handed out once there are results. Nobody’s safe.</div>'}
    <div class="empty" style="padding:18px 6px 4px;text-align:left;font-size:12px">Games: every playoff game your two teams play counts as a win or loss for you. Series: each series your teams win or lose. All-time counts from the ${Math.min(...data.pools.map((x) => x.season), new Date().getFullYear() + 1)} playoffs on.</div>`;
  const t = $('#recPr', el); if (t) t.onchange = () => { store.set('recPractice', t.checked); renderRecords(el); };
}
function recPersonSheet(k) {
  const { people } = aggregateRecords(S.rec || { past: [], pools: [] });
  const a = people.find((x) => rkey(x.name) === k); if (!a) return;
  const hs = Object.values(a.h2h).sort((x, y) => (y.gw - y.gl) - (x.gw - x.gl));
  sheet(`<div style="display:flex;align-items:center;gap:12px;margin-bottom:6px">${av(a.name, 52)}<h3 style="margin:0">${esc(a.name)}</h3></div><p>${a.titles ? `${'🏆'.repeat(Math.min(a.titles, 6))} ${a.titles} title${a.titles > 1 ? 's' : ''} · ` : ''}Games ${wl(a.gw, a.gl)} · Series ${wl(a.sw, a.sl)}</p>
    <div class="lbl">Head-to-head</div>
    ${hs.length ? `<div class="rt"><div class="rh"><span class="g">vs</span><span>Games</span><span>Series</span></div>${hs.map((h) => `<div class="rr"><span class="g">${av(h.name, 22)} <b>${esc(h.name)}</b></span><span class="${h.gw > h.gl ? 'up' : h.gw < h.gl ? 'dn' : ''}">${wl(h.gw, h.gl)}</span><span>${wl(h.sw, h.sl)}</span></div>`).join('')}</div>` : '<div class="empty" style="padding:10px 0;text-align:left">Their teams haven’t faced anyone else’s yet.</div>'}
    <button class="btn ghost block" style="margin-top:14px" onclick="closeSheet()">Done</button>`);
}
function addWinnerSheet() {
  sheet(`<h3>Add a past winner</h3><p>For the years before the app. Everyone sees these on the Champions list.</p>
    <input class="field" id="wYear" inputmode="numeric" maxlength="4" placeholder="Year (e.g. 2024)" style="margin-bottom:10px">
    <input class="field" id="wName" maxlength="20" placeholder="Champion's nickname" style="margin-bottom:10px">
    <input class="field" id="wSecond" maxlength="20" placeholder="Runner-up (optional)" style="margin-bottom:10px">
    <input class="field" id="wNote" maxlength="60" placeholder="Note (optional, e.g. rode the Panthers)">
    <button class="btn block" id="wOk" style="margin-top:12px">Add</button>`, (sh) => {
    $('#wOk', sh).onclick = async () => {
      try { await api('/api/records', { method: 'POST', body: { action: 'addwinner', adminKey: store.get('adminKey', null), year: $('#wYear', sh).value, name: $('#wName', sh).value, second: $('#wSecond', sh).value, note: $('#wNote', sh).value } }); closeSheet(); toast('Added'); renderRecords($('#pl')); }
      catch (e) { toast(e.message); }
    };
  });
}


/* ============ GAME STATS ============ */
const STAT_LABEL = { sog: 'Shots on goal', faceoffWinningPctg: 'Faceoff %', faceoffWins: 'Faceoffs won', powerPlay: 'Power play', powerPlayPctg: 'Power play %', pim: 'Penalty minutes', hits: 'Hits', blockedShots: 'Blocked shots', giveaways: 'Giveaways', takeaways: 'Takeaways' };
const camel = (k) => STAT_LABEL[k] || k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
function numOf(v) { if (v == null) return 0; if (typeof v === 'number') return v; const m = String(v).match(/^(\d+)\s*\/\s*(\d+)$/); return m ? +m[1] : parseFloat(v) || 0; }
function fmtStat(k, v) { if (v == null) return '—'; if (/Pctg$/.test(k)) return Math.round(+v * 100) + '%'; return esc(String(v)); }
function cmpRow(label, av, hv, na, nh, ca, ch, invert) {
  const tot = na + nh || 1, aw = (na / tot) * 100;
  const lead = invert ? (na < nh ? 'a' : nh < na ? 'h' : '') : (na > nh ? 'a' : nh > na ? 'h' : '');
  return `<div class="cmp"><div class="cv ${lead === 'a' ? 'lead' : ''}">${av}</div><div class="cl">${label}<div class="cb"><i style="width:${aw}%;background:${ca}"></i><i style="width:${100 - aw}%;background:${ch}"></i></div></div><div class="cv r ${lead === 'h' ? 'lead' : ''}">${hv}</div></div>`;
}
/** shot quality from play-by-play: attempts, high-danger chances and a simple expected-goals estimate */
function shotQuality(g, pbp) {
  const hid = (pbp.homeTeam || {}).id, out = { a: { att: 0, hd: 0, xg: 0, sog: 0 }, h: { att: 0, hd: 0, xg: 0, sog: 0 } };
  for (const p of pbp.plays || []) {
    const t = p.typeDescKey, d = p.details || {};
    if (!['shot-on-goal', 'goal', 'missed-shot', 'blocked-shot'].includes(t)) continue;
    const pd = p.periodDescriptor || {}; if (pd.periodType === 'SO') continue;
    const home = (t === 'blocked-shot' ? d.eventOwnerTeamId !== hid : d.eventOwnerTeamId === hid);
    const side = home ? out.h : out.a; side.att++;
    if (t === 'blocked-shot' || d.xCoord == null) continue;
    if (t !== 'missed-shot') side.sog++;
    const netX = d.xCoord >= 0 ? 89 : -89, dx = Math.abs(netX - d.xCoord), dy = Math.abs(d.yCoord || 0);
    const dist = Math.hypot(dx, dy), ang = Math.atan2(dy, Math.max(dx, .1)) * 180 / Math.PI;
    let xg = 0.42 * Math.exp(-dist / 13) * Math.max(0.15, 1 - ang / 100);
    if (/rebound|tip|deflect/i.test(d.shotType || '')) xg *= 1.5;
    side.xg += Math.min(0.6, Math.max(0.01, xg));
    if (dist < 25 && ang < 50) side.hd++;
  }
  return out;
}
function statsTab(g, pg) {
  if (nhlStatus(g).pre) return '<div class="empty"><div class="big">📊</div>Live stats start when the puck drops.</div>';
  const rail = pg.rail, pbp = pg.pbp;
  if (!rail && !pbp) return '<div class="wrap"><div class="skel" style="height:320px"></div></div>';
  const a = g.awayTeam, h = g.homeTeam, [ca, ch] = gameColors(a.abbrev, h.abbrev);
  const head = `<div class="cmp head"><div class="cv"><img src="${nhlLogo(a.abbrev)}" alt=""></div><div class="cl"></div><div class="cv r"><img src="${nhlLogo(h.abbrev)}" alt=""></div></div>`;
  let html = '';
  if (pbp) {
    const q = shotQuality(g, pbp);
    html += `<div class="panel"><h4>Chances</h4>${head}
      ${cmpRow('Expected goals (est.)', q.a.xg.toFixed(2), q.h.xg.toFixed(2), q.a.xg, q.h.xg, ca, ch)}
      ${cmpRow('High-danger chances', q.a.hd, q.h.hd, q.a.hd, q.h.hd, ca, ch)}
      ${cmpRow('Shot attempts', q.a.att, q.h.att, q.a.att, q.h.att, ca, ch)}
      <div class="note">Expected goals is our own estimate from shot distance and angle. High-danger = from the slot.</div></div>`;
  }
  const tgs = (rail && rail.teamGameStats) || [];
  if (tgs.length) {
    const invert = new Set(['pim', 'giveaways']);
    html += `<div class="panel"><h4>Team stats</h4>${head}${tgs.filter((r) => r.category !== 'faceoffWins' && r.category !== 'powerPlayPctg').map((r) => cmpRow(camel(r.category), fmtStat(r.category, r.awayValue), fmtStat(r.category, r.homeValue), numOf(r.awayValue), numOf(r.homeValue), ca, ch, invert.has(r.category))).join('')}</div>`;
  }
  const lsp = (rail && rail.linescore && rail.linescore.byPeriod) || [], sbp = (rail && rail.shotsByPeriod) || [];
  if (lsp.length || sbp.length) {
    const pers = (lsp.length ? lsp : sbp).map((x) => x.periodDescriptor || { number: x.period });
    const val = (arr, i, side) => { const r = arr[i]; return r == null ? '—' : (r[side] ?? r[side + 'Score'] ?? r[side + 'Value'] ?? '—'); };
    html += `<div class="panel" style="overflow-x:auto"><h4>By period</h4><table class="t"><thead><tr><th></th>${pers.map((d) => `<th>${periodLabel(d) || d.number}</th>`).join('')}<th>T</th></tr></thead><tbody>
      ${['away', 'home'].map((side) => { const t = side === 'away' ? a : h; return `<tr><td class="nm"><div class="tm2"><img src="${nhlLogo(t.abbrev)}" alt="">Goals</div></td>${pers.map((_, i) => `<td>${val(lsp, i, side)}</td>`).join('')}<td><b>${t.score ?? 0}</b></td></tr><tr><td class="nm" style="color:var(--dim)"><div class="tm2"><span style="width:24px"></span>Shots</div></td>${pers.map((_, i) => `<td style="color:var(--dim)">${val(sbp, i, side)}</td>`).join('')}<td style="color:var(--dim)">${t.sog ?? ''}</td></tr>`; }).join('')}
    </tbody></table></div>`;
  }
  const box = pg.box && pg.box.playerByGameStats;
  if (box) {
    const top = (side) => [...(box[side].forwards || []), ...(box[side].defense || [])];
    const leader = (key, label, fmt = (v) => v) => { const all = [...top('awayTeam').map((p) => ({ ...p, ab: a.abbrev })), ...top('homeTeam').map((p) => ({ ...p, ab: h.abbrev }))].filter((p) => p[key] != null); const b = all.sort((x, y) => (y[key] || 0) - (x[key] || 0))[0]; return b && b[key] ? `<div class="li" style="padding-left:0;padding-right:0"><img src="${nhlLogo(b.ab)}" style="width:26px;height:26px" alt=""><span class="grow">${esc((b.name || {}).default || '')}<small>${label}</small></span><b>${fmt(b[key])}</b></div>` : ''; };
    const toiS = (s) => { const [m, x] = String(s).split(':').map(Number); return m * 60 + (x || 0); };
    const allP = [...top('awayTeam').map((p) => ({ ...p, ab: a.abbrev })), ...top('homeTeam').map((p) => ({ ...p, ab: h.abbrev }))];
    const iron = allP.sort((x, y) => toiS(y.toi || '0:0') - toiS(x.toi || '0:0'))[0];
    html += `<div class="panel"><h4>Game leaders</h4><div class="list" style="background:none;box-shadow:none">${leader('points', 'Points')}${leader('sog', 'Shots')}${leader('hits', 'Hits')}${leader('blockedShots', 'Blocks')}${iron ? `<div class="li" style="padding-left:0;padding-right:0"><img src="${nhlLogo(iron.ab)}" style="width:26px;height:26px" alt=""><span class="grow">${esc((iron.name || {}).default || '')}<small>Most ice time</small></span><b>${iron.toi}</b></div>` : ''}</div></div>`;
  }
  return html || '<div class="empty">Stats are loading…</div>';
}
function feedTab(g, pbp) {
  if (nhlStatus(g).pre) return '<div class="empty"><div class="big">📜</div>The play-by-play starts at puck drop.</div>';
  if (!pbp) return '<div class="wrap"><div class="skel" style="height:300px"></div></div>';
  const roster = Object.fromEntries((pbp.rosterSpots || []).map((r) => [r.playerId, `${((r.firstName || {}).default || '')[0] || ''}. ${(r.lastName || {}).default || ''}`]));
  const teamOf = { [(pbp.homeTeam || {}).id]: g.homeTeam.abbrev, [(pbp.awayTeam || {}).id]: g.awayTeam.abbrev };
  const P = (id) => roster[id] || '';
  const key = S.feedView !== 'all';
  const ICON = { goal: '🚨', 'shot-on-goal': '🎯', 'missed-shot': '↗️', 'blocked-shot': '🛡️', hit: '💥', penalty: '⛔', faceoff: '⚪', giveaway: '🔻', takeaway: '🔺', 'period-start': '▶️', 'period-end': '⏸️', 'game-end': '🏁', stoppage: '⏱️' };
  const line = (p) => {
    const d = p.details || {}, t = p.typeDescKey, tm = teamOf[d.eventOwnerTeamId] || '';
    switch (t) {
      case 'goal': return `<b>GOAL ${tm}</b> · ${esc(P(d.scoringPlayerId))}${d.assist1PlayerId ? ` (${esc(P(d.assist1PlayerId))}${d.assist2PlayerId ? ', ' + esc(P(d.assist2PlayerId)) : ''})` : ''}`;
      case 'shot-on-goal': return `${tm} shot · ${esc(P(d.shootingPlayerId))}${d.shotType ? ` <span class="dimx">${esc(d.shotType)}</span>` : ''} — saved by ${esc(P(d.goalieInNetId))}`;
      case 'missed-shot': return `${tm} missed · ${esc(P(d.shootingPlayerId))} <span class="dimx">${esc((d.reason || '').replace(/-/g, ' '))}</span>`;
      case 'blocked-shot': return `${tm} block · ${esc(P(d.blockingPlayerId))} on ${esc(P(d.shootingPlayerId))}`;
      case 'hit': return `${tm} hit · ${esc(P(d.hittingPlayerId))} on ${esc(P(d.hitteePlayerId))}`;
      case 'penalty': return `<b>${tm} penalty</b> · ${esc(P(d.committedByPlayerId) || 'bench')} — ${esc((d.descKey || '').replace(/-/g, ' '))} (${d.duration || 2} min)`;
      case 'faceoff': return `Faceoff won by ${esc(P(d.winningPlayerId))} <span class="dimx">${tm}</span>`;
      case 'giveaway': return `${tm} giveaway · ${esc(P(d.playerId))}`;
      case 'takeaway': return `${tm} takeaway · ${esc(P(d.playerId))}`;
      case 'period-start': return `<b>Start of the ${periodLabel(p.periodDescriptor)}</b>`;
      case 'period-end': return `<b>End of the ${periodLabel(p.periodDescriptor)}</b>`;
      case 'game-end': return '<b>Final</b>';
      default: return null;
    }
  };
  const keyTypes = new Set(['goal', 'penalty', 'period-start', 'period-end', 'game-end', 'shot-on-goal']);
  const rows = (pbp.plays || []).filter((p) => !key || keyTypes.has(p.typeDescKey)).slice().reverse().slice(0, 160).map((p) => { const l = line(p); return l ? `<div class="fe ${p.typeDescKey}"><span class="ic">${ICON[p.typeDescKey] || '•'}</span><span class="tx">${l}</span><span class="tm">${periodLabel(p.periodDescriptor)} ${p.timeInPeriod || ''}</span></div>` : ''; }).join('');
  return `<div class="wrap" style="margin-bottom:10px">${segHTML('feedv', [['key', 'Key plays'], ['all', 'Everything']], key ? 'key' : 'all', true)}</div><div class="panel feed">${rows || '<div class="empty">Nothing yet.</div>'}</div>`;
}

/* ============ POOL POT ============ */
function drawPot(pv, p, br) {
  const buy = p.buyIn || 0, paid = new Set(p.paid || []), admin = !!poolPin(p.id);
  if (!buy) { pv.innerHTML = `<div class="empty"><div class="big">💰</div>No buy-in set for this pool.${admin ? '<br><br><button class="btn" data-setbuy>Set a buy-in</button>' : ''}</div>`; return; }
  const N = p.members.length, pot = buy * N, inPot = buy * paid.size;
  const rows = p.picks.length ? poolTable(p, br) : p.members.map((name, mi) => ({ name, mi }));
  const first = rows[0], second = rows[1];
  const started = p.picks.length && (br && (br.series || []).some((s) => s.winningTeamId));
  pv.innerHTML = `<div class="pot">
      <div class="k">THE POT</div><div class="amt">$${inPot}<small> of $${pot}</small></div>
      <div class="bar2" style="height:8px;margin-top:10px"><i style="width:${(paid.size / N) * 100}%;background:var(--good)"></i></div>
      <p>${paid.size} of ${N} paid · $${buy} each</p>
      <div class="pay"><div><small>🏆 WINNER GETS</small><b>$${pot - buy}</b>${started && first ? `<span>${esc(first.name)} if it ended now</span>` : ''}</div><div><small>🥈 SECOND GETS</small><b>$${buy} back</b>${started && second ? `<span>${esc(second.name)} if it ended now</span>` : ''}</div></div>
    </div>
    <div class="lbl">Who's paid${admin ? ' <span style="text-transform:none;letter-spacing:0;font-weight:500">· tap to mark</span>' : ''}</div>
    <div class="list">${p.members.map((m, i) => `<div class="li" ${admin ? `data-paid="${i}" style="cursor:pointer"` : ''}><span class="grow"><b>${esc(m)}</b></span>${paid.has(i) ? '<span class="paidchip">Paid ✓</span>' : '<span class="unpaidchip">Not yet</span>'}</div>`).join('')}</div>
    ${admin ? `<button class="btn block ghost" data-setbuy style="margin-top:14px">Change buy-in</button>` : '<div class="empty" style="padding:14px;font-size:13px">The commissioner marks people as paid.</div>'}`;
}
function buyInSheet() {
  const p = S.pool;
  sheet(`<h3>Buy-in</h3><p>How much each person puts in. Winner takes the pot minus one buy-in; second place gets their buy-in back.</p><div style="display:flex;align-items:center;gap:8px"><span style="font-size:22px;font-weight:700;color:var(--dim)">$</span><input class="field" id="bAmt" inputmode="numeric" maxlength="3" value="${p.buyIn || 20}" style="flex:1"></div><button class="btn block" id="bOk" style="margin-top:14px">Save</button>`, (sh) => {
    $('#bOk', sh).onclick = () => { closeSheet(); poolAction('buyin', { buyIn: +$('#bAmt', sh).value || 0 }); };
  });
}

/* ============ CHAT ============ */
const CHAT = { sb: null, ch: null, room: 'general', msgs: {}, unread: store.get('unread', {}), labels: { general: 'Group chat' }, ready: false, err: '' };
async function initChat() {
  if (CHAT.sb || !AUTH.session) return;
  try {
    CHAT.sb = await sbClient();
    CHAT.ch = CHAT.sb.channel('dms-chat', { config: { broadcast: { self: false } } });
    CHAT.ch.on('broadcast', { event: 'msg' }, ({ payload }) => onIncoming(payload)).subscribe();
    CHAT.ready = true; updateChatBadge();
    if (S.tab === 'chat') renderChat($('#view'));
  } catch (e) { CHAT.err = e.message || 'Chat unavailable'; if (S.tab === 'chat') renderChat($('#view')); }
}
function onIncoming(m) {
  const list = CHAT.msgs[m.room]; if (list && !list.find((x) => x.id === m.id)) list.push(m);
  const viewing = S.tab === 'chat' && CHAT.room === m.room && document.visibilityState === 'visible';
  if (!viewing && m.device !== myId()) { CHAT.unread[m.room] = (CHAT.unread[m.room] || 0) + 1; store.set('unread', CHAT.unread); updateChatBadge(); }
  if (m.room.startsWith('game-') && !CHAT.labels[m.room] && m.label) CHAT.labels[m.room] = m.label;
  if (S.tab === 'chat' && CHAT.room === m.room) { drawMsgs(true); if (m.kind === 'react') burstEmoji(m.body); }
  else if (S.tab === 'chat') drawRooms();
}
function updateChatBadge() { const n = Object.values(CHAT.unread).reduce((a, b) => a + b, 0); const b = $('#chatBadge'); if (b) { b.textContent = n > 9 ? '9+' : n || ''; b.style.display = n ? '' : 'none'; } }
async function loadRoom(room) {
  const { data, error } = await CHAT.sb.from('sports_chat').select('id,room,device,nick,body,kind,created_at').eq('room', room).order('created_at', { ascending: false }).limit(80);
  if (error) throw new Error(/relation|does not exist|schema cache/i.test(error.message) ? 'Chat table not set up yet — run the SQL in Supabase.' : error.message);
  CHAT.msgs[room] = (data || []).reverse();
}
function roomList() {
  const rooms = [['general', 'Group']];
  const today = S.scoreCache[hockeyToday()];
  for (const g of (today && today.games) || []) {
    const fav = ME.nhl.includes(g.awayTeam.abbrev) || ME.nhl.includes(g.homeTeam.abbrev);
    if (fav || LIVE.has(g.gameState)) { const k = 'game-' + g.id; CHAT.labels[k] = `${g.awayTeam.abbrev} @ ${g.homeTeam.abbrev}`; rooms.push([k, CHAT.labels[k]]); }
  }
  for (const k of Object.keys(CHAT.labels)) if (k !== 'general' && !rooms.find((r) => r[0] === k)) rooms.push([k, CHAT.labels[k]]);
  if (!rooms.find((r) => r[0] === CHAT.room)) rooms.push([CHAT.room, CHAT.labels[CHAT.room] || 'Game']);
  for (const k of Object.keys(CHAT.unread)) if (CHAT.unread[k] && !rooms.find((r) => r[0] === k)) rooms.push([k, CHAT.labels[k] || 'Game']);
  return rooms;
}
function drawRooms() {
  const box = $('#rooms'); if (!box) return;
  box.innerHTML = roomList().map(([k, l]) => `<button data-room="${k}" class="${k === CHAT.room ? 'on' : ''}">${esc(l)}${CHAT.unread[k] && k !== CHAT.room ? ` <span class="ub">${CHAT.unread[k]}</span>` : ''}</button>`).join('');
}
async function renderChat(v) {
  v.innerHTML = `<div class="wrap chatwrap"><div class="head"><div><div class="sub">THE GROUP</div><h1>Chat</h1></div></div><div class="rounds" id="rooms"></div><div id="msgs" class="msgs"><div class="skel" style="height:200px"></div></div></div>
    <div class="composer" id="composer"><div class="reacts">${['🚨', '🔥', '😤', '🍺', '👏', '😂'].map((e) => `<button data-react="${e}">${e}</button>`).join('')}</div><form id="chatForm"><input id="chatIn" class="field" placeholder="${ME.nick ? 'Message' : 'Set a nickname in You first'}" maxlength="500" autocomplete="off" enterkeyhint="send" ${ME.nick ? '' : 'disabled'}><button class="send" aria-label="Send"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button></form></div>`;
  drawRooms();
  $('#chatForm').onsubmit = (e) => { e.preventDefault(); const i = $('#chatIn'); const t = i.value.trim(); if (t) { i.value = ''; sendChat(t); } };
  if (CHAT.err) { $('#msgs').innerHTML = `<div class="empty">${esc(CHAT.err)}</div>`; return; }
  if (!CHAT.ready) { initChat(); return; }
  openRoom(CHAT.room, true);
}
async function openRoom(room, first) {
  CHAT.room = room; CHAT.unread[room] = 0; store.set('unread', CHAT.unread); updateChatBadge(); drawRooms();
  if (!first && location.hash !== '#chat/' + room) history.replaceState(null, '', '#chat/' + room);
  const box = $('#msgs'); if (!box) return;
  if (!CHAT.msgs[room]) box.innerHTML = '<div class="skel" style="height:200px"></div>';
  else drawMsgs();
  try { await loadRoom(room); if (CHAT.room === room) drawMsgs(); } catch (e) { if (CHAT.room === room) box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
const timeAgo = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
function drawMsgs(smooth) {
  const box = $('#msgs'); if (!box) return;
  const list = CHAT.msgs[CHAT.room] || [];
  if (!list.length) { box.innerHTML = `<div class="empty"><div class="big">💬</div>${CHAT.room === 'general' ? 'Say something to the group.' : 'Start the game thread.'}</div>`; return; }
  let html = '', prev = null;
  for (const m of list) {
    const mine = m.device === myId() || m.device === ME.deviceId, gap = !prev || prev.device !== m.device || Date.parse(m.created_at) - Date.parse(prev.created_at) > 300000;
    if (!prev || dkey(new Date(prev.created_at)) !== dkey(new Date(m.created_at))) html += `<div class="dday">${new Date(m.created_at).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</div>`;
    if (m.kind === 'react') html += `<div class="react ${mine ? 'me' : ''}"><span>${esc(m.body)}</span><small>${av(m.nick, 16)} ${esc(m.nick)}</small></div>`;
    else html += `<div class="bub ${mine ? 'me' : ''} ${gap ? 'gap' : ''}">${!mine && gap ? `<small class="who">${av(m.nick, 18)}${esc(m.nick)}</small>` : ''}<div class="b">${esc(m.body)}</div>${gap ? `<small class="at">${timeAgo(m.created_at)}</small>` : ''}</div>`;
    prev = m;
  }
  box.innerHTML = html;
  const v = $('#view'); requestAnimationFrame(() => v.scrollTo({ top: v.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }));
}
async function sendChat(text) {
  if (!CHAT.ready) return toast('Chat is still connecting…');
  if (!ME.nick) return toast('Set a nickname in the You tab first');
  const isReact = /^\p{Extended_Pictographic}$/u.test(text) || text.length <= 2 && /\p{Extended_Pictographic}/u.test(text);
  const row = { grp: 'acct', room: CHAT.room, device: myId(), nick: ME.nick, body: text, kind: isReact ? 'react' : 'msg' };
  const temp = { ...row, id: 'tmp' + Date.now(), created_at: new Date().toISOString() };
  (CHAT.msgs[CHAT.room] = CHAT.msgs[CHAT.room] || []).push(temp); drawMsgs(true); buzz(6);
  if (isReact) burstEmoji(text);
  const { data, error } = await CHAT.sb.from('sports_chat').insert(row).select('id,room,device,nick,body,kind,created_at').single();
  if (error) { toast(error.message); const l = CHAT.msgs[row.room]; l.splice(l.indexOf(temp), 1); drawMsgs(); return; }
  Object.assign(temp, data);
  CHAT.ch.send({ type: 'broadcast', event: 'msg', payload: { ...data, label: CHAT.labels[row.room] } });
  if (!isReact) api('/api/push', { method: 'POST', body: { action: 'chat', deviceId: ME.deviceId, nick: ME.nick, text, room: row.room, label: CHAT.labels[row.room] || 'Group chat' } }).catch(() => {});
}
function burstEmoji(e) {
  for (let i = 0; i < 14; i++) {
    const s = document.createElement('div'); s.textContent = e; s.className = 'floatemoji';
    s.style.left = 10 + Math.random() * 80 + 'vw'; s.style.animationDelay = Math.random() * 300 + 'ms'; s.style.fontSize = 22 + Math.random() * 22 + 'px';
    document.body.appendChild(s); setTimeout(() => s.remove(), 2400);
  }
}

/* ============ YOU ============ */
function teamGrid(kind, sel) {
  const teams = NHL.teams;
  if (!teams.length) return '<div class="skel" style="height:200px"></div>';
  return `<div class="tgrid" data-grid="${kind}">${teams.map((t) => { const ab = t.abbr, on = sel.includes(ab); return `<button class="tpick ${on ? 'on' : ''}" style="--c:${nhlColor(ab)}" data-team="${kind}:${ab}"><img src="${nhlLogo(ab)}" alt="">${esc(t.common)}</button>`; }).join('')}</div>`;
}
async function renderYou(v) {
  v.innerHTML = `<div class="wrap"><div class="head"><div><div class="sub">SETTINGS</div><h1>You</h1></div></div>
    <div class="list" style="margin-bottom:6px"><div class="li" data-mypic style="cursor:pointer">${av(ME.nick, 52)}<span class="grow"><b>${esc(ME.nick || 'You')}</b><small>Tap to change your picture</small></span><span style="color:var(--dim)">›</span></div></div>
    <div class="lbl">Nickname</div><input class="field" id="nick" value="${esc(ME.nick)}" placeholder="What the guys call you" maxlength="20">
    <div class="lbl">Alerts</div><div id="alerts"></div>
    <div class="lbl">My NHL teams</div><div id="g-nhl"></div>
    <div class="lbl">Account</div><div class="list"><div class="li"><span class="grow">Signed in<small>${esc(myEmail())}${AUTH.admin ? ' · admin' : ''}</small></span></div><div class="li" data-chpw style="cursor:pointer"><span class="grow">Change password</span><span style="color:var(--dim)">›</span></div><div class="li" data-signout style="cursor:pointer"><span class="grow" style="color:#ff6961">Sign out</span></div></div>
    <div class="empty" style="font-size:12px">Dark Matter Sports · data from the NHL's public feed</div></div>`;
  drawAlerts();
  try { await loadNhlTeams(); } catch (e) {}
  if (S.tab !== 'you') return;
  $('#g-nhl').innerHTML = teamGrid('nhl', ME.nhl);
}
function drawAlerts() {
  const box = $('#alerts'); if (!box) return;
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const needsInstall = isIOS() && !standalone();
  let top;
  if (needsInstall) top = `<div class="li"><span style="font-size:22px">📲</span><span class="grow"><b>Add to Home Screen first</b><small>iPhone only allows alerts for web apps on the Home Screen. Tap Share → “Add to Home Screen”, then open it from there.</small></span></div>`;
  else if (!supported) top = `<div class="li"><span class="grow">This browser can't receive alerts.</span></div>`;
  else if (ME.subscribed && Notification.permission === 'granted') top = `<div class="li"><span style="font-size:22px">🔔</span><span class="grow"><b>Alerts are on</b><small>For ${ME.nhl.join(', ') || 'no teams yet — pick some below'}</small></span><button class="btn ghost" style="height:34px;padding:0 12px;font-size:13px" data-test-push>Test</button></div>`;
  else top = `<div class="li"><span style="font-size:22px">🔕</span><span class="grow"><b>Alerts are off</b><small>${Notification.permission === 'denied' ? 'Notifications are blocked in Settings for this app.' : 'Goals, puck drop, finals, close games.'}</small></span><button class="btn" style="height:36px;padding:0 14px;font-size:14px" data-enable-push>Turn on</button></div>`;
  const tog = (k, label, sub) => `<div class="li"><span class="grow">${label}<small>${sub}</small></span><button class="switch ${ME.alerts[k] ? 'on' : ''}" data-pref="${k}" role="switch" aria-checked="${!!ME.alerts[k]}"></button></div>`;
  box.innerHTML = `<div class="list">${top}${tog('goals', 'Goals', 'Scorer, assists and the new score')}${tog('trades', 'Trades & signings', 'When your teams make a trade or sign someone')}${tog('start', 'Puck drop', 'When your team’s game starts')}${tog('close', 'Close & late', 'Tied or one-goal game, under 5 min left')}${tog('final', 'Final score', 'Win or loss, as soon as it ends')}${tog('pool', 'Pool results', 'When your pool teams win or lose a series')}${tog('chat', 'Chat messages', 'When the guys post in the chat')}</div>`;
}

/* ============ push ============ */
function b64ToU8(s) { const p = '='.repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...r].map((c) => c.charCodeAt(0))); }
async function enablePush() {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Notifications were not allowed'); drawAlerts(); return; }
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await api('/api/push');
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(publicKey) });
    await saveSub(sub);
    ME.subscribed = true; store.set('me', ME); drawAlerts(); toast('Alerts on 🔔');
  } catch (e) { toast('Could not turn on alerts: ' + e.message); }
}
async function saveSub(sub) {
  await api('/api/push', { method: 'POST', body: { action: 'save', deviceId: ME.deviceId, sub: sub.toJSON ? sub.toJSON() : sub, nick: ME.nick, nhl: ME.nhl, cfl: ME.cfl, prefs: ME.alerts } });
}
let subT;
function queueSubSync() {
  if (!ME.subscribed) return;
  clearTimeout(subT);
  subT = setTimeout(async () => { try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await saveSub(sub); } catch (e) {} }, 800);
}

/* ============ onboarding ============ */
function onboarding(step = 0, mode) {
  let ob = $('.ob'); if (!ob) { ob = document.createElement('div'); ob.className = 'ob'; document.body.appendChild(ob); }
  mode = mode || (store.get('hadAccount', false) ? 'in' : 'up');
  const dots = `<div class="dots">${[0, 1, 2].map((i) => `<i class="${i === step ? 'on' : ''}"></i>`).join('')}</div>`;
  const icon = `<img class="logo" src="/icons/icon-512.png" alt="">`;
  const steps = [
    () => mode === 'up'
      ? `${icon}<h1>Dark Matter Sports</h1><p>NHL scores, alerts for your teams, group chat and the playoff pool. Make an account so it follows you to any phone.</p>
        <form id="obForm" autocomplete="on"><input class="field" id="obNick" autocomplete="nickname" maxlength="20" placeholder="Nickname (what the guys call you)" value="${esc(ME.nick)}" style="margin-bottom:10px"><input class="field" id="obEmail" type="email" autocomplete="username" autocapitalize="off" placeholder="Email" style="margin-bottom:10px"><input class="field" id="obPw" type="password" autocomplete="new-password" minlength="6" placeholder="Password (6+ characters)"><div class="foot">${dots}<button class="btn block" id="obNext">Create account</button><button type="button" class="linkbtn" data-obmode="in">Already have an account? <b>Sign in</b></button></div></form>`
      : `${icon}<h1>Welcome back</h1><p>Sign in and your teams, pools and chat come with you.</p>
        <form id="obForm" autocomplete="on"><input class="field" id="obEmail" type="email" autocomplete="username" autocapitalize="off" placeholder="Email" style="margin-bottom:10px"><input class="field" id="obPw" type="password" autocomplete="current-password" placeholder="Password"><div class="foot">${dots}<button class="btn block" id="obNext">Sign in</button><button type="button" class="linkbtn" data-obmode="up">New here? <b>Create an account</b></button><button type="button" class="linkbtn" data-forgot style="margin-top:0">Forgot password?</button></div></form>`,
    () => `<h1>Your NHL teams</h1><p>Pick as many as you like. They go to the top and get alerts.</p><div id="obGrid">${teamGrid('nhl', ME.nhl)}</div><div class="foot">${dots}<button class="btn block" id="obNext">${ME.nhl.length ? 'Continue' : 'Skip'}</button></div>`,
    () => `<h1>Never miss a goal</h1><p>${isIOS() && !standalone() ? 'To get alerts on iPhone, add this app to your Home Screen first: tap <b>Share</b> → <b>Add to Home Screen</b>, then open it from there and sign in. Your password autofills from iCloud Keychain.' : 'Get a buzz for goals, puck drop, close games and finals for your teams.'}</p><div class="foot">${dots}${!(isIOS() && !standalone()) && 'PushManager' in window ? '<button class="btn block" id="obPush" style="margin-bottom:10px">🔔 Turn on alerts</button>' : ''}<button class="btn block ghost" id="obNext">Done</button></div>`,
  ];
  ob.innerHTML = `<div class="wrap step">${steps[step]()}</div>`;
  const next = $('#obNext', ob);
  const f = $('input:not([style*="none"])', ob); if (f && !isMobile()) setTimeout(() => f.focus(), 300);
  $$('[data-obmode]', ob).forEach((b) => (b.onclick = () => onboarding(0, b.dataset.obmode)));
  const fg = $('[data-forgot]', ob);
  if (fg) fg.onclick = async () => {
    const email = $('#obEmail', ob).value.trim(); if (!email) { toast('Type your email first'); $('#obEmail', ob).focus(); return; }
    try { const sb = await sbClient(); const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/' }); if (error) throw error; toast('Check your email for a reset link'); }
    catch (e) { toast(e.message || 'Couldn’t send the email — ask Sam to reset it'); }
  };
  if (step >= 1 && !NHL.teams.length) loadNhlTeams().then(() => { if ($('.ob #obGrid')) onboarding(step); }).catch(() => {});
  const pb = $('#obPush', ob); if (pb) pb.onclick = async () => { await enablePush(); pb.textContent = ME.subscribed ? '✓ Alerts on' : '🔔 Turn on alerts'; };
  const finish = () => { ME.onboarded = true; store.set('me', ME); saveProfile(); queueSubSync(); ob.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(1.04)' }], { duration: 380, easing: 'ease-in' }).onfinish = () => ob.remove(); afterSignIn(); route(); };
  const shake = (el) => el && el.animate([{ transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(-4px)' }, { transform: 'none' }], { duration: 300 });
  const form = $('#obForm', ob);
  const go0 = async () => {
    const email = $('#obEmail', ob).value.trim(), pw = $('#obPw', ob).value;
    if (!/^\S+@\S+\.\S+$/.test(email)) { toast('Enter your email'); shake($('#obEmail', ob)); return; }
    if (!pw) { toast('Enter a password'); shake($('#obPw', ob)); return; }
    next.disabled = true; const label = next.textContent; next.textContent = mode === 'up' ? 'Creating…' : 'Signing in…';
    const fail = (msg, el) => { next.disabled = false; next.textContent = label; toast(msg); shake(el); };
    let sb; try { sb = await sbClient(); } catch (e) { return fail('Can’t reach the server — check your connection'); }
    if (mode === 'up') {
      const nick = $('#obNick', ob).value.trim().replace(/\s+/g, ' ');
      if (!nick) return fail('Pick a nickname — it’s how the guys see you', $('#obNick', ob));
      if (pw.length < 6) return fail('Password needs 6+ characters', $('#obPw', ob));
      try { if (await nickTaken(nick)) return fail(`Someone already goes by “${nick}”`, $('#obNick', ob)); } catch (e) {}
      const { data, error } = await sb.auth.signUp({ email, password: pw, options: { data: { nick } } });
      if (error) { if (/already|registered|exists/i.test(error.message)) { toast('That email already has an account — sign in'); return onboarding(0, 'in'); } return fail(/signups? (not allowed|disabled)/i.test(error.message) ? 'Sign-ups are closed. Ask Sam to add you.' : error.message); }
      if (!data.session) { next.disabled = false; next.textContent = label; sheet('<h3>Check your email</h3><p>Tap the confirmation link we sent, then come back and sign in.</p>'); return onboarding(0, 'in'); }
      AUTH.session = data.session; ME.nick = nick; store.set('me', ME); store.set('hadAccount', true);
      await saveProfile(); // carries over teams already picked on this phone
    } else {
      const { data, error } = await sb.auth.signInWithPassword({ email, password: pw });
      if (error) return fail(/confirm/i.test(error.message) ? 'Confirm your email first (check your inbox)' : 'Wrong email or password', $('#obPw', ob));
      AUTH.session = data.session; store.set('hadAccount', true);
      const prof = await fetchProfile().catch(() => null);
      if (prof) applyProfile(prof);
      else { ME.nick = ME.nick || (data.user.user_metadata && data.user.user_metadata.nick) || email.split('@')[0]; store.set('me', ME); await saveProfile(); }
    }
    refreshWho();
    if (ME.onboarded && ME.nhl.length) return finish();
    onboarding(ME.nhl.length ? 2 : 1);
  };
  if (form) form.onsubmit = (e) => { e.preventDefault(); go0(); };
  else next.onclick = () => { if (step === 2) return finish(); onboarding(step + 1); };
}

/* ============ events ============ */
function toggleTeam(kind, ab, el) {
  const list = ME[kind], i = list.indexOf(ab);
  if (i >= 0) list.splice(i, 1); else list.push(ab);
  el.classList.toggle('on', i < 0); buzz(5);
  saveMe();
  const nb = $('.ob #obNext'); if (nb) nb.textContent = ME[kind].length ? 'Continue' : 'Skip';
  if ($('#alerts')) drawAlerts();
}
document.addEventListener('click', (e) => {
  const t = e.target;
  const tab = t.closest('.tabs button'); if (tab) { buzz(5); S.poolId = null; go(tab.dataset.t); return; }
  if (t.closest('#scrim')) return closeSheet();
  if (t.closest('[data-back]')) return goBack();
  if (t.closest('[data-pool-back]')) return go('pool');
  const seg = t.closest('.seg button');
  if (seg) {
    const id = seg.closest('.seg').dataset.seg, v = seg.dataset.v;
    $$('button', seg.parentNode).forEach((b) => b.classList.toggle('on', b === seg)); placeSegs(seg.parentNode.parentNode); buzz(5);
    if (id === 'stand') { S.standView = v; store.set('standView', v); drawNhlStandings(); }
    else if (id === 'gctab') { S.page.tab = v; drawGame(); loadGame(); }
    else if (id === 'icev') { S.iceView = v; drawGame(); }
    else if (id === 'feedv') { S.feedView = v; drawGame(); }
    else if (id === 'chatroom') { openRoom(v); }
    else if (id === 'side') { S.page.side = v; drawGame(); }
    else if (id === 'newsseg') { S.newsSeg = v; history.replaceState(null, '', '#news/' + v); renderNews($('#view')); }
    else if (id === 'pooltop') { S.poolTop = v; renderPool($('#view')); }
    else if (id === 'poolv') { S.poolView = v; renderPoolDetail($('#view'), S.poolId, true); }
    return;
  }
  const d = t.closest('[data-date]'); if (d) { const k = d.dataset.date; return setDate(k, k > S.date ? 1 : -1); }
  const rm = t.closest('[data-room]'); if (rm) { buzz(5); return openRoom(rm.dataset.room); }
  const gm = t.closest('[data-game]'); if (gm) { S.cameFromApp = true; buzz(6); return go('game/' + gm.dataset.game); }
  const tm = t.closest('[data-team]'); if (tm) { const [k, ab] = tm.dataset.team.split(':'); return toggleTeam(k, ab, tm); }
  const pref = t.closest('[data-pref]'); if (pref) { const k = pref.dataset.pref; ME.alerts[k] = !ME.alerts[k]; pref.classList.toggle('on', ME.alerts[k]); buzz(5); saveMe(); return; }
  if (t.closest('[data-enable-push]')) return enablePush();
  if (t.closest('[data-test-push]')) return api('/api/push', { method: 'POST', body: { action: 'test', deviceId: ME.deviceId } }).then(() => toast('Sent — check your notifications')).catch((er) => toast(er.message));
  if (t.closest('[data-chpw]')) return passwordSheet(false);
  if (t.closest('[data-mypic]')) return myPicSheet();
  if (t.closest('[data-signout]')) { if (confirm('Sign out of Dark Matter Sports on this device?')) signOut(); return; }
  const rp = t.closest('[data-rec-person]'); if (rp) return recPersonSheet(rp.dataset.recPerson);
  if (t.closest('[data-rec-add]')) return addWinnerSheet();
  const rd = t.closest('[data-rec-del]'); if (rd) { if (!confirm('Remove this winner?')) return; return api('/api/records', { method: 'POST', body: { action: 'removewinner', id: rd.dataset.recDel, adminKey: store.get('adminKey', null) } }).then(() => renderRecords($('#pl'))).catch((e) => toast(e.message)); }
  const op = t.closest('[data-open-pool]'); if (op) { S.autoJoined = false; S.reveal = null; S.poolView = null; S.bRound = null; return go('pool/' + op.dataset.openPool); }
  const np = t.closest('[data-new-pool]'); if (np) return newPoolSheet(+np.dataset.newPool, !!np.dataset.demo);
  if (t.closest('[data-draw]')) { t.closest('[data-draw]').disabled = true; return poolAction('draw'); }
  if (t.closest('[data-undo]')) return poolAction('undo');
  const ucl = t.closest('[data-unclaim]'); if (ucl) { closeSheet(); return poolAction('unclaim', { member: +ucl.dataset.unclaim }); }
  if (t.closest('[data-claimme]')) return claimSheet();
  const cl = t.closest('[data-claim]'); if (cl) { closeSheet(); return api('/api/pool/' + S.pool.id, { method: 'POST', body: { action: 'claim', member: +cl.dataset.claim } }).then(() => { toast('Linked ✓'); renderPoolDetail($('#view'), S.pool.id, true); }).catch((e) => toast(e.message)); }
  if (t.closest('[data-join]')) { if (!ME.nick) { toast('Set a nickname in the You tab first'); return go('you'); } t.closest('[data-join]').disabled = true; return api('/api/pool/' + S.pool.id, { method: 'POST', body: { action: 'join', nick: ME.nick } }).then(() => { buzz([20, 40, 20]); toast(S.pool && S.pool.me == null && S.pool.members.some((m) => m.toLowerCase() === (ME.nick || '').toLowerCase()) ? 'This phone is now linked ✓' : 'You’re in 🏒'); renderPoolDetail($('#view'), S.pool.id, true); }).catch((e) => { toast(e.message); renderPoolDetail($('#view'), S.pool.id, true); }); }
  if (t.closest('[data-sharepool]')) return sharePool(S.pool);
  if (t.closest('[data-leave]')) { if (confirm('Leave this pool?')) api('/api/pool/' + S.pool.id, { method: 'POST', body: { action: 'leave' } }).then(() => renderPoolDetail($('#view'), S.pool.id, true)).catch((e) => toast(e.message)); return; }
  const rmv = t.closest('[data-remove]'); if (rmv) { if (confirm(`Remove ${S.pool.members[+rmv.dataset.remove]}?`)) poolAction('remove', { member: +rmv.dataset.remove }); return; }
  if (t.closest('[data-addname]')) return sheet(`<h3>Add someone</h3><p>For anyone who isn't on the app yet. When they join with the same nickname, their phone links up automatically.</p><input class="field" id="addN" maxlength="20" placeholder="Name"><button class="btn block" id="addOk" style="margin-top:12px">Add</button>`, (sh) => { $('#addOk', sh).onclick = () => { const n = $('#addN', sh).value.trim(); if (n) { closeSheet(); poolAction('add', { name: n }); } }; });
  if (t.closest('[data-pool-menu]')) return commishSheet();
  const pd = t.closest('[data-paid]'); if (pd) { if (!poolPin(S.pool.id)) { toast('Only the commissioner can mark payments'); return; } return poolAction('paid', { member: +pd.dataset.paid }); }
  if (t.closest('[data-setbuy]')) return buyInSheet();
  const gch = t.closest('[data-gchat]'); if (gch) { const g = S.page && S.page.land; CHAT.labels['game-' + gch.dataset.gchat] = g ? `${g.awayTeam.abbrev} @ ${g.homeTeam.abbrev}` : 'Game'; return go('chat/game-' + gch.dataset.gchat); }
  const rx = t.closest('[data-react]'); if (rx) return sendChat(rx.dataset.react);
  const cm = t.closest('[data-cm]'); if (cm) {
    const a = cm.dataset.cm; closeSheet();
    if (a === 'unlink') { setTimeout(() => sheet(`<h3>Unlink a phone</h3><p>If someone linked to the wrong name, unlink it and they can tap “Link my phone” again.</p><div class="list">${S.pool.members.map((m, i) => `<div class="li" ${S.pool.claimed[i] ? `data-unclaim="${i}" style="cursor:pointer"` : ''}><span class="grow"><b>${esc(m)}</b></span>${S.pool.claimed[i] ? '<span style="color:#ff9f0a">Unlink</span>' : '<span style="color:var(--dim)">not linked</span>'}</div>`).join('')}</div>`), 350); return; }
    if (a === 'share') { const url = location.origin + '/#pool/' + S.pool.id; if (navigator.share) navigator.share({ title: S.pool.name, url }).catch(() => {}); else navigator.clipboard.writeText(url).then(() => toast('Link copied')); }
    if (a === 'reset' && confirm('Clear all picks and the draft order?')) poolAction('reset');
    if (a === 'delete' && confirm(`Delete “${S.pool.name}” for everyone?`)) poolAction('delete');
    if (a === 'lock') { store.set('pool.' + S.pool.id + '.pin', null); renderPoolDetail($('#view'), S.pool.id, true); }
    return;
  }
  const dr = t.closest('[data-draft]'); if (dr && !dr.disabled) {
    const ab = dr.dataset.draft, p = S.pool, n = p.picks.length + 1, who = p.members[ownerOfPick(p, n)];
    const team = (NHL.byAbbr[ab] || {}).name || ab;
    return sheet(`<div style="display:flex;justify-content:center;margin:6px 0 10px"><img src="${nhlLogo(ab)}" style="width:96px;height:96px" alt=""></div><h3 style="text-align:center">${esc(who)} takes the ${esc(team)}?</h3><p style="text-align:center">Pick ${n} of ${p.members.length * 2}</p><button class="btn block" id="cfPick">Lock it in</button><button class="btn block ghost" style="margin-top:8px" onclick="document.getElementById('scrim').click()">Cancel</button>`, (sh) => {
      $('#cfPick', sh).onclick = async () => { closeSheet(); await poolAction('pick', { team: ab }); };
    });
  }
  const rv = t.closest('[data-reveal]'); if (rv && !rv.disabled) { S.reveal = Math.max(0, Math.min(4, S.reveal + +rv.dataset.reveal)); S.bRound = Math.min(S.reveal + 1, 4); buzz(10); const pv = $('#pv'); drawBracket(pv, S.pool, S.br); pv.animate([{ opacity: .3, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 400, easing: 'cubic-bezier(.32,.72,0,1)' }); if (S.reveal === 4) { buzz([40, 80, 40, 80, 120]); confetti(); } return; }
  const brd = t.closest('[data-bround]'); if (brd) { S.bRound = +brd.dataset.bround; buzz(5); return drawBracket($('#pv'), S.pool, S.br); }
});
document.addEventListener('input', (e) => { if (e.target.id === 'nick') { ME.nick = e.target.value.trim(); saveMe(); } });

/* swipe days: touch + trackpad two-finger */
(function swipeDays() {
  let x0 = null, y0 = 0, locked = false, acc = 0, wt = null, wlock = false;
  const can = (e) => S.tab === 'scores' && !pageEl && e.target.closest('#sc-body');
  const step = (dir) => {
    const k = dkey(addDays(fromKey(S.date), dir)); setDate(k, dir);
  };
  document.addEventListener('touchstart', (e) => { if (!can(e)) return; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; locked = false; }, { passive: true });
  document.addEventListener('touchmove', (e) => { if (x0 == null) return; const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0; if (!locked && Math.abs(dy) > 14) { x0 = null; return; } if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.5) locked = true; }, { passive: true });
  document.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (locked && Math.abs(dx) > 60) step(dx < 0 ? 1 : -1); });
  document.addEventListener('wheel', (e) => {
    if (!can(e) || e.ctrlKey || Math.abs(e.deltaX) < Math.abs(e.deltaY) * 1.3) return;
    e.preventDefault();
    clearTimeout(wt); wt = setTimeout(() => { acc = 0; wlock = false; }, 220);
    if (wlock) return;
    acc += e.deltaX; if (Math.abs(acc) > 80) { wlock = true; step(acc > 0 ? 1 : -1); acc = 0; }
  }, { passive: false });
})();

/* confetti for the Cup */
function confetti() {
  const c = document.createElement('canvas'); c.style.cssText = 'position:fixed;inset:0;z-index:70;pointer-events:none'; c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio; c.style.width = innerWidth + 'px'; c.style.height = innerHeight + 'px'; document.body.appendChild(c);
  const x = c.getContext('2d'), P = Array.from({ length: 140 }, () => ({ x: Math.random() * c.width, y: -Math.random() * c.height * 0.5, vx: (Math.random() - .5) * 6, vy: Math.random() * 6 + 4, r: Math.random() * 6 + 4, c: ['#ffd60a', '#fff', '#0a84ff', '#ff375f', '#30d158'][Math.floor(Math.random() * 5)], a: Math.random() * 6 }));
  let t = 0; (function f() { x.clearRect(0, 0, c.width, c.height); for (const p of P) { p.x += p.vx; p.y += p.vy; p.vy += .12; p.a += .1; x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.fillStyle = p.c; x.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); x.restore(); } if (++t < 220) requestAnimationFrame(f); else c.remove(); })();
}

/* ============ live polling ============ */
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  if (pageEl && S.page && S.page.league === 'nhl' && S.page.land && LIVE.has(S.page.land.gameState)) loadGame();
  if (S.tab === 'scores' && !pageEl && S.league === 'nhl') {
    const d = S.scoreCache[S.date];
    if (d && (d.games || []).some((g) => LIVE.has(g.gameState) || (!DONE.has(g.gameState) && Date.parse(g.startTimeUTC) - Date.now() < 15 * 60e3))) loadNhlDay();
  }
}, 10000);
setInterval(() => { if (S.tab === 'scores' && !pageEl && S.league === 'nhl') loadNhlDay(); }, 90000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (S.tab === 'scores' && S.league === 'nhl') { const t = hockeyToday(); if (S.date !== t && !S.userPickedDate) S.date = t; render(); } if (pageEl && S.page && S.page.league === 'nhl') loadGame(); if (S.tab === 'chat' && CHAT.ready) openRoom(CHAT.room); } });
addEventListener('hashchange', route);
addEventListener('resize', () => placeSegs());

/* records for pre-game display */
function computeRecs() { S.recs = Object.fromEntries((S.standings || []).map((t) => [t.teamAbbrev.default, `${t.wins}-${t.losses}-${t.otLosses}`])); }

/* ============ boot ============ */
async function afterSignIn() {
  // the account is the source of truth for nickname/teams/alerts; this phone's copy is just a cache
  fetchProfile().then((d) => { if (profDirty) return saveProfile(); if (d ? applyProfile(d) : (saveProfile(), false)) { queueSubSync(); if (['you', 'scores'].includes(S.tab)) render(); } }).catch(() => {});
  refreshWho().then(() => { if (S.tab === 'pool') render(); });
  setTimeout(initChat, 800);
  setTimeout(() => loadAvatars(true), 400);
  queueSubSync();
}
async function boot() {
  const q = new URLSearchParams(location.search);
  if (q.has('g') || q.has('restore')) { q.delete('g'); q.delete('restore'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  loadNhlTeams().then(() => { if (S.tab === 'scores' && S.league === 'nhl' && S.scoreCache[S.date]) drawNhlDay(S.scoreCache[S.date]); }).catch(() => {});
  try { await sbClient(); } catch (e) {}
  booted = true;
  if (AUTH.recovering) return;
  if (!AUTH.session) { onboarding(0); return; }
  if (!ME.onboarded) { onboarding(ME.nhl.length ? 2 : 1); afterSignIn(); return; }
  route();
  afterSignIn();
}
document.fonts && document.fonts.ready.then(() => placeSegs());
boot();
})();
