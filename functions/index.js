// WikiDuel — fonction serveur des parties classées.
// À la fin d'une manche classée : vérifie le chemin de chaque joueur arrivé
// auprès de Wikipédia, puis met à jour les Elo. Les joueurs ne peuvent pas écrire leur Elo eux-mêmes.
'use strict';

const { onValueWritten, onValueCreated } = require('firebase-functions/v2/database');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { logger } = require('firebase-functions');
const admin = require('firebase-admin');

admin.initializeApp();
let db = null; // connecté au premier appel (l'adresse de la base est fournie par le cloud)

const WIKI = 'https://fr.wikipedia.org/w/api.php';
const UA = 'WikiDuel/1.0 (https://wikiduel.ch)';
const ELO_START = 1200;
const MAX_STEPS = 300; // pages par parcours (au-delà, la course n'est pas vérifiée)

const norm = t => String(t || '').replace(/_/g, ' ').trim().toLowerCase();

async function wiki(params) {
  const url = WIKI + '?' + new URLSearchParams(Object.assign({ format: 'json', formatversion: '2' }, params));
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error('Wikipédia a répondu ' + res.status);
  return res.json();
}

// Titre canonique d'une page (suit les redirections).
async function canonical(title) {
  const j = await wiki({ action: 'query', titles: title, redirects: '1' });
  const p = j.query && j.query.pages && j.query.pages[0];
  return p && !p.missing ? p.title : null;
}

// Ensemble des articles (titres canoniques) vers lesquels pointe une page.
const linkCache = new Map();
async function linksOf(title) {
  if (linkCache.has(title)) return linkCache.get(title);
  const out = new Set();
  let cont = {};
  for (let i = 0; i < 20; i++) {
    const j = await wiki(Object.assign({
      action: 'query', titles: title, redirects: '1',
      generator: 'links', gplnamespace: '0', gpllimit: 'max'
    }, cont));
    ((j.query && j.query.pages) || []).forEach(p => { if (!p.missing) out.add(norm(p.title)); });
    if (!j.continue) break;
    cont = j.continue;
  }
  linkCache.set(title, out);
  return out;
}

// Vérifie qu'un chemin part du départ, suit uniquement des liens et finit sur la cible.
async function checkPath(path, start, target) {
  if (!Array.isArray(path) || path.length < 2) return 'chemin vide';
  if (path.length > MAX_STEPS) return 'chemin trop long';
  if (norm(path[0]) !== norm(start)) return 'mauvaise page de départ';
  const targetCanon = await canonical(target);
  if (norm(path[path.length - 1]) !== norm(targetCanon || target)) return "n'arrive pas sur la cible";
  for (let i = 0; i < path.length - 1; i++) {
    const links = await linksOf(path[i]);
    if (!links.has(norm(path[i + 1]))) return 'lien « ' + path[i + 1] + ' » absent de « ' + path[i] + ' »';
  }
  return null;
}

// Elo multijoueur : chaque paire de joueurs compte comme un duel, pondéré par 1/(n-1).
function eloDeltas(players) {
  const n = players.length;
  const deltas = {};
  players.forEach(a => {
    const k = a.games < 10 ? 40 : 20; // plus rapide pendant les 10 premières parties
    let d = 0;
    players.forEach(b => {
      if (a === b) return;
      const expected = 1 / (1 + Math.pow(10, (b.elo - a.elo) / 400));
      const score = a.rank < b.rank ? 1 : a.rank > b.rank ? 0 : 0.5;
      d += k * (score - expected);
    });
    deltas[a.uid] = Math.round(d / (n - 1));
  });
  return deltas;
}

/* ===================== File d'attente classée ===================== */

const DB_OPTS = { region: 'europe-west1', instance: 'wikiduel-default-rtdb' };
// Notifications (rappel du défi, combats des fantômes classés) : clé publique ici, clé privée en secret Firebase.
const VAPID_PUBLIC = 'BJy6n4uraZoMR59gu3TDVYiHxa-PAtcEvqK17PPo0Mp0F24JvkN_7YAiJ8P-FSReOrIksnjCQ6B4JDIFycgPITo';
const VAPID_PRIVATE_KEY = defineSecret('VAPID_PRIVATE_KEY');
const QUEUE_MAX_AGE = 15 * 60 * 1000; // une attente plus vieille est ignorée
const COUNTDOWN = 6000;               // délai avant le départ, pour lire la cible

// Articles de secours si la liste des « articles vitaux » est inaccessible.
const FALLBACK = [
  'Tour Eiffel', 'Napoléon Ier', 'Chat', 'Pizza', 'Lune', 'Football', 'Japon', 'Volcan', 'Chocolat',
  'Égypte antique', 'Jazz', 'Révolution française', 'Soleil', 'Requin', 'Internet', 'Léonard de Vinci',
  'Jeux olympiques', 'Fromage', 'Brésil', 'Café', 'Vin', 'Tennis', 'Antarctique', 'Albert Einstein',
  'Cheval', 'Rome', 'Abeille', 'Train', 'Tomate', 'Guitare', 'Charles de Gaulle', 'Everest',
  'Cinéma', 'Pablo Picasso', 'Australie', 'Électricité', 'Moyen Âge', 'Pharaon', 'Opéra', 'Mexique',
  'Lion', 'Bouddhisme', 'Jules César', 'Titanic', 'Robot', 'Pétrole', 'Inde', 'Islande', 'Paris', 'Échecs'
];

// Même réserve que le téléphone : les ~1000 articles vitaux de Wikipédia FR (gardée 24 h).
let pool = null;
async function getPool() {
  if (pool && pool.t > Date.now() - 864e5) return pool.list;
  const list = [];
  try {
    let cont = {};
    for (let i = 0; i < 10; i++) {
      const j = await wiki(Object.assign({ action: 'query', prop: 'links', plnamespace: '0', pllimit: 'max', titles: 'Wikipédia:Articles vitaux' }, cont));
      ((j.query.pages[0] && j.query.pages[0].links) || []).forEach(l => list.push(l.title));
      if (!j.continue) break;
      cont = j.continue;
    }
  } catch (e) { logger.warn('Réserve d’articles indisponible', { error: e.message }); }
  pool = { t: Date.now(), list: list.length > 200 ? Array.from(new Set(list.concat(FALLBACK))) : FALLBACK };
  return pool.list;
}

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c = ''; for (let i = 0; i < 4; i++) c += letters[Math.floor(Math.random() * letters.length)];
  return c;
}

// Un joueur entre dans la file : on l'apparie avec l'adversaire d'Elo le plus proche.
exports.matchmake = onValueCreated(Object.assign({ ref: '/queue/{uid}' }, DB_OPTS), async event => {
  if (!db) db = admin.database();
  const me = event.params.uid;

  // Elo officiel (lu côté serveur, le téléphone ne peut pas le choisir).
  const myElo = (await db.ref('users/' + me + '/elo').once('value')).val() || ELO_START;
  // (renvoyer null sur un cache vide force la relecture du serveur, sans recréer l'entrée)
  await db.ref('queue/' + me).transaction(cur => cur === null ? null : Object.assign(cur, { elo: myElo }));

  const now = Date.now();
  let pair = null;
  const res = await db.ref('queue').transaction(q => {
    pair = null;
    if (q === null) return null; // cache vide : on force une relecture du serveur
    if (!q[me]) return;          // déjà apparié ou parti
    const others = Object.keys(q).filter(id => id !== me && q[id] && now - (q[id].at || 0) < QUEUE_MAX_AGE);
    if (!others.length) return;  // personne : on attend le prochain joueur
    others.sort((a, b) => Math.abs((q[a].elo || ELO_START) - myElo) - Math.abs((q[b].elo || ELO_START) - myElo) || (q[a].at || 0) - (q[b].at || 0));
    const opp = others[0];
    pair = [Object.assign({ uid: me }, q[me]), Object.assign({ uid: opp }, q[opp])];
    delete q[me]; delete q[opp];
    return q;
  });
  if (!res.committed || !pair) return;

  // Le serveur tire les pages et crée le salon : aucun joueur n'est hôte.
  const list = await getPool();
  const start = list[Math.floor(Math.random() * list.length)];
  let target; do { target = list[Math.floor(Math.random() * list.length)]; } while (target === start);

  let code = null;
  for (let i = 0; i < 8 && !code; i++) {
    const c = makeCode();
    const r = await db.ref('rooms/' + c).transaction(cur => cur ? undefined : { hostId: 'server' });
    if (r.committed) code = c;
  }
  if (!code) { logger.error('Aucun code de salon libre'); return; }

  const players = {};
  // En classé, le chemin de chaque joueur est privé (paths/<code>/<uid>) : le salon ne montre que le nombre de clics.
  pair.forEach(p => { players[p.uid] = { name: String(p.name || 'Joueur').slice(0, 16), joinedAt: now, online: false, clicks: 0 }; });
  const updates = {};
  updates['rooms/' + code] = {
    hostId: 'server', ranked: true, status: 'playing', round: 1, start, target,
    startedAt: now + COUNTDOWN, createdAt: now, players
  };
  pair.forEach(p => { updates['matches/' + p.uid] = { code, at: now }; });
  await db.ref().update(updates);
  logger.info('Partie classée créée', { code, players: pair.map(p => p.uid + ':' + (p.elo || ELO_START)) });
});

/* ===================== Fin de manche : notation + historique ===================== */

const HISTORY_MAX = 50; // parties gardées par joueur

// Archive la manche dans history/<uid> pour chaque participant (lisible seulement par les comptes premium).
async function archiveRound(code, room, entries, extra) {
  const now = Date.now();
  const updates = {};
  entries.forEach(p => {
    const others = entries.filter(o => o.uid !== p.uid).map(o => String(o.name || 'Joueur').slice(0, 16));
    const ch = extra.changes && extra.changes[p.uid];
    const key = db.ref('history/' + p.uid).push().key;
    updates['history/' + p.uid + '/' + key] = {
      at: now, mode: room.ranked ? 'classée' : 'amis', code, round: room.round,
      start: room.start, target: room.target,
      won: extra.winnerId === p.uid, finished: !!p.finishedAt, gaveUp: !!p.gaveUp,
      clicks: Math.max(0, p.path.length - 1),
      time: p.finishedAt ? Math.max(0, p.finishedAt - room.startedAt) : null,
      path: p.path.slice(0, MAX_STEPS), opponents: extra.opponents || others,
      ghost: room.ghost ? true : null,
      rg: room.rgMake ? 'make' : room.ghost && room.ghost.rg ? 'race' : null,
      verdict: (extra.verdicts && extra.verdicts[p.uid]) || null,
      eloDelta: ch ? ch.delta : null, eloAfter: ch ? ch.after : null
    };
  });
  await db.ref().update(updates);
  await Promise.all(entries.map(p => pruneHistory(p.uid)));
  // XP et badge pour chaque joueur arrivé (en classé : chemin vérifié ; victoire = bonus).
  for (const p of entries) {
    if (!p.finishedAt) continue;
    if (room.ranked && !(extra.verdicts && extra.verdicts[p.uid] === 'ok')) continue;
    const win = room.ranked && extra.winnerId === p.uid;
    const xp = XP.course + (win ? XP.rankedWin : 0), liens = LIENS.course + (win ? LIENS.rankedWin : 0);
    await award(p.uid, xp, room.target, now, liens).catch(e => logger.error('XP non attribuée', { uid: p.uid, error: e.message }));
  }
}

// Ne garde que les HISTORY_MAX parties les plus récentes d'un joueur.
async function pruneHistory(uid) {
  const snap = await db.ref('history/' + uid).orderByChild('at').once('value');
  const n = snap.numChildren();
  if (n <= HISTORY_MAX) return;
  const drop = {};
  let i = 0;
  snap.forEach(c => { if (i++ < n - HISTORY_MAX) drop[c.key] = null; });
  await db.ref('history/' + uid).update(drop);
}

// Les parties solo sont écrites par le téléphone : on applique la même limite d'historique,
// et une partie solo terminée compte pour le classement « Solo » si son chemin est valide
// et si ce n'est pas le même parcours que la précédente partie comptée (pas de « Rejouer » en boucle).
const crypto = require('crypto');
// Empreinte du parcours : le profil est public, le parcours en clair révélerait le défi du jour.
const pairPrint = (a, b) => crypto.createHash('sha256').update(norm(a) + '→' + norm(b)).digest('hex').slice(0, 16);

