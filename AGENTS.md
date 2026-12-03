# GameFix3D — Agent Instructions

## New Game Standards (Required for Every Game)
1. **Premium & Realistic Artwork & Icons**:
   - **App shell card art** (`static/art/<id>.svg` and `public/art/<id>.svg`) and **in-game `.logo-mark` header icon** (`<id>/index.html`, wrapped in `<a href="/">`) must look **premium and realistic**:
     - Use multi-stop `linearGradient` / `radialGradient` fills, drop shadows (`feDropShadow`), specular highlights, bevels, wood/felt/metallic textures, and 3D depth — never flat, bare solid-color shapes.
2. **Consistent UX**:
   - Top-left clickable `<a href="/">` `.logo-mark` linking back to the app shell.
   - `Play` / `Rules` tabs, dark glassmorphism Tailwind v4 styling, and right-panel appearance/theme `<select>` pickers persisted in `localStorage` (`src/themes.js`).
   - Consistent end-game celebration & result effects (`src/endgame.js`: confetti/ember/shimmer particle bursts, Web Audio chimes, and glassmorphic result overlay with `Play Again` and `View Board`, or non-blocking floating win banners for round-based casino games).
   - **Online P2P mode for every game that two people can play**: an `Online` option in the mode selector, backed by the shared `src/p2p-core.js` + `src/p2p-ui.js` (copy from `chess3d`, keep them game-agnostic) and the `peerjs` dependency. Host gets a 6-character room code and invite link (`?join=CODE` auto-joins), guest joins; host = first mover. Apply the authority principle (whoever performs a random action sends its outcome), validate every remote payload with the game engine, keep pure protocol logic in a unit-tested `src/online.js`, expose the `?e2e` test hook (`window.__gf3d`), and add a two-browser e2e script in `gamefix3d.github.io/e2e/p2p/<id>.mjs`. Tag the game with `Online` in `games.json`. The same files also carry **same-network (LAN) mode + QR codes** (`src/p2p-lan.js`, `src/qr.js`, `src/p2p-scan.js`, deps `qrcode-generator` + `jsqr`; copy all of them with the tests `tests/qr.test.js` / `tests/p2p-lan.test.js`), so a game integrates LAN for free as long as its `?join=` handler calls `p2p.join(code)` — the core routes `?lan=`/LAN codes by itself. Verify with `node e2e/p2p/lan.mjs <id> <url>`. Every game must also ship **Focus mode** (`src/focus.js` + `data-focus-keep` tagging of the side-panel gameplay controls, `e2e/p2p/focus.mjs` must pass) and **gameplay sound effects** (`src/sfx.js` calls at every meaningful moment + `e2e/p2p/sound/<id>.json`, `e2e/p2p/sound.mjs` must pass); both are copied from `chess3d` and kept identical across games.
3. **Documentation**:
   - Every game repository must include `FEATURES.md`, `BACKLOG.md`, and `AGENTS.md`. Update `FEATURES.md` and `BACKLOG.md` whenever backlog items are implemented.
4. **Automated Tests**:
   - Every game must have thorough unit tests (`npm test` -> `node --test "tests/*.test.js"`) covering all gameplay logic, edge cases, and AI.
