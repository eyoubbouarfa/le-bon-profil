// Le bon profil — tout tourne dans le navigateur. Aucun serveur, aucun CV stocké.
// Moteur IA : Gemini (offre gratuite). Pour ajouter un autre moteur plus tard,
// écrire une fonction callXxx(prompt, inputs) qui renvoie { text, sources } et l'ajouter dans ENGINES.

const $ = (id) => document.getElementById(id);
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

// ---------- Réglages (gardés dans le navigateur) ----------
const prenom = () => localStorage.getItem("lbp_name") || "toi";
function fillNames() { document.querySelectorAll(".nm").forEach((el) => (el.textContent = prenom())); }
const store = {
  get: (k) => localStorage.getItem("lbp_" + k) || "",
  set: (k, v) => localStorage.setItem("lbp_" + k, v),
};

function loadSettings() {
  $("gemini-key").value = store.get("gemini_key");
  const saved = store.get("gemini_model");
  if (saved) setModelOptions([saved], saved);
}

function setModelOptions(ids, selected) {
  const sel = $("gemini-model");
  sel.innerHTML = "";
  ids.forEach((id) => {
    const o = document.createElement("option");
    o.value = id; o.textContent = id;
    if (id === selected) o.selected = true;
    sel.appendChild(o);
  });
}

// Classe les modèles : Flash récent d'abord (bon équilibre qualité / quota gratuit).
function rankModel(id) {
  const v = parseFloat((id.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || "0");
  let score = v * 10;
  if (/flash-lite/.test(id)) score += 20;      // plus gros quota gratuit
  else if (/flash/.test(id)) score += 10;
  if (/preview|exp/.test(id)) score -= 15;
  if (/latest/.test(id)) score -= 5;           // alias qui peut changer
  if (badModels().includes(id)) score -= 1000; // modèles refusés par Google
  return score;
}

// Modèles que Google a refusés (retirés, réservés…) : on ne les réessaie plus.
const badModels = () => (localStorage.getItem("lbp_bad_models") || "").split(",").filter(Boolean);
const markBad = (m) => { const b = badModels(); if (!b.includes(m)) localStorage.setItem("lbp_bad_models", [...b, m].join(",")); };

async function fetchModels(key) {
  const r = await fetch(`${GEMINI_BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error?.message || `erreur ${r.status}`);
  const ids = (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map((m) => m.name.replace("models/", ""))
    .filter((id) => /^gemini-/.test(id) && !/(tts|image|embed|live|audio|robotics|computer)/.test(id))
    .filter((id) => !badModels().includes(id))
    .sort((a, b) => rankModel(b) - rankModel(a));
  if (!ids.length) throw new Error("aucun modèle trouvé");
  return ids;
}

// Appelée dès que la clé est collée : vérifie la clé, choisit le modèle et enregistre tout seul.
async function setupKey() {
  const key = $("gemini-key").value.trim();
  const info = $("key-status");
  if (!key) { info.textContent = ""; return false; }
  info.className = "hint"; info.textContent = "Vérification de la clé…";
  try {
    const ids = await fetchModels(key);
    const keep = store.get("gemini_model");
    const chosen = ids[0];
    setModelOptions(ids, chosen);
    store.set("gemini_key", key);
    store.set("gemini_model", chosen);
    info.className = "hint ok"; info.textContent = `✔ Clé valide, c'est enregistré ${prenom()}. Tu peux fermer les réglages.`;
    return true;
  } catch (e) {
    info.className = "hint warn"; info.textContent = "Clé refusée par Google : " + e.message + ". Vérifie que tu as copié toute la clé.";
    return false;
  }
}

async function loadModels() { await setupKey(); }

async function saveSettings() {
  const ok = await setupKey();
  if (ok && $("gemini-model").value) store.set("gemini_model", $("gemini-model").value);
  if (ok) $("settings").hidden = true;
}

// ---------- Lecture des fichiers ----------
let cvFiles = [];       // [{ mime, base64, name }] : PDF ou captures, envoyés tels quels à l'IA
let targetImage = null; // { mime, base64 }

function fileToBase64(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1]);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}

// Reconnaît le type de fichier par son contenu (sur téléphone, le nom n'a parfois pas d'extension).
async function sniff(f) {
  const b = new Uint8Array(await f.slice(0, 8).arrayBuffer());
  const s = String.fromCharCode(...b);
  if (s.startsWith("%PDF")) return "pdf";
  if (s.startsWith("PK")) return "docx";
  if (b[0] === 0xd0 && b[1] === 0xcf) return "doc";
  if (b[0] === 0xff && b[1] === 0xd8) return "image";
  if (s.startsWith("\x89PNG") || s.slice(1, 4) === "PNG") return "image";
  if (s.slice(4, 8) === "ftyp" || s.startsWith("RIFF")) return "image";
  if ((f.type || "").startsWith("image/")) return "image";
  if (f.type === "application/pdf") return "pdf";
  return "text";
}

