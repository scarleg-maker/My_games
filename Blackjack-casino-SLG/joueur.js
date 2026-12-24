(function () {
  const match = window.location.pathname.match(/\/joueur(\d+)(?:\.html)?\/?$/i);   // /CODE/joueurN
  const playerNum = match ? parseInt(match[1], 10) : null;
  const { money, signed, esc } = BJTable;

  const socket = Salon.connect();
  const el = (id) => document.getElementById(id);
  const table = BJTable.createTable(el('bj-table'), { meNum: playerNum });

  const tag = el('salon-tag');
  if (tag) tag.innerHTML = `Salon<b>${Salon.esc(Salon.code)}</b>`;
  Salon.recent.add(Salon.code, 'joueur');

  // ------------------------------------------------------------------ etat local
  let cfg = { chipValues: BJ.CHIP_VALUES, minBet: BJ.MIN_BET, maxBet: BJ.MAX_BET };
  let lastBet = 0;           // mise de la manche precedente (pour "Mise similaire")
  let lastState = null;
  let me = null;             // mon joueur dans le dernier etat recu
  let acting = false;        // une action vient d'etre envoyee : on attend la reponse du serveur
  let history = [];          // mes 25 dernieres manches (la plus recente en premier)

  // ------------------------------------------------------------------ petits utilitaires
  let toastTimer = null;
  function toast(msg) {
    const t = el('toast');
    t.textContent = msg; t.style.display = 'block';
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.style.display = 'none'), 3200);
  }
  const show = (id, on) => el(id).classList.toggle('hidden', !on);
  const parseCard = s => ({ r: s.slice(0, -1), s: s.slice(-1) });

  // anime une barre de temps de pleine largeur jusqu'a zero
  function armBar(fill, remainingMs, totalMs) {
    fill.style.transition = 'none';
    fill.style.transform = `scaleX(${Math.max(0, Math.min(1, remainingMs / totalMs))})`;
    void fill.offsetWidth;
    fill.style.transition = `transform ${remainingMs}ms linear`;
    fill.style.transform = 'scaleX(0)';
  }

  // ------------------------------------------------------------------ jetons
  const chipBar = el('chip-bar');
  function buildChips() {
    chipBar.innerHTML = cfg.chipValues.map(v => `<div class="chip" data-v="${v}" role="button" aria-label="Jeton de ${v} euros">${v}</div>`).join('');
  }
  buildChips();
  chipBar.addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (!c || c.classList.contains('off')) return;
    socket.emit('place-bet', { amount: parseInt(c.dataset.v, 10) });
  });
  el('clear-btn').addEventListener('click', () => socket.emit('clear-bet'));
  el('allin-btn').addEventListener('click', () => {
    if (confirm('All-in : miser tout votre solde ?')) socket.emit('all-in');
  });
  el('repeat-btn').addEventListener('click', () => socket.emit('repeat-last-bet'));

  // ------------------------------------------------------------------ actions de jeu
  document.querySelectorAll('.act').forEach(b => b.addEventListener('click', () => doAction(b.dataset.act)));
  function doAction(action) {
    const mt = lastState && me && lastState.turns.find(x => x.num === me.num);
    if (acting || !mt || !mt.actions.includes(action)) return;
    acting = true;
    document.querySelectorAll('.act').forEach(b => (b.disabled = true));
    socket.emit('player-action', { action });
  }
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /input|textarea|select/i.test((e.target.tagName || ''))) return;
    const map = { h: 'hit', s: 'stand', d: 'double', p: 'split' };
    const a = map[e.key.toLowerCase()];
    if (a && !el('dock-actions').classList.contains('hidden')) doAction(a);
  });

  el('ins-yes').addEventListener('click', () => { socket.emit('insurance', { take: true }); show('dock-insurance', false); });
  el('ins-no').addEventListener('click', () => { socket.emit('insurance', { take: false }); show('dock-insurance', false); });

  // ------------------------------------------------------------------ rendu de la zone de commande
  let timerKey = null, timerEndsAt = 0;   // minuteur affiche dans la zone de commande
  function renderDock(state) {
    const phase = state.phase;
    const myT = me && state.phase === 'playing' ? state.turns.find(x => x.num === me.num) : null;
    const myTurn = !!myT;
    const askIns = !!(me && phase === 'insurance' && state.insurance && state.insurance.pending.includes(me.num));
    const betting = phase === 'betting';

    show('dock-bet', betting);
    show('dock-insurance', askIns);
    show('dock-actions', myTurn);
    show('dock-wait', !betting && !askIns && !myTurn);
    if (!me) return;

    if (betting) {
      const bet = me.bet || 0;
      el('bet-line').innerHTML = bet > 0
        ? `Votre mise : <b>${money(bet)}</b> — le maitre distribue quand tout le monde est pret`
        : `Touchez un jeton pour miser (${cfg.minBet} € a ${cfg.maxBet} €)`;
      chipBar.querySelectorAll('.chip').forEach(c => {
        const v = parseInt(c.dataset.v, 10);
        c.classList.toggle('off', me.balance < v || bet + v > cfg.maxBet);
      });
      el('clear-btn').disabled = bet <= 0;
      const ab = el('allin-btn');
      ab.textContent = me.balance > 0 ? `🔥 All-in (${money(me.balance)})` : '🔥 All-in';
      ab.disabled = !(me.balance > 0);
      const rb = el('repeat-btn');
      rb.textContent = lastBet ? `🔁 Mise similaire (${money(lastBet)})` : '🔁 Mise similaire';
      rb.disabled = !lastBet || (me.balance + bet) < lastBet || bet === lastBet;
    }

    if (askIns) {
      el('ins-cost').textContent = money(me.hands[0].bet / 2);
      const k = 'ins' + state.__rx;
      if (timerKey !== k) { timerKey = k; timerEndsAt = Date.now() + state.insurance.remainingMs; armBar(el('ins-timer').querySelector('i'), state.insurance.remainingMs, state.insurance.totalMs); }
    }

    if (myTurn) {
      const t = myT;
      const multi = me.hands.length > 1;
      el('act-line').textContent = multi ? `A vous de jouer — main ${t.hand + 1} sur ${me.hands.length}` : 'A vous de jouer';
      document.querySelectorAll('.act').forEach(b => (b.disabled = acting || !t.actions.includes(b.dataset.act)));
      const k = `t${t.hand}|${state.__rx}`;
      if (timerKey !== k) { timerKey = k; timerEndsAt = Date.now() + t.remainingMs; armBar(el('act-timer').querySelector('i'), t.remainingMs, t.totalMs); }
    }
    if (!askIns && !myTurn) timerKey = null;

    if (!betting && !askIns && !myTurn) renderWait(state);
  }

  function renderWait(state) {
    const wt = el('wait-text'), nb = el('net-big'), ns = el('net-sub');
    nb.classList.add('hidden'); ns.classList.add('hidden'); wt.classList.remove('hidden');
    const phase = state.phase;
    const byNum = n => (state.players.find(p => p.num === n) || {}).name || '';
    if (phase === 'results' && me.roundNet !== null && me.roundNet !== undefined && me.inRound) {
      wt.classList.add('hidden');
      nb.classList.remove('hidden'); ns.classList.remove('hidden');
      nb.className = 'net-big ' + (me.roundNet > 0 ? 'pos' : me.roundNet < 0 ? 'neg' : 'zero');
      nb.textContent = me.roundNet === 0 ? 'Egalite' : signed(me.roundNet);
      ns.textContent = 'Prochaine manche dans quelques secondes';
      return;
    }
    if (!me.inRound && phase !== 'results') wt.textContent = 'Vous regardez cette manche — misez a la suivante';
    else if (phase === 'results') wt.textContent = state.notice || 'Manche terminee';
    else if (phase === 'dealing') wt.textContent = 'Distribution des cartes...';
    else if (phase === 'insurance') wt.textContent = 'Les autres joueurs decident de l\'assurance...';
    else if (phase === 'dealer') wt.textContent = state.notice || 'Le croupier joue';
    else if (phase === 'playing') {
      const ts = state.turns;
      if (me.hands.length && me.hands.every(h => h.done)) wt.textContent = 'Votre main est terminee — en attente des autres joueurs';
      else if (ts.length === 1) {
        const cur = ts[0].num;
        const ahead = state.players.filter(p => p.inRound && p.num >= cur && p.num < me.num && p.hands.some(h => !h.done)).length;
        wt.textContent = ahead > 0
          ? `Au tour de ${byNum(cur)} — vous jouez apres ${ahead} joueur${ahead > 1 ? 's' : ''}`
          : `Au tour de ${byNum(cur)} — patientez`;
      } else wt.textContent = ts.length ? 'Les autres joueurs jouent...' : 'Les joueurs jouent';
    }
    else wt.textContent = '';
  }

  // ------------------------------------------------------------------ panneaux lateraux
  function renderStats(st, shoe) {
    if (!st) return;
    const d = st.dealer, h = st.hands;
    const rows = [['17', d.pct17, d.t17, ''], ['18', d.pct18, d.t18, ''], ['19', d.pct19, d.t19, ''], ['20', d.pct20, d.t20, ''],
                  ['21', d.pct21, d.t21, ''], ['BJ', d.pctBlackjack, d.blackjack, 'bj'], ['Saute', d.pctBust, d.bust, 'bust']];
    el('stats-body').innerHTML = `
      <div class="hc-window">Sur les ${st.total} dernieres manches</div>
      <div class="hc-tag" style="margin-top:0;">Score final du croupier</div>
      ${rows.map(([lab, pct, n, cls]) => `<div class="bar-row ${cls}"><span>${lab}</span><div class="bar"><i style="width:${Math.min(100, pct * 2.5)}%"></i></div><b>${pct}% (${n})</b></div>`).join('')}
      <div class="hc-tag">Mains des joueurs</div>
      <div class="stat-line"><span>Gagnees</span><span>${h.winPct}% (${h.wins})</span></div>
      <div class="stat-line"><span>Perdues</span><span>${h.lossPct}% (${h.losses})</span></div>
      <div class="stat-line"><span>Egalites</span><span>${h.pushPct}% (${h.pushes})</span></div>
      <div class="stat-line"><span>Blackjacks</span><span>${h.blackjacks}</span></div>
      <div class="shoe-line"><span>Sabot</span><span>${shoe.left} / ${shoe.total} cartes</span></div>
      <div class="shoe-meter ${shoe.pct <= 30 ? 'low' : ''}"><i style="width:${shoe.pct}%"></i></div>`;
  }

  function histRowHTML(e) {
    const c = e.croupier || {};
    const ds = c.blackjack ? 'BJ' : c.bust ? `${c.total} (saute)` : c.total;
    const mine = (e.mains || []).map(m => {
      const v = BJ.handValue(m.cartes.map(parseCard)).total;
      return m.resultat === 'blackjack' ? 'BJ' : v > 21 ? 'S' : v;
    }).join(' / ');
    const net = e.net || 0;
    const cls = net > 0 ? 'pos' : net < 0 ? 'neg' : 'zero';
    return `<div class="hist-row"><span class="sc">Croupier <b>${ds}</b> · Moi <b>${mine}</b></span><span class="net ${cls}">${net === 0 ? '0' : signed(net)}</span></div>`;
  }
  function renderHistory() {
    el('hist-list').innerHTML = history.length ? history.map(histRowHTML).join('') : '<div class="hist-empty">Aucune manche jouee pour le moment.</div>';
  }

  // ------------------------------------------------------------------ rendu global
  function render(state) {
    lastState = state;
    state.__rx = state.__rx || Date.now();
    me = state.players.find(p => p.num === playerNum) || null;
    cfg.minBet = state.minBet || cfg.minBet;
    cfg.maxBet = state.maxBet || cfg.maxBet;
    acting = false;

    table.update(state);
    if (me) {
      el('player-name').textContent = me.name;
      el('balance-amount').textContent = money(me.balance);
      el('total-bet').textContent = money(me.totalBet);
      el('limits-line').textContent = `Mise : ${cfg.minBet} € minimum, ${cfg.maxBet} € maximum`;
      // solde epuise : seulement entre deux manches, sans mise posee
      el('bankrupt-overlay').classList.toggle('hidden', !(state.phase === 'betting' && me.balance <= 0 && me.bet === 0));
    }
    renderDock(state);
    renderStats(state.stats, state.shoe);
  }

  // ------------------------------------------------------------------ connexion
  function tryJoin() { if (playerNum) socket.emit('join-player', { num: playerNum }); }
  socket.on('connect', tryJoin);

  socket.on('join-error', () => {
    el('waiting-overlay').classList.remove('hidden');
    setTimeout(tryJoin, 3000);
  });

  // Salon introuvable (serveur redemarre, salon pas encore recree par le maitre...) :
  // on affiche une attente et on se reconnecte tout seul des que le salon reapparait.
  let noRoomTimer = null;
  socket.on('no-room', () => {
    el('waiting-overlay').classList.remove('hidden');
    el('waiting-text').textContent = `Le salon ${Salon.code} est introuvable pour le moment (le serveur a peut-etre redemarre). ` +
      `Reconnexion automatique des que le maitre du jeu le relance...`;
    clearInterval(noRoomTimer);
    noRoomTimer = setInterval(async () => {
      try {
        const info = await (await fetch(Salon.api(), { cache: 'no-store' })).json();
        if (info && info.exists) { clearInterval(noRoomTimer); socket.disconnect().connect(); }
      } catch (e) { /* serveur injoignable : on reessaie */ }
    }, 3000);
  });

  socket.on('joined', (d) => {
    el('waiting-overlay').classList.add('hidden');
    el('player-name').textContent = d.name;
    cfg = { chipValues: d.chipValues || cfg.chipValues, minBet: d.minBet, maxBet: d.maxBet };
    buildChips();
    lastBet = d.lastBet || 0;
    history = d.roundHistory || [];
    renderHistory();
    if (lastState) render(lastState);
  });

  socket.on('state-update', render);
  socket.on('bet-refused', (d) => { acting = false; toast(d.message || 'Action refusee.'); if (lastState) renderDock(lastState); });

  socket.on('your-result', (d) => {
    if (d.lastBet) lastBet = d.lastBet;
    if (d.entry) { history.unshift(d.entry); if (history.length > 25) history.length = 25; renderHistory(); }
    const anyBJ = d.hands.some(h => h.result === 'blackjack');
    const f = el('result-flash');
    el('flash-big').className = 'big ' + (d.net > 0 ? 'pos' : d.net < 0 ? 'neg' : 'zero');
    el('flash-big').textContent = d.net === 0 ? 'Egalite' : signed(d.net);
    el('flash-small').textContent = anyBJ ? 'Blackjack !' : d.insuranceWin > 0 ? 'Assurance payee' : d.net > 0 ? 'Bien joue' : d.net < 0 ? 'Perdu' : 'Mise rendue';
    f.classList.add('show');
    setTimeout(() => f.classList.remove('show'), 2200);
  });

  // ------------------------------------------------------------------ sauvegarde / depart
  function doSaveQuit() { socket.emit('save-quit'); }
  el('quit-btn').addEventListener('click', () => {
    if (confirm('Sauvegarder votre solde et quitter la partie ?')) doSaveQuit();
  });
  el('bankrupt-save-btn').addEventListener('click', doSaveQuit);
  el('leave-btn').addEventListener('click', () => {
    if (confirm('Quitter DEFINITIVEMENT la partie ?\nVotre mise non jouee est remboursee, votre solde est sauvegarde et votre place est liberee.')) {
      socket.emit('leave-game');
    }
  });
  function showRemoved(id) {
    el('bankrupt-overlay').classList.add('hidden');
    el('waiting-overlay').classList.add('hidden');
    el(id).classList.remove('hidden');
    socket.io.opts.reconnection = false;   // inutile de se reconnecter : la place n'existe plus
  }
  socket.on('excluded', () => showRemoved('excluded-overlay'));
  socket.on('left-confirmed', () => showRemoved('left-overlay'));
  socket.on('name-update', ({ name }) => { el('player-name').textContent = name; });
  socket.on('quit-confirmed', () => {
    el('bankrupt-overlay').classList.add('hidden');
    el('goodbye-overlay').classList.remove('hidden');
  });

  // ------------------------------------------------------------------ compte a rebours (mode automatique) et minuteurs
  const badge = el('auto-countdown-badge'), badgeValue = el('auto-countdown-value');
  let nextDealAt = null, autoMaxSec = 30;

  function tick() {
    // minuteurs de decision / assurance
    if (!el('dock-actions').classList.contains('hidden')) {
      const s = Math.max(0, Math.ceil((timerEndsAt - Date.now()) / 1000));
      el('act-sec').textContent = s + ' s';
      el('act-timer').classList.toggle('low', s <= 5);
    }
    if (!el('dock-insurance').classList.contains('hidden')) {
      const s = Math.max(0, Math.ceil((timerEndsAt - Date.now()) / 1000));
      el('ins-sec').textContent = s + ' s';
      el('ins-timer').classList.toggle('low', s <= 5);
    }
    // distribution automatique
    if (!nextDealAt) { badge.classList.add('hidden'); badge.classList.remove('warning'); return; }
    const remaining = Math.min(autoMaxSec, Math.max(0, Math.ceil((nextDealAt - Date.now()) / 1000)));
    badgeValue.textContent = remaining;
    badge.classList.remove('hidden');
    badge.classList.toggle('warning', remaining <= 7);
  }
  setInterval(tick, 250);

  socket.on('auto-state', (data) => {
    if (data.autoIntervalSec) autoMaxSec = data.autoIntervalSec;
    nextDealAt = (typeof data.remainingMs === 'number') ? Date.now() + data.remainingMs : (data.nextDealAt || null);
    tick();
  });
})();
