// moon.js — draws the moon as it should look for a given phase, as an inline SVG.
// phase is SunCalc's: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter.
// In the northern hemisphere a waxing moon is lit on the right; south of the equator the
// picture is mirrored.

const PI2 = Math.PI * 2;
let uid = 0;

// Lit part of a disk of radius r centred at (c, c).
export function litPath(phase, r, c = r) {
  const p = ((phase % 1) + 1) % 1;
  const frac = (1 - Math.cos(PI2 * p)) / 2;
  if (frac < 0.005) return "";
  if (frac > 0.995) return `M${c} ${c - r}A${r} ${r} 0 1 1 ${c} ${c + r}A${r} ${r} 0 1 1 ${c} ${c - r}Z`;
  const k = Math.cos(PI2 * p);              // > 0 crescent, < 0 gibbous
  const rx = Math.abs(k) * r;
  const waxing = p < 0.5;
  // Outer limb from top to bottom on the lit side, then the terminator back up.
  const limb = waxing ? 1 : 0;
  const term = waxing ? (k > 0 ? 0 : 1) : (k > 0 ? 1 : 0);
  return `M${c} ${c - r}A${r} ${r} 0 0 ${limb} ${c} ${c + r}A${rx.toFixed(2)} ${r} 0 0 ${term} ${c} ${c - r}Z`;
}

// Rough near-side seas (Imbrium, Procellarum, Serenitatis, Tranquillitatis, Crisium, Nubium...)
// on a 100-unit disk, blurred so it reads as the moon rather than a pie chart.
const MARIA = [
  [34, 34, 15, 11, -20], [24, 54, 11, 17, 10], [56, 33, 8, 7, 0], [63, 46, 10, 8, 20],
  [79, 41, 6, 5, 0], [70, 62, 7, 6, 0], [45, 66, 9, 6, 0], [38, 50, 6, 5, 0]
];

// opts: { size, south, title }
export function moonSvg(phase, opts = {}) {
  const size = opts.size || 40, id = `mn${++uid}`;
  const d = litPath(phase, 50, 50);
  const tex = (fill, op) => `<g filter="url(#${id}b)" opacity="${op}">` +
    MARIA.map(([x, y, rx, ry, a]) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${a} ${x} ${y})" fill="${fill}"/>`).join("") + `</g>`;
  // Tycho: the bright crater near the bottom, with faint rays.
  const tycho = `<g opacity=".5"><circle cx="46" cy="82" r="2.4" fill="#fffaf0"/><path d="M46 82L40 60M46 82L60 64M46 82L30 74M46 82L64 90" stroke="#fffaf0" stroke-width="1" opacity=".5"/></g>`;
  return `<svg class="moonpic" width="${size}" height="${size}" viewBox="0 0 100 100" role="img" aria-label="${opts.title || "Moon"}"${opts.south ? ' style="transform:scaleX(-1)"' : ""}>
    <defs>
      <radialGradient id="${id}g" cx="42%" cy="38%" r="70%"><stop offset="0" stop-color="#fbf6ea"/><stop offset=".75" stop-color="#e4dccb"/><stop offset="1" stop-color="#bdb3a1"/></radialGradient>
      <filter id="${id}b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.6"/></filter>
      <clipPath id="${id}c"><path data-lit="" d="${d}"/></clipPath>
    </defs>
    <circle cx="50" cy="50" r="49" fill="#2b2a2f" stroke="#48444a" stroke-width="1"/>
    ${tex("#38363c", 0.8)}
    <g clip-path="url(#${id}c)"><circle cx="50" cy="50" r="50" fill="url(#${id}g)"/>${tex("#a39a8a", 0.6)}${tycho}</g>
  </svg>`;
}

// Plays one lunar cycle on an SVG made by moonSvg, ending on endPhase.
// onStep(phase) lets the caller update a label as it goes.
export function playCycle(svg, endPhase, onStep, ms = 2600) {
  const path = svg.querySelector("[data-lit]");
  if (!path) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (svg._anim) cancelAnimationFrame(svg._anim);
  const t0 = performance.now(), start = endPhase - 1;
  const step = now => {
    const t = Math.min(1, (now - t0) / ms);
    const e = 1 - Math.pow(1 - t, 3);         // ease out, so it settles on today's phase
    const p = start + e;
    path.setAttribute("d", litPath(p, 50, 50));
    if (onStep) onStep(((p % 1) + 1) % 1);
    if (t < 1) svg._anim = requestAnimationFrame(step); else svg._anim = null;
  };
  svg._anim = requestAnimationFrame(step);
}
