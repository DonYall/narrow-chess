import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { opening, legalMoves, advance, inCheck, play, positionKey, insufficient } from './src/rules.js'

function square(name) {
  return 'abcdefg'.indexOf(name[0]) + (Number(name[1])-1)*7
}
function move(from, to, promotion) {
  const result = {from:square(from), to:square(to)}
  if (promotion) result.promotion = promotion
  return result
}
function position(pieces, turn = 'w') {
  const board = Array(56).fill('')
  for (const [coord, piece] of Object.entries(pieces)) board[square(coord)] = piece
  return {board, turn, quiet:0, ep:-1}
}
function fixture(position) {
  return {position, moves:[], counts:{[positionKey(position, [])]:1}}
}

test('opening keeps the seven-file formation and symmetric replies', () => {
  const start = opening()
  assert.deepEqual(start.board.slice(0,7), ['wr','wb','wb','wk','wn','wn','wr'])
  const moves = legalMoves(start)
  assert.equal(moves.length, 18)
  for (const m of moves) {
    const next = advance(start, m)
    assert.equal(legalMoves(next).length, 18)
    assert.equal(next.turn, 'b')
    assert.equal(next.board.length, 56)
  }
  assert.deepEqual(start, opening())
})

test('pins, edge attacks and adjacent kings', () => {
  const pinned = position({d1:'wk',d3:'wr',d8:'br',a8:'bk'})
  assert.equal(play(fixture(pinned), move('d3','c3')), false)
  assert.ok(play(fixture(pinned), move('d3','d8')))
  assert.ok(inCheck(position({g1:'wk',e2:'bn',a8:'bk'})))
  assert.ok(!inCheck(position({g1:'wk',a3:'bn',a8:'bk'})))
  assert.ok(!play(fixture(position({d1:'wk',d3:'bk'})),move('d1','d2')))
})

test('en passant expires and cannot expose own king', () => {
  const g = fixture(position({a1:'wk',d5:'wp',e7:'bp',g8:'bk'},'b'))
  assert.ok(play(g, move('e7','e5')))
  const later = advance(g.position,move('a1','b1'))
  assert.equal(later.ep,-1)
  assert.ok(play(g,move('d5','e6')))
  assert.equal(g.position.board[square('e5')], '')
  const pinned = fixture(position({a5:'wk',d5:'wp',e7:'bp',g5:'br',g8:'bk'},'b'))
  assert.ok(play(pinned,move('e7','e5')))
  assert.ok(!play(pinned,move('d5','e6')))
})

test('promotion, mate, stalemate and automatic draws', () => {
  const g = fixture(position({b6:'wk',a7:'wp',a8:'bk',c7:'wr'}))
  assert.ok(!play(g,move('a7','a8','q')))
  const promote = fixture(position({a1:'wk',g7:'wp',a8:'bk'}))
  assert.ok(!play(promote,move('g7','g8')))
  assert.ok(play(promote,move('g7','g8','n')))
  assert.equal(promote.result.reason, 'Insufficient material')
  assert.ok(insufficient(position({a1:'wk',b2:'wb',a3:'bb',g8:'bk'})))
  const mate = fixture(position({c7:'wk',b1:'wq',a8:'bk'}))
  assert.ok(play(mate,move('b1','b7')))
  assert.deepEqual(mate.result, {winner:'w',reason:'Checkmate'})
  const stale = fixture(position({c7:'wk',b1:'wq',a8:'bk'}))
  assert.ok(play(stale,move('b1','b6')))
  assert.equal(stale.result.reason,'Stalemate')
  const quiet = fixture(position({a1:'wk',b2:'wr',g8:'bk'}))
  quiet.position.quiet = 99
  assert.ok(play(quiet,move('b2','b3')))
  assert.equal(quiet.result.reason,'Fifty-move rule')
  const repeated = fixture(opening())
  for (let i = 0; i < 2; i++) {
    for (const m of [move('e1','d3'), move('e8','d6'),move('d3','e1'),move('d6','e8')]) {
      assert.ok(play(repeated,m))
    }
  }
  assert.equal(repeated.result.reason,'Threefold repetition')
})

