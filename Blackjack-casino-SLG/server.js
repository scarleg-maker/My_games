// Casino Royal - blackjack multi-joueurs, multi-salons.
// Chaque salon (code court, ex. K7QF) contient une partie complete et independante :
// ses joueurs, son sabot, ses manches, son mode automatique, ses sauvegardes.
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const BJ = require('./blackjack');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 7788;
// DATA_DIR peut pointer vers un disque persistant (ex. Render : /var/data)
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const SALONS_DIR = path.join(DATA_DIR, 'salons');
const PUBLIC = path.join(__dirname, 'public');

const ROOM_IDLE_MS = Number(process.env.ROOM_IDLE_MS) || 6 * 3600 * 1000;      // salon sans personne depuis 6 h : supprime de la memoire
const PURGE_INTERVAL_MS = Number(process.env.PURGE_INTERVAL_MS) || 10 * 60 * 1000;
const MAX_ROOMS = 300;

// Rythme du jeu (modifiable par variables d'environnement, utile pour les tests)
const DEAL_STEP_MS = Number(process.env.DEAL_STEP_MS) || 450;        // entre deux cartes distribuees
const DEALER_STEP_MS = Number(process.env.DEALER_STEP_MS) || 850;    // entre deux cartes du croupier
const RESULTS_MS = Number(process.env.RESULTS_MS) || 7000;           // affichage des resultats avant la manche suivante
const INSURANCE_MS = Number(process.env.INSURANCE_MS) || 12000;      // temps pour decider de l'assurance
const OFFLINE_TURN_MS = 2500;                                        // joueur deconnecte : on ne l'attend pas
const TURN_CHOICES = [15, 20, 30, 45];

