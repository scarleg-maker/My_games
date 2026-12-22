// Logique pure du blackjack (aucune dependance, aucun etat de salon) :
// sabot, valeur des mains, regles (doubler, separer), reglement, statistiques.
// Module partage : utilise par server.js (require) et servi tel quel au navigateur
// (/js/blackjack.js -> window.BJ) pour afficher les totaux avec les memes regles.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BJ = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  // ---------------------------------------------------------------------------
  // Constantes de la table
  // ---------------------------------------------------------------------------
  const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const SUITS = ['S', 'H', 'D', 'C'];             // pique, coeur, carreau, trefle
  const SUIT_SYMBOL = { S: '\u2660', H: '\u2665', D: '\u2666', C: '\u2663' };
  const DECKS = 6;                                 // sabot de 6 jeux (312 cartes)
  const CUT_RATIO = 0.75;                          // melange quand 75 % du sabot est passe
  const CHIP_VALUES = [1, 5, 10, 25, 50, 100];
  const MIN_BET = 1;
  const MAX_BET = 500;
  const MAX_HANDS = 4;                             // 3 separations maximum par joueur
  const BLACKJACK_PAYS = 1.5;                      // blackjack paye 3 contre 2
  const INSURANCE_PAYS = 2;                        // assurance payee 2 contre 1
  const DEALER_STANDS_ON = 17;                     // le croupier reste sur tous les 17

  // ---------------------------------------------------------------------------
  // Cartes et sabot
  // ---------------------------------------------------------------------------
  function cardValue(card) {
    if (card.r === 'A') return 11;
    if (card.r === 'K' || card.r === 'Q' || card.r === 'J') return 10;
    return parseInt(card.r, 10);
  }

  // Tirage aleatoire : crypto si disponible (Node et navigateurs recents), sinon Math.random
  function randInt(n) {
    try {
      if (typeof require === 'function') return require('crypto').randomInt(n);
    } catch (e) { /* on retombe sur Math.random */ }
    return Math.floor(Math.random() * n);
  }

  function newShoe(decks) {
    const shoe = [];
    for (let d = 0; d < (decks || DECKS); d++) {
      SUITS.forEach(s => RANKS.forEach(r => shoe.push({ r, s })));
    }
    for (let i = shoe.length - 1; i > 0; i--) {   // Fisher-Yates
      const j = randInt(i + 1);
      const t = shoe[i]; shoe[i] = shoe[j]; shoe[j] = t;
    }
    return shoe;
  }

  // ---------------------------------------------------------------------------
  // Valeur d'une main : { total, soft } ; soft = un as compte encore pour 11
  // ---------------------------------------------------------------------------
  function handValue(cards) {
    let total = 0, aces = 0;
    cards.forEach(c => {
      if (!c || c.hidden) return;
      total += cardValue(c);
      if (c.r === 'A') aces++;
    });
    while (total > 21 && aces > 0) { total -= 10; aces--; }
    return { total, soft: aces > 0 };
  }

  // Blackjack naturel : 2 cartes = 21, hors main issue d'une separation
  function isBlackjack(hand) {
    return hand.cards.length === 2 && !hand.fromSplit && handValue(hand.cards).total === 21;
  }
  const isBust = cards => handValue(cards).total > 21;

  // ---------------------------------------------------------------------------
  // Actions autorisees sur une main (le solde du joueur est passe en parametre)
  // ---------------------------------------------------------------------------
  function allowedActions(hand, handsCount, balance) {
    if (hand.done) return [];
    const acts = ['hit', 'stand'];
    const two = hand.cards.length === 2;
    if (two && !hand.splitAces && balance >= hand.bet) acts.push('double');
    if (two && !hand.splitAces && handsCount < MAX_HANDS && balance >= hand.bet &&
        cardValue(hand.cards[0]) === cardValue(hand.cards[1])) acts.push('split');
    return acts;
  }

  // ---------------------------------------------------------------------------
  // Reglement d'une main contre le croupier.
  //   dealer : { total, bust, blackjack }
  //   retour : { result: 'blackjack'|'win'|'push'|'lose', payout }  (payout = mise rendue incluse)
  // ---------------------------------------------------------------------------
  function settleHand(hand, dealer) {
    const v = handValue(hand.cards);
    const bet = hand.bet;
    if (v.total > 21) return { result: 'lose', payout: 0 };
    if (isBlackjack(hand)) {
      if (dealer.blackjack) return { result: 'push', payout: bet };
      return { result: 'blackjack', payout: bet + bet * BLACKJACK_PAYS };
    }
    if (dealer.blackjack) return { result: 'lose', payout: 0 };
    if (dealer.bust) return { result: 'win', payout: bet * 2 };
    if (v.total > dealer.total) return { result: 'win', payout: bet * 2 };
    if (v.total === dealer.total) return { result: 'push', payout: bet };
    return { result: 'lose', payout: 0 };
  }

  // Le croupier doit-il tirer ? (au moins une main encore "en jeu")
  function dealerMustPlay(players) {
    return players.some(p => p.hands.some(h => !isBust(h.cards) && !isBlackjack(h)));
  }
  const dealerShouldDraw = cards => handValue(cards).total < DEALER_STANDS_ON;

  const totalBetOf = p => (p.bet || 0) + (p.hands || []).reduce((a, h) => a + h.bet, 0) + (p.insurance || 0);

  // ---------------------------------------------------------------------------
  // Statistiques sur l'historique des manches (200 max, la plus recente en premier)
  //   entree : { total, bust, blackjack, wins, losses, pushes, blackjacks }
  // ---------------------------------------------------------------------------
  function computeStats(hist) {
    const total = hist.length;
    const t = { 17: 0, 18: 0, 19: 0, 20: 0, 21: 0 };
    let bust = 0, bj = 0, under17 = 0;
    let wins = 0, losses = 0, pushes = 0, blackjacks = 0;
    hist.forEach(h => {
      if (h.bust) bust++;
      else if (h.blackjack) bj++;
      else if (h.total >= 17) t[h.total]++;
      else under17++;
      wins += h.wins || 0; losses += h.losses || 0; pushes += h.pushes || 0; blackjacks += h.blackjacks || 0;
    });
    const pct = (n, d) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);
    const hands = wins + losses + pushes;           // les blackjacks sont comptes dans "wins"
    return {
      total,
      dealer: {
        t17: t[17], t18: t[18], t19: t[19], t20: t[20], t21: t[21], bust, blackjack: bj, other: under17,
        pct17: pct(t[17], total), pct18: pct(t[18], total), pct19: pct(t[19], total),
        pct20: pct(t[20], total), pct21: pct(t[21], total), pctBust: pct(bust, total), pctBlackjack: pct(bj, total)
      },
      hands: {
        total: hands, wins, losses, pushes, blackjacks,
        winPct: pct(wins, hands), lossPct: pct(losses, hands), pushPct: pct(pushes, hands)
      }
    };
  }

  return {
    RANKS, SUITS, SUIT_SYMBOL, DECKS, CUT_RATIO, CHIP_VALUES, MIN_BET, MAX_BET, MAX_HANDS,
    BLACKJACK_PAYS, INSURANCE_PAYS, DEALER_STANDS_ON,
    cardValue, newShoe, handValue, isBlackjack, isBust, allowedActions,
    settleHand, dealerMustPlay, dealerShouldDraw, totalBetOf, computeStats
  };
});
