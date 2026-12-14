const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { existsSync, mkdtempSync, readFileSync, rmSync } = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const chrome = process.env.CHROME_BIN || [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe"
].find(existsSync);
assert(chrome, "Indiquez le navigateur Chromium via CHROME_BIN.");

const simulation = `<script>
window.fetch = async (url, options) => {
    const demande = JSON.parse(options.body);
    if (options.method !== "POST" || new URL(url).searchParams.has("_session")) {
        throw Error("Transport inattendu");
    }
    parent.appels.push(demande.action);
    if (demande.action === "login") {
        return Response.json({ success: true, user: { idUtilisateur: "TEST", roleId: "ROL0020" },
            sessionToken: "fictif", sessionExpireAt: Date.now() + 60000 });
    }
    if (demande._session !== "fictif" || parent.expirerSession) return Response.json({ success: false, code: "AUTH_REQUIRED" });
    if (demande.action === "getPermissions") {
        return Response.json({ success: true, permissions: [{ module: "stock", action: "Voir" }, { module: "factures", action: "Voir" }] });
    }
    if (demande.action === "getFactures") {
        return Response.json({ success: true, factures: [{ idFacture: "FAC-TEST", numeroFacture: "FAC-TEST", montantFacture: 500 }] });
    }
    return Response.json({ success: true, data: [] });
};
</script>`;

const scenario = `<!doctype html><meta charset="utf-8">
<iframe title="Mobile" width="390" height="800" src="/pages/connexion.html"></iframe>
<output>EN COURS</output>
<script>
window.appels = [];
const frame = document.querySelector("iframe");
const resultat = document.querySelector("output");
const attendre = async condition => {
    for (let i = 0; i < 100; i++) {
        if (condition()) return;
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error("Étape non atteinte : " + frame.contentWindow.location.pathname + " " + appels.join(", "));
};
const page = nom => frame.contentWindow.location.pathname.endsWith("/" + nom + ".html") &&
    frame.contentDocument.readyState === "complete";
const element = id => frame.contentDocument.getElementById(id);
(async () => {
    await attendre(() => page("connexion") && element("login-form"));
    const connecter = () => {
        element("email").value = "test@example.test";
        element("password").value = "mot-de-passe-fictif";
        element("login-form").requestSubmit();
    };
    connecter();
    await attendre(() => page("stock") && appels.includes("getStock"));
    if (frame.contentWindow.innerWidth !== 390) throw Error("Largeur mobile inattendue");
    const largeur = frame.contentDocument.documentElement.scrollWidth;
    if (largeur > 391) throw Error("Débordement horizontal : " + largeur);
    frame.contentWindow.location.assign("/pages/commandes.html");
    await attendre(() => page("stock"));
    if (appels.includes("getCommandesPage")) throw Error("Lecture de la page interdite");
    frame.contentWindow.location.assign("/pages/factures.html");
    await attendre(() => page("factures") && element("invoices-table-body")?.textContent.includes("FAC-TEST"));
    window.expirerSession = true;
    element("refresh-invoices-btn").click();
    await attendre(() => page("connexion") && element("alert-text")?.textContent.includes("a expiré"));
    window.expirerSession = false;
    connecter();
    await attendre(() => page("stock"));
    element("logout-button").click();
    await attendre(() => page("connexion") && appels.includes("logout"));
    if (localStorage.getItem("visibl_user")) throw Error("Session encore présente");
    return "NAVIGATEUR_OK";
})().catch(error => error.message).then(message => {
    resultat.textContent = message;
    void fetch("/resultat?message=" + encodeURIComponent(message));
});
</script>`;

async function executer() {
    const profil = mkdtempSync(path.join(os.tmpdir(), "grignotine-chrome-"));
    const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png" };
    let terminer;
    const resultatNavigateur = new Promise(resolve => { terminer = resolve; });
    let navigateur;
    let delai;
    const serveur = http.createServer((req, res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        if (url.pathname === "/resultat") {
            res.writeHead(204).end();
            terminer(url.searchParams.get("message"));
            return;
        }
        const route = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
        if (route === "/") {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end(scenario);
            return;
        }
        const fichier = path.resolve(root, "." + route);
        const extension = path.extname(fichier);
        if (!fichier.startsWith(root + path.sep) || !types[extension] || !existsSync(fichier)) {
            res.writeHead(404).end();
            return;
        }
        const headers = {
            "Content-Type": types[extension] + (extension === ".png" ? "" : "; charset=utf-8"),
            "Content-Security-Policy": "default-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'none'"
        };
        const contenu = readFileSync(fichier);
        res.writeHead(200, headers);
        res.end(extension === ".html"
            ? contenu.toString("utf8").replace(/<head\b[^>]*>/i, head => head + simulation)
            : contenu);
    });
    try {
        await new Promise((resolve, reject) => serveur.listen(0, "127.0.0.1", resolve).once("error", reject));
        navigateur = spawn(chrome, [
            ...(process.env.GRIGNOTINE_CHROMIUM_LOCAL_ONLY === "1" ? ["--no-sandbox"] : []),
            "--headless", "--disable-gpu", "--disable-background-networking", "--no-first-run",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
            "--user-data-dir=" + profil, "http://127.0.0.1:" + serveur.address().port
        ], { stdio: "ignore", windowsHide: true });
        const resultat = await Promise.race([
            resultatNavigateur,
            new Promise((_, reject) => {
                delai = setTimeout(() => reject(Error("Aucun résultat du navigateur après 20 secondes.")), 20000);
                navigateur.once("error", reject);
                navigateur.once("exit", code => { if (code) reject(Error("Arrêt du navigateur : " + code)); });
            })
        ]);
        assert.equal(resultat, "NAVIGATEUR_OK");
        console.log("Chromium : connexion, permissions, factures, expiration, largeur 390 px et déconnexion validées.");
    } finally {
        clearTimeout(delai);
        navigateur?.kill();
        serveur.close();
        rmSync(profil, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
    }
}

executer().catch(error => { console.error(error); process.exitCode = 1; });
