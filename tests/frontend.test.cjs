const assert = require("node:assert/strict");
const { readFileSync, readdirSync, existsSync } = require("node:fs");
const path = require("node:path");
const { webcrypto } = require("node:crypto");
const vm = require("node:vm");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const source = file => readFileSync(path.join(root, file), "utf8");

function stockage() {
    const valeurs = new Map();
    return {
        getItem: key => valeurs.get(key) ?? null,
        setItem: (key, value) => valeurs.set(key, String(value)),
        removeItem: key => valeurs.delete(key),
        clear: () => valeurs.clear()
    };
}

function contexte(options = {}) {
    const ecouteurs = new Map();
    const localStorage = stockage();
    const session = { id: "TEST", roleId: "ROL0020", sessionToken: "simule", sessionExpireAt: Date.now() + 60000,
        permissionsLoaded: true, permissions: [{ module: "mouvements_stock", action: "Voir" }] };
    localStorage.setItem("visibl_user", JSON.stringify(session));
    const redirections = [];
    return { session, redirections, ecouteurs, env: vm.createContext({
        AbortController, TypeError, TextEncoder, URL, console, localStorage, sessionStorage: stockage(),
        crypto: webcrypto, setTimeout, clearTimeout, CustomEvent: class {},
        window: { location: { pathname: "/pages/mouvement_stock.html", replace: page => redirections.push(page) },
            addEventListener: (type, f) => ecouteurs.set(type, f), dispatchEvent() {} },
        document: { readyState: "loading", documentElement: { style: {} }, addEventListener() {} },
        ...options
    }) };
}

function charger(env, file) { vm.runInContext(source(file), env, { filename: file }); }
const reponse = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });

test("syntaxe, identifiants HTML et références locales", () => {
    const fichiers = ["index.html", "app.js", ...["pages", "js", "js/modules", "css"].flatMap(dir =>
        readdirSync(path.join(root, dir)).filter(file => /\.(js|html|css)$/.test(file)).map(file => dir + "/" + file))];
    for (const file of fichiers) {
        const contenu = source(file);
        if (file.endsWith(".js")) new vm.Script(contenu, { filename: file });
        if (!file.endsWith(".html")) continue;
        const ids = new Set();
        for (const [, id] of contenu.matchAll(/\sid="([^"]+)"/g)) {
            assert(!ids.has(id), file + " : " + id);
            ids.add(id);
        }
        for (const [, rel] of contenu.matchAll(/(?:src|href)="([^"#?]+)[^"]*"/g)) {
            if (/^(https?:|mailto:|tel:|data:|javascript:|\/\/)/.test(rel)) continue;
            assert(existsSync(path.resolve(root, path.dirname(file), decodeURI(rel))), file + " : " + rel);
        }
        for (const [, script] of contenu.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
            new vm.Script(script, { filename: file });
        }
    }
});

test("lecture moderne dans le corps du POST, mutualisation et interdiction sans repli", async () => {
    const traces = [];
    const { env } = contexte({ fetch: async (url, options) => {
        traces.push({ url, options });
        return reponse({ success: false, code: "FORBIDDEN" });
    } });
    charger(env, "js/api.js");
    const a = env.apiGet("getStock", { page: 2 });
    assert.equal(a, env.apiGet("getStock", { page: 2 }));
    assert.equal((await a).code, "FORBIDDEN");
    assert.equal(traces.length, 1);
    assert.equal(new URL(traces[0].url).searchParams.has("_session"), false);
    assert.deepEqual(JSON.parse(traces[0].options.body), { page: 2, action: "getStock", _session: "simule" });
});

test("ancien routeur refusé sans repli, santé publique en GET", async () => {
    const traces = [];
    const { env } = contexte({ fetch: async (url, options) => {
        traces.push({ url, options });
        return reponse(options.method === "POST" ? { success: false, message: "Action POST inconnue." } : { success: true });
    } });
    charger(env, "js/api.js");
    assert.equal((await env.apiGet("getStock")).success, false);
    assert.equal((await env.apiGet("getFactures")).success, false);
    assert.equal((await env.apiGet("health", { _session: "secret", filtre: "secret" })).success, true);
    assert.deepEqual(traces.map(t => t.options.method || "GET"), ["POST", "POST", "GET"]);
    assert.deepEqual([...new URL(traces[2].url).searchParams], [["action", "health"]]);
    assert(traces.every(t => !new URL(t.url).searchParams.has("_session")));
});

