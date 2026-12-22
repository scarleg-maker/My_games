// Mots-croises-SLG — serveur de jeu (Node.js, aucune dépendance)
// Lancement : node server.js  →  http://localhost:25000
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { makeGrid, norm, shuffle, MAX_W } = require('./grid');

const PORT = process.env.PORT || 25000;
const PUBLIC = path.join(__dirname, 'public');
const THEMES = path.join(__dirname, 'themes');
const IMAGES = path.join(__dirname, 'images');
const IMG_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
const MAX_PLAYERS = 12, MAX_ROOMS = 300, COUNTDOWN = 3000, PAUSE = 2000, BONUS = 10000, REVEAL_PENALTY = 15000;

// ---------------------------------------------------------------- thèmes (un fichier JSON par thème)
function loadThemes() {
  const out = [];
  let files = [];
  try { files = fs.readdirSync(THEMES).filter(f => f.endsWith('.json')); } catch { }
  for (const f of files) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(THEMES, f), 'utf8').replace(/^\uFEFF/, ''));
      const seen = new Set(), words = [];
      for (const [rang, m] of d.mots.entries()) {
        const key = norm(m.mot);
        if (key.length < 3 || key.length > MAX_W || seen.has(key)) continue;
        seen.add(key); words.push({ key, mot: String(m.mot), indice: String(m.indice || ''), num: rang + 1 });
      }
      if (words.length >= 30) out.push({ id: f.slice(0, -5), nom: d.nom || f, emoji: d.emoji || '🧩', ordre: d.ordre || 99, words });
      else console.log(`Thème ignoré (moins de 30 mots utilisables) : ${f}`);
    } catch (e) { console.log(`Thème illisible : ${f} — ${e.message}`); }
  }
  return out.sort((a, b) => a.ordre - b.ordre || a.nom.localeCompare(b.nom));
}

// ---------------------------------------------------------------- images : images/<thème>/<nom ou numéro>.png
function imageFiles(theme) {
  try { return fs.readdirSync(path.join(IMAGES, theme)).filter(f => IMG_TYPES[path.extname(f).toLowerCase()]); } catch { return []; }
}
function imageFor(theme, w) {
  const files = imageFiles(theme), base = f => f.slice(0, -path.extname(f).length);
  const file = files.find(f => norm(base(f)) === w.key) || files.find(f => /^\d+$/.test(base(f)) && +base(f) === w.num);
  return file ? `/images/${encodeURIComponent(theme)}/${encodeURIComponent(file)}` : null;
}

// ================================================================ salons
const rooms = new Map();
const CODE_RE = /^[A-Z0-9]{3,10}$/;
const RESERVED = new Set(['API', 'STATIC', 'EVENTS', 'IMAGES', 'FAVICON', 'REJOINDRE']);
const cleanCode = c => String(c || '').trim().toUpperCase();
const validCode = c => CODE_RE.test(c) && !RESERVED.has(c);
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const clamp = (v, min, max) => Math.max(min, Math.min(max, v | 0));
const need = (cond, msg) => { if (!cond) throw new Error(msg); };

function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += ALPHABET[(Math.random() * ALPHABET.length) | 0];
    if (!rooms.has(c) && validCode(c)) return c;
  }
}

function createRoom(code) {
  const room = {
    code, phase: 'lobby',       // lobby | playing | over
    settings: { mode: 'minuteur', duration: 180, wordsPerGrid: 8, nbGrids: 1, description: true, aide: false, theme: (loadThemes()[0] || {}).id },
    players: [], clients: new Set(), owner: null, nextId: 1,
    gameId: 0, startAt: 0, endAt: 0, grids: [], theme: null, deck: [], timer: null, t: Date.now(),
  };
  rooms.set(code, room);
  return room;
}

const online = (room, p) => [...room.clients].some(c => c.id === p.id);
function hostId(room) {
  const owner = room.players.find(p => p.id === room.owner);
  if (owner && online(room, owner)) return owner.id;
  const other = room.players.find(p => online(room, p));
  return other ? other.id : room.owner;
}

