// Small line icons share a 24-unit grid.
const paths = {
  play: 'M3 3l5 1 12 12-4 4L4 8z M14 21l7-7 M18 18l4 4 M14 7l3-3 4-1-1 5-3 3 M3 14l7 7 M6 18l-4 4 M5 16l5-5',
  trophy: 'M6 3h12v5c0 5-3 8-6 8s-6-3-6-8z M6 5H2v2q0 5 5 5 M18 5h4v2q0 5-5 5 M12 16v5 M7 21h10',
  book: 'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15',
  sound: 'M3 9v6h4l5 4V5L7 9z M16 8q4 4 0 8 M19 5q7 7 0 14',
  mute: 'M3 9v6h4l5 4V5L7 9z M16 9l6 6 M22 9l-6 6',
  down: 'M6 9l6 6 6-6',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M2 12h20 M12 2q-9 10 0 20 9-10 0-20',
  users: 'M14 21v-2a5 5 0 0 0-5-5H6a5 5 0 0 0-5 5v2 M11.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M16 3a4 4 0 0 1 0 8 M17 14q5 0 5 6v1',
  bot: 'M5 7h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V9q0-2 2-2 M12 7V3H9 M1 12v4 M23 12v4 M8 12v3 M16 12v3',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2',
  close: 'M6 6l12 12M18 6L6 18',
  flip: 'M3 11a9 9 0 0 1 15-6l3 3 M21 3v5h-5 M21 13a9 9 0 0 1-15 6l-3-3 M3 21v-5h5',
  first: 'M6 5v14 M18 5l-7 7 7 7',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  last: 'M18 5v14 M6 5l7 7-7 7',
  copy: 'M9 9h12v12H9z M15 6V3H3v12h3',
  flag: 'M5 22V4q4-3 8 0t8 0v10q-4 3-8 0t-8 0',
  history: 'M3 4v6h6 M3 10a9 9 0 1 1 2 8 M12 7v5l3 2',
  check: 'M4 12l5 5L20 6',
  board: 'M3 3h18v18H3z M3 9h18 M3 15h18 M9 3v18 M15 3v18'
}
export function icon(name, size = 20) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"
    stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
}

export const logo = `<svg width="35" height="38" viewBox="0 0 36 38" aria-hidden="true">
  <path fill="currentColor" fill-rule="evenodd" d="M25 1v6q9 6 8 24H7l11-13-10 5-6-6L14 6l1-5 5 4zM12 13l5-1 1-3zM5 33h29v4H3z"/>
  <path fill="#10141e" d="M20 30q10-8 6-17 1 9-12 17z"/></svg>`

export function avatar(warm) {
  return `<svg class="avatar" aria-hidden="true" viewBox="0 0 40 40">
    <rect width="40" height="40" fill="${warm ? '#e99081' : '#62cebe'}"/>
    <path fill="${warm ? '#ffb18d' : '#8ee6ce'}" d="M0 20Q18 8 40 13V40H0"/>
    <circle cx="25" cy="14" r="7" fill="${warm ? '#ffe1a2' : '#e6ffcd'}"/>
    <path fill="${warm ? '#af5065' : '#279997'}" d="M0 27l9-13 8 9 3-3 7 5 13-9v24H0"/>
    <path fill="${warm ? '#643955' : '#195a6a'}" d="M0 21l12 8 9-2 10-5 9 2v16H0"/>
    <path fill="#16273c" d="M0 30l9-5 10 7 12 2 9-3v9H0"/>
  </svg>`
}

// Layered, hand-drawn landscape. A deterministic tree line keeps the horizon
// stable when switching between the lobby and a game.
function forest(x, y, width, count, color) {
  let trees = ''
  for (let i = 0; i < count; i++) {
    const h = 8 + (i * 31 % 23)
    trees += `<path transform="translate(${x + i * width / count} ${y - Math.sin(i/7)*6}) scale(${h/30})"
      d="M0-30l-5 13h2l-4 9h2l-5 9h20L5-8h2l-4-9h2z"/>`
  }
  return `<g fill="${color}">${trees}</g>`
}
export const landscape = `<svg aria-hidden="true" class="landscape" viewBox="0 0 400 120" preserveAspectRatio="xMaxYMid slice">
  <defs>
    <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#19425a"/><stop offset="1" stop-color="#72e4cb"/></linearGradient>
    <linearGradient id="fade"><stop stop-color="#182430"/><stop offset=".29" stop-color="#182430" stop-opacity=".94"/><stop offset=".64" stop-color="#182430" stop-opacity="0"/></linearGradient>
    <radialGradient id="glow"><stop stop-color="#b0fff0" stop-opacity=".65"/><stop offset="1" stop-color="#91fff2" stop-opacity="0"/></radialGradient>
  </defs>
  <path fill="url(#sky)" d="M0 0h400v120H0z"/>
  <circle cx="267" cy="49" r="71" fill="url(#glow)"/>
  <circle cx="267" cy="49" r="26" fill="#d4ffed"/>
  <g fill="#defffa">${Array.from({length: 43}, (_,i) => `<circle cx="${123 + i*71%277}" cy="${5+i*i*13%53}" r="${i%4===0?1:.55}"/>`).join('')}</g>
  <path fill="#559fa6" d="M0 92l183-53 35 29 24-14 26 20 56-30 24 15 52-26v87H0"/>
  <path fill="#367b89" d="M102 100l90-60 31 37 23-3 32 13 43-33 19 18 60-35v83H102"/>
  <path fill="#245463" d="M110 76l63-13 28 8 20 17 42 7 57-20 80-29v74H110"/>
  ${forest(135,100,114,38,'#1b4554')}
  <path fill="#152e40" d="M0 58l154 26 56 9 50 17 35-27 11-1 10-12 41-1 17-10 26-7v68H0"/>
  <g fill="#112838">
    <path d="M311 78V51h-4l10-14 9 14h-3v24h-12 M324 72V36h-4l12-22 11 22h-4v36z M339 73V50h-3l10-16 10 16h-4v23z"/>
    <path d="M309 76V62h4v-4h4v4h5v-8h20v6h4v-4h4v4h6v-4h4v18z"/>
    <path stroke="#112838" stroke-width="1.5" d="M332 22V6"/>
  </g>
  <path fill="#7bf3ca" d="M333 6q7 4 17 1l-4 4 4 3q-9 3-17-1z"/>
  <path stroke="#a1ffe1" stroke-width="2" d="M331 41v6m-14 7v5m29-6v5"/>
  <path fill="#101e2e" d="M219 120l86-26 22-3 22-18 51-8v55z"/>
  ${forest(352,81,55,15,'#101e2e')}
  ${forest(118,118,109,26,'#101e2e')}
  ${forest(305,116,114,24,'#101e2e')}
  <path fill="url(#fade)" d="M0 0h400v120H0z"/>
</svg>`
