import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import * as Sky from "./sky.js";
import * as Geo from "./geo.js";
import * as Moon from "./moon.js";

const sb = createClient("https://htkbjbfjipbrzidnafrs.supabase.co", "sb_publishable_XhiTniGMnL449MnIPNAGtw_7Hvi_T9i", {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: "shootplanner-auth" }
});

// The iPhone app (Capacitor) loads these same files from inside the app.
const NATIVE = !!window.Capacitor?.isNativePlatform?.();
if (NATIVE) document.documentElement.classList.add("native"); // app-only layout in styles.css
// OpenStreetMap's tile servers want a web page as the referrer, which the app can't send
// (and CARTO wants an API key without one), so the app's street map uses Esri's World
// Street Map, from the same tile service as the Satellite layer.
const STREET_TILES = NATIVE
  ? ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", "Tiles © Esri"]
  : ["https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", "© OpenStreetMap"];

const STORE_NEW_PRODUCT = "https://dancrowder.blog/wp-admin/post-new.php?post_type=product";
const SESSIONS = { sunrise: "Sunrise", sunset: "Sunset", blue: "Blue hour", night: "Night sky" };
const KINDS = { landscape: "#e3894b", wildlife: "#8fbf7a", urban: "#7fa8c9", architecture: "#c9a37f", night: "#a48fe0" };

const $app = document.getElementById("app");
const $dlg = document.getElementById("dlg");
const state = {
  user: null, tab: ls("tab") || "outlook", spots: [], outings: [], packing: [],
  wx: null, wxAt: 0, alerts: {}, day: 0, picking: false, focusSpot: null, map: null, layers: null,
  here: readJSON("here"), moving: null, movePos: null
};
function readJSON(k) { try { return JSON.parse(ls(k) || "null"); } catch (e) { return null; } }
const ALL_SESSIONS = Object.keys(SESSIONS);
// The planning location: a saved spot, or any place picked on the fly.
function hereSpot() {
  const h = state.here; if (!h) return null;
  const saved = h.spotId && state.spots.find(s => s.id === h.spotId);
  if (saved) return { ...saved, best_light: ALL_SESSIONS };
  return { id: "__here", name: h.name || "Selected location", lat: h.lat, lng: h.lng, area: "Selected location", kind: "landscape", best_light: ALL_SESSIONS, links: [] };
}
function setHere(h) { state.here = h; ls("here", JSON.stringify(h)); state.day = 0; loadWeather(true); render(); }

// ---------- helpers ----------
function ls(k, v) { try { if (v === undefined) return localStorage.getItem("shoot-" + k); localStorage.setItem("shoot-" + k, v); } catch (e) { return null; } }
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function toast(msg) { const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2400); }
const pad = n => String(n).padStart(2, "0");
const ymd = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
function dayNoon(offset) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset); return d; }
function noonOf(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d, 12); }
const tm = d => d && !isNaN(d) ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "—";
const fmtDate = (s, o = { weekday: "short", month: "short", day: "numeric" }) => noonOf(s).toLocaleDateString(undefined, o);
const lines = s => (s || "").split(/\n|;/).map(x => x.trim()).filter(Boolean);
const sessionsFor = spot => { const b = (spot.best_light || []).filter(x => SESSIONS[x]); return b.length ? b : ["sunrise", "sunset"]; };
const dirLink = s => `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`;
const gmapsBtn = (s, cls = "btn ghost sm") => `<a class="${cls}" href="${Geo.googleMapsLink(s.lat, s.lng)}" target="_blank" rel="noopener">Google Maps</a>`;

// ---------- auth ----------
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (session) { state.user = session.user; await loadAll(); } else renderLogin();
  sb.auth.onAuthStateChange(ev => { if (ev === "SIGNED_OUT") { state.user = null; renderLogin(); } });
}

function renderLogin(msg = "") {
  document.getElementById("tabs").hidden = true;
  destroyMap();
  $app.innerHTML = `
  <form class="login" id="loginForm">
    <div class="kicker">Dan Crowder Photography</div>
    <h1>Shoot Planner</h1>
    <p>Sign in with your Crowder Kitchen account.</p>
    <input id="em" type="email" autocomplete="username" placeholder="Email" required>
    <input id="pw" type="password" autocomplete="current-password" placeholder="Password" required>
    <button class="btn primary" type="submit">Sign in</button>
    <div class="err">${esc(msg)}</div>
  </form>`;
  document.getElementById("loginForm").onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector("button"); btn.disabled = true; btn.textContent = "Signing in…";
    const { data, error } = await sb.auth.signInWithPassword({ email: em.value.trim(), password: pw.value });
    if (error) { btn.disabled = false; btn.textContent = "Sign in"; e.target.querySelector(".err").textContent = error.message; return; }
    state.user = data.user; await loadAll();
  };
}

// ---------- data ----------
async function loadAll(quiet) {
  if (!quiet) $app.innerHTML = `<div class="wrap"><div class="loading">Loading your spots…</div></div>`;
  const [{ data: member }, sp, ou, st] = await Promise.all([
    sb.rpc("shoot_is_member"),
    sb.from("shoot_spots").select("*").order("favorite", { ascending: false }).order("name"),
    sb.from("shoot_outings").select("*").order("date", { ascending: false }),
    sb.from("shoot_settings").select("*").eq("id", 1).maybeSingle()
  ]);
  if (member === false) { await sb.auth.signOut(); renderLogin("This account doesn't have access to the shoot planner."); return; }
  const err = sp.error || ou.error;
  if (err) {
    // No signal (out at a spot): show the last copy saved on this device.
    const c = readJSON("cache");
    if (c?.spots) {
      state.spots = c.spots; state.outings = c.outings || []; state.packing = c.packing || []; state.offlineAt = c.at;
      document.getElementById("tabs").hidden = false;
      render(); loadWeather();
      toast(`Offline: showing your spots and outings from ${new Date(c.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`);
      return;
    }
    renderLogin("Couldn't load: " + err.message); return;
  }
  state.spots = sp.data; state.outings = ou.data; state.packing = st.data?.packing_template || []; state.offlineAt = null;
  saveCache();
  document.getElementById("tabs").hidden = false;
  render();
  loadWeather();
}

// Last good copy of spots, outings and the forecast, for when there's no signal.
function saveCache() { ls("cache", JSON.stringify({ at: Date.now(), spots: state.spots, outings: state.outings, packing: state.packing })); }