fs.mkdirSync(SALONS_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Codes de salon et dossiers de sauvegarde (un dossier par salon)
// ---------------------------------------------------------------------------
const CODE_RE = /^[A-Z0-9]{3,10}$/;
const RESERVED = new Set(['API', 'CSS', 'JS', 'LIB', 'SOCKET', 'STATIC', 'DATA', 'JOUEUR', 'MAITRE', 'MASTER', 'CROUPIER', 'ACCUEIL', 'FAVICON', 'REJOINDRE']);
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // sans 0/O ni 1/I/L : evite les confusions a l'oral
const cleanCode = c => String(c || '').trim().toUpperCase();
const validCode = c => CODE_RE.test(c) && !RESERVED.has(c) && !/^JOUEUR\d+$/.test(c);

const salonDir = code => path.join(SALONS_DIR, code);
const saveFileOf = code => path.join(salonDir(code), 'joueurs.txt');
const partiesDirOf = code => path.join(salonDir(code), 'parties');
const salonKnownOnDisk = code => fs.existsSync(salonDir(code));
function ensureSalonDir(code) {
  fs.mkdirSync(partiesDirOf(code), { recursive: true });
  if (!fs.existsSync(saveFileOf(code))) fs.writeFileSync(saveFileOf(code), '');
}

// ---------------------------------------------------------------------------
// Registre des salons : code -> { code, game, autoTimer, lastActivity }
// ---------------------------------------------------------------------------
function newGame() {
  return {
    started: false,
    phase: 'betting',  // betting | dealing | insurance | playing | dealer | results
    busy: false,       // une manche est en cours d'execution
    dead: false,       // partie remplacee ou salon supprime : les anciennes manches s'arretent
    round: 0,
    players: {},       // num -> joueur (voir makePlayer)
    dealer: { cards: [], holeHidden: false },
    shoe: [],
    shoeTotal: 0,
    notice: '',        // message ponctuel affiche au centre de la table
    turns: new Map(),  // num -> { num, hand, endsAt, totalMs, wake } : joueurs dont c'est le moment de decider
    wakers: new Set(), // fonctions de reveil de toutes les attentes en cours (pour arreter une partie remplacee)
    playMode: 'simultaneous',   // simultaneous : tous jouent en meme temps | sequential : chacun son tour
    insurance: null,   // { pending: Set(num), endsAt }
    history: [],       // une entree par manche (croupier), la plus recente en premier (200 max)
    wake: null,        // reveille la manche en attente d'une action
    autoMode: false,
    autoIntervalSec: 20,
    nextDealAt: null,  // epoch ms, ou null si aucune distribution automatique n'est programmee
    turnSec: 20        // temps de reflexion par decision
  };
}

const rooms = new Map();
const socketCount = code => { const s = io.sockets.adapter.rooms.get(code); return s ? s.size : 0; };

function killGame(game) {
  game.dead = true;
  [...game.wakers].forEach(w => w());
}
function destroyRoom(room) {
  room.destroyed = true;
  clearTimeout(room.autoTimer);
  killGame(room.game);
  rooms.delete(room.code);
}
// force : le registre est plein, on libere les salons vides (sauf ceux crees il y a moins d'une minute)
function purgeRooms(force) {
  const limit = force ? 60 * 1000 : ROOM_IDLE_MS;
  for (const room of [...rooms.values()]) {
    if (socketCount(room.code) === 0 && Date.now() - room.lastActivity > limit) destroyRoom(room);
  }
}
setInterval(() => purgeRooms(false), PURGE_INTERVAL_MS).unref();

// create=false : un salon deja connu sur le disque est recree a la demande
// (utile apres un redemarrage du serveur) ; sinon on renvoie null.
function getRoom(code, create) {
  if (rooms.has(code)) return rooms.get(code);
  if (!create && !salonKnownOnDisk(code)) return null;
  if (rooms.size >= MAX_ROOMS) purgeRooms(true);
  if (rooms.size >= MAX_ROOMS) return null;
  ensureSalonDir(code);
  const room = { code, game: newGame(), autoTimer: null, lastActivity: Date.now(), destroyed: false };
  rooms.set(code, room);
  return room;
}

function newCode() {
  for (let len = 4; len <= 8; len++) {
    for (let i = 0; i < 50; i++) {
      let c = '';
      for (let k = 0; k < len; k++) c += ALPHABET[(Math.random() * ALPHABET.length) | 0];
      if (!rooms.has(c) && !salonKnownOnDisk(c) && validCode(c)) return c;
    }
  }
  throw new Error('Impossible de generer un code de salon');
}

// ---------------------------------------------------------------------------
// Joueurs
// ---------------------------------------------------------------------------
function makePlayer(num, p) {
  return {
    num,
    name: (p.name || `Joueur ${num}`).trim(),
    balance: Math.max(0, Number(p.balance) || 0),
    bet: 0,             // mise posee pour la prochaine manche
    lastBet: 0,         // mise de la manche precedente ("Mise similaire")
    hands: [],          // mains de la manche en cours (plusieurs apres une separation)
    insurance: 0,       // mise d'assurance de la manche en cours
    inRound: false,     // participe a la manche en cours
    roundNet: null,     // gain net de la derniere manche (affiche pendant les resultats)
    connected: false,
    socketId: null,
    removed: null,      // null | 'excluded' | 'left' : place definitivement liberee
    roundHistory: Array.isArray(p.history || p.roundHistory) ? (p.history || p.roundHistory).slice(0, 25) : []
  };
}
const livePlayers = game => Object.values(game.players).filter(p => !p.removed);
const betOf = p => (p.bet || 0) + (p.hands || []).reduce((a, h) => a + h.bet, 0) + (p.insurance || 0);

// ---------------------------------------------------------------------------
// Etat diffuse aux clients d'un salon
// ---------------------------------------------------------------------------
function shoeInfo(game) {
  const left = game.shoe.length, total = game.shoeTotal || 0;
  return { left, total, pct: total ? Math.round((left / total) * 100) : 0 };
}

function publicHand(h) {
  return {
    cards: h.cards, bet: h.bet, done: !!h.done, doubled: !!h.doubled, splitAces: !!h.splitAces,
    fromSplit: !!h.fromSplit, result: h.result || null, payout: h.payout || 0
  };
}

function publicState(room) {
  const game = room.game;
  const d = game.dealer;
  const dealerCards = d.cards.map((c, i) => (i === 1 && d.holeHidden ? { hidden: true } : c));
  const now = Date.now();
  return {
    started: game.started,
    phase: game.phase,
    round: game.round,
    notice: game.notice,
    minBet: BJ.MIN_BET, maxBet: BJ.MAX_BET,
    dealer: { cards: dealerCards },
    players: livePlayers(game).map(p => ({
      num: p.num, name: p.name, balance: p.balance, connected: p.connected,
      bet: p.bet, insurance: p.insurance, inRound: p.inRound, roundNet: p.roundNet,
      hands: p.hands.map(publicHand),
      totalBet: betOf(p),
      historyCount: (p.roundHistory || []).length
    })),
    turns: [...game.turns.values()].map(t => {
      const p = game.players[t.num];
      const h = p && p.hands[t.hand];
      return {
        num: t.num, hand: t.hand,
        remainingMs: Math.max(0, t.endsAt - now), totalMs: t.totalMs,
        actions: h ? BJ.allowedActions(h, p.hands.length, p.balance) : []
      };
    }),
    insurance: game.insurance ? {
      pending: [...game.insurance.pending],
      remainingMs: Math.max(0, game.insurance.endsAt - now),
      totalMs: INSURANCE_MS
    } : null,
    shoe: shoeInfo(game),
    history: game.history.slice(0, 25),
    stats: BJ.computeStats(game.history)
  };
}

function autoState(room) {
  const game = room.game;
  return {
    started: game.started,
    autoMode: game.autoMode,
    autoIntervalSec: game.autoIntervalSec,
    turnSec: game.turnSec,
    playMode: game.playMode,
    nextDealAt: game.nextDealAt,
    remainingMs: game.nextDealAt ? Math.max(0, game.nextDealAt - Date.now()) : null   // independant de l'horloge du client
  };
}

const emitRoom = (room, event, payload) => io.to(room.code).emit(event, payload);
const broadcastState = room => emitRoom(room, 'state-update', publicState(room));
const broadcastAutoState = room => emitRoom(room, 'auto-state', autoState(room));
const emitToPlayer = (p, event, payload) => {
  const s = p.socketId && io.sockets.sockets.get(p.socketId);
  if (s) s.emit(event, payload);
};

// ---------------------------------------------------------------------------
// Distribution automatique (mode automatique du maitre)
// ---------------------------------------------------------------------------
// Arme (ou desarme) le compte a rebours. Peut etre appele a tout moment : annule toujours
// le minuteur precedent (jamais deux en meme temps).
function scheduleAutoDeal(room) {
  clearTimeout(room.autoTimer);
  room.autoTimer = null;
  const game = room.game;
  if (room.destroyed || !game.autoMode || !game.started || game.phase !== 'betting' || game.busy) {
    game.nextDealAt = null;
    broadcastAutoState(room);
    return;
  }
  game.nextDealAt = Date.now() + game.autoIntervalSec * 1000;
  broadcastAutoState(room);
  room.autoTimer = setTimeout(() => {
    if (room.destroyed || room.game !== game) return;
    if (socketCount(room.code) === 0) {
      // plus personne dans le salon : on met le mode automatique en pause
      game.autoMode = false;
      game.nextDealAt = null;
      broadcastAutoState(room);
      return;
    }
    if (game.autoMode && game.started && game.phase === 'betting' && !game.busy) {
      const anyBet = livePlayers(game).some(p => p.bet > 0);
      if (anyBet) startRound(room);
      else scheduleAutoDeal(room);      // personne n'a mise : on laisse un nouveau delai
    } else scheduleAutoDeal(room);
  }, game.autoIntervalSec * 1000);
}

// ---------------------------------------------------------------------------
// Deroulement d'une manche
// ---------------------------------------------------------------------------
const ABORT = Symbol('abort');

// Pause qui s'interrompt (exception) si la partie a ete remplacee entre-temps
async function pause(room, game, ms) {
  await new Promise(r => setTimeout(r, ms));
  if (game.dead || room.destroyed) throw ABORT;
}
// Attend une action (wake) ou la fin du delai. true = reveille, false = delai ecoule
// owner : objet dont on remplit .wake (par defaut la partie ; pour un joueur, son tour)
function waitFor(room, game, ms, owner) {
  owner = owner || game;
  return new Promise(resolve => {
    const done = v => { clearTimeout(t); game.wakers.delete(wake); owner.wake = null; resolve(v); };
    const t = setTimeout(() => done(false), ms);
    const wake = () => done(true);
    owner.wake = wake;
    game.wakers.add(wake);
  }).then(v => { if (game.dead || room.destroyed) throw ABORT; return v; });
}

function drawCard(game) {
  if (game.shoe.length === 0) {     // sabot epuise en pleine manche (tres grande table) : nouveau sabot
    game.shoe = BJ.newShoe();
    game.shoeTotal += game.shoe.length;
  }
  return game.shoe.pop();
}
function freshShoe(game) {
  game.shoe = BJ.newShoe();
  game.shoeTotal = game.shoe.length;
}

function startRound(room) {
  const game = room.game;
  if (!game.started || game.phase !== 'betting' || game.busy || game.dead) return false;
  if (!livePlayers(game).some(p => p.bet > 0)) return false;
  clearTimeout(room.autoTimer);
  room.autoTimer = null;
  game.nextDealAt = null;
  game.busy = true;
  runRound(room, game)
    .catch(e => { if (e !== ABORT) console.error('Erreur de manche :', e); })
    .finally(() => { game.busy = false; });
  return true;
}

async function runRound(room, game) {
  const seated = livePlayers(game).filter(p => p.bet > 0).sort((a, b) => a.num - b.num);

  // ---- 1. mise en place -----------------------------------------------------------
  game.round++;
  game.notice = '';
  if (game.shoe.length < game.shoeTotal * (1 - BJ.CUT_RATIO)) {
    freshShoe(game);
    game.notice = 'Le sabot a ete melange';
  }
  game.dealer = { cards: [], holeHidden: true };
  game.insurance = null;
  game.turns.clear();
  livePlayers(game).forEach(p => {
    p.roundNet = null;
    p.insurance = 0;
    p.hands = [];
    p.inRound = false;
  });
  seated.forEach(p => {
    p.hands = [{ cards: [], bet: p.bet, done: false, doubled: false, fromSplit: false, splitAces: false }];
    p.lastBet = p.bet;
    p.bet = 0;
    p.inRound = true;
  });
  game.phase = 'dealing';
  broadcastState(room);
  await pause(room, game, DEAL_STEP_MS);

  // ---- 2. distribution : 1 carte chacun, croupier, 1 carte chacun, carte cachee ---------
  for (let pass = 0; pass < 2; pass++) {
    for (const p of seated) {
      p.hands[0].cards.push(drawCard(game));
      broadcastState(room);
      await pause(room, game, DEAL_STEP_MS);
    }
    game.dealer.cards.push(drawCard(game));
    broadcastState(room);
    await pause(room, game, DEAL_STEP_MS);
  }
  seated.forEach(p => { if (BJ.isBlackjack(p.hands[0])) p.hands[0].done = true; });   // blackjack naturel : rien a jouer

  // ---- 3. assurance (le croupier montre un as) --------------------------------------
  const up = game.dealer.cards[0];
  if (up.r === 'A') {
    const pending = new Set(seated.filter(p => p.balance >= p.hands[0].bet / 2).map(p => p.num));
    if (pending.size) {
      game.phase = 'insurance';
      game.insurance = { pending, endsAt: Date.now() + INSURANCE_MS };
      broadcastState(room);
      await waitFor(room, game, INSURANCE_MS);     // reveille quand tout le monde a repondu
      game.insurance = null;
    }
  }

  // ---- 4. le croupier regarde sa carte cachee (as ou figure/10) ---------------------
  let dealerBJ = false;
  if (up.r === 'A' || BJ.cardValue(up) === 10) {
    game.phase = 'dealer';
    game.notice = 'Le croupier regarde sa carte...';
    broadcastState(room);
    await pause(room, game, DEALER_STEP_MS + 300);
    dealerBJ = BJ.isBlackjack({ cards: game.dealer.cards });
    game.notice = dealerBJ ? 'Blackjack du croupier !' : (up.r === 'A' ? 'Pas de blackjack du croupier' : '');
  }

  // ---- 5. tour des joueurs -----------------------------------------------------------
  if (!dealerBJ) {
    game.phase = 'playing';
    broadcastState(room);
    // Un joueur joue toutes ses mains (la liste grandit en cas de separation).
    const playPlayer = async (p) => {
      for (let hi = 0; hi < p.hands.length; hi++) {
        const hand = p.hands[hi];
        while (!hand.done) {
          const ms = p.connected ? game.turnSec * 1000 : OFFLINE_TURN_MS;
          const turn = { num: p.num, hand: hi, endsAt: Date.now() + ms, totalMs: ms, wake: null };
          game.turns.set(p.num, turn);
          broadcastState(room);
          const acted = await waitFor(room, game, ms, turn);
          if (!acted && !hand.done) hand.done = true;    // delai ecoule : le joueur reste
        }
      }
      game.turns.delete(p.num);
      broadcastState(room);
    };
    if (game.playMode === 'simultaneous') {
      await Promise.all(seated.filter(p => p.hands.some(h => !h.done)).map(playPlayer));   // tout le monde en meme temps
    } else {
      for (const p of seated) await playPlayer(p);                                          // chacun son tour, dans l'ordre des sieges
    }
    game.turns.clear();
  }

  // ---- 6. le croupier joue ---------------------------------------------------------------
  game.phase = 'dealer';
  game.dealer.holeHidden = false;
  broadcastState(room);
  await pause(room, game, DEALER_STEP_MS);
  if (!dealerBJ && BJ.dealerMustPlay(seated)) {
    while (BJ.dealerShouldDraw(game.dealer.cards)) {
      game.dealer.cards.push(drawCard(game));
      broadcastState(room);
      await pause(room, game, DEALER_STEP_MS);
    }
  }

  // ---- 7. reglement ---------------------------------------------------------------------------
  const dv = BJ.handValue(game.dealer.cards);
  const dealer = { total: dv.total, bust: dv.total > 21, blackjack: dealerBJ };
  const roundStats = { wins: 0, losses: 0, pushes: 0, blackjacks: 0 };
  seated.forEach(p => {
    let payout = 0, stake = 0;
    p.hands.forEach(h => {
      const r = BJ.settleHand(h, dealer);
      h.result = r.result;
      h.payout = r.payout;
      payout += r.payout;
      stake += h.bet;
      if (r.result === 'win' || r.result === 'blackjack') roundStats.wins++;
      else if (r.result === 'lose') roundStats.losses++;
      else roundStats.pushes++;
      if (r.result === 'blackjack') roundStats.blackjacks++;
    });
    let insuranceWin = 0;
    if (p.insurance > 0) {
      stake += p.insurance;
      if (dealer.blackjack) insuranceWin = p.insurance * (1 + BJ.INSURANCE_PAYS);
      payout += insuranceWin;
    }
    p.balance += payout;
    p.roundNet = payout - stake;

    if (!Array.isArray(p.roundHistory)) p.roundHistory = [];
    p.roundHistory.unshift({
      date: new Date().toISOString(),
      croupier: { cartes: game.dealer.cards.map(c => c.r + c.s), total: dealer.total, bust: dealer.bust, blackjack: dealer.blackjack },
      mains: p.hands.map(h => ({ cartes: h.cards.map(c => c.r + c.s), mise: h.bet, resultat: h.result, gain: h.payout })),
      assurance: p.insurance || 0,
      miseTotale: stake,
      gain: payout,
      net: p.roundNet,
      solde: p.balance
    });
    if (p.roundHistory.length > 25) p.roundHistory.length = 25;

    emitToPlayer(p, 'your-result', {
      net: p.roundNet, payout, stake, balance: p.balance, lastBet: p.lastBet,
      hands: p.hands.map(h => ({ result: h.result, payout: h.payout })), insuranceWin,
      entry: p.roundHistory[0]
    });
  });

  game.history.unshift({
    total: dealer.total, bust: dealer.bust, blackjack: dealer.blackjack,
    cards: game.dealer.cards.length, players: seated.length,
    wins: roundStats.wins, losses: roundStats.losses, pushes: roundStats.pushes, blackjacks: roundStats.blackjacks
  });
  if (game.history.length > 200) game.history.length = 200;

  game.phase = 'results';
  game.notice = dealer.blackjack ? 'Blackjack du croupier' : dealer.bust ? `Le croupier saute avec ${dealer.total}` : `Le croupier s'arrete a ${dealer.total}`;
  broadcastState(room);
  await pause(room, game, RESULTS_MS);

  // ---- 8. nouvelle manche ------------------------------------------------------------------------
  game.dealer = { cards: [], holeHidden: false };
  livePlayers(game).forEach(p => {
    p.hands = [];
    p.insurance = 0;
    p.inRound = false;
    p.roundNet = null;
  });
  game.phase = 'betting';
  game.notice = '';
  game.busy = false;
  broadcastState(room);
  if (game.autoMode) scheduleAutoDeal(room);
  else broadcastAutoState(room);
}

// Applique l'action d'un joueur sur une de ses mains (les droits ont deja ete verifies)
function applyAction(game, p, hi, action) {
  const hand = p.hands[hi];
  const finishIfDone = h => {
    const t = BJ.handValue(h.cards).total;
    if (t >= 21) h.done = true;                     // 21 ou plus : la main s'arrete toute seule
  };
  if (action === 'stand') {
    hand.done = true;
  } else if (action === 'hit') {
    hand.cards.push(drawCard(game));
    finishIfDone(hand);
  } else if (action === 'double') {
    p.balance -= hand.bet;
    hand.bet *= 2;
    hand.doubled = true;
    hand.cards.push(drawCard(game));
    hand.done = true;                               // une seule carte, puis la main s'arrete
  } else if (action === 'split') {
    p.balance -= hand.bet;
    const second = { cards: [hand.cards.pop()], bet: hand.bet, done: false, doubled: false, fromSplit: true, splitAces: false };
    hand.fromSplit = true;
    const aces = hand.cards[0].r === 'A';
    hand.splitAces = second.splitAces = aces;       // as separes : une seule carte chacun
    hand.cards.push(drawCard(game));
    second.cards.push(drawCard(game));
    p.hands.splice(hi + 1, 0, second);
    if (aces) { hand.done = true; second.done = true; }
    else { finishIfDone(hand); finishIfDone(second); }
  }
}

// ---------------------------------------------------------------------------
// HTTP : pages, API des salons
// ---------------------------------------------------------------------------
app.use(express.json());
app.use('/css', express.static(path.join(PUBLIC, 'css')));
// la meme logique de jeu sert au serveur et au navigateur (calcul des totaux)
app.get('/js/blackjack.js', (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(__dirname, 'blackjack.js')); });
app.use('/js', express.static(path.join(PUBLIC, 'js')));