/* ===================== Niveaux (XP) et badges ===================== */
// XP : 25 par course arrivée, +10 pour une victoire en classé, +15 pour le défi du jour réussi,
// 15 par partie de quiz terminée. Niveau 1 à 100 XP, puis 50 XP de plus à chaque niveau (150, 200…).
// Badge : la page d'arrivée de chaque course réussie. Chaque nouvelle obtention = un exemplaire de plus (n),
// que l'on peut mettre aux enchères (voir « Marché » plus bas).
// Liens 🔗 : monnaie du jeu, purement fictive (ni achetable, ni convertible en argent réel).
const XP = { course: 25, rankedWin: 10, daily: 15, quiz: 15 };
const { ACH, REWARDS, classifyTitles } = require('./achievements');
const LIENS = { course: 2, rankedWin: 5, daily: 3, quiz: 1 };
const badgeKey = title => crypto.createHash('sha256').update(norm(title)).digest('hex').slice(0, 12);
// Ajoute un exemplaire d'un badge (gagné ou acheté). Tient à jour le nombre de badges distincts et la rareté.
// back : exemplaire rendu au vendeur (enchère invendue ou annulée) : ce n'est pas une nouvelle obtention,
// donc pas de nouvelle date ; si le badge avait quitté la collection, on remet ses anciennes dates.
async function addCopy(uid, key, title, when, back) {
  let isNew = false;
  await db.ref('badges/' + uid + '/' + key).transaction(b => {
    isNew = !(b && b.n);
    b = b || { t: String(title).slice(0, 200), n: 0, d: back ? (Array.isArray(back.d) ? back.d.slice(0, 10) : []) : [] };
    b.n = (b.n || 0) + 1;
    if (!back) b.d = [when || Date.now()].concat(Array.isArray(b.d) ? b.d : []).slice(0, 10); // 10 dernières dates
    return b;
  });
  if (isNew) {
    await db.ref('users/' + uid + '/badges').transaction(n => (n || 0) + 1);
    const res = await db.ref('badgeOwners/' + key).transaction(o => Object.assign({}, o || {}, { t: (o && o.t) || String(title).slice(0, 200), owners: ((o && o.owners) || 0) + 1 }));
    // Nouveau badge dans le jeu : on le classe tout de suite (pays, console, animal…) pour les Succès.
    const o = res.snapshot.val() || {};
    if (o.c === undefined) {
      try { const c = (await classifyTitles([o.t]))[o.t] || []; await db.ref('badgeOwners/' + key + '/c').set(c.join(',')); }
      catch (e) { logger.warn('Badge non classé (sera repris)', { key, error: e.message }); }
    }
  }
}
// Retire des exemplaires (vente, mise aux enchères). Échoue si le joueur n'en a pas assez.
async function removeCopies(uid, key, count) {
  let ok = false, gone = false, title = '', dates = [];
  // Note : une transaction peut d'abord recevoir « null » (cache vide) ; on renvoie alors null pour qu'elle relise la vraie valeur.
  await db.ref('badges/' + uid + '/' + key).transaction(b => {
    ok = false; gone = false;
    if (b === null) return null;
    if (!(b.n >= count)) return; // abandon : pas assez d'exemplaires
    ok = true; title = b.t; dates = Array.isArray(b.d) ? b.d.slice(0, 10) : [];
    b.n -= count;
    if (b.n <= 0) { gone = true; return null; } // dernier exemplaire : le badge quitte la collection
    return b;
  });
  if (ok && gone) {
    await db.ref('users/' + uid + '/badges').transaction(n => Math.max(0, (n || 0) - 1));
    await db.ref('badgeOwners/' + key + '/owners').transaction(n => Math.max(0, (n || 0) - 1));
    // Badge parti : s'il servait de photo de profil, on la retire.
    const av = (await db.ref('users/' + uid + '/avatar/key').once('value')).val();
    if (av === key) await db.ref('users/' + uid + '/avatar').remove();
  }
  return { ok, title, dates };
}
async function award(uid, xp, target, at, liens) {
  if (!uid || !(xp > 0)) return;
  await db.ref('users/' + uid + '/xp').transaction(v => (v || 0) + xp);
  if (liens > 0) await db.ref('users/' + uid + '/liens').transaction(v => (v || 0) + liens);
  if (target) await addCopy(uid, badgeKey(target), target, at);
}
// Quiz : 15 XP par partie terminée (une partie toutes les 45 s au plus, contre les écritures en rafale).
async function awardQuiz(uid, score, name) {
  let ok = false;
  await db.ref('users/' + uid + '/quizLastAt').transaction(t => { ok = !t || Date.now() - t > 45000; return ok ? Date.now() : t; });
  if (!ok) return;
  await award(uid, XP.quiz, null, null, LIENS.quiz);
  await quizWeekAdd(uid, score, name);
}
// Classement de la semaine du quiz (lundi → dimanche, heure suisse) : total des points, meilleur score, parties.
function weekKey(t) {
  const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date(t)) + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3);       // jeudi de la semaine (règle ISO)
  const y = d.getUTCFullYear(), jan4 = new Date(Date.UTC(y, 0, 4));
  const w = 1 + Math.round(((d - jan4) / 864e5 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return y + '-W' + String(w).padStart(2, '0');
}
async function quizWeekAdd(uid, score, name) {
  score = Math.max(0, Math.min(60000, Math.floor(score || 0))); // jusqu'à 10 000 + 50 bonus du quiz du jour × 1 000 (database.rules.json)
  if (!name) name = (await db.ref('users/' + uid + '/name').once('value')).val();
  await db.ref('quizWeek/' + weekKey(Date.now()) + '/' + uid).transaction(v => {
    v = v || {};
    v.games = (v.games || 0) + 1; v.total = (v.total || 0) + score; v.best = Math.max(v.best || 0, score);
    v.name = String(name || v.name || 'Joueur').slice(0, 16);
    return v;
  });
}

/* ===================== Succès (catégories de badges) ===================== */
// Toutes les heures : classe les badges qui ne le sont pas encore (rattrapage, et si Wikidata était indisponible).
async function jobClassifyBadges() { // lancée par « tick »
  if (!db) db = admin.database();
  const all = (await db.ref('badgeOwners').once('value')).val() || {};
  const todo = Object.keys(all).filter(k => all[k] && all[k].t && all[k].c === undefined).slice(0, 400);
  if (!todo.length) return;
  const cats = await classifyTitles(todo.map(k => all[k].t));
  const upd = {}; todo.forEach(k => { upd['badgeOwners/' + k + '/c'] = (cats[all[k].t] || []).join(','); });
  await db.ref().update(upd);
  logger.info('Badges classés', { n: todo.length });
}
// Compte, pour chaque succès, le nombre de badges différents du joueur dans la catégorie.
async function achievementCounts(uid) {
  const [mine, owners] = await Promise.all([db.ref('badges/' + uid).once('value'), db.ref('badgeOwners').once('value')]);
  const own = mine.val() || {}, cats = owners.val() || {};
  const keys = Object.keys(own).filter(k => own[k] && own[k].n > 0);
  const counts = {};
  ACH.forEach(a => { counts[a.id] = a.cat ? keys.filter(k => String((cats[k] || {}).c || '').split(',').includes(a.cat)).length : keys.length; });
  return counts;
}
// Récupérer les récompenses des paliers atteints (tous les succès d'un coup).
exports.claimAchievements = onCall({ region: 'europe-west1' }, async req => {
  if (!db) db = admin.database();
  if (!req.auth) throw new HttpsError('unauthenticated', 'Connexion requise.');
  const uid = req.auth.uid, counts = await achievementCounts(uid);
  let total = 0; const gained = [];
  for (const a of ACH) {
    const reached = a.tiers.filter(t => counts[a.id] >= t).length;
    let from = 0;
    const res = await db.ref('users/' + uid + '/ach/' + a.id).transaction(cur => { from = cur || 0; return reached > from ? reached : undefined; });
    if (!res.committed || reached <= from) continue;
    const reward = REWARDS.slice(from, reached).reduce((s, x) => s + x, 0);
    total += reward; gained.push({ id: a.id, name: a.name, tier: reached, reward });
  }
  if (total > 0) {
    await db.ref('users/' + uid + '/liens').transaction(v => (v || 0) + total);
    const ach = (await db.ref('users/' + uid + '/ach').once('value')).val() || {};
    await db.ref('users/' + uid + '/achTotal').set(Object.values(ach).reduce((s, x) => s + (x || 0), 0));
    logger.info('Succès récupérés', { uid, total, gained: gained.map(g => g.id + ':' + g.tier) });
  }
  return { total, gained, counts };
});

/* ===================== Marché : enchères ===================== */
const levelOf = xp => { let n = 0, need = 100, cur = Math.max(0, xp || 0); while (cur >= need) { cur -= need; n++; need += 50; } return n; };
const AUCTION_FEE = 0, // pas de commission : le vendeur reçoit tout le prix
  AUCTION_MAX_OPEN = 5, AUCTION_HOURS = [1, 6, 24], SNIPE_MS = 60 * 1000, SNIPE_RESET_MS = 120 * 1000;
// Marché : compte Google et niveau 1 minimum (contre les comptes invités créés en série).
async function requireMarket(req) {
  const uid = requireGoogle(req);
  const u = (await db.ref('users/' + uid).once('value')).val() || {};
  if (levelOf(u.xp) < 1) throw new HttpsError('failed-precondition', 'Le marché s’ouvre au niveau 1.');
  return { uid, name: String(u.name || 'Joueur').slice(0, 16) };
}
const validKey = k => typeof k === 'string' && /^[a-f0-9]{12}$/.test(k);

// Revente à la banque supprimée : la fonction reste en place (anciennes pages encore ouvertes) mais refuse toujours.
exports.sellBadge = onCall({ region: 'europe-west1' }, async () => {
  throw new HttpsError('failed-precondition', 'La banque ne rachète plus les badges : mets-les aux enchères.');
});

// Mettre un exemplaire aux enchères (l'exemplaire est retiré de la collection pendant la vente).
exports.createAuction = onCall({ region: 'europe-west1' }, async req => {
  if (!db) db = admin.database();
  const me = await requireMarket(req);
  const key = req.data && req.data.key, start = Math.floor((req.data && req.data.start) || 0), hours = Math.floor((req.data && req.data.hours) || 24);
  if (!validKey(key) || !(start >= 1 && start <= 100000) || !AUCTION_HOURS.includes(hours)) throw new HttpsError('invalid-argument', 'Demande invalide.');
  const open = await db.ref('auctions').orderByChild('seller').equalTo(me.uid).once('value');
  let n = 0; open.forEach(c => { if ((c.val() || {}).status === 'open') n++; });
  if (n >= AUCTION_MAX_OPEN) throw new HttpsError('resource-exhausted', 'Maximum ' + AUCTION_MAX_OPEN + ' ventes en cours.');
  const r = await removeCopies(me.uid, key, 1);
  if (!r.ok) throw new HttpsError('failed-precondition', 'Tu n’as pas ce badge.');
  const now = Date.now();
  const ref = db.ref('auctions').push();
  await ref.set({ key, t: r.title, seller: me.uid, sellerName: me.name, start, price: start, bids: 0,
    d: r.dates, createdAt: now, endsAt: now + hours * 3600e3, status: 'open' });
  logger.info('Enchère créée', { id: ref.key, uid: me.uid, key, start, hours });
  return { id: ref.key };
});

// Enchérir : la somme est bloquée tout de suite ; l'enchérisseur précédent est remboursé.
exports.bid = onCall({ region: 'europe-west1' }, async req => {
  if (!db) db = admin.database();
  const me = await requireMarket(req);
  const id = String((req.data && req.data.id) || ''), amount = Math.floor((req.data && req.data.amount) || 0);
  if (!/^[-\w]{10,30}$/.test(id) || !(amount >= 1 && amount <= 1000000)) throw new HttpsError('invalid-argument', 'Demande invalide.');
  const a0 = (await db.ref('auctions/' + id).once('value')).val();
  if (!a0 || a0.status !== 'open' || a0.endsAt <= Date.now()) throw new HttpsError('failed-precondition', 'Cette enchère est terminée.');
  if (a0.seller === me.uid) throw new HttpsError('failed-precondition', 'Tu ne peux pas enchérir sur ta propre vente.');
  // 1. Bloque la somme (échoue si le solde ne suffit pas).
  let paid = false;
  await db.ref('users/' + me.uid + '/liens').transaction(v => { paid = false; if (v === null) return null; paid = v >= amount; return paid ? v - amount : undefined; });
  if (!paid) throw new HttpsError('failed-precondition', 'Solde insuffisant.');
  // 2. Place l'offre si elle est toujours la meilleure, sinon on rembourse.
  let prev = null, why = '';
  const res = await db.ref('auctions/' + id).transaction(a => {
    prev = null; why = '';
    if (a === null) return null;
    const now = Date.now();
    if (a.status !== 'open' || a.endsAt <= now) { why = 'Cette enchère est terminée.'; return; }
    if (a.bidder === me.uid) { why = 'Tu as déjà la meilleure offre.'; return; }
    const min = a.bidder ? a.price + Math.max(1, Math.ceil(a.price * 0.05)) : a.start;
    if (amount < min) { why = 'Offre trop basse : minimum ' + min + ' 🔗.'; return; }
    if (a.bidder) prev = { uid: a.bidder, amount: a.price };
    a.price = amount; a.bidder = me.uid; a.bidderName = me.name; a.bids = (a.bids || 0) + 1;
    if (a.endsAt - now < SNIPE_MS) a.endsAt = now + SNIPE_RESET_MS; // offre dans la dernière minute : la vente repart pour 2 min
    return a;
  });
  if (!res.committed || !res.snapshot.exists() || res.snapshot.val().bidder !== me.uid) {
    await db.ref('users/' + me.uid + '/liens').transaction(v => (v || 0) + amount);
    throw new HttpsError('failed-precondition', why || 'Offre refusée.');
  }
  if (prev) await db.ref('users/' + prev.uid + '/liens').transaction(v => (v || 0) + prev.amount);
  logger.info('Enchère', { id, uid: me.uid, amount });
  return { ok: true, price: amount, endsAt: res.snapshot.val().endsAt };
});

// Annuler une vente sans offre : l'exemplaire revient au vendeur.
exports.cancelAuction = onCall({ region: 'europe-west1' }, async req => {
  if (!db) db = admin.database();
  if (!req.auth) throw new HttpsError('unauthenticated', 'Connexion requise.');
  const uid = req.auth.uid, id = String((req.data && req.data.id) || '');
  if (!/^[-\w]{10,30}$/.test(id)) throw new HttpsError('invalid-argument', 'Demande invalide.');
  let a = null;
  const res = await db.ref('auctions/' + id).transaction(x => {
    a = x ? Object.assign({}, x) : null;
    if (x === null) return null;
    if (x.seller !== uid || x.status !== 'open' || x.bidder) return;
    x.status = 'cancelled'; x.closedAt = Date.now();
    return x;
  });
  if (!res.committed || !a || a.status !== 'open' || !res.snapshot.exists() || res.snapshot.val().status !== 'cancelled') throw new HttpsError('failed-precondition', 'Impossible d’annuler (déjà une offre, ou vente terminée).');
  await addCopy(uid, a.key, a.t, Date.now(), { d: a.d });
  return { ok: true };
});

// Toutes les 5 minutes : clôture des enchères échues (badge à l'acheteur, tout le prix au vendeur).
async function closeAuction(id) {
  let a = null;
  const res = await db.ref('auctions/' + id).transaction(x => {
    a = x ? Object.assign({}, x) : null;
    if (x === null) return null;
    if (x.status !== 'open' || x.endsAt > Date.now()) return;
    x.status = 'closing'; return x;
  });
  if (!res.committed || !a || a.status !== 'open' || !res.snapshot.exists() || res.snapshot.val().status !== 'closing') return null;
  const now = Date.now();
  if (a.bidder) {
    const gain = Math.floor(a.price * (1 - AUCTION_FEE));
    await addCopy(a.bidder, a.key, a.t, now);
    await db.ref('users/' + a.seller + '/liens').transaction(v => (v || 0) + gain);
    await db.ref('auctions/' + id).update({ status: 'sold', closedAt: now, sellerGain: gain });
    return 'vendu';
  }
  await addCopy(a.seller, a.key, a.t, now, { d: a.d }); // rendu au vendeur, pas compté comme obtenu
  await db.ref('auctions/' + id).update({ status: 'unsold', closedAt: now });
  return 'invendu';
}
async function jobCloseAuctions() { // lancée par « tick »
  if (!db) db = admin.database();
  const snap = await db.ref('auctions').orderByChild('status').equalTo('open').once('value');
  const due = []; snap.forEach(c => { if ((c.val() || {}).endsAt <= Date.now()) due.push(c.key); });
  for (const id of due) { const r = await closeAuction(id).catch(e => { logger.error('Clôture échouée', { id, error: e.message }); return null; }); if (r) logger.info('Enchère close', { id, r }); }
  // Ventes terminées depuis plus de 7 jours : effacées.
  const old = await db.ref('auctions').orderByChild('closedAt').endAt(Date.now() - 7 * 864e5).limitToFirst(500).once('value');
  const upd = {}; old.forEach(c => { if (c.val() && c.val().closedAt) upd['auctions/' + c.key] = null; });
  if (Object.keys(upd).length) await db.ref().update(upd);
}
// Compteur public des parties jouées (affiché sous le bouton Instagram) : course = chaque partie inscrite
// dans l'historique d'un joueur (solo, défi du jour, entre amis, classée), quiz = chaque quiz terminé.
async function countGame(kind) {
  try { await db.ref('counters/' + kind).transaction(n => (n || 0) + 1); } catch (e) { logger.warn('Compteur non mis à jour', { kind, error: e.message }); }
}
// Première mise en place : total d'après les données existantes (l'historique est limité en nombre de parties par joueur,
// on prend alors le nombre de parties comptées sur son profil s'il est plus grand). Une seule fois.
async function initCounters() {
  if ((await db.ref('counters/init').once('value')).val()) return;
  const val = async p => (await db.ref(p).once('value')).val() || {};
  const [users, history, quizSolo, quizDaily] = await Promise.all(['users', 'history', 'quizSolo', 'quizDaily'].map(val));
  let course = 0, quiz = 0;
  new Set(Object.keys(users).concat(Object.keys(history))).forEach(uid => {
    const u = users[uid] || {}, h = Object.keys(history[uid] || {}).length;
    course += Math.max(h, (u.soloDone || 0) + (u.games || 0));
  });
  Object.values(quizSolo).forEach(o => { quiz += Object.keys(o || {}).length; });
  Object.values(quizDaily).forEach(o => Object.values(o || {}).forEach(x => { if (x && x.res) quiz++; }));
  await db.ref('counters').transaction(cur => (cur && cur.init) ? undefined : { course, quiz, init: true });
  logger.info('Compteur de parties initialisé', { course, quiz });
}
// Fonds animés (bannières) : un 10/10 au quiz débloque celui qui a été joué. Même liste que dans fx.js.
const FX_IDS = ['arbre', 'flocon', 'triangle', 'julia', 'dragon', 'fougere', 'pi', 'veille', 'alphabets', 'hyperespace', 'vie', 'tournesol'];
// Bannières rares, à partir du 1er janvier 2027 : seulement si le joueur a déjà toutes celles de FX_IDS (liste RARE de fx.js).
const FX_RARE = ['galaxie', 'aurore', 'lorenz', 'vitrail', 'neon', 'serpent', 'chladni', 'molecules', 'solitaire', 'invasion', 'blocs', 'echecs'], FX_RARE_FROM = Date.parse('2027-01-01T00:00:00+01:00');
// Quiz du jour : seulement avec un 10/10 au quiz du jour (liste DAILY de fx.js).
const FX_DAILY = ['toile', 'nuee', 'lucioles', 'systeme', 'labyrinthe'];
// Événements : offertes à qui termine un quiz (solo, entre amis ou du jour) pendant la période (liste EVENT de fx.js).
const FX_EVENT = [{ id: 'nouvelan', from: Date.parse('2027-01-01T00:00:00+01:00'), to: Date.parse('2027-01-08T00:00:00+01:00') }];
// Exploit : Trou noir, pour 10 bonnes réponses en mort subite dans une partie (champ bonus de EVENT dans fx.js).
const FX_BONUS = { id: 'trounoir', bonus: 10 };
// Meilleure partie, sur 20 (10 questions + 10 en mort subite), affichée à la place de la bannière tant qu'elle n'est pas gagnée : users/<uid>/qn/trounoir.
const bestOf = v => (v && !v.m ? Math.min(10 + FX_BONUS.bonus, (v.ok || 0) + (v.ok === 10 ? v.bonus || 0 : 0)) : 0);
async function saveBest(uid, v) {
  const ref = db.ref('users/' + uid + '/qn/' + FX_BONUS.id);
  let best = bestOf(v);
  // Première fois : on reprend la meilleure des parties solo déjà jouées.
  if ((await ref.once('value')).val() === null) best = Math.max(best, ...Object.values((await db.ref('quizSolo/' + uid).once('value')).val() || {}).map(bestOf));
  if (best) await ref.transaction(x => Math.max(x || 0, best));
}
async function grantEvent(uid, v) {
  const now = Date.now();
  for (const e of FX_EVENT) if (now >= e.from && now < e.to + 6e4) await db.ref('users/' + uid + '/fx/' + e.id).transaction(t => t || now); // une minute de marge pour l'enregistrement
  if (v.ok === 10 && !v.m && v.bonus >= FX_BONUS.bonus) await db.ref('users/' + uid + '/fx/' + FX_BONUS.id).transaction(t => t || now);
}
// Bordures (liste BORDERS de fx.js) : seulement au quiz, en mort subite. Chaque bonne réponse vaut 1 chance sur 50 (2 %),
// ou 1 sur 40 (2,5 %) si la série 1 était déjà complète avant la partie : le solo est alors plus difficile. 50 (ou 40) bonnes réponses la garantissent.
const BD_IDS = ['or', 'arcenciel', 'neon', 'braise', 'glace', 'pixels'], BD_ODDS = 50, BD_ODDS_S1 = 40;
async function grantBorder(uid, v) {
  if (v.ok !== 10 || v.m || !(v.bonus > 0)) return;
  const fx = (await db.ref('users/' + uid + '/fx').once('value')).val() || {};
  if (Math.random() * (FX_IDS.every(id => fx[id]) ? BD_ODDS_S1 : BD_ODDS) >= v.bonus) return;
  const own = (await db.ref('users/' + uid + '/bd').once('value')).val() || {}, left = BD_IDS.filter(id => !own[id]);
  if (!left.length) return;
  const id = left[Math.floor(Math.random() * left.length)];
  await db.ref('users/' + uid + '/bd/' + id).transaction(t => t || Date.now());
  logger.info('Bordure gagnée', { uid, id, bonus: v.bonus });
}
// Bannières à compteur (liste COUNT de fx.js) : n bonnes réponses d'un thème, toutes parties de quiz confondues. Compteurs : users/<uid>/qn/<id>.
const FX_COUNT = [{ id: 'globe', cats: ['drapeau', 'capitale', 'fleuve', 'montagne'], n: 100 }, { id: 'bobine', cats: ['film'], n: 50 }, { id: 'faune', cats: ['animal'], n: 50 }];
// Thème de chaque question, lu dans la banque du site et gardé en mémoire (relu si une question est inconnue, au plus toutes les 10 minutes).
let quizCats = null, quizCatsAt = 0;
async function loadQuizCats() {
  const r = await fetch('https://wikiduel.ch/quiz-data/questions.json', { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('banque de questions : HTTP ' + r.status);
  quizCats = new Map((await r.json()).items.map(i => [i.id, i.c])); quizCatsAt = Date.now();
}
async function countAnswers(uid, v) {
  try {
    await saveBest(uid, v);
    const ids = String(v.q || '').split(','), marks = String(v.marks || '');
    if (!v.q || ids.length !== marks.length) return;
    const good = [...new Set(ids.filter((id, i) => marks[i] === '1'))]; // une même question ne compte qu'une fois par partie
    if (!good.length) return;
    if (!quizCats || (good.some(id => !quizCats.has(id)) && Date.now() - quizCatsAt > 6e5)) await loadQuizCats();
    for (const f of FX_COUNT) {
      const k = good.filter(id => f.cats.includes(quizCats.get(id))).length;
      if (!k) continue;
      const n = (await db.ref('users/' + uid + '/qn/' + f.id).transaction(x => Math.min(f.n, (x || 0) + k))).snapshot.val();
      if (n >= f.n) await db.ref('users/' + uid + '/fx/' + f.id).transaction(t => t || Date.now());
    }
  } catch (e) { logger.error('Compteurs du quiz', { uid, message: e.message }); }
}
async function grantFx(uid, v, daily) {
  await grantEvent(uid, v);
  await grantBorder(uid, v);
  const rare = FX_RARE.includes(v.fx);
  if (v.ok !== 10 || v.m || !(rare || FX_IDS.includes(v.fx) || (daily && FX_DAILY.includes(v.fx)))) return;
  if (rare) {
    const own = (await db.ref('users/' + uid + '/fx').once('value')).val() || {};
    if (Date.now() < FX_RARE_FROM || !FX_IDS.every(id => own[id])) { logger.warn('Bannière rare refusée', { uid, fx: v.fx }); return; }
  }
  await db.ref('users/' + uid + '/fx/' + v.fx).transaction(t => t || Date.now());
}
exports.quizSoloXp = onValueCreated(Object.assign({ ref: '/quizSolo/{uid}/{id}' }, DB_OPTS), async event => {
  if (!db) db = admin.database();
  const v = event.data.val() || {};
  await grantFx(event.params.uid, v);
  await countAnswers(event.params.uid, v);
  await countGame('quiz');
  await awardQuiz(event.params.uid, v.score, v.name);
});
exports.quizDailyXp = onValueCreated(Object.assign({ ref: '/quizDaily/{date}/{uid}/res' }, DB_OPTS), async event => {
  if (!db) db = admin.database();
  const v = event.data.val() || {};
  await grantFx(event.params.uid, v, true);
  await countAnswers(event.params.uid, v);
  await countGame('quiz');
  const name = (await db.ref('quizDaily/' + event.params.date + '/' + event.params.uid + '/name').once('value')).val();
  await awardQuiz(event.params.uid, v.score, name);
  await bumpStreak(event.params.uid, event.params.date, name); // le quiz du jour compte aussi pour la série
});
exports.pruneSoloHistory = onValueCreated(Object.assign({ ref: '/history/{uid}/{key}' }, DB_OPTS), async event => {
  if (!db) db = admin.database();
  const v = event.data.val();
  const uid = event.params.uid;
  if (v && v.at) await countGame('course'); // toute partie de course (solo, du jour, entre amis, classée)
  if (!v || v.mode !== 'solo') return;
  await pruneHistory(uid);
  if (!v.finished || !Array.isArray(v.path)) return;
  let err;
  try { err = await checkPath(v.path, v.start, v.target); } catch (e) { err = 'vérification impossible'; }
  if (err) { logger.warn('Partie solo non comptée', { uid, raison: err }); return; }
  const print = pairPrint(v.start, v.target);
  let counted = false;
  await db.ref('users/' + uid).transaction(u => {
    u = u || {};
    delete u.soloDay; // ancien plafond journalier, supprimé
    counted = u.soloLast !== print;
    if (!counted) return u; // même parcours que la partie précédente : non compté
    u.soloLast = print;
    u.soloDone = (u.soloDone || 0) + 1;
    if (!u.name && v.name) u.name = String(v.name).slice(0, 16);
    return u;
  });
  if (!counted) { logger.info('Partie solo non comptée : même parcours rejoué à la suite', { uid }); return; }
  // Course solo (ou défi du jour) réussie : XP et badge de la page d'arrivée.
  await award(uid, XP.course + (v.daily ? XP.daily : 0), v.target, typeof v.at === 'number' ? v.at : Date.now(),
    LIENS.course + (v.daily ? LIENS.daily : 0));
});

exports.rateRound = onValueWritten(
  { ref: '/rooms/{code}/status', region: 'europe-west1', instance: 'wikiduel-default-rtdb', secrets: [VAPID_PRIVATE_KEY] },
  async event => {
    if (event.data.after.val() !== 'done' || event.data.before.val() !== 'playing') return;
    if (!db) db = admin.database();
    const code = event.params.code;
    const room = (await db.ref('rooms/' + code).once('value')).val();
    if (!room || !room.round) return;
    const round = room.round;

    // Verrou : une manche n'est traitée qu'une seule fois.
    const lock = await db.ref('results/' + code + '/' + round + '/state').transaction(cur => cur ? undefined : 'calcul');
    if (!lock.committed) return;

    try {
      // Chemins : privés en classé (paths/), dans le salon entre amis. Rythme des clics : pathTimes/.
      const privatePaths = room.ranked ? ((await db.ref('paths/' + code).once('value')).val() || {}) : {};
      const pathTimes = room.ranked ? ((await db.ref('pathTimes/' + code).once('value')).val() || {}) : {};
      const entries = Object.keys(room.players || {})
        .map(uid => {
          const p = room.players[uid];
          const path = room.ranked ? (Array.isArray(privatePaths[uid]) ? privatePaths[uid] : [room.start]) : p.path;
          return Object.assign({ uid }, p, { path });
        })
        // Participants : chemin de cette manche (il part du départ).
        .filter(p => Array.isArray(p.path) && norm(p.path[0]) === norm(room.start));

      if (!room.ranked) {
        await archiveRound(code, room, entries, { winnerId: room.winnerId });
        await db.ref('results/' + code + '/' + round).set({ state: 'archivée' });
        return;
      }

      if (room.rgMake) { await rateRgMake(code, room, entries, pathTimes); return; }
      if (room.ghost && room.ghost.rg) { await rateRgRound(code, room, entries); return; }
      if (room.ghost) { await rateGhostRound(code, room, entries, pathTimes); return; }

      const paths = {};
      entries.forEach(p => { paths[p.uid] = p.path; });
      const verdicts = {};
      for (const p of entries) {
        if (!p.finishedAt) { verdicts[p.uid] = p.gaveUp ? 'abandon' : 'pas arrivé'; continue; }
        const err = await checkPath(p.path, room.start, room.target);
        verdicts[p.uid] = err ? 'invalide : ' + err : 'ok';
      }

      const winners = entries.filter(p => verdicts[p.uid] === 'ok').sort((a, b) => a.finishedAt - b.finishedAt);
      if (entries.length < 2 || winners.length === 0) {
        await db.ref('results/' + code + '/' + round).set({ state: 'non classée', reason: entries.length < 2 ? 'moins de 2 joueurs' : 'personne n\'est arrivé', verdicts, paths });
        await archiveRound(code, room, entries, { winnerId: null, verdicts });
        return;
      }

      // Rang : arrivés valides dans l'ordre d'arrivée, puis tous les autres à égalité.
      const ranks = {};
      winners.forEach((p, i) => { ranks[p.uid] = i + 1; });
      const userSnaps = await Promise.all(entries.map(p => db.ref('users/' + p.uid).once('value')));
      const rated = entries.map((p, i) => {
        const u = userSnaps[i].val() || {};
        return { uid: p.uid, name: u.name || p.name, elo: u.elo || ELO_START, games: u.games || 0, wins: u.wins || 0, rank: ranks[p.uid] || winners.length + 1 };
      });
      const deltas = eloDeltas(rated);

      const updates = {};
      const changes = {};
      rated.forEach(p => {
        const after = Math.max(100, p.elo + deltas[p.uid]);
        updates['users/' + p.uid + '/elo'] = after;
        updates['users/' + p.uid + '/games'] = p.games + 1;
        updates['users/' + p.uid + '/wins'] = p.wins + (p.rank === 1 ? 1 : 0);
        if (!userSnaps[rated.indexOf(p)].child('name').exists()) updates['users/' + p.uid + '/name'] = String(p.name || 'Joueur').slice(0, 16);
        changes[p.uid] = { before: p.elo, after, delta: after - p.elo, rank: p.rank };
      });
      // Les chemins sont révélés à la fin, via les résultats.
      updates['results/' + code + '/' + round] = { state: 'classée', changes, verdicts, paths, at: admin.database.ServerValue.TIMESTAMP };
      await db.ref().update(updates);
      logger.info('Manche notée', { code, round, changes });
      await archiveRound(code, room, entries, { winnerId: winners[0].uid, verdicts, changes });
      // Chaque course valide rejoint la réserve de fantômes.
      for (const p of entries) {
        if (verdicts[p.uid] !== 'ok') continue;
        const r = rated.find(x => x.uid === p.uid);
        await addGhost({ uid: p.uid, name: r.name, elo: r.elo, start: room.start, target: room.target, path: p.path,
          time: p.finishedAt - room.startedAt, steps: pathTimes[p.uid], src: 'classée' });
      }
    } catch (e) {
      logger.error('Échec de la notation', { code, round, error: e.message });
      await db.ref('results/' + code + '/' + round).set({ state: 'erreur', reason: e.message });
    }
  }
);

/* ===================== Fantômes (classé quand personne n'est disponible) ===================== */
// Un fantôme = une vraie course déjà jouée et vérifiée : parcours, temps et rythme des clics.
// Les fantômes ne sont lisibles que par le serveur (le parcours reste secret jusqu'au départ).
const GHOST_WAIT_ELO_SPAN = 400;

async function addGhost(g) {
  if (!g || !(g.time > 0) || !Array.isArray(g.path) || g.path.length < 2) return;
  const clicks = g.path.length - 1;
  // Heure de chaque clic (ms depuis le départ). À défaut, clics répartis régulièrement.
  let steps = Array.isArray(g.steps) ? g.steps.map(Number).filter(x => x >= 0).sort((a, b) => a - b) : [];
  if (steps.length !== clicks) steps = Array.from({ length: clicks }, (_, i) => Math.round(g.time * (i + 1) / clicks));
  steps = steps.map(x => Math.min(x, g.time));
  steps[clicks - 1] = g.time; // le dernier clic = l'arrivée
  await db.ref('ghosts').push({
    uid: g.uid, name: String(g.name || 'Joueur').slice(0, 16), elo: Math.round(g.elo || ELO_START),
    start: g.start, target: g.target, time: Math.round(g.time), clicks, steps, src: g.src || '', at: Date.now()
  });
}

// Parcours déjà joués par un joueur (historique + défis du jour) : jamais proposés en fantôme.
async function playedPrints(uid) {
  const [hist, runs] = await Promise.all([db.ref('history/' + uid).once('value'), db.ref('dailyRuns').once('value')]);
  const set = new Set();
  hist.forEach(c => { const v = c.val() || {}; if (v.start && v.target) set.add(pairPrint(v.start, v.target)); });
  const days = [];
  runs.forEach(d => { if (d.hasChild(uid)) days.push(d.key); });
  const daySnaps = await Promise.all(days.map(k => db.ref('daily/' + k).once('value')));
  daySnaps.forEach(s => { const v = s.val(); if (v && v.start) set.add(pairPrint(v.start, v.target)); });
  return set;
}

function requireGoogle(req) {
  if (!req.auth || req.auth.token.firebase.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'Connecte-toi avec Google pour jouer en classé.');
  }
  return req.auth.uid;
}

// Appelé par le jeu après 8 s de file : propose un fantôme (sans révéler le parcours).
exports.findGhost = onCall({ region: 'europe-west1' }, async req => {
  if (!db) db = admin.database();
  const uid = requireGoogle(req);
  if (!(await db.ref('queue/' + uid).once('value')).exists()) throw new HttpsError('failed-precondition', 'Tu n’es plus dans la file d’attente.');
  const [userSnap, ghostsSnap, played] = await Promise.all([db.ref('users/' + uid).once('value'), db.ref('ghosts').once('value'), playedPrints(uid)]);
  const myElo = (userSnap.val() || {}).elo || ELO_START;
  // Le parcours du défi du jour en cours n'est jamais proposé en fantôme.
  const today = (await db.ref('daily/' + new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date())).once('value')).val();
  if (today && today.start) played.add(pairPrint(today.start, today.target));
  const list = [];
  ghostsSnap.forEach(c => {
    const g = c.val();
    if (!g || g.uid === uid || played.has(pairPrint(g.start, g.target))) return;
    list.push(Object.assign({ id: c.key, gap: Math.abs((g.elo || ELO_START) - myElo) }, g));
  });
  if (!list.length) return { found: false };
  list.sort((a, b) => a.gap - b.gap);
  // Un peu de variété parmi les plus proches (même écart d'Elo maximal).
  const close = list.filter(g => g.gap <= Math.max(list[0].gap, GHOST_WAIT_ELO_SPAN / 4)).slice(0, 5);
  const g = close[Math.floor(Math.random() * close.length)];
  return { found: true, id: g.id, name: g.name, elo: g.elo, clicks: g.clicks, time: g.time };
});

// Le joueur accepte : on le retire de la file et on crée la course contre le fantôme.
exports.startGhost = onCall({ region: 'europe-west1' }, async req => {
  if (!db) db = admin.database();
  const uid = requireGoogle(req);
  const id = String((req.data && req.data.ghostId) || '');
  if (!/^[-\w]{10,40}$/.test(id)) throw new HttpsError('invalid-argument', 'Fantôme inconnu.');
  const g = (await db.ref('ghosts/' + id).once('value')).val();
  if (!g || g.uid === uid) throw new HttpsError('not-found', 'Ce fantôme n’est plus disponible.');
  if ((await playedPrints(uid)).has(pairPrint(g.start, g.target))) throw new HttpsError('failed-precondition', 'Tu as déjà joué ce parcours.');
  const todayDaily = (await db.ref('daily/' + new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date())).once('value')).val();
  if (todayDaily && pairPrint(todayDaily.start, todayDaily.target) === pairPrint(g.start, g.target)) {
    throw new HttpsError('failed-precondition', 'Ce parcours est celui du défi du jour.');
  }
  // Retrait de la file (si un vrai adversaire l'a déjà apparié, on s'arrête là).
  let entry = null;
  await db.ref('queue/' + uid).transaction(cur => { entry = cur; return null; });
  if (!entry) throw new HttpsError('failed-precondition', 'Un adversaire vient d’être trouvé, ou tu as quitté la file.');
  let code = null;
  for (let i = 0; i < 8 && !code; i++) {
    const c = makeCode();
    const r = await db.ref('rooms/' + c).transaction(cur => cur ? undefined : { hostId: 'server' });
    if (r.committed) code = c;
  }
  if (!code) throw new HttpsError('unavailable', 'Aucun salon libre, réessaie.');
  const now = Date.now();
  await db.ref().update({
    ['rooms/' + code]: {
      hostId: 'server', ranked: true, status: 'playing', round: 1, start: g.start, target: g.target,
      startedAt: now + COUNTDOWN, createdAt: now,
      ghost: { id, name: g.name, elo: g.elo, time: g.time, clicks: g.clicks, steps: g.steps },
      players: { [uid]: { name: String(entry.name || 'Joueur').slice(0, 16), joinedAt: now, online: false, clicks: 0 } }
    },
    ['matches/' + uid]: { code, at: now }
  });
  logger.info('Course contre un fantôme', { code, uid, fantome: id });
  return { code };
});

