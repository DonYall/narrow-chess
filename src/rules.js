// a1 is square 0, g8 is 55. A position is immutable across moves.
export const file = square => square % 7
export const rank = square => Math.floor(square / 7)
export const coord = square => 'abcdefg'[file(square)] + (rank(square) + 1)
export const other = color => color === 'w' ? 'b' : 'w'
export const names = { p: 'pawn', b: 'bishop', n: 'knight', k: 'king', r: 'rook', q: 'queen' }

export function opening() {
  const board = Array(56).fill('')
  for (const color of ['w', 'b']) {
    const start = color === 'w' ? 0 : 49
    const pawns = color === 'w' ? 7 : 42
    for (let i = 0; i < 7; i++) {
      board[start + i] = color + 'rbbknnr'[i]
      board[pawns + i] = color + 'p'
    }
  }
  return { board, turn: 'w', ep: -1, quiet: 0 }
}

const straight = [[1,0], [-1,0], [0,1], [0,-1]]
const diagonal = [[1,1], [-1,1], [1,-1], [-1,-1]]
const rays = [...straight, ...diagonal]
const jumps = diagonal.flatMap(([x,y]) => [[2*x,y], [x,2*y]])
const directions = { k: rays, q: rays, n: jumps, b: diagonal, r: straight }

function step(from, dx, dy) {
  const x = file(from) + dx
  const y = rank(from) + dy
  return x >= 0 && x < 7 && y >= 0 && y < 8 ? y * 7 + x : -1
}

// Trace outward from the king. Pinned attackers still cover king destinations.
export function inCheck({ board, turn }) {
  const king = board.indexOf(turn + 'k')
  const enemy = other(turn)
  for (const [dx, dy] of jumps) {
    if (board[step(king, dx, dy)] === enemy + 'n') return true
  }
  for (const [dx, dy] of rays) {
    let square = step(king, dx, dy)
    const adjacent = board[square]
    if (adjacent === enemy + 'k') return true
    if (dx && dy === (turn === 'w' ? 1 : -1) && adjacent === enemy + 'p') return true
    while (square >= 0 && !board[square]) square = step(square, dx, dy)
    const piece = board[square]
    if (piece === enemy + 'q' || piece === enemy + (dx && dy ? 'b' : 'r')) return true
  }
  return false
}

function candidates({board, ep, turn}, from) {
  const type = board[from][1]
  const result = []
  if (type === 'p') {
    const dy = turn === 'w' ? 1 : -1
    const forward = step(from, 0, dy)
    if (forward >= 0 && !board[forward]) {
      result.push(forward)
      const double = forward + 7 * dy
      if (rank(from) === (dy === 1 ? 1 : 6) && !board[double]) result.push(double)
    }
    for (const dx of [-1, 1]) {
      const to = step(from, dx, dy)
      if (to >= 0 && (to === ep || board[to][0] === other(turn))) result.push(to)
    }
    return result
  }
  for (const [dx,dy] of directions[type]) {
    let to = step(from, dx, dy)
    while (to >= 0 && board[to][0] !== turn) {
      result.push(to)
      if (board[to] || type === 'k' || type === 'n') break
      to = step(to, dx, dy)
    }
  }
  return result
}

// Apply a move already selected from legalMoves.
export function advance(position, { from, to, promotion }) {
  const {turn, ep, quiet} = position
  const board = position.board.slice()
  const pawn = board[from][1] === 'p'
  const capture = !!board[to]
  if (pawn && to === ep) board[from - file(from) + file(to)] = ''
  board[to] = promotion ? turn + promotion : board[from]
  board[from] = ''
  return {
    board, turn: other(turn),
    ep: pawn && Math.abs(to - from) === 14 ? (to + from) / 2 : -1,
    quiet: pawn || capture ? 0 : quiet + 1
  }
}

export function legalMoves(position) {
  const {board, turn} = position
  const result = []
  for (let from = 0; from < board.length; from++) {
    if (board[from][0] !== turn) continue
    for (const to of candidates(position, from)) {
      if (board[to][1] === 'k') continue
      const next = advance(position, {from, to})
      if (inCheck({board: next.board, turn})) continue
      if (board[from][1] === 'p' && [0,7].includes(rank(to))) {
        for (const promotion of 'qrbn') result.push({from, to, promotion})
      } else result.push({from, to})
    }
  }
  return result
}

export function positionKey(position, moves) {
  const { board, turn, ep } = position
  const canCapture = ep >= 0 && moves.some(m => m.to === ep && board[m.from][1] === 'p')
  return board.join(',') + turn + (canCapture ? ep : '-')
}

export function insufficient({board}) {
  const pieces = board.filter(p => p && p[1] !== 'k')
  if (pieces.some(p => 'qrp'.includes(p[1]))) return false
  if (pieces.length <= 1) return true
  if (pieces.some(p => p[1] === 'n')) return false
  return new Set(board.flatMap((p,i) => p[1] === 'b' ? [i % 2] : [])).size === 1
}

export function play(game, input) {
  const current = game.position
  const moves = legalMoves(current)
  const move = moves.find(m => m.from === input.from && m.to === input.to &&
    m.promotion === input.promotion)
  if (!move) return false
  const next = advance(current, move)
  const replies = legalMoves(next)
  const check = inCheck(next)
  const key = positionKey(next, replies)
  game.counts[key] = (game.counts[key] || 0) + 1
  const draw = reason => ({ winner: null, reason })
  if (!replies.length) {
    game.result = check ? { winner: current.turn, reason: 'Checkmate' } : draw('Stalemate')
  } else if (insufficient(next)) game.result = draw('Insufficient material')
  else if (next.quiet >= 100) game.result = draw('Fifty-move rule')
  else if (game.counts[key] >= 3) game.result = draw('Threefold repetition')

  const type = current.board[move.from][1]
  const capture = current.board[move.to] || (type === 'p' && move.to === current.ep)
  const label = (type === 'p' ? '' : type.toUpperCase()) + coord(move.from) +
    (capture ? '×' : '–') + coord(move.to) + (move.promotion ? '=' + move.promotion.toUpperCase() : '') +
    (check ? (replies.length ? '+' : '#') : '')
  game.moves.push({...move, label})
  game.position = next
  return true
}