async function onCvFile(e) {
  const files = [...e.target.files];
  cvFiles = [];
  const info = [];
  if (!files.length) { $("cv-file-info").textContent = ""; return; }
  // Efface un éventuel texte illisible laissé par un essai précédent.
  if (/\uFFFD/.test($("cv-text").value)) $("cv-text").value = "";
  let words = [];
  for (const f of files) {
    try {
      const kind = await sniff(f);
      if (kind === "pdf") {
        cvFiles.push({ mime: "application/pdf", base64: await fileToBase64(f), name: f.name });
        info.push(`PDF : ${f.name}`);
      } else if (kind === "image") {
        const mime = (f.type || "").startsWith("image/") ? f.type : "image/jpeg";
        cvFiles.push({ mime, base64: await fileToBase64(f), name: f.name });
        info.push(`capture : ${f.name}`);
      } else if (kind === "docx") {
        if (!window.mammoth) throw new Error("lecteur Word pas encore chargé, réessaie dans 2 secondes");
        const out = await window.mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() });
        words.push(out.value.trim());
        info.push(`Word : ${f.name} (texte ci-dessous)`);
      } else if (kind === "doc") {
        info.push(`${f.name} : ancien format Word (.doc), enregistre-le en PDF ou .docx`);
      } else {
        const t = (await f.text()).trim();
        if ((t.match(/\uFFFD/g) || []).length > 5) info.push(`${f.name} : illisible, utilise un PDF, un Word ou une capture`);
        else { words.push(t); info.push(`texte : ${f.name}`); }
      }
    } catch (err) {
      info.push(`${f.name} : lecture impossible (${err.message})`);
    }
  }
  if (words.length) $("cv-text").value = words.join("\n\n");
  $("cv-file-info").textContent = `${files.length} fichier(s) chargé(s) : ` + info.join(" · ") + (cvFiles.length ? ". Les PDF et captures seront lus directement par l'IA." : "");
}

async function setTargetImage(file) {
  targetImage = { mime: file.type || "image/png", base64: await fileToBase64(file) };
  const img = $("target-image-preview");
  img.src = URL.createObjectURL(file);
  img.hidden = false;
  selectTab("image");
}

// ---------- Photo (obligatoire) ----------
// La photo est recadrée en carré et gardée dans ce téléphone pour les prochains CV.
let photoImg = null;
function drawPhoto() {
  if (!photoImg) return;
  const c = $("photo-canvas"), ctx = c.getContext("2d");
  const z = +$("ph-zoom").value, fx = +$("ph-x").value, fy = +$("ph-y").value;
  const side = Math.min(photoImg.width, photoImg.height) / z;
  const sx = (photoImg.width - side) * fx, sy = (photoImg.height - side) * fy;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.drawImage(photoImg, sx, sy, side, side, 0, 0, c.width, c.height);
  store.set("photo", c.toDataURL("image/jpeg", 0.85));
}
function loadPhoto(src, keepSliders) {
  const img = new Image();
  img.onload = () => {
    photoImg = img;
    $("photo-edit").hidden = false;
    if (!keepSliders) { $("ph-zoom").value = 1; $("ph-x").value = 0.5; $("ph-y").value = 0.5; }
    drawPhoto();
    if (lastCv) renderCv(lastCv);
  };
  img.src = src;
}
async function onPhotoFile(e) {
  const f = e.target.files[0];
  if (!f) return;
  const url = URL.createObjectURL(f);
  loadPhoto(url, false);
}
const photoUrl = () => store.get("photo");

// ---------- Onglets cible ----------
let currentTab = "title";
function selectTab(name) {
  currentTab = name;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll(".tabpane").forEach((p) => (p.hidden = p.dataset.pane !== name));
}

