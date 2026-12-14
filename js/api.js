const API_CONFIG = {
  BASE_URL: "https://script.google.com/macros/s/AKfycby9oFIInHTN0xywR8pSvyewr-uIkx6exuZ4scr227Yke9X_mNPO5i5_EdhTlk9sxTgOMA/exec"
};

const lecturesBoutiquesVisibl = new Map();
const DUREE_LECTURE_BOUTIQUES_VISIBL_MS = 10000;

function lireDonneesBoutiquesVisibl(action, idBoutique = "", reutiliser = false) {
  const cle = JSON.stringify([obtenirSessionTokenVisiblApi_(), action, idBoutique]);
  const lecture = lecturesBoutiquesVisibl.get(cle);
  if (lecture && (lecture.enCours || (reutiliser && Date.now() < lecture.expire))) {
    return lecture.promesse;
  }

  const entree = { enCours: true, expire: 0 };
  entree.promesse = Promise.resolve().then(() => apiGet(action, idBoutique ? { idBoutique } : {}))
    .then(resultat => {
      entree.expire = resultat?.success ? Date.now() + DUREE_LECTURE_BOUTIQUES_VISIBL_MS : 0;
      return resultat;
    })
    .finally(() => {
      entree.enCours = false;
      if (!entree.expire && lecturesBoutiquesVisibl.get(cle) === entree) lecturesBoutiquesVisibl.delete(cle);
    });
  lecturesBoutiquesVisibl.set(cle, entree);
  return entree.promesse;
}

function invaliderDonneesBoutiquesVisibl() {
  lecturesBoutiquesVisibl.clear();
}



/**
 * Retourne le jeton de session serveur de l'utilisateur connecté.
 * Le backend place ce jeton dans visibl_user.sessionToken au login.
 */
function obtenirSessionTokenVisiblApi_() {
  return typeof getCurrentUser === "function"
    ? String(getCurrentUser()?.sessionToken || "").trim()
    : "";
}

function sessionPourRequeteVisibl(action, verification = false) {
  if (!document.getElementById("visibl-session-status")) return null;
  if (verification && action === "getPermissions") return null;
  const token = obtenirSessionTokenVisiblApi_();
  if (!token) throw new Error("Session non confirmée.");
  return token;
}

function verifierReponseSessionVisibl(token, response, result) {
  if (!token) return;
  if (token !== obtenirSessionTokenVisiblApi_()) throw new Error("La session a changé.");
  if (response.status === 401 || (result?.success === false && refusSessionVisibl(result))) {
    terminerSessionVisibl();
    throw new Error("Session refusée.");
  }
}

function erreurHttpVisibl(response) {
  const error = new Error(`Erreur HTTP : ${response.status}`);
  error.status = response.status;
  return error;
}

/**
 * Envoie une requête GET vers VISIBL Backend.
 */
async function apiGet(action, params = {}) {
  const session = sessionPourRequeteVisibl(action);
  const payload = { ...params, action };
  delete payload._session;
  Object.entries(payload).forEach(([key, value]) => {
    if (value !== undefined && value !== null) payload[key] = String(value);
  });
  if (session) payload._session = session;

  // Les actions de lecture gardent leur nom et dispatch, mais transportent le jeton dans le corps POST.
  const response = await fetch(API_CONFIG.BASE_URL, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload),
    signal: typeof globalThis.AbortSignal?.timeout === "function" ? AbortSignal.timeout(20000) : undefined
  });

  verifierReponseSessionVisibl(session, response);
  if (!response.ok) throw erreurHttpVisibl(response);
  const resultat = await response.json();
  verifierReponseSessionVisibl(session, response, resultat);
  return resultat;
}

/**
 * Actions qui peuvent modifier les chiffres du Dashboard.
 * Après succès, on dépose un signal local pour que le Dashboard
 * vérifie temporairement l'arrivée du nouveau cache.
 */