// Notation d'une course contre un fantôme : gagnée si arrivée valide avant le temps du fantôme.
// Elo compté à moitié ; le joueur que représente le fantôme n'est pas touché.
async function rateGhostRound(code, room, entries, pathTimes) {
  const g = room.ghost, round = room.round;
  const p = entries[0] || (() => { const uid = Object.keys(room.players || {})[0]; return uid ? Object.assign({ uid, path: [room.start] }, room.players[uid]) : null; })();
  if (!p) { await db.ref('results/' + code + '/' + round).set({ state: 'non classée', reason: 'aucun joueur' }); return; }
  let verdict = !p.finishedAt ? (p.gaveUp ? 'abandon' : 'pas arrivé') : null;
  if (!verdict) { const err = await checkPath(p.path, room.start, room.target); verdict = err ? 'invalide : ' + err : 'ok'; }
  const myTime = p.finishedAt ? p.finishedAt - room.startedAt : null;
  const won = verdict === 'ok' && myTime < g.time;
  const u = (await db.ref('users/' + p.uid).once('value')).val() || {};
  const me = { uid: p.uid, elo: u.elo || ELO_START, games: u.games || 0, rank: won ? 1 : 2 };
  const ghost = { uid: '__ghost', elo: g.elo || ELO_START, games: 99, rank: won ? 2 : 1 };
  const delta = Math.round(eloDeltas([me, ghost])[p.uid] / 2);
  const after = Math.max(100, me.elo + delta);
  const changes = { [p.uid]: { before: me.elo, after, delta: after - me.elo, rank: me.rank } };
  const verdicts = { [p.uid]: verdict };
  const upd = {
    ['users/' + p.uid + '/elo']: after,
    ['users/' + p.uid + '/games']: me.games + 1,
    ['users/' + p.uid + '/wins']: (u.wins || 0) + (won ? 1 : 0),
    ['results/' + code + '/' + round]: { state: 'classée', ghost: { name: g.name, time: g.time, clicks: g.clicks, won: !won },
      changes, verdicts, paths: { [p.uid]: p.path }, at: admin.database.ServerValue.TIMESTAMP }
  };
  // Un fantôme battu quitte la réserve (la course du vainqueur la rejoint juste après).
  if (won && g.id) upd['ghosts/' + g.id] = null;
  await db.ref().update(upd);
  logger.info('Course contre fantôme notée', { code, uid: p.uid, gagnee: won, delta: after - me.elo });
  await archiveRound(code, room, [p], { winnerId: won ? p.uid : null, verdicts, changes, opponents: ['Fantôme de ' + g.name] });
  if (verdict === 'ok') {
    await addGhost({ uid: p.uid, name: u.name || p.name, elo: me.elo, start: room.start, target: room.target, path: p.path,
      time: myTime, steps: pathTimes[p.uid], src: 'fantôme' });
  }
}

