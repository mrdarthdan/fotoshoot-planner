// geo.js — place search, reverse lookup and Google Maps link parsing (no API keys needed).

const valid = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

// Accepts plain "33.46, -111.48" or Google Maps URLs in their common shapes:
// .../@33.46,-111.48,15z  ?q=33.46,-111.48  ?query=  ?ll=  ?destination=  !3d33.46!4d-111.48  /place/33.46,-111.48
export function parseCoords(text) {
  if (!text) return null;
  let s = String(text).trim();
  try { s = decodeURIComponent(s); } catch (e) { /* keep raw */ }
  const num = "(-?\\d{1,3}(?:\\.\\d+)?)";
  const patterns = [
    new RegExp(`!3d${num}!4d${num}`),
    new RegExp(`@${num},\\s*${num}`),
    new RegExp(`[?&](?:q|query|ll|destination|center|daddr)=${num},\\s*${num}`),
    new RegExp(`/place/${num},\\s*${num}`),
    new RegExp(`^${num}\\s*[, ]\\s*${num}$`)
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) { const lat = parseFloat(m[1]), lng = parseFloat(m[2]); if (valid(lat, lng)) return { lat, lng }; }
  }
  return null;
}

export const isShortGoogleLink = s => /maps\.app\.goo\.gl|goo\.gl\/maps/i.test(s || "");

// Name from a Google Maps /place/<Name>/ URL, if present.
export function placeNameFromLink(s) {
  const m = String(s || "").match(/\/place\/([^/@]+)/);
  if (!m) return null;
  const name = decodeURIComponent(m[1].replace(/\+/g, " ")).trim();
  return /^-?\d/.test(name) ? null : name;
}

const short = name => (name || "").split(",").slice(0, 2).map(x => x.trim()).join(", ");

export async function searchPlaces(q, near) {
  const p = new URLSearchParams({ q, format: "jsonv2", limit: "8", addressdetails: "0" });
  if (near) p.set("viewbox", `${near.lng - 1.5},${near.lat + 1.5},${near.lng + 1.5},${near.lat - 1.5}`);
  const r = await fetch(`https://nominatim.openstreetmap.org/search?${p}`, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error("Search failed");
  const j = await r.json();
  return j.map(x => ({ name: x.name || short(x.display_name), detail: x.display_name, lat: +x.lat, lng: +x.lon }));
}

export async function reverseName(lat, lng) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=jsonv2&zoom=14`, { headers: { Accept: "application/json" } });
    if (!r.ok) return null;
    const j = await r.json();
    return j.name || short(j.display_name) || null;
  } catch (e) { return null; }
}

export const googleMapsLink = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
