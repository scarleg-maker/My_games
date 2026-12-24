// Affichage de la table de blackjack (croupier + sieges), partage par la page du maitre
// et l'ecran des joueurs. Le DOM est mis a jour "en place" : une carte deja affichee n'est
// jamais recreee, donc seules les cartes nouvelles s'animent.
(function (global) {
  const SYM = BJ.SUIT_SYMBOL;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // 25 -> "25 €", 12.5 -> "12,50 €"
  function money(n) {
    n = Math.round((Number(n) || 0) * 100) / 100;
    return (Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',')) + ' €';
  }
  const signed = n => (n > 0 ? '+' : n < 0 ? '\u2212' : '') + money(Math.abs(n));

  // ---- reconciliation d'une liste d'elements par cle (garde l'ordre, ne recree rien d'inutile) ----
  function sync(container, items, keyOf, create, update) {
    const existing = new Map();
    Array.from(container.children).forEach(ch => existing.set(ch.dataset.k, ch));
    const seen = new Set();
    items.forEach((it, i) => {
      const k = String(keyOf(it, i));
      let el = existing.get(k);
      if (!el) { el = create(it, i); el.dataset.k = k; }
      update(el, it, i);
      const at = container.children[i];
      if (at !== el) container.insertBefore(el, at || null);
      seen.add(k);
    });
    existing.forEach((el, k) => { if (!seen.has(k)) el.remove(); });
  }

  // ---- cartes ----
  const cardCode = c => (c.hidden ? 'back' : c.r + c.s);
  function faceHTML(c) {
    const s = SYM[c.s];
    return `<span class="cc tl"><b>${c.r}</b><i>${s}</i></span><span class="cc mid">${s}</span><span class="cc br"><b>${c.r}</b><i>${s}</i></span>`;
  }
  function updateCard(el, c) {
    const code = cardCode(c);
    if (el.dataset.code === code) return;
    const wasBack = el.dataset.code === 'back';
    el.dataset.code = code;
    el.className = 'pcard ' + (c.hidden ? 'back' : (c.s === 'H' || c.s === 'D' ? 'red' : 'black'));
    el.innerHTML = c.hidden ? '<span class="back-pattern"></span>' : faceHTML(c);
    el.classList.add(wasBack && !c.hidden ? 'flip' : 'deal');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('deal', 'flip'), 650);
  }
  const syncCards = (box, cards) => sync(box, cards, (c, i) => i, () => document.createElement('div'), updateCard);

  // total affiche : "7 / 17" pour une main souple encore ouverte
  function totalText(cards, done) {
    const v = BJ.handValue(cards);
    if (v.soft && v.total < 21 && !done) return `${v.total - 10} / ${v.total}`;
    return String(v.total);
  }

  function phaseText(state) {
    const byNum = n => (state.players.find(p => p.num === n) || {}).name || '';
    switch (state.phase) {
      case 'betting': return state.players.some(p => p.bet > 0) ? 'Les mises sont ouvertes' : 'Placez vos mises';
      case 'dealing': return 'Distribution des cartes...';
      case 'insurance': return 'Assurance ? Le croupier montre un as';
      case 'playing': return state.turns.length > 1 ? 'Les joueurs jouent en meme temps' : state.turns.length === 1 ? `Au tour de ${byNum(state.turns[0].num)}` : '';
      case 'dealer': return 'Le croupier joue';
      default: return '';
    }
  }

  // ---------------------------------------------------------------------------
  // createTable(root, { meNum, density })
  //   meNum   : numero du joueur local (ecran joueur) -> son siege est mis en avant
  //   density : true sur la page maitre -> taille des cartes selon le nombre de joueurs
  // ---------------------------------------------------------------------------
  function createTable(root, opts) {
    opts = opts || {};
    root.classList.add('bj-table');
    if (opts.meNum) root.classList.add('player-view');
    root.innerHTML = `
      <div class="dealer-zone">
        <div class="zone-label">Croupier <span class="total-badge empty" data-r="dealer-total">0</span></div>
        <div class="hand-cards" data-r="dealer-cards"></div>
      </div>
      <div class="table-notice" data-r="notice"></div>
      <div class="table-rules">Blackjack paie 3 pour 2 &middot; Le croupier reste sur tous les 17</div>
      <div class="seats" data-r="seats"></div>`;
    const q = n => root.querySelector(`[data-r="${n}"]`);
    const dealerCards = q('dealer-cards'), dealerTotal = q('dealer-total'), noticeEl = q('notice'), seatsEl = q('seats');
    let lastState = null;

    // ---- siege ----
    function createSeat(p) {
      const el = document.createElement('div');
      el.className = 'seat';
      el.innerHTML = `
        <div class="seat-head"><span class="dot"></span><span class="seat-name"></span><span class="seat-balance"></span></div>
        <div class="turn-bar"><i></i></div>
        <div class="seat-hands"></div>
        <div class="seat-bet"></div>`;
      return el;
    }
    function createHand() {
      const el = document.createElement('div');
      el.className = 'hand';
      el.innerHTML = `<div class="hand-cards"></div><div class="hand-meta"><span class="total-badge">0</span><span class="hand-bet"></span><span class="result-badge" hidden></span></div>`;
      return el;
    }

    function updateHand(el, h, hi, p, state) {
      const v = BJ.handValue(h.cards);
      const bust = v.total > 21;
      const bj = BJ.isBlackjack(h);
      const myT = state.turns.find(x => x.num === p.num);
      const active = state.phase === 'playing' && !!myT && myT.hand === hi;
      el.classList.toggle('active', !!active);
      syncCards(el.querySelector('.hand-cards'), h.cards);
      const tb = el.querySelector('.total-badge');
      tb.textContent = h.cards.length ? (bj ? 'BJ' : totalText(h.cards, h.done)) : '';
      tb.classList.toggle('empty', !h.cards.length);
      tb.classList.toggle('bust', bust);
      tb.classList.toggle('bj', bj);
      el.querySelector('.hand-bet').textContent = money(h.bet);
      const rb = el.querySelector('.result-badge');
      let label = '', cls = '';
      if (h.result) {
        const net = h.payout - h.bet;
        if (h.result === 'blackjack') { label = `Blackjack ${signed(net)}`; cls = 'blackjack'; }
        else if (h.result === 'win') { label = `Gagne ${signed(net)}`; cls = 'win'; }
        else if (h.result === 'push') { label = 'Egalite'; cls = 'push'; }
        else { label = bust ? 'Saute' : `Perdu ${signed(-h.bet)}`; cls = 'lose'; }
      } else if (bust) { label = 'Saute'; cls = 'bust'; }
      else if (h.doubled) { label = 'Double'; cls = 'push'; }
      rb.hidden = !label;
      if (rb.textContent !== label) { rb.textContent = label; rb.className = 'result-badge ' + cls; }
    }

    function updateSeat(el, p, state) {
      const inBetting = state.phase === 'betting';
      el.classList.toggle('me', p.num === opts.meNum);
      const turn = state.phase === 'playing' ? state.turns.find(x => x.num === p.num) : null;
      el.classList.toggle('turn', !!turn);
      el.classList.toggle('out', !inBetting && !p.inRound);
      el.querySelector('.dot').classList.toggle('on', !!p.connected);
      el.querySelector('.seat-name').textContent = p.name;
      el.querySelector('.seat-balance').textContent = money(p.balance);
      sync(el.querySelector('.seat-hands'), p.hands, (h, i) => i, createHand, (hel, h, hi) => updateHand(hel, h, hi, p, state));

      // zone du bas : mise posee, assurance, gain net de la manche
      const bet = el.querySelector('.seat-bet');
      let html = '';
      if (inBetting) {
        html = p.bet > 0 ? `<span class="bet-stack">${money(p.bet)}</span>` : '<span>Mise...</span>';
      } else if (state.phase === 'insurance' && state.insurance && state.insurance.pending.includes(p.num)) {
        html = '<span class="seat-tag ask">Assurance ?</span>';
      } else if (state.phase === 'results' && p.roundNet !== null && p.roundNet !== undefined) {
        const cls = p.roundNet > 0 ? 'pos' : p.roundNet < 0 ? 'neg' : 'zero';
        html = `<span class="seat-net ${cls}">${p.roundNet === 0 ? '0 €' : signed(p.roundNet)}</span>`;
      } else if (!p.inRound) {
        html = '<span>Observe</span>';
      } else if (p.insurance > 0) {
        html = `<span class="seat-tag">Assure ${money(p.insurance)}</span>`;
      }
      if (bet._html !== html) { bet.innerHTML = html; bet._html = html; }

      // minuteur de decision
      const bar = el.querySelector('.turn-bar'), fill = bar.firstElementChild;
      if (turn) {
        const t = turn;
        const key = `${t.hand}|${t.totalMs}|${state.__rx}`;
        if (bar._key !== key) {
          bar._key = key;
          bar._endsAt = Date.now() + t.remainingMs;
          bar._total = t.totalMs;
          fill.style.transition = 'none';
          fill.style.transform = `scaleX(${Math.max(0, Math.min(1, t.remainingMs / t.totalMs))})`;
          void fill.offsetWidth;
          fill.style.transition = `transform ${t.remainingMs}ms linear`;
          fill.style.transform = 'scaleX(0)';
        }
        bar.classList.toggle('low', t.remainingMs < 6000);
      } else if (bar._key) {
        bar._key = null;
        fill.style.transition = 'none';
        fill.style.transform = 'scaleX(1)';
      }
    }

    function update(state) {
      lastState = state;
      state.__rx = state.__rx || Date.now();
      syncCards(dealerCards, state.dealer.cards);
      const vis = state.dealer.cards.filter(c => !c.hidden);
      const dv = BJ.handValue(vis);
      const hole = state.dealer.cards.some(c => c.hidden);
      dealerTotal.classList.toggle('empty', vis.length === 0);
      dealerTotal.classList.toggle('bust', dv.total > 21);
      const dbj = !hole && vis.length === 2 && dv.total === 21;
      dealerTotal.classList.toggle('bj', dbj);
      dealerTotal.textContent = dbj ? 'BJ' : (vis.length ? String(dv.total) : '');

      const txt = state.notice && state.phase !== 'betting' ? state.notice : phaseText(state);
      noticeEl.textContent = txt;
      noticeEl.classList.toggle('idle', state.phase === 'betting');

      if (opts.density) {
        const n = state.players.length;
        const d = n <= 3 ? 'l' : n <= 6 ? 'm' : n <= 12 ? 's' : 'xs';
        ['l', 'm', 's', 'xs'].forEach(x => root.classList.toggle('density-' + x, x === d));
      }
      sync(seatsEl, state.players, p => p.num, createSeat, (el, p) => updateSeat(el, p, state));
    }

    return { update, get state() { return lastState; } };
  }

  global.BJTable = { createTable, money, signed, esc, sync, totalText };
})(window);
