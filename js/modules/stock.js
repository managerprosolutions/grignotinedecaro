/* ===========================================================
   VISIBL ERP — Module Stock
   Nouvelle logique : physique / réservé / non vendable / vendable
=========================================================== */

let stockProduits = [];
let stockProduitsFiltres = [];
let pageStockActuelle = 1;
let taillePageStock = 10;
let boutiquesStock = [];
let stocksParBoutique = [];
let chargementStockNumero = 0;
const lecturesListeBoutiquesStock = new WeakMap();
const CLE_BOUTIQUE_STOCK = "visibl:stock:idBoutique";

document.addEventListener("DOMContentLoaded", () => {
    initialiserModuleStock();
});

function initialiserModuleStock() {
    if (typeof requireAuth === "function" && !requireAuth()) return;

    document.getElementById("refresh-stock-btn")
        ?.addEventListener("click", chargerStock);

    document.getElementById("stock-store-selector")?.addEventListener("change", event => {
        try { sessionStorage.setItem(CLE_BOUTIQUE_STOCK, event.target.value || ""); } catch (_) {}
        appliquerBoutiqueStockSelectionnee();
    });
    document.getElementById("manage-stores-btn")?.addEventListener("click", ouvrirGestionBoutiquesStock);
    document.getElementById("view-stock-movements-btn")?.addEventListener("click", event => {
        const id = document.getElementById("stock-store-selector")?.value || "";
        if (!id) return;
        event.currentTarget.href = `mouvement_stock.html?idBoutique=${encodeURIComponent(id)}`;
    });

    document.getElementById("stock-search-input")
        ?.addEventListener("input", appliquerFiltresStock);

    document.getElementById("header-stock-search-input")
        ?.addEventListener("input", event => {
            const champ = document.getElementById("stock-search-input");
            if (champ) champ.value = event.target.value;
            appliquerFiltresStock();
        });

    document.getElementById("header-stock-search-btn")
        ?.addEventListener("click", appliquerFiltresStock);

    document.getElementById("stock-status-filter")
        ?.addEventListener("change", appliquerFiltresStock);

    document.getElementById("reset-stock-filters")
        ?.addEventListener("click", () => {
            const a = document.getElementById("stock-search-input");
            const b = document.getElementById("header-stock-search-input");
            const c = document.getElementById("stock-status-filter");
            if (a) a.value = "";
            if (b) b.value = "";
            if (c) c.value = "";
            stockProduitsFiltres = [...stockProduits];
            pageStockActuelle = 1;
            afficherTableauStock();
        });

    document.getElementById("stock-page-size")
        ?.addEventListener("change", event => {
            taillePageStock = Math.max(1, Number(event.target.value) || 10);
            pageStockActuelle = 1;
            afficherTableauStock();
        });

    document.getElementById("export-stock-btn")
        ?.addEventListener("click", exporterStockExcel);

    document.getElementById("print-stock-btn")
        ?.addEventListener("click", () => window.print());

    chargerStock();
}

function chargerStock(...args) {
    return chargerEcranVisibl("Chargement des niveaux de stock…", () => chargerStockDonnees(...args));
}

async function chargerStockDonnees() {
    const tbody = document.getElementById("stock-table-body");
    if (!tbody) return;
    const numero = ++chargementStockNumero;

    tbody.innerHTML = `<tr><td colspan="10" class="table-message">Chargement du stock...</td></tr>`;

    try {
        if (typeof apiGet !== "function") {
            throw new Error("La fonction apiGet est indisponible.");
        }

        const [boutiquesResultat, resultat] = await Promise.all([
            lireDonneesBoutiquesVisibl("getBoutiques"),
            lireDonneesBoutiquesVisibl("getStockParBoutique")
        ]);
        if (numero !== chargementStockNumero) return;
        if (!boutiquesResultat?.success) throw new Error(boutiquesResultat?.message || "Impossible de charger les boutiques.");
        if (!resultat?.success) {
            throw new Error(resultat?.message || "Impossible de charger le stock par boutique.");
        }

        boutiquesStock = Array.isArray(boutiquesResultat.data) ? boutiquesResultat.data : [];
        stocksParBoutique = (Array.isArray(resultat.data) ? resultat.data : []).map(normaliserProduitStock).filter(p => p.idProduit && p.idBoutique);
        alimenterSelecteurBoutiquesStock();
        appliquerBoutiqueStockSelectionnee(false);
    } catch (error) {
        if (numero !== chargementStockNumero) return;
        console.error("Erreur chargement stock :", error);
        tbody.innerHTML = `<tr><td colspan="10" class="error-row">${echapperHTMLStock(error.message || "Impossible de charger le stock.")}</td></tr>`;
    }
}