const DASHBOARD_ACTIONS_A_ACTUALISER = new Set([
  "createClient",
  "updateClient",
  "deleteClient",
  "createProduit",
  "updateProduit",
  "deleteProduit",
  "createMouvementStock",
  "createCommande",
  "updateCommande",
  "changerStatutCommande",
  "deleteCommande",
  "createApprovisionnement",
  "updateApprovisionnement",
  "deleteApprovisionnement",
  "createVente",
  "updateVente",
  "createRetourVente",
  "encaisserPaiementVente",
  "deleteVente",
  "validerPreparationLivraison",
  "confirmerDepartLivraison",
  "enregistrerRetourLivreur",
  "ajouterEncaissementLivraison",
  "saveParametresStock"
]);

function signalerActualisationDashboard(action) {
  if (!DASHBOARD_ACTIONS_A_ACTUALISER.has(action)) return;

  try {
    localStorage.setItem(
      "VISIBL_DASHBOARD_REFRESH_SIGNAL",
      JSON.stringify({
        action,
        timestamp: Date.now()
      })
    );
  } catch (error) {
    console.warn("Signal Dashboard non enregistré :", error);
  }

  // Utile si plusieurs vues vivent dans la même page / le même onglet.
  try {
    window.dispatchEvent(
      new CustomEvent("visibl:dashboard-refresh", {
        detail: { action, timestamp: Date.now() }
      })
    );
  } catch (error) {}
}


const RAPPORTS_ACTIONS_A_ACTUALISER = new Set([
  "createClient","updateClient","deleteClient","createProduit","updateProduit","updateProduitImage","deleteProduit",
  "createMouvementStock","createLivreur","updateLivreur","deleteLivreur","createCommande","updateCommande","changerStatutCommande","deleteCommande",
  "createFournisseur","updateFournisseur","deleteFournisseur","createTransitaire","updateTransitaire","deleteTransitaire",
  "createApprovisionnement","updateApprovisionnement","enregistrerPaiementApprovisionnement","deleteApprovisionnement",
  "createVente","updateVente","createRetourVente","encaisserPaiementVente","deleteVente",
  "validerPreparationLivraison","confirmerDepartLivraison","enregistrerRetourLivreur","ajouterEncaissementLivraison",
  "createOperationCaisse","updateJustificatifCaisse","annulerOperationCaisse","saveParametresFinance","saveParametresStock"
]);

function signalerActualisationRapports(action) {
  if (!RAPPORTS_ACTIONS_A_ACTUALISER.has(action)) return;
  try {
    localStorage.setItem("VISIBL_RAPPORTS_REFRESH_SIGNAL", JSON.stringify({action, timestamp:Date.now()}));
  } catch (e) {}
  try {
    window.dispatchEvent(new CustomEvent("visibl:rapports-refresh", {detail:{action, timestamp:Date.now()}}));
  } catch (e) {}
}

/**
 * Envoie une requête POST vers VISIBL Backend.
 */
async function apiPost(action, data = {}, options = {}) {
  const verification = action === "getPermissions" && Boolean(data._session);
  const logout = action === "logout";
  const session = logout ? null : sessionPourRequeteVisibl(action, verification);
  const response = await fetch(API_CONFIG.BASE_URL, {
    method: "POST",
    cache: "no-store",
    signal: (verification || action === "login" || logout) && typeof globalThis.AbortSignal?.timeout === "function"
      ? AbortSignal.timeout(logout ? 8000 : 20000)
      : undefined,
    headers: {
      "Content-Type": "text/plain;charset=utf-8"
    },
    keepalive: options.keepalive === true,
    body: JSON.stringify({
      action,
      ...data,
      _session: logout ? data._session || "" : session || data._session ||
        (action === "login" ? "" : obtenirSessionTokenVisiblApi_())
    })
  });

  if (!logout) verifierReponseSessionVisibl(session, response);
  if (!response.ok) throw erreurHttpVisibl(response);

  const resultat = await response.json();
  if (!logout) verifierReponseSessionVisibl(session, response, resultat);

  if (resultat && resultat.success !== false) {
    signalerActualisationDashboard(action);
    signalerActualisationRapports(action);
  }

  return resultat;
}

/**
 * Vérifie que VISIBL Backend est accessible.
 */
async function testApiConnection() {
  try {
    const result = await apiGet("health");
    console.log("VISIBL Backend connecté :", result);
    return result;
  } catch (error) {
    console.error("Connexion à VISIBL Backend impossible :", error);
    throw error;
  }
}