async function loadWeather(force) {
  const pts = pointsToWatch();
  if (!pts.length) return;
  if (!force && state.wx && Date.now() - state.wxAt < 30 * 60e3) return;
  const lat = pts.map(s => s.lat.toFixed(4)).join(","), lng = pts.map(s => s.lng.toFixed(4)).join(",");
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
    `&hourly=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation_probability,wind_speed_10m,wind_gusts_10m,visibility,temperature_2m` +
    `&daily=temperature_2m_max&temperature_unit=fahrenheit&wind_speed_unit=mph&timeformat=unixtime&timezone=auto&forecast_days=8`;
  try {
    const r = await fetch(url); if (!r.ok) throw new Error(r.status);
    let j = await r.json(); if (!Array.isArray(j)) j = [j];
    state.wx = {}; pts.forEach((s, i) => state.wx[s.id] = j[i]);
    state.wxAt = Date.now();
    ls("wxcache", JSON.stringify({ at: state.wxAt, wx: state.wx }));
  } catch (e) {
    const c = readJSON("wxcache");
    if (!state.wx && c?.wx && Date.now() - c.at < 7 * 864e5) {
      state.wx = c.wx; state.wxAt = c.at;
      toast(`Offline: forecast from ${new Date(c.at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}`);
    } else toast("Couldn't load the forecast");
  }
  loadAlerts();
  if (state.tab === "outlook") render();
}

async function loadAlerts() {
  await Promise.all(pointsToWatch().map(async s => {
    try {
      const r = await fetch(`https://api.weather.gov/alerts/active?point=${s.lat.toFixed(4)},${s.lng.toFixed(4)}`, { headers: { Accept: "application/geo+json" } });
      if (!r.ok) return;
      const j = await r.json();
      state.alerts[s.id] = (j.features || []).map(f => ({ event: f.properties.event, headline: f.properties.headline, ends: f.properties.ends || f.properties.expires }));
    } catch (e) { /* alerts are a bonus */ }
  }));
  if (state.tab === "outlook") render();
}

function pointsToWatch() {
  const h = hereSpot();
  return h && h.id === "__here" ? [...state.spots, h] : [...state.spots];
}

// weather at a moment (nearest hour) or averaged over a span
function wxAt(spotId, t0, t1) {
  const w = state.wx?.[spotId]; if (!w?.hourly) return null;
  const h = w.hourly, times = h.time;
  const a = t0.valueOf() / 1000, b = (t1 || t0).valueOf() / 1000;
  let idx = [];
  for (let i = 0; i < times.length; i++) if (times[i] >= a - 1800 && times[i] <= b + 1800) idx.push(i);
  if (!idx.length) return null;
  if (!t1) idx = [idx.reduce((best, i) => Math.abs(times[i] - a) < Math.abs(times[best] - a) ? i : best, idx[0])];
  const avg = k => idx.reduce((s, i) => s + (h[k][i] ?? 0), 0) / idx.length;
  const max = k => Math.max(...idx.map(i => h[k][i] ?? 0));
  return { total: avg("cloud_cover"), low: avg("cloud_cover_low"), mid: avg("cloud_cover_mid"), high: avg("cloud_cover_high"), precip: max("precipitation_probability"), wind: avg("wind_speed_10m"), gust: max("wind_gusts_10m"), vis: avg("visibility"), temp: avg("temperature_2m") };
}
function dailyMax(spotId, dateStr) {
  const d = state.wx?.[spotId]?.daily; if (!d) return null;
  const t = noonOf(dateStr).valueOf() / 1000;
  const i = d.time.findIndex(x => Math.abs(x + 43200 - t) < 43200);
  return i < 0 ? null : d.temperature_2m_max[i];
}

// ---------- planning engine ----------
function planFor(spot, dateStr, session) {
  const noon = noonOf(dateStr), t = Sky.sunTimes(noon, spot.lat, spot.lng);
  const moon = Sky.moonIllumination(new Date(noon.valueOf() + 12 * 36e5));
  let window, key, w, res, sunAz = null, extra = [];
  if (session === "sunrise") {
    window = [t.blueDawnStart, t.goldenHourEnd]; key = t.sunrise; w = wxAt(spot.id, t.sunrise);
    sunAz = Sky.sunPosition(t.sunrise, spot.lat, spot.lng).az;
    if (w) res = Sky.scoreGolden(w);
  } else if (session === "sunset") {
    window = [t.goldenHour, t.blueDuskEnd]; key = t.sunset; w = wxAt(spot.id, t.sunset);
    sunAz = Sky.sunPosition(t.sunset, spot.lat, spot.lng).az;
    if (w) res = Sky.scoreGolden(w);
  } else if (session === "blue") {
    window = [t.blueDuskStart, t.blueDuskEnd]; key = t.blueDuskStart; w = wxAt(spot.id, t.dusk);
    if (w) res = Sky.scoreBlue(w);
  } else {
    const mw = Sky.milkyWayWindow(noon, spot.lat, spot.lng);
    const nextDawn = Sky.sunTimes(new Date(noon.valueOf() + 864e5), spot.lat, spot.lng).nightEnd;
    window = mw ? [mw.start, mw.end] : [t.night, nextDawn];
    key = mw ? mw.peak : t.night;
    w = wxAt(spot.id, window[0], window[1]);
    if (w) res = Sky.scoreNight(w, mw, moon);
    if (mw) extra.push(`Core peaks ${tm(mw.peak)} at ${Math.round(mw.peakAlt)}° ${Sky.dirName(mw.peakAz)}`);
  }
  const fn = Sky.facingNote(spot.facing, sunAz, session);
  if (res && fn && fn.includes("behind you") && w.high < 10 && w.mid < 10 && w.low < 30) {
    res.score = Math.min(100, res.score + 15); res.reasons.push("Clear sky suits this spot: clean, warm light on the subject");
  }
  const hi = dailyMax(spot.id, dateStr);
  const warn = [];
  if (hi != null && hi >= 105 && session !== "night") warn.push(`Heat: high of ${Math.round(hi)}°F`);
  if (w && w.gust >= 35) warn.push(`Gusts to ${Math.round(w.gust)} mph`);
  for (const a of state.alerts[spot.id] || []) {
    if (!a.ends || new Date(a.ends) > window[0]) warn.push(a.event);
  }
  return { spot, dateStr, session, window, key, w, score: res ? res.score : null, reasons: res ? [...res.reasons, ...extra] : extra, facing: fn, sunAz, moon, warn };
}

function dayPlans(offset) {
  const ds = ymd(dayNoon(offset));
  const h = hereSpot();
  const list = h ? [h] : state.spots;
  return list.flatMap(s => sessionsFor(s).map(ses => planFor(s, ds, ses)));
}

// ---------- render ----------
function render() {
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === state.tab));
  if (state.tab !== "spots") destroyMap();
  if (state.tab === "outlook") renderOutlook();
  else if (state.tab === "spots") renderSpots();
  else renderOutings();
  afterChange();
}

// Every change ends in render(): keep the offline copy current and, in the iPhone app,
// the outing reminders in step with the planned outings.
let lastSynced = "";
function afterChange() {
  if (!state.user || state.offlineAt) return;
  saveCache();
  const key = JSON.stringify([state.spots.map(s => [s.id, s.name, s.lat, s.lng]), state.outings.map(o => [o.id, o.date, o.session, o.status, o.spot_id])]);
  if (key === lastSynced) return;
  lastSynced = key;
  if (NATIVE) import("./native.js").then(m => m.syncReminders(state.outings, state.spots)).catch(e => console.warn("reminders", e));
}

function header(title, right = "") {
  return `<header class="top"><div><div class="kicker">Dan Crowder Photography</div><h1>${title}</h1></div><div class="row">${right}</div></header>`;
}