function normaliserProduitStock(produit) {
    return {
        idProduit: String(produit?.idProduit || "").trim(),
        reference: String(produit?.reference || produit?.idProduit || "").trim(),
        produit: String(produit?.produit || produit?.designation || produit?.idProduit || "").trim(),
        stockPhysique: entierStock(produit?.stockPhysique),
        stockReserve: entierStock(produit?.stockReserve),
        stockNonVendable: entierStock(produit?.stockNonVendable),
        stockVendable: entierStock(
            produit?.stockVendable !== undefined
                ? produit.stockVendable
                : produit?.stockDisponible
        ),
        stockDisponible: entierStock(produit?.stockDisponible),
        seuilAlerte: Math.max(0, entierStock(produit?.seuilAlerte)),
        etat: String(produit?.etat || "normal").trim().toLowerCase(),
        derniereOperation: String(produit?.derniereOperation || "Aucun mouvement").trim(),
        derniereMiseAJour: String(produit?.derniereMiseAJour || "—").trim(),
        idBoutique: String(produit?.idBoutique || "").trim(),
        boutique: String(produit?.boutique || "").trim()
    };
}

function alimenterSelecteurBoutiquesStock() {
    const select = document.getElementById("stock-store-selector");
    if (!select) return;
    let saved = "";
    try { saved = sessionStorage.getItem(CLE_BOUTIQUE_STOCK) || ""; } catch (_) {}
    const current = select.value || saved;
    select.innerHTML = '<option value="">Toutes les boutiques</option>' + boutiquesStock.map(b =>
        `<option value="${echapperHTMLStock(b.idBoutique)}">${echapperHTMLStock(b.nom)}${b.active ? "" : " (inactive)"}</option>`
    ).join("");
    if (current && boutiquesStock.some(b => String(b.idBoutique) === current)) select.value = current;
    else select.value = "";
}

function appliquerBoutiqueStockSelectionnee(reappliquerFiltres = true) {
    const selected = document.getElementById("stock-store-selector")?.value || "";
    if (selected) {
        stockProduits = stocksParBoutique.filter(p => p.idBoutique === selected);
    } else {
        const groupes = new Map();
        stocksParBoutique.forEach(p => {
            if (!groupes.has(p.idProduit)) groupes.set(p.idProduit, {...p});
            else {
                const g = groupes.get(p.idProduit);
                ["stockPhysique","stockReserve","stockNonVendable","stockVendable"].forEach(k => g[k] += p[k]);
                g.stockDisponible = g.stockVendable;
            }
        });
        stockProduits = Array.from(groupes.values());
    }
    stockProduitsFiltres = [...stockProduits];
    pageStockActuelle = 1;
    mettreAJourKpiStock();
    if (reappliquerFiltres) appliquerFiltresStock(); else afficherTableauStock();
    mettreAJourAlertesStock();
}

function contenuBoutonBoutiqueStock(libelle, chargement) {
    return `<span class="multiboutique-button-content">
        <span class="multiboutique-button-label">${libelle}</span>
        <span class="multiboutique-button-progress">
            <span class="multiboutique-button-spinner" aria-hidden="true"></span>
            <span>${chargement}</span>
        </span>
    </span>`;
}

function definirChargementBoutonBoutiqueStock(bouton, chargement) {
    bouton.disabled = chargement;
    if (chargement) bouton.setAttribute("aria-busy", "true");
    else bouton.removeAttribute("aria-busy");
}