const sendPage = (res, name) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(PUBLIC, name)); };

app.get('/', (req, res) => sendPage(res, 'accueil.html'));
app.get('/favicon.ico', (req, res) => res.status(204).end());
app.get(['/maitre.html', '/master.html'], (req, res) => res.redirect('/'));
app.get(/^\/joueur\d+\.html$/, (req, res) => res.redirect('/'));

// Creation d'un salon : code aleatoire, ou code choisi (3 a 10 lettres/chiffres).
// reuse:true => on (re)prend un salon existant ou on le recree avec le meme code.
app.post('/api/salons', (req, res) => {
  const body = req.body || {};
  const code = body.code ? cleanCode(body.code) : newCode();
  if (!validCode(code)) return res.json({ ok: false, error: 'Code invalide : 3 a 10 lettres ou chiffres' });
  if (rooms.has(code) && !body.reuse) return res.json({ ok: false, error: `Le salon ${code} est deja en cours d'utilisation` });
  const room = getRoom(code, true);
  if (!room) return res.json({ ok: false, error: 'Le serveur est plein, reessayez dans quelques minutes' });
  res.json({ ok: true, code });
});

// --- API d'un salon : /api/salons/:code/... --------------------------------
const salonApi = express.Router();
app.use('/api/salons/:code', (req, res, next) => {
  const code = cleanCode(req.params.code);
  if (!validCode(code)) return res.status(400).json({ error: 'Code de salon invalide' });
  req.salonCode = code;
  next();
}, salonApi);

