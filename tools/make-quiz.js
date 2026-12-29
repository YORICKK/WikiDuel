// Construit la banque de questions de WikiDuel Quiz.
//   node tools/make-quiz.js
// Sortie : quiz-data/questions.json + quiz-data/img/<hash>.jpg (images hébergées chez nous,
// sous un nom neutre : le nom du fichier Commons ne trahit pas la réponse).
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const OUT = path.join(__dirname, '..', 'quiz-data'), IMG = path.join(OUT, 'img');
const UA = { 'User-Agent': process.env.QUIZ_UA || 'WikiDuelQuizBuilder/1.0 (https://wikiduel.ch)' };
const WIDTH = 330;

// Catégories : soit une requête Wikidata (les plus connus d'abord), soit une liste d'articles choisis.
const CATS = {
  fleuve: { name: 'Fleuves et rivières', one: 'fleuve', sparql: '?item wdt:P31 wd:Q4022; wdt:P18 ?img.', min: 40, n: 45 },
  montagne: { name: 'Montagnes', one: 'montagne', sparql: '?item wdt:P31 wd:Q8502; wdt:P18 ?img.', min: 30, n: 40, skip: ['Mont Rushmore', 'Mont Athos'] },
  drapeau: { name: 'Drapeaux', one: 'drapeau', sparql: '?item wdt:P31 wd:Q6256; wdt:P41 ?img.', min: 0, n: 80, flag: true },
  capitale: { name: 'Capitales', one: 'capitale', sparql: '?c wdt:P31 wd:Q6256; wdt:P36 ?item. ?item wdt:P18 ?img.', min: 60, n: 50, skip: ['Jérusalem'] },
  instrument: { name: 'Instruments de musique', one: 'instrument', sparql: '?item wdt:P279/wdt:P279* wd:Q34379; wdt:P18 ?img.', min: 30, n: 36,
    skip: ['Microphone', 'Cloche', 'Sifflet', 'Haut-parleur', 'Corne de brume', 'Instrument de musique électronique', 'Toupie', 'Toupie (jouet)', 'Casque audio', 'Instrument à cordes', 'Instrument de percussion', 'Instrument à vent', 'Phonographe'] },
  animal: { name: 'Animaux', one: 'animal', titles: [
    'Lion', 'Tigre', 'Loup gris', 'Léopard', 'Guépard', 'Jaguar', 'Panda géant', 'Ours blanc', 'Ours brun', 'Girafe', 'Zèbre des plaines',
    'Hippopotame amphibie', 'Rhinocéros blanc', 'Éléphant de savane d\'Afrique', 'Chameau de Bactriane', 'Dromadaire', 'Kangourou roux',
    'Koala', 'Paresseux', 'Fourmilier géant', 'Ornithorynque', 'Castor européen', 'Hérisson d\'Europe', 'Renard roux', 'Blaireau européen',
    'Lynx boréal', 'Gorille', 'Chimpanzé commun', 'Orang-outan', 'Suricate', 'Raton laveur', 'Loutre d\'Europe', 'Morse (animal)', 'Phoque veau-marin',
    'Dauphin commun', 'Orque', 'Baleine à bosse', 'Requin blanc', 'Raie manta', 'Pieuvre', 'Méduse (animal)', 'Hippocampe (poisson)', 'Tortue verte',
    'Crocodile du Nil', 'Caméléon', 'Iguane vert', 'Cobra royal', 'Grenouille rousse', 'Axolotl', 'Manchot empereur', 'Flamant rose',
    'Paon bleu', 'Autruche d\'Afrique', 'Pygargue à tête blanche', 'Toucan toco', 'Chouette effraie', 'Colibri', 'Pélican blanc',
    'Abeille domestique', 'Coccinelle à sept points', 'Monarque (papillon)', 'Mante religieuse', 'Fourmi', 'Scorpion', 'Escargot',
    'Bouquetin des Alpes', 'Chamois', 'Marmotte des Alpes', 'Cerf élaphe', 'Élan', 'Bison d\'Amérique du Nord', 'Yack', 'Lama (animal)', 'Alpaga' ] },
  monument: { name: 'Monuments', one: 'monument', titles: [
    'Tour Eiffel', 'Statue de la Liberté', 'Colisée', 'Taj Mahal', 'Grande Muraille', 'Machu Picchu', 'Pyramide de Khéops', 'Sphinx de Gizeh',
    'Stonehenge', 'Acropole d\'Athènes', 'Parthénon', 'Sagrada Família', 'Big Ben', 'Tower Bridge', 'Burj Khalifa', 'Opéra de Sydney',
    'Tour de Pise', 'Cathédrale Notre-Dame de Paris', 'Mont-Saint-Michel', 'Arc de triomphe de l\'Étoile', 'Château de Versailles',
    'Kremlin de Moscou', 'Cathédrale Saint-Basile-le-Bienheureux', 'Cité interdite', 'Petra', 'Angkor Vat', 'Chichén Itzá', 'Alhambra (Grenade)',
    'Château de Neuschwanstein', 'Porte de Brandebourg', 'Golden Gate Bridge', 'Empire State Building', 'Mont Rushmore', 'Basilique Saint-Pierre',
    'Fontaine de Trevi', 'Basilique Sainte-Sophie', 'Atomium', 'Château de Chillon', 'Jet d\'eau de Genève', 'Kapellbrücke', 'Pont du Gard',
    'Tours Petronas', 'Space Needle', 'Moaï', 'Temple d\'Or', 'Mosquée Cheikh Zayed', 'Pagode Shwedagon', 'Pont Charles', 'Pyramide du Louvre' ] },
  peinture: { name: 'Tableaux célèbres', one: 'tableau', titles: [
    // Seulement des tableaux du domaine public : les œuvres encore protégées (Dalí, Picasso, Warhol, Magritte…) sont exclues.
    'La Joconde', 'La Nuit étoilée (Van Gogh)', 'La Jeune Fille à la perle', 'Le Cri', 'La Naissance de Vénus (Botticelli)',
    'La Grande Vague de Kanagawa', 'Les Ménines', 'La Cène (Léonard de Vinci)', 'Le Baiser (Klimt)', 'American Gothic',
    'La Liberté guidant le peuple', 'Impression, soleil levant', 'Le Radeau de La Méduse', 'Les Tournesols', 'La Création d\'Adam',
    'Le Jardin des délices', 'La Ronde de nuit', 'Le Déjeuner sur l\'herbe', 'Olympia (Manet)', 'Nighthawks',
    'Le Voyageur contemplant une mer de nuages', 'Le Tres de mayo', 'L\'École d\'Athènes', 'Les Glaneuses',
    'Un dimanche après-midi à l\'Île de la Grande Jatte', 'Bal du moulin de la Galette', 'La Laitière (Vermeer)', 'Les Nymphéas',
    'Le Sacre de Napoléon', 'La Dame à l\'hermine', 'Les Époux Arnolfini', 'Chasseurs dans la neige', 'La Tour de Babel (Bruegel)',
    'Composition en rouge, jaune, bleu et noir', 'Les Raboteurs de parquet' ] }, // « Le Pont japonais » retiré : son image Wikipédia est une photo, pas le tableau
  personne: { name: 'Personnalités', one: 'personnalité ou groupe', titles: [
    'Albert Einstein', 'Marie Curie', 'Isaac Newton', 'Charles Darwin', 'Léonard de Vinci', 'Napoléon Ier', 'Jules César', 'Cléopâtre VII',
    'Abraham Lincoln', 'Winston Churchill', 'Charles de Gaulle', 'Nelson Mandela', 'Gandhi', 'Martin Luther King', 'Barack Obama',
    'Élisabeth II', 'Louis XIV', 'Victor Hugo', 'William Shakespeare', 'Molière', 'Wolfgang Amadeus Mozart', 'Ludwig van Beethoven',
    'Pablo Picasso', 'Vincent van Gogh', 'Frida Kahlo', 'Claude Monet', 'Charlie Chaplin', 'Marilyn Monroe', 'Elvis Presley',
    'Michael Jackson', 'Freddie Mercury', 'John Lennon', 'Bob Marley', 'Roger Federer', 'Lionel Messi', 'Cristiano Ronaldo', 'Pelé',
    'Zinédine Zidane', 'Serena Williams', 'Usain Bolt', 'Michael Jordan', 'Mohamed Ali', 'Neil Armstrong', 'Youri Gagarine', 'Thomas Edison',
    'Nikola Tesla', 'Sigmund Freud', 'Galilée (savant)', 'Christophe Colomb', 'Jeanne d\'Arc', 'Steve Jobs', 'Bill Gates', 'Walt Disney',
    'Coco Chanel', 'Audrey Hepburn', 'Che Guevara', 'Karl Marx', 'Jean-Jacques Rousseau', 'Henri Dunant', 'Alfred Nobel' ] },
  // Ajoutées le 15.11.2026 ; « since » : absentes des quiz du jour d'avant cette date (pour ne pas les changer).
  // Jeux vidéo : seules les images libres de Commons sont gardées (consoles surtout ; la plupart des jaquettes ne sont pas libres).
  jeuvideo: { name: 'Jeux vidéo', one: 'jeu vidéo ou console', since: '2026-11-16', titles: [
    'Nintendo Switch', 'PlayStation 5', 'PlayStation 4', 'PlayStation 2', 'PlayStation', 'PlayStation Portable', 'Xbox 360', 'Xbox One', 'Xbox',
    'Xbox Series', 'Nintendo Entertainment System', 'Super Nintendo', 'Nintendo 64', 'GameCube', 'Wii', 'Wii U', 'Game Boy', 'Game Boy Color',
    'Game Boy Advance', 'Nintendo DS', 'Nintendo 3DS', 'Mega Drive', 'Master System', 'Dreamcast', 'Game Gear', 'Atari 2600',
    'Virtual Boy', 'Neo-Geo AES', 'Borne d\'arcade', 'Manette de jeu', 'Joystick', 'Oculus Rift',
    'Clair Obscur: Expedition 33', 'Portal (jeu vidéo)', 'Pong', 'Pac-Man', 'Minecraft', 'Super Mario Bros.', 'Fortnite', '0 A.D.',
    'Pokémon Rouge et Bleu', 'Counter-Strike' ] },
  // Retirés après contrôle visuel : Rocket League, Tetris, League of Legends, SuperTuxKart, The Legend of Zelda, Space Invaders
  // (leur image est un logo ou une affiche qui écrit le nom = réponse donnée), Steam Deck (image noire), Casque de réalité virtuelle (doublon).
  sport: { name: 'Sport', one: 'sport', since: '2026-11-16', titles: [
    'Football', 'Basket-ball', 'Tennis', 'Rugby à XV', 'Handball', 'Volley-ball', 'Beach-volley', 'Natation', 'Water-polo', 'Plongeon',
    'Athlétisme', 'Saut à la perche', 'Lancer du javelot', 'Marathon (sport)', 'Cyclisme sur route', 'VTT', 'BMX', 'Ski alpin', 'Saut à ski',
    'Ski de fond', 'Biathlon', 'Snowboard', 'Hockey sur glace', 'Patinage artistique', 'Curling', 'Bobsleigh', 'Golf', 'Boxe anglaise',
    'Judo', 'Karaté', 'Escrime', 'Lutte', 'Sumo', 'Formule 1', 'Badminton', 'Tennis de table', 'Baseball', 'Football américain', 'Cricket',
    'Hockey sur gazon', 'Escalade', 'Surf', 'Skateboard', 'Équitation', 'Gymnastique artistique', 'Haltérophilie', 'Aviron', 'Canoë-kayak',
    'Voile (sport)', 'Tir à l\'arc', 'Polo', 'Pétanque', 'Bowling', 'Fléchettes', 'Lutte suisse' ] },
};