function ouvrirGestionBoutiquesStock() {
    let modal = document.getElementById("multiboutique-manage-modal");
    if (!modal) {
        modal = document.createElement("dialog");
        modal.id = "multiboutique-manage-modal";
        modal.setAttribute("aria-labelledby", "multiboutique-manage-title");
        modal.setAttribute("aria-describedby", "multiboutique-manage-description");
        modal.innerHTML = `
            <section class="multiboutique-manage-panel">
                <header class="multiboutique-manage-header">
                    <div>
                        <h2 id="multiboutique-manage-title">Gérer les boutiques</h2>
                        <p id="multiboutique-manage-description">Les boutiques avec stock ou opérations actives ne peuvent pas être désactivées.</p>
                    </div>
                    <button type="button" class="multiboutique-manage-close" data-store-close aria-label="Fermer" autofocus>×</button>
                </header>
                <div class="multiboutique-manage-body">
                    <form id="multiboutique-create-form" class="multiboutique-create-form">
                        <label for="multiboutique-new-name">Nouvelle boutique</label>
                        <input id="multiboutique-new-name" maxlength="100" required>
                        <button type="submit" class="btn-primary multiboutique-loading-button">${contenuBoutonBoutiqueStock("Créer", "Création…")}</button>
                    </form>
                    <p id="multiboutique-manage-message" role="status" aria-live="polite"></p>
                    <h3 id="multiboutique-list-title">Boutiques</h3>
                    <p class="multiboutique-manage-loading" role="status" hidden>
                        <span class="multiboutique-button-spinner" aria-hidden="true"></span>
                        Chargement des boutiques…
                    </p>
                    <p id="multiboutique-list-status" role="status"></p>
                    <ul id="multiboutique-manage-list" aria-labelledby="multiboutique-list-title"></ul>
                </div>
            </section>`;
        document.body.appendChild(modal);
        modal.addEventListener("close", () => modal.remove(), { once: true });
        modal.addEventListener("click", e => {
            if (e.target === modal || e.target.closest("[data-store-close]")) modal.close();
        });
        modal.querySelector("#multiboutique-create-form")?.addEventListener("submit", async e => {
            e.preventDefault();
            const bouton = e.currentTarget.querySelector("button[type=submit]");
            if (bouton.disabled) return;
            const field = modal.querySelector("#multiboutique-new-name");
            const message = modal.querySelector("#multiboutique-manage-message");
            delete message.dataset.type;
            message.textContent = "";
            definirChargementBoutonBoutiqueStock(bouton, true);
            field.readOnly = true;
            try {
                const result = await apiPost("creerBoutique", {nom:field.value.trim()});
                if (!result?.success) throw new Error(result?.message || "Création impossible.");
                field.value = "";
                message.textContent = result.message || "Boutique créée.";
                invaliderDonneesBoutiquesVisibl();
                await Promise.all([chargerStockDonnees(), actualiserListeBoutiquesGestion(modal)]);
            } catch (error) {
                message.textContent = error.message || "Création impossible.";
            } finally {
                field.readOnly = false;
                definirChargementBoutonBoutiqueStock(bouton, false);
            }
        });
        modal.showModal();
    }
    actualiserListeBoutiquesGestion(modal, true);
}

async function actualiserListeBoutiquesGestion(modal, reutiliser = false) {
    const list = modal.querySelector("#multiboutique-manage-list");
    const status = modal.querySelector("#multiboutique-list-status");
    const loader = modal.querySelector(".multiboutique-manage-loading");
    const lecture = {};
    lecturesListeBoutiquesStock.set(modal, lecture);
    loader.hidden = false;
    status.textContent = "";
    let result;
    try {
        result = await lireDonneesBoutiquesVisibl("getBoutiques", "", reutiliser);
        if (lecturesListeBoutiquesStock.get(modal) !== lecture || !modal.open) return false;
        if (!result?.success) throw new Error(result?.message || "Chargement impossible.");
    } catch (error) {
        if (lecturesListeBoutiquesStock.get(modal) === lecture && modal.open) {
            status.textContent = error.message || "Chargement impossible.";
        }
        return false;
    } finally {
        if (lecturesListeBoutiquesStock.get(modal) === lecture) loader.hidden = true;
    }
    boutiquesStock = Array.isArray(result.data) ? result.data : [];
    alimenterSelecteurBoutiquesStock();
    status.textContent = boutiquesStock.length ? "" : "Aucune boutique.";
    list.innerHTML = boutiquesStock.map(b => `
        <li class="multiboutique-store-row">
            <div class="multiboutique-store-details">
                <strong>${echapperHTMLStock(b.nom)}</strong>
                <small class="multiboutique-store-status" data-active="${b.active ? "true" : "false"}">${b.active ? "Active" : "Inactive"}</small>
            </div>
            <div class="multiboutique-store-actions">
                <button type="button" data-rename-store="${echapperHTMLStock(b.idBoutique)}">Renommer</button>
                <button type="button" data-toggle-store="${echapperHTMLStock(b.idBoutique)}">${b.active ? "Désactiver" : "Réactiver"}</button>
            </div>
        </li>`).join("");
    list.querySelectorAll("[data-rename-store], [data-toggle-store]").forEach(button => button.addEventListener("click", () => {
        const renommer = button.hasAttribute("data-rename-store");
        const id = renommer ? button.dataset.renameStore : button.dataset.toggleStore;
        const boutique = boutiquesStock.find(b => String(b.idBoutique) === id);
        if (boutique) ouvrirActionBoutiqueStock(modal, button, boutique, renommer);
    }));
    return true;
}