function renderOutlook() {
  const here = hereSpot();
  const home = here || state.spots.find(s => s.favorite) || state.spots[0];
  const locbar = `<div class="locbar">
      <button class="btn loc" id="pickLoc"><svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg><span>${here ? esc(here.name) : "All my spots"}</span><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>
      ${here && here.id === "__here" ? `<button class="btn ghost sm" id="saveHere">Save as spot</button>` : ""}
      ${here ? `${gmapsBtn(here)}<button class="btn ghost sm" id="clearHere">All my spots</button>` : ""}
    </div>`;
  if (!home) { $app.innerHTML = `<div class="wrap">${header("Outlook")}${locbar}<div class="empty">Pick a location or add a spot to see the outlook.</div></div>`; return; }
  const ds = ymd(dayNoon(state.day)), noon = noonOf(ds), t = Sky.sunTimes(noon, home.lat, home.lng);
  const moon = Sky.moonIllumination(new Date(noon.valueOf() + 10 * 36e5));
  const mw = Sky.milkyWayWindow(noon, home.lat, home.lng);
  const ssAz = Sky.sunPosition(t.sunset, home.lat, home.lng).az, srAz = Sky.sunPosition(t.sunrise, home.lat, home.lng).az;

  // week strip: best score per session type per day
  let week = "";
  for (let i = 0; i < 7; i++) {
    const d = dayNoon(i), plans = state.wx ? dayPlans(i) : [];
    const best = ses => { const p = plans.filter(x => x.session === ses && x.score != null); return p.length ? Math.max(...p.map(x => x.score)) : null; };
    const dot = (ses, lbl) => { const b = best(ses); return `<span class="dot ${b == null ? "none" : Sky.verdict(b).cls}" title="${SESSIONS[ses]}">${lbl}${b == null ? "" : " " + b}</span>`; };
    week += `<div class="day ${i === state.day ? "on" : ""}" data-day="${i}"><div class="dn">${i === 0 ? "Today" : d.toLocaleDateString(undefined, { weekday: "short" })}</div><div class="dd">${d.getDate()}</div>
      <div class="dots">${dot("sunrise", "AM")}${dot("sunset", "PM")}</div></div>`;
  }

  let bets = "";
  if (!state.wx) bets = `<div class="loading">Checking the sky…</div>`;
  else {
    const plans = dayPlans(state.day).filter(p => p.score != null && (state.day > 0 || !p.window[1] || p.window[1] > new Date()));
    plans.sort((a, b) => b.score - a.score);
    bets = plans.length ? plans.map(betCard).join("") : `<div class="empty">${state.day === 0 ? "Today's light has passed. Check tomorrow." : "No forecast for this day yet."}</div>`;
  }
  const allAlerts = [...new Set(Object.values(state.alerts).flat().map(a => a.headline || a.event))];

  $app.innerHTML = `<div class="wrap">
    ${header("Outlook", `<button class="btn ghost sm" id="refresh">Refresh</button>`)}
    ${locbar}
    <div class="sky">
      <div class="cell"><div class="lbl">Sunrise</div><div class="val">${tm(t.sunrise)}</div><div class="sub">Golden until ${tm(t.goldenHourEnd)} · ${Sky.dirName(srAz)}</div></div>
      <div class="cell"><div class="lbl">Sunset</div><div class="val">${tm(t.sunset)}</div><div class="sub">Golden from ${tm(t.goldenHour)} · ${Sky.dirName(ssAz)}</div></div>
      <div class="cell"><div class="lbl">Blue hour</div><div class="val">${tm(t.blueDuskStart)}</div><div class="sub">to ${tm(t.blueDuskEnd)} · AM ${tm(t.blueDawnStart)}</div></div>
      <div class="cell"><div class="lbl">Moon</div><div class="val moonval">${moonButton(moon.phase, 34, home.lat < 0)}<span>${Math.round(moon.fraction * 100)}%</span></div><div class="sub"><span data-moonname>${Sky.moonPhaseName(moon.phase)}</span>${mw ? ` · core ${tm(mw.start)}–${tm(mw.end)}` : ""}</div></div>
    </div>
    <div class="small muted" style="margin-top:6px">Times for ${esc(home.name)} on ${fmtDate(ds, { weekday: "long", month: "long", day: "numeric" })}.</div>
    ${allAlerts.length ? `<div class="alertbox"><b>Weather alerts:</b> ${allAlerts.map(esc).join(" · ")}</div>` : ""}
    <div class="week">${week}</div>
    <div class="legend">${here ? `Sunrise (AM) and sunset (PM) scores at ${esc(here.name)}.` : "Best sunrise (AM) and sunset (PM) score across your spots."} Tap a day.</div>
    <h2>${here ? `At ${esc(here.name)}, ` : "Best bets, "}${state.day === 0 ? "today" : fmtDate(ds)}</h2>
    ${bets}
  </div>`;
}

// The moon as it should look, as a button: tapping it plays a lunar cycle that lands on this phase.
function moonButton(phase, size, south) {
  return `<button type="button" class="moonbtn" data-moonplay="${phase}" title="Tap to play the moon's cycle">${Moon.moonSvg(phase, { size, south, title: Sky.moonPhaseName(phase) })}</button>`;
}

function betCard(p) {
  const v = Sky.verdict(p.score), w = p.w;
  return `<div class="card bet">
    <div class="score ${v.cls}">${p.score}<small>${v.label}</small></div>
    <div>
      <h3>${esc(p.spot.name)}</h3>
      <span class="tag ${p.session}">${SESSIONS[p.session]} ${tm(p.window[0])}–${tm(p.window[1])}</span>${p.spot.area ? `<span class="tag">${esc(p.spot.area)}</span>` : ""}${p.warn.map(x => `<span class="tag alert">${esc(x)}</span>`).join("")}
      <ul class="reasons">${p.reasons.map(r => `<li>${esc(r)}</li>`).join("")}${p.facing ? `<li>${esc(p.facing)}</li>` : ""}</ul>
      ${w ? `<div class="wx">Clouds low ${Math.round(w.low)}% · mid ${Math.round(w.mid)}% · high ${Math.round(w.high)}% · ${Math.round(w.temp)}°F · wind ${Math.round(w.wind)} mph</div>` : ""}
      <div class="row" style="margin-top:10px">
        ${p.spot.id === "__here" ? `<button class="btn primary sm" id="saveHere2">Save as spot to plan</button>` : `<button class="btn primary sm" data-plan="${p.spot.id}|${p.dateStr}|${p.session}|${p.score}">Plan outing</button>`}
        <a class="btn ghost sm" href="${dirLink(p.spot)}" target="_blank" rel="noopener">Directions</a>
      </div>
    </div></div>`;
}