const directory = mkdtempSync(join(tmpdir(), 'narrow-'))
const database = join(directory, 'test.db')
let host
let server
async function start() {
  server = spawn(process.execPath,['server.js'],{
    env:{...process.env, HOST:'127.0.0.1', PORT:'0', CHESS_DB:database, SECURE_COOKIE:'0'},
    stdio:['ignore','pipe','inherit']
  })
  const [line] = await once(server.stdout,'data',{signal:AbortSignal.timeout(5000)})
  host = 'http://127.0.0.1:' + String(line).trim().split(' ').at(-1)
}
async function stop() {
  if (server.exitCode !== null) return
  const exit = once(server,'exit')
  server.kill()
  await exit
}
before(start)
after(async () => {
  await stop()
  rmSync(directory,{recursive:true,force:true})
})

async function client() {
  let cookie = ''
  async function request(action = 'state', body = {}, status = 200) {
    const response = await fetch(host+'/api/'+action, {
      method:'POST', headers:{'Content-Type':'application/json','X-Narrow':'1',Cookie:cookie,Origin:host},
      body:JSON.stringify(body)
    })
    const data = await response.json()
    if (status === null) return response.status
    assert.equal(response.status, status, action + ' ' + JSON.stringify(data))
    if (response.headers.has('Set-Cookie')) cookie = response.headers.get('Set-Cookie').split(';')[0]
    return data
  }
  request.subscribe = async () => {
    const response = await fetch(host+'/events', {
      headers:{Cookie:cookie}, signal:AbortSignal.timeout(4000)
    })
    assert.equal(response.headers.get('Content-Type'),'text/event-stream')
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    assert.match((await reader.read()).value,/connected/)
    return reader
  }
  await request()
  return request
}

test('serves only public files and rejects cross-site writes', async () => {
  for (const path of ['/','/src/client.js','/src/styles/App.css','/src/assets/wk.png']) {
    assert.ok((await fetch(host+path)).ok)
  }
  assert.equal((await fetch(host+'/server.js')).status,404)
  const cross = await fetch(host+'/api/state',{method:'POST',headers:{
    'Content-Type':'application/json','X-Narrow':'1',Origin:'https://example.org'
  },body:'{}'})
  assert.equal(cross.status,403)
})

test('private seating, restart recovery, move authority, stale requests and draw', async () => {
  const [white, black, third] = await Promise.all([client(),client(),client()])
  const {game:{id}} = await white('start',{mode:'friend',minutes:3})
  assert.equal((await black('join',{id})).game.side,'b')
  await third('join',{id},409)
  await third('move',{id,ply:0,...move('d2','d4')},409)
  await black('move',{id,ply:0,...move('e7','e5')},409)
  await white('move',{id,ply:0,...move('d2','d5')},409)
  await white('move',{id,ply:0,...move('d2','d4')})
  await white('move',{id,ply:0,...move('d2','d4')},409)
  await stop()
  await start()
  assert.equal((await black()).game.moves[0].label,'d2–d4')
  await black('offer',{id,ply:1})
  await black('move',{id,ply:1,...move('d7','d5')})
  assert.equal((await white()).game.offer,'b')
  const end = await white('accept',{id,ply:2})
  assert.equal(end.game.result.reason,'Agreement')
  assert.equal((await black('replay',{id})).moves.length,2)
  await third('replay',{id},404)
  assert.equal((await black('leave',{id})).game,null)
})

