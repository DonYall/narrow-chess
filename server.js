import { createServer } from 'node:http'
import { readFileSync, mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createHash, scrypt, timingSafeEqual, randomInt } from 'node:crypto'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import { opening, play, positionKey, other } from './src/rules.js'

const dbPath = process.env.CHESS_DB || 'data.local/chess.db'
if (!process.env.CHESS_DB) mkdirSync('data.local', {recursive: true})
const db = new DatabaseSync(dbPath)
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, password TEXT,
    rating INTEGER DEFAULT 1200, played INTEGER DEFAULT 0, active TEXT
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, player INTEGER REFERENCES players(id), expires INTEGER
  );
  CREATE TABLE IF NOT EXISTS queue (
    player INTEGER PRIMARY KEY REFERENCES players(id), minutes INTEGER, ranked INTEGER,
    joined INTEGER, seen INTEGER
  );
  CREATE TABLE IF NOT EXISTS games (
    id TEXT PRIMARY KEY, white INTEGER REFERENCES players(id), black INTEGER REFERENCES players(id),
    data TEXT, finished INTEGER DEFAULT 0, updated INTEGER, due INTEGER
  );
  CREATE INDEX IF NOT EXISTS white_games ON games(white, finished, updated);
  CREATE INDEX IF NOT EXISTS black_games ON games(black, finished, updated);
  CREATE INDEX IF NOT EXISTS live_games ON games(due) WHERE finished=0;
