const VISIBL_USER_KEY = "visibl_user";
const VISIBL_PERMISSION_EVENT = "visibl:permissions-ready";
let sessionConfirmeeVisibl = null;
const VISIBL_CACHE_OWNER = "visibl:session-cache-owner";
const VISIBL_SESSION_FAMILY_KEY = "visibl_session_family";
const VISIBL_LOGOUT_PENDING_KEY = "visibl_session_logout_pending";
const VISIBL_SESSION_ACTIVITY_KEY = "visibl:session:last-user-activity";
const VISIBL_SESSION_IDLE_MS = 60 * 60 * 1000;
// Partage le temps d'activité entre onglets et limite la fréquence des touches serveur.
const VISIBL_SESSION_TOUCH_MIN_INTERVAL_MS = 2000;
const VISIBL_AUTH_EVENT_KEY = "visibl_auth_event";
let visiblSessionActivityTimer = null;
let visiblSessionTouchTimer = null;
let visiblSessionTouchInFlight = false;
let visiblSessionActivityStarted = false;
let visiblSessionPageLifecycle = 0;
let visiblNavigationIntentAt = 0;
let visiblSessionRedirectStarted = false;
let visiblLogoutSyncState = "";
let visiblLogoutInFlight = false;
let visiblAuthChannel = null;
const VISIBL_AUTH_TAB_ID = (() => {
    try {
        if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
        if (globalThis.crypto?.getRandomValues) {
            const bytes = new Uint8Array(16);
            globalThis.crypto.getRandomValues(bytes);
            return [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
        }
    } catch {}
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
})();
const visiblAuthEventsHandled = new Set();

window.addEventListener("pagehide", () => { visiblSessionPageLifecycle += 1; }, { capture: true });
window.addEventListener("beforeunload", () => { visiblSessionPageLifecycle += 1; }, { capture: true });
window.addEventListener("pageshow", () => {
    visiblSessionRedirectStarted = false;
    visiblLogoutSyncState = "";
}, { capture: true });

function traiterEvenementSessionInterOngletsVisibl(event) {
    if (!event || typeof event !== "object" || event.source === VISIBL_AUTH_TAB_ID) return false;
    const id = String(event.id || "");
    if (id) {
        if (visiblAuthEventsHandled.has(id)) return false;
        visiblAuthEventsHandled.add(id);
        if (visiblAuthEventsHandled.size > 64) {
            visiblAuthEventsHandled.delete(visiblAuthEventsHandled.values().next().value);
        }
    }
    if (event.type === "logout-pending") {
        if (visiblLogoutSyncState === "pending" || visiblLogoutSyncState === "complete") return false;
        visiblLogoutSyncState = "pending";
        terminerSessionVisibl({ effacerSession: false, reason: "logout-pending", notifier: false });
        return true;
    }
    if (event.type === "logout-complete") {
        visiblLogoutSyncState = "complete";
        terminerSessionVisibl({ effacerSession: true, reason: event.type, notifier: false });
        return true;
    }
    return false;
}

try {
    if (typeof BroadcastChannel === "function") {
        visiblAuthChannel = new BroadcastChannel("visibl-auth-state");
        visiblAuthChannel.addEventListener("message", event => traiterEvenementSessionInterOngletsVisibl(event.data));
    }
} catch {}

// Retire tout jeton V1 persistant. Les anciennes sessions serveur ne sont pas reprises.
try { localStorage.removeItem(VISIBL_USER_KEY); } catch {}

function profilSessionVisibl(user) {
    return user && typeof user === "object" && !Array.isArray(user) &&
        typeof user.roleId === "string" && user.roleId.trim() &&
        typeof user.sessionToken === "string" && user.sessionToken.trim() ? user : null;
}

function lireSessionVisibl() {
    try {
        if (localStorage.getItem(VISIBL_LOGOUT_PENDING_KEY) === "1") return null;
        const family = localStorage.getItem(VISIBL_SESSION_FAMILY_KEY) || "";
        const user = profilSessionVisibl(JSON.parse(sessionStorage.getItem(VISIBL_USER_KEY)));
        return user && user.sessionFamilyId === family ? user : null;
    }
    catch { return null; }
}

function memeSessionVisibl(a, b) {
    return Boolean(a && b && a.sessionToken === b.sessionToken &&
        a.roleId === b.roleId && a.idUtilisateur === b.idUtilisateur &&
        a.sessionFamilyId === b.sessionFamilyId && a.cacheScope === b.cacheScope);
}

function getCurrentUser() {
    return memeSessionVisibl(sessionConfirmeeVisibl, lireSessionVisibl()) ? sessionConfirmeeVisibl : null;
}

function isAuthenticated() { return Boolean(getCurrentUser()); }
function requireAuth() { return isAuthenticated(); }

function verrouillerSessionVisibl() {
    sessionConfirmeeVisibl = null;
    document.documentElement.setAttribute("data-visibl-session-locked", "");
}

function nettoyerCachesSessionVisibl() {
    const clesPrivees = new Set([
        "user", "utilisateur", "currentUser", "authUser", "isAuthenticated", "token", "authToken",
        "visibl_permissions", VISIBL_CACHE_OWNER, "visibl_commande_a_convertir_en_vente",
        "visibl_stock_alert_states", "visibl_fournisseurs_loader_deja_affiche",
        "VISIBL_DASHBOARD_BROWSER_CACHE_V1", "VISIBL_DASHBOARD_SESSION_SNAPSHOT_V1",
        "VISIBL_DASHBOARD_REFRESH_SIGNAL", "VISIBL_DASHBOARD_REFRESH_TRAITE", "VISIBL_RAPPORTS_REFRESH_SIGNAL"
    ]);
    for (const type of ["localStorage", "sessionStorage"]) {
        try {
            const storage = window[type];
            for (const key of Object.keys(storage)) {
                if (clesPrivees.has(key) || /^visibl:[^:]+:nav-cache:|^visibl_fournisseurs_cache_navigation_v/i.test(key)) {
                    storage.removeItem(key);
                }
            }
        } catch {}
    }
}

function publierEvenementSessionVisibl(type) {
    const event = { type, id: `${VISIBL_AUTH_TAB_ID}:${Date.now()}:${Math.random().toString(36).slice(2)}`, source: VISIBL_AUTH_TAB_ID, timestamp: Date.now() };
    try { visiblAuthChannel?.postMessage(event); } catch {}
    try {
        localStorage.setItem(VISIBL_AUTH_EVENT_KEY, JSON.stringify(event));
        localStorage.removeItem(VISIBL_AUTH_EVENT_KEY);
    } catch {}
}

function effacerSessionLocaleVisibl({ effacerFamille = false } = {}) {
    verrouillerSessionVisibl();
    try { sessionStorage.removeItem(VISIBL_USER_KEY); } catch {}
    try { localStorage.removeItem(VISIBL_SESSION_ACTIVITY_KEY); } catch {}
    try { localStorage.removeItem("visibl:session:last-server-touch"); } catch {}
    try { localStorage.removeItem(VISIBL_USER_KEY); } catch {}
    if (effacerFamille) {
        try { localStorage.removeItem(VISIBL_SESSION_FAMILY_KEY); } catch {}
        try { localStorage.removeItem(VISIBL_LOGOUT_PENDING_KEY); } catch {}
    }
    nettoyerCachesSessionVisibl();
    if (visiblSessionActivityTimer) clearTimeout(visiblSessionActivityTimer);
    if (visiblSessionTouchTimer) clearTimeout(visiblSessionTouchTimer);
    visiblSessionActivityTimer = null;
    visiblSessionTouchTimer = null;
    visiblSessionActivityStarted = false;
}

function terminerSessionVisibl({ effacerSession = true, avertir = false, reason = "", notifier = true } = {}) {
    effacerSessionLocaleVisibl({ effacerFamille: effacerSession });
    if (notifier && (effacerSession || reason)) publierEvenementSessionVisibl(reason || "session-ended");
    if (visiblSessionRedirectStarted) return;
    visiblSessionRedirectStarted = true;
    for (const child of [...document.body.children]) {
        if (child.id !== "visibl-session-status") child.remove();
    }
    const raison = avertir ? "locale" : reason === "logout-pending" ? "revocation-pending" : effacerSession ? "" : "change";
    window.location.replace(raison ? "connexion.html?session=" + raison : "connexion.html");
}

async function revoquerFamilleSessionFrontendVisibl({ token = "", family = "" } = {}) {
    const sessionFamilyId = family || localStorage.getItem(VISIBL_SESSION_FAMILY_KEY) || "";
    if (!sessionFamilyId && !token) return false;
    try {
        const result = await apiPost("logout", { _session: token, _sessionFamilyId: sessionFamilyId }, { keepalive: true });
        if (result?.success !== true) return false;
        try { localStorage.removeItem(VISIBL_LOGOUT_PENDING_KEY); } catch {}
        try { localStorage.removeItem(VISIBL_SESSION_FAMILY_KEY); } catch {}
        publierEvenementSessionVisibl("logout-complete");
        return true;
    } catch {
        return false;
    }
}

async function resoudreRevoquationEnAttenteVisibl() {
    if (localStorage.getItem(VISIBL_LOGOUT_PENDING_KEY) !== "1") return true;
    const family = localStorage.getItem(VISIBL_SESSION_FAMILY_KEY) || "";
    if (!family) throw new Error("La révocation serveur ne peut pas être retentée car l’identifiant de session partagé est absent.");
    const ok = await revoquerFamilleSessionFrontendVisibl({ family });
    if (ok) return true;
    throw new Error("La révocation serveur est encore en attente. Vérifiez votre connexion puis réessayez.");
}

function obtenirOuCreerFamilleSessionVisibl() {
    const actuelle = localStorage.getItem(VISIBL_SESSION_FAMILY_KEY) || "";
    if (/^[0-9a-f-]{36,80}$/i.test(actuelle)) return actuelle;
    if (!globalThis.crypto?.getRandomValues) throw new Error("Le navigateur ne fournit pas de générateur aléatoire sécurisé.");
    const bytes = new Uint8Array(32);
    globalThis.crypto.getRandomValues(bytes);
    const family = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(VISIBL_SESSION_FAMILY_KEY, family);
    return family;
}

function logoutUser() {
    if (visiblLogoutInFlight) return;
    visiblLogoutInFlight = true;
    const user = sessionConfirmeeVisibl || lireSessionVisibl();
    const token = user?.sessionToken || "";
    const family = user?.sessionFamilyId || localStorage.getItem(VISIBL_SESSION_FAMILY_KEY) || "";
    try { localStorage.setItem(VISIBL_LOGOUT_PENDING_KEY, "1"); } catch {}
    publierEvenementSessionVisibl("logout-pending");
    effacerSessionLocaleVisibl();
    for (const child of [...document.body.children]) {
        if (child.id !== "visibl-session-status") child.remove();
    }
    void revoquerFamilleSessionFrontendVisibl({ token, family }).then(ok => {
        const confirmeParUnAutreOnglet = Boolean(family) &&
            localStorage.getItem(VISIBL_LOGOUT_PENDING_KEY) !== "1" &&
            localStorage.getItem(VISIBL_SESSION_FAMILY_KEY) !== family;
        window.location.replace(ok || confirmeParUnAutreOnglet
            ? "connexion.html?session=logout"
            : "connexion.html?session=revocation-pending");
    }, () => window.location.replace("connexion.html?session=revocation-pending"));
}

function initialiserActiviteLocaleVisibl() {
    let last = Number(localStorage.getItem(VISIBL_SESSION_ACTIVITY_KEY) || 0);
    if (!Number.isFinite(last) || last <= 0) {
        last = 0;
    }
    return last;
}

function armerExpirationLocaleVisibl() {
    if (visiblSessionActivityTimer) clearTimeout(visiblSessionActivityTimer);
    const last = initialiserActiviteLocaleVisibl();
    const user = lireSessionVisibl();
    const absoluteExpiresAt = Number(user?.sessionExpireAt || 0);
    if (!last) {
        expirerSessionLocaleVisibl();
        return;
    }
    const idleRemaining = last + VISIBL_SESSION_IDLE_MS - Date.now();
    const absoluteRemaining = absoluteExpiresAt ? absoluteExpiresAt - Date.now() : 0;
    const reste = absoluteRemaining ? Math.min(idleRemaining, absoluteRemaining) : idleRemaining;
    if (reste <= 0) {
        expirerSessionLocaleVisibl();
        return;
    }
    visiblSessionActivityTimer = setTimeout(expirerSessionLocaleVisibl, Math.min(reste, 2147480000));
}

function sessionLocaleExpireeVisibl() {
    const last = initialiserActiviteLocaleVisibl();
    const user = lireSessionVisibl();
    const absoluteExpiresAt = Number(user?.sessionExpireAt || 0);
    return !last || Date.now() - last >= VISIBL_SESSION_IDLE_MS ||
        (absoluteExpiresAt > 0 && Date.now() >= absoluteExpiresAt);
}

function expirerSessionLocaleVisibl() {
    const session = lireSessionVisibl();
    const family = session?.sessionFamilyId || localStorage.getItem(VISIBL_SESSION_FAMILY_KEY) || "";
    effacerSessionLocaleVisibl();
    if (family) {
        try { localStorage.setItem(VISIBL_LOGOUT_PENDING_KEY, "1"); } catch {}
        publierEvenementSessionVisibl("logout-pending");
    }
    const rediriger = ok => window.location.replace(ok
        ? "connexion.html?session=expired"
        : family ? "connexion.html?session=revocation-pending" : "connexion.html?session=expired");
    if (family) {
        // L'interface est déjà verrouillée; on tente la révocation et n'annonce pas son succès sans réponse.
        void revoquerFamilleSessionFrontendVisibl({ token: session?.sessionToken || "", family })
            .then(rediriger, () => rediriger(false));
    } else {
        rediriger(false);
    }
}

function estAnnulationReseauNavigationVisibl(error) {
    if (error?.name === "AbortError") return true;
    const message = `${error?.message || ""} ${error?.cause || ""}`;
    return error?.name === "TypeError" && /failed to fetch|networkerror|load failed|err_aborted/i.test(message);
}

function refuserSessionApresEchecActiviteVisibl() {
    // Une activité non confirmée par le serveur ne déverrouille jamais les pages privées.
    const family = localStorage.getItem(VISIBL_SESSION_FAMILY_KEY) || "";
    if (family) {
        try { localStorage.setItem(VISIBL_LOGOUT_PENDING_KEY, "1"); } catch {}
        publierEvenementSessionVisibl("logout-pending");
    }
    effacerSessionLocaleVisibl();
    window.location.replace(family ? "connexion.html?session=revocation-pending" : "connexion.html?session=network");
}

function traiterEchecTouchActiviteVisibl(error, lifecycleAtRequest) {
    if (lifecycleAtRequest !== visiblSessionPageLifecycle) return;
    const navigationRecente = visiblNavigationIntentAt > 0 && Date.now() - visiblNavigationIntentAt <= 2000;
    if (navigationRecente && estAnnulationReseauNavigationVisibl(error)) {
        // Certains navigateurs rejettent le fetch entre click et beforeunload/pagehide.
        // Le bref délai ne valide rien : il attend seulement le signal de départ.
        setTimeout(() => {
            if (lifecycleAtRequest !== visiblSessionPageLifecycle) return;
            refuserSessionApresEchecActiviteVisibl();
        }, 500);
        return;
    }
    refuserSessionApresEchecActiviteVisibl();
}

function signalerActiviteUtilisateurVisibl(event) {
    if (!event?.isTrusted || document.hidden || !isAuthenticated()) return;
    const now = Date.now();
    const previous = initialiserActiviteLocaleVisibl();
    if (!previous || now - previous >= VISIBL_SESSION_IDLE_MS) {
        expirerSessionLocaleVisibl();
        return;
    }
    try { localStorage.setItem(VISIBL_SESSION_ACTIVITY_KEY, String(now)); } catch {}
    armerExpirationLocaleVisibl();
    if (visiblSessionTouchTimer) clearTimeout(visiblSessionTouchTimer);
    visiblSessionTouchTimer = setTimeout(() => {
        if (visiblSessionTouchInFlight || !isAuthenticated()) return;
        const user = getCurrentUser();
        if (!user?.sessionToken) return;
        const lastTouch = Number(localStorage.getItem("visibl:session:last-server-touch") || 0);
        if (lastTouch && now - lastTouch < VISIBL_SESSION_TOUCH_MIN_INTERVAL_MS) return;
        visiblSessionTouchInFlight = true;
        const lifecycleAtRequest = visiblSessionPageLifecycle;
        void apiPost("getPermissions", {
            roleId: user.roleId,
            _session: user.sessionToken,
            _userActivity: true
        }, { keepalive: true }).then(result => {
            if (result?.success !== true) throw new Error("Session refusée.");
            localStorage.setItem("visibl:session:last-server-touch", String(Date.now()));
        }).catch(error => {
            // Seule une annulation de fetch corrélée à un clic de navigation
            // bénéficie d'une courte attente du signal beforeunload/pagehide.
            traiterEchecTouchActiviteVisibl(error, lifecycleAtRequest);
        }).finally(() => { visiblSessionTouchInFlight = false; });
    }, 650);
}

function demarrerSuiviActiviteSessionVisibl() {
    if (visiblSessionActivityStarted) return;
    visiblSessionActivityStarted = true;
    const last = initialiserActiviteLocaleVisibl();
    if (!last) {
        try { localStorage.setItem(VISIBL_SESSION_ACTIVITY_KEY, String(Date.now())); } catch {}
    }
    armerExpirationLocaleVisibl();
    for (const name of ["pointerdown", "keydown", "touchstart", "input", "change", "wheel"]) {
        document.addEventListener(name, signalerActiviteUtilisateurVisibl, { capture: true, passive: true });
    }
}

function refusSessionVisibl(result) {
    const code = String(result?.code || result?.errorCode || result?.error?.code || "").trim().toUpperCase();
    const message = normaliserPermissionVisibl(result?.message);
    return [401, 403].includes(Number(result?.status)) ||
        /^(?:INVALID_SESSION|SESSION_(?:INVALID|EXPIRED|REVOKED|REQUIRED)|UNAUTHENTICATED|UNAUTHORIZED|AUTH_REQUIRED)$/.test(code) ||
        /^(?:session_(?:invalide|expiree|revoquee)|(?:invalid|expired|revoked)_session|session_(?:invalid|expired|revoked))$/.test(message);
}

async function verifierSessionVisibl(user) {
    const resultat = await apiPost("getPermissions", { roleId: user.roleId, _session: user.sessionToken });
    if (refusSessionVisibl(resultat) || resultat?.success !== true || !Array.isArray(resultat.permissions)) {
        const erreur = new Error("La session n’a pas pu être confirmée.");
        erreur.sessionRefusee = refusSessionVisibl(resultat);
        throw erreur;
    }
    const idRetourne = resultat.user?.id ?? resultat.user?.idUtilisateur;
    const idProfil = user.id ?? user.idUtilisateur;
    if ((resultat.user?.roleId && resultat.user.roleId !== user.roleId) ||
        (idRetourne != null && String(idRetourne) !== String(idProfil ?? "").trim())) {
        const erreur = new Error("L’identité de la session a changé.");
        erreur.sessionRefusee = true;
        throw erreur;
    }
    return { ...user, permissions: resultat.permissions, permissionsLoaded: true };
}

function ouvrirSessionVisibl(user) {
    if (!user?.sessionFamilyId || !user?.sessionToken) throw new Error("Le serveur n’a pas retourné une session complète.");
    nettoyerCachesSessionVisibl();
    const cacheScope = globalThis.crypto?.randomUUID?.() || String(Date.now());
    localStorage.setItem(VISIBL_SESSION_FAMILY_KEY, user.sessionFamilyId);
    localStorage.removeItem(VISIBL_LOGOUT_PENDING_KEY);
    sessionStorage.setItem(VISIBL_USER_KEY, JSON.stringify({ ...user, cacheScope }));
    localStorage.setItem(VISIBL_SESSION_ACTIVITY_KEY, String(Date.now()));
    localStorage.removeItem("visibl:session:last-server-touch");
}

window.addEventListener("storage", event => {
    if (event.key === VISIBL_SESSION_ACTIVITY_KEY && isAuthenticated()) armerExpirationLocaleVisibl();
});

function confirmerSessionVisibl(user) {
    const owner = JSON.stringify([user.idUtilisateur ?? null, user.roleId, user.cacheScope || null]);
    try {
        if (!user.cacheScope || sessionStorage.getItem(VISIBL_CACHE_OWNER) !== owner) nettoyerCachesSessionVisibl();
        sessionStorage.setItem(VISIBL_CACHE_OWNER, owner);
    } catch {}
    sessionConfirmeeVisibl = user;
}

function normaliserPermissionVisibl(valeur) {
    return String(valeur || "")
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
}

/* =========================================================
   GARDE D'ACCÈS IMMÉDIATE PAR URL
   Bloque une page interdite avant son affichage normal.
========================================================= */

const VISIBL_AUTH_PAGE_MODULE_MAP = {
    "moncompte.html": null,
    "dashboard.html": "dashboard",
    "clients.html": "clients",
    "commandes.html": "commandes",
    "ventes.html": "ventes",
    "livraisons.html": "livraisons",
    "livreurs.html": "livreurs",
    "produits.html": "produits",
    "stock.html": "stock",
    "mouvement_stock.html": "mouvements_stock",
    "mouvements-stock.html": "mouvements_stock",
    "mouvements_stock.html": "mouvements_stock",
    "approvisionnements.html": "approvisionnements",
    "fournisseurs.html": "fournisseurs",
    "transitaires.html": "transitaires",
    "caisse.html": "caisse",
    "paiements.html": "paiements",
    "factures.html": "factures",
    "comptabilite.html": "comptabilite",
    "comptabilité.html": "comptabilite",
    "rapports.html": "rapports",
    "parametres.html": "parametres",
    "paramètres.html": "parametres"
};

// Signale un départ de page interne avant que l'annulation de fetch ne soit
// remontée. Cela permet de distinguer cette annulation d'une panne réseau.
document.addEventListener("click", event => {
    if (!event?.isTrusted || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target?.closest?.("a[href]");
    if (!link || link.hasAttribute?.("download") ||
        (link.target && link.target.toLowerCase() !== "_self")) return;
    try {
        const destination = new URL(link.href, window.location.href);
        if (destination.origin !== window.location.origin) return;
        const page = decodeURIComponent(destination.pathname.split("/").pop() || "").toLowerCase();
        if (Object.prototype.hasOwnProperty.call(VISIBL_AUTH_PAGE_MODULE_MAP, page)) {
            visiblNavigationIntentAt = Date.now();
        }
    } catch {}
}, { capture: true });

const VISIBL_AUTH_MODULE_PAGE_MAP = {
    dashboard: "dashboard.html",
    ventes: "ventes.html",
    commandes: "commandes.html",
    clients: "clients.html",
    livraisons: "livraisons.html",
    livreurs: "livreurs.html",
    produits: "produits.html",
    stock: "stock.html",
    mouvements_stock: "mouvement_stock.html",
    approvisionnements: "approvisionnements.html",
    fournisseurs: "fournisseurs.html",
    transitaires: "transitaires.html",
    caisse: "caisse.html",
    paiements: "paiements.html",
    factures: "factures.html",
    comptabilite: "comptabilité.html",
    rapports: "rapports.html",
    parametres: "paramètres.html"
};

function getFirstAuthorizedPageFromStoredUser(user) {
    if (!user) {
        return "";
    }

    const ordre = [
        "dashboard",
        "ventes",
        "commandes",
        "clients",
        "livraisons",
        "livreurs",
        "produits",
        "stock",
        "mouvements_stock",
        "approvisionnements",
        "fournisseurs",
        "transitaires",
        "caisse",
        "paiements",
        "factures",
        "comptabilite",
        "rapports",
        "parametres"
    ];

    const permissions = Array.isArray(user.permissions)
        ? user.permissions
        : [];

    const modulesVisibles = new Set(
        permissions
            .filter(
                (permission) =>
                    normaliserPermissionVisibl(
                        permission?.action
                    ) === "voir"
            )
            .map(
                (permission) =>
                    normaliserPermissionVisibl(
                        permission?.module
                    )
            )
    );

    const premierModule = ordre.find(
        (module) => modulesVisibles.has(module)
    );

    return premierModule
        ? VISIBL_AUTH_MODULE_PAGE_MAP[premierModule]
        : "";
}

function autorisationVisibl(user, module, action) {
    return Boolean(user?.permissions?.some(permission =>
        normaliserPermissionVisibl(permission?.module) === normaliserPermissionVisibl(module) &&
        normaliserPermissionVisibl(permission?.action) === normaliserPermissionVisibl(action)));
}

function getCurrentPermissions() { return getCurrentUser()?.permissions || []; }
function hasPermission(module, action = "voir") {
    return autorisationVisibl(getCurrentUser(), module, action);
}

function appliquerNavigationUtilisateur() {
    const user = getCurrentUser();
    if (!user) return;

    for (const link of document.querySelectorAll(".sidebar nav a[href]")) {
        const url = new URL(link.href, window.location.href);
        const module = VISIBL_AUTH_PAGE_MODULE_MAP[decodeURIComponent(url.pathname.split("/").pop())];
        if (!module) continue;
        const item = link.closest("li") || link;
        item.toggleAttribute("data-visibl-denied", !hasPermission(module, "voir"));
    }
    for (const group of document.querySelectorAll(".sidebar .menu-category")) {
        const items = [...group.querySelectorAll(".submenu li")];
        group.toggleAttribute("data-visibl-denied", items.length > 0 &&
            items.every(item => item.hasAttribute("data-visibl-denied")));
    }
}