function addPlayer(room, rawName) {
  const name = String(rawName || '').trim().slice(0, 14);
  need(name, 'Indique ton nom');
  const same = room.players.find(p => p.name.toLowerCase() === name.toLowerCase());
  if (same) { need(!online(room, same), `Le nom « ${name} » est déjà pris`); return same; }   // retour d'un joueur déconnecté
  need(room.players.length < MAX_PLAYERS, 'Salon complet');
  const p = { id: room.nextId++, name, token: crypto.randomBytes(16).toString('hex'), game: null };
  room.players.push(p);
  if (!room.owner) room.owner = p.id;
  return p;
}

// tous les joueurs reçoivent la même suite de grilles
function gridAt(room, i) {
  while (room.grids.length <= i) {
    const n = room.settings.wordsPerGrid;
    if (room.deck.length < n * 5) room.deck = shuffle(room.theme.words);   // évite les répétitions tant que possible
    const g = makeGrid(room.deck.slice(0, Math.max(40, n * 6)), n);
    need(g, 'Impossible de générer une grille avec ce thème');
    const used = new Set(g.words.map(w => w.key));
    room.deck = room.deck.filter(w => !used.has(w.key));
    room.grids.push(g);
  }
  return room.grids[i];
}

const newGameState = () => ({ grid: 0, solved: new Set(), revealed: new Map(), score: 0, found: [], penalty: 0, bonus: 0, pauseUntil: 0, finished: 0, lastAt: 0 });

function startGame(room) {
  const theme = loadThemes().find(t => t.id === room.settings.theme);
  need(theme, 'Thème introuvable');
  clearTimeout(room.timer);
  room.players = room.players.filter(p => online(room, p));
  Object.assign(room, { theme, grids: [], deck: [], phase: 'playing', gameId: room.gameId + 1, startAt: Date.now() + COUNTDOWN, endAt: 0 });
  gridAt(room, 0);
  for (const p of room.players) { p.game = newGameState(); seedHints(room, p.game); }
  clearTimeout(room.startTimer);
  room.startTimer = setTimeout(() => broadcast(room), COUNTDOWN + 20);   // la grille apparaît au départ
  if (room.settings.mode === 'minuteur') {
    room.endAt = room.startAt + room.settings.duration * 1000;
    scheduleEnd(room);
  }
}
// Minuteur : chaque joueur a son échéance (durée + 10 s par grille complétée) ; la partie finit quand la dernière est passée
function scheduleEnd(room) {
  clearTimeout(room.timer);
  if (room.phase !== 'playing' || !room.endAt) return;
  const last = Math.max(room.endAt, ...room.players.filter(p => p.game).map(p => room.endAt + p.game.bonus));
  room.timer = setTimeout(() => { if (Date.now() >= last - 5) endGame(room); else scheduleEnd(room); broadcast(room); }, Math.max(0, last - Date.now()) + 20);
}
// « Aide active » : 5 lettres au hasard dès le début de chaque grille (jamais assez pour presque dévoiler un mot)
function seedHints(room, g) {
  g.revealed = new Map();
  if (!room.settings.aide) return;
  const grid = gridAt(room, g.grid), cells = new Map();
  grid.words.forEach((w, wi) => [...w.key].forEach((ch, k) => {
    const key = (w.r + w.dir * k) + ',' + (w.c + (1 - w.dir) * k);
    if (!cells.has(key)) cells.set(key, { ch, words: [] });
    cells.get(key).words.push(wi);
  }));
  const hidden = grid.words.map(w => w.key.length);
  for (const [key, c] of shuffle([...cells])) {
    if (g.revealed.size >= 5) break;
    if (c.words.some(wi => hidden[wi] <= 2)) continue;
    g.revealed.set(key, c.ch); c.words.forEach(wi => hidden[wi]--);
  }
}
function endGame(room) { clearTimeout(room.timer); room.phase = 'over'; }
function checkAllFinished(room) {
  const active = room.players.filter(p => p.game);
  if (room.phase === 'playing' && room.settings.mode === 'rapidite' && active.every(p => p.game.finished)) endGame(room);
}

