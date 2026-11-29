# Shoot Planner

Desert landscape shoot planning: saved spots on a map, a go/no-go score for sunrise, sunset, blue hour and night sky at each spot, and planned outings with shot lists and packing lists. Data lives in Supabase (same project and accounts as Crowder Kitchen and Blog Plan), behind row-level security.

- **Moon picture:** wherever the moon phase shows (the Outlook and each outing), a drawing shows how the moon should look that night, mirrored south of the equator. Tap it to play the lunar cycle; it lands on that night's phase. (`web/moon.js`)
- **Web:** `web/` is the app as published on vPages (https://darthdan.vpages.site/shoot-planner/). Publish it there as is.
- **iPhone:** the same files, wrapped with [Capacitor](https://capacitorjs.com/) and built by GitHub Actions.

## iPhone app

Every push to `main` runs **Actions → Build iOS app**, which makes an unsigned `ShootPlanner.ipa` (in the run's artifacts, kept 30 days). Install it with AltStore or Sideloadly, which sign it with your Apple ID. With a paid Apple Developer account the install lasts a year; with a free one, 7 days.

What the app adds to the web version:

- **Works offline.** The supporting libraries are built in, and your spots, outings and the last forecast are kept on the phone, so the app opens with no signal at a spot. Map tiles still need a connection.
- **Outing reminders.** Each planned outing gets a notification an hour before its light starts (blue hour before sunrise, golden hour before sunset, blue hour, or the Milky Way window), for example "Sunset at Lost Dutchman · Golden hour starts 5:02 PM". iOS asks once for permission. Marking an outing done or scrubbed, or deleting it, removes its reminder. (`web/native.js`)
- **Opens from other apps.** The app answers `shootplanner://` links, which Crowder Desk's Shoot Planner card uses to open it.
- **Location.** "Use my location" and the locate button use the phone's GPS (iOS asks once).
- The street map uses Esri's World Street Map in the app (the same tile service as the Satellite layer), because OpenStreetMap's own tile servers want a web page as the referrer and CARTO wants an API key.

How the build works: `scripts/build-www.mjs` copies `web/` to `www/`, swaps the CDN copies of supabase-js and Leaflet for local ones from `node_modules`, and adds the Capacitor and notification plugin scripts. The workflow then creates the iOS project (`npx cap add ios`), generates the icon and launch screen from `assets/`, sets the location prompt text, syncs, and builds an unsigned archive with `xcodebuild`.

The web version also gained the offline copy of spots, outings and the forecast; `native.js` only loads inside the app.