// Infos publiques : utilisees par la page d'accueil pour choisir son siege.
salonApi.get('/', (req, res) => {
  const room = getRoom(req.salonCode, false);
  if (!room) return res.json({ exists: false, code: req.salonCode });
  const g = room.game;
  res.json({
    exists: true, code: room.code, started: g.started, phase: g.phase,
    players: livePlayers(g).map(p => ({ num: p.num, name: p.name, connected: p.connected }))
  });
});

function parseSoldeLine(line) {
  try {
    return JSON.parse(line);
  } catch (e) {
    // compatibilite avec l'ancien format texte "nom:solde"
    const [savedName, savedBalance] = line.split(':');
    return savedName ? { name: savedName, balance: parseFloat(savedBalance), history: [] } : null;
  }
}
function readSoldeLines(code) {
  try { return fs.readFileSync(saveFileOf(code), 'utf8').split('\n').filter(Boolean); } catch { return []; }
}

// Solde sauvegarde d'un joueur (solde + 25 dernieres manches), par nom
salonApi.get('/solde/:nom', (req, res) => {
  const nom = decodeURIComponent(req.params.nom).trim().toLowerCase();
  const lines = readSoldeLines(req.salonCode);
  for (let i = lines.length - 1; i >= 0; i--) {
    const rec = parseSoldeLine(lines[i]);
    if (rec && rec.name && rec.name.trim().toLowerCase() === nom) {
      return res.json({ found: true, balance: rec.balance, history: rec.history || [] });
    }
  }
  res.json({ found: false });
});