/* ===================== Fantômes classés (créés exprès par les joueurs) ===================== */
// Un joueur court un parcours mystère tiré par le serveur ; sa course devient un « fantôme classé » (rghosts/)
// que les autres joueurs choisissent dans une liste. Différences avec les fantômes automatiques (ghosts/) :
//  - 3 fantômes classés en même temps par joueur, chacun vit 7 jours ;
//  - l'Elo compte pour les deux joueurs (le créateur gagne ou perd comme s'il avait couru) ;
//  - battu, le fantôme disparaît ; après 3 victoires, il prend sa retraite (supprimé aussi).
// Départ, cible, temps et clics restent secrets jusqu'au départ de la course.
const RG_MAX = 3, RG_LIFE = 7 * 864e5, RG_MAX_WINS = 3;
// Écart d'Elo pris en compte plafonné à ±100 : la chance attendue reste entre 36 % et 64 %.
// Ainsi 2 victoires d'un fantôme rapportent toujours plus que la défaite qui le supprime
// (2 × 0,36 > 0,64), quel que soit l'écart d'Elo, tout en gardant un petit effet de l'écart.
const RG_ELO_CAP = 100;
function rgExpected(a, b) { const d = Math.max(-RG_ELO_CAP, Math.min(RG_ELO_CAP, b - a)); return 1 / (1 + Math.pow(10, d / 400)); }
function rgDelta(p, opp, score) { const k = p.games < 10 ? 40 : 20; return Math.round(k * (score - rgExpected(p.elo, opp.elo))); }
const rgCall = fn => onCall({ region: 'europe-west1' }, async req => { if (!db) db = admin.database(); return fn(req, requireGoogle(req)); });

// Fantômes classés encore en vie d'un joueur, et course de création en cours (au plus une).
async function rgMine(uid, now) {
  const [snap, making] = await Promise.all([
    db.ref('rghosts').orderByChild('uid').equalTo(uid).once('value'),
    db.ref('users/' + uid + '/rgMaking').once('value').then(s => s.val())
  ]);
  const list = [];
  snap.forEach(c => { const g = c.val(); if (g && g.expiresAt > now) list.push(Object.assign({ id: c.key }, g)); });
  let pending = null;
  if (making && making.code && now - (making.at || 0) < 30 * 60e3) {
    const st = (await db.ref('rooms/' + making.code + '/status').once('value')).val();
    if (st === 'playing') pending = making.code;
  }
  return { list, pending };
}

// Les deux listes de l'écran « Fantômes classés ». Rien de secret n'est envoyé pour les fantômes des autres.
exports.rgList = rgCall(async (req, uid) => {
  const now = Date.now();
  const [all, played, today] = await Promise.all([
    db.ref('rghosts').orderByChild('expiresAt').startAt(now).once('value'),
    playedPrints(uid),
    db.ref('daily/' + new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date())).once('value').then(s => s.val())
  ]);
  if (today && today.start) played.add(pairPrint(today.start, today.target));
  const raw = [];
  all.forEach(c => { const g = c.val(); if (g) raw.push(Object.assign({ id: c.key }, g)); });
  // Elo actuel des créateurs (c'est lui qui est en jeu).
  const owners = [...new Set(raw.map(g => g.uid))];
  const elos = {};
  await Promise.all(owners.map(o => db.ref('users/' + o + '/elo').once('value').then(s => { elos[o] = s.val() || ELO_START; })));
  const meU = (await db.ref('users/' + uid).once('value')).val() || {};
  const myElo = meU.elo || ELO_START, meR = { elo: myElo, games: meU.games || 0 };
  const others = raw.filter(g => g.uid !== uid && !(g.tried && g.tried[uid]) && !played.has(pairPrint(g.start, g.target)))
    // Enjeu pour moi : Elo gagné si je bats le fantôme, perdu sinon.
    .map(g => ({ id: g.id, name: g.name, elo: elos[g.uid], expiresAt: g.expiresAt, wins: g.wins || 0,
      win: rgDelta(meR, { elo: elos[g.uid] }, 1), lose: rgDelta(meR, { elo: elos[g.uid] }, 0) }))
    .sort((a, b) => Math.abs(a.elo - myElo) - Math.abs(b.elo - myElo) || a.expiresAt - b.expiresAt).slice(0, 60);
  const { list, pending } = await rgMine(uid, now);
  const mine = list.sort((a, b) => b.createdAt - a.createdAt).map(g => ({ id: g.id, expiresAt: g.expiresAt, wins: g.wins || 0,
    races: Object.keys(g.tried || {}).length, start: g.start, target: g.target, time: g.time, clicks: g.clicks }));
  return { others, mine, pending, max: RG_MAX, elo: myElo };
});

// Cibles à ne pas retirer tout de suite : celles des fantômes classés présents et des 30 dernières parties du joueur.
async function rgRecentTargets(uid) {
  const [ghosts, hist] = await Promise.all([db.ref('rghosts').once('value'), db.ref('history/' + uid).orderByChild('at').limitToLast(30).once('value')]);
  const set = new Set();
  [ghosts, hist].forEach(s => s.forEach(c => { const t = (c.val() || {}).target; if (t) set.add(t); }));
  return set;
}
// Parcours au hasard, jamais joué par ce joueur ; la cible est nouvelle aussi, sauf si la réserve est trop petite.
function drawRgPair(pool, played, recent) {
  const one = () => pool[Math.floor(Math.random() * pool.length)];
  let start, target;
  for (let i = 0; i < 100; i++) {
    start = one(); target = one();
    if (start !== target && !played.has(pairPrint(start, target)) && (i >= 50 || !recent.has(target))) break;
  }
  return { start, target };
}

// « Créer un fantôme classé » : le serveur tire un parcours inédit et lance une course pour le créateur.
exports.rgCreate = rgCall(async (req, uid) => {
  const now = Date.now();
  const { list, pending } = await rgMine(uid, now);
  if (pending) return { code: pending }; // une course de création déjà en cours : on la reprend
  if (list.length >= RG_MAX) throw new HttpsError('resource-exhausted', 'Tu as déjà ' + RG_MAX + ' fantômes classés en jeu.');
  const [pool, played, u] = await Promise.all([getPool(), playedPrints(uid), db.ref('users/' + uid).once('value').then(s => s.val() || {})]);
  const { start, target } = drawRgPair(pool, played, await rgRecentTargets(uid));
  let code = null;
  for (let i = 0; i < 8 && !code; i++) {
    const c = makeCode();
    const r = await db.ref('rooms/' + c).transaction(cur => cur ? undefined : { hostId: 'server' });
    if (r.committed) code = c;
  }
  if (!code) throw new HttpsError('unavailable', 'Aucun salon libre, réessaie.');
  const name = String(u.name || (req.data && req.data.name) || 'Joueur').slice(0, 16);
  await db.ref().update({
    ['rooms/' + code]: { hostId: 'server', ranked: true, rgMake: true, status: 'playing', round: 1, start, target,
      startedAt: now + COUNTDOWN, createdAt: now, players: { [uid]: { name, joinedAt: now, online: false, clicks: 0 } } },
    ['users/' + uid + '/rgMaking']: { code, at: now }
  });
  logger.info('Création d’un fantôme classé', { code, uid });
  return { code };
});

// Supprimer un de ses fantômes classés. Une course déjà lancée contre lui va au bout et compte pour les deux joueurs.
exports.rgDelete = rgCall(async (req, uid) => {
  const id = String((req.data && req.data.id) || '');
  if (!/^[-\w]{10,40}$/.test(id)) throw new HttpsError('invalid-argument', 'Fantôme inconnu.');
  const owner = (await db.ref('rghosts/' + id + '/uid').once('value')).val();
  if (!owner) return { ok: true }; // déjà battu, expiré ou supprimé
  if (owner !== uid) throw new HttpsError('permission-denied', 'Ce fantôme n’est pas à toi.');
  await db.ref('rghosts/' + id).remove();
  logger.info('Fantôme classé supprimé par son créateur', { uid, fantome: id });
  return { ok: true };
});

// Fin de la course de création : un chemin valide devient un fantôme classé.
async function rateRgMake(code, room, entries, pathTimes) {
  const round = room.round;
  const p = entries[0] || (() => { const id = Object.keys(room.players || {})[0]; return id ? Object.assign({ uid: id, path: [room.start] }, room.players[id]) : null; })();
  if (!p) { await db.ref('results/' + code + '/' + round).set({ state: 'non classée', reason: 'aucun joueur' }); return; }
  let verdict = !p.finishedAt ? (p.gaveUp ? 'abandon' : 'pas arrivé') : null;
  if (!verdict) { const err = await checkPath(p.path, room.start, room.target); verdict = err ? 'invalide : ' + err : 'ok'; }
  const u = (await db.ref('users/' + p.uid).once('value')).val() || {};
  const now = Date.now(), upd = { ['users/' + p.uid + '/rgMaking']: null };
  let id = null;
  if (verdict === 'ok') {
    const time = p.finishedAt - room.startedAt, clicks = p.path.length - 1;
    let steps = Array.isArray(pathTimes[p.uid]) ? pathTimes[p.uid].map(Number).filter(x => x >= 0).sort((a, b) => a - b) : [];
    if (steps.length !== clicks) steps = Array.from({ length: clicks }, (_, i) => Math.round(time * (i + 1) / clicks));
    steps = steps.map(x => Math.min(x, time)); steps[clicks - 1] = time;
    id = db.ref('rghosts').push().key;
    upd['rghosts/' + id] = { uid: p.uid, name: String(u.name || p.name || 'Joueur').slice(0, 16), start: room.start, target: room.target,
      time: Math.round(time), clicks, steps, createdAt: now, expiresAt: now + RG_LIFE, wins: 0 };
  }
  upd['results/' + code + '/' + round] = { state: verdict === 'ok' ? 'fantôme créé' : 'non classée',
    reason: verdict === 'ok' ? null : (verdict.indexOf('invalide') === 0 ? 'chemin ' + verdict : verdict) + ' : pas de fantôme créé',
    rg: { made: !!id, expiresAt: id ? now + RG_LIFE : null }, verdicts: { [p.uid]: verdict }, paths: { [p.uid]: p.path }, at: admin.database.ServerValue.TIMESTAMP };
  await db.ref().update(upd);
  logger.info('Course de création de fantôme classé', { code, uid: p.uid, verdict, fantome: id });
  await archiveRound(code, room, [p], { winnerId: null, verdicts: { [p.uid]: verdict }, opponents: ['Création de fantôme classé'] });
}

// Affronter un fantôme classé : le parcours n'est révélé qu'au départ, et une seule tentative par fantôme.
exports.rgStart = rgCall(async (req, uid) => {
  const id = String((req.data && req.data.id) || '');
  if (!/^[-\w]{10,40}$/.test(id)) throw new HttpsError('invalid-argument', 'Fantôme inconnu.');
  const now = Date.now();
  const g = (await db.ref('rghosts/' + id).once('value')).val();
  if (!g || !(g.expiresAt > now)) throw new HttpsError('not-found', 'Ce fantôme n’est plus disponible.');
  if (g.uid === uid) throw new HttpsError('failed-precondition', 'C’est ton propre fantôme.');
  if (g.tried && g.tried[uid]) throw new HttpsError('failed-precondition', 'Tu as déjà affronté ce fantôme.');
  if ((await playedPrints(uid)).has(pairPrint(g.start, g.target))) throw new HttpsError('failed-precondition', 'Tu as déjà joué ce parcours.');
  // Une seule tentative : marquée avant de révéler le parcours (même si on abandonne).
  const t = await db.ref('rghosts/' + id).transaction(cur => {
    if (!cur) return cur;                       // cache vide : relecture du serveur
    if (cur.tried && cur.tried[uid]) return;    // déjà tenté
    cur.tried = Object.assign({}, cur.tried, { [uid]: now }); return cur;
  });
  if (!t.committed || !t.snapshot.exists()) throw new HttpsError('failed-precondition', 'Ce fantôme n’est plus disponible.');
  const [u, ownerElo] = await Promise.all([db.ref('users/' + uid).once('value').then(s => s.val() || {}),
    db.ref('users/' + g.uid + '/elo').once('value').then(s => s.val() || ELO_START)]);
  let code = null;
  for (let i = 0; i < 8 && !code; i++) {
    const c = makeCode();
    const r = await db.ref('rooms/' + c).transaction(cur => cur ? undefined : { hostId: 'server' });
    if (r.committed) code = c;
  }
  if (!code) throw new HttpsError('unavailable', 'Aucun salon libre, réessaie.');
  const name = String(u.name || (req.data && req.data.name) || 'Joueur').slice(0, 16);
  await db.ref('rooms/' + code).set({
    hostId: 'server', ranked: true, status: 'playing', round: 1, start: g.start, target: g.target,
    startedAt: now + COUNTDOWN, createdAt: now,
    ghost: { id, rg: true, owner: g.uid, name: g.name, elo: ownerElo, time: g.time, clicks: g.clicks, steps: g.steps, wins: g.wins || 0 },
    players: { [uid]: { name, joinedAt: now, online: false, clicks: 0 } }
  });
  logger.info('Course contre un fantôme classé', { code, uid, fantome: id });
  return { code };
});

