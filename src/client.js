import { icon, logo, avatar, landscape } from './art.js'
import { opening, advance, legalMoves, coord, names, other, inCheck } from './rules.js'

const $ = selector => document.querySelector(selector)
const dialog = $('dialog')
const board = $('#board')
const panel = $('#panel')
const modes = [
  ['online', 'globe', 'Play online', 'Match with another player'],
  ['friend', 'users', 'Play a friend', 'Share a link or a board'],
  ['bot', 'bot', 'Play computer', 'Practice against Atlas']
]
const levels = ['Beginner', 'Easy', 'Medium', 'Hard']
const colors = {w: 'White', b: 'Black'}
const settings = {mode:'online', minutes:5, ranked:false, level:2}
let sameDevice = false
let state = {me:{name:'Guest'}}
let offset = 0
let selected = null
let flipped = false
let cursor = null
let replay = null
let position = opening()
let legal = []
let pending = false
let polling = false
let stream
let refreshNeeded = false
let updateNumber = 0
let ready = false
let muted = localStorage.getItem('mute') === 'true'
let audio
let toastTimer
let invite = new URLSearchParams(location.search).get('invite')
const current = () => replay || state.game
const atLive = () => cursor === null && !replay
const playing = () => state.game?.b && !state.game.result
const canMove = () => playing() && atLive() &&
  (state.game.mode === 'local' || position.turn === state.game.side)

function resultText(game) {
  if (!game.result.winner) return 'Draw'
  if (game.mode === 'local') return colors[game.result.winner] + ' won'
  return game.result.winner === game.side ? 'You won' : 'You lost'
}
const deltaText = game => {
  const change = game.result.delta?.[game.side]
  return change == null ? '' : ' · ' + (change >= 0 ? '+' : '') + change + ' Elo'
}

function notify(message) {
  clearTimeout(toastTimer)
  $('#notice').textContent = message
  toastTimer = setTimeout(() => $('#notice').textContent = '', 3800)
}

function chime() {
  if (muted || !audio || audio.state !== 'running') return
  const note = audio.createOscillator()
  const gain = audio.createGain()
  const now = audio.currentTime
  note.frequency.setValueAtTime(480, now)
  note.frequency.exponentialRampToValueAtTime(150, now + .075)
  gain.gain.setValueAtTime(.14, now)
  gain.gain.exponentialRampToValueAtTime(.001, now + .1)
  note.connect(gain).connect(audio.destination)
  note.start()
  note.stop(now + .1)
}