// ---------- Consignes données à l'IA ----------
const RULES = `Tu es un consultant en recrutement français expérimenté. Tu réécris un CV RÉEL pour qu'il corresponde au mieux à un poste visé, sans jamais mentir.

RÈGLES NON NÉGOCIABLES (vérité et défendabilité) :
1. Garde exactement les mêmes entreprises, lieux, dates, diplômes, établissements et années. N'en ajoute aucun, n'en supprime aucun lié à l'emploi (tu peux seulement regrouper ou raccourcir les expériences très anciennes ou sans rapport).
2. Chaque mission que tu écris doit venir d'un fait présent dans le CV ou dans les précisions de la personne. Tu peux reformuler, regrouper, réordonner, mettre en avant, employer le vocabulaire de l'annonce. Tu n'inventes jamais une tâche, un outil, un logiciel, une certification, un chiffre, un budget, une taille d'équipe ou une responsabilité.
3. Intitulé de poste : propose pour chaque expérience un intitulé qui décrit fidèlement le travail réellement fait ET qui est un intitulé réellement employé dans cette entreprise (vérifie par recherche web : page carrières, offres d'emploi de l'entreprise, profils publics) ou, à défaut, l'intitulé standard du métier (référentiel ROME de France Travail). Ne monte jamais le niveau hiérarchique (pas de « responsable » ou « manager » si la personne n'encadrait pas ou ne portait pas la responsabilité), ne change jamais de fonction.
4. Rien ne doit être formulé pour brouiller une prise de références : un ancien employeur appelé au téléphone doit reconnaître le poste et les missions. Si tu modifies l'intitulé, garde l'intitulé officiel visible quand l'écart est moyen ou fort, sous la forme « Intitulé proposé (intitulé officiel : X) ».
5. Si le poste visé demande quelque chose que la personne n'a pas, ne le comble pas : signale-le dans "manques".
6. Pour chaque changement d'intitulé, évalue l'écart : "faible" (synonyme, même poste), "moyen" (même poste, angle différent à expliquer), "fort" (à éviter ou à défendre sérieusement).

MÉTHODE :
A. Comprends le poste visé. Si c'est un simple titre, cherche sur le web plusieurs annonces récentes en France pour ce titre et relève les missions, compétences et mots-clés qui reviennent. Si c'est une annonce (texte, lien ou image), lis-la puis compare avec des annonces proches pour repérer le vocabulaire attendu.
B. Pour chaque entreprise du CV, cherche les intitulés de postes qui y existent réellement et qui sont proches du travail fait par la personne.
C. Réécris le CV complet : titre du CV aligné sur le poste visé, accroche courte (3 lignes max) vraie, expériences avec missions orientées vers le poste visé (verbes d'action, résultats seulement s'ils figurent dans le CV), compétences triées par pertinence, formation, langues.
D. Prépare la personne à défendre chaque changement en entretien.

FORMAT DE RÉPONSE : réponds UNIQUEMENT par un bloc \`\`\`json contenant cet objet, sans texte autour :
{
  "nom": "",
  "titre_cv": "",
  "contact": ["téléphone", "email", "ville", "lien éventuel"],
  "accroche": "",
  "experiences": [
    {
      "entreprise": "", "lieu": "", "dates": "",
      "intitule_original": "",
      "intitule_cv": "intitulé tel qu'il doit apparaître sur le CV",
      "ecart": "faible|moyen|fort",
      "justification": "pourquoi cet intitulé est vrai et où il est utilisé dans l'entreprise",
      "missions": ["", ""]
    }
  ],
  "competences": [""],
  "formation": [{ "diplome": "", "etablissement": "", "dates": "" }],
  "langues": [""],
  "autres": [""],
  "poste_vise": { "intitule": "", "mots_cles": [""], "resume": "ce que le recruteur cherche, en 2 phrases" },
  "manques": ["ce que l'annonce demande et que le CV ne montre pas"],
  "entretien": [{ "question": "question probable sur un changement", "reponse": "comment répondre honnêtement" }]
}
Ajoute aussi dans l'objet la présentation du CV, choisie d'après ce qui se fait réellement dans le cœur de métier du poste visé (inspire-toi des CV et des codes du secteur, de ce que les recruteurs de ce métier attendent visuellement) :
"modele": "classique|moderne|creatif|sobre" (repères : classique pour banque, finance, assurance, droit, administration, fonction publique ; moderne pour commerce, marketing, relation client, RH, vente ; creatif pour communication, design, événementiel, mode, culture ; sobre pour industrie, ingénierie, technique, informatique, logistique),
"couleur": une de ces valeurs exactes selon les codes du métier : "#1f3a5f" (bleu marine), "#2f5d8c" (bleu), "#1d6b78" (bleu canard), "#2e5e4e" (vert sapin), "#7a2e3a" (bordeaux), "#b5523b" (terracotta), "#5b3a6b" (prune), "#333a40" (anthracite),
"raison_modele": "une phrase qui explique ce choix par les usages du métier".
Le champ "nom" contient toujours le prénom et le nom tels qu'écrits sur le CV. "contact" reprend tous les moyens de contact présents (téléphone, email, ville, permis, lien). "titre_cv" est un intitulé court (6 mots maximum), sans parenthèses, sans le mot « transition », qui correspond au poste visé tout en restant cohérent avec le parcours. Les missions sont concrètes, commencent par un verbe d'action et font une ligne chacune (3 à 5 par expérience récente, 2 pour les anciennes).
Laisse un champ vide ("" ou []) plutôt que d'inventer. Écris le CV en LANGUE_CV.`;