// Notation : l'Elo compte pour les deux joueurs (écart plafonné). Battu = supprimé ; 3 victoires = retraite.
async function rateRgRound(code, room, entries) {
  const g = room.ghost, round = room.round;
  const p = entries[0] || (() => { const id = Object.keys(room.players || {})[0]; return id ? Object.assign({ uid: id, path: [room.start] }, room.players[id]) : null; })();
  if (!p) { await db.ref('results/' + code + '/' + round).set({ state: 'non classée', reason: 'aucun joueur' }); return; }
  let verdict = !p.finishedAt ? (p.gaveUp ? 'abandon' : 'pas arrivé') : null;
  if (!verdict) { const err = await checkPath(p.path, room.start, room.target); verdict = err ? 'invalide : ' + err : 'ok'; }
  const myTime = p.finishedAt ? p.finishedAt - room.startedAt : null;
  const won = verdict === 'ok' && myTime < g.time;
  const [u, o] = await Promise.all([db.ref('users/' + p.uid).once('value').then(s => s.val() || {}),
    db.ref('users/' + g.owner).once('value').then(s => s.val() || {})]);
  const me = { elo: u.elo || ELO_START, games: u.games || 0 }, own = { elo: o.elo || ELO_START, games: o.games || 0 };
  const dMe = rgDelta(me, own, won ? 1 : 0), dOwn = rgDelta(own, me, won ? 0 : 1);
  const meAfter = Math.max(100, me.elo + dMe), ownAfter = Math.max(100, own.elo + dOwn);
  // Victoires du fantôme : compteur tenu par une transaction (plusieurs courses peuvent finir en même temps).
  let ghostWins = g.wins || 0, ghostGone = false;
  await db.ref('rghosts/' + g.id).transaction(cur => {
    if (!cur) { ghostGone = won; ghostWins = (g.wins || 0) + 1; return cur; } // déjà supprimé (battu entre-temps, expiré ou retiré par son créateur)
    if (won) { ghostGone = true; return null; }
    cur.wins = (cur.wins || 0) + 1; ghostWins = cur.wins;
    if (cur.wins >= RG_MAX_WINS) { ghostGone = true; return null; }
    ghostGone = false; return cur;
  });
  const changes = { [p.uid]: { before: me.elo, after: meAfter, delta: meAfter - me.elo, rank: won ? 1 : 2 },
    [g.owner]: { before: own.elo, after: ownAfter, delta: ownAfter - own.elo, rank: won ? 2 : 1 } };
  const verdicts = { [p.uid]: verdict };
  await db.ref().update({
    ['users/' + p.uid + '/elo']: meAfter, ['users/' + p.uid + '/games']: me.games + 1, ['users/' + p.uid + '/wins']: (u.wins || 0) + (won ? 1 : 0),
    ['users/' + g.owner + '/elo']: ownAfter, ['users/' + g.owner + '/games']: own.games + 1, ['users/' + g.owner + '/wins']: (o.wins || 0) + (won ? 0 : 1),
    ['results/' + code + '/' + round]: { state: 'classée', ghost: { name: g.name, time: g.time, clicks: g.clicks, won: !won, rg: true, wins: won ? (g.wins || 0) : ghostWins, gone: ghostGone },
      changes, verdicts, paths: { [p.uid]: p.path }, at: admin.database.ServerValue.TIMESTAMP }
  });
  logger.info('Course contre fantôme classé notée', { code, uid: p.uid, gagnee: won, delta: meAfter - me.elo, createur: g.owner, deltaCreateur: ownAfter - own.elo });
  await archiveRound(code, room, [p], { winnerId: won ? p.uid : null, verdicts, changes, opponents: ['Fantôme classé de ' + g.name] });
  // Le créateur voit le résultat de son fantôme dans « Mes fantômes » (10 derniers, sans le chemin de l'adversaire).
  // Pas dans history/ : ce n'est pas une partie qu'il a jouée (le compteur public ne doit pas la compter).
  await db.ref('rgNews/' + g.owner).push({ at: Date.now(), by: String(p.name || u.name || 'Joueur').slice(0, 16), won: !won,
    delta: ownAfter - own.elo, gone: ghostGone, wins: won ? (g.wins || 0) : ghostWins });
  const news = await db.ref('rgNews/' + g.owner).orderByChild('at').once('value');
  const drop = {}; let i = 0; const n = news.numChildren();
  news.forEach(c => { if (i++ < n - 10) drop[c.key] = null; });
  if (Object.keys(drop).length) await db.ref('rgNews/' + g.owner).update(drop);
  const by = String(p.name || u.name || 'Un joueur').slice(0, 16), d = ownAfter - own.elo, sign = (d >= 0 ? '+' : '−') + Math.abs(d) + ' Elo';
  await sendPush(g.owner, !won
    ? { title: '👻 Ton fantôme a battu ' + by, body: sign + (ghostGone ? ' · 3 victoires : il prend sa retraite. Crée-en un nouveau !' : ' · ' + ghostWins + ' victoire' + (ghostWins > 1 ? 's' : '') + ' à son actif.'),
        url: '/?fantomes=mes&src=fantome', tag: 'wikiduel-rg-' + g.id }
    : { title: '💥 ' + by + ' a battu ton fantôme', body: sign + ' · Crée un nouveau fantôme pour prendre ta revanche !', url: '/?fantomes=mes&src=fantome', tag: 'wikiduel-rg-' + g.id });
}

// Notification à tous les appareils abonnés d'un joueur (abonnements expirés supprimés). Jamais bloquante.
async function sendPush(uid, msg) {
  try {
    const subs = (await db.ref('pushSubs/' + uid).once('value')).val();
    if (!subs) return 0;
    const webpush = require('web-push');
    webpush.setVapidDetails('https://wikiduel.ch', VAPID_PUBLIC, VAPID_PRIVATE_KEY.value().trim());
    let sent = 0; const drop = {};
    for (const [id, s] of Object.entries(subs)) {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(msg), { TTL: 12 * 3600, urgency: 'normal' }); sent++; }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) drop['pushSubs/' + uid + '/' + id] = null; else logger.warn('Notification non envoyée', { uid, code: e.statusCode }); }
    }
    if (Object.keys(drop).length) await db.ref().update(drop);
    return sent;
  } catch (e) { logger.warn('Notification impossible', { uid, error: e.message }); return 0; }
}

// Fantômes classés arrivés au bout de leurs 7 jours (lancée par « tick », toutes les heures).
async function jobExpireRankedGhosts() {
  if (!db) db = admin.database();
  const old = await db.ref('rghosts').orderByChild('expiresAt').endAt(Date.now()).limitToFirst(500).once('value');
  const upd = {}; old.forEach(c => { upd['rghosts/' + c.key] = null; });
  if (Object.keys(upd).length) { await db.ref().update(upd); logger.info('Fantômes classés expirés supprimés', { n: Object.keys(upd).length }); }
}

/* ===================== Défi du jour ===================== */
// Le temps est mesuré par le serveur (startedAt / finishedAt = horodatage Firebase),
// le chemin est vérifié auprès de Wikipédia, puis le score entre dans dailyScores/<date>.
const DAILY_COUNTDOWN = 3000; // le compte à rebours de 3 s n'est pas compté

exports.verifyDaily = onValueCreated(Object.assign({ ref: '/dailyRuns/{date}/{uid}/finishedAt' }, DB_OPTS), async event => {
  if (!db) db = admin.database();
  const { date, uid } = event.params;
  const [daySnap, runSnap, userSnap] = await Promise.all([
    db.ref('daily/' + date).once('value'), db.ref('dailyRuns/' + date + '/' + uid).once('value'), db.ref('users/' + uid).once('value')
  ]);
  const day = daySnap.val(), run = runSnap.val();
  if (!day || !run || !run.startedAt || !run.finishedAt) return;
  const path = Array.isArray(run.path) ? run.path : [];
  let err;
  try { err = await checkPath(path, day.start, day.target); }
  catch (e) { err = 'vérification impossible'; logger.error('Défi du jour : vérification échouée', { date, uid, error: e.message }); }
  const u = userSnap.val() || {};
  await db.ref('dailyScores/' + date + '/' + uid).set({
    name: String(run.name || u.name || 'Joueur').slice(0, 16),
    time: Math.max(0, run.finishedAt - run.startedAt - DAILY_COUNTDOWN),
    clicks: Math.max(0, path.length - 1),
    valid: !err, reason: err || null,
    premium: u.premium === true,
    at: run.finishedAt
  });
  // Pas de fantôme ici : le défi du jour en cours n'est jamais proposé (voir dailyGhosts, après minuit).
  // Série de jours : un chemin refusé (triche, bug) ne compte pas.
  if (!err) await bumpStreak(uid, date, run.name);
});
// Abandon du défi du jour : la tentative compte quand même pour la série.
exports.dailyGaveUp = onValueCreated(Object.assign({ ref: '/dailyRuns/{date}/{uid}/gaveUp' }, DB_OPTS), async event => {
  if (!db) db = admin.database();
  const { date, uid } = event.params;
  const run = (await db.ref('dailyRuns/' + date + '/' + uid).once('value')).val() || {};
  if (run.startedAt && !run.finishedAt) await bumpStreak(uid, date, run.name);
});

/* ===================== Série de jours ===================== */
// Un jour compte dès qu'on a joué le défi de la course (arrivé ou abandon) OU le quiz du jour.
// +1 si la veille comptait aussi, sinon on repart à 1. Cadeaux : un badge et des Liens à 7 et 30 jours.
const STREAK_GIFTS = { 7: { t: 'Flamme olympique', liens: 20 }, 30: { t: 'Phénix', liens: 100 } };
function nextStreak(p, date) {
  if (p.dailyLast && p.dailyLast >= date) return null; // déjà compté aujourd'hui (ou jour plus ancien)
  const [y, m, d] = date.split('-').map(Number);
  const yesterday = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  const n = (p.dailyLast === yesterday ? (p.dailyStreak || 0) : 0) + 1;
  return { dailyStreak: n, dailyBest: Math.max(p.dailyBest || 0, n), dailyLast: date };
}
async function bumpStreak(uid, date, name) {
  let n = 0;
  await db.ref('users/' + uid).transaction(p => {
    p = p || {}; n = 0;
    const s = nextStreak(p, date); if (!s) return p;
    Object.assign(p, s); n = s.dailyStreak;
    if (!p.name && name) p.name = String(name).slice(0, 16);
    return p;
  });
  const gift = STREAK_GIFTS[n];
  if (!gift) return;
  // Une seule fois par palier et par jour (verrou), même si deux défis finissent en même temps.
  const lock = await db.ref('users/' + uid + '/streakGift').transaction(g => g && g.n === n && g.date === date ? undefined : { n, date, t: gift.t, liens: gift.liens, at: Date.now() });
  if (!lock.committed) return;
  await db.ref('users/' + uid + '/liens').transaction(v => (v || 0) + gift.liens);
  await addCopy(uid, badgeKey(gift.t), gift.t, Date.now());
  logger.info('Série de jours : cadeau', { uid, jours: n, badge: gift.t });
}

// Après minuit : la meilleure course valide de chaque défi terminé rejoint la réserve de fantômes.
async function addDailyGhost(date) {
  const daySnap = await db.ref('daily/' + date).once('value');
  const day = daySnap.val();
  if (!day || day.ghosted || !(day.closesAt <= Date.now())) return null;
  const scores = (await db.ref('dailyScores/' + date).once('value')).val() || {};
  const best = Object.keys(scores).map(uid => Object.assign({ uid }, scores[uid])).filter(s => s.valid)
    .sort((a, b) => a.time - b.time || a.clicks - b.clicks)[0];
  if (best) {
    const [run, u] = await Promise.all([
      db.ref('dailyRuns/' + date + '/' + best.uid).once('value').then(s => s.val() || {}),
      db.ref('users/' + best.uid).once('value').then(s => s.val() || {})
    ]);
    await addGhost({ uid: best.uid, name: best.name || u.name, elo: u.elo || ELO_START, start: day.start, target: day.target,
      path: run.path, time: best.time, steps: run.times, src: 'défi du jour ' + date });
  }
  await db.ref('daily/' + date + '/ghosted').set(true);
  return best ? best.name : '(aucune réussite)';
}
async function jobDailyGhosts() { // lancée par « tick »
  if (!db) db = admin.database();
  // Les 7 derniers jours (rattrape un jour manqué) ; chaque défi n'est traité qu'une fois (daily/<date>/ghosted).
  for (let i = 1; i <= 7; i++) {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date(Date.now() - i * 864e5));
    const who = await addDailyGhost(date);
    if (who) logger.info('Fantôme du défi du jour ajouté', { date, meilleur: who });
  }
}

