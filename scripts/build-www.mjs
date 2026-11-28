// Builds www/ for the iPhone app from web/ (the same files that go on vPages).
// The app has to work without a connection, so the libraries the web version loads from
// CDNs are copied in from node_modules and the page points at those copies instead.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const web = join(root, "web"), www = join(root, "www"), nm = join(root, "node_modules");
rmSync(www, { recursive: true, force: true });
cpSync(web, www, { recursive: true });
mkdirSync(join(www, "vendor"), { recursive: true });

const copy = (from, to) => {
  const src = join(nm, from);
  if (!existsSync(src)) throw new Error(`missing ${from}; run npm install`);
  cpSync(src, join(www, "vendor", to), { recursive: true });
};
copy("@supabase/supabase-js/dist/umd/supabase.js", "supabase.js");
copy("leaflet/dist", "leaflet");
copy("@capacitor/core/dist/capacitor.js", "capacitor.js");
copy("@capacitor/local-notifications/dist/plugin.js", "local-notifications.js");

const swap = (file, from, to) => {
  const p = join(www, file);
  const s = readFileSync(p, "utf8");
  if (!s.includes(from)) throw new Error(`${file}: expected to find ${from}`);
  writeFileSync(p, s.split(from).join(to));
};

// No page zoom in the app: iOS zooms in when a text field under 16px gets focus and doesn't
// zoom back out, which pushed the layout into the screen edges. (Leaflet does its own pinch.)
swap("index.html", 'content="width=device-width, initial-scale=1, viewport-fit=cover"',
  'content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"');

// supabase-js: the UMD build sets window.supabase.
swap("app.js",
  'import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";',
  "const { createClient } = window.supabase;");
swap("index.html", '<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="">',
  '<link rel="stylesheet" href="vendor/leaflet/leaflet.css">');
swap("index.html", '<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>',
  '<script src="vendor/leaflet/leaflet.js"></script>');
swap("index.html", '<script type="module" src="app.js"></script>',
  '<script src="vendor/capacitor.js"></script>\n<script src="vendor/local-notifications.js"></script>\n' +
  '<script src="vendor/supabase.js"></script>\n<script type="module" src="app.js"></script>');
console.log("www/ is ready");