function buildRequest() {
  const cvText = $("cv-text").value.trim();
  const extra = $("cv-extra").value.trim();
  if (!cvFiles.length && !cvText) throw new Error(`${prenom()}, ajoute d'abord ton CV (fichier, captures ou texte).`);

  let target = "";
  if (currentTab === "title") target = $("target-title").value.trim() && `Poste visé (simple titre) : ${$("target-title").value.trim()}`;
  if (currentTab === "text") target = $("target-text").value.trim() && `Annonce visée :\n${$("target-text").value.trim()}`;
  if (currentTab === "link") target = $("target-link").value.trim() && `Annonce visée à lire à cette adresse : ${$("target-link").value.trim()}`;
  if (currentTab === "image") target = targetImage ? "Annonce visée : voir la capture d'écran jointe." : "";
  if (!target) throw new Error(`${prenom()}, indique le poste visé (titre, annonce, lien ou capture).`);

  const lang = $("cv-lang").value;
  const parts = [{ text: RULES.replace("LANGUE_CV", lang) }];
  if (cvFiles.length) {
    parts.push({ text: `CV actuel de la personne (${cvFiles.length} fichier(s) joint(s), à lire dans l'ordre comme un seul CV) :` });
    for (const f of cvFiles) parts.push({ inline_data: { mime_type: f.mime, data: f.base64 } });
  }
  if (cvText) parts.push({ text: `CV actuel de la personne (texte) :\n${cvText}` });
  if (extra) parts.push({ text: `Précisions vraies données par la personne :\n${extra}` });
  parts.push({ text: target });
  if (currentTab === "image" && targetImage) parts.push({ inline_data: { mime_type: targetImage.mime, data: targetImage.base64 } });
  return parts;
}

