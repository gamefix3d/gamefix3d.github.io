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
