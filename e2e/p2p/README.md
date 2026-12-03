# P2P end-to-end checks

Two real Chrome contexts (host + guest) play each other over WebRTC through the PeerJS broker.
Not part of the site build; requires Google Chrome and internet access.

```bash
cd e2e/p2p && npm i                      # playwright-core only (no browser download)
cd ../../<game-repo> && VITE_BASE=/<id>/ npm run build
VITE_BASE=/<id>/ npx vite preview --port 5600 --strictPort &
node e2e/p2p/<id>.mjs http://localhost:5600/<id>/   # run from the shell repo
```

Each game exposes `window.__gf3d` when opened with `?e2e` (see the game's AGENTS.md).
`lib.mjs` holds the shared `launchPair` helper. Occasional first-connection timeouts are PeerJS-broker flakes; rerun.

## Same-network (LAN) mode

`lan.mjs` covers the serverless LAN transport (no PeerJS broker involved) for any game:

```bash
node e2e/p2p/lan.mjs <id> http://localhost:5600/<id>/
```

Variant 1 scans both QR codes (the camera is faked with a canvas stream of the other page's QR); variant 2 opens the
`?lan=` invite link, checks that a bad reply code is rejected, then pastes the real one. Both verify two-way messaging.

## Focus mode and sound effects

```bash
node e2e/p2p/focus.mjs <id> http://localhost:5600/<id>/   # focus mode: layout, reachable controls, restore on exit
node e2e/p2p/sound.mjs <id> http://localhost:5600/<id>/   # sfx: expected sound names for the scripted run in sound/<id>.json
```

Per-game focus exceptions live in `focus-skip/<id>.json`; sound specs in `sound/<id>.json`.