// passe à la grille suivante (ou termine, en mode Rapidité)
function advance(room, g, completed) {
  if (room.settings.mode === 'rapidite' && g.grid + 1 >= room.settings.nbGrids) {
    g.finished = Date.now() - room.startAt + g.penalty;
    return;
  }
  if (completed) {   // grille remplie : pause de 2 s, et +10 s au compteur en mode Minuteur
    g.pauseUntil = Date.now() + PAUSE;
    setTimeout(() => broadcast(room), PAUSE + 30);
    if (room.settings.mode === 'minuteur') { g.bonus += BONUS; scheduleEnd(room); }
  }
  gridAt(room, g.grid + 1);
  g.grid++; g.solved = new Set(); seedHints(room, g);
}

function solve(room, g, wi) {
  g.solved.add(wi); g.score++; g.lastAt = Date.now();
  const grid = gridAt(room, g.grid);
  g.found.push(grid.words[wi]);
  if (g.solved.size === grid.words.length) advance(room, g, true);
}

function handle(room, p, a) {
  const isHost = hostId(room) === p.id;
  const hostOnly = () => need(isHost, "Réservé à l'hôte du salon");
  const s = room.settings;
  switch (a.type) {
    case 'config': {
      hostOnly(); need(room.phase === 'lobby', 'Partie en cours');
      if (a.mode === 'minuteur' || a.mode === 'rapidite') s.mode = a.mode;
      if (a.duration) s.duration = Math.round(clamp(a.duration, 60, 300) / 30) * 30;
      if (a.wordsPerGrid) s.wordsPerGrid = clamp(a.wordsPerGrid, 5, 15);
      if (a.nbGrids) s.nbGrids = clamp(a.nbGrids, 1, 5);
      if (typeof a.description === 'boolean') s.description = a.description;
      if (typeof a.aide === 'boolean') s.aide = a.aide;
      if (a.theme && loadThemes().some(t => t.id === a.theme)) s.theme = a.theme;
      return;
    }
    case 'start': hostOnly(); need(room.phase !== 'playing', 'Partie déjà lancée'); return startGame(room);
    case 'stop': hostOnly(); need(room.phase === 'playing', 'Aucune partie en cours'); return endGame(room);
    case 'lobby': hostOnly(); clearTimeout(room.timer); room.phase = 'lobby'; return;
    case 'leave': {
      room.players = room.players.filter(x => x !== p);
      if (room.owner === p.id) room.owner = room.players[0]?.id || null;
      scheduleEnd(room); return checkAllFinished(room);
    }
  }
  // actions de jeu
  const g = p.game;
  need(room.phase === 'playing' && g && !g.finished, "Tu ne joues pas en ce moment");
  need(Date.now() >= room.startAt, 'Attends le départ');
  need(!room.endAt || Date.now() <= room.endAt + g.bonus, 'Temps écoulé');
  need(Date.now() >= g.pauseUntil, 'Grille suivante dans un instant');
  need(a.gameId === room.gameId && a.grid === g.grid, 'Grille périmée');
  const grid = gridAt(room, g.grid);
  if (a.type === 'skip') { need(s.mode === 'minuteur', 'Impossible en mode Rapidité'); return advance(room, g, false); }
  const w = grid.words[a.word];
  need(w && !g.solved.has(a.word), 'Mot déjà trouvé');
  let result;
  if (a.type === 'check') {
    result = { correct: norm(a.letters) === w.key };
    if (result.correct) solve(room, g, a.word);
  } else if (a.type === 'reveal') {
    const i = [...w.key].findIndex((_, k) => !g.revealed.has((w.r + w.dir * k) + ',' + (w.c + (1 - w.dir) * k)) && !isShown(grid, g, w, k));
    need(i >= 0, 'Toutes les lettres sont déjà visibles');
    g.revealed.set((w.r + w.dir * i) + ',' + (w.c + (1 - w.dir) * i), w.key[i]);
    if (s.mode === 'rapidite') g.penalty += REVEAL_PENALTY;
    // un mot entièrement dévoilé ne rapporte pas de point
    if ([...w.key].every((_, k) => isShown(grid, g, w, k))) {
      g.solved.add(a.word);
      if (g.solved.size === grid.words.length) advance(room, g, true);
    }
  } else throw new Error('Action inconnue');
  checkAllFinished(room);
  return result;
}
function cellsOf(grid, g) {
  const out = new Map(g.revealed);
  for (const wi of g.solved) {
    const w = grid.words[wi];
    [...w.key].forEach((ch, k) => out.set((w.r + w.dir * k) + ',' + (w.c + (1 - w.dir) * k), ch));
  }
  return out;
}
const isShown = (grid, g, w, k) => cellsOf(grid, g).has((w.r + w.dir * k) + ',' + (w.c + (1 - w.dir) * k));

