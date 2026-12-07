/**
 * Jori' Quizz — Serveur Node.js complet
 * HTTP + WebSocket natif, aucune dépendance
 * node serveur.js
 */

const http   = require('http');
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const os     = require('os');

const PORT       = 20000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR   = path.join(__dirname, 'data');
const ETAT_FILE  = path.join(__dirname, 'etat.txt');

// ── CONFIG ÉPREUVES ──────────────────────────────────────────────────────────
const EPREUVES = [
  { id:1, nom:"T'es prof ou quoi",      mode:'questions'    },
  { id:2, nom:"Non mais je la connais", mode:'musique'      },
  { id:3, nom:"Je peux vous citer",     mode:'themes'       },
  { id:4, nom:"Ki Ke C'est",            mode:'descriptions' },
  { id:5, nom:"Diskcorde",              mode:'diskcorde'    },
  { id:6, nom:"Jojo de la Mort",        mode:'jojo'         },
];

// ── POINTS E5 (ordre de découverte) ──────────────────────────────────────────
const DISCO_POINTS = [5, 5, 3, 3, 1];

// ── POINTS E6 (ordre des questions) ──────────────────────────────────────────
const JOJO_POINTS = [1, 1, 1, 3, 3, 3, 5, 5, 5, 10];

// ── MUSIQUE POINTS ────────────────────────────────────────────────────────────
const MUSIQUE_POINTS  = { facile:1, intermediaire:3, difficile:5 };
const MUSIQUE_DOSSIER = { facile:'Facile', intermediaire:'Intermediaire', difficile:'Difficile' };

// ── HELPERS ───────────────────────────────────────────────────────────────────
function loadJSON(file) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')); }
  catch(e) { console.error(`[DATA] ${file}:`, e.message); return null; }
}

function listerMP3(dossier) {
  try {
    return fs.readdirSync(path.join(DATA_DIR, 'musiques', dossier))
      .filter(f => f.toLowerCase().endsWith('.mp3'))
      .map(f => {
        let nom = f.replace(/\.mp3$/i, '');
        let type = null;
        if (/^F\s*-\s*/i.test(nom)) { type='Film';  nom=nom.replace(/^F\s*-\s*/i,''); }
        else if (/^S\s*-\s*/i.test(nom)) { type='Série'; nom=nom.replace(/^S\s*-\s*/i,''); }
        return { fichier:f, nom, type };
      });
  } catch(e) { return []; }
}

// Parse le nom d'un fichier diskcorde : "bouton1_1-1 Bohemian Rhapsody.mp3"
// → { fichier, ordre:"1-1", nom:"Bohemian Rhapsody" }
function parseDiscoFichier(f) {
  const base = f.replace(/\.mp3$/i, '').replace(/^bouton\d+_/i, '');
  // Cherche un préfixe de type "1-1 " ou "1-2 " en début
  const m = base.match(/^(\d+-\d+)\s+(.+)$/);
  if (m) return { fichier:f, ordre:m[1], nom:m[2] };
  return { fichier:f, ordre:'', nom:base };
}

function listerDiscoButton(numBouton) {
  const dir = path.join(DATA_DIR, 'diskcorde');
  try {
    return fs.readdirSync(dir)
      .filter(f => f.toLowerCase().startsWith(`bouton${numBouton}_`) && f.toLowerCase().endsWith('.mp3'))
      .sort()
      .map(parseDiscoFichier);
  } catch(e) { return []; }
}

function listerBoutonsDisco() {
  const dir = path.join(DATA_DIR, 'diskcorde');
  const boutons = [];
  try {
    const fichiers = fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.mp3'));
    for (let b=1; b<=5; b++) {
      const pistes = fichiers
        .filter(f => f.toLowerCase().startsWith(`bouton${b}_`))
        .sort()
        .map(parseDiscoFichier);
      if (pistes.length > 0) boutons.push({ num:b, pistes });
    }
  } catch(e) {}
  return boutons;
}

function pad(n){ return String(n).padStart(2,'0'); }

// ── ÉTAT DU JEU ───────────────────────────────────────────────────────────────
let etat = {
  equipes:       [],
  mancheEnCours: 0,
  vainqueurs:    {},
  scoresEpreuve: {},

  // E1 — Questions
  questionCourante: null,
  questionsUsees:   [],
  timerActif:       false,
  timerValeur:      0,
  reponsesTexte:    {},
  reponseRevealQ:   false,
  questionsValidees: [],    // liste des noms d'équipes ayant déjà reçu les points pour cette question

  // E2 — Musique
  musiqueCourante: null,
  musiqueUsees:    [],
  musiqueStatut:   'stop',

  // E3 — Thèmes
  themeCourant:  null,
  themesUsees:   [],

  // E4 — Descriptions
  descriptionCourante: null,
  descriptionsUsees:   [],
  descLigneIdx:        -1,   // index de la dernière ligne révélée (-1 = aucune)

  // E5 — Diskcorde
  discoBouton:    null,    // numéro du bouton choisi
  discoPistes:    [],      // [{ fichier, ordre, nom, trouvee:false, trouveeParEquipe:null }]
  discoEnCours:   false,   // true = en lecture
  discoDemarre:   false,   // true = au moins une fois lancé (pour distinguer jamais lancé / en pause)
  discoDecouverte: 0,     // nb chansons trouvées (pour les points)

  // E6 — Jojo de la Mort
  jojoListeCourante: null, // { liste, questions:[] }
  jojoListesUsees:   [],
  jojoEquipeCourante: null,
  jojoEquipesPassees: [],  // dans le tour actuel
  jojoTour:           0,   // numéro de tour
  jojoQuestionIdx:    -1,  // -1 = pas commencé
  jojoPointsTour:     0,   // points accumulés ce tour
  jojoScoresTour:     {},  // { 'Blanc': 9, 'Rouge': 15 } pour affichage spectateur

  // Buzz commun
  buzzWinner:   null,
  buzzBloquees: {},
};