test('guest and ranked queues stay separate, results are scored once, login restores history', async () => {
  const [a,b,guest] = await Promise.all([client(),client(),client()])
  const ranked = {mode:'online',minutes:5,ranked:true}
  await guest('start',ranked,409)
  const account = {name:'Sample1', password:'unittest only'}
  await a('register',account)
  await b('register',{...account,name:'sample1'},409)
  await b('register',{...account,name:'Sample2'})
  await a('start',ranked)
  assert.ok((await guest('start',{...ranked,ranked:false})).queue)
  assert.ok((await a()).queue)
  await guest('cancel')
  const {game} = await b('start',ranked)
  assert.ok(game)
  assert.equal((await a()).game.id,game.id)
  const resignation = {id:game.id,ply:0}
  await b('resign',resignation)
  await b('resign',resignation,409)
  assert.equal((await b()).me.rating,1184)
  assert.equal((await a()).me.rating,1216)
  assert.deepEqual((await guest('leaders')).map(p => p.played),[1,1])
  await a('leave',{id:game.id})
  await a('logout')
  await a()
  await a('login',{...account,password:'wrong password'},403)
  await a('login',account)
  assert.equal((await a('history'))[0].id,game.id)
})

test('computer replies and a server timeout closes the game', async () => {
  const human = await client()
  const {game:{id}} = await human('start',{mode:'bot',minutes:5,level:2})
  await human('move',{id,ply:0,...move('e2','e4')})
  const deadline = Date.now()+6000
  let snapshot
  do {
    await new Promise(resolve => setTimeout(resolve,150))
    snapshot = await human()
  } while (snapshot.game.moves.length < 2 && Date.now() < deadline)
  assert.equal(snapshot.game.moves.length,2)
  const db = new DatabaseSync(database)
  db.prepare("UPDATE games SET data=json_set(data,'$.since',0) WHERE id=?").run(id)
  db.close()
  assert.equal((await human()).game.result.reason,'Time expired')
  await human('move',{id,ply:2,...move('f2','f3')},409)
})

test('shared board accepts both colors and records an unrated draw', async () => {
  const human = await client()
  const {game:{id}} = await human('start',{mode:'local',minutes:10})
  await human('move',{id,ply:0,...move('f2','f4')})
  await human('move',{id,ply:1,...move('g7','g5')})
  const end = await human('draw',{id,ply:2})
  assert.equal(end.game.result.winner,null)
  assert.equal(end.me.played,0)
  assert.equal((await human('history'))[0].mode,'local')
})

test('invite preview and concurrent joins grant only one seat', async () => {
  const [owner,a,b] = await Promise.all([client(),client(),client()])
  const {game:{id}} = await owner('start',{mode:'friend',minutes:10})
  assert.equal((await a('invitation',{id})).minutes,10)
  const statuses = await Promise.all([a('join',{id},null), b('join',{id},null)])
  assert.deepEqual(statuses.sort(),[200,409])
  await a('invitation',{id},409)
  const states = await Promise.all([a(),b()])
  assert.equal(states.filter(state => state.game).length,1)
})

test('live notifications arrive after moves and carry no game or account data', async () => {
  assert.equal((await fetch(host+'/events')).status,401)
  const [white,black] = await Promise.all([client(),client()])
  const {game:{id}} = await white('start',{mode:'friend',minutes:3})
  await black('join',{id})
  const events = await black.subscribe()
  try {
    await white('move',{id,ply:0,...move('g2','g4')})
    assert.equal((await events.read()).value,'data: refresh\n\n')
    assert.equal((await black()).game.moves[0].label,'g2–g4')
  } finally {
    await events.cancel()
  }
})

test('a complete game ends on knight checkmate, locks the board and saves notation', async () => {
  const [white, black] = await Promise.all([client(),client()])
  const {game:{id}} = await white('start',{mode:'friend',minutes:5})
  await black('join',{id})
  const line = [
    move('e1','f3'), move('a7','a5'), move('f3','e5'),
    move('a5','a4'), move('e5','f7')
  ]
  for (const [ply,m] of line.entries()) {
    await (ply%2 ? black : white)('move',{id,ply,...m})
  }
  const {game} = await black()
  assert.deepEqual(game.result,{winner:'w',reason:'Checkmate'})
  await black('move',{id,ply:5,...move('a4','a3')},409)
  assert.equal((await white('replay',{id})).moves.at(-1).label,'Ne5×f7#')
})
