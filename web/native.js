// native.js — iPhone-only extras. app.js loads this only inside the Capacitor app.
//
// Outing reminders: each planned outing gets a local notification an hour before its
// light starts (the start of the same window the Outlook shows), e.g.
// "Sunset at Lost Dutchman · Golden hour starts 5:02 PM". Reminders are rebuilt from
// the planned outings whenever they change, so done, scrubbed or deleted outings drop off.

import * as Sky from "./sky.js";

const LEAD_MIN = 60;
const ID_BASE = 41000; // our notification ids are ID_BASE + n
const SESSIONS = { sunrise: "Sunrise", sunset: "Sunset", blue: "Blue hour", night: "Night sky" };

// The build adds @capacitor/local-notifications' own script (dist/plugin.js), which puts the
// plugin on a global such as window.capacitorLocalNotifications.
const plugin = () => {
  for (const k of Object.keys(window)) {
    if (/^capacitor/i.test(k) && window[k]?.LocalNotifications) return window[k].LocalNotifications;
  }
  return window.Capacitor?.Plugins?.LocalNotifications;
};
const tm = d => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function noonOf(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d, 12); }

/** When an outing's light starts, matching planFor() in app.js. */
function lightStart(outing, spot) {
  const noon = noonOf(outing.date), t = Sky.sunTimes(noon, spot.lat, spot.lng);
  switch (outing.session) {
    case "sunrise": return { at: t.blueDawnStart, what: `Blue hour starts ${tm(t.blueDawnStart)}, sunrise ${tm(t.sunrise)}` };
    case "sunset": return { at: t.goldenHour, what: `Golden hour starts ${tm(t.goldenHour)}, sunset ${tm(t.sunset)}` };
    case "blue": return { at: t.blueDuskStart, what: `Blue hour starts ${tm(t.blueDuskStart)}` };
    default: {
      const mw = Sky.milkyWayWindow(noon, spot.lat, spot.lng);
      return mw
        ? { at: mw.start, what: `Milky Way core up from ${tm(mw.start)}, peaks ${tm(mw.peak)}` }
        : { at: t.night, what: `Dark from ${tm(t.night)}` };
    }
  }
}

let asked = false;
async function allowed(LN) {
  let p = await LN.checkPermissions();
  if (p.display === "prompt" && !asked) { asked = true; p = await LN.requestPermissions(); }
  return p.display === "granted";
}

let running = Promise.resolve();
export function syncReminders(outings, spots) {
  running = running.then(() => sync(outings, spots)).catch(e => console.warn("reminders", e));
  return running;
}

async function sync(outings, spots) {
  const LN = plugin();
  if (!LN) return;
  const now = Date.now();
  const wanted = [];
  for (const o of outings) {
    if (o.status !== "planned") continue;
    const s = spots.find(x => x.id === o.spot_id);
    if (!s) continue;
    const start = lightStart(o, s);
    if (!(start.at instanceof Date) || isNaN(start.at)) continue;
    const fireAt = new Date(start.at.valueOf() - LEAD_MIN * 6e4);
    if (fireAt.valueOf() <= now + 6e4) continue;
    wanted.push({
      title: `${SESSIONS[o.session] || o.session} at ${s.name}`,
      body: `${start.what}. Time to head out.`,
      schedule: { at: fireAt, allowWhileIdle: true },
      extra: { outingId: o.id },
    });
  }
  // iOS keeps at most 64 pending notifications per app; the soonest matter most.
  wanted.sort((a, b) => a.schedule.at - b.schedule.at);
  const list = wanted.slice(0, 60).map((n, i) => ({ ...n, id: ID_BASE + i }));

  const pending = (await LN.getPending()).notifications || [];
  const ours = pending.filter(n => n.id >= ID_BASE && n.id < ID_BASE + 1000);
  if (ours.length) await LN.cancel({ notifications: ours.map(n => ({ id: n.id })) });
  if (!list.length || !(await allowed(LN))) return;
  await LN.schedule({ notifications: list });
}
