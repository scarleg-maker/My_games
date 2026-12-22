// Générateur de grilles de mots croisés
const norm = s => String(s).toUpperCase().replace(/Œ/g, 'OE').replace(/Æ/g, 'AE').normalize('NFD').replace(/[^A-Z]/g, '');
const MAX_W = 13, MAX_H = 15;

function shuffle(a) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// dir : 0 = horizontal, 1 = vertical. Renvoie le nombre de croisements, ou 0 si interdit.
function fits(cells, w, r, c, dir) {
  const dr = dir, dc = 1 - dir, at = (y, x) => cells.get(y + ',' + x);
  if (at(r - dr, c - dc) || at(r + dr * w.length, c + dc * w.length)) return 0;
  let cross = 0;
  for (let i = 0; i < w.length; i++) {
    const y = r + dr * i, x = c + dc * i, cur = at(y, x);
    if (cur) {
      if (cur.ch !== w[i] || cur.dirs[dir]) return 0;
      cross++;
    } else if (at(y + dc, x + dr) || at(y - dc, x - dr)) return 0;   // pas de voisins collés
  }
  return cross === w.length ? 0 : cross;
}

function attempt(pool, n) {
  const cells = new Map(), placed = [];
  let box = null;
  const put = (e, r, c, dir) => {
    for (let i = 0; i < e.key.length; i++) {
      const y = r + dir * i, x = c + (1 - dir) * i, k = y + ',' + x;
      const cell = cells.get(k) || { ch: e.key[i], dirs: [false, false] };
      cell.dirs[dir] = true; cells.set(k, cell);
    }
    box = grow(r, c, dir, e.key.length); placed.push({ ...e, r, c, dir });
  };
  const grow = (r, c, dir, len) => {
    const r2 = r + dir * (len - 1), c2 = c + (1 - dir) * (len - 1);
    return box ? [Math.min(box[0], r), Math.min(box[1], c), Math.max(box[2], r2), Math.max(box[3], c2)] : [r, c, r2, c2];
  };
  const todo = shuffle(pool).filter(e => e.key.length <= MAX_W);
  if (!todo.length) return null;
  put(todo.shift(), 0, 0, 0);
  for (let pass = 0; pass < 3 && placed.length < n; pass++) {
    for (let t = 0; t < todo.length && placed.length < n; t++) {
      const e = todo[t];
      let best = null;
      for (const [k, cell] of cells) {
        const [y, x] = k.split(',').map(Number);
        const dir = cell.dirs[0] ? 1 : 0;
        if (cell.dirs[0] && cell.dirs[1]) continue;
        for (let i = 0; i < e.key.length; i++) {
          if (e.key[i] !== cell.ch) continue;
          const r = y - dir * i, c = x - (1 - dir) * i;
          const cross = fits(cells, e.key, r, c, dir);
          if (!cross) continue;
          const b = grow(r, c, dir, e.key.length), h = b[2] - b[0] + 1, w = b[3] - b[1] + 1;
          if (w > MAX_W || h > MAX_H) continue;
          const score = cross * 12 - h * w / 4 - Math.abs(h - w) + Math.random() * 4;
          if (!best || score > best.score) best = { r, c, dir, score };
        }
      }
      if (best) { put(e, best.r, best.c, best.dir); todo.splice(t--, 1); }
    }
  }
  return { placed, box };
}

// pool : [{ key, mot, indice }] sans doublons
function makeGrid(pool, n) {
  let best = null, ok = 0;
  for (let i = 0; i < 150 && ok < 12; i++) {
    const g = attempt(pool, n);
    if (!g) break;
    const area = (g.box[2] - g.box[0] + 1) * (g.box[3] - g.box[1] + 1);
    if (g.placed.length >= n) ok++;
    if (!best || g.placed.length > best.g.placed.length || (g.placed.length === best.g.placed.length && area < best.area)) best = { g, area };
  }
  if (!best) return null;
  const { placed, box } = best.g;
  const words = placed.map(p => ({ key: p.key, mot: p.mot, indice: p.indice, num: p.num, dir: p.dir, r: p.r - box[0], c: p.c - box[1] }))
    .sort((a, b) => a.r - b.r || a.c - b.c);
  let num = 0, last = '';
  for (const w of words) { const k = w.r + ',' + w.c; if (k !== last) { num++; last = k; } w.n = num; }
  return { rows: box[2] - box[0] + 1, cols: box[3] - box[1] + 1, words };
}
module.exports = { makeGrid, norm, shuffle, MAX_W };