// ---------- spots ----------
function renderSpots() {
  const list = state.spots.map(s => `<div class="item" data-spot="${s.id}">
      <span class="pin" style="background:${KINDS[s.kind] || "#999"}"></span>
      <div style="flex:1;min-width:0"><div>${s.favorite ? '<span class="star">★</span> ' : ""}<b>${esc(s.name)}</b></div>
      <div class="small muted">${esc([s.area, s.kind, sessionsFor(s).map(x => SESSIONS[x]).join(", ")].filter(Boolean).join(" · "))}</div></div>
      <span class="muted small">${state.outings.filter(o => o.spot_id === s.id).length || ""}</span></div>`).join("");
  const keep = state.map && document.getElementById("map");
  const mv = state.moving && state.spots.find(s => s.id === state.moving);
  const html = mv ? `
    ${header("Move pin", `<button class="btn ghost sm" id="moveCancel">Cancel</button><button class="btn primary sm" id="moveSave">Save location</button>`)}
    <div class="small" style="margin-top:8px;color:var(--sun2)">Drag the pin for <b>${esc(mv.name)}</b> to the right place. Satellite view helps.</div>` : `
    ${header("Spots", `<button class="btn ghost sm" id="locate">My location</button><button class="btn primary sm" id="addSpot">+ Spot</button>`)}
    <div class="small muted" style="margin-top:8px" id="mapHint">${state.picking ? "Tap the map where the spot is." : "Orange lines show today's sunrise and sunset directions from the selected spot."}</div>`;
  if (keep) {
    document.getElementById("spotsHead").innerHTML = html;
    document.getElementById("spotList").innerHTML = list || `<div class="empty">No spots yet.</div>`;
    document.querySelector(".wrap").classList.toggle("picking", state.picking);
    if (mv) state.map.setView([mv.lat, mv.lng], 16);
    drawMarkers(); return;
  }
  $app.innerHTML = `<div class="wrap ${state.picking ? "picking" : ""}"><div id="spotsHead">${html}</div><div id="map"></div>
    <h2>All spots</h2><div class="card spotlist" id="spotList">${list || `<div class="empty">No spots yet.</div>`}</div></div>`;
  initMap();
}

function initMap() {
  if (!window.L) { document.getElementById("map").innerHTML = `<div class="empty">Map didn't load.</div>`; return; }
  const L = window.L;
  const map = L.map("map", { zoomControl: true });
  const street = L.tileLayer(STREET_TILES[0], { maxZoom: 19, attribution: STREET_TILES[1] });
  const sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Imagery © Esri" });
  const topo = L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", { maxZoom: 17, attribution: "© OpenTopoMap" });
  (ls("base") === "sat" ? sat : ls("base") === "topo" ? topo : street).addTo(map);
  L.control.layers({ Streets: street, Satellite: sat, Terrain: topo }).addTo(map);
  map.on("baselayerchange", e => ls("base", e.name === "Satellite" ? "sat" : e.name === "Terrain" ? "topo" : "street"));
  map.on("click", e => { if (state.picking) { state.picking = false; renderSpots(); openSpot({ lat: e.latlng.lat, lng: e.latlng.lng }); } });
  state.map = map; state.layers = L.layerGroup().addTo(map);
  const mv = state.moving && state.spots.find(s => s.id === state.moving);
  if (mv) map.setView([mv.lat, mv.lng], 16);
  else if (state.spots.length) map.fitBounds(state.spots.map(s => [s.lat, s.lng]), { padding: [30, 30], maxZoom: 12 });
  else map.setView([33.415, -111.83], 10);
  drawMarkers();
}

function destPoint(lat, lng, az, km) {
  const R = 6371, d = km / R, b = az * Math.PI / 180, p1 = lat * Math.PI / 180, l1 = lng * Math.PI / 180;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 * 180 / Math.PI, l2 * 180 / Math.PI];
}