test("refus de session structuré, route de stock et changement dans un autre onglet", async () => {
    const { env, session, redirections, ecouteurs } = contexte({
        fetch: async () => reponse({ success: false, code: "AUTH_REQUIRED" })
    });
    charger(env, "js/api.js");
    charger(env, "js/auth.js");
    assert.equal(env.getFirstAuthorizedPageFromStoredUser(session), "mouvement_stock.html");
    await assert.rejects(env.apiGet("getStock"), /session a expiré/);
    assert.equal(env.localStorage.getItem("visibl_user"), null);
    assert.equal(redirections.pop(), "connexion.html");
    env.localStorage.setItem("visibl_user", JSON.stringify({ ...session, sessionExpireAt: Date.now() - 1 }));
    assert.equal(env.getCurrentUser(), null);
    ecouteurs.get("storage")({ key: "visibl_user", oldValue: JSON.stringify(session) });
    assert.equal(redirections.pop(), "connexion.html");
});

test("attente de rapprochement : opération référencée bloquée", async () => {
    const cles = [];
    const { env } = contexte({ fetch: async (_, options) => {
        cles.push(JSON.parse(options.body).idempotencyKey);
        return reponse({ success: false, code: "OPERATION_PENDING_REVIEW", operationId: "OP-TEST" });
    } });
    charger(env, "js/api.js");
    const incertaine = error => error.resultatIncertain && error.operationId === "OP-TEST";
    await assert.rejects(env.apiPost("encaisserPaiementVente", { idVente: "VTEST", montant: 500 }), incertaine);
    await assert.rejects(env.apiPost("encaisserPaiementVente", { montant: 500, idVente: "VTEST" }), incertaine);
    await assert.rejects(env.apiPost("encaisserPaiementVente", { idVente: "VTEST", montant: 750 }), incertaine);
    assert.equal(cles.length, 1);
});

test("clé conservée après rupture réseau et refus temporaire jusqu’au rejeu confirmé", async () => {
    const cles = [];
    const { env } = contexte({ fetch: async (_, options) => {
        cles.push(JSON.parse(options.body).idempotencyKey);
        if (cles.length === 1) throw new TypeError("Connexion interrompue");
        if (cles.length === 2) return reponse({ success: false, code: "TRY_LATER" }, 503);
        if (cles.length === 3) return reponse({ success: false, code: "RATE_LIMITED" }, 429);
        return reponse({ success: true, responseTruncated: true, operationId: "OP-TEST" });
    } });
    charger(env, "js/api.js");
    const enregistrer = () => env.apiPost("encaisserPaiementVente", { idVente: "VTEST", montant: 500, modePaiement: "Espèces" });
    await assert.rejects(enregistrer(), /Résultat incertain/);
    assert.equal(cles.length, 1);
    assert.equal((await enregistrer()).code, "TRY_LATER");
    assert.equal((await enregistrer()).code, "RATE_LIMITED");
    assert.equal((await enregistrer()).responseTruncated, true);
    assert.equal(new Set(cles).size, 1);
    await enregistrer();
    assert.notEqual(cles[0], cles[4]);
});

test("déconnexion attendue et mutualisée, avec conservation de la session en cas d’échec", async () => {
    let confirmer;
    let appels = 0;
    const { env, redirections } = contexte({ fetch: async (_, options) => {
        appels++;
        assert.deepEqual(JSON.parse(options.body), { action: "logout", _session: "simule" });
        return new Promise(resolve => { confirmer = resolve; });
    } });
    const messages = [];
    env.window.alert = message => messages.push(message);
    charger(env, "js/api.js");
    charger(env, "js/auth.js");
    const premier = env.logoutUser();
    const doublon = env.logoutUser();
    assert(env.localStorage.getItem("visibl_user"));
    confirmer(reponse({ success: false, code: "TRY_LATER", message: "Réessayez." }, 503));
    await Promise.all([premier, doublon]);
    assert.deepEqual(messages, ["Réessayez."]);
    assert.equal(appels, 1);
    assert(env.localStorage.getItem("visibl_user"));
    const second = env.logoutUser();
    confirmer(reponse({ success: false, code: "AUTH_REQUIRED" }, 401));
    await second;
    assert.equal(env.localStorage.getItem("visibl_user"), null);
    assert.deepEqual(redirections, ["connexion.html"]);
});

test("soumission simultanée : une seule écriture en cours", async () => {
    let confirmer;
    let appels = 0;
    const { env } = contexte({ fetch: async () => {
        appels++;
        return new Promise(resolve => { confirmer = resolve; });
    } });
    charger(env, "js/api.js");
    const envoyer = () => env.apiPost("createClient", { nom: "Client fictif" });
    const premier = envoyer();
    await assert.rejects(envoyer(), /déjà en cours/);
    confirmer(reponse({ success: true }));
    assert.equal((await premier).success, true);
    assert.equal(appels, 1);
});