let timerInterval = null;
let buzzTimers    = {};

// ── SAUVEGARDE ────────────────────────────────────────────────────────────────
function sauvegarder() {
  const now  = new Date();
  const date = `${pad(now.getDate())}/${pad(now.getMonth()+1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const ep   = EPREUVES.find(e => e.id === etat.mancheEnCours);
  const txt  = [
    '========================================',
    "  Jori' Quizz — Sauvegarde",
    '========================================',
    `Date      : ${date}`,
    `Équipes   : ${etat.equipes.map(e=>e.nom).join(', ')}`,
    `Manche    : ${ep ? ep.id+' — '+ep.nom : 'Accueil'}`,
    `Scores    : ${etat.equipes.map(e=>`${e.nom}=${e.score}`).join(', ')}`,
    `Vainqueurs: ${Object.entries(etat.vainqueurs).map(([k,v])=>`E${k}=${v}`).join(', ')||'aucun'}`,
    '========================================',
  ].join('\n');
  fs.writeFile(ETAT_FILE, txt, ()=>{});
}

// ── BUZZ HELPERS ──────────────────────────────────────────────────────────────
// buzzPauses stocke le temps restant (ms) de chaque équipe bloquée quand un buzz arrive
let buzzPauses = {};

function resetBuzz() {
  etat.buzzWinner   = null;
  etat.buzzBloquees = {};
  Object.values(buzzTimers).forEach(t => clearTimeout(t));
  buzzTimers  = {};
  buzzPauses  = {};
}

function bloquerEquipe(nom, ms, onExpire) {
  etat.buzzBloquees[nom] = Date.now() + ms;
  if (buzzTimers[nom]) clearTimeout(buzzTimers[nom]);
  buzzTimers[nom] = setTimeout(() => {
    delete etat.buzzBloquees[nom];
    delete buzzTimers[nom];
    delete buzzPauses[nom];
    if (onExpire) onExpire();
    else {
      // Vérifier si toutes bloquées → reset
      const bl = Object.keys(etat.buzzBloquees);
      if (etat.equipes.length > 0 && etat.equipes.every(e => bl.includes(e.nom))) {
        resetBuzz();
      }
      broadcastAll(J({ type:'etat', etat }));
    }
  }, ms);
}

// Suspendre les timers de blocage actifs (quand une équipe buzze)
function pauserBuzzBloquees() {
  const now = Date.now();
  for (const [nom, expiry] of Object.entries(etat.buzzBloquees)) {
    const restant = expiry - now;
    if (restant > 0) {
      buzzPauses[nom] = restant;
      clearTimeout(buzzTimers[nom]);
      delete buzzTimers[nom];
    }
  }
}

// Reprendre les timers suspendus (après reset buzz ou mauvaise réponse)
function reprendreBuzzBloquees() {
  for (const [nom, restant] of Object.entries(buzzPauses)) {
    if (etat.buzzBloquees[nom]) {
      etat.buzzBloquees[nom] = Date.now() + restant;
      bloquerEquipe(nom, restant);
    }
  }
  buzzPauses = {};
}

// ── TIRAGES ───────────────────────────────────────────────────────────────────
function tirerQuestion(categorie) {
  const data = loadJSON('questions_e1.json');
  if (!data) return null;
  const cat = data[categorie];
  if (!cat?.questions?.length) return null;
  const dispo = cat.questions
    .map((q,i)=>({...q,_id:`${categorie}_${i}`}))
    .filter(q=>!etat.questionsUsees.includes(q._id));
  if (!dispo.length) {
    etat.questionsUsees = etat.questionsUsees.filter(id=>!id.startsWith(categorie+'_'));
    return tirerQuestion(categorie);
  }
  const q = dispo[Math.floor(Math.random()*dispo.length)];
  etat.questionsUsees.push(q._id);
  return { question:q.question, reponse:q.reponse, categorie, points:cat.points, duree:cat.duree };
}

function tirerMusique(categorie) {
  const dossier = MUSIQUE_DOSSIER[categorie];
  const tous = listerMP3(dossier);
  if (!tous.length) return null;
  const dispo = tous.filter(m=>!etat.musiqueUsees.includes(m.fichier));
  const liste = dispo.length ? dispo : tous;
  if (!dispo.length) etat.musiqueUsees = [];
  const m = liste[Math.floor(Math.random()*liste.length)];
  etat.musiqueUsees.push(m.fichier);
  return { fichier:m.fichier, nom:m.nom, type:m.type, categorie, points:MUSIQUE_POINTS[categorie], dossier };
}

function tirerTheme() {
  const themes = loadJSON('themes_e3.json');
  if (!themes?.length) return null;
  const dispo = themes.filter(t=>!etat.themesUsees.includes(t.theme));
  const liste = dispo.length ? dispo : themes;
  if (!dispo.length) etat.themesUsees = [];
  const t = liste[Math.floor(Math.random()*liste.length)];
  etat.themesUsees.push(t.theme);
  return { theme:t.theme, liste:t.liste };
}

function tirerDescription() {
  const descs = loadJSON('descriptions_e4.json');
  if (!descs?.length) return null;
  const dispo = descs.map((_,i)=>i).filter(i=>!etat.descriptionsUsees.includes(i));
  const idx = dispo.length ? dispo[Math.floor(Math.random()*dispo.length)] : 0;
  if (!dispo.length) etat.descriptionsUsees = [];
  etat.descriptionsUsees.push(idx);
  return { description:descs[idx].description, reponse:descs[idx].reponse };
}

function tirerListeJojo() {
  const listes = loadJSON('questions_e6.json');
  if (!listes?.length) return null;
  const dispo = listes.filter(l=>!etat.jojoListesUsees.includes(l.liste));
  const liste = dispo.length ? dispo : listes;
  if (!dispo.length) etat.jojoListesUsees = [];
  const l = liste[Math.floor(Math.random()*liste.length)];
  etat.jojoListesUsees.push(l.liste);
  return { liste:l.liste, questions:l.questions };
}

// ── WEBSOCKET ─────────────────────────────────────────────────────────────────
const clients = new Set();
const J = o => JSON.stringify(o);

function wsHandshake(socket, data) {
  const m = data.toString().match(/Sec-WebSocket-Key: (.+)\r\n/);
  if (!m) return false;
  const accept = crypto.createHash('sha1')
    .update(m[1].trim()+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  return true;
}

function wsRead(buf) {
  if (buf.length<2) return null;
  const op=buf[0]&0xf;
  if(op===8)return{type:'close'};
  if(op===9)return{type:'ping'};
  const masked=!!(buf[1]&0x80);
  let len=buf[1]&0x7f, off=2;
  if(len===126){len=buf.readUInt16BE(2);off=4;}
  else if(len===127){len=Number(buf.readBigUInt64BE(2));off=10;}
  if(buf.length<off+(masked?4:0)+len) return null;
  let payload;
  if(masked){
    const mk=buf.slice(off,off+4);off+=4;
    payload=Buffer.alloc(len);
    for(let i=0;i<len;i++)payload[i]=buf[off+i]^mk[i%4];
  } else { payload=buf.slice(off,off+len); }
  return{type:'message',data:payload.toString('utf8')};
}

function wsWrite(socket, msg) {
  try {
    const d=Buffer.from(msg,'utf8'),l=d.length;
    let h;
    if(l<126) h=Buffer.from([0x81,l]);
    else if(l<65536){h=Buffer.alloc(4);h[0]=0x81;h[1]=126;h.writeUInt16BE(l,2);}
    else{h=Buffer.alloc(10);h[0]=0x81;h[1]=127;h.writeBigUInt64BE(BigInt(l),2);}
    socket.write(Buffer.concat([h,d]));return true;
  } catch(e){return false;}
}

function broadcastAll(raw){for(const c of clients){if(!wsWrite(c,raw))clients.delete(c);}}
function broadcastExcept(raw,excl){for(const c of clients){if(c!==excl&&!wsWrite(c,raw))clients.delete(c);}}

function sendConfig(socket) {
  const qdata = loadJSON('questions_e1.json')||{};
  wsWrite(socket, J({
    type:'config', epreuves:EPREUVES, etat,
    qConfig:{
      facile:        {points:qdata.facile?.points||1,       duree:qdata.facile?.duree||10},
      intermediaire: {points:qdata.intermediaire?.points||3, duree:qdata.intermediaire?.duree||15},
      difficile:     {points:qdata.difficile?.points||5,    duree:qdata.difficile?.duree||20},
    },
    musiquePoints: MUSIQUE_POINTS,
    discoButtons:  listerBoutonsDisco(),
    jojoPoints:    JOJO_POINTS,
    themes:        loadJSON('themes_e3.json')||[],
  }));
}

// ── MESSAGES ──────────────────────────────────────────────────────────────────
function handleMsg(raw, socket) {
  let msg; try{msg=JSON.parse(raw);}catch(e){return;}
  console.log(`[MSG] ${msg.type}`);

  switch(msg.type) {

    // ── GÉNÉRAL ──────────────────────────────────────────────────────────────
    case 'set_equipes':
      etat.equipes          = msg.equipes.map(n=>({nom:n,score:0}));
      etat.vainqueurs       = {};
      etat.scoresEpreuve    = {};
      etat.questionsUsees   = [];
      etat.musiqueUsees     = [];
      etat.themesUsees      = [];
      etat.descriptionsUsees= [];
      etat.jojoListesUsees  = [];
      etat.jojoEquipesPassees=[];
      etat.jojoTour         = 0;
      etat.jojoScoresTour   = {};
      sauvegarder();
      broadcastAll(J({type:'etat',etat})); break;

    case 'changer_manche':
      clearInterval(timerInterval); resetBuzz();
      etat.mancheEnCours       = msg.manche;
      etat.questionCourante    = null;
      etat.timerActif          = false; etat.timerValeur=0;
      etat.reponsesTexte={}; etat.reponseRevealQ=false; etat.questionsValidees=[];
      etat.musiqueCourante     = null; etat.musiqueStatut='stop';
      etat.themeCourant        = null;
      etat.themeItemsReveles   = [];
      etat.descriptionCourante = null; etat.descLigneIdx = -1;
      etat.discoBouton         = null;
      etat.discoPistes         = [];
      etat.discoEnCours        = false;
      etat.discoDecouverte     = 0;
      etat.jojoListeCourante   = null;
      etat.jojoEquipeCourante  = null;
      etat.jojoQuestionIdx     = -1;
      etat.jojoPointsTour      = 0;
      sauvegarder();
      broadcastAll(J({type:'etat',etat})); break;

    case 'ajouter_score': {
      const eq=etat.equipes.find(e=>e.nom===msg.equipe);
      if(eq){
        eq.score=Math.max(0,eq.score+msg.valeur);
        if(!etat.scoresEpreuve[etat.mancheEnCours])etat.scoresEpreuve[etat.mancheEnCours]={};
        const s=etat.scoresEpreuve[etat.mancheEnCours];
        s[msg.equipe]=Math.max(0,(s[msg.equipe]||0)+msg.valeur);
      }
      sauvegarder(); broadcastAll(J({type:'etat',etat})); break;
    }

    case 'valider_epreuve':
      etat.vainqueurs[etat.mancheEnCours]=msg.vainqueur;
      sauvegarder(); broadcastAll(J({type:'etat',etat})); break;

    // ── E1 QUESTIONS ─────────────────────────────────────────────────────────
    case 'tirer_question': {
      const q=tirerQuestion(msg.categorie);
      if(!q){wsWrite(socket,J({type:'erreur',msg:'Plus de questions !'}));break;}
      etat.questionCourante=q;
      etat.reponsesTexte={}; etat.reponseRevealQ=false; etat.questionsValidees=[];
      etat.timerActif=false; etat.timerValeur=0;
      clearInterval(timerInterval);
      broadcastAll(J({type:'etat',etat})); break;
    }

    case 'lancer_timer': {
      const dur=etat.questionCourante?.duree||10;
      clearInterval(timerInterval);
      etat.timerActif=true; etat.timerValeur=dur;
      etat.reponsesTexte={}; etat.reponseRevealQ=false; etat.questionsValidees=[];
      broadcastAll(J({type:'etat',etat}));
      timerInterval=setInterval(()=>{
        etat.timerValeur--;
        if(etat.timerValeur<=0){etat.timerValeur=0;etat.timerActif=false;clearInterval(timerInterval);}
        broadcastAll(J({type:'etat',etat}));
      },1000); break;
    }

    case 'reponse_texte':
      etat.reponsesTexte[msg.equipe]=msg.texte;
      broadcastAll(J({type:'etat',etat})); break;

    case 'reveler_reponses':
      etat.reponseRevealQ=true; broadcastAll(J({type:'etat',etat})); break;

    case 'valider_reponse': {
      if(!etat.questionsValidees)etat.questionsValidees=[];
      if(etat.questionsValidees.includes(msg.equipe)) break; // déjà validée pour cette équipe
      const eq=etat.equipes.find(e=>e.nom===msg.equipe);
      if(eq&&etat.questionCourante){
        const pts=etat.questionCourante.points;
        eq.score=Math.max(0,eq.score+pts);
        if(!etat.scoresEpreuve[etat.mancheEnCours])etat.scoresEpreuve[etat.mancheEnCours]={};
        const s=etat.scoresEpreuve[etat.mancheEnCours];
        s[msg.equipe]=Math.max(0,(s[msg.equipe]||0)+pts);
        etat.questionsValidees.push(msg.equipe);
      }
      sauvegarder(); broadcastAll(J({type:'etat',etat})); break;
    }

    // ── E2 MUSIQUE ────────────────────────────────────────────────────────────
    case 'tirer_musique': {
      const m=tirerMusique(msg.categorie);
      if(!m){wsWrite(socket,J({type:'erreur',msg:'Aucun MP3 dans ce dossier !'}));break;}
      resetBuzz();
      etat.musiqueCourante=m; etat.musiqueStatut='play';
      broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'musique_cmd',cmd:'play_new',musique:m})); break;
    }

    case 'bonne_reponse_musique': {
      const eq=etat.equipes.find(e=>e.nom===etat.buzzWinner);
      if(eq&&etat.musiqueCourante){
        const pts=etat.musiqueCourante.points;
        eq.score=Math.max(0,eq.score+pts);
        if(!etat.scoresEpreuve[etat.mancheEnCours])etat.scoresEpreuve[etat.mancheEnCours]={};
        const s=etat.scoresEpreuve[etat.mancheEnCours];
        s[eq.nom]=Math.max(0,(s[eq.nom]||0)+pts);
      }
      reprendreBuzzBloquees(); resetBuzz();
      etat.musiqueCourante=null; etat.musiqueStatut='stop';
      sauvegarder(); broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'buzz_resume'}));
      broadcastAll(J({type:'musique_cmd',cmd:'stop'})); break;
    }

    case 'mauvaise_reponse_musique': {
      const perdant=etat.buzzWinner; etat.buzzWinner=null;
      delete buzzPauses[perdant];
      reprendreBuzzBloquees();
      bloquerEquipe(perdant,7000);
      broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'buzz_bloque',equipe:perdant,duree:7}));
      broadcastAll(J({type:'buzz_resume'}));
      setTimeout(()=>{
        etat.musiqueStatut='play';
        broadcastAll(J({type:'etat',etat}));
        broadcastAll(J({type:'musique_cmd',cmd:'play'}));
      },500); break;
    }

    case 'pause_musique': {
      if(etat.musiqueStatut==='play'){
        etat.musiqueStatut='pause';
        broadcastAll(J({type:'etat',etat}));
        broadcastAll(J({type:'musique_cmd',cmd:'pause'}));
      } else if(etat.musiqueStatut==='pause'){
        etat.musiqueStatut='play';
        broadcastAll(J({type:'etat',etat}));
        broadcastAll(J({type:'musique_cmd',cmd:'play'}));
      }
      break;
    }

    // ── E3 THÈMES ─────────────────────────────────────────────────────────────
    case 'tirer_theme': {
      const t=tirerTheme();
      if(!t){wsWrite(socket,J({type:'erreur',msg:'Plus de thèmes !'}));break;}
      etat.themeCourant=t;
      etat.themeItemsReveles=[];
      resetBuzz();
      broadcastAll(J({type:'etat',etat})); break;
    }

    case 'attribuer_theme': {
      const eq=etat.equipes.find(e=>e.nom===msg.equipe);
      if(eq){
        eq.score=Math.max(0,eq.score+10);
        if(!etat.scoresEpreuve[etat.mancheEnCours])etat.scoresEpreuve[etat.mancheEnCours]={};
        const s=etat.scoresEpreuve[etat.mancheEnCours];
        s[msg.equipe]=Math.max(0,(s[msg.equipe]||0)+10);
      }
      sauvegarder(); broadcastAll(J({type:'etat',etat})); break;
    }

    case 'reveler_item_theme':
      // msg.index = index de l'item dans la liste du thème courant
      if(!etat.themeItemsReveles) etat.themeItemsReveles=[];
      if(!etat.themeItemsReveles.includes(msg.index))
        etat.themeItemsReveles.push(msg.index);
      broadcastAll(J({type:'etat',etat})); break;

    case 'cacher_items_theme':
      etat.themeItemsReveles=[];
      broadcastAll(J({type:'etat',etat})); break;

    case 'bonne_reponse_theme': {
      const eq=etat.equipes.find(e=>e.nom===etat.buzzWinner);
      if(eq){
        eq.score=Math.max(0,eq.score+5);
        if(!etat.scoresEpreuve[etat.mancheEnCours])etat.scoresEpreuve[etat.mancheEnCours]={};
        const s=etat.scoresEpreuve[etat.mancheEnCours];
        s[eq.nom]=Math.max(0,(s[eq.nom]||0)+5);
      }
      reprendreBuzzBloquees(); resetBuzz(); sauvegarder();
      broadcastAll(J({type:'etat',etat})); broadcastAll(J({type:'buzz_resume'})); break;
    }

    case 'mauvaise_reponse_theme': {
      const perdant=etat.buzzWinner; etat.buzzWinner=null;
      delete buzzPauses[perdant];
      reprendreBuzzBloquees();
      bloquerEquipe(perdant,7000);
      broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'buzz_bloque',equipe:perdant,duree:7}));
      broadcastAll(J({type:'buzz_resume'})); break;
    }

    // ── E4 DESCRIPTIONS ───────────────────────────────────────────────────────
    case 'tirer_description': {
      const d=tirerDescription();
      if(!d){wsWrite(socket,J({type:'erreur',msg:'Plus de descriptions !'}));break;}
      etat.descriptionCourante=d; etat.descLigneIdx=-1; resetBuzz();
      broadcastAll(J({type:'etat',etat})); break;
    }

    case 'desc_ligne_suivante': {
      if(!etat.descriptionCourante)break;
      const lignes=(etat.descriptionCourante.description||'').split('\n').filter(l=>l.trim());
      if(etat.descLigneIdx<lignes.length-1) etat.descLigneIdx++;
      broadcastAll(J({type:'etat',etat})); break;
    }

    case 'bonne_reponse_desc': {
      const eq=etat.equipes.find(e=>e.nom===etat.buzzWinner);
      if(eq){
        eq.score=Math.max(0,eq.score+5);
        if(!etat.scoresEpreuve[etat.mancheEnCours])etat.scoresEpreuve[etat.mancheEnCours]={};
        const s=etat.scoresEpreuve[etat.mancheEnCours];
        s[eq.nom]=Math.max(0,(s[eq.nom]||0)+5);
      }
      reprendreBuzzBloquees(); resetBuzz(); sauvegarder();
      broadcastAll(J({type:'etat',etat})); broadcastAll(J({type:'buzz_resume'})); break;
    }

    case 'mauvaise_reponse_desc': {
      const perdant=etat.buzzWinner; etat.buzzWinner=null;
      delete buzzPauses[perdant];
      reprendreBuzzBloquees();
      bloquerEquipe(perdant,7000);
      broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'buzz_bloque',equipe:perdant,duree:7}));
      broadcastAll(J({type:'buzz_resume'})); break;
    }

    // ── E5 DISKCORDE ─────────────────────────────────────────────────────────
    case 'choisir_bouton_disco': {
      const num=msg.numero;
      const pistes=listerDiscoButton(num);
      if(!pistes.length){wsWrite(socket,J({type:'erreur',msg:`Aucun MP3 pour le bouton ${num} !`}));break;}
      resetBuzz();
      etat.discoBouton    = num;
      etat.discoPistes    = pistes.slice(0,5).map(p=>({...p,trouvee:false,trouveeParEquipe:null}));
      etat.discoEnCours   = false;
      etat.discoDemarre   = false;
      etat.discoDecouverte= 0;
      broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'disco_cmd',cmd:'charger',pistes:etat.discoPistes,bouton:num})); break;
    }

    case 'disco_lancer_tout':
      etat.discoEnCours=true; etat.discoDemarre=true;
      broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'disco_cmd',cmd:'play_all'})); break;

    case 'disco_pause_tout':
      etat.discoEnCours=false;
      broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'disco_cmd',cmd:'pause_all'})); break;

    case 'disco_reprendre_tout':
      etat.discoEnCours=true; etat.discoDemarre=true;
      broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'disco_cmd',cmd:'play_restantes'})); break;

    case 'disco_bonne_reponse': {
      // msg.index = index de la piste dans discoPistes
      const piste=etat.discoPistes[msg.index];
      if(!piste||piste.trouvee)break;
      const pts=DISCO_POINTS[etat.discoDecouverte]||1;
      piste.trouvee=true;
      piste.trouveeParEquipe=etat.buzzWinner;
      etat.discoDecouverte++;
      const eq=etat.equipes.find(e=>e.nom===etat.buzzWinner);
      if(eq){
        eq.score=Math.max(0,eq.score+pts);
        if(!etat.scoresEpreuve[etat.mancheEnCours])etat.scoresEpreuve[etat.mancheEnCours]={};
        const s=etat.scoresEpreuve[etat.mancheEnCours];
        s[eq.nom]=Math.max(0,(s[eq.nom]||0)+pts);
      }
      reprendreBuzzBloquees(); resetBuzz();
      broadcastAll(J({type:'buzz_resume'}));
      sauvegarder(); broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'disco_cmd',cmd:'arreter_piste',index:msg.index}));
      // Relancer les autres après 1s si des pistes restantes
      const restantes=etat.discoPistes.filter(p=>!p.trouvee);
      if(restantes.length>0){
        setTimeout(()=>{
          broadcastAll(J({type:'disco_cmd',cmd:'play_restantes'}));
        },1000);
      } break;
    }

    case 'disco_mauvaise_reponse': {
      const perdant=etat.buzzWinner; etat.buzzWinner=null;
      delete buzzPauses[perdant];
      reprendreBuzzBloquees();
      bloquerEquipe(perdant,7000);
      broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'buzz_bloque',equipe:perdant,duree:7}));
      broadcastAll(J({type:'buzz_resume'}));
      setTimeout(()=>{
        broadcastAll(J({type:'disco_cmd',cmd:'play_restantes'}));
      },2000); break;
    }

    case 'disco_retour':
      resetBuzz();
      etat.discoBouton=null; etat.discoPistes=[]; etat.discoEnCours=false; etat.discoDemarre=false; etat.discoDecouverte=0;
      broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'disco_cmd',cmd:'stop_all'})); break;

    // ── BUZZ COMMUN ───────────────────────────────────────────────────────────
    case 'buzz': {
      const bl=etat.buzzBloquees[msg.equipe];
      if(bl&&Date.now()<bl)break;
      if(etat.buzzWinner)break;
      etat.buzzWinner=msg.equipe;
      pauserBuzzBloquees(); // suspendre les timers des équipes bloquées
      const ep=EPREUVES.find(e=>e.id===etat.mancheEnCours);
      if(ep?.mode==='musique')etat.musiqueStatut='pause';
      if(ep?.mode==='diskcorde'){
        broadcastAll(J({type:'disco_cmd',cmd:'pause_all'}));
      }
      broadcastAll(J({type:'etat',etat}));
      broadcastAll(J({type:'buzz_result',winner:msg.equipe}));
      if(ep?.mode==='musique')broadcastAll(J({type:'musique_cmd',cmd:'pause'}));
      break;
    }

    case 'reset_buzz':
      resetBuzz();
      broadcastAll(J({type:'etat',etat})); broadcastAll(J({type:'buzz_resume'})); break;

    case 'stopper_timer':
      clearInterval(timerInterval);
      etat.timerActif=false;
      broadcastAll(J({type:'etat',etat})); break;

    case 'fin_timer':
      // Arrête le timer, bloque les réponses et révèle automatiquement
      clearInterval(timerInterval);
      etat.timerActif=false; etat.timerValeur=0;
      etat.reponseRevealQ=true;
      broadcastAll(J({type:'etat',etat})); break;

    case 'set_couleurs':
      etat.equipesCouleurs = msg.couleurs || {};
      broadcastAll(J({type:'etat',etat})); break;

    case 'restaurer_etat':
      if(msg.etat){
        clearInterval(timerInterval);
        etat=msg.etat;
        sauvegarder();
        broadcastAll(J({type:'etat',etat}));
      }
      break;

    case 'reinitialiser_tout':
      clearInterval(timerInterval); resetBuzz();
      etat = {
        equipes:[], mancheEnCours:0, vainqueurs:{}, scoresEpreuve:{},
        questionCourante:null, questionsUsees:[], timerActif:false, timerValeur:0,
        reponsesTexte:{}, reponseRevealQ:false, questionsValidees:[],
        musiqueCourante:null, musiqueUsees:[], musiqueStatut:'stop',
        themeCourant:null, themesUsees:[],
        descriptionCourante:null, descriptionsUsees:[], descLigneIdx:-1,
        discoBouton:null, discoPistes:[], discoEnCours:false, discoDemarre:false, discoDecouverte:0,
        jojoListeCourante:null, jojoListesUsees:[], jojoEquipeCourante:null,
        jojoEquipesPassees:[], jojoTour:0, jojoQuestionIdx:-1,
        jojoPointsTour:0, jojoScoresTour:{},
        buzzWinner:null, buzzBloquees:{},
      };
      sauvegarder();
      broadcastAll(J({type:'reinitialiser'}));
      broadcastAll(J({type:'etat',etat})); break;

    // ── E6 JOJO DE LA MORT ────────────────────────────────────────────────────
    case 'jojo_tirer_liste': {
      // Tirer une liste au hasard (non déjà utilisée si possible)
      const listes=loadJSON('questions_e6.json')||[];
      const usees=etat.jojoListesUsees||[];
      let dispo=listes.filter(l=>!usees.includes(l.liste));
      if(!dispo.length){ etat.jojoListesUsees=[]; dispo=listes; }
      const tiree=dispo[Math.floor(Math.random()*dispo.length)];
      etat.jojoListesUsees=[...etat.jojoListesUsees,tiree.liste];
      etat.jojoListeCourante=tiree;
      etat.jojoQuestionIdx=-1;
      etat.jojoEquipeCourante=null;
      etat.jojoQuestionsAttributees=[];
      broadcastAll(J({type:'etat',etat})); break;
    }

    case 'jojo_choisir_equipe': {
      etat.jojoEquipeCourante=msg.equipe;
      broadcastAll(J({type:'etat',etat})); break;
    }

    case 'jojo_question_suivante': {
      const nb=(etat.jojoListeCourante?.questions||[]).length;
      if(etat.jojoQuestionIdx<nb-1) etat.jojoQuestionIdx++;
      broadcastAll(J({type:'etat',etat})); break;
    }

    case 'jojo_attribuer_question': {
      // msg.index = index de la question dans la liste, msg.equipe = équipe qui gagne les points
      const q2=etat.jojoListeCourante?.questions||[];
      if(msg.index<0||msg.index>=q2.length)break;
      if(!etat.jojoQuestionsAttributees)etat.jojoQuestionsAttributees=[];
      if(etat.jojoQuestionsAttributees.includes(msg.index))break; // déjà attribuée
      etat.jojoQuestionsAttributees.push(msg.index);
      const pts=JOJO_POINTS[msg.index]||1;
      const eq=etat.equipes.find(e=>e.nom===msg.equipe);
      if(eq){
        eq.score=Math.max(0,eq.score+pts);
        etat.jojoPointsTour=(etat.jojoPointsTour||0)+pts; // ← points cumulés du tour pour l'affichage
        if(!etat.scoresEpreuve[etat.mancheEnCours])etat.scoresEpreuve[etat.mancheEnCours]={};
        const s=etat.scoresEpreuve[etat.mancheEnCours];
        s[msg.equipe]=Math.max(0,(s[msg.equipe]||0)+pts);
      }
      sauvegarder(); broadcastAll(J({type:'etat',etat})); break;
    }

    case 'jojo_fin_tour': {
      etat.jojoEquipeCourante=null;
      etat.jojoListeCourante=null;
      etat.jojoQuestionIdx=-1;
      etat.jojoQuestionsAttributees=[];
      sauvegarder(); broadcastAll(J({type:'etat',etat})); break;
    }

    default:
      broadcastExcept(raw, socket);
  }
}

// ── HTTP ──────────────────────────────────────────────────────────────────────
const MIME={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.json':'application/json','.mp3':'audio/mpeg','.png':'image/png'};

const server = http.createServer((req,res)=>{
  let up=decodeURIComponent(req.url.split('?')[0]);
  if(up==='/'||up==='') up='/arbitre.html';
  if(/^\/equipe\d+$/.test(up)) up='/equipe.html';
  if(/^\/tireur$/.test(up))    up='/tireur.html';

  // MP3 musique E2
  if(up.startsWith('/musiques/')){
    const fp=path.join(DATA_DIR,up);
    if(!fp.startsWith(DATA_DIR)){res.writeHead(403);res.end();return;}
    fs.readFile(fp,(err,d)=>{
      if(err){res.writeHead(404);res.end();return;}
      res.writeHead(200,{'Content-Type':'audio/mpeg','Cache-Control':'no-cache'});res.end(d);
    });return;
  }

  // MP3 diskcorde E5
  if(up.startsWith('/diskcorde/')){
    const fp=path.join(DATA_DIR,up);
    if(!fp.startsWith(DATA_DIR)){res.writeHead(403);res.end();return;}
    fs.readFile(fp,(err,d)=>{
      if(err){res.writeHead(404);res.end();return;}
      res.writeHead(200,{'Content-Type':'audio/mpeg','Cache-Control':'no-cache'});res.end(d);
    });return;
  }

  const fp=path.join(PUBLIC_DIR,up);
  if(!fp.startsWith(PUBLIC_DIR)){res.writeHead(403);res.end();return;}
  fs.readFile(fp,(err,d)=>{
    if(err){res.writeHead(404);res.end('404');return;}
    res.writeHead(200,{'Content-Type':MIME[path.extname(fp)]||'text/plain'});res.end(d);
  });
});

// ── WS UPGRADE ───────────────────────────────────────────────────────────────
server.on('upgrade',(req,socket,head)=>{
  // Faire le handshake directement depuis les headers HTTP (req)
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }

  const accept = crypto.createHash('sha1')
    .update(key.trim() + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );

  clients.add(socket);
  console.log(`[WS] +${clients.size}`);
  sendConfig(socket);

  let buf = head && head.length ? head : Buffer.alloc(0);

  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const fr = wsRead(buf);
      if (!fr) break;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (buf[1] & 0x80) off += 4;
      buf = buf.slice(off + len);
      if (fr.type === 'close')   { socket.destroy(); return; }
      if (fr.type === 'ping')    { socket.write(Buffer.from([0x8a, 0x00])); continue; }
      if (fr.type === 'message') handleMsg(fr.data, socket);
    }
  });

  socket.on('close', () => { clients.delete(socket); console.log(`[WS] -${clients.size}`); });
  socket.on('error', () => { clients.delete(socket); socket.destroy(); });
});

// ── DÉMARRAGE ─────────────────────────────────────────────────────────────────
function getIPs(){
  const ips=[];
  for(const ifaces of Object.values(os.networkInterfaces()))
    for(const i of ifaces) if(i.family==='IPv4'&&!i.internal) ips.push(i.address);
  return ips.length?ips:['127.0.0.1'];
}

server.listen(PORT,'0.0.0.0',()=>{
  const ips=getIPs(),ip=ips[0];
  console.log('='.repeat(55));
  console.log("       Jori' Quizz — Serveur Node.js");
  console.log('='.repeat(55));
  console.log(`\n  Arbitre   : http://localhost:${PORT}/`);
  console.log(`  Affichage : http://localhost:${PORT}/affichage.html`);
  console.log(`\n  IP réseau (tablettes) : ${ip}`);
  console.log(`  Équipe 1  : http://${ip}:${PORT}/equipe1`);
  console.log(`  Équipe 2  : http://${ip}:${PORT}/equipe2`);
  console.log(`  Équipe 3  : http://${ip}:${PORT}/equipe3`);
  console.log(`  Tireur E3 : http://${ip}:${PORT}/tireur`);
  console.log('\n  MP3 E5 → data/diskcorde/bouton1_1.mp3 ... bouton5_5.mp3');
  console.log('\n  Ctrl+C pour arrêter\n');
  console.log('='.repeat(55));
});