async function api(action, body = {}) {
  const response = await fetch('/api/' + action, {
    method:'POST', headers:{'Content-Type':'application/json','X-Narrow':'1'},
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000)
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  return data
}

function listen(active) {
  if (!active) {
    stream?.close()
    stream = null
    return
  }
  if (stream || !window.EventSource) return
  stream = new EventSource('/events')
  // Refresh on connect to cover moves made between the first read and subscription.
  stream.onopen = stream.onmessage = () => {
    if (pending || polling) refreshNeeded = true
    else update()
  }
}

function receive(data) {
  ready = true
  offset = data.now - Date.now()
  const old = state.game
  const game = data.game
  const changed = game?.id !== old?.id
  const joined = game?.b && !old?.b
  const moved = game && old && game.moves.length > old.moves.length
  const ended = game?.result && !old?.result
  if (changed || joined || ended) {
    flipped = false
    cursor = null
    replay = null
    dialog.close()
  }
  if (changed || moved || ended) selected = null
  if (joined || moved || ended) chime()
  const {now, ...next} = data
  if (JSON.stringify(state) === JSON.stringify(next)) return
  state = next
  listen(state.queue || (game && !game.result))
  if (game) {
    sameDevice = game.mode === 'local'
    Object.assign(settings, {mode:sameDevice ? 'friend' : game.mode, minutes:game.minutes, ranked:game.ranked})
    if (game.mode === 'bot') settings.level = game.level
  }
  if (invite && !game && !state.queue) showInvite()
  render()
  if (joined || changed || ended) window.scrollTo(0,0)
}

async function update(action = 'state', body = {}) {
  if (pending || (polling && action === 'state')) return
  const request = ++updateNumber
  polling = action === 'state'
  pending = !polling
  try {
    const data = await api(action, body)
    if (request === updateNumber) receive(data)
  } catch (error) {
    if (request === updateNumber) {
      ready = false
      notify(error instanceof TypeError || error.name === 'TimeoutError' ?
        'Connection lost. Reconnecting…' : error.message)
    }
  } finally {
    if (request === updateNumber) {
      pending = false
      polling = false
      if (refreshNeeded) {
        refreshNeeded = false
        update()
      }
    }
  }
}

function action(name, body = {}) {
  const game = state.game
  return update(name, {id:game?.id, ply:game?.moves.length, ...body})
}

function tool(command, symbol, label, disabled = false) {
  return `<button class="tool" data-do="${command}" aria-label="${label}" title="${label}"
    ${disabled ? 'disabled' : ''}>${icon(symbol)}</button>`
}

function header() {
  $('header').innerHTML = `<div class="bar">
    <a class="brand" href="/">${logo}Narrow Chess</a>
    <nav>
      <button data-do="play" aria-current="page">${icon('play')}Play</button>
      <button data-do="leaders">${icon('trophy')}Leaderboard</button>
      <button data-do="rules">${icon('book')}How to play</button>
    </nav>
    <div class="account">
      ${tool('sound', muted ? 'mute' : 'sound', muted ? 'Enable sound' : 'Mute sound')}
      <button data-do="profile" aria-label="Player profile">${avatar(false)}
        <span>${state.me.registered ? state.me.name : 'Guest'}</span>${icon('down',16)}
      </button>
    </div>
  </div>`
}

function timeText(ms) {
  const seconds = Math.max(0, Math.ceil(ms/1000))
  return Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0')
}

function clocks() {
  const game = current()
  for (const timer of document.querySelectorAll('.timer')) {
    const side = timer.dataset.side
    let ms = game?.clocks[side] ?? (state.queue?.minutes || settings.minutes) * 60000
    if (game?.b && !game.result && game.moves.length % 2 === +(side === 'b')) {
      ms -= Date.now() + offset - game.since
    }
    timer.querySelector('span').textContent = timeText(ms)
    timer.classList.toggle('low', ms <= 15000)
  }
  if ($('#elapsed')) $('#elapsed').textContent = timeText(Date.now() + offset - state.queue.joined)
}

function nameplate(target, side) {
  const game = current()
  const mine = side === (game?.side || 'w')
  const person = game?.[side] || (mine ? state.me : null)
  let label = person?.name || 'Opponent'
  if (mine && !person?.registered) label = 'You'
  if (!game && settings.mode === 'bot' && !mine) label = 'Atlas'
  const local = game ? game.mode === 'local' : settings.mode === 'friend' && sameDevice
  if (local) label = colors[side]
  const rating = !local && person?.rating ? ' <small>' + person.rating + '</small>' : ''
  const active = game?.b && !game.result && game.moves.length % 2 === +(side === 'b')
  $(target).innerHTML = `${avatar(!mine)}<strong>${label}${rating}</strong>
    <i class="disc ${side}" title="${colors[side]}"></i>
    <div data-side="${side}" class="timer ${active ? 'active' : ''}">${icon('clock',18)}<span></span></div>`
}

function drawBoard() {
  const game = current()
  const bottom = flipped ? other(game.side) : game?.side || 'w'
  const last = game?.moves[(cursor ?? game.moves.length) - 1]
  const check = inCheck(position)
  const focus = document.activeElement.dataset.square
  let html = ''
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 7; col++) {
      const index = bottom === 'w' ? 49 - row*7 + col : 6 + row*7 - col
      const piece = position.board[index]
      const square = coord(index)
      const status = [index % 2 ? 'light' : 'dark']
      if (last && (last.from === index || last.to === index)) status.push('last')
      if (selected === index) status.push('selected')
      if (check && piece === position.turn + 'k') status.push('check')
      if (legal.some(m => m.from === selected && m.to === index)) status.push(piece ? 'capture' : 'target')
      const label = piece ? ' ' + colors[piece[0]] + ' ' + names[piece[1]] : ''
      html += `<button data-square="${index}" class="${status.join(' ')}"
        aria-label="${square + label}" aria-pressed="${selected === index}"
        tabindex="${canMove() && (focus != null ? +focus === index : index === (bottom === 'w' ? 10 : 45)) ? 0 : -1}">
        ${col === 0 ? '<b>' + square[1] + '</b>' : ''}
        ${row === 7 ? '<em>' + square[0] + '</em>' : ''}
        ${piece ? '<img alt="" draggable="false" src="/src/assets/' + piece + '.png">' : ''}
      </button>`
    }
  }
  board.innerHTML = html
  board.classList.toggle('interactive', !!canMove())
  if (focus != null) board.querySelector('[data-square="' + focus + '"]').focus({preventScroll:true})
}

