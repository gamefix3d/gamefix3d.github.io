# GameFix3D App Shell — Backlog & Future Game Suggestions

Prioritized list of upcoming 3D games to build and integrate into the shell:

- **[High]** **Connect 3D** — 3D Connect Four (`https://www.solitaireparadise.com/games_list/connect-4.html`)
- **[High]** **Briscola 3D** — Italian 40-card trick-taking game (`https://www.solitaireparadise.com/games_list/briscola.html`)
- **[Medium]** **Sueca 3D** — Portuguese 4-player partnership trick-taking game (`https://www.solitaireparadise.com/games_list/sueca.html`)
- **[Medium]** **Brisca 3D** — Spanish 40-card trick-taking variant (`https://www.solitaireparadise.com/games_list/brisca.html`)

## Platform / cross-game
- **[High]** **Online P2P for Monopoly 3D and Poker 3D** — both can be played by two (or more) people but need a hidden-state/authority design (host-authoritative deal, commit-reveal shuffle, simultaneous-roll sync for Speed Monopoly). Build on the shared `p2p-core.js`/`p2p-ui.js`.
- **[High]** **TURN relay fallback** for P2P (currently STUN only) so players behind strict NATs/corporate networks can connect.
- **[Medium]** **Offline/PWA build** so LAN games work without internet once the page is cached (LAN mode still needs the page loaded once).
- **[Low]** **Auto-discovery of LAN players** via an optional local relay (browsers cannot do mDNS/broadcast discovery).
- **[Medium]** **Game epoch on every P2P message** to resolve simultaneous "New Game" presses (known race in the dice games).
- **[Medium]** **Commit-reveal shuffles** for hidden-information P2P games (Dominoes, Rummy) so the host cannot cheat.
- **[Low]** Shared lobby / public matchmaking, in-game chat and emotes, spectator links.
- **[Medium]** **Shared theme/sound settings panel** in the shell (volume slider, music bed, default focus mode) applied to every game via localStorage.
