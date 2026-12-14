import { parentPort } from 'node:worker_threads'
import { advance, file, rank, legalMoves, inCheck, insufficient } from './rules.js'

const value = { p: 100, n: 315, b: 325, r: 500, q: 900, k: 0 }

function evaluate({board, turn}) {
  let score = 0
  board.forEach((piece, square) => {
    if (!piece) return
    const [side, type] = piece
    const center = 7 - Math.abs(file(square) - 3) - Math.abs(rank(square) - 3.5)
    const progress = side === 'w' ? rank(square) : 7 - rank(square)
    let bonus = center * 3
    if (type === 'k') bonus = -progress * 8
    if (type === 'p') bonus += progress * progress * 2
    if (type === 'n') bonus *= 3
    score += (value[type] + bonus) * (side === turn ? 1 : -1)
  })
  return score
}

function search(position, depth, alpha, beta) {
  if (insufficient(position)) return 0
  const moves = legalMoves(position)
  if (!moves.length) return inCheck(position) ? -100000 - depth : 0
  if (!depth) return evaluate(position)
  const priority = m => value[m.promotion || position.board[m.to][1]] || 0
  moves.sort((a,b) => priority(b) - priority(a))
  for (const move of moves) {
    const next = advance(position, move)
    alpha = Math.max(alpha, -search(next, depth - 1, -beta, -alpha))
    if (alpha >= beta) break
  }
  return alpha
}

parentPort.on('message', ({id, position, level, ply}) => {
  const moves = legalMoves(position)
  let best = -Infinity
  let choice
  let ties = 0
  for (const move of moves) {
    const score = level === 0 ? 0 : -search(advance(position, move), level - 1, -Infinity, Infinity)
    if (score > best) {
      best = score
      choice = move
      ties = 1
    } else if (score === best && Math.random() < 1 / ++ties) choice = move
  }
  parentPort.postMessage({id, ply, move: choice})
})