/* ===================== Défis du jour automatiques (et jours thématiques) ===================== */
// Chaque soir, le serveur s'assure que les défis de demain et d'après-demain existent, et les crée sinon.
// Un parcours n'est retenu que s'il est faisable en 2 clics (vérifié lien par lien sur Wikipédia),
// sans être trop évident (cible pas sur la page de départ, peu de « ponts »), et sans pages déjà vues récemment.
const THEME_DAYS = {
  '10-31': { name: 'Halloween', emoji: '🎃', targets: ['Halloween', 'Citrouille', 'Vampire', 'Sorcellerie', 'Fantôme', 'Dracula', 'Loup-garou', 'Zombie', 'Squelette humain', 'Chauve-souris'] },
  '12-06': { name: 'Saint-Nicolas', emoji: '🎅', targets: ['Nicolas de Myre', 'Père Fouettard', 'Pain d\'épices', 'Mandarine'] },
  '12-12': { name: 'Fête de l\'Escalade', emoji: '🛡️', targets: ['Escalade (Genève)'] },
  '12-24': { name: 'Réveillon de Noël', emoji: '🎄', targets: ['Noël', 'Père Noël', 'Sapin de Noël', 'Renne', 'Bûche de Noël', 'Nativité', 'Crèche de Noël', 'Calendrier de l\'Avent'] },
  '12-25': { name: 'Noël', emoji: '🎄', targets: ['Noël', 'Père Noël', 'Sapin de Noël', 'Renne', 'Nativité', 'Marché de Noël', 'Cadeau', 'Gui (plante)'] },
  '12-31': { name: 'Saint-Sylvestre', emoji: '🎆', targets: ['Feu d\'artifice', 'Champagne (AOC)', 'Saint-Sylvestre', 'Réveillon', 'Minuit'] },
  '01-01': { name: 'Nouvel An', emoji: '🥂', targets: ['Nouvel An', 'Calendrier grégorien', 'Feu d\'artifice', 'Janvier', 'Janus'] },
  '02-14': { name: 'Saint-Valentin', emoji: '❤️', targets: ['Saint-Valentin', 'Amour', 'Cupidon', 'Rose', 'Roméo et Juliette'] },
  '03-17': { name: 'Saint-Patrick', emoji: '☘️', targets: ['Fête de la Saint-Patrick', 'Patrick d\'Irlande', 'Irlande (pays)', 'Trèfle'] },
  '05-01': { name: 'Fête du Travail', emoji: '🌼', targets: ['Fête du Travail', 'Muguet de mai', 'Muguet'] },
  '03-14': { name: 'Journée de Pi', emoji: 'π', targets: ['Pi', 'Archimède', 'Cercle', 'Nombre irrationnel'] },
  '04-01': { name: 'Poisson d\'avril', emoji: '🐟', targets: ['Poisson d\'avril', 'Canular', 'Humour'] },
  '05-04': { name: 'Star Wars Day', emoji: '✨', targets: ['Star Wars', 'Dark Vador', 'Sabre laser', 'Yoda'] },
  '06-21': { name: 'Fête de la musique', emoji: '🎵', targets: ['Fête de la musique', 'Musique', 'Solstice', 'Orchestre symphonique'] },
  '07-14': { name: '14 Juillet', emoji: '🇫🇷', targets: ['Prise de la Bastille', 'Révolution française', 'Fête nationale française', 'Marseillaise'] },
  '08-01': { name: 'Fête nationale suisse', emoji: '🇨🇭', targets: ['Fête nationale suisse', 'Pacte fédéral', 'Guillaume Tell', 'Grütli', 'Cervin'] }
};
// Pâques (date variable) : calcul grégorien classique.
function easterDate(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}
// Nouvel An chinois (calendrier lunaire : dates tirées des tables officielles).
const CHINESE_NEW_YEAR = ['2027-02-06', '2028-01-26', '2029-02-13', '2030-02-03', '2031-01-23', '2032-02-11', '2033-01-31', '2034-02-19', '2035-02-08'];
// Fête des mères en Suisse : 2e dimanche de mai.
function mothersDay(y) { const first = new Date(Date.UTC(y, 4, 1)).getUTCDay(); return '05-' + String(1 + (7 - first) % 7 + 7).padStart(2, '0'); }
function themeOf(date) {
  const md = date.slice(5);
  if (md === easterDate(+date.slice(0, 4))) return { name: 'Pâques', emoji: '🐣', targets: ['Pâques', 'Œuf de Pâques', 'Lapin de Pâques', 'Chocolat', 'Cloches de Pâques'] };
  if (CHINESE_NEW_YEAR.includes(date)) return { name: 'Nouvel An chinois', emoji: '🐉', targets: ['Nouvel An chinois', 'Calendrier chinois', 'Dragon oriental', 'Lanterne chinoise', 'Astrologie chinoise'] };
  if (md === mothersDay(+date.slice(0, 4))) return { name: 'Fête des mères', emoji: '💐', targets: ['Fête des Mères', 'Mère', 'Maternité'] };
  return THEME_DAYS[md] || null;
}
function zurichMidnightOf(date) {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess));
  return guess - (+parts.find(p => p.type === 'hour').value) * 3600e3;
}
const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const wikiGet = async params => (await fetch(WIKI + '?' + new URLSearchParams(Object.assign({ format: 'json', formatversion: '2' }, params)), { headers: { 'User-Agent': UA } })).json();
let VITAL = null;
async function vitalPool() {
  if (VITAL) return VITAL;
  const out = []; let cont = {};
  for (let i = 0; i < 12; i++) {
    const j = await wikiGet(Object.assign({ action: 'query', prop: 'links', plnamespace: '0', pllimit: 'max', titles: 'Wikipédia:Articles vitaux' }, cont));
    ((j.query.pages[0] || {}).links || []).forEach(l => out.push(l.title));
    if (!j.continue) break; cont = { plcontinue: j.continue.plcontinue };
  }
  VITAL = out.filter(t => !/^(Liste |Chronologie )/.test(t));
  return VITAL;
}
async function pageLinks(title) {
  const out = []; let cont = {}, canon = title;
  for (let i = 0; i < 8; i++) {
    const j = await wikiGet(Object.assign({ action: 'query', prop: 'links', plnamespace: '0', pllimit: 'max', redirects: '1', titles: title }, cont));
    const p = j.query.pages[0] || {}; if (p.missing) return null;
    canon = p.title; (p.links || []).forEach(l => out.push(l.title));
    if (!j.continue) break; cont = { plcontinue: j.continue.plcontinue };
  }
  return { title: canon, links: out };
}
// Pages (parmi « from ») qui contiennent un lien vers « target » : ce sont les ponts d'un chemin en 2 clics.
async function bridgesTo(from, target) {
  const bridges = [];
  for (let i = 0; i < from.length; i += 50) {
    const j = await wikiGet({ action: 'query', prop: 'links', pltitles: target, pllimit: 'max', titles: from.slice(i, i + 50).join('|') });
    (j.query.pages || []).forEach(p => { if (p.links && p.links.length) bridges.push(p.title); });
  }
  return bridges;
}
async function canonicalTitle(t) {
  const j = await wikiGet({ action: 'query', redirects: '1', titles: t });
  const p = j.query.pages[0];
  return p && !p.missing ? p.title : null;
}
async function generateDaily(date, recent) {
  const theme = themeOf(process.env.WD_THEME_DATE || date); // WD_THEME_DATE : tests uniquement
  const pool = (await vitalPool()).filter(t => !recent.has(norm(t)));
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  let targets = [];
  if (theme) for (const t of theme.targets) { const c = await canonicalTitle(t); if (c && !recent.has(norm(c))) targets.push(c); }
  let best = null;
  for (let tries = 0; tries < 25 && !best; tries++) {
    const target = targets.length ? pick(targets) : pick(pool);
    const start = pick(pool);
    if (norm(start) === norm(target)) continue;
    const s = await pageLinks(start);
    if (!s || s.links.length < 40 || s.links.length > 1500) continue;               // page trop pauvre ou « carrefour » trop facile
    if (s.links.some(l => norm(l) === norm(target))) continue;                       // cible en 1 clic : trop facile
    const bridges = await bridgesTo(s.links, target);
    const max = theme ? 60 : 25;                                                    // jours thématiques : un peu plus permissif
    if (bridges.length >= 1 && bridges.length <= max) best = { start: s.title, target, bridges: bridges.length };
  }
  if (!best) throw new Error('Aucun parcours trouvé pour le ' + date);
  return { start: best.start, target: best.target, bridges: best.bridges, theme: theme ? { name: theme.name, emoji: theme.emoji } : null };
}
async function planDays(days) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());
  const snap = await db.ref('daily').orderByKey().startAt(addDays(today, -60)).once('value');
  const all = snap.val() || {};
  const recent = new Set(); Object.values(all).forEach(d => { if (d && d.start) { recent.add(norm(d.start)); recent.add(norm(d.target)); } });
  const made = [];
  for (let i = 1; i <= days; i++) {
    const date = addDays(today, i);
    if (all[date]) continue;
    const prev = all[addDays(date, -1)] || (await db.ref('daily/' + addDays(date, -1)).once('value')).val() || {};
    const g = await generateDaily(date, recent);
    const entry = { start: g.start, target: g.target, opensAt: zurichMidnightOf(date), closesAt: zurichMidnightOf(addDays(date, 1)), n: (prev.n || 0) + 1, auto: true };
    if (g.theme) entry.theme = g.theme;
    await db.ref('daily/' + date).set(entry);
    all[date] = entry; recent.add(norm(g.start)); recent.add(norm(g.target));
    made.push(date + ' n°' + entry.n + (g.theme ? ' ' + g.theme.emoji : '') + ' (' + g.bridges + ' ponts)');
  }
  return made;
}
async function jobPlanDaily() { // lancée par « tick »
  if (!db) db = admin.database();
  const made = await planDays(2);
  logger.info('Défis du jour préparés', { crees: made });
}
// Les jours thématiques déjà programmés à l'avance reçoivent aussi leur thème (affichage seulement).
exports.planDailyNow = onCall({ region: 'europe-west1', timeoutSeconds: 300, memory: '512MiB' }, async req => {
  if (!db) db = admin.database();
  const a = req.auth;
  if (!a || !ADMIN_UIDS.includes(a.uid) || a.token.firebase.sign_in_provider !== 'google.com') throw new HttpsError('permission-denied', 'Réservé à l\'administrateur.');
  return { crees: await planDays(Math.min(14, Math.max(1, (req.data && req.data.days) || 2))) };
});

/* ===================== Aperçus de partage (WhatsApp, etc.) ===================== */
// WhatsApp ne lit pas le JavaScript : /defi et /jour renvoient une page avec les balises
// d'aperçu (titre, texte, image) puis redirigent aussitôt vers le jeu.
function escHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function fmtTime(ms, hundredths) {
  ms = Math.max(0, Number(ms) || 0);
  const s = Math.floor(ms / 1000);
  const frac = hundredths ? String(Math.floor((ms % 1000) / 10)).padStart(2, '0') : String(Math.floor((ms % 1000) / 100));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') + ',' + frac;
}

exports.sharePage = onRequest({ region: 'europe-west1' }, (req, res) => {
  const q = req.query || {};
  const clip = (v, n) => String(v || '').slice(0, n);
  const name = clip(q.n, 16) || 'Un ami';
  const start = clip(q.d, 200), target = clip(q.a, 200);
  const clicks = parseInt(q.c, 10), time = parseInt(q.t, 10);
  const daily = req.path.indexOf('/jour') === 0;
  // Défi du jour : centièmes, comme au classement du jour.
  const score = clicks >= 0 && time >= 0 ? clicks + ' clic' + (clicks > 1 ? 's' : '') + ' et ' + fmtTime(time, daily) : '';

  let title, desc, target_url;
  if (daily) {
    title = 'Défi du jour WikiDuel' + (q.no ? ' n°' + clip(q.no, 4) : '');
    // Le parcours du jour reste secret : on ne montre que le score à battre.
    desc = score
      ? name + ' a réussi le défi du jour en ' + score + '. Parcours mystère, une seule tentative : à toi de jouer !'
      : 'Un parcours Wikipédia mystère par jour, le même pour tout le monde. À toi de jouer !';
    target_url = '/';
  } else {
    title = name + ' te défie sur WikiDuel';
    desc = start && target
      ? '« ' + start + ' » → « ' + target + ' »' + (score ? ' en ' + score : '') + ', uniquement avec les liens de Wikipédia. Tu fais mieux ?'
      : 'Relie deux pages Wikipédia en cliquant uniquement sur les liens. Tu fais mieux ?';
    const p = new URLSearchParams({ defi: '1', d: start, a: target, c: String(q.c || ''), t: String(q.t || ''), n: name });
    target_url = '/?' + p.toString();
  }
  const pageUrl = SITE + req.originalUrl;
  res.set('Cache-Control', 'public, max-age=300');
  res.status(200).send('<!doctype html><html lang="fr"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + escHtml(title) + '</title>' +
    '<meta name="description" content="' + escHtml(desc) + '">' +
    '<meta property="og:type" content="website">' +
    '<meta property="og:site_name" content="WikiDuel">' +
    '<meta property="og:title" content="' + escHtml(title) + '">' +
    '<meta property="og:description" content="' + escHtml(desc) + '">' +
    '<meta property="og:url" content="' + escHtml(pageUrl) + '">' +
    '<meta property="og:image" content="' + SITE + '/og.png">' +
    '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">' +
    '<meta property="og:image:alt" content="WikiDuel, la course sur Wikipédia">' +
    '<meta name="twitter:card" content="summary_large_image">' +
    '<meta http-equiv="refresh" content="0;url=' + escHtml(target_url) + '">' +
    '<script>location.replace(' + JSON.stringify(target_url) + ')</script>' +
    '</head><body><p><a href="' + escHtml(target_url) + '">Ouvrir WikiDuel</a></p></body></html>');
});