`)

// Event streams carry only invalidations. Every board read still checks the session.
const streams = new Map()
function subscribe(id, response) {
  const clients = streams.get(id) || new Set()
  requireThat(clients.size < 5, 'Too many open tabs.', 429)
  response.writeHead(200, {
    'Content-Type':'text/event-stream',
    'X-Accel-Buffering':'no',
    'Cache-Control':'no-cache, no-transform'
  })
  response.write(': connected\n\n')
  streams.set(id, clients)
  clients.add(response)
  const keepalive = setInterval(() => response.write(': pulse\n\n'), 20000)
  response.on('close', () => {
    clearInterval(keepalive)
    clients.delete(response)
    if (!clients.size) streams.delete(id)
  })
}

function signal(game) {
  for (const id of [game.w.id, game.b?.id]) {
    for (const client of streams.get(id) || []) client.write('data: refresh\n\n')
  }
}

const statements = new Map()
function sql(query) {
  if (!statements.has(query)) statements.set(query, db.prepare(query))
  return statements.get(query)
}

function transaction(work) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function requireThat(ok, message, status = 409) {
  if (!ok) throw Object.assign(new Error(message), {status})
}

const random = () => randomBytes(24).toString('base64url')
const digest = token => createHash('sha256').update(token).digest('hex')
const derive = promisify(scrypt)
const player = id => sql('SELECT * FROM players WHERE id=?').get(id)
const profile = p => ({
  id: p.id, name: p.name || 'Guest ' + p.id, registered: !!p.name,
  rating: p.name ? p.rating : null, played: p.played
})
const session = token => sql(`SELECT players.* FROM sessions
  JOIN players ON players.id=sessions.player WHERE token=? AND expires>?`).get(token, Date.now())

function issueSession(response, token, id) {
  sql('DELETE FROM sessions WHERE token=?').run(token)
  const cookie = random()
  sql('INSERT INTO sessions VALUES (?,?,?)').run(digest(cookie), id, Date.now() + 30 * 86400000)
  const secure = process.env.SECURE_COOKIE === '1' ? '; Secure' : ''
  response.setHeader('Set-Cookie', 'narrow=' + cookie + '; Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax' + secure)
  return player(id)
}

const queue = id => sql('SELECT * FROM queue WHERE player=? AND seen>?').get(id, Date.now() - 12000)
const leaveQueue = id => sql('DELETE FROM queue WHERE player=?').run(id)

async function authenticate(action, body, token, response) {
  const me = session(token)
  requireThat(me && !me.active && !queue(me.id), 'Leave the current game or queue first.')
  if (action === 'logout') {
    sql('DELETE FROM sessions WHERE token=?').run(token)
    return
  }
  requireThat(!me.name, 'Sign out first.')
  const {name, password} = body
  requireThat(typeof name === 'string' && /^[a-zA-Z0-9_]{3,18}$/.test(name),
    'Use 3–18 letters, numbers or underscores.', 400)
  requireThat(typeof password === 'string' && password.length >= 10 && password.length <= 128,
    'Use a password of 10–128 characters.', 400)
  const account = sql('SELECT * FROM players WHERE name=?').get(name)
  const [salt, stored] = account?.password.split('.') || [random()]
  const hash = await derive(password, salt, 64)
  transaction(() => {
    const current = session(token)
    requireThat(current && !current.active && !queue(current.id), 'Session changed. Please retry.')
    if (action === 'login') {
      requireThat(stored && timingSafeEqual(hash, Buffer.from(stored, 'hex')), 'Incorrect username or password.', 403)
      issueSession(response, token, account.id)
    } else {
      requireThat(!sql('SELECT id FROM players WHERE name=?').get(name), 'That username is taken.')
      sql('UPDATE players SET name=?, password=? WHERE id=?').run(name, salt + '.' + hash.toString('hex'), me.id)
      issueSession(response, token, me.id)
    }
  })
}

function load(id) {
  const row = sql('SELECT data FROM games WHERE id=?').get(id)
  return row && JSON.parse(row.data)
}

function save(game) {
  const turn = game.position.turn
  const deadline = game.since + (game.b ? game.clocks[turn] : 600000)
  const computer = game.mode === 'bot' && turn === 'b'
  const due = computer ? Math.min(game.since + 400, deadline) : deadline
  sql(`INSERT INTO games VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET black=excluded.black, data=excluded.data,
    finished=excluded.finished, updated=excluded.updated, due=excluded.due`)
    .run(game.id, game.w.id, game.b?.id ?? null, JSON.stringify(game),
      +!!game.result, Date.now(), due)
  queueMicrotask(() => signal(game))
}

function createGame(white, black, options) {
  const position = opening()
  const ms = options.minutes * 60000
  const game = {
    id: random(), minutes: options.minutes, ranked: !!options.ranked, mode: options.mode,
    level: options.level, w: profile(white), b: black ? profile(black) : null,
    position, moves: [], counts: {[positionKey(position, [])]: 1}, offer: null,
    clocks: {w: ms, b: ms}, since: Date.now(), result: null
  }
  if (game.mode === 'bot') game.b = {name: 'Atlas', id: null}
  if (game.mode === 'local') game.b = {name: 'Black', id: null}
  for (const p of [white, black]) {
    if (!p) continue
    leaveQueue(p.id)
    sql('UPDATE players SET active=? WHERE id=?').run(game.id, p.id)
  }
  save(game)
}

function pair(me) {
  const entry = queue(me.id)
  if (!entry) return
  // Widen the rating window every five seconds to avoid starving a small pool.
  const match = sql(`SELECT players.* FROM queue JOIN players ON players.id=queue.player
    WHERE minutes=? AND ranked=? AND seen>? AND player!=? AND active IS NULL
    AND (ranked=0 OR abs(rating-?) <= 150 + 100 * ((? - min(joined,?)) / 5000))
    ORDER BY joined LIMIT 1`).get(entry.minutes, entry.ranked, Date.now()-12000, me.id,
      me.rating, Date.now(), entry.joined)
  if (match) {
    const [white, black] = randomInt(2) ? [me, match] : [match, me]
    createGame(white, black, {...entry, mode: 'online'})
  }
}

function finish(game, winner, reason) {
  game.result = { winner, reason }
  game.offer = null
  if (game.ranked) {
    const expected = 1 / (1 + 10 ** ((game.b.rating - game.w.rating) / 400))
    const score = winner ? +(winner === 'w') : 0.5
    const delta = Math.round(32 * (score - expected))
    game.result.delta = {w: delta, b: -delta}
    for (const color of ['w','b']) {
      sql('UPDATE players SET rating=rating+?, played=played+1 WHERE id=?')
        .run(game.result.delta[color], game[color].id)
    }
  }
  save(game)
}

function remaining(game, now) {
  return game.clocks[game.position.turn] - Math.max(0, now - game.since)
}

function expire(game, now) {
  if (game.result) return
  if (!game.b) {
    if (now - game.since >= 600000) {
      sql('UPDATE players SET active=NULL WHERE active=?').run(game.id)
      sql('DELETE FROM games WHERE id=?').run(game.id)
    }
  } else if (remaining(game, now) <= 0) {
    const turn = game.position.turn
    game.clocks[turn] = 0
    const opponent = other(turn)
    const bareKing = !game.position.board.some(p => p[0] === opponent && p[1] !== 'k')
    finish(game, bareKing ? null : opponent, bareKing ? 'Time • bare king' : 'Time expired')
  }
}

function move(game, input) {
  const turn = game.position.turn
  const now = Date.now()
  const left = remaining(game, now)
  if (left <= 0) return expire(game, now)
  requireThat(play(game, input), 'Illegal move.')
  game.clocks[turn] = left
  game.since = now
  if (game.offer !== turn) game.offer = null
  if (game.result) finish(game, game.result.winner, game.result.reason)
  else save(game)
}

function act(me, action, body) {
  if (action === 'state') {
    if (queue(me.id)) {
      sql('UPDATE queue SET seen=? WHERE player=?').run(Date.now(), me.id)
      pair(me)
    }
    return
  }
  if (action === 'cancel') return leaveQueue(me.id)
  const game = me.active && load(me.active)
  if (action === 'start' || action === 'join') {
    requireThat(!game && !queue(me.id), 'You already have a game or search in progress.')
    if (action === 'join') {
      const invite = typeof body.id === 'string' && load(body.id)
      requireThat(invite && !invite.b && invite.w.id !== me.id && Date.now()-invite.since < 600000,
        'This invitation has expired or already been used.')
      invite.b = profile(me)
      invite.since = Date.now()
      sql('UPDATE players SET active=? WHERE id=?').run(invite.id, me.id)
      return save(invite)
    }
    const {minutes, mode, ranked, level} = body
    requireThat([3,5,10].includes(minutes) && ['online','friend','bot','local'].includes(mode),
      'Choose a mode and time control.', 400)
    requireThat(!ranked || (mode === 'online' && me.name), 'Sign in for ranked matchmaking.')
    if (mode === 'online') {
      sql('INSERT OR REPLACE INTO queue VALUES (?,?,?,?,?)')
        .run(me.id, minutes, +!!ranked, Date.now(), Date.now())
      return pair(me)
    }
    requireThat(mode !== 'bot' || [0,1,2,3].includes(level), 'Choose a difficulty.')
    return createGame(me, null, {minutes, mode, level: mode === 'bot' ? level : undefined})
  }

  requireThat(game && game.id === body.id, 'This game is no longer active.')
  if (action === 'leave') {
    requireThat(game.result || !game.b, 'Finish the game first.')
    sql('UPDATE players SET active=NULL WHERE id=?').run(me.id)
    if (!game.b) sql('DELETE FROM games WHERE id=?').run(game.id)
    return
  }
  requireThat(game.b && !game.result, 'Game is not in progress.')
  const turn = game.position.turn
  const side = game.mode === 'local' ? turn : me.id === game.w.id ? 'w' : 'b'
  requireThat(game.moves.length === body.ply, 'The board changed. Try again.')
  if (action === 'move') {
    requireThat(turn === side, 'Wait for your turn.')
    return move(game, body)
  }
  const now = Date.now()
  if (remaining(game, now) <= 0) return expire(game, now)
  game.clocks[turn] = remaining(game, now)
  game.since = now
  if (action === 'resign') return finish(game, other(side), 'Resignation')
  if (game.mode === 'local' && action === 'draw') return finish(game, null, 'Agreement')
  requireThat(game.b.id, 'Draw offers require an online opponent.')
  if (action === 'offer' && !game.offer && side === turn) game.offer = side
  else if (action === 'accept' && game.offer === other(side)) return finish(game, null, 'Agreement')
  else if (action === 'decline' && game.offer) game.offer = null
  else requireThat(false, 'Action unavailable.')
  save(game)
}

const worker = new Worker(new URL('./src/bot.js', import.meta.url))
const thinking = new Set()
worker.on('message', ({id, ply, move: choice}) => {
  thinking.delete(id)
  transaction(() => {
    const game = load(id)
    if (game && !game.result && game.moves.length === ply) move(game, choice)
  })
})

// Recover clocks and pending computer responses after a restart.
function tick() {
  const now = Date.now()
  for (const row of sql('SELECT data FROM games WHERE finished=0 AND due<=?').all(now)) {
    const game = JSON.parse(row.data)
    if (!game.b || remaining(game, now) <= 0) {
      transaction(() => expire(game, now))
    } else if (game.mode === 'bot' && game.position.turn === 'b' &&
        now - game.since >= 400 && !thinking.has(game.id)) {
      thinking.add(game.id)
      worker.postMessage({id: game.id, position: game.position, level: game.level, ply: game.moves.length})
    }
  }
}
tick()
setInterval(tick, 500)
setInterval(() => {
  sql('DELETE FROM sessions WHERE expires<=?').run(Date.now())
  sql('DELETE FROM queue WHERE seen<=?').run(Date.now()-12000)
  sql(`DELETE FROM players WHERE name IS NULL AND active IS NULL
    AND id NOT IN (SELECT player FROM sessions)
    AND id NOT IN (SELECT white FROM games)
    AND id NOT IN (SELECT black FROM games WHERE black IS NOT NULL)`).run()
}, 60000)

function view(game, id) {
  const {counts, position, ...publicGame} = game
  return {...publicGame, side: game.w.id === id ? 'w' : 'b'}
}

function state(id) {
  const me = player(id)
  const waiting = queue(id)
  const game = me.active && load(me.active)
  return {
    me: profile(me), now: Date.now(),
    queue: waiting && {minutes: waiting.minutes, ranked: !!waiting.ranked, joined: waiting.joined},
    game: game && view(game, id)
  }
}

function handle(me, action, body) {
  if (action === 'leaders') {
    return sql(`SELECT * FROM players WHERE played>0
      ORDER BY rating DESC, played DESC, name LIMIT 50`).all().map(profile)
  }
  if (action === 'history') {
    return sql(`SELECT data, updated FROM games WHERE (white=? OR black=?) AND finished=1
      ORDER BY updated DESC LIMIT 20`).all(me.id, me.id).map(row => {
        const g = view(JSON.parse(row.data), me.id)
        return {id: g.id, mode: g.mode, opponent: g[other(g.side)].name, side: g.side,
          result: g.result, minutes: g.minutes, date: row.updated}
      })
  }
  if (action === 'replay') {
    const game = typeof body.id === 'string' && load(body.id)
    requireThat(game?.result && [game.w.id, game.b.id].includes(me.id), 'Game unavailable.', 404)
    return view(game, me.id)
  }
  if (action === 'invitation') {
    const game = typeof body.id === 'string' && load(body.id)
    requireThat(game && !game.b && Date.now()-game.since < 600000, 'Invitation expired or already used.')
    return {minutes:game.minutes, opponent:game.w.name}
  }
  if (me.active) {
    const game = load(me.active)
    if (!game.result && (!game.b || remaining(game, Date.now()) <= 0)) {
      transaction(() => expire(game, Date.now()))
    } else if (action === 'state') {
      return {me:profile(me), now:Date.now(), game:view(game, me.id)}
    }
  }
  return transaction(() => {
    act(player(me.id), action, body)
    return state(me.id)
  })
}

const files = new Map()
function expose(path, type) {
  files.set('/' + path, {data: readFileSync(new URL(path, import.meta.url)), type})
}
expose('index.html', 'text/html; charset=utf-8')
expose('src/styles/App.css', 'text/css')
for (const module of ['client', 'rules', 'art']) expose('src/' + module + '.js', 'text/javascript')
for (const side of 'wb') {
  for (const piece of 'rnbkpq') expose('src/assets/' + side + piece + '.png', 'image/png')
}

const limits = new Map()
setInterval(() => limits.clear(), 60000)
function limit(ip, type, max) {
  const key = ip + '/' + type
  const count = (limits.get(key) || 0) + 1
  limits.set(key, count)
  requireThat(count <= max, 'Too many requests. Please try again in a minute.', 429)
}

function sessionToken(req) {
  return digest(req.headers.cookie?.match(/(?:^|; *)narrow=([\w-]+)/)?.[1] || '')
}

async function api(req, res, action) {
  const ip = req.socket.remoteAddress
  limit(ip, 'api', 1200)
  requireThat(req.method === 'POST' && req.headers['content-type'] === 'application/json' &&
    req.headers['x-narrow'] === '1' && (!req.headers.origin ||
      URL.parse(req.headers.origin)?.host === req.headers.host), 'Invalid request.', 403)
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    raw += chunk
    requireThat(raw.length <= 4096, 'Request too large.', 413)
  }
  let body
  try { body = JSON.parse(raw) } catch { /* invalid input */ }
  requireThat(body && typeof body === 'object' && !Array.isArray(body), 'Invalid JSON.', 400)
  const token = sessionToken(req)
  if (['register','login','logout'].includes(action)) {
    limit(ip, 'auth', 20)
    await authenticate(action, body, token, res)
    return {}
  }
  let me = session(token)
  if (!me && action === 'state') {
    limit(ip, 'guest', 80)
    const id = sql('INSERT INTO players DEFAULT VALUES').run().lastInsertRowid
    me = issueSession(res, token, id)
  }
  requireThat(me, 'Session expired. Refresh the page.', 401)
  return handle(me, action, body)
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
  res.setHeader('Cache-Control','no-store')
  try {
    const path = req.url.split('?')[0]
    if (path === '/events' && req.method === 'GET') {
      const me = session(sessionToken(req))
      requireThat(me, 'Session expired.', 401)
      return subscribe(me.id, res)
    }
    if (path.startsWith('/api/')) {
      res.setHeader('Content-Type', 'application/json')
      const data = await api(req, res, path.slice(5))
      res.end(JSON.stringify(data))
      return
    }
    const file = files.get(path === '/' ? '/index.html' : path)
    requireThat(file && req.method === 'GET', 'Page unavailable.', 404)
    res.setHeader('Content-Type', file.type)
    res.end(file.data)
  } catch (error) {
    if (!error.status) console.error(error)
    res.writeHead(error.status || 500, {'Content-Type': 'application/json'})
    res.end(JSON.stringify({error: error.status ? error.message : 'Server error. Please retry.'}))
  }
})
server.listen(Number(process.env.PORT || 3000), process.env.HOST || '127.0.0.1', () => {
  console.log('Narrow Chess listening on port ' + server.address().port)
})