// ---------------------------------------------------------------- vues & diffusion
function view(room, id) {
  const me = room.players.find(p => p.id === id), now = Date.now();
  const themes = loadThemes().map(t => ({ id: t.id, nom: t.nom, emoji: t.emoji, count: t.words.length }));
  const v = {
    room: room.code, you: id, host: hostId(room), phase: room.phase, settings: room.settings, themes, gameId: room.gameId,
    startIn: room.startAt - now, endIn: room.endAt ? room.endAt + ((me && me.game && me.game.bonus) || 0) - now : null,
    pauseIn: me && me.game ? Math.max(0, me.game.pauseUntil - now) : 0, timeUp: !!(room.endAt && me && me.game && now > room.endAt + me.game.bonus), elapsed: now - room.startAt,
    lanUrls: lanUrls(),
    players: room.players.map(p => {
      const g = p.game;
      return { id: p.id, name: p.name, online: online(room, p), playing: !!g,
        ...(g && { score: g.score, grid: g.grid, done: g.solved.size, total: room.grids[g.grid].words.length, finished: g.finished, penalty: g.penalty, lastAt: g.lastAt }) };
    }),
  };
  const g = me && me.game;
  if (room.phase === 'playing' && g && !g.finished && now >= room.startAt && now >= g.pauseUntil && !v.timeUp) {
    const grid = room.grids[g.grid];
    v.grid = {
      no: g.grid, rows: grid.rows, cols: grid.cols, shown: Object.fromEntries(cellsOf(grid, g)),
      words: grid.words.map((w, i) => ({ n: w.n, r: w.r, c: w.c, dir: w.dir, len: w.key.length, indice: room.settings.description ? w.indice : '', solved: g.solved.has(i), ...(g.solved.has(i) && { mot: w.mot, img: imageFor(room.theme.id, w) }) })),
    };
  }
  // mots trouvés depuis le début de la partie, avec leur image
  // solutions de la dernière grille jouée, une fois la partie finie
  if (room.phase === 'over' && g) v.solutions = room.grids[g.grid].words.map(w => ({ mot: w.mot, indice: w.indice }));
  return v;
}
function broadcast(room) { for (const c of room.clients) c.res.write(`data: ${JSON.stringify(view(room, c.id))}\n\n`); }

function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(`http://${i.address}:${PORT}`);
  return out;
}

setInterval(() => { for (const r of rooms.values()) for (const c of r.clients) c.res.write(': ping\n\n'); }, 15000);
setInterval(() => {
  for (const [code, r] of rooms) if (!r.clients.size && Date.now() - r.t > 6 * 3600e3) { clearTimeout(r.timer); rooms.delete(code); }
}, 600e3);