function ouvrirActionBoutiqueStock(modal, bouton, boutique, renommer) {
    const ancienFormulaire = modal.querySelector(".multiboutique-store-editor");
    if (ancienFormulaire?.getAttribute("aria-busy") === "true") return;
    ancienFormulaire?.remove();

    const message = modal.querySelector("#multiboutique-manage-message");
    message.textContent = "";
    const activer = !boutique.active;
    const verbe = activer ? "Réactiver" : "Désactiver";
    const formulaire = document.createElement("form");
    formulaire.className = "multiboutique-store-editor";
    formulaire.setAttribute("aria-labelledby", "multiboutique-action-title");
    formulaire.innerHTML = `
        <h4 id="multiboutique-action-title"></h4>
        ${renommer ? '<label for="multiboutique-edit-name">Nom de la boutique</label><input id="multiboutique-edit-name" type="text" maxlength="100" required>' : ""}
        <p class="multiboutique-action-error" role="alert"></p>
        <div class="multiboutique-editor-actions">
            <button type="button" class="btn-secondary" data-cancel-store-action>Annuler</button>
            <button type="submit" class="btn-primary multiboutique-loading-button">${contenuBoutonBoutiqueStock(
                renommer ? "Enregistrer" : verbe,
                renommer ? "Renommage…" : activer ? "Réactivation…" : "Désactivation…"
            )}</button>
        </div>`;
    formulaire.querySelector("h4").textContent = renommer
        ? "Renommer la boutique"
        : `${verbe} « ${boutique.nom} » ?`;
    const champ = formulaire.querySelector("input");
    const annuler = formulaire.querySelector("[data-cancel-store-action]");
    const envoyer = formulaire.querySelector("button[type=submit]");
    const erreur = formulaire.querySelector("[role=alert]");
    const ligne = bouton.closest(".multiboutique-store-row");
    ligne.appendChild(formulaire);
    if (champ) {
        champ.value = boutique.nom;
        champ.focus();
        champ.select();
    } else {
        annuler.focus();
    }
    annuler.addEventListener("click", () => {
        formulaire.remove();
        bouton.focus();
    });

    formulaire.addEventListener("submit", async event => {
        event.preventDefault();
        if (envoyer.disabled) return;
        const nom = champ?.value.trim();
        erreur.textContent = "";
        if (renommer && !nom) {
            erreur.textContent = "Saisissez un nom de boutique.";
            champ.focus();
            return;
        }
        formulaire.setAttribute("aria-busy", "true");
        definirChargementBoutonBoutiqueStock(envoyer, true);
        annuler.disabled = true;
        if (champ) champ.readOnly = true;
        const actions = modal.querySelectorAll("[data-rename-store], [data-toggle-store]");
        actions.forEach(action => { action.disabled = true; });
        try {
            const response = await apiPost(
                renommer ? "renommerBoutique" : "changerStatutBoutique",
                renommer ? { idBoutique: boutique.idBoutique, nom } : { idBoutique: boutique.idBoutique, active: activer }
            );
            if (!response?.success) throw new Error(response?.message || "La modification de la boutique a échoué.");
            invaliderDonneesBoutiquesVisibl();
            if (renommer) {
                boutique.nom = nom;
                ligne.querySelector("strong").textContent = nom;
            } else {
                boutique.active = activer;
                const statut = ligne.querySelector(".multiboutique-store-status");
                statut.dataset.active = String(activer);
                statut.textContent = activer ? "Active" : "Inactive";
                bouton.textContent = activer ? "Désactiver" : "Réactiver";
            }
            alimenterSelecteurBoutiquesStock();
            formulaire.remove();
            message.dataset.type = "success";
            message.textContent = response.message || (renommer ? "Boutique renommée." : activer ? "Boutique réactivée." : "Boutique désactivée.");
            await actualiserListeBoutiquesGestion(modal);
            message.tabIndex = -1;
            message.focus();
        } catch (error) {
            erreur.textContent = error.message || "Impossible de joindre le serveur. Réessayez.";
        } finally {
            formulaire.removeAttribute("aria-busy");
            definirChargementBoutonBoutiqueStock(envoyer, false);
            annuler.disabled = false;
            if (champ) champ.readOnly = false;
            actions.forEach(action => { action.disabled = false; });
        }
    });
}

