# Narrow Chess

Narrow Chess is a seven-file chess variant for one or two players. Play a friend on a shared device, send a private link, join a casual or ranked queue, or practice against Atlas at four difficulty levels.

## Run locally

Use Node.js 22.13 or newer with the built-in SQLite module. The application has no package dependencies or asset build step.

```sh
npm start
```

Open [Narrow Chess](http://127.0.0.1:3000). For a two-player check, choose **Play a friend → Private link → Create invite**. Open the link in a separate browser profile or private window. Ordinary tabs in the same profile share a player session. Choose **Same device** to alternate turns in one tab.

- `npm run dev` restarts the server on source changes.
- `npm test` runs the rule and HTTP integration tests with a temporary database and an ephemeral port.
- `npm run build` checks JavaScript syntax and runs the tests. Node 22 may print an experimental SQLite warning.

## Rules

Files run from a through g. Both back ranks have a rook, two bishops, the king, two knights and a rook in file order. Each side has seven pawns. White moves first.

- Standard moves, check, checkmate, en passant and all four promotion choices apply. This variant omits castling. A queen can enter through promotion.
- Stalemate, three occurrences of a position with the same legal rights, 50 moves per side without a capture or pawn move, and insufficient material end games automatically. Material detection covers bare kings, a single minor piece and bishop-only endings with all bishops on the same color.
- Each player starts with 3, 5 or 10 minutes. There is no increment. A timeout loses unless the opponent has only a king, in which case the game is drawn.
- In an online game, offer a draw on your turn. The offer survives your move and expires when your opponent moves or declines.
- Select a piece and destination by tap, click, drag or keyboard. Tab to the board, move with the arrow keys and select with Enter. Reviewing earlier moves during a live game leaves the clocks running.

## Matchmaking and accounts

Guests can play casual games immediately. Creating an account retains the guest’s history. Signing into an existing account switches to that account’s history. The profile displays the latest 20 games with move-by-move replay.

The public queue pairs players with the same time control and ranked setting. Ranked opponents start within 150 Elo points, with another 100 points of tolerance every five seconds. Players start at 1200 Elo with a K-factor of 32. Only ranked games affect the leaderboard. Private links reserve White for the host, expire after ten minutes and grant one Black seat.

## Runtime

Run one server process per database. The server serves the browser modules directly, checks every move against the shared engine in `src/rules.js`, and stores game records, ratings and sessions in SQLite. The computer searches in a worker thread. Server-sent events trigger authenticated state reads, with polling as a fallback. Queue entries expire after 12 seconds without contact. Active clocks continue during disconnects and server downtime. Reopening the same session or signing back in restores the active game.

| Setting | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Address to bind |
| `PORT` | `3000` | HTTP port |
| `CHESS_DB` | `data.local/chess.db` | SQLite path. Create the parent directory for a custom location. |
| `SECURE_COOKIE` | unset | Set to `1` under HTTPS to require secure session cookies. |

For access from another machine, use a reachable host and open the app through that host before copying an invitation. For HTTPS, preserve the original Host header and disable buffering for `/events` at the reverse proxy. Request limits use the immediate peer address. Clients behind the same proxy share those limits.

Passwords use scrypt with random salts. The server stores hashes of random session tokens. Browser cookies are HTTP-only and last 30 days. Accounts use local usernames and passwords without an email recovery flow.