function options(type, choices, selectedValue) {
  return `<div class="choices">${choices.map(([value,label]) =>
    `<button data-do="${type}" data-value="${value}" aria-pressed="${selectedValue === value}">${label}</button>`).join('')}</div>`
}

function lobby() {
  const { mode, minutes, ranked, level } = settings
  const modeRows = modes.map(([key,symbol,title,subtitle]) =>
    `<button class="mode ${key}" data-do="mode" data-value="${key}" aria-pressed="${mode === key}">
      <i>${icon(symbol,23)}</i><span>${title}<small>${subtitle}</small></span><b></b></button>`).join('')
  const rankSwitch = `<button class="switch" data-do="ranked" role="switch" aria-checked="${ranked}">
    ${icon('trophy',18)}Ranked <i></i></button>`
  const difficulty = options('level', levels.map((label,i) => [i,label]), level)
  const venue = options('venue', [['link','Private link'],['local','Same device']], sameDevice ? 'local' : 'link')
  const caption = {online:'Find match', friend:sameDevice ? 'Start game' : 'Create invite', bot:'Start game'}[mode]
  return `<div class="banner">${landscape}
    <div><h1>New game</h1><p>${icon('board',16)}7 × 8 board</p></div></div>
    <div class="setup">
      <div class="modes">${modeRows}</div>
      <div class="time"><h3>${icon('clock',17)}Time control</h3>
      ${options('minutes', [3,5,10].map(n => [n,n+' min']),minutes)}</div>
      ${mode === 'online' ? rankSwitch : mode === 'bot' ? difficulty : venue}
      <button data-do="start" class="primary">${icon('play',22)}${caption}</button>
    </div>`
}

function waiting() {
  const queue = state.queue
  const url = location.origin + '/?invite=' + state.game?.id
  return `<div class="waiting">${landscape}
    ${queue ? '<div class="spinner"></div><h2>Finding a match</h2><p>' + queue.minutes +
      ' min · ' + (queue.ranked ? 'Ranked' : 'Casual') + ' · <span id="elapsed"></span></p>' :
      `<h2>Invite a friend</h2><p>Send this link to your opponent. The clock starts when they join.</p>
      <input readonly aria-label="Invitation link" value="${url}">
      <button class="primary" data-do="copy">${icon('copy')}Copy link</button>
      <small>Waiting for your friend · Link valid for 10 min</small>`}
    <button class="secondary" data-do="${queue ? 'cancel' : 'leave'}">Cancel</button></div>`
}

function gamePanel(game) {
  const {moves, result, side, offer} = game
  const ply = cursor ?? moves.length
  const reviewing = cursor !== null || replay
  const myTurn = position.turn === side
  const liveTurn = game.mode === 'local' ? colors[position.turn] + ' to move' :
    myTurn ? 'Your turn' : 'Opponent’s turn'
  const turn = reviewing ? 'Game review' : liveTurn
  const status = result && !reviewing ? resultText(game) : turn
  const detail = result ? result.reason + deltaText(game) : inCheck(position) ? 'Check' :
    game.mode === 'bot' ? 'Atlas · ' + levels[game.level] : game.ranked ? 'Ranked' : 'Casual'
  let rows = ''
  moves.forEach((m,i) => {
    if (i%2 === 0) rows += '<span>' + (i/2+1) + '.</span>'
    rows += `<button data-do="seek" data-value="${i+1}" class="${i+1 === ply ? 'current' : ''}">${m.label}</button>`
  })
  let actions = ''
  if (result) {
    actions = `<button class="primary" data-do="${replay ? 'exit' : 'leave'}">${replay ? 'Close replay' : 'New game'}</button>`
  } else if (reviewing) {
    actions = '<button class="primary" data-do="last">Back to live game</button>'
  } else {
    if (game.mode === 'local') {
      actions += '<button data-do="draw">Agree draw</button>'
    } else if (offer) {
      actions += offer === side ? '<button data-do="decline">Withdraw offer</button>' :
        '<button data-do="accept">Accept draw</button><button data-do="decline">Decline</button>'
    } else if (game.mode !== 'bot') {
      actions += `<button data-do="offer" ${myTurn ? '' : 'disabled'}>Offer draw</button>`
    }
    actions += '<button data-do="resign">' + icon('flag',17) + 'Resign</button>'
  }
  return `<div class="match">
    <div class="title"><div aria-live="polite"><h2>${status}</h2><p>${detail} · ${game.minutes} min</p></div>
    ${tool('flip','flip','Flip board')}</div>
    <h3>${icon('history',18)}Moves</h3>
    <div class="moves">${rows || '<small>White moves first</small>'}</div>
    <div class="transport">
      ${tool('first','first','Opening',!ply)}${tool('prev','prev','Previous move',!ply)}
      ${tool('next','next','Next move',ply === moves.length)}${tool('last','last','Last move',ply === moves.length)}
    </div>
    <div class="actions">${actions}</div></div>`
}