function drawMarkers() {
  const L = window.L; if (!L || !state.map) return;
  state.layers.clearLayers();
  for (const s of state.spots) {
    const icon = L.divIcon({ className: "", html: `<div class="pin" style="background:${KINDS[s.kind] || "#999"}"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] });
    const moving = state.moving === s.id;
    if (state.moving && !moving) continue;
    const pos = moving && state.movePos ? state.movePos : [s.lat, s.lng];
    const m = L.marker(pos, { icon: moving ? L.divIcon({ className: "", html: `<div class="pin big" style="background:${KINDS[s.kind] || "#999"}"></div>`, iconSize: [26, 26], iconAnchor: [13, 13] }) : icon, draggable: moving, autoPan: true }).addTo(state.layers);
    if (moving) { m.on("dragend", () => { const ll = m.getLatLng(); state.movePos = [ll.lat, ll.lng]; drawSunLines({ ...s, lat: ll.lat, lng: ll.lng }); }); continue; }
    m.bindPopup(`<b>${esc(s.name)}</b><br><span class="muted">${esc(s.area || "")}</span><br><div class="row" style="margin-top:6px"><button class="btn sm primary" data-open="${s.id}">Open</button><button class="btn sm" data-move="${s.id}">Move pin</button><a class="btn sm" href="${dirLink(s)}" target="_blank" rel="noopener">Directions</a></div>`);
    m.on("click", () => { state.focusSpot = s.id; drawSunLines(s); });
  }
  const f = state.spots.find(s => s.id === (state.moving || state.focusSpot));
  if (f) drawSunLines(state.moving && state.movePos ? { ...f, lat: state.movePos[0], lng: state.movePos[1] } : f);
}

function drawSunLines(s) {
  const L = window.L; if (!state.map) return;
  if (state.sunLines) state.sunLines.remove();
  const t = Sky.sunTimes(dayNoon(0), s.lat, s.lng);
  const g = L.layerGroup();
  const rise = Sky.sunPosition(t.sunrise, s.lat, s.lng).az, set = Sky.sunPosition(t.sunset, s.lat, s.lng).az;
  L.polyline([[s.lat, s.lng], destPoint(s.lat, s.lng, rise, 4)], { color: "#f4b37e", weight: 3, dashArray: "6 6" }).bindTooltip(`Sunrise ${tm(t.sunrise)} · ${Math.round(rise)}°`).addTo(g);
  L.polyline([[s.lat, s.lng], destPoint(s.lat, s.lng, set, 4)], { color: "#e3894b", weight: 3 }).bindTooltip(`Sunset ${tm(t.sunset)} · ${Math.round(set)}°`).addTo(g);
  const mw = Sky.milkyWayWindow(dayNoon(0), s.lat, s.lng);
  if (mw) L.polyline([[s.lat, s.lng], destPoint(s.lat, s.lng, mw.peakAz, 4)], { color: "#a48fe0", weight: 3, dashArray: "2 6" }).bindTooltip(`Milky Way core ${tm(mw.peak)}`).addTo(g);
  g.addTo(state.map); state.sunLines = g;
}

function destroyMap() { if (state.map) { state.map.remove(); state.map = null; state.sunLines = null; } }

function openSpot(init) {
  const s = init.id ? state.spots.find(x => x.id === init.id) : { name: init.name || "", lat: init.lat, lng: init.lng, kind: "landscape", best_light: ["sunset"], links: [] };
  const isNew = !s.id;
  const chk = v => (s.best_light || []).includes(v) ? "checked" : "";
  const visits = isNew ? [] : state.outings.filter(o => o.spot_id === s.id);
  const sunNow = (() => { const t = Sky.sunTimes(dayNoon(0), s.lat, s.lng); return `Today: sunrise ${tm(t.sunrise)} toward ${Sky.dirName(Sky.sunPosition(t.sunrise, s.lat, s.lng).az)}, sunset ${tm(t.sunset)} toward ${Sky.dirName(Sky.sunPosition(t.sunset, s.lat, s.lng).az)}.`; })();
  $dlg.innerHTML = `<form method="dialog" id="spotForm">
    <h3>${isNew ? "New spot" : esc(s.name)}</h3>
    <div class="small muted">${s.lat.toFixed(5)}, ${s.lng.toFixed(5)} · ${sunNow}</div>
    <label class="f">Name</label><input name="name" value="${esc(s.name)}" required>
    <label class="f">Location: coordinates or a Google Maps link</label><input name="loc" value="${s.lat.toFixed(5)}, ${s.lng.toFixed(5)}">
    <div class="grid2">
      <div><label class="f">Area</label><input name="area" value="${esc(s.area)}" placeholder="Salt River"></div>
      <div><label class="f">Type</label><select name="kind">${Object.keys(KINDS).map(k => `<option ${s.kind === k ? "selected" : ""}>${k}</option>`).join("")}</select></div>
      <div><label class="f">Faces (camera direction)</label><select name="facing"><option value="">—</option>${Sky.COMPASS16.map(d => `<option ${s.facing === d ? "selected" : ""}>${d}</option>`).join("")}</select></div>
      <div><label class="f">Best season</label><input name="best_season" value="${esc(s.best_season)}"></div>
    </div>
    <label class="f">Best light</label>
    <div class="checks">${Object.entries(SESSIONS).map(([k, v]) => `<label><input type="checkbox" name="bl" value="${k}" ${chk(k)}>${v}</label>`).join("")}</div>
    <label class="f">Access, parking, fees</label><textarea name="access_notes">${esc(s.access_notes)}</textarea>
    <label class="f">Lenses to bring</label><input name="lenses" value="${esc(s.lenses)}">
    <label class="f">Shot ideas (one per line, becomes the shot list)</label><textarea name="ideas">${esc((s.ideas || "").replace(/; /g, "\n"))}</textarea>
    <label class="f">Notes</label><textarea name="notes">${esc(s.notes)}</textarea>
    <label class="f">Links: blog posts, store listings, galleries (Label | URL, one per line)</label>
    <textarea name="links">${esc((s.links || []).map(l => `${l.label} | ${l.url}`).join("\n"))}</textarea>
    <div class="checks" style="margin-top:10px"><label><input type="checkbox" name="favorite" ${s.favorite ? "checked" : ""}>Favorite</label><label><input type="checkbox" name="phone_series" ${s.phone_series ? "checked" : ""}>Phone photography series</label></div>
    ${visits.length ? `<label class="f">Outings here</label><div class="small">${visits.map(o => `${fmtDate(o.date)} · ${SESSIONS[o.session] || o.session} · ${o.status}${o.keepers ? ` · ${o.keepers} keepers` : ""}`).join("<br>")}</div>` : ""}
    <div class="dfoot">
      <button class="btn primary" value="save">Save</button>
      ${isNew ? "" : `<button class="btn" type="button" id="spotPlan">Plan outing</button><button class="btn" type="button" data-move="${s.id}">Move pin</button><button class="btn" type="button" data-usehere="${s.id}">Outlook here</button><a class="btn ghost" href="${dirLink(s)}" target="_blank" rel="noopener">Directions</a>${gmapsBtn(s, "btn ghost")}`}
      <span class="spacer"></span>
      ${isNew ? "" : `<button class="btn danger" type="button" id="spotDel">Delete</button>`}
      <button class="btn ghost" value="cancel" formnovalidate>Close</button>
    </div></form>`;
  $dlg.showModal();
  const f = document.getElementById("spotForm");
  f.onsubmit = async e => {
    if (e.submitter?.value !== "save") return;
    e.preventDefault();
    const row = {
      name: f.elements.name.value.trim(), area: f.elements.area.value.trim() || null, kind: f.elements.kind.value, facing: f.elements.facing.value || null,
      best_season: f.elements.best_season.value.trim() || null, best_light: [...f.querySelectorAll('[name=bl]:checked')].map(x => x.value),
      access_notes: f.elements.access_notes.value.trim() || null, lenses: f.elements.lenses.value.trim() || null, ideas: lines(f.elements.ideas.value).join("\n") || null,
      notes: f.elements.notes.value.trim() || null, favorite: f.elements.favorite.checked, phone_series: f.elements.phone_series.checked,
      links: parseLinks(f.elements.links.value), lat: s.lat, lng: s.lng
    };
    const loc = Geo.parseCoords(f.elements.loc.value);
    if (!loc) { toast(Geo.isShortGoogleLink(f.elements.loc.value) ? "Open that short link first, then copy the full Google Maps address" : "Couldn't read that location"); return; }
    row.lat = loc.lat; row.lng = loc.lng;
    const moved = !isNew && (Math.abs(loc.lat - s.lat) > 1e-6 || Math.abs(loc.lng - s.lng) > 1e-6);
    const q = isNew ? sb.from("shoot_spots").insert(row).select().single() : sb.from("shoot_spots").update(row).eq("id", s.id).select().single();
    const { data, error } = await q;
    if (error) { toast("Couldn't save: " + error.message); return; }
    if (isNew) state.spots.push(data); else Object.assign(s, data);
    state.focusSpot = data.id; $dlg.close(); toast("Spot saved");
    if (state.here && !state.here.spotId && Math.abs(state.here.lat - data.lat) < 1e-4 && Math.abs(state.here.lng - data.lng) < 1e-4) { state.here.spotId = data.id; state.here.name = data.name; ls("here", JSON.stringify(state.here)); }
    if (isNew || moved) loadWeather(true);
    render();
  };
  if (!isNew) {
    document.getElementById("spotDel").onclick = async () => {
      if (!confirm(`Delete “${s.name}”? Outings there will keep their notes but lose the link to the spot.`)) return;
      const { error } = await sb.from("shoot_spots").delete().eq("id", s.id);
      if (error) { toast("Couldn't delete: " + error.message); return; }
      state.spots = state.spots.filter(x => x.id !== s.id); $dlg.close(); render();
    };
    document.getElementById("spotPlan").onclick = () => { $dlg.close(); pickSession(s); };
  }
}

function parseLinks(txt) {
  return lines(txt.replace(/;/g, "\n")).map(l => { const [a, b] = l.includes("|") ? l.split("|").map(x => x.trim()) : [l, l]; return b && /^https?:/i.test(b) ? { label: a || b, url: b } : null; }).filter(Boolean);
}

function pickSession(s) {
  $dlg.innerHTML = `<form method="dialog" id="pickForm"><h3>Plan an outing</h3><div class="muted small">${esc(s.name)}</div>
    <div class="grid2"><div><label class="f">Date</label><input type="date" name="date" value="${ymd(dayNoon(0))}" required></div>
    <div><label class="f">Session</label><select name="session">${Object.entries(SESSIONS).map(([k, v]) => `<option value="${k}" ${sessionsFor(s)[0] === k ? "selected" : ""}>${v}</option>`).join("")}</select></div></div>
    <div class="dfoot"><button class="btn primary" value="ok">Create</button><button class="btn ghost" value="cancel" formnovalidate>Cancel</button></div></form>`;
  $dlg.showModal();
  const f = document.getElementById("pickForm");
  f.onsubmit = e => { if (e.submitter?.value !== "ok") return; e.preventDefault(); const p = planFor(s, f.elements.date.value, f.elements.session.value); $dlg.close(); createOuting(s, f.elements.date.value, f.elements.session.value, p.score); };
}

// ---------- outings ----------
async function createOuting(spot, date, session, score) {
  const existing = state.outings.find(o => o.spot_id === spot.id && o.date === date && o.session === session && o.status === "planned");
  if (existing) { state.tab = "outings"; ls("tab", "outings"); render(); openOuting(existing.id); return; }
  const shots = lines(spot.ideas).map(text => ({ text, done: false }));
  const packing = [...state.packing.map(text => ({ text, done: false }))];
  if (spot.lenses) packing.unshift({ text: `For this spot: ${spot.lenses}`, done: false });
  if (spot.phone_series) shots.push({ text: "Phone-only set for the phone photography series", done: false });
  const { data, error } = await sb.from("shoot_outings").insert({ spot_id: spot.id, date, session, score: Number.isFinite(+score) ? +score : null, shot_list: shots, packing }).select().single();
  if (error) { toast("Couldn't create: " + error.message); return; }
  state.outings.unshift(data); state.tab = "outings"; ls("tab", "outings"); render(); openOuting(data.id); toast("Outing planned");
}

function renderOutings() {
  const today = ymd(new Date());
  const up = state.outings.filter(o => o.status === "planned" && o.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const past = state.outings.filter(o => !up.includes(o));
  const card = o => {
    const s = state.spots.find(x => x.id === o.spot_id);
    const sd = o.shot_list.filter(x => x.done).length, pd = o.packing.filter(x => x.done).length;
    return `<div class="card outing" data-outing="${o.id}"><div class="row"><b style="font-family:Lora,serif;font-size:16px">${esc(s?.name || "Deleted spot")}</b><span class="spacer"></span><span class="status ${o.status}">${o.status}</span></div>
      <span class="tag ${o.session}">${SESSIONS[o.session] || o.session}</span><span class="tag">${fmtDate(o.date)}</span>${o.score != null ? `<span class="tag">Forecast score ${o.score}</span>` : ""}
      <div class="small muted" style="margin-top:6px">Shots ${sd}/${o.shot_list.length} · Packed ${pd}/${o.packing.length}${o.keepers ? ` · ${o.keepers} keepers` : ""}</div></div>`;
  };
  $app.innerHTML = `<div class="wrap">${header("Outings", `<button class="btn ghost sm" id="packTpl">Packing list</button>`)}
    <h2>Coming up</h2>${up.map(card).join("") || `<div class="empty">Nothing planned. Pick a good-looking evening from the Outlook.</div>`}
    ${past.length ? `<h2>Past</h2>${past.map(card).join("")}` : ""}</div>`;
}

// Moon on the night of the outing (the same moment the night score uses).
function outingMoon(o, s) {
  const m = Sky.moonIllumination(new Date(noonOf(o.date).valueOf() + 12 * 36e5));
  const pct = Math.round(m.fraction * 100);
  const hint = o.session === "night" ? (m.fraction > 0.5 ? " · bright: washes out the Milky Way" : m.fraction < 0.25 ? " · dark sky" : "") : "";
  return `<div class="moonrow">${moonButton(m.phase, 44, s ? s.lat < 0 : false)}<div><div class="small"><b>Moon ${pct}%</b> · <span data-moonname>${Sky.moonPhaseName(m.phase)}</span></div><div class="small muted">How it should look that night${hint}</div></div></div>`;
}

function openOuting(id) {
  const o = state.outings.find(x => x.id === id); if (!o) return;
  const s = state.spots.find(x => x.id === o.spot_id);
  const p = s ? planFor(s, o.date, o.session) : null;
  const list = (key, label) => `<label class="f">${label}</label><ul class="checklist" data-list="${key}">${o[key].map((x, i) => `<li class="${x.done ? "done" : ""}"><input type="checkbox" data-i="${i}" ${x.done ? "checked" : ""}><span>${esc(x.text)}</span><button type="button" class="x" data-del="${i}" aria-label="Remove">×</button></li>`).join("")}</ul>
    <div class="addline" data-add="${key}"><input placeholder="Add…"><button type="button" class="btn sm">Add</button></div>`;
  $dlg.innerHTML = `<form method="dialog" id="outForm">
    <h3>${esc(s?.name || "Outing")}</h3>
    <div class="small muted">${fmtDate(o.date, { weekday: "long", month: "long", day: "numeric" })} · ${SESSIONS[o.session] || o.session}${p ? ` · ${tm(p.window[0])}–${tm(p.window[1])}` : ""}</div>
    ${outingMoon(o, s)}
    ${p && p.score != null ? `<div class="small" style="margin-top:6px">Latest forecast: <b>${p.score} (${Sky.verdict(p.score).label})</b>. ${esc(p.reasons.join(". "))}${p.facing ? ". " + esc(p.facing) : ""}</div>` : ""}
    ${p && p.warn.length ? `<div class="alertbox">${p.warn.map(esc).join(" · ")}</div>` : ""}
    ${s?.access_notes ? `<div class="small muted" style="margin-top:6px">Access: ${esc(s.access_notes)}</div>` : ""}
    <label class="f">Status</label>
    <div class="checks">${["planned", "done", "scrubbed"].map(v => `<label><input type="radio" name="status" value="${v}" ${o.status === v ? "checked" : ""}>${v}</label>`).join("")}</div>
    ${list("shot_list", "Shot list")}
    ${list("packing", "Packing")}
    <div class="grid2"><div><label class="f">Keepers</label><input type="number" min="0" name="keepers" value="${o.keepers ?? ""}"></div><div></div></div>
    <label class="f">Notes</label><textarea name="notes" placeholder="What worked, what to try next time">${esc(o.notes)}</textarea>
    <label class="f">Links: edits, blog post, store listing (Label | URL, one per line)</label><textarea name="links">${esc((o.links || []).map(l => `${l.label} | ${l.url}`).join("\n"))}</textarea>
    ${(o.links || []).length ? `<div class="small">${o.links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join(" · ")}</div>` : ""}
    <div class="dfoot">
      <button class="btn primary" value="save">Save</button>
      <button class="btn" type="button" id="toBlog">Add to Blog Plan</button>
      <a class="btn" href="${STORE_NEW_PRODUCT}" target="_blank" rel="noopener">New store listing</a>
      ${s ? `<a class="btn ghost" href="${dirLink(s)}" target="_blank" rel="noopener">Directions</a>` : ""}
      <span class="spacer"></span>
      <button class="btn danger" type="button" id="outDel">Delete</button>
      <button class="btn ghost" value="cancel" formnovalidate>Close</button>
    </div></form>`;
  $dlg.showModal();
  const f = document.getElementById("outForm");
  const persist = async fields => { Object.assign(o, fields); const { error } = await sb.from("shoot_outings").update(fields).eq("id", o.id); if (error) toast("Couldn't save: " + error.message); };
  f.addEventListener("change", e => {
    const ul = e.target.closest("[data-list]");
    if (ul) { const k = ul.dataset.list, i = +e.target.dataset.i; o[k][i].done = e.target.checked; e.target.parentElement.classList.toggle("done", e.target.checked); persist({ [k]: o[k] }); }
    if (e.target.name === "status") persist({ status: e.target.value });
  });
  f.addEventListener("click", e => {
    const del = e.target.closest("[data-del]");
    if (del) { const k = del.closest("[data-list]").dataset.list; o[k].splice(+del.dataset.del, 1); persist({ [k]: o[k] }).then(() => openOuting(o.id)); return; }
    const add = e.target.closest("[data-add] button");
    if (add) { const box = add.parentElement, inp = box.querySelector("input"), k = box.dataset.add; if (!inp.value.trim()) return; o[k].push({ text: inp.value.trim(), done: false }); persist({ [k]: o[k] }).then(() => openOuting(o.id)); }
  });
  f.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.closest("[data-add]")) { e.preventDefault(); e.target.parentElement.querySelector("button").click(); } });
  f.onsubmit = async e => {
    if (e.submitter?.value !== "save") { render(); return; }
    e.preventDefault();
    await persist({ notes: f.elements.notes.value.trim() || null, keepers: f.elements.keepers.value === "" ? null : +f.elements.keepers.value, links: parseLinks(f.elements.links.value), status: f.querySelector("[name=status]:checked").value });
    $dlg.close(); toast("Saved"); render();
  };
  document.getElementById("outDel").onclick = async () => {
    if (!confirm("Delete this outing?")) return;
    const { error } = await sb.from("shoot_outings").delete().eq("id", o.id);
    if (error) { toast("Couldn't delete: " + error.message); return; }
    state.outings = state.outings.filter(x => x.id !== o.id); $dlg.close(); render();
  };
  document.getElementById("toBlog").onclick = () => addToBlogPlan(o, s);
}

