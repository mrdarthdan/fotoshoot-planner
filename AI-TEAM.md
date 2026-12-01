# AI team brief: Shoot Planner

Three AI tools work on this repo. Claude leads and makes every change; Gemini reviews; a local model (Qwen 3.5 9B) drafts bulk content. Helpers receive this file as context.

## What this app is
A photo shoot planner and location scout for desert landscape photography: a saved-spots map, a go/no-go light score, moon phase, shot lists and packing checklists, and outings. Web app plus an iOS app (Capacitor) headed for TestFlight and the App Store.

## Roles
- **Claude**: builds features and fixes, runs releases, keeps the Benchwright "Release" chain current.
- **Gemini**: before each external TestFlight or App Store release, reviews the codebase and checks App Store readiness.
- **Local model**: test data (mock spots, outings, light conditions), placeholder copy, App Store description drafts.

## What a Gemini release review checks
- Crash risks, broken flows, unhandled errors and offline behaviour.
- Location and photo permission prompts: requested only when needed, with clear purpose text.
- Privacy labels match what the app actually collects; no keys or secrets in the client.
- App Store guideline problems (placeholder content, broken links, missing support URL).
- Light score and sun/moon calculations: obvious errors in time zones or units.

## Rules
- Reviews list findings; they never edit the repo.
- Local-model output is checked by Claude before it is committed.