// Tous les joueurs sauvegardes du salon (le fichier est en ajout : la derniere ligne gagne)
salonApi.get('/soldes', (req, res) => {
  const byName = new Map();
  readSoldeLines(req.salonCode).forEach(line => {
    const rec = parseSoldeLine(line);
    if (rec && rec.name) byName.set(rec.name.trim().toLowerCase(), rec);
  });
  res.json({
    soldes: [...byName.values()].map(rec => ({ name: rec.name, balance: rec.balance, historyCount: (rec.history || []).length }))
  });
});

salonApi.delete('/solde/:nom', (req, res) => {
  const nom = decodeURIComponent(req.params.nom).trim().toLowerCase();
  const lines = readSoldeLines(req.salonCode);
  const kept = lines.filter(line => {
    const rec = parseSoldeLine(line);
    return !(rec && rec.name && rec.name.trim().toLowerCase() === nom);
  });
  if (lines.length) fs.writeFileSync(saveFileOf(req.salonCode), kept.length ? kept.join('\n') + '\n' : '');
  res.json({ success: true, removed: lines.length - kept.length });
});

// Parties completes sauvegardees du salon (les plus recentes d'abord)
salonApi.get('/parties', (req, res) => {
  const dir = partiesDirOf(req.salonCode);
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.json')); } catch { }
  const parties = files.map(filename => {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, filename), 'utf8'));
      return {
        filename,
        label: data.label || filename,
        savedAt: data.savedAt || null,
        playerCount: Array.isArray(data.players) ? data.players.length : 0,
        drawCount: Array.isArray(data.gameHistory) ? data.gameHistory.length : 0
      };
    } catch (e) {
      return null;
    }
  }).filter(Boolean).sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt));
  res.json({ parties });
});