function normaliserRechercheStock(valeur) {
    return String(valeur).normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
}

function appliquerFiltresStock() {
    const recherche = normaliserRechercheStock(
        document.getElementById("stock-search-input")?.value ||
        document.getElementById("header-stock-search-input")?.value || ""
    );

    const etat = String(
        document.getElementById("stock-status-filter")?.value || ""
    ).trim().toLowerCase();

    stockProduitsFiltres = stockProduits.filter(produit => {
        const texte = normaliserRechercheStock([produit.reference, produit.produit, produit.idProduit].join(" "));
        return (!recherche || texte.includes(recherche)) &&
               (!etat || produit.etat === etat);
    });

    pageStockActuelle = 1;
    afficherTableauStock();
}

function afficherTableauStock() {
    const tbody = document.getElementById("stock-table-body");
    if (!tbody) return;

    const totalPages = Math.max(1, Math.ceil(stockProduitsFiltres.length / taillePageStock));
    if (pageStockActuelle > totalPages) pageStockActuelle = totalPages;

    const debut = (pageStockActuelle - 1) * taillePageStock;
    const produits = stockProduitsFiltres.slice(debut, debut + taillePageStock);

    if (!produits.length) {
        tbody.innerHTML = `<tr><td colspan="10" class="empty-table-message">Aucun produit trouvé.</td></tr>`;
    } else {
        tbody.innerHTML = produits.map(produit => `
            <tr class="${produit.etat === "rupture" ? "stock-row-rupture" : produit.etat === "faible" ? "stock-row-faible" : ""}" data-stock-id="${echapperHTMLStock(produit.idProduit)}">
                <td>${echapperHTMLStock(produit.reference)}</td>
                <td>${echapperHTMLStock(produit.produit)}</td>
                <td><strong>${formatQ(produit.stockPhysique)}</strong></td>
                <td>${formatQ(produit.stockReserve)}</td>
                <td>${formatQ(produit.stockNonVendable)}</td>
                <td><strong>${formatQ(produit.stockVendable)}</strong></td>
                <td>${formatQ(produit.seuilAlerte)}</td>
                <td>${creerBadgeEtatStock(produit.etat)}</td>
                <td>${echapperHTMLStock(produit.derniereOperation)}</td>
                <td>${echapperHTMLStock(produit.derniereMiseAJour)}</td>
            </tr>
        `).join("");
    }

    mettreAJourCompteurStock();
    afficherPaginationStock();
}

function mettreAJourKpiStock() {
    const somme = cle => stockProduits.reduce((total, p) => total + entierStock(p[cle]), 0);
    definirTexteStock("kpi-stock-physique", formatQ(somme("stockPhysique")));
    definirTexteStock("kpi-stock-reserve", formatQ(somme("stockReserve")));
    definirTexteStock("kpi-stock-non-vendable", formatQ(somme("stockNonVendable")));
    definirTexteStock("kpi-stock-vendable", formatQ(somme("stockVendable")));
}

function mettreAJourCompteurStock() {
    definirTexteStock("filtered-stock-count", stockProduitsFiltres.length);
    definirTexteStock("stock-pagination-summary", `${stockProduitsFiltres.length} produit(s)`);
}