// ---------- Moteur Gemini ----------
// En gratuit, certains modèles (souvent les plus récents) ont un quota quasi nul.
// On essaie donc plusieurs modèles, et en dernier recours sans recherche web.
async function geminiSend(key, model, parts, tools) {
  const r = await fetch(`${GEMINI_BASE}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ role: "user", parts }], ...(tools ? { tools } : {}) }),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

async function callGemini(parts, onTry) {
  if ((!store.get("gemini_key") && $("gemini-key").value.trim()) || (store.get("gemini_key") && !store.get("gemini_model"))) {
    if (store.get("gemini_key")) $("gemini-key").value = store.get("gemini_key");
    await setupKey();
  }
  const key = store.get("gemini_key");
  const first = store.get("gemini_model");
  if (!key || !first) throw new Error(`${prenom()}, il manque ta clé Gemini : ouvre « Réglages IA » et colle ta clé.`);

  // Modèles à essayer, du plus sûr en gratuit au moins sûr.
  let all = [];
  try { all = await fetchModels(key); setModelOptions(all, all[0]); } catch { all = [first]; }
  const models = [...new Set([first, ...all])].filter((m) => !badModels().includes(m))
    .sort((x, y) => rankModel(y) - rankModel(x)).slice(0, 5);
  if (!models.length) models.push(first);
  const withWeb = [{ google_search: {} }, { url_context: {} }];
  const attempts = [...models.map((m) => [m, withWeb]), ...models.slice(0, 2).map((m) => [m, null])];

  let last = null;
  for (const [model, tools] of attempts) {
    if (badModels().includes(model)) continue;
    onTry && onTry(model, !!tools);
    let res = await geminiSend(key, model, parts, tools);
    if (!res.ok && res.status === 400 && tools && !/no longer available|not found|not supported for generateContent/i.test(res.data?.error?.message || "")) {
      res = await geminiSend(key, model, parts, [{ google_search: {} }]);
    }
    if (!res.ok && [500, 503].includes(res.status)) { // surcharge passagère : on patiente 3 s et on réessaie une fois
      await new Promise((r) => setTimeout(r, 3000));
      res = await geminiSend(key, model, parts, tools);
    }
    if (res.ok) {
      store.set("gemini_model", model); // retient le modèle qui marche
      const cand = res.data.candidates?.[0];
      const text = (cand?.content?.parts || []).map((p) => p.text || "").join("");
      if (!text) throw new Error("Réponse vide de Gemini (raison : " + (cand?.finishReason || "inconnue") + "). Réessaie.");
      const sources = (cand?.groundingMetadata?.groundingChunks || [])
        .map((c) => c.web).filter(Boolean).map((w) => ({ url: w.uri, title: w.title || w.uri }));
      return { text, sources, model, noWeb: !tools };
    }
    last = res;
    const m = res.data?.error?.message || "";
    if (/API key not valid|API_KEY_INVALID/i.test(m)) break;           // clé fausse : inutile d'insister
    if (res.status === 404 || /no longer available|not found|not supported/i.test(m)) markBad(model);
  }
  const msg = last?.data?.error?.message || `erreur ${last?.status}`;
  if (last?.status === 429) throw new Error(prenom() + ", le quota gratuit Gemini est épuisé sur tous les modèles pour le moment. Réessaie dans une heure ou demain (il se recharge chaque jour).\n\nDétail : " + msg);
  if ([500, 503].includes(last?.status)) throw new Error(prenom() + ", les serveurs gratuits de Google sont surchargés en ce moment. Réessaie dans quelques minutes.\n\nDétail : " + msg);
  throw new Error("Gemini a répondu : " + msg);
}

const ENGINES = { gemini: callGemini };

// ---------- Lecture de la réponse ----------
function parseJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  let raw = fenced ? fenced[1] : text;
  const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
  if (a < 0 || b < 0) throw new Error("La réponse de l'IA n'est pas au bon format. Relance la génération.");
  raw = raw.slice(a, b + 1);
  try { return JSON.parse(raw); }
  catch { return JSON.parse(raw.replace(/,\s*([}\]])/g, "$1")); }
}

// ---------- Affichage du CV ----------
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const arr = (x) => (Array.isArray(x) ? x.filter((v) => v && String(v).trim()) : []);

const TEMPLATES = ["classique", "moderne", "creatif", "sobre"];
const COLORS = { "bleu marine": "#1f3a5f", "bleu": "#2f5d8c", "bleu canard": "#1d6b78", "vert sapin": "#2e5e4e", "bordeaux": "#7a2e3a", "terracotta": "#b5523b", "prune": "#5b3a6b", "anthracite": "#333a40" };
let cvColor = "#2f5d8c";
function renderSwatches() {
  $("swatches").innerHTML = Object.entries(COLORS).map(([n, h]) =>
    `<button type="button" class="sw${h === cvColor ? " on" : ""}" style="background:${h}" title="${n}" aria-label="${n}" data-c="${h}"></button>`).join("");
  $("swatches").querySelectorAll(".sw").forEach((b) => (b.onclick = () => { cvColor = b.dataset.c; renderSwatches(); if (lastCv) renderCv(lastCv); }));
}
let lastCv = null;

function renderCv(cv) {
  lastCv = cv;
  const tpl = TEMPLATES.includes($("tpl").value) ? $("tpl").value : "moderne";
  const el = $("cv");
  el.className = "cv tpl-" + tpl;
  el.style.setProperty("--c", cvColor);
  const list = (items) => `<ul class="plain">${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  const photo = photoUrl() ? `<img class="cv-photo" src="${photoUrl()}" alt="" contenteditable="false">` : "";

  let head = `<header class="cv-head">${photo}<div class="cv-id"><h1 class="cv-name">${esc(cv.nom)}</h1>`;
  if (cv.titre_cv) head += `<p class="cv-title">${esc(cv.titre_cv)}</p>`;
  head += `</div></header>`;

  let side = `<aside class="cv-side">`;
  if (arr(cv.contact).length) side += `<section><h2>Contact</h2>${list(arr(cv.contact))}</section>`;
  if (arr(cv.competences).length) side += `<section><h2>Compétences</h2>${list(arr(cv.competences))}</section>`;
  if (arr(cv.langues).length) side += `<section><h2>Langues</h2>${list(arr(cv.langues))}</section>`;
  if (arr(cv.autres).length) side += `<section><h2>Centres d'intérêt</h2>${list(arr(cv.autres))}</section>`;
  side += `</aside>`;

  let main = `<main class="cv-main">`;
  if (cv.accroche) main += `<section><h2>Profil</h2><p class="cv-summary">${esc(cv.accroche)}</p></section>`;
  const exps = (cv.experiences || []).filter((e) => e.entreprise || e.intitule_cv);
  if (exps.length) {
    main += `<section><h2>Expériences professionnelles</h2>`;
    for (const e of exps) {
      const place = [e.entreprise, e.lieu].filter(Boolean).map(esc).join(" · ");
      main += `<div class="exp"><div class="exp-top"><span class="exp-role">${esc(e.intitule_cv || e.intitule_original)}</span><span class="exp-dates">${esc(e.dates)}</span></div>`;
      if (place) main += `<div class="exp-company">${place}</div>`;
      if (arr(e.missions).length) main += `<ul>${arr(e.missions).map((m) => `<li>${esc(m)}</li>`).join("")}</ul>`;
      main += `</div>`;
    }
    main += `</section>`;
  }
  const forms = (cv.formation || []).filter((f) => f.diplome);
  if (forms.length) {
    main += `<section><h2>Formation</h2>`;
    for (const f of forms) main += `<div class="exp"><div class="exp-top"><span class="exp-role">${esc(f.diplome)}</span><span class="exp-dates">${esc(f.dates)}</span></div>${f.etablissement ? `<div class="exp-company">${esc(f.etablissement)}</div>` : ""}</div>`;
    main += `</section>`;
  }
  main += `</main>`;
  el.innerHTML = head + side + main;
  fitPreview();
}

// Sur téléphone, on réduit l'aperçu A4 pour qu'il tienne dans l'écran.
function fitPreview() {
  const wrap = $("cv-wrap"), el = $("cv");
  if (!wrap || !el) return;
  el.style.transform = "";
  const scale = Math.min(1, (wrap.clientWidth - 4) / el.offsetWidth);
  el.style.transform = scale < 1 ? `scale(${scale})` : "";
  wrap.style.height = scale < 1 ? el.offsetHeight * scale + "px" : "";
}
window.addEventListener("resize", fitPreview);

function renderReport(cv, sources) {
  let h = `<h2>${esc(prenom())}, à vérifier avant d'envoyer</h2>`;
  const pv = cv.poste_vise || {};
  if (pv.intitule || pv.resume) h += `<p><b>Poste visé compris comme :</b> ${esc(pv.intitule)}. ${esc(pv.resume)}</p>`;
  if (arr(pv.mots_cles).length) h += `<p class="small"><b>Mots-clés repris :</b> ${arr(pv.mots_cles).map(esc).join(", ")}</p>`;

  h += `<h3>Changements d'intitulé</h3>`;
  for (const e of cv.experiences || []) {
    const ec = ["faible", "moyen", "fort"].includes(e.ecart) ? e.ecart : "moyen";
    h += `<div class="chg"><b>${esc(e.entreprise)}</b> <span class="small">${esc(e.dates)}</span><span class="badge b-${ec}">écart ${ec}</span><br>
      <span class="small">Avant :</span> ${esc(e.intitule_original)}<br>
      <span class="small">Sur le CV :</span> ${esc(e.intitule_cv)}<br>
      <span class="small">${esc(e.justification)}</span></div>`;
  }
  if ((cv.experiences || []).some((e) => e.ecart === "fort"))
    h += `<p class="hint warn">${esc(prenom())}, au moins un écart est « fort » : un ancien employeur pourrait ne pas reconnaître le poste. Reprends l'intitulé officiel pour celui-là.</p>`;

  if (arr(cv.manques).length) h += `<h3>Ce que l'annonce demande et que ton CV ne montre pas</h3><ul>${arr(cv.manques).map((m) => `<li>${esc(m)}</li>`).join("")}</ul><p class="small">Si c'est faux et que tu as cette compétence, ajoute-la dans « précisions vraies » et relance.</p>`;

  const qa = (cv.entretien || []).filter((q) => q.question);
  if (qa.length) h += `<h3>${esc(prenom())}, prépare ces questions d'entretien</h3>` + qa.map((q) => `<p><b>${esc(q.question)}</b><br>${esc(q.reponse)}</p>`).join("");

  const uniq = [...new Map(sources.map((s) => [s.url, s])).values()].slice(0, 15);
  if (uniq.length) h += `<h3>Sources consultées par l'IA</h3><ul>${uniq.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a></li>`).join("")}</ul>`;
  $("report").innerHTML = h;
}

// ---------- Génération ----------
async function generate() {
  const status = $("status");
  status.className = "status";
  let parts;
  try {
    if (!photoUrl()) throw new Error(`${prenom()}, ajoute ta photo dans l'étape 1 : elle est obligatoire.`);
    parts = buildRequest();
  }
  catch (e) { status.className = "status error"; status.textContent = e.message; return; }

  $("btn-generate").disabled = true;
  status.textContent = `${prenom()}, je cherche ce que les recruteurs attendent et je réécris ton CV… (30 secondes à 2 minutes)`;
  try {
    const { text, sources, noWeb } = await ENGINES.gemini(parts, (model, web) => {
      status.textContent = `${prenom()}, je ${web ? "cherche ce que les recruteurs attendent et je " : ""}réécris ton CV… (modèle ${model}, 30 secondes à 2 minutes)`;
    });
    const cv = parseJson(text);
    const tpl = TEMPLATES.includes(cv.modele) ? cv.modele : "moderne";
    $("tpl").value = tpl;
    cvColor = Object.values(COLORS).includes(cv.couleur) ? cv.couleur : (COLORS[cv.couleur] || "#2f5d8c");
    renderSwatches();
    $("tpl-why").textContent = cv.raison_modele ? `Mise en page choisie d'après les CV du métier : ${cv.raison_modele} Tu peux changer la couleur ci-dessous.` : "";
    $("result").hidden = false;
    renderCv(cv);
    renderReport(cv, sources);
    if (noWeb) $("report").insertAdjacentHTML("afterbegin", `<p class="hint warn">${esc(prenom())}, le quota de recherche web était épuisé : ce CV a été fait sans recherche internet (intitulés non vérifiés en ligne). Relance plus tard pour une version vérifiée.</p>`);
    $("result").hidden = false;
    status.textContent = `C'est prêt, ${prenom()} ! Relis ton CV plus bas avant de le télécharger.`;
    $("result").scrollIntoView({ behavior: "smooth" });
  } catch (e) {
    status.className = "status error";
    status.textContent = e.message;
  } finally {
    $("btn-generate").disabled = false;
  }
}