// ================================================================ HTTP
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
function sendFile(res, name) {
  fs.readFile(path.join(PUBLIC, name), (err, data) => {
    if (err) { res.writeHead(404); return res.end('Introuvable'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)], 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}
function json(res, obj) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  if (req.method === 'GET') {
    if (p === '/static/style.css') return sendFile(res, 'style.css');
    if (p === '/static/app.js') return sendFile(res, 'app.js');
    if (p.startsWith('/images/')) {
      let parts;
      try { parts = p.split('/').slice(2).map(decodeURIComponent); } catch { parts = []; }
      const [theme, file] = parts;
      // seuls les fichiers réellement présents dans un dossier de thème sont servis
      if (parts.length !== 2 || !loadThemes().some(t => t.id === theme) || !imageFiles(theme).includes(file)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': IMG_TYPES[path.extname(file).toLowerCase()], 'Cache-Control': 'no-cache' });
      return fs.createReadStream(path.join(IMAGES, theme, file)).on('error', () => res.end()).pipe(res);
    }
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (p === '/events') {
      const room = rooms.get(cleanCode(url.searchParams.get('room')));
      const me = room && room.players.find(x => x.token === url.searchParams.get('token'));
      if (!me) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
      res.write('retry: 2000\n\n');
      const client = { res, id: me.id };
      room.clients.add(client); broadcast(room);
      return req.on('close', () => { room.clients.delete(client); room.t = Date.now(); broadcast(room); });
    }
    let m;
    if ((m = p.match(/^\/api\/rooms\/([A-Za-z0-9]{1,12})$/))) {      // infos publiques d'un salon (accueil, avant de rejoindre)
      const code = cleanCode(m[1]), room = validCode(code) ? rooms.get(code) : null;
      if (!room) return json(res, { exists: false, code });
      const th = loadThemes().find(t => t.id === room.settings.theme);
      return json(res, { exists: true, code, phase: room.phase, mode: room.settings.mode, duration: room.settings.duration,
        wordsPerGrid: room.settings.wordsPerGrid, nbGrids: room.settings.nbGrids, theme: th ? th.emoji + ' ' + th.nom : '',
        players: room.players.map(x => ({ name: x.name, online: online(room, x), host: x.id === hostId(room) })) });
    }
    if (p === '/') return sendFile(res, 'index.html');
    if ((m = p.match(/^\/([A-Za-z0-9]{3,10})(\/rejoindre)?\/?$/)) && validCode(cleanCode(m[1]))) return sendFile(res, 'index.html');
  }
  if (req.method === 'POST' && p.startsWith('/api')) {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 1e4) req.destroy(); });
    return req.on('end', () => {
      try {
        const a = JSON.parse(body || '{}');
        const code = cleanCode(a.room);
        if (p === '/api/create') {
          need(String(a.name || '').trim(), 'Indique ton nom');
          need(rooms.size < MAX_ROOMS, 'Trop de salons ouverts');
          const wanted = a.code ? cleanCode(a.code) : '';
          need(!a.code || validCode(wanted), 'Code invalide : 3 à 10 lettres ou chiffres');
          need(!rooms.has(wanted), `Le salon ${wanted} existe déjà : rejoins-le depuis l'accueil`);
          const room = createRoom(wanted || newCode()), me = addPlayer(room, a.name);
          return json(res, { ok: true, room: room.code, token: me.token });
        }
        const room = validCode(code) ? rooms.get(code) : null;
        if (!room) return json(res, { ok: false, noroom: true, error: `Aucun salon « ${code.slice(0, 10)} »` });
        room.t = Date.now();
        if (p === '/api/join') {
          const me = addPlayer(room, a.name);
          broadcast(room);
          return json(res, { ok: true, room: room.code, token: me.token });
        }
        const me = room.players.find(x => x.token === a.token);
        if (!me) return json(res, { ok: false, noroom: true, error: 'Tu ne fais plus partie de ce salon' });
        if (a.type === 'ping') return json(res, { ok: true });
        const result = handle(room, me, a);
        broadcast(room);
        json(res, { ok: true, ...result });
      } catch (e) { json(res, { ok: false, error: e.message }); }
    });
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Page introuvable');
}).listen(PORT, '0.0.0.0', () => {
  console.log('\n  Mots-croises-SLG est lancé !');
  console.log(`  Sur cet ordinateur       : http://localhost:${PORT}/`);
  for (const u of lanUrls()) console.log(`  Depuis le réseau local   : ${u}/`);
  console.log('  Ferme cette fenêtre pour arrêter le jeu.\n');
});