async function addToBlogPlan(o, s) {
  const due = ymd(new Date(noonOf(o.date).valueOf() + 3 * 864e5));
  const section = "Shoot follow-ups";
  const { data: existing } = await sb.from("blogplan_tasks").select("section_order,sort").eq("section", section);
  const order = existing?.length ? existing[0].section_order : 90;
  const sort = existing?.length ? Math.max(...existing.map(x => x.sort)) + 1 : 0;
  const notes = [`${SESSIONS[o.session]} at ${s?.name || "spot"}, ${fmtDate(o.date)}.`, o.keepers ? `${o.keepers} keepers.` : "", o.notes || "", s?.phone_series ? "Part of the phone photography series." : ""].filter(Boolean).join(" ");
  const { error } = await sb.from("blogplan_tasks").insert({ section, section_order: order, sort, title: `Edit and post: ${s?.name || "shoot"} (${fmtDate(o.date, { month: "short", day: "numeric" })})`, notes, due });
  if (error) { toast("Couldn't add to Blog Plan: " + error.message); return; }
  toast("Added to Blog Plan under “Shoot follow-ups”");
}

function openPacking() {
  $dlg.innerHTML = `<form method="dialog" id="packForm"><h3>Default packing list</h3>
    <div class="small muted">Every new outing starts with this list. One item per line.</div>
    <textarea name="items" style="min-height:260px;margin-top:10px">${esc(state.packing.join("\n"))}</textarea>
    <div class="dfoot"><button class="btn primary" value="save">Save</button><button class="btn ghost" value="cancel" formnovalidate>Cancel</button></div></form>`;
  $dlg.showModal();
  const f = document.getElementById("packForm");
  f.onsubmit = async e => {
    if (e.submitter?.value !== "save") return;
    e.preventDefault();
    const items = f.elements.items.value.split("\n").map(x => x.trim()).filter(Boolean);
    const { error } = await sb.from("shoot_settings").upsert({ id: 1, packing_template: items });
    if (error) { toast("Couldn't save: " + error.message); return; }
    state.packing = items; $dlg.close(); toast("Packing list saved");
  };
}