function render() {
  const game = current()
  header()
  position = opening()
  for (const move of game?.moves.slice(0,cursor ?? game.moves.length) || []) position = advance(position, move)
  legal = canMove() ? legalMoves(position) : []
  const side = flipped ? other(game.side) : game?.side || 'w'
  nameplate('#top', other(side))
  nameplate('#bottom', side)
  drawBoard()
  panel.classList.toggle('pregame', !game?.b)
  panel.innerHTML = game?.b ? gamePanel(game) : game || state.queue ? waiting() : lobby()
  if ($('.moves .current')) {
    const list = $('.moves')
    list.scrollTop = $('.moves .current').offsetTop - list.clientHeight/2
  }
  clocks()
}

function modal(title, html) {
  dialog.innerHTML = `<div class="title"><h2 id="heading">${title}</h2>${tool('close','close','Close')}</div>
    <div class="content">${html}</div><p role="alert"></p>`
  if (!dialog.open) dialog.showModal()
}

async function showInvite() {
  const id = invite
  modal('Join a friend', '<p>Checking invitation…</p>')
  try {
    const info = await api('invitation', {id})
    if (id !== invite || !dialog.open) return
    modal('Play ' + info.opponent, `<p>${info.minutes} minutes per player · Unrated</p>
      <p>You’ll play Black. White’s clock starts when you join.</p>
      <button class="primary" data-do="join">Join game</button>`)
  } catch (error) {
    if (id === invite && dialog.open) {
      modal('Invitation unavailable', '<p></p>')
      dialog.querySelector('.content p').textContent = error.message
    }
  }
}

function profile() {
  const me = state.me
  const busy = !!(state.game || state.queue)
  modal(me.registered ? me.name : 'Guest profile', `
    ${me.registered ? '<p>' + me.rating + ' Elo · ' + me.played + ' ranked games</p>' :
      '<p>Create an account to play ranked games and keep your game history across devices.</p>'}
    <button class="secondary" data-do="history" ${playing() || state.queue || state.game && !state.game.b ? 'disabled' : ''}>
      ${icon('history')}Recent games</button>
    ${busy ? '<small>Return to the lobby to manage your account.</small>' : me.registered ?
      '<button class="secondary" data-do="logout">Sign out</button>' :
      '<button class="primary" data-do="register">Create account</button><button data-do="login">Sign in</button>'}`)
}

function authForm(register) {
  const submit = register ? 'Create account' : 'Sign in'
  modal(submit, `<form data-mode="${register ? 'register' : 'login'}">
    <label>Username<input name="name" autocomplete="username" pattern="[A-Za-z0-9_]{3,18}"
      placeholder="3–18 letters, numbers or _" required></label>
    <label>Password<input name="password" type="password" minlength="10" maxlength="128"
      autocomplete="${register ? 'new' : 'current'}" placeholder="At least 10 characters" required></label>
    <button class="primary">${submit}</button></form>
    <button data-do="${register ? 'login' : 'register'}">${register ? 'Already registered? Sign in' : 'Create an account'}</button>`)
  dialog.querySelector('input').focus()
}