salonApi.delete('/parties/:filename', (req, res) => {
  const filename = req.params.filename;
  if (filename !== path.basename(filename) || !filename.endsWith('.json')) {
    return res.status(400).json({ success: false, message: 'Nom de fichier invalide.' });
  }
  try {
    const filePath = path.join(partiesDirOf(req.salonCode), filename);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Impossible de supprimer ce fichier.' });
  }
});

// --- Pages d'un salon --------------------------------------------------------
//   /CODE                 page maitre du salon
//   /CODE/rejoindre       page d'accueil, code pre-rempli (lien / QR code des joueurs)
//   /CODE/joueurN         ecran du joueur N (".html" accepte aussi)
const pageCode = req => cleanCode(req.params[0]);
app.get(/^\/([A-Za-z0-9]{3,10})\/joueur(\d+)(?:\.html)?\/?$/, (req, res, next) => validCode(pageCode(req)) ? sendPage(res, 'joueur.html') : next());
app.get(/^\/([A-Za-z0-9]{3,10})\/rejoindre\/?$/, (req, res, next) => validCode(pageCode(req)) ? sendPage(res, 'accueil.html') : next());
app.get(/^\/([A-Za-z0-9]{3,10})\/?$/, (req, res, next) => validCode(pageCode(req)) ? sendPage(res, 'master.html') : next());