const KIND = {
  science: ['Albert Einstein', 'Marie Curie', 'Isaac Newton', 'Charles Darwin', 'Thomas Edison', 'Nikola Tesla', 'Sigmund Freud', 'Galilée', 'Alfred Nobel'],
  foot: ['Lionel Messi', 'Cristiano Ronaldo', 'Pelé', 'Zinédine Zidane'],
  musique: ['Elvis Presley', 'Michael Jackson', 'Freddie Mercury', 'John Lennon', 'Bob Marley'],
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJSON(url, tries = 4) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (r.status === 429 || r.status >= 500) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (i >= tries) throw e; await sleep(2000 * (i + 1)); }
  }
}
const fileOf = u => decodeURIComponent(String(u).split('/').pop()).replace(/_/g, ' ');
const strip = h => String(h || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
const clean = t => t.replace(/\s*\([^)]*\)\s*$/, '');

async function fromSparql(c) {
  const q = `SELECT ?item ?title ?img ?sl WHERE { ${c.sparql} ?item wikibase:sitelinks ?sl. FILTER(?sl>${c.min})
    ?art schema:about ?item; schema:isPartOf <https://fr.wikipedia.org/>; schema:name ?title. } ORDER BY DESC(?sl) LIMIT ${c.n * 3}`;
  const j = await getJSON('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q));
  const seen = new Map();
  for (const b of j.results.bindings) {
    const t = b.title.value;
    if (seen.has(t) || (c.skip || []).includes(t)) continue;
    seen.set(t, { title: t, file: IMG_OVERRIDE[t] || fileOf(b.img.value), sl: +b.sl.value });
  }
  return [...seen.values()].slice(0, c.n);
}
// Image choisie à la main quand celle de l'article ne montre pas bien le sujet.
// Pictogrammes, cartes et logos (fichiers SVG) remplacés le 21.12.2026 par des photos : un pictogramme noir est illisible en mode sombre.
const IMG_OVERRIDE = {
  'Natation': 'Swimming.breaststroke.arp.750pix.jpg', // l'article montre un bébé sous l'eau
  'Xylophone': 'Kulintang a Kayo 01.jpg',
  'Autruche d\'Afrique': 'Ostrich (Struthio camelus) female with chicks (6865184870).jpg',
  'Tours Petronas': 'Petronas Towers (452 Meter) (28997168292).jpg',
  'Football': '20180610 FIFA Friendly Match Austria vs. Brazil Miranda 850 0051.jpg',
  'Basket-ball': 'ChrisThomas-Mallet.JPG',
  'Tennis': 'Arthur Ashe Stadium 2005.jpg',
  'Handball': 'CRO - DEN (03) - 2010 European Men\'s Handball Championship.jpg',
  'Volley-ball': '20130330 - Tours Volley-Ball - Spacer\'s Toulouse Volley - 10.jpg',
  'Beach-volley': 'Beachvolley gva2.jpg',
  'Water-polo': 'WaterPolo.JPG',
  'Plongeon': 'Salto ornamental - UnB.jpg',
  'Athlétisme': '110m Helsinki 2005.jpg',
  'Cyclisme sur route': '8e étape Tour de France Femmes 2025 - Début Madeleine - Peloton 1.JPG',
  'Ski alpin': 'Steven Theolier FIS Slalom Hinterstoder 2010.jpg',
  'Saut à ski': 'Thomas Morgenstern World Cup Ski flying Vikersund 2011.jpg',
  'Ski de fond': 'Astrid Jacobsen at Tour de Ski.jpg',
  'Biathlon': 'Biathlon - Mosses - 3.jpg',
  'Snowboard': 'Snowboard-Negative0-05-3A(1).jpg',
  'Hockey sur glace': 'Finlande Russie.jpg',
  'Curling': '2016 WMxCC final - 25.jpg',
  'Bobsleigh': '2025 IBSF WCh - monobob (5 of 61).jpg',
  'Golf': '2022 KPMG Women\'s PGA Championship - Choi Hye-jin (52178461761).jpg',
  'Boxe anglaise': 'Boxing gloves.jpg',
  'Karaté': 'Karate WC Tampere 2006-2.jpg',
  'Escrime': 'Escrime championnat d\'Europe Europees kampioenschap schermen dag 6 - -2.jpg',
  'Badminton': 'Carolin Marin.jpg',
  'Tennis de table': 'Mondial Ping - Men\'s Doubles - Semifinals - 34.jpg',
  'Hockey sur gazon': 'Field hockey at the 2018 Summer Youth Olympics – Boys Preliminary Round – MAS-ARG (141).jpg',
  'Escalade': 'Bouldering in Corme, Galicia (Spain).jpg',
  'Gymnastique artistique': '2015 European Artistic Gymnastics Championships - Rings - Denis Ablyazin 11.jpg',
  'Haltérophilie': '2018-10-11 Snatch (Weightlifting Girls\' 58kg) at 2018 Summer Youth Olympics by Sandro Halank–020.jpg',
  'Canoë-kayak': 'Canoe-kayak-marathon.jpg',
  'Nautisme (voile)': 'Tornadokils.jpg',
  'Tir à l\'arc': 'Archerie.jpg',
  'Patinage artistique': 'Laurine LECAVELIER-GPFrance 2018-Ladies FS-IMG 7623.jpeg',
};
async function fromTitles(titles) {
  const out = [];
  for (let i = 0; i < titles.length; i += 40) {
    const part = titles.slice(i, i + 40);
    const j = await getJSON('https://fr.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages|pageprops&piprop=name&ppprop=wikibase_item&titles=' + encodeURIComponent(part.join('|')));
    const pages = Object.values(j.query.pages || {});
    const byTitle = new Map(pages.map(p => [p.title, p]));
    const redir = new Map((j.query.redirects || []).concat(j.query.normalized || []).map(r => [r.from, r.to]));
    part.forEach((t, k) => {
      let tt = t; for (let n = 0; n < 3 && redir.has(tt); n++) tt = redir.get(tt);
      const p = byTitle.get(tt);
      if (!p || p.missing !== undefined || !p.pageimage) { console.warn('  ✗ ' + t); return; }
      out.push({ title: p.title, label: t, file: IMG_OVERRIDE[t] || IMG_OVERRIDE[p.title] || p.pageimage.replace(/_/g, ' '), sl: 1000 - (i + k) });
    });
  }
  return out;
}
// Descriptions courtes (Wikidata) et infos d'image (Commons) pour une liste.
async function describe(list) {
  for (let i = 0; i < list.length; i += 40) {
    const part = list.slice(i, i + 40);
    const j = await getJSON('https://fr.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=description&titles=' + encodeURIComponent(part.map(x => x.title).join('|')));
    const d = new Map(Object.values(j.query.pages || {}).map(p => [p.title, p.description]));
    part.forEach(x => { x.desc = d.get(x.title) || ''; });
    const f = await getJSON('https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|size|extmetadata&iiurlwidth=' + WIDTH + '&titles=' + encodeURIComponent(part.map(x => 'File:' + x.file).join('|')));
    const norm = new Map((f.query.normalized || []).map(r => [r.to, r.from]));
    const info = new Map();
    Object.values(f.query.pages || {}).forEach(p => { if (p.imageinfo) info.set((norm.get(p.title) || p.title).replace(/^File:|^Fichier:/, ''), p.imageinfo[0]); });
    part.forEach(x => {
      const ii = info.get(x.file) || info.get(x.file.replace(/_/g, ' '));
      if (!ii) { x.bad = true; return; }
      const m = ii.extmetadata || {};
      x.thumb = ii.thumburl; x.page = ii.descriptionurl; x.lu = strip(m.LicenseUrl && m.LicenseUrl.value).replace(/^http:/, 'https:'); // lien vers le texte de la licence
      x.credit = [strip(m.Artist && m.Artist.value).slice(0, 80) || 'Wikimedia Commons', strip(m.LicenseShortName && m.LicenseShortName.value)].filter(Boolean).join(' · ');
    });
    await sleep(300);
  }
  return list.filter(x => !x.bad && x.thumb);
}

// Personnalités : g = 'f' ou 'h' d'après Wikidata (P21), pour proposer quatre femmes ou quatre hommes. Rien pour les groupes.
async function addGender(items) {
  const todo = items.filter(i => i.c === 'personne' && !i.g && i.k !== 'groupe');
  for (let i = 0; i < todo.length; i += 40) {
    const part = todo.slice(i, i + 40);
    const j = await getJSON('https://fr.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageprops&ppprop=wikibase_item&titles=' + encodeURIComponent(part.map(x => x.t).join('|')));
    const id = new Map(Object.values(j.query.pages || {}).map(p => [p.title, (p.pageprops || {}).wikibase_item])), to = new Map((j.query.redirects || []).concat(j.query.normalized || []).map(r => [r.from, r.to]));
    const ids = part.map(x => { let t = x.t; for (let n = 0; n < 3 && to.has(t); n++) t = to.get(t); return id.get(t); });
    const e = (await getJSON('https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims&ids=' + ids.filter(Boolean).join('|'))).entities || {};
    part.forEach((x, k) => {
      const c = ((e[ids[k]] || {}).claims || {}).P21, v = c && c[0].mainsnak.datavalue && c[0].mainsnak.datavalue.value.id;
      if (v === 'Q6581072') x.g = 'f'; else if (v === 'Q6581097') x.g = 'h'; else console.warn('  ? femme ou homme à indiquer à la main (champ g) : ' + x.l);
    });
    await sleep(2000);
  }
}

// tools/quiz-extra.json : éléments choisis et contrôlés à la main (films, et ajouts aux jeux vidéo et tableaux).
// Films : jamais d'affiche ni d'image protégée, seulement des photos libres (objets, costumes, lieux) ou des films du domaine public.
// « r » : rang de notoriété ; « since » : absents des quiz du jour d'avant cette date.
// node tools/make-quiz.js extra         → n'ajoute que les éléments de quiz-extra.json qui manquent
// node tools/make-quiz.js               → reconstruit toute la banque
// node tools/make-quiz.js sport jeuvideo → ne (re)construit que ces catégories, le reste est gardé tel quel
// Ajouts sans date dans quiz-extra.json : ils entrent dans le quiz en 4 fois, 25 % chaque lundi (champ from, tous modes de jeu).
// Le premier lundi est au moins deux jours plus tard, pour avoir le temps de déployer. Chaque part mélange les thèmes et les niveaux.
function planMondays(list) {
  const fresh = list.filter(x => !x.since && !x.from);
  if (!fresh.length) return;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const d = new Date(today + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 2);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  const mondays = [0, 7, 14, 21].map(n => new Date(d.getTime() + n * 864e5).toISOString().slice(0, 10));
  fresh.sort((a, b) => a.c < b.c ? -1 : a.c > b.c ? 1 : a.r - b.r).forEach((x, i) => { x.from = mondays[i % 4]; });
  fs.writeFileSync(path.join(__dirname, 'quiz-extra.json'), '[\n' + list.map(x => JSON.stringify(x)).join(',\n') + '\n]\n');
  mondays.forEach(m => console.log('Lundi ' + m + ' :', fresh.filter(x => x.from === m).map(x => x.l).join(', ')));
}

(async () => {
  fs.mkdirSync(IMG, { recursive: true });
  const only = process.argv.slice(2);
  let items = [], cats = {};
  if (only.length) {
    const old = JSON.parse(fs.readFileSync(path.join(OUT, 'questions.json'), 'utf8'));
    cats = old.cats; items = old.items.filter(i => !only.includes(i.c));
  }
  for (const [key, c] of Object.entries(CATS)) {
    if (only.length && !only.includes(key)) continue;
    process.stdout.write(key + '… ');
    let list = c.sparql ? await fromSparql(c) : await fromTitles(c.titles);
    list = await describe(list);
    cats[key] = { name: c.name, one: c.one, flag: !!c.flag };
    if (c.since) cats[key].since = c.since;
    for (const x of list) {
      const id = crypto.createHash('sha256').update(key + '|' + x.title).digest('hex').slice(0, 10);
      const file = path.join(IMG, id + '.jpg');
      if (!fs.existsSync(file)) {
        try {
          const r = await fetch(x.thumb, { headers: UA });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
          await sleep(150);
        } catch (e) { console.warn('  ✗ image ' + x.title + ' : ' + e.message); continue; }
      }
      items.push({ id, c: key, l: clean(x.label || x.title).replace(/^Ville de /, ''), t: x.title, d: x.desc, r: x.sl, cr: x.credit, src: x.page, ...(x.lu ? { lu: x.lu } : {}) });
    }
    console.log(items.filter(i => i.c === key).length);
  }
  // Rang de notoriété dans la catégorie (0 = le plus connu) : sert à doser la difficulté.
  for (const key of Object.keys(cats)) {
    if (only.length && !only.includes(key)) continue; // catégories gardées : rang déjà calculé
    items.filter(i => i.c === key).sort((a, b) => b.r - a.r).forEach((it, k) => { it.r = k; });
  }
  cats.film = { name: 'Films', one: 'film', flag: false, since: '2026-12-25' };
  const allExtra = JSON.parse(fs.readFileSync(path.join(__dirname, 'quiz-extra.json'), 'utf8'));
  planMondays(allExtra);
  const extra = allExtra.filter(x => !only.length || only.includes('extra') || only.includes(x.c))
    .map(x => Object.assign({ id: crypto.createHash('sha256').update(x.c + '|' + x.t).digest('hex').slice(0, 10) }, x)).filter(x => !items.some(i => i.id === x.id));
  for (const x of await describe(extra.map(x => Object.assign(x, { title: x.t })))) {
    const file = path.join(IMG, x.id + '.jpg');
    if (!fs.existsSync(file)) {
      const r = await fetch(x.thumb, { headers: UA });
      if (!r.ok) { console.warn('  ✗ image ' + x.t + ' : HTTP ' + r.status); continue; }
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      await sleep(400);
    }
    items.push({ id: x.id, c: x.c, l: x.l, t: x.t, d: x.d, r: x.r, cr: x.credit, src: x.page, ...(x.lu ? { lu: x.lu } : {}), ...(x.k ? { k: x.k } : {}), ...(x.g ? { g: x.g } : {}), ...(x.since ? { since: x.since } : {}), ...(x.from ? { from: x.from } : {}) });
  }
  // Domaine des personnalités : les mauvaises réponses sont prises dans le même domaine.
  items.forEach(i => { if (i.c === 'personne' && !i.k) { const k = Object.keys(KIND).find(k => KIND[k].includes(i.l)); if (k) i.k = k; } });
  await addGender(items);
  cats.personne.one = CATS.personne.one;
  fs.writeFileSync(path.join(OUT, 'questions.json'), JSON.stringify({ v: 1, cats, items }));
  console.log('Total :', items.length, 'éléments');
})();