function loadScriptGlobal(src, name) {
  if (window[name]) return Promise.resolve(window[name]);
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => res(window[name]);
    s.onerror = () => rej(new Error("chargement de " + src + " impossible"));
    document.head.appendChild(s);
  });
}

// ---------- Export Word (lit le CV affiché, donc garde tes corrections) ----------
const TPL_COLORS = { classique: "1F3A5F", moderne: "2F5D8C", creatif: "B5523B", sobre: "333333" };

async function exportDocx() {
  const btn = $("btn-docx");
  btn.disabled = true;
  try {
    const D = await loadScriptGlobal("lib/docx.iife.js", "docx");
    const { Document, Packer, Paragraph, TextRun, TabStopType, BorderStyle, ImageRun, Table, TableRow, TableCell, WidthType, VerticalAlign } = D;
    const color = cvColor.replace("#", "").toUpperCase();
    const cv = $("cv");
    const txt = (sel, root = cv) => root.querySelector(sel)?.innerText.trim() || "";
    const RIGHT = 9638;
    const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
    const noBorders = { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none };
    const kids = [];

    // En-tête : photo + nom + titre
    const idParas = [
      new Paragraph({ children: [new TextRun({ text: txt(".cv-name"), bold: true, size: 44, color })] }),
      new Paragraph({ children: [new TextRun({ text: txt(".cv-title"), bold: true, size: 26, color: "444444" })], spacing: { after: 60 } }),
    ];
    const contact = [...cv.querySelectorAll(".cv-side section")].find((s) => /contact/i.test(txt("h2", s)));
    if (contact) idParas.push(new Paragraph({ children: [new TextRun({ text: [...contact.querySelectorAll("li")].map((li) => li.innerText.trim()).join("  ·  "), size: 18, color: "555555" })] }));
    const p = photoUrl();
    if (p) {
      const bytes = Uint8Array.from(atob(p.split(",")[1]), (c) => c.charCodeAt(0));
      kids.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE }, borders: noBorders,
        rows: [new TableRow({ children: [
          new TableCell({ width: { size: 18, type: WidthType.PERCENTAGE }, borders: noBorders, verticalAlign: VerticalAlign.CENTER,
            children: [new Paragraph({ children: [new ImageRun({ type: "jpg", data: bytes, transformation: { width: 95, height: 95 } })] })] }),
          new TableCell({ width: { size: 82, type: WidthType.PERCENTAGE }, borders: noBorders, verticalAlign: VerticalAlign.CENTER, children: idParas }),
        ] })],
      }));
    } else kids.push(...idParas);

    const h2 = (t) => new Paragraph({ children: [new TextRun({ text: t.toUpperCase(), bold: true, size: 22, color })], spacing: { before: 220, after: 80 }, border: { bottom: { style: BorderStyle.SINGLE, size: 8, color, space: 1 } }, keepNext: true });
    const addSection = (sec) => {
      const title = txt("h2", sec);
      if (/contact/i.test(title)) return;
      kids.push(h2(title));
      sec.querySelectorAll(":scope > p").forEach((el) => kids.push(new Paragraph({ text: el.innerText.trim(), spacing: { after: 60 } })));
      sec.querySelectorAll(":scope > .exp").forEach((ex) => {
        kids.push(new Paragraph({ children: [new TextRun({ text: txt(".exp-role", ex), bold: true }), new TextRun({ text: "\t" + txt(".exp-dates", ex), color: "666666" })], tabStops: [{ type: TabStopType.RIGHT, position: RIGHT }], spacing: { before: 100 }, keepNext: true }));
        if (txt(".exp-company", ex)) kids.push(new Paragraph({ children: [new TextRun({ text: txt(".exp-company", ex), italics: true, color })], keepNext: true }));
        ex.querySelectorAll("li").forEach((li) => kids.push(new Paragraph({ text: li.innerText.trim(), bullet: { level: 0 }, spacing: { after: 0 } })));
      });
      const plain = sec.querySelector(":scope > ul.plain");
      if (plain) kids.push(new Paragraph({ text: [...plain.querySelectorAll("li")].map((li) => li.innerText.trim()).join("  ·  "), spacing: { after: 60 } }));
    };
    cv.querySelectorAll(".cv-main > section").forEach(addSection);
    cv.querySelectorAll(".cv-side > section").forEach(addSection);

    const doc = new Document({
      styles: { default: { document: { run: { font: "Calibri", size: 21 } } } },
      sections: [{ properties: { page: { margin: { top: 720, bottom: 720, left: 964, right: 964 } } }, children: kids }],
    });
    const blob = await Packer.toBlob(doc);
    const name = (txt(".cv-name") || "CV").replace(/[^\p{L}\p{N}]+/gu, "_");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `CV_${name}.docx`;
    document.body.appendChild(a); a.click(); a.remove();
  } catch (e) {
    alert("Export Word impossible : " + e.message);
  } finally {
    btn.disabled = false;
  }
}

