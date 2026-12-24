(function () {
  const socket = Salon.connect();

  const setupScreen = document.getElementById('setup-screen');
  const dashboardScreen = document.getElementById('dashboard-screen');
  const playerCountInput = document.getElementById('player-count');
  const generateBtn = document.getElementById('generate-rows-btn');
  const playersForm = document.getElementById('players-form');
  const startBtn = document.getElementById('start-game-btn');
  const dealBtn = document.getElementById('deal-btn');
  const statusLine = document.getElementById('status-line');
  const turnTimeSelect = document.getElementById('turn-time-select');
  const playModeSelect = document.getElementById('play-mode-select');
  const shoeText = document.getElementById('shoe-text');
  const shoeMeter = document.getElementById('shoe-meter');
  const playersTbody = document.getElementById('players-tbody');
  const linksBox = document.getElementById('links-box');
  const historyStrip = document.getElementById('history-strip');
  const autoModeCheckbox = document.getElementById('auto-mode-checkbox');
  const autoIntervalSelect = document.getElementById('auto-interval-select');
  const autoCountdown = document.getElementById('auto-countdown');
  const autoCountdownValue = document.getElementById('auto-countdown-value');
  const hcWindow = document.getElementById('hc-window');
  const table = BJTable.createTable(document.getElementById('bj-table'), { density: true });
  const serverIpBadge = document.getElementById('server-ip-badge');
  const noRoomBanner = document.getElementById('noroom-banner');
  const noRoomText = document.getElementById('noroom-text');
  const recreateBtn = document.getElementById('recreate-btn');
  const resumeScreen = document.getElementById('resume-screen');
  const partiesList = document.getElementById('parties-list');
  const soldesScreen = document.getElementById('soldes-screen');
  const soldesList = document.getElementById('soldes-list');
  const saveLabelInput = document.getElementById('save-label-input');
  const saveGameBtn = document.getElementById('save-game-btn');
  const saveGameHint = document.getElementById('save-game-hint');
  const addPlayerNameInput = document.getElementById('add-player-name');
  const addPlayerBalanceInput = document.getElementById('add-player-balance');
  const addPlayerLoadBtn = document.getElementById('add-player-load-btn');
  const addPlayerBtn = document.getElementById('add-player-btn');
  const addPlayerHint = document.getElementById('add-player-hint');
  let pendingAddPlayerHistory = [];

  // -------- Invitation du salon : code, lien /CODE/rejoindre et QR code --------
  // Les liens et le QR code utilisent l'adresse de la page courante (ex. http://localhost:7777).
  let knownPlayerCount = 0;
  const inviteOrigin = () => window.location.origin;

  function renderInvite() {
    const url = `${inviteOrigin()}/${Salon.code}/rejoindre`;
    serverIpBadge.innerHTML = `
      <div class="invite">
        <div class="qr" id="qr"></div>
        <div class="invite-text">
          <div class="invite-code">Salon <b>${Salon.esc(Salon.code)}</b></div>
          <div class="invite-help">Les joueurs scannent le QR code, ouvrent ce lien, ou tapent le code sur la page d'accueil :</div>
          <div class="invite-url"><code>${Salon.esc(url)}</code> <button class="copy-ip-btn" id="copy-invite-btn">copier</button></div>
          <a class="invite-home" href="/">Changer de salon</a>
        </div>
      </div>`;
    Salon.drawQR(document.getElementById('qr'), url);
    const copyBtn = document.getElementById('copy-invite-btn');
    copyBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(url);
      copyBtn.textContent = 'copie !';
      setTimeout(() => (copyBtn.textContent = 'copier'), 1200);
    });
  }
  renderInvite();
  Salon.recent.add(Salon.code, 'maitre');

  // -------- resume a previously saved full game --------
  function fmtDate(iso) {
    if (!iso) return '';
    try { return new Date(iso).toLocaleString('fr-FR'); } catch (e) { return iso; }
  }

  async function loadPartiesList() {
    try {
      const r = await fetch(Salon.api('/parties'));
      const data = await r.json();
      const parties = data.parties || [];
      if (parties.length === 0) {
        resumeScreen.classList.add('hidden');
        return;
      }
      resumeScreen.classList.remove('hidden');
      partiesList.innerHTML = '';
      parties.forEach(p => {
        const item = document.createElement('div');
        item.className = 'party-item';
        item.innerHTML = `
          <div class="party-info">
            <div class="party-label">${Salon.esc(p.label)}</div>
            <div class="party-meta">${fmtDate(p.savedAt)} — ${p.playerCount} joueur(s), ${p.drawCount} tirage(s) memorise(s)</div>
          </div>
          <div class="btn-group">
            <button class="btn-outline load-btn">Charger</button>
            <button class="btn-danger delete-btn">Supprimer</button>
          </div>
        `;
        item.querySelector('.load-btn').addEventListener('click', () => {
          socket.emit('load-game', { filename: p.filename });
        });
        item.querySelector('.delete-btn').addEventListener('click', async () => {
          if (!confirm(`Supprimer definitivement la sauvegarde "${p.label}" ?`)) return;
          try {
            await fetch(Salon.api('/parties/' + encodeURIComponent(p.filename)), { method: 'DELETE' });
            loadPartiesList();
          } catch (e) { alert('Erreur lors de la suppression.'); }
        });
        partiesList.appendChild(item);
      });
    } catch (e) {
      console.error('Impossible de recuperer /api/parties', e);
    }
  }
  loadPartiesList();

  async function loadSoldesList() {
    try {
      const r = await fetch(Salon.api('/soldes'));
      const data = await r.json();
      const soldes = data.soldes || [];
      if (soldes.length === 0) {
        soldesScreen.classList.add('hidden');
        return;
      }
      soldesScreen.classList.remove('hidden');
      soldesList.innerHTML = '';
      soldes.forEach(s => {
        const item = document.createElement('div');
        item.className = 'party-item';
        item.innerHTML = `
          <div class="party-info">
            <div class="party-label">${Salon.esc(s.name)}</div>
            <div class="party-meta">${s.balance.toFixed(2)} € — ${s.historyCount} partie(s) en memoire</div>
          </div>
          <button class="btn-danger delete-solde-btn">Supprimer</button>
        `;
        item.querySelector('.delete-solde-btn').addEventListener('click', async () => {
          if (!confirm(`Supprimer definitivement le solde sauvegarde de "${s.name}" ?`)) return;
          try {
            await fetch(Salon.api('/solde/' + encodeURIComponent(s.name)), { method: 'DELETE' });
            loadSoldesList();
          } catch (e) { alert('Erreur lors de la suppression.'); }
        });
        soldesList.appendChild(item);
      });
    } catch (e) {
      console.error('Impossible de recuperer /api/soldes', e);
    }
  }
  loadSoldesList();

  saveGameBtn.addEventListener('click', () => {
    socket.emit('save-game', { label: saveLabelInput.value });
  });

  socket.on('game-saved', ({ label }) => {
    saveGameHint.textContent = `Partie sauvegardee : "${label}"`;
    saveLabelInput.value = '';
    setTimeout(() => (saveGameHint.textContent = ''), 4000);
    loadPartiesList();
  });

  socket.on('game-save-error', (d) => alert(d.message || 'Erreur lors de la sauvegarde.'));
  socket.on('load-game-error', (d) => alert(d.message || 'Erreur lors du chargement de la sauvegarde.'));


  // Pastille d'historique : score final du croupier (BJ = blackjack, S = saute)
  function dealerChip(h) {
    const chip = document.createElement('div');
    chip.className = 'history-chip sm ' + (h.blackjack ? 'c-gold' : h.bust ? 'c-green' : 'c-black');
    chip.textContent = h.blackjack ? 'BJ' : h.bust ? 'S' : h.total;
    chip.title = h.blackjack ? 'Blackjack du croupier' : h.bust ? `Le croupier saute (${h.total})` : `Le croupier fait ${h.total}`;
    return chip;
  }

  function renderStats(st, shoe) {
    if (shoe) {
      shoeText.textContent = `${shoe.left} / ${shoe.total} cartes`;
      shoeMeter.firstElementChild.style.width = shoe.pct + '%';
      shoeMeter.classList.toggle('low', shoe.pct <= 30);
    }
    if (!st) return;
    hcWindow.textContent = `Sur les ${st.total} dernieres manches`;
    const d = st.dealer;
    const rows = [['17', d.pct17, d.t17, ''], ['18', d.pct18, d.t18, ''], ['19', d.pct19, d.t19, ''], ['20', d.pct20, d.t20, ''],
                  ['21', d.pct21, d.t21, ''], ['BJ', d.pctBlackjack, d.blackjack, 'bj'], ['Saute', d.pctBust, d.bust, 'bust']];
    document.getElementById('dealer-bars').innerHTML = rows.map(([lab, pct, n, cls]) =>
      `<div class="bar-row ${cls}"><span>${lab}</span><div class="bar"><i style="width:${Math.min(100, pct * 2.5)}%"></i></div><b>${pct}% (${n})</b></div>`).join('');
    const h = st.hands;
    document.getElementById('stat-win').textContent = `${h.winPct}% (${h.wins})`;
    document.getElementById('stat-lose').textContent = `${h.lossPct}% (${h.losses})`;
    document.getElementById('stat-push').textContent = `${h.pushPct}% (${h.pushes})`;
    document.getElementById('stat-bj').textContent = String(h.blackjacks);
  }

  function buildRows(n) {
    // conserve les noms / soldes / historiques deja saisis quand on regenere la liste
    const kept = [...playersForm.querySelectorAll('.setup-row')].map(r => ({
      name: r.querySelector('.p-name').value,
      balance: r.querySelector('.p-balance').value,
      history: r.dataset.history || '[]',
      hint: (r.querySelector('.load-hint') || {}).textContent || ''
    }));
    playersForm.innerHTML = '';
    for (let i = 1; i <= n; i++) {
      const row = document.createElement('div');
      row.className = 'setup-row';
      row.innerHTML = `
        <div class="num-badge">${i}</div>
        <input type="text" placeholder="Nom du joueur ${i}" class="p-name" value="Joueur ${i}">
        <input type="number" placeholder="Mise de depart" class="p-balance" value="100" min="0">
        <button type="button" class="btn-outline p-load">Charger solde</button>
      `;
      playersForm.appendChild(row);

      row.dataset.history = '[]';
      let hint = row.querySelector('.load-hint');
      if (!hint) {
        hint = document.createElement('div');
        hint.className = 'load-hint';
        row.appendChild(hint);
      }
      const k = kept[i - 1];
      if (k) {
        row.querySelector('.p-name').value = k.name;
        row.querySelector('.p-balance').value = k.balance;
        row.dataset.history = k.history;
        hint.textContent = k.hint;
      }

      row.querySelector('.p-load').addEventListener('click', async () => {
        const name = row.querySelector('.p-name').value.trim();
        if (!name) return;
        try {
          const r = await fetch(Salon.api('/solde/' + encodeURIComponent(name)));
          const data = await r.json();
          if (data.found) {
            row.querySelector('.p-balance').value = data.balance;
            row.dataset.history = JSON.stringify(data.history || []);
            hint.textContent = `Solde et historique charges (${(data.history || []).length} partie(s) precedentes).`;
          } else {
            row.dataset.history = '[]';
            hint.textContent = '';
            alert(`Aucun solde sauvegarde trouve pour "${name}".`);
          }
        } catch (e) { console.error(e); }
      });
    }
  }

  generateBtn.addEventListener('click', () => {
    const n = Math.max(1, Math.min(30, parseInt(playerCountInput.value, 10) || 1));
    buildRows(n);
  });
  buildRows(parseInt(playerCountInput.value, 10) || 2);

  startBtn.addEventListener('click', () => {
    const rows = [...document.querySelectorAll('.setup-row')];
    const players = rows.map((row, i) => {
      let history = [];
      try { history = JSON.parse(row.dataset.history || '[]'); } catch (e) { history = []; }
      return {
        name: row.querySelector('.p-name').value.trim() || `Joueur ${i + 1}`,
        balance: Math.max(0, parseFloat(row.querySelector('.p-balance').value) || 0),
        history
      };
    });
    if (players.length === 0) return;
    socket.emit('create-game', { players });
  });

  let lastLinksKey = '';
  function renderLinks(nums) {
    const key = nums.join(',');
    if (key === lastLinksKey) return;
    lastLinksKey = key;
    linksBox.innerHTML = '';
    const origin = inviteOrigin();
    for (const i of nums) {
      const url = `${origin}/${Salon.code}/joueur${i}`;
      const item = document.createElement('div');
      item.className = 'link-item';
      item.innerHTML = `<a href="${url}" target="_blank">Ecran Joueur ${i}</a><button data-url="${url}">copier</button>`;
      item.querySelector('button').addEventListener('click', (e) => {
        navigator.clipboard?.writeText(e.target.dataset.url);
        e.target.textContent = 'copie !';
        setTimeout(() => (e.target.textContent = 'copier'), 1200);
      });
      linksBox.appendChild(item);
    }
  }

  let dashboardShown = false;
  function showDashboard(nums) {
    dashboardShown = true;
    setupScreen.style.display = 'none';
    resumeScreen.classList.add('hidden');
    soldesScreen.classList.add('hidden');
    dashboardScreen.style.display = 'block';
    lastLinksKey = ''; // reconstruit toujours les liens
    renderLinks(nums);
  }
  function showSetup() {
    dashboardShown = false;
    dashboardScreen.style.display = 'none';
    setupScreen.style.display = '';
    loadPartiesList();
    loadSoldesList();
  }

  socket.on('game-created', ({ count }) => showDashboard(Array.from({ length: count }, (_, i) => i + 1)));

  socket.on('player-added', ({ num, name }) => {
    addPlayerHint.textContent = `${name} a rejoint la table (Joueur ${num}).`;
    addPlayerNameInput.value = '';
    setTimeout(() => (addPlayerHint.textContent = ''), 4000);
  });

  socket.on('add-player-error', (d) => alert(d.message || 'Erreur lors de l\'ajout du joueur.'));

  addPlayerLoadBtn.addEventListener('click', async () => {
    const name = addPlayerNameInput.value.trim();
    if (!name) return;
    try {
      const r = await fetch(Salon.api('/solde/' + encodeURIComponent(name)));
      const data = await r.json();
      if (data.found) {
        addPlayerBalanceInput.value = data.balance;
        pendingAddPlayerHistory = data.history || [];
        addPlayerHint.textContent = `Solde et historique charges (${(data.history || []).length} partie(s) precedentes).`;
      } else {
        pendingAddPlayerHistory = [];
        addPlayerHint.textContent = '';
        alert(`Aucun solde sauvegarde trouve pour "${name}".`);
      }
    } catch (e) { console.error(e); }
  });

  addPlayerBtn.addEventListener('click', () => {
    const name = addPlayerNameInput.value.trim();
    if (!name) { alert('Indiquez un nom pour le nouveau joueur.'); return; }
    const balance = Math.max(0, parseFloat(addPlayerBalanceInput.value) || 0);
    socket.emit('add-player', { name, balance, history: pendingAddPlayerHistory });
    pendingAddPlayerHistory = [];
  });

  // -------- renommer / exclure un joueur (avec validation) --------
  // L'etat est rediffuse a chaque mise : on garde l'edition en cours dans ces variables.
  let editing = null;          // { num, value }
  let confirmExclude = null;   // num du joueur dont l'exclusion attend confirmation
  const nameCell = (p, bankrupt) => {
    if (editing && editing.num === p.num) {
      return `<span class="name-edit"><input type="text" class="rename-input" data-num="${p.num}" maxlength="20" value="${Salon.esc(editing.value)}">
        <button class="mini-btn ok" data-act="rename-ok" data-num="${p.num}" title="Valider">✔</button>
        <button class="mini-btn" data-act="rename-cancel" data-num="${p.num}" title="Annuler">✖</button></span>`;
    }
    return `${Salon.esc(p.name)}${bankrupt ? ' ⚠️' : ''} <button class="mini-btn" data-act="rename" data-num="${p.num}" title="Modifier le nom">✏️</button>`;
  };
  const excludeCell = (p) => confirmExclude === p.num
    ? `<span class="exclude-confirm">Exclure ${Salon.esc(p.name)} ?
         <button class="mini-btn danger" data-act="exclude-yes" data-num="${p.num}">Confirmer</button>
         <button class="mini-btn" data-act="exclude-no" data-num="${p.num}">Annuler</button></span>`
    : `<button class="mini-btn danger" data-act="exclude" data-num="${p.num}">Exclure</button>`;

  function submitRename(num) {
    const inp = playersTbody.querySelector(`.rename-input[data-num="${num}"]`);
    const value = (inp ? inp.value : editing && editing.value || '').trim();
    if (!value) { alert('Le nom ne peut pas etre vide.'); return; }
    socket.emit('rename-player', { num, name: value });
  }
  playersTbody.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const num = parseInt(b.dataset.num, 10);
    const cur = lastState && lastState.players.find(p => p.num === num);
    const name = cur ? cur.name : '';
    switch (b.dataset.act) {
      case 'rename': editing = { num, value: name }; confirmExclude = null; refreshRows(); break;
      case 'rename-cancel': editing = null; refreshRows(); break;
      case 'rename-ok': submitRename(num); break;
      case 'exclude': confirmExclude = num; editing = null; refreshRows(); break;
      case 'exclude-no': confirmExclude = null; refreshRows(); break;
      case 'exclude-yes': confirmExclude = null; socket.emit('exclude-player', { num }); break;
    }
  });
  playersTbody.addEventListener('input', (e) => {
    if (e.target.classList.contains('rename-input') && editing) editing.value = e.target.value;
  });
  playersTbody.addEventListener('keydown', (e) => {
    if (!e.target.classList.contains('rename-input')) return;
    const num = parseInt(e.target.dataset.num, 10);
    if (e.key === 'Enter') submitRename(num);
    if (e.key === 'Escape') { editing = null; refreshRows(); }
  });
  let lastState = null;
  function refreshRows() { if (lastState) onState(lastState); }
  socket.on('player-renamed', ({ num }) => { if (editing && editing.num === num) editing = null; refreshRows(); });
  socket.on('player-excluded', ({ name }) => {
    addPlayerHint.textContent = `${name} a ete exclu(e) de la partie.`;
    setTimeout(() => (addPlayerHint.textContent = ''), 4000);
  });
  socket.on('player-error', (d) => alert(d.message || 'Action impossible.'));

  function onState(state) {
    lastState = state;
    if (editing && !state.players.some(p => p.num === editing.num)) editing = null;
    if (confirmExclude && !state.players.some(p => p.num === confirmExclude)) confirmExclude = null;
    noRoomBanner.classList.add('hidden');
    knownPlayerCount = state.players.length;
    // la page suit l'etat reel du salon : partie en cours -> tableau de bord, sinon configuration
    if (state.started && !dashboardShown) showDashboard(state.players.map(p => p.num));
    else if (!state.started && dashboardShown) showSetup();
    renderLinks(state.players.map(p => p.num));
    // l'etat est rediffuse a chaque mise : on garde la saisie et le focus des champs "Recharger"
    const rechargeDraft = {};
    playersTbody.querySelectorAll('.recharge-input').forEach(inp => { rechargeDraft[inp.dataset.num] = inp.value; });
    const active = document.activeElement;
    const focusNum = active && active.classList && active.classList.contains('recharge-input') ? active.dataset.num : null;
    const selStart = focusNum ? active.selectionStart : null, selEnd = focusNum ? active.selectionEnd : null;
    playersTbody.innerHTML = '';
    state.players.forEach(p => {
      const isBankrupt = p.balance <= 0 && p.totalBet === 0;
      const tr = document.createElement('tr');
      if (isBankrupt) tr.className = 'bankrupt';
      tr.innerHTML = `
        <td><span class="dot ${p.connected ? 'on' : 'off'}"></span></td>
        <td>${nameCell(p, isBankrupt)}</td>
        <td>${p.balance.toFixed(2)} €</td>
        <td>${p.totalBet.toFixed(2)} €</td>
        <td>
          <div class="recharge-cell">
            <input type="number" class="recharge-input" min="1" value="${rechargeDraft[p.num] !== undefined ? rechargeDraft[p.num] : 50}" data-num="${p.num}">
            <button class="recharge-btn" data-num="${p.num}">+ Ajouter</button>
          </div>
          <div class="exclude-cell">${excludeCell(p)}</div>
        </td>
      `;
      playersTbody.appendChild(tr);
    });

    if (editing && !focusNum) {
      const ri = playersTbody.querySelector(`.rename-input[data-num="${editing.num}"]`);
      if (ri) { ri.focus(); ri.setSelectionRange(ri.value.length, ri.value.length); }
    }
    if (focusNum) {
      const inp = playersTbody.querySelector(`.recharge-input[data-num="${focusNum}"]`);
      if (inp) { inp.focus(); try { inp.setSelectionRange(selStart, selEnd); } catch (e) {} }
    }

    playersTbody.querySelectorAll('.recharge-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const num = parseInt(btn.dataset.num, 10);
        const input = playersTbody.querySelector(`.recharge-input[data-num="${num}"]`);
        const amount = parseFloat(input.value);
        if (!amount || amount <= 0) return;
        socket.emit('add-funds', { num, amount });
        input.value = 50;
      });
    });

    historyStrip.innerHTML = '';
    state.history.forEach(h => historyStrip.appendChild(dealerChip(h)));

    renderStats(state.stats, state.shoe);
    table.update(state);
    document.getElementById('limits').textContent = `${state.minBet} € / ${state.maxBet} €`;

    // bouton et message d'etat selon la phase de la manche
    const anyBet = state.players.some(p => p.bet > 0);
    const labels = {
      betting: anyBet ? 'Mises ouvertes — vous pouvez distribuer' : 'En attente des mises des joueurs',
      dealing: 'Distribution en cours...',
      insurance: 'Assurance : les joueurs decident',
      playing: 'Les joueurs jouent leur main',
      dealer: 'Le croupier joue',
      results: 'Resultats de la manche'
    };
    statusLine.textContent = labels[state.phase] || '';
    dealBtn.disabled = !(state.phase === 'betting' && anyBet);
  }
  socket.on('state-update', onState);

  // -------- distribution --------
  dealBtn.addEventListener('click', () => {
    dealBtn.disabled = true;
    socket.emit('deal-request');
  });
  socket.on('deal-refused', (d) => { alert(d.message || 'Distribution impossible.'); });

  // -------- mode automatique --------
  function sendAutoMode() {
    socket.emit('set-auto-mode', {
      enabled: autoModeCheckbox.checked,
      interval: parseInt(autoIntervalSelect.value, 10)
    });
  }
  autoModeCheckbox.addEventListener('change', sendAutoMode);
  autoIntervalSelect.addEventListener('change', sendAutoMode);
  playModeSelect.addEventListener('change', () => socket.emit('set-play-mode', { mode: playModeSelect.value }));
  turnTimeSelect.addEventListener('change', () => socket.emit('set-turn-time', { sec: parseInt(turnTimeSelect.value, 10) }));

  let nextDealAt = null;
  let autoMaxSec = 30;   // jamais plus que l'intervalle choisi par le maitre
  let countdownTick = null;

  function updateCountdownDisplay() {
    if (!nextDealAt) {
      autoCountdown.classList.add('hidden');
      return;
    }
    const remaining = Math.min(autoMaxSec, Math.max(0, Math.ceil((nextDealAt - Date.now()) / 1000)));
    autoCountdownValue.textContent = remaining;
    autoCountdown.classList.remove('hidden');
  }

  socket.on('auto-state', (data) => {
    autoModeCheckbox.checked = !!data.autoMode;
    if (data.autoIntervalSec) autoIntervalSelect.value = String(data.autoIntervalSec);
    if (data.autoIntervalSec) autoMaxSec = data.autoIntervalSec;
    if (data.turnSec) turnTimeSelect.value = String(data.turnSec);
    if (data.playMode) playModeSelect.value = data.playMode;
    nextDealAt = (typeof data.remainingMs === 'number') ? Date.now() + data.remainingMs
      : (data.nextDealAt || null);
    updateCountdownDisplay();
    clearInterval(countdownTick);
    if (nextDealAt) countdownTick = setInterval(updateCountdownDisplay, 250);
  });
  // -------- Salon introuvable (serveur redemarre, mise en veille Render...) --------
  // Les parties vivent en memoire : apres un redemarrage le salon n'existe plus.
  // Le maitre peut le recreer avec le meme code ; les pages des joueurs se reconnectent seules.
  socket.on('no-room', () => {
    noRoomText.innerHTML = `Le salon <b>${Salon.esc(Salon.code)}</b> n'existe plus sur le serveur (redemarrage ou mise en veille ?). ` +
      `Les parties en cours sont perdues, mais vos <b>sauvegardes</b> restent disponibles si le disque est conserve.`;
    noRoomBanner.classList.remove('hidden');
  });

  recreateBtn.addEventListener('click', async () => {
    recreateBtn.disabled = true;
    try {
      const r = await (await fetch('/api/salons', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: Salon.code, reuse: true })
      })).json();
      if (!r.ok) { alert(r.error || 'Impossible de recreer le salon.'); return; }
      noRoomBanner.classList.add('hidden');
      socket.disconnect().connect();     // se reconnecte au salon fraichement recree
    } catch (e) {
      alert('Serveur injoignable.');
    } finally {
      recreateBtn.disabled = false;
    }
  });
})();