function afficherPaginationStock() {
    const conteneur = document.getElementById("stock-pagination-controls");
    if (!conteneur) return;

    const totalPages = Math.max(1, Math.ceil(stockProduitsFiltres.length / taillePageStock));
    let html = `<button type="button" data-stock-page="${pageStockActuelle - 1}" ${pageStockActuelle <= 1 ? "disabled" : ""}>‹</button>`;

    for (let p = 1; p <= totalPages; p++) {
        html += `<button type="button" data-stock-page="${p}" ${p === pageStockActuelle ? 'class="active"' : ""}>${p}</button>`;
    }

    html += `<button type="button" data-stock-page="${pageStockActuelle + 1}" ${pageStockActuelle >= totalPages ? "disabled" : ""}>›</button>`;
    conteneur.innerHTML = html;

    conteneur.querySelectorAll("[data-stock-page]").forEach(btn => {
        btn.addEventListener("click", () => {
            const cible = Number(btn.dataset.stockPage);
            if (cible >= 1 && cible <= totalPages) {
                pageStockActuelle = cible;
                afficherTableauStock();
            }
        });
    });
}


async function exporterStockExcel() {
    const lignes = stockProduitsFiltres.length ? stockProduitsFiltres : stockProduits;
    if (!lignes.length) {
        afficherMessageStock("Aucune donnée de stock à exporter.");
        return;
    }

    const donnees = lignes.map(p => ({
        "Référence": p.reference,
        "Produit": p.produit,
        "Stock physique": p.stockPhysique,
        "Stock réservé": p.stockReserve,
        "Stock non vendable": p.stockNonVendable,
        "Stock vendable": p.stockVendable,
        "Seuil d'alerte": p.seuilAlerte,
        "État": p.etat,
        "Dernière opération": p.derniereOperation,
        "Dernière mise à jour": p.derniereMiseAJour
    }));

    await chargerBibliothequeExport("excel");
    if (window.XLSX?.utils) {
        const feuille = XLSX.utils.json_to_sheet(donnees);
        const classeur = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(classeur, feuille, "Stock");
        XLSX.writeFile(classeur, `stock_${new Date().toISOString().slice(0,10)}.xlsx`);
        return;
    }

    telechargerCsvStock(donnees, `stock_${new Date().toISOString().slice(0,10)}.csv`);
}