// ---------------------------------------------------------------------------
// Socket.io : une connexion = une page ouverte dans un salon (?room=CODE)
// ---------------------------------------------------------------------------
io.on('connection', (socket) => {
  const code = cleanCode(socket.handshake.query && socket.handshake.query.room);
  const room = validCode(code) ? getRoom(code, false) : null;
  if (!room) {
    // salon inconnu (serveur redemarre, salon expire...) : la page decide quoi faire
    socket.emit('no-room', { code });
    return;
  }
  socket.join(room.code);
  socket.data.roomCode = room.code;
  room.lastActivity = Date.now();
  socket.onAny(() => { room.lastActivity = Date.now(); });

  socket.emit('state-update', publicState(room));
  socket.emit('auto-state', autoState(room));

  const myPlayer = () => { const p = room.game.players[socket.data.playerNum]; return p && !p.removed ? p : null; };

  // Remplace la partie du salon (nouvelle partie ou partie rechargee)
  function replaceGame(players, history) {
    clearTimeout(room.autoTimer);
    room.autoTimer = null;
    killGame(room.game);
    const game = { ...newGame(), started: true, players, history: history || [] };
    freshShoe(game);
    room.game = game;
    socket.emit('game-created', { count: Object.keys(players).length });
    broadcastState(room);
    broadcastAutoState(room);
  }

  // ---- Maitre : nouvelle partie ---------------------------------------------
  socket.on('create-game', (payload) => {
    const players = Array.isArray(payload?.players) ? payload.players : [];
    const newPlayers = {};
    players.forEach((p, i) => { newPlayers[i + 1] = makePlayer(i + 1, p); });
    replaceGame(newPlayers, []);
  });

  // ---- Maitre : sauvegarder la partie complete (soldes + historiques + manches) ---
  socket.on('save-game', ({ label }) => {
    const game = room.game;
    if (!game.started) return;
    if (game.busy && game.phase !== 'results') {     // en pleine manche, les mises engagees ne sont pas encore reglees
      socket.emit('game-save-error', { message: 'Attendez la fin de la manche en cours pour sauvegarder la partie.' });
      return;
    }
    const snapshot = {
      savedAt: new Date().toISOString(),
      label: (label && label.trim()) || `Partie du ${new Date().toLocaleString('fr-FR')}`,
      gameHistory: game.history,
      players: livePlayers(game).map(p => ({
        name: p.name,
        // une mise en cours (manche non terminee) est rendue a la sauvegarde
        balance: p.balance + p.bet,
        roundHistory: p.roundHistory || []
      }))
    };
    const filename = `partie-${Date.now()}.json`;
    try {
      ensureSalonDir(room.code);
      fs.writeFileSync(path.join(partiesDirOf(room.code), filename), JSON.stringify(snapshot, null, 2));
      socket.emit('game-saved', { filename, label: snapshot.label });
    } catch (e) {
      socket.emit('game-save-error', { message: "Impossible d'ecrire la sauvegarde sur le disque." });
    }
  });

  // ---- Maitre : recharger une partie sauvegardee du salon ----------------------
  socket.on('load-game', ({ filename }) => {
    const name = String(filename || '');
    if (name !== path.basename(name) || !name.endsWith('.json')) {
      socket.emit('load-game-error', { message: 'Sauvegarde introuvable.' });
      return;
    }
    const filePath = path.join(partiesDirOf(room.code), name);
    if (!fs.existsSync(filePath)) {
      socket.emit('load-game-error', { message: 'Sauvegarde introuvable.' });
      return;
    }
    let snapshot;
    try {
      snapshot = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (e) {
      socket.emit('load-game-error', { message: 'Fichier de sauvegarde illisible ou corrompu.' });
      return;
    }
    const newPlayers = {};
    (Array.isArray(snapshot.players) ? snapshot.players : []).forEach((p, i) => {
      newPlayers[i + 1] = makePlayer(i + 1, p);
    });
    replaceGame(newPlayers, Array.isArray(snapshot.gameHistory) ? snapshot.gameHistory.slice(0, 200) : []);
  });

  // ---- Maitre : ajouter un joueur a la partie en cours -------------------------
  // (il s'assoit tout de suite ; il jouera a partir de la prochaine manche)
  socket.on('add-player', ({ name, balance, history }) => {
    const game = room.game;
    if (!game.started) return;
    const existingNums = Object.keys(game.players).map(Number);
    const num = existingNums.length > 0 ? Math.max(...existingNums) + 1 : 1;
    game.players[num] = makePlayer(num, { name, balance, history });
    socket.emit('player-added', { num, name: game.players[num].name });
    broadcastState(room);
  });

  // ---- Joueur : rejoindre son ecran numerote ------------------------------------
  socket.on('join-player', ({ num }) => {
    const game = room.game;
    const p = game.players[num];
    if (p && p.removed) {
      socket.emit(p.removed === 'excluded' ? 'excluded' : 'left-confirmed');
      return;
    }
    if (!game.started || !p) {
      socket.emit('join-error', { message: "La partie n'a pas encore commence. Attendez que le maitre du jeu demarre la partie." });
      return;
    }
    p.connected = true;
    p.socketId = socket.id;
    socket.data.playerNum = num;
    socket.emit('joined', {
      num: p.num, name: p.name, balance: p.balance, bet: p.bet, lastBet: p.lastBet || 0,
      chipValues: BJ.CHIP_VALUES, minBet: BJ.MIN_BET, maxBet: BJ.MAX_BET,
      roundHistory: (p.roundHistory || []).slice(0, 25)
    });
    broadcastState(room);
  });

  // ---- Joueur : miser (jetons cumulables, avant la distribution) ---------------------
  const canBet = p => p && room.game.phase === 'betting' && !room.game.busy;
  const afterBet = p => {
    socket.emit('bet-update', { balance: p.balance, bet: p.bet });
    broadcastState(room);
  };
  socket.on('place-bet', ({ amount }) => {
    const p = myPlayer();
    if (!canBet(p)) return;
    if (!BJ.CHIP_VALUES.includes(amount)) return;
    if (p.bet + amount > BJ.MAX_BET) {
      socket.emit('bet-refused', { message: `Mise maximale a la table : ${BJ.MAX_BET} €.` });
      return;
    }
    if (p.balance < amount) {
      socket.emit('bet-refused', { message: 'Solde insuffisant.' });
      return;
    }
    p.balance -= amount;
    p.bet += amount;
    afterBet(p);
  });

  // ---- Joueur : rejouer la mise de la manche precedente --------------------------------
  socket.on('repeat-last-bet', () => {
    const p = myPlayer();
    if (!canBet(p) || !p.lastBet) return;
    const available = p.balance + p.bet;      // la mise deja posee est rendue d'abord
    if (available < p.lastBet) {
      socket.emit('bet-refused', { message: 'Solde insuffisant pour rejouer la mise precedente.' });
      return;
    }
    p.balance = available - p.lastBet;
    p.bet = p.lastBet;
    afterBet(p);
  });

  // ---- Joueur : All-in = tout son solde, centimes compris (hors plafond de mise) ----------
  socket.on('all-in', () => {
    const p = myPlayer();
    if (!canBet(p) || !(p.balance > 0)) return;
    p.bet += p.balance;
    p.balance = 0;
    afterBet(p);
  });

  // ---- Joueur : retirer sa mise ----------------------------------------------------------------
  socket.on('clear-bet', () => {
    const p = myPlayer();
    if (!canBet(p) || !p.bet) return;
    p.balance += p.bet;
    p.bet = 0;
    afterBet(p);
  });

  // ---- Joueur : assurance (quand le croupier montre un as) -------------------------------------------
  socket.on('insurance', ({ take }) => {
    const game = room.game;
    const p = myPlayer();
    if (!p || game.phase !== 'insurance' || !game.insurance || !game.insurance.pending.has(p.num)) return;
    if (take) {
      const stake = p.hands[0].bet / 2;
      if (p.balance < stake) { socket.emit('bet-refused', { message: 'Solde insuffisant pour l\'assurance.' }); return; }
      p.balance -= stake;
      p.insurance = stake;
      socket.emit('balance-update', { balance: p.balance });
    }
    game.insurance.pending.delete(p.num);
    broadcastState(room);
    if (game.insurance.pending.size === 0 && game.wake) game.wake();
  });

  // ---- Joueur : tirer / rester / doubler / separer -----------------------------------------------------
  socket.on('player-action', ({ action }) => {
    const game = room.game;
    const p = myPlayer();
    const turn = p && game.turns.get(p.num);
    if (!p || game.phase !== 'playing' || !turn) return;
    const hi = turn.hand;
    const hand = p.hands[hi];
    if (!hand || hand.done) return;
    if (!BJ.allowedActions(hand, p.hands.length, p.balance).includes(action)) {
      socket.emit('bet-refused', { message: 'Action impossible sur cette main.' });
      return;
    }
    applyAction(game, p, hi, action);
    socket.emit('balance-update', { balance: p.balance });
    broadcastState(room);
    if (turn.wake) turn.wake();
  });

  // ---- Joueur : sauvegarder solde + historique dans le salon et quitter -------------------------------
  socket.on('save-quit', () => {
    const game = room.game;
    const p = game.players[socket.data.playerNum];
    if (!p || p.removed) return;
    if (inLiveRound(p)) { socket.emit('bet-refused', { message: 'Attendez la fin de la manche pour sauvegarder et quitter.' }); return; }
    const record = {
      name: p.name,
      balance: p.balance + p.bet,           // une mise posee mais pas encore jouee est rendue
      history: (p.roundHistory || []).slice(0, 25)
    };
    ensureSalonDir(room.code);
    fs.appendFileSync(saveFileOf(room.code), JSON.stringify(record) + '\n');
    p.connected = false;
    socket.emit('quit-confirmed');
    broadcastState(room);
  });

  // ---- Maitre : recharger un joueur a sec ------------------------------------------
  socket.on('add-funds', ({ num, amount }) => {
    const game = room.game;
    const p = game.players[num];
    const amt = Number(amount);
    if (!p || p.removed || !Number.isFinite(amt) || amt <= 0) return;
    p.balance += amt;
    emitToPlayer(p, 'balance-update', { balance: p.balance });
    broadcastState(room);
  });

  // ---- Retrait definitif d'un joueur (exclusion par le maitre, ou depart volontaire) ----
  // La mise posee est remboursee, le solde et l'historique sont sauvegardes dans le salon
  // (rechargeables plus tard via "Charger solde"), et la place n'est plus proposee.
  // Impossible en pleine manche pour un joueur qui y participe (ses mises sont engagees).
  const inLiveRound = p => p.inRound && room.game.phase !== 'betting' && room.game.phase !== 'results';
  function removePlayer(p, reason) {
    p.balance += p.bet;
    p.bet = 0;
    try {
      ensureSalonDir(room.code);
      fs.appendFileSync(saveFileOf(room.code), JSON.stringify({
        name: p.name, balance: p.balance, history: (p.roundHistory || []).slice(0, 25)
      }) + '\n');
    } catch (e) { /* la sauvegarde du solde est facultative */ }
    p.removed = reason;
    p.connected = false;
    emitToPlayer(p, reason === 'excluded' ? 'excluded' : 'left-confirmed');
    p.socketId = null;
  }

  // ---- Maitre : renommer un joueur (nom valide cote serveur) ------------------------
  socket.on('rename-player', ({ num, name }) => {
    const game = room.game;
    const p = game.players[num];
    if (!p || p.removed) return;
    const clean = String(name || '').replace(/\s+/g, ' ').trim();
    if (!clean) { socket.emit('player-error', { message: 'Le nom ne peut pas etre vide.' }); return; }
    if (clean.length > 20) { socket.emit('player-error', { message: 'Nom trop long (20 caracteres maximum).' }); return; }
    const clash = Object.values(game.players).some(o => o !== p && !o.removed && o.name.toLowerCase() === clean.toLowerCase());
    if (clash) { socket.emit('player-error', { message: `Le nom "${clean}" est deja pris par un autre joueur.` }); return; }
    p.name = clean;
    emitToPlayer(p, 'name-update', { name: clean });
    socket.emit('player-renamed', { num, name: clean });
    broadcastState(room);
  });

  // ---- Maitre : exclure definitivement un joueur (confirmation faite cote page) ------
  socket.on('exclude-player', ({ num }) => {
    const game = room.game;
    const p = game.players[num];
    if (!p || p.removed) return;
    if (inLiveRound(p)) { socket.emit('player-error', { message: 'Attendez la fin de la manche en cours pour exclure ce joueur.' }); return; }
    removePlayer(p, 'excluded');
    socket.emit('player-excluded', { num, name: p.name });
    broadcastState(room);
  });

  // ---- Joueur : quitter definitivement la partie ----------------------------------------
  socket.on('leave-game', () => {
    const p = myPlayer();
    if (!p) return;
    if (inLiveRound(p)) { socket.emit('bet-refused', { message: 'Attendez la fin de la manche pour quitter la partie.' }); return; }
    removePlayer(p, 'left');
    broadcastState(room);
  });

  // ---- Maitre : distribuer les cartes -----------------------------------------------------
  socket.on('deal-request', () => {
    const game = room.game;
    if (!game.started || game.phase !== 'betting' || game.busy) return;
    if (!startRound(room)) socket.emit('deal-refused', { message: 'Aucun joueur n\'a encore mise : rien a distribuer.' });
  });

  // ---- Maitre : mode automatique (10, 20 ou 30 s pour miser) ------------------------------------
  socket.on('set-auto-mode', ({ enabled, interval }) => {
    const game = room.game;
    if (!game.started) return;
    game.autoMode = !!enabled;
    const iv = Number(interval);
    if ([10, 20, 30].includes(iv)) game.autoIntervalSec = iv;
    scheduleAutoDeal(room);
  });

  // ---- Maitre : ordre de jeu (tous en meme temps, ou chacun son tour) -------------------------
  socket.on('set-play-mode', ({ mode }) => {
    const game = room.game;
    if (!game.started || !['simultaneous', 'sequential'].includes(mode)) return;
    game.playMode = mode;          // s'applique a partir de la prochaine manche
    broadcastAutoState(room);
  });

  // ---- Maitre : temps de reflexion des joueurs ----------------------------------------------------
  socket.on('set-turn-time', ({ sec }) => {
    const game = room.game;
    const s = Number(sec);
    if (!game.started || !TURN_CHOICES.includes(s)) return;
    game.turnSec = s;
    broadcastAutoState(room);
  });

  socket.on('disconnect', () => {
    const p = room.game.players[socket.data.playerNum];
    if (p && p.socketId === socket.id) {
      p.connected = false;
      broadcastState(room);
    }
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log('\n  Casino Blackjack lance !');
    console.log(`  Accueil (creer ou rejoindre un salon) : http://localhost:${PORT}/`);
    console.log('');
  });
}
module.exports = { server, io, app };