dialog.addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.target
  const button = form.querySelector('button')
  button.disabled = true
  try {
    await api(form.dataset.mode, Object.fromEntries(new FormData(form)))
    location.reload()
  } catch (error) {
    button.disabled = false
    dialog.querySelector('[role=alert]').textContent = error.message
  }
})

async function list(action) {
  const history = action === 'history'
  const data = await api(action)
  const rows = data.map((item,i) => history ?
    `<button data-do="replay" data-value="${item.id}"><span>${resultText(item)} · ${item.mode === 'local' ? 'Same device' : item.opponent}
    <small>${new Date(item.date).toLocaleDateString()} · ${item.result.reason}${deltaText(item)}</small></span>
    ${icon('next',17)}</button>` :
    `<div><b>${i+1}</b><span>${item.name}<small>${item.played} ranked games</small></span><strong>${item.rating}</strong></div>`)
  const empty = history ? 'Finish a game to see it here.' : 'The first ranked result will open the leaderboard.'
  modal(history ? 'Recent games' : 'Leaderboard', rows.length ?
    '<div class="list">' + rows.join('') + '</div>' : '<p>' + empty + '</p>')
}

function seek(index) {
  const length = current().moves.length
  cursor = index >= length ? null : Math.max(0,index)
  selected = null
  render()
}

function back() {
  replay = null
  flipped = false
  cursor = null
  selected = null
  render()
}

async function run(command, value) {
  const game = current()
  const ply = cursor ?? game?.moves.length
  switch (command) {
    case 'play':
      if (replay) back()
      else panel.scrollIntoView({block:'nearest'})
      break
    case 'sound':
      muted = !muted
      localStorage.setItem('mute', muted)
      header()
      chime()
      break
    case 'profile': profile(); break
    case 'register': authForm(true); break
    case 'login': authForm(false); break
    case 'logout': await api('logout'); location.reload(); break
    case 'close': dialog.close(); break
    case 'leaders':
    case 'history': await list(command); break
    case 'rules':
      modal('How to play', `<h3>A narrower opening</h3>
        <p>Seven files, eight ranks and no starting queens. Each king starts on the d-file, with bishops on b and c and two knights on e and f.</p>
        <h3>Checkmate wins</h3>
        <p>White moves first. Tap or drag a piece to a highlighted square. With the board focused, use arrow keys and Enter. Standard piece moves apply, including en passant. Pawns can promote to a queen, rook, bishop or knight. There’s no castling.</p>
        <h3>Time and draws</h3>
        <p>Each player gets the selected time with no increment. Running out loses unless the opponent has only a king. Stalemate, insufficient material, threefold repetition and 50 moves each without a capture or pawn move draw automatically.</p>
        <h3>Ranked play</h3><p>Registered players start at 1200 Elo. Only ranked online matches change ratings. Clocks keep running if you disconnect. Reopen the game in the same browser or sign back in to resume.</p>`)
      break
    case 'venue':
      sameDevice = value === 'local'
      render()
      break
    case 'mode':
    case 'level':
    case 'minutes':
      settings[command] = command === 'mode' ? value : Number(value)
      if (settings.mode !== 'online') settings.ranked = false
      render()
      panel.querySelector('[data-do="' + command + '"][aria-pressed=true]')?.focus({preventScroll:true})
      break
    case 'ranked':
      if (!state.me.registered) profile()
      else {
        settings.ranked = !settings.ranked
        render()
        $('.switch').focus({preventScroll:true})
      }
      break
    case 'start':
      if (!ready) await update()
      if (ready) {
        const mode = settings.mode === 'friend' && sameDevice ? 'local' : settings.mode
        await update('start', {...settings, mode})
      }
      break
    case 'copy':
      try {
        await navigator.clipboard.writeText($('.waiting input').value)
        notify('Invitation copied')
      } catch {
        $('.waiting input').select()
        notify('Link selected. Copy it to share.')
      }
      break
    case 'join':
      dialog.close()
      await update('join',{id:invite})
      break
    case 'draw':
    case 'resign': {
      const draw = command === 'draw'
      const prompt = draw ? 'Both players agree to a draw.' :
        game.mode === 'local' ? colors[other(position.turn)] + ' will win.' : 'Your opponent will win this game.'
      const title = draw ? 'Agree to a draw' : 'Resign game'
      modal(title + '?', `<p>${prompt}</p><button class="primary" data-do="confirm" data-value="${command}">${title}</button>
        <button data-do="close">Keep playing</button>`)
      dialog.dataset.ply = ply
      break
    }
    case 'confirm':
      dialog.close()
      await action(value,{ply:Number(dialog.dataset.ply)})
      break
    case 'flip': flipped = !flipped; render(); break
    case 'seek': seek(Number(value)); break
    case 'first': seek(0); break
    case 'prev': seek(ply-1); break
    case 'next': seek(ply+1); break
    case 'last': seek(game.moves.length); break
    case 'replay': {
      const saved = await api('replay',{id:value})
      dialog.close()
      replay = saved
      flipped = false
      seek(0)
      break
    }
    case 'exit': back(); break
    case 'promote': {
      const move = legal.find(m => m.from === selected && m.to === +dialog.dataset.to && m.promotion === value)
      dialog.close()
      if (move) await action('move',move)
      break
    }
    default: await action(command)
  }
}

