'use strict';
/* Mon Cahier — tout le fonctionnement de l'interface.
   Chaque recette est un fichier sur l'appareil (voir src-tauri/src/main.rs) : il est créé quand
   on l'ajoute, mis à jour quand on la modifie, effacé quand on la supprime.
   Ouvert dans un simple navigateur (pour tester), tout va dans le stockage du navigateur. */

const TAURI = window.__TAURI__ && window.__TAURI__.core;
const DOSSIERS_DE_BASE = ['Plats', 'Desserts', 'Sauces', 'Entrées'];

let cahier = { version: 1, dossiers: DOSSIERS_DE_BASE.slice(), recettes: [] };
const etat = { recherche: '', filtre: null, tri: 'modifiee', coches: {}, portions: {} };

/* ---------- Stockage : un fichier par recette ---------- */
const memoire = {
  lire: () => { try { return JSON.parse(localStorage.getItem('mon-cahier') || '{}'); } catch { return {}; } },
  ecrire: (d) => localStorage.setItem('mon-cahier', JSON.stringify(d)),
};
const stock = TAURI ? {
  lister: async () => (await TAURI.invoke('lister_recettes')).map((t) => JSON.parse(t)),
  dossiers: async () => { const t = await TAURI.invoke('lire_reglages'); return t ? JSON.parse(t).dossiers : null; },
  sauver: (r, photo) => TAURI.invoke('enregistrer_recette', { id: r.id, recette: JSON.stringify({ ...r, photo: null }), photo }),
  supprimer: (id) => TAURI.invoke('supprimer_recette', { id }),
  sauverDossiers: (d) => TAURI.invoke('enregistrer_reglages', { contenu: JSON.stringify({ dossiers: d }) }),
} : {
  lister: async () => memoire.lire().recettes || [],
  dossiers: async () => memoire.lire().dossiers || null,
  sauver: async (r, photo) => { const d = memoire.lire(); d.recettes = (d.recettes || []).filter((x) => x.id !== r.id); const ancienne = cahier.recettes.find((x) => x.id === r.id); d.recettes.push({ ...r, photo: photo == null ? (ancienne?.photo || '') : photo }); memoire.ecrire(d); },
  supprimer: async (id) => { const d = memoire.lire(); d.recettes = (d.recettes || []).filter((x) => x.id !== id); memoire.ecrire(d); },
  sauverDossiers: async (dossiers) => { const d = memoire.lire(); d.dossiers = dossiers; memoire.ecrire(d); },
};

async function charger() {
  try {
    const [recettes, dossiers] = await Promise.all([stock.lister(), stock.dossiers()]);
    cahier = {
      version: 1,
      dossiers: Array.isArray(dossiers) ? dossiers : DOSSIERS_DE_BASE.slice(),
      recettes: recettes.map(normaliser),
    };
  } catch (e) {
    toast('Impossible de lire le cahier : ' + e);
  }
}

/* photo : undefined = inchangée, '' = retirée, data URL = nouvelle */
async function sauverRecette(r, photo) {
  try { await stock.sauver(r, photo === undefined ? null : photo); }
  catch (e) { toast("Attention, l'enregistrement a échoué : " + e); }
}
async function supprimerRecette(id) {
  try { await stock.supprimer(id); }
  catch (e) { toast('Suppression impossible : ' + e); }
}

function normaliser(r) {
  return {
    id: r.id || nouvelId(),
    nom: String(r.nom || 'Sans nom'),
    dossier: r.dossier || '',
    prep: r.prep || '',
    cuisson: r.cuisson || '',
    personnes: Number(r.personnes) || 0,
    etiquettes: Array.isArray(r.etiquettes) ? r.etiquettes : [],
    ingredients: (Array.isArray(r.ingredients) ? r.ingredients : []).map(versIngredient).filter((i) => i.qte || i.nom),
    etapes: Array.isArray(r.etapes) ? r.etapes : [],
    note: r.note || '',
    photo: r.photo || '',
    favori: !!r.favori,
    aTester: !!r.aTester,
    creee: r.creee || Date.now(),
    modifiee: r.modifiee || Date.now(),
  };
}

function nouvelId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/* ---------- Petits outils ---------- */
const $ = (s, el = document) => el.querySelector(s);
const echap = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const trouver = (id) => cahier.recettes.find((r) => r.id === id);
const sansAccents = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('visible');
  clearTimeout(toast.minuteur);
  toast.minuteur = setTimeout(() => t.classList.remove('visible'), 2600);
}

/* « 1 h 15 », « 40 min », « 2h30 » → minutes */
function minutes(t) {
  if (!t) return 0;
  const s = sansAccents(t).replace(/\s/g, '');
  const h = s.match(/(\d+)h(\d+)?/);
  if (h) return Number(h[1]) * 60 + Number(h[2] || 0);
  const m = s.match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}
function tempsTotal(r) {
  const total = minutes(r.prep) + minutes(r.cuisson);
  if (!total) return '';
  if (total < 60) return total + ' min';
  return Math.floor(total / 60) + ' h' + (total % 60 ? ' ' + String(total % 60).padStart(2, '0') : '');
}

/* ---------- Quantités adaptées au nombre de personnes ----------
   Recette notée pour 6, faite pour 2 :
     « 1,2 kg de veau »         → « 400 g de veau »
     « 3 œufs »                 → « 1 œufs »
     « 2 c. à soupe de crème »  → « ⅔ c. à soupe de crème »
     « 200 à 250 g de farine »  → « 65 à 85 g de farine »
   Dans les étapes, seules les quantités avec une unité (g, cl, cuillères…) changent :
   les minutes et les degrés restent les mêmes. */