// ---------- moving a pin ----------
async function saveMove() {
  const s = state.spots.find(x => x.id === state.moving);
  if (!s || !state.movePos) { state.moving = null; render(); return; }
  const [lat, lng] = state.movePos;
  const { error } = await sb.from("shoot_spots").update({ lat, lng }).eq("id", s.id);
  if (error) { toast("Couldn't move: " + error.message); return; }
  s.lat = lat; s.lng = lng;
  if (state.here?.spotId === s.id) { state.here.lat = lat; state.here.lng = lng; ls("here", JSON.stringify(state.here)); }
  state.moving = null; state.movePos = null; state.focusSpot = s.id;
  toast("Pin moved"); loadWeather(true); render();
}

// ---------- choosing the planning location ----------
function openLocation() {
  const near = hereSpot() || state.spots[0] || { lat: 33.415, lng: -111.83 };
  $dlg.innerHTML = `<form method="dialog" id="locForm"><h3>Plan for a location</h3>
    <div class="small muted">The Outlook recalculates light, weather and scores for wherever you pick.</div>
    <div class="row" style="margin-top:12px"><button type="button" class="btn primary" id="locGps">Use my current location</button><button type="button" class="btn" data-locall>All my spots</button></div>
    <label class="f">Search for a place</label>
    <div class="addline"><input name="q" placeholder="Peralta Trailhead, Saguaro Lake, Sedona…" autocomplete="off"><button type="button" class="btn sm" id="locSearch">Search</button></div>
    <div class="results" id="locResults"></div>
    <label class="f">Or paste a Google Maps link or coordinates</label>
    <div class="addline"><input name="link" placeholder="https://www.google.com/maps/place/… or 33.46, -111.48" autocomplete="off"><button type="button" class="btn sm" id="locLink">Go</button></div>
    <label class="f">Or tap the map</label>
    <div id="pickMap"></div>
    <div class="row" style="margin-top:8px" id="pickRow" hidden><span class="small muted" id="pickTxt"></span><span class="spacer"></span><button type="button" class="btn primary sm" id="pickUse">Use this point</button></div>
    ${state.spots.length ? `<label class="f">Your spots</label><div class="results">${state.spots.map(s => `<button type="button" class="res" data-locspot="${s.id}"><b>${esc(s.name)}</b><span>${esc(s.area || "")}</span></button>`).join("")}</div>` : ""}
    <div class="dfoot"><span class="spacer"></span><button class="btn ghost" value="cancel" formnovalidate>Close</button></div></form>`;
  $dlg.showModal();
  const f = document.getElementById("locForm"), out = document.getElementById("locResults");
  const choose = async (lat, lng, name) => { $dlg.close(); toast("Updating the outlook…"); setHere({ lat, lng, name: name || "Dropped pin" }); if (!name) { const n = await Geo.reverseName(lat, lng); if (n && state.here && state.here.lat === lat) { state.here.name = n; ls("here", JSON.stringify(state.here)); render(); } } };
  let pick = null, pm = null;
  if (window.L) {
    const L = window.L;
    pm = L.map("pickMap").setView([near.lat, near.lng], 10);
    L.tileLayer(STREET_TILES[0], { maxZoom: 19, attribution: STREET_TILES[1] }).addTo(pm);
    let mk = null;
    pm.on("click", e => {
      pick = e.latlng;
      if (mk) mk.setLatLng(pick); else mk = L.marker(pick, { draggable: true }).addTo(pm).on("dragend", () => { pick = mk.getLatLng(); txt(); });
      txt();
    });
    const txt = () => { document.getElementById("pickRow").hidden = false; document.getElementById("pickTxt").textContent = `${pick.lat.toFixed(5)}, ${pick.lng.toFixed(5)}`; };
    setTimeout(() => pm.invalidateSize(), 50);
  }
  const search = async () => {
    const q = f.elements.q.value.trim(); if (!q) return;
    const c = Geo.parseCoords(q); if (c) return choose(c.lat, c.lng);
    out.innerHTML = `<div class="small muted">Searching…</div>`;
    try {
      const rs = await Geo.searchPlaces(q, near);
      out.innerHTML = rs.length ? rs.map((r, i) => `<button type="button" class="res" data-res="${i}"><b>${esc(r.name)}</b><span>${esc(r.detail)}</span></button>`).join("") : `<div class="small muted">No matches. Try a nearby town or trailhead name.</div>`;
      out.querySelectorAll("[data-res]").forEach(b => b.onclick = () => { const r = rs[+b.dataset.res]; choose(r.lat, r.lng, r.name); });
    } catch (e) { out.innerHTML = `<div class="small muted">Search isn't responding. Paste a link or tap the map instead.</div>`; }
  };
  document.getElementById("locSearch").onclick = search;
  f.elements.q.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); search(); } });
  const link = () => {
    const v = f.elements.link.value, c = Geo.parseCoords(v);
    if (c) return choose(c.lat, c.lng, Geo.placeNameFromLink(v));
    toast(Geo.isShortGoogleLink(v) ? "Open that short link first, then copy the full address from the address bar" : "Couldn't find coordinates in that");
  };
  document.getElementById("locLink").onclick = link;
  f.elements.link.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); link(); } });
  document.getElementById("pickUse").onclick = () => pick && choose(pick.lat, pick.lng);
  document.getElementById("locGps").onclick = () => {
    if (!navigator.geolocation) return toast("Location isn't available");
    toast("Finding you…");
    navigator.geolocation.getCurrentPosition(p => choose(p.coords.latitude, p.coords.longitude), () => toast("Couldn't get your location"), { enableHighAccuracy: true, timeout: 10000 });
  };
  f.querySelectorAll("[data-locspot]").forEach(b => b.onclick = () => { const s = state.spots.find(x => x.id === b.dataset.locspot); $dlg.close(); setHere({ spotId: s.id, name: s.name, lat: s.lat, lng: s.lng }); });
  f.querySelector("[data-locall]").onclick = () => { $dlg.close(); setHere(null); };
  $dlg.addEventListener("close", () => pm && pm.remove(), { once: true });
}