// ---------- Branchements ----------
$("btn-settings").onclick = () => ($("settings").hidden = !$("settings").hidden);
$("btn-save-settings").onclick = saveSettings;
$("gemini-key").addEventListener("change", setupKey);
$("gemini-key").addEventListener("paste", () => setTimeout(setupKey, 50));
$("gemini-model").addEventListener("change", () => store.set("gemini_model", $("gemini-model").value));
$("cv-file").onchange = onCvFile;
$("target-image").onchange = (e) => e.target.files[0] && setTargetImage(e.target.files[0]);
document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => selectTab(t.dataset.tab)));
document.addEventListener("paste", (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
  if (item) { e.preventDefault(); setTargetImage(item.getAsFile()); }
});
$("btn-generate").onclick = generate;
// ---------- Page d'accueil (prénom) ----------
// Ce n'est pas un mot de passe : le prénom sert seulement à personnaliser l'appli.
function enter() {
  const name = $("user-name").value.trim();
  if (!name) { $("enter-msg").textContent = "Écris ton prénom pour entrer."; $("user-name").focus(); return; }
  store.set("name", name);
  fillNames();
  showApp();
}
function showApp() {
  $("welcome").hidden = true;
  $("app").hidden = false;
  $("hello").textContent = `Bonjour ${store.get("name")}`;
  fillNames();
  if (!store.get("gemini_key")) $("settings").hidden = false;
  window.scrollTo(0, 0);
}
$("btn-enter").onclick = enter;
$("user-name").addEventListener("keydown", (e) => e.key === "Enter" && enter());
$("btn-help").onclick = () => { $("app").hidden = true; $("welcome").hidden = false; $("user-name").value = store.get("name"); window.scrollTo(0, 0); };
// La page d'accueil s'affiche à chaque ouverture ; le prénom est déjà rempli si on le connaît.
if (store.get("name")) $("user-name").value = store.get("name");
$("btn-pdf").onclick = () => { $("cv").style.transform = ""; window.print(); setTimeout(fitPreview, 500); };
$("btn-docx").onclick = exportDocx;
$("photo-file").onchange = onPhotoFile;
["ph-zoom", "ph-x", "ph-y"].forEach((id) => $(id).addEventListener("input", () => { drawPhoto(); if (lastCv) renderCv(lastCv); }));
$("tpl").onchange = () => lastCv && renderCv(lastCv);
renderSwatches();
if (photoUrl()) loadPhoto(photoUrl(), true);
loadSettings();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

// Pour les tests : affiche un CV sans appeler l'IA.
window.__lbp = { renderCv, renderReport, parseJson, exportDocx, loadPhoto };