const GLYPHES = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8 };
const NB = '(?:\\d+ \\d+/\\d+|\\d+/\\d+|\\d+(?:[.,]\\d+)?[½¼¾⅓⅔⅛]?|[½¼¾⅓⅔⅛])';
const RE_QTE = new RegExp(`(${NB})(?:(\\s*(?:à|-|–|ou)\\s*)(${NB}))?`, 'g');
const RE_METRIQUE = /^(\s*)(kilogrammes?|kilos?|kg|grammes?|mg|g|litres?|dl|cl|ml|l)(?![a-zà-ÿ])/i;
const RE_CUILLERE = /^\s*(c\.?\s?à\s?(soupe|café)|c\.?\s?à\s?[sc]\.?|cuill[eè]res?|càs|càc|cas|cac|cs|cc)(?![a-zà-ÿ])/i;
const MASSE = { mg: 0.001, g: 1, gramme: 1, grammes: 1, kg: 1000, kilo: 1000, kilos: 1000, kilogramme: 1000, kilogrammes: 1000 };
const VOLUME = { ml: 1, cl: 10, dl: 100, l: 1000, litre: 1000, litres: 1000 };
const virgule = (v) => String(v).replace('.', ',');

function valeur(t) {
  let m;
  if ((m = t.match(/^(\d+) (\d+)\/(\d+)$/))) return +m[1] + m[2] / m[3];
  if ((m = t.match(/^(\d+)\/(\d+)$/))) return m[1] / m[2];
  const g = GLYPHES[t.slice(-1)] || 0;
  const n = g ? t.slice(0, -1) : t;
  return (n ? Number(n.replace(',', '.')) : 0) + g;
}

/* Pour ce qui se compte (œufs, cuillères, boîtes…) : 1 ½, ⅓, ¾ plutôt que 0,33 */
function joli(v) {
  if (v >= 10) return String(Math.round(v));
  const parts = [[0, ''], [1 / 4, '¼'], [1 / 3, '⅓'], [1 / 2, '½'], [2 / 3, '⅔'], [3 / 4, '¾'], [1, '']];
  let ent = Math.floor(v);
  const reste = v - ent;
  let [f, s] = parts.reduce((a, b) => (Math.abs(b[0] - reste) < Math.abs(a[0] - reste) ? b : a));
  if (f === 1) ent += 1;
  if (!ent && !s) s = '¼'; // jamais « 0 œuf »
  return ent ? (s ? `${ent} ${s}` : String(ent)) : s;
}

/* Grammes et litres : arrondis de cuisine, et 0,4 kg devient 400 g */
function arrondi(v) {
  return v < 10 ? Math.round(v * 2) / 2 : v < 100 ? Math.round(v) : Math.round(v / 5) * 5;
}
function metrique(valeurs, unite) {
  const u = unite.toLowerCase();
  const masse = u in MASSE;
  const base = valeurs.map((v) => v * (masse ? MASSE[u] : VOLUME[u]));
  const max = Math.max(...base);
  const [div, nom] = masse ? (max >= 1000 ? [1000, 'kg'] : [1, 'g'])
    : max >= 1000 ? [1000, 'l'] : u === 'ml' ? [1, 'ml'] : [10, 'cl'];
  const txt = base.map((v) => virgule(div === 1000 ? Math.round((v / div) * 100) / 100 : arrondi(v / div)));
  return { txt, nom };
}

/* Renvoie la ligne prête à afficher (HTML), les quantités changées en vert */
function aLEchelle(ligne, facteur, etape = false) {
  if (facteur === 1) return echap(ligne);
  let sortie = '', dernier = 0, fait = false;
  for (const m of ligne.matchAll(RE_QTE)) {
    if (!etape && fait) break; // un ingrédient : seule sa première quantité change
    if (m.index < dernier) continue;
    const avant = ligne.slice(0, m.index);
    if ((avant.match(/\(/g) || []).length > (avant.match(/\)/g) || []).length) continue; // « (400 g) » entre parenthèses : inchangé
    if (/[0-9A-Za-zÀ-ÿ]$/.test(avant)) continue; // fait partie d'un mot, ex. « farine T45 »
    const apres = ligne.slice(m.index + m[0].length);
    const met = apres.match(RE_METRIQUE);
    if (etape && !met && !RE_CUILLERE.test(apres)) continue;
    const valeurs = [m[1], m[3]].filter(Boolean).map((t) => valeur(t) * facteur);
    let rempl, fin = m.index + m[0].length;
    if (met) {
      const { txt, nom } = metrique(valeurs, met[2]);
      rempl = txt.join(m[2] || '') + ' ' + nom;
      fin += met[0].length;
    } else {
      rempl = valeurs.map(joli).join(m[2] || '');
    }
    sortie += echap(ligne.slice(dernier, m.index)) + `<strong class="adapte">${echap(rempl)}</strong>`;
    dernier = fin;
    fait = true;
  }
  return sortie + echap(ligne.slice(dernier));
}