dialog.addEventListener('close', () => {
  if (invite && !state.game && !state.queue) {
    invite = null
    history.replaceState(null, '', '/')
  }
})
document.addEventListener('click', event => {
  if (!audio && window.AudioContext) audio = new AudioContext()
  const button = event.target.closest('[data-do]')
  if (button) run(button.dataset.do, button.dataset.value).catch(error => notify(error.message))
})

function choose(square) {
  if (!canMove() || pending) return
  const move = legal.find(m => m.from === selected && m.to === square)
  if (!move) {
    selected = position.board[square][0] === position.turn && square !== selected ? square : null
    drawBoard()
    return
  }
  if (move.promotion) {
    dialog.dataset.to = square
    modal('Promote pawn', '<div class="promotions">' + [...'qrbn'].map(piece =>
      `<button data-do="promote" data-value="${piece}" aria-label="${names[piece]}">
        <img alt="" src="/src/assets/${position.turn + piece}.png"></button>`).join('') + '</div>')
  } else action('move',move)
}

board.addEventListener('keydown', event => {
  const delta = {ArrowUp:-7,ArrowDown:7,ArrowLeft:-1,ArrowRight:1}[event.key]
  if (!delta) return
  event.preventDefault()
  const index = [...board.children].indexOf(event.target) + delta
  board.children[index]?.focus()
})
board.addEventListener('click', event => {
  const square = event.target.closest('[data-square]')
  if (square && event.detail === 0) choose(+square.dataset.square)
})

let drag
board.addEventListener('pointerdown', event => {
  if (!canMove() || pending || event.button !== 0 || drag) return
  const cell = event.target.closest('[data-square]')
  if (!cell) return
  const from = +cell.dataset.square
  drag = {from, x:event.clientX, y:event.clientY, id:event.pointerId}
  board.setPointerCapture(event.pointerId)
})
board.addEventListener('pointermove', event => {
  if (!drag || drag.id !== event.pointerId || position.board[drag.from][0] !== position.turn) return
  if (!drag.ghost) {
    if (Math.hypot(event.clientX-drag.x, event.clientY-drag.y) < 6) return
    selected = drag.from
    drawBoard()
    const img = $('.selected img')
    drag.ghost = img.cloneNode()
    drag.ghost.className = 'ghost'
    drag.ghost.width = img.clientWidth
    document.body.append(drag.ghost)
    img.style.opacity = '.35'
  }
  drag.ghost.style.left = event.clientX + 'px'
  drag.ghost.style.top = event.clientY + 'px'
})
function clearDrag() {
  drag?.ghost?.remove()
  drag = null
  drawBoard()
}
board.addEventListener('pointercancel', clearDrag)
board.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return
  const target = document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-square]')
  const from = drag.from
  const moved = !!drag.ghost
  clearDrag()
  if (target && (moved || +target.dataset.square === from)) choose(+target.dataset.square)
})

render()
update()
setInterval(clocks, 200)
let seconds = 0
setInterval(() => {
  seconds++
  if (!ready || stream?.readyState !== 1 || seconds % 4 === 0) {
    if (!ready || state.queue || state.game && !state.game.result) update()
  }
}, 1000)
window.addEventListener('focus', () => update())