test("CSV textuel neutralisé, chiffres préservés, uploads et URLs contrôlés", () => {
    const { env } = contexte();
    charger(env, "js/api.js");
    const guillemet = String.fromCharCode(34);
    const prefixe = String.fromCharCode(39);
    assert.equal(env.celluleCsvVisibl("  =1+1"), guillemet + prefixe + "  =1+1" + guillemet);
    assert.equal(env.celluleCsvVisibl(-5), guillemet + "-5" + guillemet);
    assert.equal(env.celluleCsvVisibl("a" + guillemet), guillemet + "a" + guillemet.repeat(3));
    assert.equal(env.urlHttpsVisibl("http://example.test/test"), null);
    assert.equal(env.urlHttpsVisibl("https://example.test/test").hostname, "example.test");
    assert.doesNotThrow(() => env.verifierImageUploadVisibl({ name: "image.jpg", size: 5, type: "image/jpeg" }));
    assert.throws(() => env.verifierImageUploadVisibl({ name: "image.jpg", size: 5, type: "text/html" }));
});

test("retour repris après un paiement confirmé, sans second encaissement", async () => {
    const { env } = contexte({ navigator: {} });
    charger(env, "js/modules/livraisons.js");
    const appels = [];
    const champs = { "return-delivery-id": "L001", "delivery-return-result": "Livrée",
        "return-payment-amount": "1000", "return-payment-source": "Client", "return-payment-method": "Espèces" };
    const bouton = { disabled: false };
    env.document = { querySelector: () => null, getElementById: () => bouton };
    env.val = id => champs[id] || "";
    env.userId = () => "TEST";
    env.msg = () => {};
    env.hasPermission = () => true;
    env.closeModal = () => {};
    env.toast = () => {};
    env.chargerLivraisons = async () => {};
    env.apiPost = async action => {
        appels.push(action);
        return { success: appels.length !== 2 };
    };
    await env.enregistrerRetourLivreurUI();
    assert.equal(env.lireRepriseLivraison("L001").etat, "paiement-confirmé");
    await env.enregistrerRetourLivreurUI();
    assert.deepEqual(appels, ["ajouterEncaissementLivraison", "enregistrerRetourLivreur", "enregistrerRetourLivreur"]);
    assert.equal(env.lireRepriseLivraison("L001"), null);
});

test("changement de session pendant la préparation d’une écriture", async () => {
    const { env, session } = contexte({
        fetch: async () => assert.fail("La requête est partie avec le jeton précédent.")
    });
    env.crypto = { subtle: { digest: (...args) => {
        env.localStorage.setItem("visibl_user", JSON.stringify({ ...session, sessionToken: "nouveau" }));
        return webcrypto.subtle.digest(...args);
    } } };
    charger(env, "js/api.js");
    await assert.rejects(env.apiPost("createCommande", { idClient: "TEST" }), /session a changé/);
});

test("contrôle du fichier d’approvisionnement avant tout envoi", async () => {
    const { env } = contexte({
        fetch: async () => assert.fail("Un fichier invalide a été envoyé.")
    });
    charger(env, "js/api.js");
    charger(env, "js/modules/approvisionnements.js");
    env.document.getElementById = () => ({ files: [{ name: "image.jpg", size: 5, type: "text/html" }] });
    await assert.rejects(env.uploaderImageProduitApprovisionnement(), /Choisissez une image/);
});

test("retour livreur sans droit de création Paiements", async () => {
    const { env } = contexte({ hasPermission: module => module === "livraisons" });
    charger(env, "js/modules/livraisons.js");
    env.apiPost = async () => assert.fail("Une mutation a été envoyée sans permission financière.");
    const messages = [];
    env.msg = (_, message) => messages.push(message);
    await env.enregistrerRetourLivreurUI();
    assert.deepEqual(messages, ["Permission financière insuffisante."]);
});

test("modification de compte : mot de passe vide omis, nouveau mot de passe validé", async () => {
    const { env } = contexte();
    charger(env, "js/modules/paramètres.js");
    const valeurs = { "user-id": "USR-TEST", "user-email": "test@example.test", "user-password": "trop-court" };
    const appels = [];
    const messages = [];
    env.document.getElementById = id => ({ value: valeurs[id] ?? "", dataset: {}, textContent: "" });
    env.afficherMessageUtilisateurForm = message => messages.push(message);
    env.apiPost = async (action, payload) => {
        appels.push({ action, payload });
        return { success: true };
    };
    env.chargerUtilisateursParametres = async () => {};
    env.fermerFormulaireUtilisateur = () => {};
    env.afficherToastParametres = () => {};
    const event = { preventDefault() {}, currentTarget: { checkValidity: () => true } };
    await env.enregistrerUtilisateurParametres(event);
    assert.match(messages[0], /12 et 128/);
    assert.equal(appels.length, 0);
    valeurs["user-password"] = "";
    await env.enregistrerUtilisateurParametres(event);
    assert.equal(appels[0].action, "updateParametresUtilisateur");
    assert.equal(Object.hasOwn(appels[0].payload, "motDePasse"), false);
});