/* ===================== Page « Défis passés et solutions » (référencement) ===================== */
// Générée par le serveur pour que Google la lise : uniquement les défis TERMINÉS (jamais celui du jour).
exports.defisPage = onRequest({ region: 'europe-west1' }, async (req, res) => {
  if (!db) db = admin.database();
  const now = Date.now();
  const [daily, scores, runs] = await Promise.all(['daily', 'dailyScores', 'dailyRuns'].map(p => db.ref(p).once('value').then(s => s.val() || {})));
  const dateFr = k => { const [y, m, d] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('fr-CH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };
  const current = Object.keys(daily).find(k => daily[k].opensAt <= now && now < daily[k].closesAt);
  const done = Object.keys(daily).filter(k => daily[k].closesAt <= now).sort().reverse();
  const route = p => p.map((t, i) => (i === 0 || i === p.length - 1) ? '<b>' + escHtml(t) + '</b>' : escHtml(t)).join(' → ');
  const items = done.map(k => {
    const d = daily[k];
    const ok = Object.keys(scores[k] || {}).map(uid => Object.assign({ uid }, scores[k][uid])).filter(s => s.valid);
    const fastest = ok.slice().sort((a, b) => a.time - b.time || a.clicks - b.clicks)[0];
    const shortest = ok.slice().sort((a, b) => a.clicks - b.clicks || a.time - b.time)[0];
    const pathOf = s => s && runs[k] && runs[k][s.uid] && Array.isArray(runs[k][s.uid].path) ? runs[k][s.uid].path : null;
    let body = '<p class="route"><b>' + escHtml(d.start) + '</b> → <b>' + escHtml(d.target) + '</b></p>';
    if (!ok.length) body += '<p>Personne n’a réussi ce défi.</p>';
    else {
      body += '<p>' + ok.length + ' joueur' + (ok.length > 1 ? 's ont' : ' a') + ' réussi. ';
      body += 'Meilleur temps : <strong>' + escHtml(fastest.name || 'Joueur') + '</strong> en ' + fmtTime(fastest.time, true) + ' (' + fastest.clicks + ' clic' + (fastest.clicks > 1 ? 's' : '') + ').</p>';
      const ps = pathOf(shortest);
      if (ps) body += '<p>Chemin le plus court trouvé (' + shortest.clicks + ' clic' + (shortest.clicks > 1 ? 's' : '') + ') :<br><span class="route">' + route(ps) + '</span></p>';
      const pf = pathOf(fastest);
      if (pf && fastest !== shortest) body += '<p>Chemin du plus rapide :<br><span class="route">' + route(pf) + '</span></p>';
    }
    return '<section id="defi-' + k + '"><h2>Défi du jour n°' + (d.n || '') + ' · ' + escHtml(dateFr(k)) + '</h2>' + body + '</section>';
  }).join('');
  const desc = 'Solutions et classements des défis du jour WikiDuel : parcours, meilleurs temps et chemins les plus courts entre deux articles Wikipédia.';
  res.set('Cache-Control', 'public, max-age=600');
  res.status(200).send('<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<title>Défis du jour passés et solutions | WikiDuel</title>' +
    '<meta name="description" content="' + escHtml(desc) + '">' +
    '<meta name="keywords" content="solution défi du jour, wikirace solution, course wikipédia, chemin le plus court wikipédia, classement wikiduel">' +
    '<link rel="canonical" href="' + SITE + '/defis">' +
    '<meta property="og:type" content="article"><meta property="og:site_name" content="WikiDuel">' +
    '<meta property="og:title" content="Défis du jour passés et solutions"><meta property="og:description" content="' + escHtml(desc) + '">' +
    '<meta property="og:url" content="' + SITE + '/defis"><meta property="og:image" content="' + SITE + '/og.png"><meta name="twitter:card" content="summary_large_image">' +
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Source+Serif+4:opsz,wght@8..60,400;8..60,600&family=JetBrains+Mono:wght@500;700&display=swap">' +
    '<link rel="stylesheet" href="/legal.css"><link rel="stylesheet" href="/refonte.css"></head><body><main class="wrap">' +
    '<a class="back" href="/">← Jouer à WikiDuel</a><div class="logo">Wiki<span>Duel</span></div>' +
    '<nav class="pages" aria-label="Pages"><a href="/comment-jouer">Comment jouer</a><a href="/course-wikipedia">Course Wikipédia</a><a href="/quiz-photo">Quiz photo</a><a href="/defis">Défis passés et solutions</a></nav>' +
    '<h1>Défis du jour passés et solutions</h1>' +
    '<p class="lead-p">Chaque jour, un parcours mystère entre deux articles Wikipédia, le même pour tout le monde. Voici les défis terminés, avec le meilleur temps et le chemin le plus court trouvé par les joueurs.</p>' +
    (current ? '<div class="box"><p><strong>Le défi du jour n°' + (daily[current].n || '') + ' est en cours.</strong> Son parcours reste secret jusqu’à ce que tu le lances.</p><a class="cta" href="/">Jouer le défi du jour</a></div>' : '<a class="cta" href="/">Jouer à WikiDuel</a>') +
    (items || '<p>Aucun défi terminé pour l’instant.</p>') +
    '<footer>WikiDuel · <a href="/comment-jouer">Comment jouer</a> · <a href="/course-wikipedia">Course Wikipédia</a> · <a href="/cgv">Conditions de vente</a> · <a href="/confidentialite">Confidentialité</a></footer>' +
    '</main></body></html>');
});

/* ===================== Erreurs des joueurs ===================== */
// Chaque erreur envoyée par un téléphone (errors/<id>) est réécrite dans les journaux Google Cloud
// sous forme d'erreur : elle apparaît dans Error Reporting, qui peut envoyer une alerte par e-mail.
// Erreurs qui ne viennent pas du jeu : navigateurs intégrés d'Instagram et Facebook, bugs connus de Safari.
const ERR_NOISE = /(chrome|moz|safari|safari-web|ms-browser)-extension:\/\/|iabjs:\/\/|Java object is gone|_AutofillCallbackHandler|Indexed Database server/;
const isNoise = e => ERR_NOISE.test(String(e.msg || '') + ' ' + String(e.src || '') + ' ' + String(e.stack || ''));
exports.logClientError = onValueCreated(Object.assign({ ref: '/errors/{id}' }, DB_OPTS), async event => {
  const e = event.data.val() || {};
  if (isNoise(e)) return;
  const err = new Error('[Joueur] ' + String(e.msg || 'Erreur inconnue'));
  err.stack = '[Joueur] ' + String(e.msg || '') + '\n' + (e.stack || ('    at ' + (e.src || 'page') + ':' + (e.line || 0) + ':' + (e.col || 0)));
  logger.error(err, { page: e.page, ecran: e.screen, navigateur: e.ua, uid: e.uid, id: event.params.id });
});

/* ===================== Suppression de compte ===================== */
// Demandée depuis le pied de page du jeu (confirmation « SUPPRIMER »). Efface toutes les données
// du joueur, sauf les justificatifs d'achat (10 ans, obligation légale), puis le compte de connexion.
exports.deleteAccount = onCall({ region: 'europe-west1' }, async req => {
  if (!db) db = admin.database();
  if (!req.auth) throw new HttpsError('unauthenticated', 'Aucun compte connecté.');
  if (!req.data || req.data.confirm !== 'SUPPRIMER') throw new HttpsError('invalid-argument', 'Confirmation manquante.');
  const uid = req.auth.uid;
  const upd = {
    ['users/' + uid]: null, ['history/' + uid]: null, ['rgNews/' + uid]: null, ['queue/' + uid]: null, ['matches/' + uid]: null, ['quizSolo/' + uid]: null, ['badges/' + uid]: null, ['pushSubs/' + uid]: null, ['sources/' + uid]: null, ['starts/' + uid]: null
  };
  // Défis du jour (course et quiz) : tentatives et scores, tous les jours.
  const [runs, scores, rooms, quizDaily, quizRooms, guessRooms] = await Promise.all(['dailyRuns', 'dailyScores', 'rooms', 'quizDaily', 'quizRooms', 'guessRooms'].map(p => db.ref(p).once('value')));
  runs.forEach(d => { if (d.hasChild(uid)) upd['dailyRuns/' + d.key + '/' + uid] = null; });
  scores.forEach(d => { if (d.hasChild(uid)) upd['dailyScores/' + d.key + '/' + uid] = null; });
  quizDaily.forEach(d => { if (d.hasChild(uid)) upd['quizDaily/' + d.key + '/' + uid] = null; });
  quizRooms.forEach(r => {
    const v = r.val() || {};
    if (v.hostId === uid) upd['quizRooms/' + r.key] = null;
    else if (v.players && v.players[uid]) upd['quizRooms/' + r.key + '/players/' + uid] = null;
  });
  // WikiGuess : salon supprimé si le joueur en est l'hôte, sinon on retire le joueur et ses personnalités.
  guessRooms.forEach(r => {
    const v = r.val() || {};
    if (v.hostId === uid) upd['guessRooms/' + r.key] = null;
    else if (v.players && v.players[uid]) { upd['guessRooms/' + r.key + '/players/' + uid] = null; upd['guessRooms/' + r.key + '/cards/' + uid] = null; }
  });
  // Salons : on retire le joueur ; un salon entre amis dont il est l'hôte est supprimé.
  rooms.forEach(r => {
    const v = r.val() || {};
    if (v.hostId === uid) { upd['rooms/' + r.key] = null; upd['results/' + r.key] = null; upd['paths/' + r.key] = null; }
    else if (v.players && v.players[uid]) { upd['rooms/' + r.key + '/players/' + uid] = null; upd['paths/' + r.key + '/' + uid] = null; }
  });
  // Fantômes classés du joueur.
  (await db.ref('rghosts').orderByChild('uid').equalTo(uid).once('value')).forEach(c => { upd['rghosts/' + c.key] = null; });
  await db.ref().update(upd);
  await admin.auth().deleteUser(uid).catch(e => { if (e.code !== 'auth/user-not-found') throw e; });
  logger.info('Compte supprimé à la demande du joueur', { uid, elements: Object.keys(upd).length });
  return { ok: true };
});

/* ===================== Nettoyage quotidien (politique de confidentialité) ===================== */
// Salons, résultats et chemins : supprimés après 30 jours. File d'attente et appariements : après 1 jour.
async function jobCleanup() { // lancée par « tick »
  if (!db) db = admin.database();
  const now = Date.now();
  const roomCutoff = now - 30 * 864e5, dayCutoff = now - 864e5;
  const upd = {};
  const old = await db.ref('rooms').orderByChild('createdAt').endAt(roomCutoff).limitToFirst(2000).once('value');
  old.forEach(c => { upd['rooms/' + c.key] = null; upd['results/' + c.key] = null; upd['paths/' + c.key] = null; });
  // Résultats ou chemins dont le salon a déjà disparu.
  const [roomKeys, res, paths, queue, matches, errs] = await Promise.all(['rooms', 'results', 'paths', 'queue', 'matches', 'errors']
    .map(p => db.ref(p).once('value')));
  // Rapports d'erreurs : gardés 30 jours.
  errs.forEach(c => { if (((c.val() || {}).at || 0) < roomCutoff) upd['errors/' + c.key] = null; });
  const alive = new Set(); roomKeys.forEach(c => { if (!(('rooms/' + c.key) in upd)) alive.add(c.key); });
  res.forEach(c => { if (!alive.has(c.key)) upd['results/' + c.key] = null; });
  paths.forEach(c => { if (!alive.has(c.key)) upd['paths/' + c.key] = null; });
  queue.forEach(c => { if (((c.val() || {}).at || 0) < dayCutoff) upd['queue/' + c.key] = null; });
  matches.forEach(c => { if (((c.val() || {}).at || 0) < dayCutoff) upd['matches/' + c.key] = null; });
  // WikiDuel Quiz : salons entre amis gardés 2 jours.
  const oldQuiz = await db.ref('quizRooms').orderByChild('createdAt').endAt(now - 2 * 864e5).limitToFirst(2000).once('value');
  oldQuiz.forEach(c => { upd['quizRooms/' + c.key] = null; });
  // WikiGuess : salons gardés 2 jours aussi.
  const oldGuess = await db.ref('guessRooms').orderByChild('createdAt').endAt(now - 2 * 864e5).limitToFirst(2000).once('value');
  oldGuess.forEach(c => { upd['guessRooms/' + c.key] = null; });
  const n = Object.keys(upd).length;
  if (n) await db.ref().update(upd);
  logger.info('Nettoyage quotidien', { suppressions: n });
}

/* ===================== Salons abandonnés ===================== */
// Salon pas terminé (salle d'attente ou partie en cours) où plus personne n'est en ligne :
// au premier passage on note idleSince, et s'il est toujours vide 30 min plus tard, on le ferme.
// Un salon terminé garde ses résultats (supprimé par le nettoyage des 30 jours).
const ROOM_IDLE = 30 * 60e3;
function idleRoomUpdates(rooms, now) {
  const upd = {};
  Object.keys(rooms || {}).forEach(code => {
    const r = rooms[code];
    if (!r || (r.status !== 'lobby' && r.status !== 'playing')) return;
    const someoneOnline = Object.values(r.players || {}).some(p => p && p.online);
    if (someoneOnline || (r.createdAt || 0) > now - ROOM_IDLE) {
      if (r.idleSince) upd['rooms/' + code + '/idleSince'] = null;
    } else if (!r.idleSince) upd['rooms/' + code + '/idleSince'] = now;
    else if (r.idleSince <= now - ROOM_IDLE) {
      ['rooms/', 'results/', 'paths/', 'pathTimes/'].forEach(p => { upd[p + code] = null; });
    }
  });
  return upd;
}
async function jobCloseIdleRooms() { // lancée par « tick »
  if (!db) db = admin.database();
  const snaps = await Promise.all(['lobby', 'playing'].map(s => db.ref('rooms').orderByChild('status').equalTo(s).once('value')));
  const rooms = Object.assign({}, ...snaps.map(s => s.val() || {}));
  // Fantômes classés : fermer l'appli en pleine course ne doit pas éviter la défaite (le parcours a été vu).
  // Une fois le fantôme arrivé (+1 min), une course sans joueur en ligne est notée comme un abandon.
  const now = Date.now(), quit = {};
  Object.keys(rooms).forEach(code => {
    const r = rooms[code];
    if (!r || r.status !== 'playing' || !(r.rgMake || (r.ghost && r.ghost.rg))) return;
    const ends = (r.startedAt || 0) + (r.ghost ? r.ghost.time : 20 * 60e3) + 60e3;
    const ps = r.players || {};
    if (now < ends || Object.values(ps).some(p => p && p.online)) return;
    Object.keys(ps).forEach(id => { if (!ps[id].finishedAt) quit['rooms/' + code + '/players/' + id + '/gaveUp'] = true; });
    quit['rooms/' + code + '/status'] = 'done';
    delete rooms[code];
  });
  if (Object.keys(quit).length) { await db.ref().update(quit); logger.info('Courses de fantôme classé abandonnées notées', { n: Object.keys(quit).filter(k => /status$/.test(k)).length }); }
  const upd = idleRoomUpdates(rooms, now);
  const closed = Object.keys(upd).filter(k => /^rooms\/[^/]+$/.test(k));
  if (Object.keys(upd).length) await db.ref().update(upd);
  if (closed.length) logger.info('Salons abandonnés fermés', { salons: closed.map(k => k.slice(6)) });
}
/* ===================== WikiDuel+ : paiement Stripe ===================== */
// Les clés Stripe ne sont jamais dans le code : ce sont des secrets Firebase
// (firebase functions:secrets:set STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET).
const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
const STRIPE_WEBHOOK_SECRET = defineSecret('STRIPE_WEBHOOK_SECRET');
const SITE = 'https://wikiduel.ch';
const PREMIUM_PRICE = 200;          // en centimes : 2,00 CHF, paiement unique
const PREMIUM_CURRENCY = 'chf';

// .trim() : un espace ou un retour à la ligne collé avec la clé suffit à tout faire échouer.
function stripeClient() { return require('stripe')(STRIPE_SECRET_KEY.value().trim()); }

// Appelée par le jeu : crée une page de paiement Stripe pour le joueur connecté avec Google.
exports.createCheckout = onCall({ region: 'europe-west1', secrets: [STRIPE_SECRET_KEY] }, async req => {
  if (!db) db = admin.database();
  const auth = req.auth;
  if (!auth || auth.token.firebase.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'Connecte-toi avec Google pour acheter WikiDuel+.');
  }
  const uid = auth.uid;
  if ((await db.ref('users/' + uid + '/premium').once('value')).val() === true) {
    throw new HttpsError('already-exists', 'Ton compte est déjà WikiDuel+.');
  }
  const session = await stripeClient().checkout.sessions.create({
    mode: 'payment',
    line_items: [{
      quantity: 1,
      price_data: {
        currency: PREMIUM_CURRENCY, unit_amount: PREMIUM_PRICE,
        product_data: { name: 'WikiDuel+', description: 'Historique, statistiques, diamant et animation de victoire. Paiement unique, à vie.' }
      }
    }],
    client_reference_id: uid,
    metadata: { uid },
    payment_intent_data: { metadata: { uid } }, // retrouve le joueur en cas de remboursement
    customer_email: auth.token.email || undefined,
    locale: 'fr',
    success_url: SITE + '/?premium=ok',
    cancel_url: SITE + '/?premium=annule'
  });
  return { url: session.url };
});

// Appelée par Stripe : seule source de vérité pour activer (ou retirer) WikiDuel+.
exports.stripeWebhook = onRequest({ region: 'europe-west1', secrets: [STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET] }, async (req, res) => {
  if (!db) db = admin.database();
  let event;
  try {
    event = stripeClient().webhooks.constructEvent(req.rawBody, req.headers['stripe-signature'], STRIPE_WEBHOOK_SECRET.value().trim());
  } catch (e) {
    logger.warn('Webhook Stripe refusé (signature invalide)', { error: e.message });
    res.status(400).send('Signature invalide');
    return;
  }
  try {
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const s = event.data.object;
      const uid = (s.metadata && s.metadata.uid) || s.client_reference_id;
      if (uid && s.payment_status === 'paid') {
        await db.ref().update({
          ['users/' + uid + '/premium']: true,
          ['purchases/' + uid + '/' + s.id]: {
            at: admin.database.ServerValue.TIMESTAMP, amount: s.amount_total, currency: s.currency,
            paymentIntent: s.payment_intent || null, livemode: !!event.livemode
          }
        });
        logger.info('WikiDuel+ activé', { uid, session: s.id, livemode: event.livemode });
      }
    } else if (event.type === 'charge.refunded') {
      const charge = event.data.object;
      if (charge.refunded && charge.payment_intent) {
        const pi = await stripeClient().paymentIntents.retrieve(charge.payment_intent);
        const uid = pi.metadata && pi.metadata.uid;
        if (uid) {
          await db.ref('users/' + uid + '/premium').remove();
          logger.info('WikiDuel+ retiré après remboursement', { uid });
        }
      }
    }
    res.json({ received: true });
  } catch (e) {
    logger.error('Erreur de traitement du webhook', { type: event.type, error: e.message });
    res.status(500).send('Erreur');
  }
});

/* ===================== Rappel des défis du jour (notifications) ===================== */
// Chaque jour à 18 h (heure suisse) : une notification aux joueurs qui l'ont demandée (après un défi du jour)
// et qui n'ont joué ni le défi de la course ni le quiz du jour. Clé privée VAPID : secret Firebase.
async function jobDailyReminder() { // lancée par « tick »
  if (!db) db = admin.database();
  const webpush = require('web-push');
  webpush.setVapidDetails('https://wikiduel.ch', VAPID_PUBLIC, VAPID_PRIVATE_KEY.value().trim());
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [y, m, d] = today.split('-').map(Number);
  const yesterday = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  const [day, subs, runs, quiz] = await Promise.all(['daily/' + today, 'pushSubs', 'dailyRuns/' + today, 'quizDaily/' + today].map(p => db.ref(p).once('value').then(s => s.val())));
  if (!subs) { logger.info('Rappel : aucun abonné'); return; }
  let sent = 0, gone = 0, skipped = 0;
  const drop = {};
  for (const uid of Object.keys(subs)) {
    const r = runs && runs[uid], q = quiz && quiz[uid];
    if ((r && (r.finishedAt || r.gaveUp)) || (q && q.res)) { skipped++; continue; } // déjà joué aujourd'hui
    const u = (await db.ref('users/' + uid).once('value')).val() || {};
    const streak = u.dailyLast === yesterday ? (u.dailyStreak || 0) : 0;
    const payload = JSON.stringify(streak > 0
      ? { title: '🔥 Ta série de ' + streak + ' jour' + (streak > 1 ? 's' : '') + ' t’attend', body: 'Joue le défi du jour ou le quiz du jour avant minuit pour la garder.', url: '/?src=rappel', tag: 'wikiduel-daily-' + today }
      : { title: '🗓️ Défi du jour' + (day && day.n ? ' n°' + day.n : ''), body: 'Un parcours mystère et 10 questions t’attendent. À toi de jouer !', url: '/?src=rappel', tag: 'wikiduel-daily-' + today });
    for (const [id, s] of Object.entries(subs[uid] || {})) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 5 * 3600, urgency: 'normal' });
        sent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) { drop['pushSubs/' + uid + '/' + id] = null; gone++; } // abonnement expiré
        else logger.warn('Rappel non envoyé', { uid, code: e.statusCode, error: String(e.body || e.message).slice(0, 200) });
      }
    }
  }
  if (gone) await db.ref().update(drop);
  logger.info('Rappel envoyé', { date: today, envoyes: sent, expires: gone, dejaJoue: skipped });
}

