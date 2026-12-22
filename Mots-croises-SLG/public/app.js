// Mots-croises-SLG — interface
const app = document.getElementById('app'), head = document.getElementById('head');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const code = (c => /^[A-Z0-9]{3,10}$/.test(c) ? c : '')((location.pathname.split('/')[1] || '').toUpperCase());
const rejoindre = /\/rejoindre\/?$/.test(location.pathname);
const store = {   // stockage facultatif (navigation privée)
  get: k => { try { return sessionStorage.getItem(k) || localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { sessionStorage.setItem(k, v); localStorage.setItem(k, v); } catch { } },
  del: k => { try { sessionStorage.removeItem(k); localStorage.removeItem(k); } catch { } },
};
let token = code && store.get('mc:' + code);
let S = null, startAt = 0, endAt = 0, beganAt = 0, screen = '';
let letters = {}, wrong = new Set(), sel = { w: 0, i: 0 }, gridKey = '', sent = {};

function toast(msg, cls = '') {
  const d = document.createElement('div'); d.className = 'toast ' + cls; d.textContent = msg;
  document.getElementById('toasts').append(d); setTimeout(() => d.remove(), 2200);
}
async function api(url, body) {
  try {
    const r = await (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
    if (!r.ok && r.error !== 'Grille périmée') toast(r.error, 'bad');
    return r;
  } catch { toast('Serveur injoignable', 'bad'); return { ok: false }; }
}
const act = (type, extra = {}) => api('/api', { room: code, token, type, ...extra });
const gameAct = (type, extra = {}) => act(type, { gameId: S.gameId, grid: S.grid.no, ...extra });

// ------------------------------------------------------------------ accueil (créer / rejoindre un salon)
const recent = {   // salons récents sur cet appareil
  list() { try { return JSON.parse(localStorage.getItem('mc:recent')) || []; } catch { return []; } },
  add(c, role) { try { localStorage.setItem('mc:recent', JSON.stringify([{ code: c, role }, ...recent.list().filter(x => x.code !== c)].slice(0, 8))); } catch { } },
  remove(c) { try { localStorage.setItem('mc:recent', JSON.stringify(recent.list().filter(x => x.code !== c))); } catch { } },
};
let watching = null, watchTimer = null;
const MODES = { minuteur: '⏳ Minuteur', rapidite: '⚡ Rapidité' };

function home(error) {
  head.innerHTML = '';
  clearInterval(watchTimer); watching = null;
  app.innerHTML = `<div class="hero"><h1>Mots croisés chronométrés</h1><p>Seul ou à plusieurs, chacun sur son appareil. Chaque groupe joue dans son propre salon.</p></div>
    ${error ? `<p class="err center">${esc(error)}</p>` : ''}
    <div class="panel reg" style="margin-bottom:12px"><label>Ton nom<input type="text" id="name" maxlength="14" value="${esc(store.get('mc:name') || '')}" autocomplete="off" placeholder="Ex. Camille"></label></div>
    <div class="grid2">
      <section class="panel card"><h2>Créer un salon</h2>
        <p class="muted">Tu deviens l'hôte : un code est créé pour inviter les autres joueurs (ou joue seul).</p>
        <button class="btn primary big" id="create">Créer un salon</button>
        <details><summary class="muted">Choisir mon propre code</summary>
          <div class="row" style="margin-top:.6rem"><input type="text" id="mycode" maxlength="10" placeholder="ex. FAMILLE" autocomplete="off"><button class="btn" id="createCustom">Créer</button></div>
          <p class="small muted">3 à 10 lettres ou chiffres.</p></details>
      </section>
      <section class="panel card"><h2>Rejoindre un salon</h2>
        <p class="muted">Entre le code donné par l'hôte (ou scanne son QR code).</p>
        <div class="row"><input type="text" id="code" maxlength="10" placeholder="CODE" autocomplete="off" autocapitalize="characters" spellcheck="false"><button class="btn primary" id="lookup">Rejoindre</button></div>
        <div id="found"></div>
      </section>
    </div>
    <div class="recent" id="recent"></div>`;
  renderRecent();
  if (code) { document.getElementById('code').value = code; lookup(code, true); }
}
function renderRecent() {
  const box = document.getElementById('recent'), list = recent.list();
  if (!box) return;
  box.innerHTML = list.length ? '<h2>Salons récents sur cet appareil</h2><ul>' + list.map(x =>
    `<li><a href="/${esc(x.code)}"><strong>${esc(x.code)}</strong><span class="small muted">${esc(x.role)}</span></a><button data-rm="${esc(x.code)}" aria-label="Retirer ${esc(x.code)}" title="Retirer de la liste">✕</button></li>`).join('') + '</ul>' : '';
}
async function lookup(c, quiet) {
  c = c.trim().toUpperCase();
  const found = document.getElementById('found');
  if (!c) { if (!quiet) toast('Indique le code du salon', 'bad'); return; }
  let info;
  try { info = await (await fetch('/api/rooms/' + encodeURIComponent(c))).json(); } catch { if (!quiet) toast('Serveur injoignable', 'bad'); return; }
  if (!found.isConnected) return;
  if (!info.exists) {
    watching = null; clearInterval(watchTimer);
    found.innerHTML = `<p class="err">Aucun salon « ${esc(c)} ». Vérifie le code avec l'hôte.</p>`;
    return;
  }
  if (watching !== c) { watching = c; clearInterval(watchTimer); watchTimer = setInterval(() => lookup(c, true), 3000); }
  const set = info.mode === 'minuteur' ? mmss(info.duration) : info.nbGrids + ' grille' + (info.nbGrids > 1 ? 's' : '');
  found.innerHTML = `<div class="found-head"><span>Salon <strong class="code-big">${esc(info.code)}</strong></span><span class="small muted">${MODES[info.mode]} · ${set} · ${info.wordsPerGrid} mots · ${esc(info.theme)}</span></div>
    <ul class="seats">${info.players.map(p => `<li><span class="dot ${p.online ? 'on' : ''}"></span>${esc(p.name)}${p.host ? ' 👑' : ''}<small class="muted">${p.online ? 'connecté' : 'absent'}</small></li>`).join('') || '<li class="muted">Personne pour l\'instant</li>'}</ul>
    ${info.phase === 'playing' ? '<p class="small muted">Partie en cours : tu joueras à la prochaine.</p>' : ''}
    <button class="btn primary big" id="go">Entrer dans le salon</button>`;
}
async function enter(mode) {
  const name = document.getElementById('name').value.trim();
  if (!name) { document.getElementById('name').focus(); return toast('Indique ton nom', 'bad'); }
  const create = mode !== 'join', custom = mode === 'custom' ? document.getElementById('mycode').value.trim() : '';
  if (mode === 'custom' && !custom) return toast('Indique un code', 'bad');
  const r = await api(create ? '/api/create' : '/api/join', create ? { name, code: custom } : { name, room: watching });
  if (!r.ok) return;
  store.set('mc:name', name); store.set('mc:' + r.room, r.token); recent.add(r.room, create ? 'hôte' : 'joueur');
  location.href = '/' + r.room;
}

// ------------------------------------------------------------------ connexion temps réel
function connect() {
  const es = new EventSource(`/events?room=${code}&token=${token}`);
  es.onopen = () => document.body.classList.remove('offline');
  es.onmessage = e => { S = JSON.parse(e.data); update(); };
  es.onerror = () => {
    document.body.classList.add('offline');
    if (es.readyState !== EventSource.CLOSED) return;
    // flux fermé : on n'oublie le joueur que si le serveur confirme que le salon a disparu
    setTimeout(async () => {
      try {
        const r = await (await fetch('/api', { method: 'POST', body: JSON.stringify({ room: code, token, type: 'ping' }) })).json();
        if (r.noroom) { store.del('mc:' + code); token = null; return home('Ce salon n\'est plus disponible : crée-le à nouveau ou rejoins-en un autre.'); }
      } catch { }
      connect();
    }, 2000);
  };
}

function update() {
  const now = Date.now();
  startAt = now + (S.pauseIn > 0 ? S.pauseIn : S.startIn); endAt = S.endIn === null ? 0 : now + S.endIn; beganAt = now - S.elapsed;
  head.innerHTML = `<span class="muted small">Salon</span> <span class="code-big">${S.room}</span>`;
  if (S.phase === 'lobby') return renderLobby();
  if (S.phase === 'over') return renderOver();
  renderPlay();
}

// ------------------------------------------------------------------ salon
const mmss = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
function renderLobby() {
  screen = 'lobby';
  const s = S.settings, host = S.you === S.host, dis = host ? '' : 'disabled';
  const opts = (list, cur, label) => list.map(v => `<option value="${v}"${v === cur ? ' selected' : ''}>${label(v)}</option>`).join('');
  const range = (a, b, step = 1) => Array.from({ length: (b - a) / step + 1 }, (_, i) => a + i * step);
  const lan = /^(localhost|127\.)/.test(location.hostname) && S.lanUrls[0];
  const url = `${lan || location.origin}/${S.room}/rejoindre`;
  app.innerHTML = `<div class="grid2">
    <section class="panel"><h2>Réglages ${host ? '' : '<span class="muted small">(choisis par l\'hôte)</span>'}</h2>
      <div class="modes">
        <button class="mode ${s.mode === 'minuteur' ? 'sel' : ''}" data-mode="minuteur" ${dis}><b>⏳ Minuteur</b><span>Le plus de mots trouvés avant la fin</span></button>
        <button class="mode ${s.mode === 'rapidite' ? 'sel' : ''}" data-mode="rapidite" ${dis}><b>⚡ Rapidité</b><span>Compléter les grilles le plus vite possible</span></button>
      </div>
      <div class="opts">
        ${s.mode === 'minuteur'
      ? `<label>Durée<select data-cfg="duration" ${dis}>${opts(range(60, 300, 30), s.duration, mmss)}</select></label>`
      : `<label>Grilles à compléter<select data-cfg="nbGrids" ${dis}>${opts(range(1, 5), s.nbGrids, v => v)}</select></label>`}
        <label>Mots par grille<select data-cfg="wordsPerGrid" ${dis}>${opts(range(5, 15), s.wordsPerGrid, v => v)}</select></label>
        <label class="chk"><input type="checkbox" data-cfg="description" ${s.description ? 'checked' : ''} ${dis}> <span>Description <small class="muted">indices affichés en bas de page</small></span></label>
        <label class="chk"><input type="checkbox" data-cfg="aide" ${s.aide ? 'checked' : ''} ${dis}> <span>Aide active <small class="muted">5 lettres offertes dès le début de chaque grille</small></span></label>
        <label>Thème<select data-cfg="theme" ${dis}>${S.themes.map(t => `<option value="${esc(t.id)}"${t.id === s.theme ? ' selected' : ''}>${esc(t.emoji + ' ' + t.nom)}</option>`).join('')}</select></label>
      </div>
      ${host ? `<button class="btn primary big" id="start">${S.players.length > 1 ? 'Lancer la partie' : 'Jouer en solo'}</button>` : '<p class="muted">En attente du lancement…</p>'}
    </section>
    <section class="panel"><h2>Joueurs (${S.players.length})</h2>
      <ul class="rank">${S.players.map(p => `<li><span class="dot ${p.online ? 'on' : ''}"></span>${esc(p.name)}${p.id === S.you ? ' <span class="muted small">(toi)</span>' : ''}<span class="n">${p.id === S.host ? '👑' : ''}</span></li>`).join('')}</ul>
      <p class="muted small">Pour inviter : partage le code <b>${S.room}</b>, scanne le QR code ou envoie le lien.</p>
      <div class="invite"><div id="qr" class="qr"></div><div><code>${esc(url)}</code><br><button class="btn" data-copy="${esc(url)}">Copier le lien</button></div></div>
      <p><button class="btn ghost" id="leave">Quitter le salon</button></p>
    </section></div>`;
  drawQR(url);
}
function drawQR(url) {
  const draw = () => { const b = document.getElementById('qr'); if (b && window.QRCode) { b.innerHTML = ''; new QRCode(b, { text: url, width: 112, height: 112 }); } };
  if (window.QRCode) return draw();
  document.getElementById('qr').style.display = 'none';
  const sc = document.createElement('script');
  sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
  sc.onload = () => { const b = document.getElementById('qr'); if (b) b.style.display = ''; draw(); };
  document.head.append(sc);
}

// ------------------------------------------------------------------ partie
const cellKey = (w, i) => (w.r + w.dir * i) + ',' + (w.c + (1 - w.dir) * i);
const chAt = k => S.grid.shown[k] || letters[k] || '';

function scoreboard() {
  const race = S.settings.mode === 'rapidite';
  return S.players.filter(p => p.playing).map(p => `<span class="tile ${p.id === S.you ? 'me' : ''}">${esc(p.name)} <b>${race
    ? (p.finished ? '🏁 ' + mmss(p.finished / 1000) : `${S.settings.nbGrids > 1 ? 'G' + (p.grid + 1) + ' · ' : ''}${p.done}/${p.total}`)
    : p.score}</b></span>`).join('');
}

function renderPlay() {
  const me = S.players.find(p => p.id === S.you);
  const stop = S.you === S.host ? '<button class="btn ghost small" id="stop">Arrêter la partie</button>' : '';
  if (!S.grid) {
    screen = 'wait';
    const msg = !me.playing ? 'Partie en cours : tu joueras à la prochaine.'
      : me.finished ? `🏁 Terminé en ${mmss(me.finished / 1000)} ! En attente des autres…`
      : S.timeUp ? '⏳ Temps écoulé ! En attente des autres…'
      : S.pauseIn > 0 ? '✓ Grille terminée !<br><span class="small muted">Grille suivante dans</span><br><span class="count" id="count"></span>'
      : '<span class="count" id="count"></span>';
    app.innerHTML = `<div class="panel center"><p class="msg">${msg}</p><div class="tiles">${scoreboard()}</div>${stop}</div>`;
    return tick();
  }
  const g = S.grid, key = S.gameId + ':' + g.no;
  if (key !== gridKey) {
    if (gridKey.startsWith(S.gameId + ':')) toast('Grille terminée, à la suivante !', 'ok');
    gridKey = key; letters = {}; wrong = new Set(); sent = {}; sel = { w: 0, i: 0 };
  }
  if (g.words[sel.w].solved) nextWord(1, false);
  else if (isFixed(g.words[sel.w], sel.i)) { const w = g.words[sel.w], n = firstFree(w, sel.i); sel.i = n >= 0 ? n : Math.max(firstFree(w), 0); }
  if (screen !== 'play') {
    screen = 'play';
    app.innerHTML = `<div class="play">
      <div class="bar"><span class="timer" id="timer"></span><span id="gridNo" class="muted"></span></div>
      <div class="tiles" id="scores"></div>
      <div class="frames" id="frames" aria-label="Mots trouvés"></div>
      <div class="boardwrap"><div id="board"></div></div>
      <div class="lists" id="lists"></div>
      <div class="dock">
        <div class="clue"><button class="btn" data-step="-1" aria-label="Mot précédent">‹</button><div id="clue"></div><button class="btn" data-step="1" aria-label="Mot suivant">›</button></div>
        <div id="kb">${['AZERTYUIOP', 'QSDFGHJKLM', 'WXCVBN⌫'].map(r => `<div>${[...r].map(k => `<button data-key="${k}">${k}</button>`).join('')}</div>`).join('')}</div>
        <div class="tools"><button class="btn small" id="reveal"></button><button class="btn small" id="skip">Passer la grille</button>${stop}</div>
      </div></div>`;
  }
  document.getElementById('scores').innerHTML = scoreboard();
  document.getElementById('gridNo').textContent = `Grille ${g.no + 1}${S.settings.mode === 'rapidite' ? ' / ' + S.settings.nbGrids : ''}`;
  document.getElementById('skip').hidden = S.settings.mode !== 'minuteur';
  document.getElementById('reveal').textContent = '💡 Une lettre' + (S.settings.mode === 'rapidite' ? ' (+15 s)' : '');
  drawFrames(); drawBoard(); tick(); autoCheck();
}

// un cadre par mot de la grille, dès le départ : « ? » tant que le mot n'est pas trouvé, puis son image
function drawFrames() {
  const box = document.getElementById('frames'), words = S.grid.words;
  const sig = S.gameId + ':' + S.grid.no + ':' + words.map(w => w.solved ? 1 : 0).join('');
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.style.setProperty('--n', words.length);
  box.innerHTML = words.map(w => w.solved
    ? `<figure class="frame found">${w.img ? `<img src="${esc(w.img)}" alt="">` : '<span class="noimg">✓</span>'}<figcaption>${esc(w.mot)}</figcaption></figure>`
    : `<figure class="frame"><span class="noimg">?</span><figcaption>${w.n}</figcaption></figure>`).join('');
}

function drawBoard() {
  const g = S.grid, cells = {};
  g.words.forEach((w, wi) => {
    for (let i = 0; i < w.len; i++) (cells[cellKey(w, i)] ||= { words: [] }).words.push(wi);
    cells[cellKey(w, 0)].n = w.n;
  });
  const cur = g.words[sel.w], inWord = new Set(Array.from({ length: cur.len }, (_, i) => cellKey(cur, i)));
  const bad = new Set();
  for (const wi of wrong) for (let i = 0; i < g.words[wi].len; i++) bad.add(cellKey(g.words[wi], i));
  const board = document.getElementById('board');
  board.style.setProperty('--cols', g.cols); board.style.setProperty('--rows', g.rows);
  let h = '';
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) {
    const k = r + ',' + c, cell = cells[k];
    if (!cell) { h += '<span></span>'; continue; }
    const cls = ['cell', inWord.has(k) && 'hl', k === cellKey(cur, sel.i) && 'cur', g.shown[k] && 'ok', bad.has(k) && !g.shown[k] && 'bad'].filter(Boolean).join(' ');
    h += `<button class="${cls}" data-cell="${k}">${cell.n ? `<small>${cell.n}</small>` : ''}${chAt(k)}</button>`;
  }
  board.innerHTML = h;
  board.cells = cells;
  board.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
  const desc = S.settings.description;
  document.getElementById('clue').innerHTML = `<b>${cur.n} ${cur.dir ? '↓' : '→'}</b> ${desc ? esc(cur.indice) + ' <span class="muted">(' + cur.len + ')</span>' : '<span class="muted">' + cur.len + ' lettres</span>'}`;
  document.getElementById('lists').innerHTML = !desc ? '' : [0, 1].map(d => `<div><h2>${d ? 'Verticalement' : 'Horizontalement'}</h2><ol>${g.words.map((w, i) => w.dir === d
    ? `<li><button data-word="${i}" class="${w.solved ? 'done' : ''} ${i === sel.w ? 'sel' : ''}"><b>${w.n}.</b> ${esc(w.indice)} (${w.len})</button></li>` : '').join('')}</ol></div>`).join('');
}

const isFixed = (w, i) => !!S.grid.shown[cellKey(w, i)];   // lettre déjà trouvée (mot croisé résolu, lettre offerte)
function firstFree(w, from = 0) {
  for (let i = from; i < w.len; i++) if (!isFixed(w, i)) return i;
  return -1;
}
function selectWord(wi) {
  const w = S.grid.words[wi];
  let i = Array.from({ length: w.len }, (_, k) => k).find(k => !isFixed(w, k) && !letters[cellKey(w, k)]);
  sel = { w: wi, i: i ?? Math.max(firstFree(w), 0) };
}
function nextWord(step, redraw = true) {
  const n = S.grid.words.length;
  for (let k = 1; k <= n; k++) {
    const wi = (((sel.w + step * k) % n) + n) % n;
    if (!S.grid.words[wi].solved) { selectWord(wi); break; }
  }
  if (redraw) drawBoard();
}
function type(ch) {
  if (screen !== 'play' || !S.grid) return;
  const w = S.grid.words[sel.w], k = cellKey(w, sel.i);
  if (ch === '⌫') {
    if (letters[k] && !S.grid.shown[k]) delete letters[k];
    else { let n = sel.i - 1; while (n >= 0 && isFixed(w, n)) n--; if (n >= 0) { sel.i = n; delete letters[cellKey(w, n)]; } }
  } else {
    if (!S.grid.shown[k]) letters[k] = ch;
    const n = firstFree(w, sel.i + 1);   // saute les lettres déjà trouvées
    if (n >= 0) sel.i = n;
  }
  wrong.clear(); drawBoard(); autoCheck();
}
// vérifie tout mot entièrement rempli (y compris grâce aux croisements)
function autoCheck() {
  const gk = gridKey;
  S.grid.words.forEach(async (w, wi) => {
    if (w.solved) return;
    const word = Array.from({ length: w.len }, (_, i) => chAt(cellKey(w, i)));
    if (word.some(x => !x)) return;
    const str = word.join('');
    if (sent[wi] === str) { if (sent['bad' + wi] === str) wrong.add(wi); return; }
    sent[wi] = str;
    const r = await gameAct('check', { word: wi, letters: str });
    if (gk !== gridKey || screen !== 'play' || !S.grid) return;
    if (!r.ok) delete sent[wi];
    else if (!r.correct) { sent['bad' + wi] = str; wrong.add(wi); drawBoard(); }
  });
}

function tick() {
  if (!S || S.phase !== 'playing') return;
  const count = document.getElementById('count'), left = Math.ceil((startAt - Date.now()) / 1000);
  if (count) count.textContent = left > 0 ? left : (S.pauseIn > 0 || S.grid ? '' : 'Go !');
  const t = document.getElementById('timer');
  if (!t) return;
  if (S.settings.mode === 'minuteur') {
    const s = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
    t.textContent = '⏳ ' + mmss(s); t.classList.toggle('hurry', s <= 10);
  } else {
    const me = S.players.find(p => p.id === S.you);
    t.textContent = '⏱ ' + mmss(Math.max(0, Date.now() - beganAt + (me.penalty || 0)) / 1000);
  }
}
setInterval(tick, 200);

// ------------------------------------------------------------------ fin
function renderOver() {
  screen = 'over'; gridKey = '';
  const race = S.settings.mode === 'rapidite';
  const list = S.players.filter(p => p.playing).sort((a, b) => race
    ? (a.finished || 1e12) - (b.finished || 1e12) || b.score - a.score
    : b.score - a.score || a.lastAt - b.lastAt);
  app.innerHTML = `<div class="panel center narrow"><h1>🏆 Résultats</h1>
    <ul class="rank">${list.map((p, i) => `<li class="${i === 0 ? 'win' : ''}">${i + 1}. ${esc(p.name)}<span class="n">${race
      ? (p.finished ? mmss(p.finished / 1000) : 'non terminé') : p.score + ' mot' + (p.score > 1 ? 's' : '')}</span></li>`).join('')}</ul>
    ${S.you === S.host ? '<button class="btn primary big" id="start">Rejouer</button> <button class="btn big" id="lobby">Changer les réglages</button>' : '<p class="muted">L\'hôte peut relancer une partie.</p>'}
    ${S.solutions ? `<details><summary>Solutions de ta dernière grille</summary><ul class="sol">${S.solutions.map(w => `<li><b>${esc(w.mot)}</b> — ${esc(w.indice)}</li>`).join('')}</ul></details>` : ''}</div>`;
}

// ------------------------------------------------------------------ événements
document.addEventListener('click', async e => {
  const t = e.target.closest('button');
  if (!t) return;
  const d = t.dataset;
  if (t.id === 'create') return enter('new');
  if (t.id === 'createCustom') return enter('custom');
  if (t.id === 'lookup') return lookup(document.getElementById('code').value);
  if (t.id === 'go') return enter('join');
  if (d.rm) { recent.remove(d.rm); return renderRecent(); }
  if (d.copy) { try { await navigator.clipboard.writeText(d.copy); toast('Lien copié', 'ok'); } catch { prompt('Copie ce lien :', d.copy); } return; }
  if (d.mode) return act('config', { mode: d.mode });
  if (['start', 'lobby'].includes(t.id)) return act(t.id);
  if (t.id === 'stop') return confirm('Arrêter la partie pour tout le monde ?') && act('stop');
  if (t.id === 'leave') { await act('leave'); store.del('mc:' + code); recent.remove(code); location.href = '/'; return; }
  if (!S || !S.grid) return;
  if (d.key) return type(d.key);
  if (d.step) return nextWord(+d.step);
  if (d.word) { selectWord(+d.word); return drawBoard(); }
  if (d.cell) {
    const ids = document.getElementById('board').cells[d.cell].words;
    const wi = ids.includes(sel.w) ? (d.cell === cellKey(S.grid.words[sel.w], sel.i) ? ids.find(i => i !== sel.w) ?? sel.w : sel.w) : ids[0];
    const w = S.grid.words[wi];
    const [r, c] = d.cell.split(',').map(Number);
    sel = { w: wi, i: w.dir ? r - w.r : c - w.c };
    return drawBoard();
  }
  if (t.id === 'reveal') return gameAct('reveal', { word: sel.w });
  if (t.id === 'skip') return gameAct('skip');
});
document.addEventListener('change', e => {
  const k = e.target.dataset.cfg;
  if (k) act('config', { [k]: e.target.type === 'checkbox' ? e.target.checked : k === 'theme' ? e.target.value : +e.target.value });
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.id === 'name') return enter(watching ? 'join' : 'new');
  if (e.key === 'Enter' && e.target.id === 'code') return lookup(e.target.value);
  if (e.key === 'Enter' && e.target.id === 'mycode') return enter('custom');
  if (screen !== 'play' || !S.grid || e.ctrlKey || e.metaKey || e.altKey) return;
  const ch = e.key.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  if (/^[A-Z]$/.test(ch)) { e.preventDefault(); type(ch); }
  else if (e.key === 'Backspace') { e.preventDefault(); type('⌫'); }
  else if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); nextWord(e.shiftKey ? -1 : 1); }
});

token && !rejoindre ? connect() : home();