// ---------- events ----------
document.getElementById("tabs").addEventListener("click", e => {
  const b = e.target.closest("[data-tab]"); if (!b) return;
  state.tab = b.dataset.tab; state.picking = false; state.moving = null; state.movePos = null; ls("tab", state.tab); render(); window.scrollTo(0, 0);
});

document.addEventListener("click", e => {
  const el = e.target;
  const day = el.closest("[data-day]"); if (day) { state.day = +day.dataset.day; render(); return; }
  const plan = el.closest("[data-plan]");
  if (plan) { const [sid, d, ses, sc] = plan.dataset.plan.split("|"); createOuting(state.spots.find(s => s.id === sid), d, ses, sc); return; }
  const mp = el.closest("[data-moonplay]");
  if (mp) {
    const label = mp.parentElement.closest(".cell, .moonrow")?.querySelector("[data-moonname]");
    const end = +mp.dataset.moonplay;
    Moon.playCycle(mp.querySelector("svg"), end, ph => { if (label) label.textContent = Sky.moonPhaseName(ph); });
    return;
  }
  if (el.closest("#refresh")) { loadWeather(true); toast("Refreshing forecast…"); return; }
  if (el.closest("#addSpot")) { state.picking = !state.picking; renderSpots(); return; }
  if (el.closest("#locate")) {
    if (!navigator.geolocation) return toast("Location isn't available");
    navigator.geolocation.getCurrentPosition(p => {
      state.map?.setView([p.coords.latitude, p.coords.longitude], 15);
      if (confirm("Save a new spot right here?")) { state.picking = false; openSpot({ lat: p.coords.latitude, lng: p.coords.longitude }); }
    }, () => toast("Couldn't get your location"), { enableHighAccuracy: true, timeout: 10000 });
    return;
  }
  const open = el.closest("[data-open]"); if (open) { openSpot({ id: open.dataset.open }); return; }
  const mvb = el.closest("[data-move]");
  if (mvb) { if ($dlg.open) $dlg.close(); state.map?.closePopup(); state.moving = mvb.dataset.move; state.movePos = null; state.picking = false; state.tab = "spots"; ls("tab", "spots"); render(); return; }
  if (el.closest("#moveCancel")) { state.moving = null; state.movePos = null; render(); return; }
  if (el.closest("#moveSave")) { saveMove(); return; }
  const uh = el.closest("[data-usehere]");
  if (uh) { const s = state.spots.find(x => x.id === uh.dataset.usehere); $dlg.close(); state.tab = "outlook"; ls("tab", "outlook"); setHere({ spotId: s.id, name: s.name, lat: s.lat, lng: s.lng }); return; }
  if (el.closest("#pickLoc")) { openLocation(); return; }
  if (el.closest("#clearHere")) { setHere(null); return; }
  if (el.closest("#saveHere") || el.closest("#saveHere2")) { const h = state.here; openSpot({ lat: h.lat, lng: h.lng, name: h.name }); return; }
  const spot = el.closest("[data-spot]");
  if (spot) {
    const s = state.spots.find(x => x.id === spot.dataset.spot);
    if (state.map) { state.focusSpot = s.id; state.map.setView([s.lat, s.lng], 13); drawSunLines(s); }
    openSpot({ id: s.id }); return;
  }
  const out = el.closest("[data-outing]"); if (out) { openOuting(out.dataset.outing); return; }
  if (el.closest("#packTpl")) { openPacking(); return; }
});

document.addEventListener("visibilitychange", () => { if (!document.hidden && state.user) loadWeather(); });

boot();