/* ===================== Photo de profil : un de ses badges ===================== */
// Le joueur choisit l'image Wikipédia d'un badge qu'il possède. Contrôles :
//  - l'image doit être libre, sur Wikimedia Commons (on garde l'auteur et la licence pour la créditer) ;
//  - personnalités autorisées (attention au droit à l'image : retirer au cas par cas une photo abusive).
const stripHtml = h => String(h || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
exports.setAvatar = onCall({ region: 'europe-west1' }, async req => {
  if (!db) db = admin.database();
  if (!req.auth) throw new HttpsError('unauthenticated', 'Connexion requise.');
  const uid = req.auth.uid, key = req.data && req.data.key;
  if (key === null) { await db.ref('users/' + uid + '/avatar').remove(); return { ok: true }; }
  if (!validKey(key)) throw new HttpsError('invalid-argument', 'Demande invalide.');
  const b = (await db.ref('badges/' + uid + '/' + key).once('value')).val();
  if (!b || !(b.n > 0)) throw new HttpsError('failed-precondition', 'Tu ne possèdes pas ce badge.');
  const get = async url => (await fetch(url, { headers: { 'User-Agent': UA } })).json();
  const j = await get(WIKI + '?action=query&format=json&formatversion=2&redirects=1&prop=pageimages|pageprops&piprop=thumbnail|name&pithumbsize=240&ppprop=wikibase_item&titles=' + encodeURIComponent(b.t));
  const p = j.query && j.query.pages && j.query.pages[0];
  if (!p || !p.thumbnail || !p.pageimage) throw new HttpsError('failed-precondition', 'Cette page n’a pas d’image utilisable.');
  // Les personnalités sont autorisées (choix de l'administrateur) ; seules les images libres de Commons sont acceptées.
  const c = await get('https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url|extmetadata&titles=' + encodeURIComponent('File:' + p.pageimage));
  const ii = c.query && c.query.pages && c.query.pages[0] && c.query.pages[0].imageinfo && c.query.pages[0].imageinfo[0];
  if (!ii) throw new HttpsError('failed-precondition', 'L’image de cette page n’est pas libre de droits.');
  const m = ii.extmetadata || {};
  const avatar = { key, t: String(b.t).slice(0, 200), img: p.thumbnail.source,
    cr: [stripHtml(m.Artist && m.Artist.value).slice(0, 80) || 'Wikimedia Commons', stripHtml(m.LicenseShortName && m.LicenseShortName.value).slice(0, 40)].filter(Boolean).join(' · '),
    src: ii.descriptionurl };
  await db.ref('users/' + uid + '/avatar').set(avatar);
  logger.info('Photo de profil choisie', { uid, key });
  return { ok: true, avatar };
});

/* ===================== Stats de l'appli (réservées à l'administrateur) ===================== */
// Seul le compte Google « Yorickk » peut les lire : vérifié ici, côté serveur.
// Aucune adresse e-mail n'est renvoyée : seulement des comptages et les pseudos.
const ADMIN_UIDS = ['sMHhTw8j1mdsSO8FJMio75ZMo4C3'];
exports.adminStats = onCall({ region: 'europe-west1', memory: '512MiB' }, async req => {
  if (!db) db = admin.database();
  const a = req.auth;
  if (!a || !ADMIN_UIDS.includes(a.uid) || a.token.firebase.sign_in_provider !== 'google.com') throw new HttpsError('permission-denied', 'Réservé à l\'administrateur.');
  const now = Date.now(), D = 864e5;
  const dayKey = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));

  // Comptes (Firebase Auth)
  const accounts = [];
  let token;
  do {
    const page = await admin.auth().listUsers(1000, token);
    page.users.forEach(u => accounts.push({ uid: u.uid, google: u.providerData.some(p => p.providerId === 'google.com'),
      created: Date.parse(u.metadata.creationTime) || 0 }));
    token = page.pageToken;
  } while (token);

  const snap = async p => (await db.ref(p).once('value')).val() || {};
  const [users, history, rooms, dailyRuns, dailyScores, quizDaily, quizSolo, quizRooms, purchases, errors, sources, starts, pushSubs, auctions] = await Promise.all(
    ['users', 'history', 'rooms', 'dailyRuns', 'dailyScores', 'quizDaily', 'quizSolo', 'quizRooms', 'purchases', 'errors', 'sources', 'starts', 'pushSubs', 'auctions'].map(snap));

  const days = []; for (let i = 13; i >= 0; i--) days.push(dayKey(now - i * D));
  const perDay = () => Object.fromEntries(days.map(d => [d, 0]));
  const newAcc = perDay(), games = perDay(), quizGames = perDay();
  accounts.forEach(u => { const k = dayKey(u.created); if (k in newAcc) newAcc[k]++; });

  // Parties WikiDuel (historique de chaque joueur)
  const g = [];
  Object.keys(history).forEach(uid => Object.values(history[uid] || {}).forEach(x => { if (x && x.at) g.push({ uid, at: x.at, mode: x.mode, finished: !!x.finished }); }));
  g.forEach(x => { const k = dayKey(x.at); if (k in games) games[k]++; });
  const win = ms => g.filter(x => x.at > now - ms);
  const byMode = arr => arr.reduce((m, x) => { m[x.mode || '?'] = (m[x.mode || '?'] || 0) + 1; return m; }, {});
  const lastGame = {}; g.forEach(x => { lastGame[x.uid] = Math.max(lastGame[x.uid] || 0, x.at); });

  // Quiz
  const qs = [];
  Object.keys(quizSolo).forEach(uid => Object.values(quizSolo[uid] || {}).forEach(x => qs.push({ uid, at: x.at, score: x.score })));
  qs.forEach(x => { const k = dayKey(x.at); if (k in quizGames) quizGames[k]++; });
  Object.keys(quizDaily).forEach(d => { if (d in quizGames) quizGames[d] += Object.values(quizDaily[d] || {}).filter(x => x.res).length; });

  const daily = days.slice(-7).reverse().map(d => {
    const runs = Object.values(dailyRuns[d] || {}), ok = Object.values(dailyScores[d] || {}).filter(s => s.valid).sort((x, y) => x.time - y.time);
    const qd = Object.values(quizDaily[d] || {}).filter(x => x.res).sort((x, y) => y.res.score - x.res.score);
    return { date: d, started: runs.length, done: ok.length, best: ok[0] ? { name: ok[0].name, time: ok[0].time, clicks: ok[0].clicks } : null,
      quiz: qd.length, quizBest: qd[0] ? { name: qd[0].name, score: qd[0].res.score } : null };
  });

  const buys = []; Object.values(purchases).forEach(p => Object.values(p || {}).forEach(x => buys.push(x)));
  const real = buys.filter(x => x.livemode);
  const errs = Object.values(errors).filter(e => e && e.at && !isNoise(e)).sort((x, y) => y.at - x.at);

  const list = accounts.filter(u => u.google).sort((x, y) => x.created - y.created).map(u => {
    const p = users[u.uid] || {};
    return { name: p.name || '', created: u.created, last: lastGame[u.uid] || 0, elo: p.games ? p.elo : null, games: p.games || 0,
      wins: p.wins || 0, xp: p.xp || 0, badges: p.badges || 0, solo: p.soloDone || 0, streak: p.dailyStreak || 0, premium: p.premium === true,
      quizSolo: Object.keys(quizSolo[u.uid] || {}).length };
  });

  // Provenance des nouveaux joueurs : ceux dont le compte est né avec la première visite enregistrée.
  // « A joué » = au moins une partie (course, quiz, défi) ; « revenu » = une partie un autre jour que la première visite.
  const created = {}; accounts.forEach(u => { created[u.uid] = u.created; });
  const activity = {};
  const act = (uid, t) => { if (uid && t) (activity[uid] = activity[uid] || []).push(t); };
  g.forEach(x => act(x.uid, x.at));
  qs.forEach(x => act(x.uid, x.at));
  Object.values(dailyRuns).forEach(day => Object.keys(day || {}).forEach(uid => act(uid, (day[uid] || {}).startedAt)));
  Object.values(quizDaily).forEach(day => Object.keys(day || {}).forEach(uid => act(uid, (day[uid] || {}).startedAt)));
  const bySrc = {};
  const funnel = { total: 0, started: 0, via: {} }; // nouveaux joueurs → ont lancé une partie (et par quel bouton)
  let srcSince = 0;
  Object.keys(sources).forEach(uid => {
    const s = sources[uid] || {};
    if (!s.src || !s.at) return;
    if (!(created[uid] >= s.at - 36 * 3600e3)) return; // ancien joueur revenu : pas une nouvelle venue
    if (!srcSince || s.at < srcSince) srcSince = s.at;
    const row = bySrc[s.src] = bySrc[s.src] || { src: s.src, total: 0, d1: 0, d7: 0, started: 0, played: 0, back: 0, quiz: 0 };
    row.total++;
    const st = starts[uid];
    if (st && st.via) { row.started++; funnel.started++; funnel.via[st.via] = (funnel.via[st.via] || 0) + 1; }
    funnel.total++;
    if (s.at > now - D) row.d1++;
    if (s.at > now - 7 * D) row.d7++;
    if (s.page === 'quiz') row.quiz++;
    const acts = activity[uid] || [];
    if (acts.length) row.played++;
    const first = dayKey(s.at);
    if (acts.some(t => dayKey(t) > first)) row.back++;
  });
  const srcRows = Object.values(bySrc).sort((a, b) => b.total - a.total);

  // Joueurs actifs par jour (au moins une partie : course, quiz, défi ou quiz du jour)
  const activeDay = {}; days.forEach(d => { activeDay[d] = new Set(); });
  const actDays = {}; // uid -> jours actifs
  Object.keys(activity).forEach(uid => activity[uid].forEach(t => {
    const k = dayKey(t); (actDays[uid] = actDays[uid] || new Set()).add(k);
    if (activeDay[k]) activeDay[k].add(uid);
  }));
  // Fidélité : jours actifs sur les 7 derniers jours ; nouveaux joueurs (1re partie ces 14 jours, hier ou avant) revenus un autre jour.
  const today = dayKey(now), last7 = new Set(days.slice(-7));
  const freq = { 1: 0, '2-3': 0, '4-6': 0, 7: 0 };
  let newP = 0, newBack = 0;
  Object.values(actDays).forEach(set => {
    const n = [...set].filter(k => last7.has(k)).length;
    if (n) freq[n === 1 ? 1 : n <= 3 ? '2-3' : n <= 6 ? '4-6' : 7]++;
    const first = [...set].sort()[0];
    if (first >= days[0] && first < today) { newP++; if (set.size > 1) newBack++; }
  });
  // Séries de jours en cours (défi de la course ou quiz du jour)
  const yesterday = dayKey(now - D);
  const live = Object.values(users).filter(p => p && (p.dailyLast === today || p.dailyLast === yesterday) && p.dailyStreak > 0).map(p => p.dailyStreak);
  const streaks = { active: live.length, today: Object.values(users).filter(p => p && p.dailyLast === today).length, max: Math.max(0, ...live),
    s3: live.filter(n => n >= 3).length, s7: live.filter(n => n >= 7).length, gifts: Object.values(users).filter(p => p && p.streakGift).length };
  // Première course mesurée (starts/<uid>/first) sur 7 jours
  const F = Object.values(starts).filter(s => s && s.first && s.at > now - 7 * D).map(s => s.first);
  const firstQuit = {}; F.filter(f => !f.end).forEach(f => { const k = f.c >= 5 ? '5+' : String(f.c); firstQuit[k] = (firstQuit[k] || 0) + 1; });
  const okT = F.filter(f => f.end === 'ok').map(f => f.s).sort((a, b) => a - b);
  const firstRace = { n: F.length, ok: okT.length, abandon: F.filter(f => f.end === 'abandon').length, fin: F.filter(f => f.end === 'fin').length,
    quit: F.filter(f => !f.end).length, quitAt: firstQuit, okMedian: okT.length ? okT[Math.floor(okT.length / 2)] : null,
    abandon0: F.filter(f => f.end === 'abandon' && !f.c).length };
  // Heures de jeu (heure suisse, 7 jours) : courses + quiz
  const hourOf = t => +new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: 'numeric', hourCycle: 'h23' }).format(new Date(t));
  const hours = Array(24).fill(0);
  g.concat(qs).forEach(x => { if (x.at > now - 7 * D) hours[hourOf(x.at)]++; });
  // Marché
  const A = Object.values(auctions).filter(Boolean);
  const sold7 = A.filter(x => x.status === 'sold' && x.closedAt > now - 7 * D);
  const market = { open: A.filter(x => x.status === 'open').length, sold7: sold7.length, liens7: sold7.reduce((s, x) => s + (x.price || 0), 0),
    created7: A.filter(x => x.createdAt > now - 7 * D).length, sellers7: new Set(A.filter(x => x.createdAt > now - 7 * D).map(x => x.seller)).size,
    buyers7: new Set(sold7.map(x => x.bidder)).size };
  const reminders = { users: Object.keys(pushSubs).length, devices: Object.values(pushSubs).reduce((s, x) => s + Object.keys(x || {}).length, 0) };

  const recentRooms = Object.values(rooms).filter(r => r && r.createdAt > now - D);
  return {
    at: now,
    accounts: { total: accounts.length, google: list.length, new24: accounts.filter(u => u.created > now - D).length,
      new7: accounts.filter(u => u.created > now - 7 * D).length, google24: accounts.filter(u => u.google && u.created > now - D).length },
    wikiduel: { games24: win(D).length, games7: win(7 * D).length, modes24: byMode(win(D)), players24: new Set(win(D).map(x => x.uid)).size,
      players7: new Set(win(7 * D).map(x => x.uid)).size, rooms24: recentRooms.length, ranked24: recentRooms.filter(r => r.ranked).length,
      ghosts24: recentRooms.filter(r => r.ghost).length },
    quiz: { solo24: qs.filter(x => x.at > now - D).length, solo7: qs.filter(x => x.at > now - 7 * D).length, soloPlayers: Object.keys(quizSolo).length,
      rooms: Object.keys(quizRooms).length },
    perDay: days.map(d => ({ date: d, accounts: newAcc[d], games: games[d], quiz: quizGames[d], active: activeDay[d].size })),
    loyalty: { freq, newPlayers: newP, newBack, streaks, reminders },
    firstRace, hours, market,
    daily,
    money: { purchases: real.length, chf: real.reduce((s, x) => s + (x.amount || 0), 0) / 100, premium: Object.values(users).filter(p => p && p.premium === true).length },
    errors: { d1: errs.filter(e => e.at > now - D).length, d7: errs.filter(e => e.at > now - 7 * D).length,
      last: errs.slice(0, 5).map(e => ({ at: e.at, page: e.page || '', screen: e.screen || '', msg: String(e.msg || '').slice(0, 160) })) },
    players: list,
    sources: { since: srcSince, rows: srcRows, funnel }
  };
});

/* ===================== Tâches planifiées ===================== */
// Une seule tâche planifiée (Cloud Scheduler n'en offre que 3 gratuites par compte de facturation) :
// toutes les 5 minutes, « tick » lance chaque travail à son heure (heure de Zurich, d'après l'heure prévue du déclenchement).
function zurichClock(t) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t));
  return { h: +p.find(x => x.type === 'hour').value, m: +p.find(x => x.type === 'minute').value };
}
function dueJobs(t) {
  const { h, m } = zurichClock(t), slot = m - m % 5, at = (H, M) => h === H && slot === M;
  const jobs = ['closeAuctions'];                       // toutes les 5 minutes
  if (slot % 15 === 0) jobs.push('closeIdleRooms');     // toutes les 15 minutes
  if (slot === 0) jobs.push('classifyBadges', 'expireRankedGhosts'); // toutes les heures
  if (at(0, 10)) jobs.push('dailyGhosts');              // 00 h 10
  if (at(4, 0)) jobs.push('cleanup');                   // 04 h 00
  if (at(18, 0)) jobs.push('dailyReminder');            // 18 h 00
  if (at(21, 0)) jobs.push('planDaily');                // 21 h 00
  return jobs;
}
const JOBS = { closeAuctions: jobCloseAuctions, closeIdleRooms: jobCloseIdleRooms, classifyBadges: jobClassifyBadges,
  dailyGhosts: jobDailyGhosts, expireRankedGhosts: jobExpireRankedGhosts, cleanup: jobCleanup, dailyReminder: jobDailyReminder, planDaily: jobPlanDaily };
exports.tick = onSchedule({ schedule: 'every 5 minutes', timeZone: 'Europe/Zurich', region: 'europe-west1', timeoutSeconds: 300, memory: '512MiB', secrets: [VAPID_PRIVATE_KEY] }, async event => {
  if (!db) db = admin.database();
  const t = Date.parse(event && event.scheduleTime) || Date.now();
  try { await initCounters(); } catch (e) { logger.error('Initialisation du compteur échouée', { error: e.message }); }
  for (const name of dueJobs(t)) {
    try { await JOBS[name](); } catch (e) { logger.error('Tâche planifiée échouée : ' + name, { error: e.message }); } // une tâche en échec ne bloque pas les autres
  }
});