function telechargerCsvStock(donnees, nomFichier) {
    const colonnes = Object.keys(donnees[0] || {});
    const cellule = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const contenu = [
        colonnes.map(cellule).join(";"),
        ...donnees.map(ligne => colonnes.map(c => cellule(ligne[c])).join(";"))
    ].join("\\n");
    const blob = new Blob(["\\ufeff" + contenu], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = nomFichier;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
}

function afficherMessageStock(message) {
    if (typeof showToast === "function") return showToast(message);
    if (typeof afficherToast === "function") return afficherToast(message);
    alert(message);
}

function creerBadgeEtatStock(etat) {
    const e = String(etat || "").toLowerCase();
    const libelle = e === "rupture" ? "Rupture" : e === "faible" ? "Faible" : "Normal";
    return `<span class="status-badge status-${echapperHTMLStock(e || "normal")}">${libelle}</span>`;
}

function definirTexteStock(id, valeur) {
    const el = document.getElementById(id);
    if (el) el.textContent = String(valeur ?? "");
}

function entierStock(v) {
    const n = Number(String(v ?? "0").replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(n) ? Math.trunc(n) : 0;
}

function formatQ(v) {
    return new Intl.NumberFormat("fr-FR").format(entierStock(v));
}

function echapperHTMLStock(v) {
    return String(v ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}



/* ===== Harmonisation Ventes + alertes intelligentes Stock ===== */
document.addEventListener("DOMContentLoaded",()=>{initialiserHeaderStockHarmonise();initialiserToolbarStockHarmonisee();});
function initialiserHeaderStockHarmonise(){const q=(s,r=document)=>r.querySelector(s),search=q(".header .search-container"),mobile=q("#mobile-search-btn"),btn=q("#notification-button"),panel=q("#notification-panel");const cs=()=>search?.classList.remove("active"),cn=()=>{if(panel)panel.hidden=true;btn?.setAttribute("aria-expanded","false")};mobile?.addEventListener("click",e=>{e.stopPropagation();const o=!search?.classList.contains("active");cn();search?.classList.toggle("active",o);if(o)setTimeout(()=>q("input",search)?.focus(),40)},true);btn?.addEventListener("click",e=>{e.stopPropagation();const o=!!panel?.hidden;cs();if(panel)panel.hidden=!o;btn.setAttribute("aria-expanded",String(o))},true);document.addEventListener("click",e=>{if(!e.target.closest(".header .search-box")&&!e.target.closest(".header .notification-menu")){cs();cn()}});const h=q("#header-stock-search-input"),l=q("#stock-search-input");if(l){l.closest(".sales-search")?.setAttribute("hidden","");const sync=()=>{l.value=h?.value||"";appliquerFiltresStock()};h?.addEventListener("input",sync);q("#header-stock-search-btn")?.addEventListener("click",sync)}}
function initialiserToolbarStockHarmonisee(){
    const t=document.getElementById("stock-actions-trigger");
    const m=document.getElementById("stock-actions-dropdown");
    const fermer=()=>{if(m)m.hidden=true;t?.setAttribute("aria-expanded","false")};
    t?.addEventListener("click",e=>{
        e.stopPropagation();
        const o=!!m?.hidden;
        if(m)m.hidden=!o;
        t.setAttribute("aria-expanded",String(o));
    });
    document.addEventListener("click",e=>{
        if(!e.target.closest(".stock-actions-menu"))fermer();
    });
}
function mettreAJourAlertesStock(){const p=document.getElementById("notification-panel"),b=document.querySelector(".notification-badge");if(!p)return;p.querySelectorAll("[data-stock-alert]").forEach(x=>x.remove());const critiques=stockProduits.filter(x=>x.etat==="rupture"||x.etat==="faible"||x.stockVendable<=x.seuilAlerte).map(x=>({...x,etat:x.stockVendable<=0?"rupture":(x.etat==="rupture"?"rupture":"faible")})).sort((a,c)=>(a.etat==="rupture"?0:1)-(c.etat==="rupture"?0:1));const old=lireEtatsAlertesStock(),now={};let son=false;critiques.forEach(x=>{now[x.idProduit]=x.etat;if(old[x.idProduit]&&old[x.idProduit]!==x.etat&&x.etat==="rupture")son=true;const d=document.createElement("div");d.className="notification-item stock-notification "+(x.etat==="rupture"?"stock-notification-critical":"stock-notification-warning");d.dataset.stockAlert=x.idProduit;d.innerHTML=`<span class="notification-item-icon">${x.etat==="rupture"?"⛔":"⚠️"}</span><div><strong>${x.etat==="rupture"?"Rupture de stock":"Stock faible"}</strong><p>${echapperHTMLStock(x.produit)} : ${formatQ(x.stockVendable)} unité(s) vendable(s), seuil ${formatQ(x.seuilAlerte)}.</p><small>Stock • maintenant</small></div>`;p.appendChild(d)});enregistrerEtatsAlertesStock(now);const total=p.querySelectorAll(".notification-item").length,empty=p.querySelector(".notification-empty-state");if(empty)empty.hidden=total>0;if(b){b.textContent=String(total);b.hidden=total===0}if(son)jouerAlerteSonoreStock()}
function lireEtatsAlertesStock(){try{return JSON.parse(localStorage.getItem("visibl_stock_alert_states")||"{}")||{}}catch(_){return {}}}
function enregistrerEtatsAlertesStock(v){try{localStorage.setItem("visibl_stock_alert_states",JSON.stringify(v||{}))}catch(_){}}
function jouerAlerteSonoreStock(){try{const A=window.AudioContext||window.webkitAudioContext;if(!A)return;const c=new A(),o=c.createOscillator(),g=c.createGain();o.frequency.value=720;g.gain.setValueAtTime(.0001,c.currentTime);g.gain.exponentialRampToValueAtTime(.12,c.currentTime+.02);g.gain.exponentialRampToValueAtTime(.0001,c.currentTime+.22);o.connect(g);g.connect(c.destination);o.start();o.stop(c.currentTime+.24);o.onended=()=>c.close()}catch(_){}}