/* ---------- Un ingrédient = quantité + unité + nom ---------- */
const UNITES = [
  ['', 'à la pièce'],
  ['Poids', ['g', 'kg']],
  ['Volume', ['ml', 'cl', 'l']],
  ['Cuillères', ['c. à soupe', 'c. à café']],
  ['Autres', ['pincée', 'sachet', 'boîte', 'tranche', 'gousse', 'botte', 'verre']],
];
const TOUTES_UNITES = UNITES.flatMap(([, u]) => (Array.isArray(u) ? u : []));
const PLURIEL = ['pincée', 'sachet', 'boîte', 'tranche', 'gousse', 'botte', 'verre'];
// pour relire les anciennes recettes écrites en une ligne (« 200 g de farine »)
const ALIAS = [
  [/^(kilogrammes?|kilos?|kg)(?![a-zà-ÿ])/i, 'kg'],
  [/^(grammes?|gr|g)(?![a-zà-ÿ])/i, 'g'],
  [/^(millilitres?|ml)(?![a-zà-ÿ])/i, 'ml'],
  [/^(centilitres?|cl)(?![a-zà-ÿ])/i, 'cl'],
  [/^(litres?|l)(?![a-zà-ÿ'’])/i, 'l'],
  [/^(c\.?\s?à\s?(soupe|s\.?)|cuill[eè]res?\s+à\s+soupe|càs|cas|cs)(?![a-zà-ÿ])/i, 'c. à soupe'],
  [/^(c\.?\s?à\s?(café|c\.?)|cuill[eè]res?\s+à\s+café|càc|cac|cc)(?![a-zà-ÿ])/i, 'c. à café'],
  ...PLURIEL.map((u) => [new RegExp(`^${u.replace('î', '[îi]')}s?(?![a-zà-ÿ])`, 'i'), u]),
];

function versIngredient(x) {
  if (x && typeof x === 'object') {
    return { qte: String(x.qte ?? '').trim(), unite: TOUTES_UNITES.includes(x.unite) ? x.unite : '', nom: String(x.nom ?? '').trim() };
  }
  const t = String(x ?? '').trim();
  const m = t.match(new RegExp(`^(${NB}(?:\\s*(?:à|-|–)\\s*${NB})?)\\s*`));
  if (!m) return { qte: '', unite: '', nom: t };
  let reste = t.slice(m[0].length), unite = '';
  for (const [re, u] of ALIAS) {
    const a = reste.match(re);
    if (a) { unite = u; reste = reste.slice(a[0].length).trim(); break; }
  }
  return { qte: m[1].trim(), unite, nom: reste.replace(/^(de |d'|d’)/i, '') };
}
const texteIngredient = (i) => [i.qte, i.unite, i.nom].filter(Boolean).join(' ');

/* Quantité affichée, adaptée au nombre de personnes : « 400 g », « 1 ½ c. à soupe », « 2 gousses » */
function quantite(ing, facteur) {
  const m = ing.qte.match(new RegExp(`^(${NB})(?:(\\s*(?:à|-|–)\\s*)(${NB}))?$`));
  if (!m) return [ing.qte, ing.unite].filter(Boolean).join(' '); // « quelques », « un peu »…
  const valeurs = [m[1], m[3]].filter(Boolean).map((t) => valeur(t) * facteur);
  const sep = m[2] || '';
  if (ing.unite in MASSE || ing.unite in VOLUME) {
    if (facteur === 1) return `${ing.qte} ${ing.unite}`;
    const { txt, nom } = metrique(valeurs, ing.unite);
    return txt.join(sep) + ' ' + nom;
  }
  const nombre = facteur === 1 ? ing.qte : valeurs.map(joli).join(sep);
  const u = ing.unite && PLURIEL.includes(ing.unite) && Math.max(...valeurs) >= 2 ? ing.unite + 's' : ing.unite;
  return u ? `${nombre} ${u}` : nombre;
}
function afficherIngredient(ing, facteur) {
  if (!ing.qte) return `<span class="nom-ing">${aLEchelle(ing.nom, facteur)}</span>`;
  return `<span class="qte${facteur !== 1 ? ' adapte' : ''}">${echap(quantite(ing, facteur))}</span><span class="nom-ing">${echap(ing.nom)}</span>`;
}

function bonjour() {
  const h = new Date().getHours();
  return h < 5 ? 'Bonne nuit !' : h < 12 ? 'Bonjour !' : h < 18 ? 'Bon après-midi !' : 'Bonsoir !';
}

function dateLisible(ms) {
  const jours = Math.floor((Date.now() - ms) / 86400000);
  if (jours <= 0) return "aujourd'hui";
  if (jours === 1) return 'hier';
  if (jours < 7) return `il y a ${jours} jours`;
  return 'le ' + new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

/* Réduit une photo à 1200 px pour garder le cahier léger */
function lirePhoto(fichier) {
  return new Promise((ok, ko) => {
    if (!fichier || !fichier.type.startsWith('image/')) return ko(new Error("Ce n'est pas une image"));
    const lecteur = new FileReader();
    lecteur.onerror = () => ko(lecteur.error);
    lecteur.onload = () => {
      const img = new Image();
      img.onerror = () => ko(new Error('Image illisible'));
      img.onload = () => {
        const max = 1200;
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        ok(c.toDataURL('image/jpeg', 0.82));
      };
      img.src = lecteur.result;
    };
    lecteur.readAsDataURL(fichier);
  });
}

/* ---------- Menu ---------- */
function dessinerMenu(route) {
  const n = (f) => cahier.recettes.filter(f).length;
  const filtreActuel = route.vue === 'accueil' ? etat.filtre : null;
  const lien = (href, nom, nb, actif) =>
    `<a class="lien${actif ? ' actif' : ''}" href="${href}"><span>${echap(nom)}</span><span class="nb">${nb}</span></a>`;
  $('#liens-principaux').innerHTML =
    lien('#/', 'Toutes les recettes', cahier.recettes.length, route.vue === 'accueil' && !filtreActuel) +
    lien('#/?f=favoris', 'Favoris', n((r) => r.favori), filtreActuel === 'favoris') +
    lien('#/?f=tester', 'À tester', n((r) => r.aTester), filtreActuel === 'tester');
  $('#liens-dossiers').innerHTML = cahier.dossiers
    .map((d) => lien('#/?d=' + encodeURIComponent(d), d, n((r) => r.dossier === d), filtreActuel === 'd:' + d))
    .join('');
}

/* ---------- Accueil ---------- */
function vueAccueil(params) {
  etat.filtre = params.get('f') || (params.get('d') ? 'd:' + params.get('d') : null);
  const dossier = params.get('d');
  let titre = 'Toutes mes recettes';
  let liste = cahier.recettes.slice();
  if (etat.filtre === 'favoris') { titre = 'Mes favoris'; liste = liste.filter((r) => r.favori); }
  if (etat.filtre === 'tester') { titre = 'À tester'; liste = liste.filter((r) => r.aTester); }
  if (dossier) { titre = dossier; liste = liste.filter((r) => r.dossier === dossier); }

  // petits filtres : rapide, végé… + les étiquettes les plus utilisées
  const compte = {};
  liste.forEach((r) => r.etiquettes.forEach((e) => (compte[e] = (compte[e] || 0) + 1)));
  const tops = Object.keys(compte).sort((a, b) => compte[b] - compte[a]).slice(0, 6);
  const puce = params.get('e');

  const q = sansAccents(etat.recherche.trim());
  let affichees = liste.filter((r) => {
    if (puce === '__rapide') { const t = minutes(r.prep) + minutes(r.cuisson); if (!t || t > 30) return false; }
    else if (puce && !r.etiquettes.includes(puce)) return false;
    if (!q) return true;
    return sansAccents([r.nom, r.dossier, r.note, ...r.etiquettes, ...r.ingredients.map(texteIngredient)].join(' ')).includes(q);
  });
  const tris = {
    modifiee: (a, b) => b.modifiee - a.modifiee,
    nom: (a, b) => a.nom.localeCompare(b.nom, 'fr'),
    temps: (a, b) => (minutes(a.prep) + minutes(a.cuisson) || 1e9) - (minutes(b.prep) + minutes(b.cuisson) || 1e9),
  };
  affichees.sort(tris[etat.tri] || tris.modifiee);

  const base = new URLSearchParams(params);
  const lienPuce = (val) => { const p = new URLSearchParams(base); if (val) p.set('e', val); else p.delete('e'); return '#/?' + p.toString(); };
  const chip = (val, nom) => `<a class="chip${(puce || '') === (val || '') ? ' actif' : ''}" href="${lienPuce(val)}" style="text-decoration:none">${echap(nom)}</a>`;

  const cartes = affichees.map((r) => {
    const fond = r.photo ? `style="background-image:url('${r.photo}')"` : '';
    const meta = [r.dossier, tempsTotal(r)].filter(Boolean).join(' · ');
    return `<a class="carte" href="#/r/${r.id}">
      <span class="visuel ${r.photo ? '' : 'photo-vide'}" ${fond}>${r.photo ? '' : 'Pas encore de photo'}${r.favori ? '<span class="coeur" aria-label="Favori">♥</span>' : ''}</span>
      <span class="texte"><span class="nom">${echap(r.nom)}</span><span class="meta">${echap(meta || 'Sans dossier')}</span></span>
    </a>`;
  }).join('');

  let corps;
  if (!cahier.recettes.length) {
    corps = `<div class="vide"><div class="grand">Ton cahier est encore vide</div>
      <div>Commence par la recette que tu fais le plus souvent.</div>
      <a class="btn principal" href="#/ecrire">Écrire ma première recette</a></div>`;
  } else if (!affichees.length) {
    corps = `<div class="vide"><div>Aucune recette ne correspond.</div></div>`;
  } else {
    corps = `<div class="grille">${cartes}<a class="carte ajouter" href="#/ecrire${dossier ? '?d=' + encodeURIComponent(dossier) : ''}"><span class="plus">+</span><span style="font-weight:600;font-size:14px">Écrire une recette</span></a></div>`;
  }

  const aTester = cahier.recettes.filter((r) => r.aTester).slice(0, 5);
  const bandeau = !etat.filtre && aTester.length
    ? `<div class="bandeau-tester"><span class="main">À tester bientôt :</span>${aTester.map((r) => `<a href="#/r/${r.id}">${echap(r.nom)}</a>`).join(' · ')}</div>`
    : '';

  $('#vue').innerHTML = `
    <div class="entete">
      <div><div class="bonjour">${bonjour()}</div><h1>${echap(titre)}</h1></div>
      <label class="recherche">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
        <input id="recherche" type="search" placeholder="Chercher un plat ou un ingrédient…" aria-label="Rechercher" value="${echap(etat.recherche)}">
      </label>
    </div>
    ${cahier.recettes.length ? `<div class="filtres">
      ${chip(null, 'Tout · ' + liste.length)}${chip('__rapide', '30 min ou moins')}${tops.map((t) => chip(t, t)).join('')}
      <label class="tri">Trier
        <select id="tri"><option value="modifiee">modifiées récemment</option><option value="nom">par nom</option><option value="temps">les plus rapides</option></select>
      </label>
    </div>` : ''}
    ${corps}${bandeau}`;

  const champ = $('#recherche');
  champ.addEventListener('input', () => {
    etat.recherche = champ.value;
    const pos = champ.selectionStart;
    vueAccueil(params);
    const c = $('#recherche'); c.focus(); c.setSelectionRange(pos, pos);
  });
  const tri = $('#tri');
  if (tri) { tri.value = etat.tri; tri.addEventListener('change', () => { etat.tri = tri.value; vueAccueil(params); }); }
}

/* ---------- Une recette ---------- */
function vueRecette(id) {
  const r = trouver(id);
  if (!r) return (location.hash = '#/');
  const base = r.personnes || 0;
  const pers = etat.portions[id] || base;
  const facteur = base ? pers / base : 1;
  const coches = etat.coches[id] || (etat.coches[id] = {});

  const chips = [
    r.prep && `<span class="etiquette">Préparation ${echap(r.prep)}</span>`,
    r.cuisson && `<span class="etiquette">Cuisson ${echap(r.cuisson)}</span>`,
    base && `<span class="portions"><button type="button" id="moins" aria-label="Une personne de moins">−</button><span>${pers} personne${pers > 1 ? 's' : ''}</span><button type="button" id="plus" aria-label="Une personne de plus">+</button></span>`,
    ...r.etiquettes.map((e) => `<span class="etiquette">${echap(e)}</span>`),
  ].filter(Boolean).join('');

  $('#vue').innerHTML = `
    <div class="feuille">
      <div class="fil"><span><a href="#/">Mon cahier</a>${r.dossier ? ` / <a href="#/?d=${encodeURIComponent(r.dossier)}">${echap(r.dossier)}</a>` : ''} / ${echap(r.nom)}</span>
        <span class="dates">Modifiée ${dateLisible(r.modifiee)}</span></div>
      <div class="tete-recette">
        <div class="infos">
          <h1>${echap(r.nom)}</h1>
          <div class="ligne-chips">${chips}</div>
          ${base && pers !== base ? `<div class="bandeau-portions">
            <span>Quantités adaptées pour <strong>${pers} personne${pers > 1 ? 's' : ''}</strong> (recette notée pour ${base}).${pers < base ? ' Dans un plat plus petit, la cuisson est souvent un peu plus courte : surveille-la.' : ''}</span>
            <button type="button" class="lien-bouton" id="revenir">Revenir à ${base}</button></div>` : ''}
          <div class="actions">
            ${r.etapes.length ? `<a class="btn principal" href="#/cuisine/${r.id}">Mode cuisine</a>` : ''}
            ${r.ingredients.length ? `<button class="btn" type="button" id="courses"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h8.9a1 1 0 0 0 1-.8L20 8H6.2"/><circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/></svg>Ajouter aux courses</button>` : ''}
            <a class="btn" href="#/ecrire/${r.id}">Modifier</a>
            <button class="btn" type="button" id="favori" aria-pressed="${r.favori}">${r.favori ? '♥ Favori' : '♡ Ajouter aux favoris'}</button>
            <button class="btn" type="button" id="tester" aria-pressed="${r.aTester}">${r.aTester ? '✓ À tester' : 'À tester'}</button>
          </div>
        </div>
        ${r.photo ? `<img class="photo" src="${r.photo}" alt="Photo : ${echap(r.nom)}">` : ''}
      </div>
      <div class="deux-colonnes">
        <section><h2>Ingrédients</h2>
          ${r.ingredients.length ? r.ingredients.map((ing, i) => `<label class="ingredient${coches[i] ? ' coche' : ''}"><input type="checkbox" data-i="${i}" ${coches[i] ? 'checked' : ''}><span class="texte-ing">${afficherIngredient(ing, facteur)}</span></label>`).join('') : '<p class="dates">Aucun ingrédient noté.</p>'}
          ${!base && r.ingredients.length ? `<p class="aide-portions">Pour adapter les quantités à un autre nombre de personnes, indique pour combien est cette recette dans <a href="#/ecrire/${r.id}">Modifier</a>.</p>` : ''}
        </section>
        <section><h2>Préparation</h2>
          ${r.etapes.length ? `<ol class="etapes">${r.etapes.map((e) => `<li><span>${aLEchelle(e, facteur, true)}</span></li>`).join('')}</ol>` : '<p class="dates">Aucune étape notée.</p>'}
        </section>
      </div>
      ${r.note ? `<div class="note-main">${echap(r.note)}</div>` : ''}
      <div style="display:flex;justify-content:flex-end"><button class="btn danger" type="button" id="supprimer">Supprimer la recette</button></div>
    </div>`;

  $('#vue').querySelectorAll('.ingredient input').forEach((c) =>
    c.addEventListener('change', () => { coches[c.dataset.i] = c.checked; c.closest('.ingredient').classList.toggle('coche', c.checked); }));
  const changerPortions = (d) => { etat.portions[id] = Math.max(1, pers + d); vueRecette(id); };
  if (base) {
    $('#moins').onclick = () => changerPortions(-1);
    $('#plus').onclick = () => changerPortions(1);
    $('#moins').disabled = pers <= 1;
    const r0 = $('#revenir');
    if (r0) r0.onclick = () => { delete etat.portions[id]; vueRecette(id); };
  }
  $('#favori').onclick = () => { r.favori = !r.favori; sauverRecette(r); rafraichir(); };
  if ($('#courses')) $('#courses').onclick = () => ouvrirCourses(r, facteur, base ? pers : 0);
  $('#tester').onclick = () => { r.aTester = !r.aTester; sauverRecette(r); rafraichir(); };
  $('#supprimer').onclick = () => {
    if (!confirm(`Supprimer « ${r.nom} » ? Elle disparaîtra de ton cahier.`)) return;
    cahier.recettes = cahier.recettes.filter((x) => x.id !== id);
    supprimerRecette(id);
    toast('Recette supprimée');
    location.hash = '#/';
  };
}

/* ---------- Écrire / modifier ---------- */
function vueEcrire(id, params) {
  const existante = id ? trouver(id) : null;
  if (id && !existante) return (location.hash = '#/');
  const r = normaliser(existante ? JSON.parse(JSON.stringify(existante)) : { dossier: params.get('d') || cahier.dossiers[0] || '' });
  const ingVide = () => ({ qte: '', unite: '', nom: '' });
  if (!r.ingredients.length) r.ingredients = [ingVide()];
  if (!r.etapes.length) r.etapes = [''];
  let modifie = false;
  let photoChangee = false;

  const options = cahier.dossiers.map((d) => `<option ${d === r.dossier ? 'selected' : ''}>${echap(d)}</option>`).join('') +
    `<option value="" ${!r.dossier ? 'selected' : ''}>Sans dossier</option>`;

  $('#vue').innerHTML = `
    <div class="barre-ecrire">
      <div class="fil"><span><a href="${existante ? '#/r/' + r.id : '#/'}">← ${existante ? echap(existante.nom) : 'Mon cahier'}</a> / <strong style="color:var(--texte)">${existante ? 'Modifier' : 'Nouvelle recette'}</strong></span></div>
      <div class="actions"><span class="etat" id="etat"></span>
        <a class="btn" href="${existante ? '#/r/' + r.id : '#/'}" id="annuler">Annuler</a>
        <button class="btn principal" type="button" id="ranger">Ranger dans le cahier</button></div>
    </div>
    <form class="ecrire" id="formulaire" autocomplete="off">
      <div class="feuille">
        <label class="champ champ-titre">Nom de la recette<input name="nom" required placeholder="Ex. : Blanquette de veau de mamie" value="${echap(existante ? r.nom : '')}"></label>
        <div class="quatre">
          <label class="champ">Préparation<input name="prep" placeholder="15 min" value="${echap(r.prep)}"></label>
          <label class="champ">Cuisson<input name="cuisson" placeholder="40 min" value="${echap(r.cuisson)}"></label>
          <label class="champ">Personnes<input name="personnes" type="number" min="0" placeholder="4" value="${r.personnes || ''}"></label>
          <label class="champ">Dossier<select name="dossier">${options}</select></label>
        </div>
        <div class="deux-colonnes">
          <section><h2>Ingrédients</h2><div class="liste-saisie" id="ingredients"></div>
            <button type="button" class="ajouter-ligne" id="plus-ingredient">+ Ajouter un ingrédient</button></section>
          <section><h2>Préparation</h2><div class="liste-saisie" id="etapes"></div>
            <button type="button" class="ajouter-ligne" id="plus-etape">+ Ajouter une étape</button></section>
        </div>
      </div>
      <div class="cote">
        <div class="zone-photo" id="zone-photo" tabindex="0" role="button" aria-label="Ajouter une photo">Clique ou glisse une photo ici</div>
        <input type="file" id="fichier-photo" accept="image/*" hidden>
        <label class="champ">Étiquettes (séparées par des virgules)<input name="etiquettes" placeholder="Été, Recette de mamie, Végétarien" value="${echap(r.etiquettes.join(', '))}"></label>
        <label class="champ">Note perso<textarea name="note" rows="3" class="note-saisie" placeholder="Une astuce, un souvenir…">${echap(r.note)}</textarea></label>
        <label class="case"><input type="checkbox" name="aTester" ${r.aTester ? 'checked' : ''}>Ranger aussi dans « À tester »</label>
        <label class="case"><input type="checkbox" name="favori" ${r.favori ? 'checked' : ''}>Dans mes favoris</label>
      </div>
    </form>`;

  const form = $('#formulaire');
  const marquer = () => { modifie = true; $('#etat').textContent = 'Pas encore rangée'; };
  form.addEventListener('input', marquer);

  // listes d'ingrédients et d'étapes : Entrée ajoute une ligne
  function liste(conteneur, valeurs, etape) {
    const el = $(conteneur);
    const dessiner = (focusIndex) => {
      el.innerHTML = valeurs.map((v, i) => `<div class="ligne-saisie">
        ${etape ? `<span class="num">${i + 1}</span><textarea rows="2" aria-label="Étape ${i + 1}" data-i="${i}" placeholder="Décris l'étape…">${echap(v)}</textarea>`
                : `<input aria-label="Ingrédient ${i + 1}" data-i="${i}" placeholder="Ex. : 200 g de farine" value="${echap(v)}">`}
        <button type="button" class="retirer" data-i="${i}" aria-label="Retirer">×</button></div>`).join('');
      el.querySelectorAll('[data-i]:not(button)').forEach((c) => {
        c.addEventListener('input', () => (valeurs[c.dataset.i] = c.value));
        c.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            valeurs.splice(Number(c.dataset.i) + 1, 0, '');
            marquer();
            dessiner(Number(c.dataset.i) + 1);
          }
        });
      });
      el.querySelectorAll('button.retirer').forEach((b) => b.addEventListener('click', () => {
        valeurs.splice(Number(b.dataset.i), 1);
        if (!valeurs.length) valeurs.push('');
        marquer();
        dessiner();
      }));
      if (focusIndex != null) el.querySelectorAll('[data-i]:not(button)')[focusIndex]?.focus();
    };
    dessiner();
    return dessiner;
  }
  // ingrédients : quantité, unité, nom. Entrée ajoute une ligne.
  const choixUnites = (choisie) => UNITES.map(([groupe, u]) => Array.isArray(u)
    ? `<optgroup label="${groupe}">${u.map((x) => `<option ${x === choisie ? 'selected' : ''}>${echap(x)}</option>`).join('')}</optgroup>`
    : `<option value="" ${!choisie ? 'selected' : ''}>${echap(u)}</option>`).join('');
  function dessinerIng(focusIndex) {
    const el = $('#ingredients');
    const vals = r.ingredients;
    el.innerHTML = `<div class="entete-ing" aria-hidden="true"><span>Quantité</span><span>Unité</span><span>Ingrédient</span></div>` +
      vals.map((v, i) => `<div class="ligne-ing">
        <input class="qte-saisie" data-i="${i}" data-c="qte" inputmode="decimal" aria-label="Quantité, ingrédient ${i + 1}" placeholder="200" value="${echap(v.qte)}">
        <select data-i="${i}" data-c="unite" aria-label="Unité, ingrédient ${i + 1}">${choixUnites(v.unite)}</select>
        <input data-i="${i}" data-c="nom" aria-label="Ingrédient ${i + 1}" placeholder="Farine" value="${echap(v.nom)}">
        <button type="button" class="retirer" data-i="${i}" aria-label="Retirer l'ingrédient ${i + 1}">×</button></div>`).join('');
    el.querySelectorAll('[data-c]').forEach((c) => {
      const maj = () => { vals[c.dataset.i][c.dataset.c] = c.value; marquer(); };
      c.addEventListener('input', maj);
      c.addEventListener('change', maj);
      c.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing && c.tagName === 'INPUT') {
          e.preventDefault();
          vals.splice(Number(c.dataset.i) + 1, 0, ingVide());
          marquer();
          dessinerIng(Number(c.dataset.i) + 1);
        }
      });
    });
    el.querySelectorAll('button.retirer').forEach((b) => b.addEventListener('click', () => {
      vals.splice(Number(b.dataset.i), 1);
      if (!vals.length) vals.push(ingVide());
      marquer();
      dessinerIng();
    }));
    if (focusIndex != null) el.querySelectorAll('.qte-saisie')[focusIndex]?.focus();
  }
  dessinerIng();
  const dessinerEtapes = liste('#etapes', r.etapes, true);
  $('#plus-ingredient').onclick = () => { r.ingredients.push(ingVide()); marquer(); dessinerIng(r.ingredients.length - 1); };
  $('#plus-etape').onclick = () => { r.etapes.push(''); marquer(); dessinerEtapes(r.etapes.length - 1); };

  // photo
  const zone = $('#zone-photo');
  const fichier = $('#fichier-photo');
  const montrerPhoto = () => {
    zone.classList.toggle('pleine', !!r.photo);
    zone.style.backgroundImage = r.photo ? `url('${r.photo}')` : '';
    zone.innerHTML = r.photo ? 'Changer la photo<button type="button" class="enlever">Retirer</button>' : 'Clique ou glisse une photo ici';
    const b = zone.querySelector('.enlever');
    if (b) b.onclick = (e) => { e.stopPropagation(); r.photo = ''; photoChangee = true; marquer(); montrerPhoto(); };
  };
  const prendre = async (f) => {
    try { r.photo = await lirePhoto(f); photoChangee = true; marquer(); montrerPhoto(); } catch (e) { toast(e.message); }
  };
  zone.onclick = () => fichier.click();
  zone.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fichier.click(); } };
  fichier.onchange = () => fichier.files[0] && prendre(fichier.files[0]);
  zone.ondragover = (e) => { e.preventDefault(); zone.classList.add('survol'); };
  zone.ondragleave = () => zone.classList.remove('survol');
  zone.ondrop = (e) => { e.preventDefault(); zone.classList.remove('survol'); e.dataTransfer.files[0] && prendre(e.dataTransfer.files[0]); };
  montrerPhoto();

  const ranger = () => {
    const d = new FormData(form);
    const nom = String(d.get('nom') || '').trim();
    if (!nom) { form.nom.focus(); toast('Donne un nom à ta recette'); return; }
    Object.assign(r, {
      nom,
      prep: String(d.get('prep') || '').trim(),
      cuisson: String(d.get('cuisson') || '').trim(),
      personnes: Number(d.get('personnes')) || 0,
      dossier: String(d.get('dossier') || ''),
      etiquettes: String(d.get('etiquettes') || '').split(',').map((s) => s.trim()).filter(Boolean),
      note: String(d.get('note') || '').trim(),
      aTester: !!d.get('aTester'),
      favori: !!d.get('favori'),
      ingredients: r.ingredients.map(versIngredient).filter((i) => i.qte || i.nom),
      etapes: r.etapes.map((s) => s.trim()).filter(Boolean),
      modifiee: Date.now(),
    });
    if (existante) Object.assign(existante, r);
    else cahier.recettes.push(r);
    delete etat.portions[r.id];
    modifie = false;
    sauverRecette(r, photoChangee ? r.photo : undefined);
    toast(existante ? 'Recette mise à jour' : 'Recette rangée dans ton cahier');
    location.hash = '#/r/' + r.id;
  };
  $('#ranger').onclick = ranger;
  form.addEventListener('submit', (e) => { e.preventDefault(); ranger(); });
  $('#annuler').addEventListener('click', (e) => {
    if (modifie && !confirm('Quitter sans ranger ? Tes changements seront perdus.')) e.preventDefault();
  });
  if (!existante) form.nom.focus();
}

/* ---------- Liste de courses (app Rappels) ---------- */
const CLE_LISTE = 'mon-cahier-liste-courses';
function articleCourses(ing, facteur) {
  const enTexte = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d.textContent.trim(); };
  const nom = ing.nom ? ing.nom.charAt(0).toUpperCase() + ing.nom.slice(1) : '';
  if (!ing.qte) return enTexte(aLEchelle(nom, facteur));
  const q = quantite(ing, facteur);
  return nom ? `${nom} (${q})` : q;
}
function ouvrirCourses(r, facteur, pers) {
  document.querySelector('#modale-courses')?.remove();
  const articles = r.ingredients.map((ing) => articleCourses(ing, facteur));
  const nomListe = localStorage.getItem(CLE_LISTE) || 'Courses';
  const m = document.createElement('dialog');
  m.id = 'modale-courses';
  m.className = 'modale';
  m.setAttribute('aria-labelledby', 'titre-courses');
  m.innerHTML = `<form method="dialog">
    <h2 id="titre-courses">Ajouter aux courses</h2>
    <p class="sous-titre">${echap(r.nom)}${pers ? ` · pour ${pers} personne${pers > 1 ? 's' : ''}` : ''}. Décoche ce que tu as déjà.</p>
    <div class="liste-courses">${articles.map((a, i) => `<label class="article"><input type="checkbox" checked data-i="${i}"><span>${echap(a)}</span></label>`).join('')}</div>
    <button type="button" class="lien-bouton" id="tout-courses">Tout décocher</button>
    <label class="champ">Liste dans Rappels<input name="liste" value="${echap(nomListe)}" autocomplete="off"></label>
    <div class="actions fin">
      <button class="btn" value="annuler">Annuler</button>
      <button class="btn principal" type="button" id="envoyer-courses"></button>
    </div></form>`;
  document.body.append(m);
  const cases = [...m.querySelectorAll('.article input')];
  const choisis = () => cases.filter((c) => c.checked).map((c) => articles[c.dataset.i]);
  const majBouton = () => {
    const n = choisis().length;
    const b = m.querySelector('#envoyer-courses');
    b.textContent = n ? `Ajouter ${n} article${n > 1 ? 's' : ''}` : 'Rien à ajouter';
    b.disabled = !n;
    m.querySelector('#tout-courses').textContent = n === cases.length ? 'Tout décocher' : 'Tout cocher';
  };
  cases.forEach((c) => c.addEventListener('change', majBouton));
  m.querySelector('#tout-courses').onclick = () => { const tous = choisis().length !== cases.length; cases.forEach((c) => (c.checked = tous)); majBouton(); };
  m.querySelector('#envoyer-courses').onclick = async (e) => {
    const b = e.currentTarget;
    const liste = m.querySelector('[name=liste]').value.trim() || 'Courses';
    const choix = choisis();
    localStorage.setItem(CLE_LISTE, liste);
    b.disabled = true;
    b.textContent = 'Envoi à Rappels…';
    try {
      if (TAURI) {
        const note = `Pour « ${r.nom} »${pers ? ` (${pers} pers.)` : ''}`;
        const n = await TAURI.invoke('ajouter_courses', { liste, note, articles: choix });
        const deja = choix.length - n;
        toast(n ? `${n} article${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''} à « ${liste} » dans Rappels${deja ? ` (${deja} déjà dans la liste)` : ''}` : `Tout est déjà dans « ${liste} »`);
      } else {
        await navigator.clipboard.writeText(choix.join('\n'));
        toast('Liste copiée (Rappels marche dans l\'app Mac)');
      }
      m.close();
    } catch (err) {
      toast(String(err));
      majBouton();
    }
  };
  m.addEventListener('close', () => m.remove());
  majBouton();
  m.showModal();
}

/* ---------- Mode cuisine ---------- */
let toucheCuisine = null;
function vueCuisine(id) {
  const r = trouver(id);
  if (!r || !r.etapes.length) return (location.hash = '#/');
  const pers = etat.portions[id] || r.personnes;
  const facteur = r.personnes ? pers / r.personnes : 1;
  let i = 0;
  const dessiner = () => {
    $('#vue').innerHTML = `<div class="cuisine" role="dialog" aria-label="Mode cuisine">
      <div class="haut"><strong style="font-family:var(--titre);font-size:18px">${echap(r.nom)}${facteur !== 1 ? ` <span class="pour-qui">pour ${pers}</span>` : ''}</strong>
        <a class="btn" href="#/r/${r.id}">Fermer</a></div>
      <div class="progression"><div style="width:${((i + 1) / r.etapes.length) * 100}%"></div></div>
      <div class="centre">
        <div class="numero">Étape ${i + 1} sur ${r.etapes.length}</div>
        <div class="texte-etape">${aLEchelle(r.etapes[i], facteur, true)}</div>
        ${i === r.etapes.length - 1 && r.note ? `<div class="note-main" style="max-width:700px">${echap(r.note)}</div>` : ''}
      </div>
      <div class="bas">
        <button class="btn" type="button" id="prec" ${i === 0 ? 'disabled style="visibility:hidden"' : ''}>← Précédente</button>
        ${i < r.etapes.length - 1 ? '<button class="btn principal" type="button" id="suiv">Suivante →</button>' : `<a class="btn principal" href="#/r/${r.id}">C'est prêt !</a>`}
      </div></div>`;
    const p = $('#prec'), s = $('#suiv');
    if (p) p.onclick = () => { if (i > 0) { i--; dessiner(); } };
    if (s) s.onclick = () => { if (i < r.etapes.length - 1) { i++; dessiner(); } };
  };
  toucheCuisine = (e) => {
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); $('#suiv')?.click(); }
    if (e.key === 'ArrowLeft') $('#prec')?.click();
    if (e.key === 'Escape') location.hash = '#/r/' + r.id;
  };
  document.addEventListener('keydown', toucheCuisine);
  dessiner();
}

/* ---------- Navigation ---------- */
function lireRoute() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [chemin, requete] = h.split('?');
  const params = new URLSearchParams(requete || '');
  const p = chemin.split('/').filter(Boolean);
  if (p[0] === 'r' && p[1]) return { vue: 'recette', id: p[1], params };
  if (p[0] === 'ecrire') return { vue: 'ecrire', id: p[1] || null, params };
  if (p[0] === 'cuisine' && p[1]) return { vue: 'cuisine', id: p[1], params };
  return { vue: 'accueil', params };
}

function rafraichir() {
  if (toucheCuisine) { document.removeEventListener('keydown', toucheCuisine); toucheCuisine = null; }
  const route = lireRoute();
  if (route.vue === 'accueil') vueAccueil(route.params);
  else if (route.vue === 'recette') vueRecette(route.id);
  else if (route.vue === 'ecrire') vueEcrire(route.id, route.params);
  else if (route.vue === 'cuisine') vueCuisine(route.id);
  dessinerMenu(route);
}

let derniereVue = '';
window.addEventListener('hashchange', () => {
  const v = lireRoute().vue + (lireRoute().id || '');
  if (v !== derniereVue) window.scrollTo(0, 0);
  derniereVue = v;
  rafraichir();
});

/* ---------- Dossiers ---------- */
$('#ajouter-dossier').onclick = () => {
  const nom = (prompt('Nom du nouveau dossier :') || '').trim();
  if (!nom) return;
  if (cahier.dossiers.includes(nom)) return toast('Ce dossier existe déjà');
  cahier.dossiers.push(nom);
  stock.sauverDossiers(cahier.dossiers).catch((e) => toast('Dossier non enregistré : ' + e));
  location.hash = '#/?d=' + encodeURIComponent(nom);
};

/* ---------- Mises à jour (depuis GitHub) ---------- */
let majEnCours = false;
async function verifierMaj() {
  if (!TAURI || majEnCours || !navigator.onLine) return;
  try {
    const maj = await TAURI.invoke('maj_verifier');
    if (!maj) return;
    $('#maj-version').textContent = maj.version;
    if (maj.notes) $('#maj-texte').textContent = maj.notes;
    $('#maj').hidden = false;
  } catch (e) {
    // pas de connexion ou pas encore de version publiée : on réessaiera plus tard
  }
}
$('#maj-installer').onclick = async () => {
  const b = $('#maj-installer');
  majEnCours = true;
  b.disabled = true;
  b.textContent = 'Téléchargement…';
  try {
    await TAURI.invoke('maj_installer'); // l'app se relance toute seule à la fin
  } catch (e) {
    majEnCours = false;
    b.disabled = false;
    b.textContent = 'Réessayer';
    toast('Mise à jour impossible : ' + e);
  }
};
if (TAURI) {
  TAURI.invoke('version').then((v) => ($('#version').textContent = 'Version ' + v));
  setTimeout(verifierMaj, 3000);                  // peu après l'ouverture
  window.addEventListener('online', verifierMaj); // dès que internet revient
  setInterval(verifierMaj, 6 * 3600 * 1000);      // puis toutes les 6 heures
}

/* ---------- Démarrage ---------- */
charger().then(rafraichir);
