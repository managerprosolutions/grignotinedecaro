/* ===========================================================
   VISIBL ERP — Module Mouvements de stock
   Historique + ajustements manuels + états vendable/non vendable
=========================================================== */

let mouvementsStock = [];
let mouvementsStockFiltres = [];
let stockReference = [];
let pageMouvement = 1;
let taillePageMouvement = 10;
let boutiquesMouvement = [];
let idBoutiqueMouvement = "";
let stockParBoutiqueMouvement = [];
const CLE_BOUTIQUE_MOUVEMENT = "visibl:stock:idBoutique";

document.addEventListener("DOMContentLoaded", () => {
    const modal = document.getElementById("manual-adjustment-modal");
    if (modal) {
        modal.hidden = true;
        modal.setAttribute("aria-hidden", "true");
    }
    document.body.classList.remove("modal-open");

    initialiserMouvementsStock();
});

function initialiserMouvementsStock() {
    if (typeof requireAuth === "function" && !requireAuth()) return;

    const requested = new URLSearchParams(location.search).get("idBoutique") || "";
    try { idBoutiqueMouvement = requested || sessionStorage.getItem(CLE_BOUTIQUE_MOUVEMENT) || ""; } catch (_) { idBoutiqueMouvement = requested; }
    document.getElementById("movement-store-selector")?.addEventListener("change", event => {
        idBoutiqueMouvement = event.target.value || "";
        try { sessionStorage.setItem(CLE_BOUTIQUE_MOUVEMENT, idBoutiqueMouvement); } catch (_) {}
        chargerMouvementsStock();
    });
    document.getElementById("create-store-transfer-btn")?.addEventListener("click", ouvrirTransfertBoutiques);
    document.getElementById("create-store-transfer-menu-btn")?.addEventListener("click", ouvrirTransfertBoutiques);

    document.getElementById("refresh-stock-movements-btn")
        ?.addEventListener("click", chargerMouvementsStock);

    ["header-stock-movements-search-input","stock-movement-type-filter","stock-movement-date-from"]
        .forEach(id => document.getElementById(id)?.addEventListener("input", appliquerFiltresMouvements));
    document.getElementById("header-stock-movements-search-btn")
        ?.addEventListener("click", appliquerFiltresMouvements);

    document.getElementById("reset-stock-movements-filters")
        ?.addEventListener("click", reinitialiserFiltresMouvements);

    document.getElementById("stock-movements-page-size")
        ?.addEventListener("change", e => {
            taillePageMouvement = Math.max(1, Number(e.target.value) || 10);
            pageMouvement = 1;
            afficherMouvements();
        });

    document.getElementById("new-stock-movement-btn")
        ?.addEventListener("click", ouvrirAjustementManuel);

    document.getElementById("export-stock-movements-btn")
        ?.addEventListener("click", exporterMouvementsExcel);

    document.getElementById("print-stock-movements-btn")
        ?.addEventListener("click", () => window.print());

    document.getElementById("close-manual-adjustment-modal")
        ?.addEventListener("click", fermerAjustementManuel);
    document.getElementById("cancel-manual-adjustment-btn")
        ?.addEventListener("click", fermerAjustementManuel);

    document.getElementById("manual-adjustment-form")
        ?.addEventListener("submit", enregistrerAjustementManuel);

    document.getElementById("manual-adjustment-product")
        ?.addEventListener("change", recalculerAjustement);
    document.getElementById("manual-adjustment-type")
        ?.addEventListener("change", recalculerAjustement);
    document.getElementById("manual-adjustment-quantity")
        ?.addEventListener("input", recalculerAjustement);
    ["manual-adjustment-store","manual-adjustment-product","manual-adjustment-type","manual-adjustment-quantity","manual-adjustment-comment"].forEach(id => document.getElementById(id)?.addEventListener("input", () => { const form = document.getElementById("manual-adjustment-form"); if (form) delete form.dataset.idempotencyKey; }));
    document.getElementById("manual-adjustment-store")?.addEventListener("change", () => { alimenterProduitsAjustement(); recalculerAjustement(); });

    chargerMouvementsStock();
}

function chargerMouvementsStock(...args) {
    return chargerEcranVisibl("Chargement des mouvements de stock…", () => chargerMouvementsStockDonnees(...args));
}

async function chargerMouvementsStockDonnees() {
    const tbody = document.getElementById("stock-movements-table-body");
    if (tbody) tbody.innerHTML = `<tr><td colspan="12" class="table-message">Chargement des mouvements...</td></tr>`;

    try {
        const [resStores, resMvt, resStock] = await Promise.all([
            lireDonneesBoutiquesVisibl("getBoutiques"),
            apiGet("getMouvementsStockParBoutique", idBoutiqueMouvement ? {idBoutique:idBoutiqueMouvement} : {}),
            lireDonneesBoutiquesVisibl("getStockParBoutique", idBoutiqueMouvement)
        ]);

        if (!resStores?.success) throw new Error(resStores?.message || "Impossible de charger les boutiques.");
        if (!resMvt?.success) throw new Error(resMvt?.message || "Impossible de charger les mouvements.");

        boutiquesMouvement = Array.isArray(resStores.data) ? resStores.data : [];
        alimenterSelecteurBoutiquesMouvement();
        mouvementsStock = Array.isArray(resMvt.data) ? resMvt.data : [];
        mouvementsStockFiltres = [...mouvementsStock];
        stockParBoutiqueMouvement = resStock?.success && Array.isArray(resStock.data) ? resStock.data : [];
        stockReference = idBoutiqueMouvement ? stockParBoutiqueMouvement : agregerStockToutesBoutiquesMouvement(stockParBoutiqueMouvement);

        alimenterSelecteurBoutiqueAjustement();
        alimenterProduitsAjustement();
        mettreAJourKpiMouvements(resMvt.meta || {});
        pageMouvement = 1;
        afficherMouvements();
    } catch (error) {
        console.error(error);
        if (tbody) tbody.innerHTML = `<tr><td colspan="12" class="error-row">${echapper(error.message)}</td></tr>`;
    }
}

function alimenterSelecteurBoutiquesMouvement() {
    const select = document.getElementById("movement-store-selector");
    if (!select) return;
    select.innerHTML = '<option value="">Toutes les boutiques</option>' + boutiquesMouvement.map(b =>
        `<option value="${echapper(b.idBoutique)}">${echapper(b.nom)}${b.active ? "" : " (inactive)"}</option>`
    ).join("");
    select.value = boutiquesMouvement.some(b => b.idBoutique === idBoutiqueMouvement) ? idBoutiqueMouvement : "";
}

function alimenterSelecteurBoutiqueAjustement() {
    const select = document.getElementById("manual-adjustment-store");
    if (!select) return;
    const previous = select.value || idBoutiqueMouvement;
    select.innerHTML = '<option value="">Sélectionner une boutique active</option>' + boutiquesMouvement.filter(b => b.active).map(b =>
        `<option value="${echapper(b.idBoutique)}">${echapper(b.nom)}</option>`
    ).join("");
    select.value = boutiquesMouvement.some(b => b.idBoutique === previous && b.active) ? previous : "";
}

function agregerStockToutesBoutiquesMouvement(rows) {
    const groupes = new Map();
    (rows || []).forEach(p => {
        if (!groupes.has(p.idProduit)) groupes.set(p.idProduit, {...p});
        else {
            const g = groupes.get(p.idProduit);
            ["stockPhysique","stockReserve","stockNonVendable","stockVendable"].forEach(k => g[k] = Number(g[k] || 0) + Number(p[k] || 0));
            g.stockDisponible = g.stockVendable;
        }
    });
    return Array.from(groupes.values());
}

async function ouvrirTransfertBoutiques() {
    if (document.getElementById("store-transfer-modal")) return;
    let modal;
    try {
        modal = document.createElement("dialog");
        modal.id = "store-transfer-modal";
        modal.setAttribute("aria-labelledby", "store-transfer-title");
        modal.setAttribute("aria-describedby", "store-transfer-description");
        modal.innerHTML = `
            <header class="store-transfer-header">
                <div>
                    <h2 id="store-transfer-title">Transfert entre boutiques</h2>
                    <p id="store-transfer-description">Le transfert est enregistré comme une transaction liée et ne change pas le stock global.</p>
                </div>
                <button type="button" class="store-transfer-close" data-transfer-close aria-label="Fermer" autofocus>×</button>
            </header>
            <form id="store-transfer-form">
                <fieldset class="store-transfer-fields">
                    <div class="multiboutique-transfer-route">
                        <label>Source<select name="source" required disabled><option>Chargement…</option></select></label>
                        <label>Destination<select name="destination" required disabled><option>Chargement…</option></select></label>
                    </div>
                    <h3>Produits à transférer</h3>
                    <p class="store-transfer-loading" role="status">
                        <span class="manual-adjustment-spinner" aria-hidden="true"></span>
                        <span>Chargement des boutiques et du stock…</span>
                    </p>
                    <div id="store-transfer-lines"></div>
                    <button type="button" class="btn-secondary" id="store-transfer-add-line" disabled>Ajouter un produit</button>
                    <label class="multiboutique-observation">Motif / observation<textarea name="commentaire" maxlength="500"></textarea></label>
                </fieldset>
                <footer class="store-transfer-footer">
                    <p id="store-transfer-message" role="status" aria-live="polite"></p>
                    <div class="store-transfer-actions">
                        <button type="button" class="btn-secondary" data-transfer-close>Annuler</button>
                        <button type="submit" class="btn-primary store-transfer-submit" disabled>
                            <span class="store-transfer-submit-label">Valider le transfert</span>
                            <span class="store-transfer-submit-progress">
                                <span class="manual-adjustment-spinner" aria-hidden="true"></span>
                                Transfert en cours…
                            </span>
                        </button>
                    </div>
                </footer>
            </form>`;
        document.body.appendChild(modal);
        const form = modal.querySelector("#store-transfer-form");
        const button = form.querySelector('button[type="submit"]');
        const fields = form.querySelector("fieldset");
        const closeButtons = modal.querySelectorAll("[data-transfer-close]");
        let transfertEnCours = false;
        const close = () => { if (!transfertEnCours) modal.close(); };
        closeButtons.forEach(b => b.addEventListener("click", close));
        modal.addEventListener("click", e => { if (e.target === modal) close(); });
        modal.addEventListener("cancel", e => { if (transfertEnCours) e.preventDefault(); });
        modal.addEventListener("close", () => modal.remove(), { once: true });
        const { source, destination } = form.elements;
        const lines = modal.querySelector("#store-transfer-lines");
        const loader = modal.querySelector(".store-transfer-loading");
        const ajout = modal.querySelector("#store-transfer-add-line");
        const message = modal.querySelector("#store-transfer-message");
        modal.showModal();

        const [stores, stocks] = await Promise.all([
            lireDonneesBoutiquesVisibl("getBoutiques", "", true).then(response => {
                if (!response?.success) throw new Error(response?.message || "Impossible de charger les boutiques.");
                const actives = (response.data || []).filter(b => b.active);
                if (actives.length < 2) throw new Error("Il faut au moins deux boutiques actives pour effectuer un transfert.");
                if (modal.open && !loader.hidden) {
                    const options = actives.map(b => `<option value="${echapper(b.idBoutique)}">${echapper(b.nom)}</option>`).join("");
                    source.innerHTML = destination.innerHTML = options;
                    if (actives.some(b => b.idBoutique === idBoutiqueMouvement)) source.value = idBoutiqueMouvement;
                    destination.value = actives.find(b => b.idBoutique !== source.value).idBoutique;
                    source.disabled = destination.disabled = false;
                    loader.lastElementChild.textContent = "Chargement du stock…";
                }
                return actives;
            }),
            lireDonneesBoutiquesVisibl("getStockParBoutique", "", true).then(response => {
                if (!response?.success) throw new Error(response?.message || "Le stock par boutique n'est pas encore disponible.");
                return response.data || [];
            })
        ]);
        if (!modal.open) return;
        loader.hidden = true;
        ajout.disabled = button.disabled = false;
        const remplirProduits = select => {
            const store = source.value;
            select.innerHTML = '<option value="">Choisir un produit</option>' + stocks.filter(p => p.idBoutique === store && Number(p.stockVendable) > 0).map(p=>`<option value="${echapper(p.idProduit)}" data-stock="${Number(p.stockVendable)||0}">${echapper(p.produit || p.idProduit)} — disponible ${formatQ(p.stockVendable)}</option>`).join("");
        };
        const ajouterLigne = () => {
            const row = document.createElement("div");
            row.className = "multiboutique-transfer-line";
            row.innerHTML = `<label>Produit<select required></select></label>
                <label>Quantité<input type="number" min="1" step="1" required></label>
                <button type="button" aria-label="Retirer la ligne">×</button>`;
            remplirProduits(row.querySelector("select"));
            row.querySelector("button").addEventListener("click", () => row.remove());
            lines.appendChild(row);
        };
        ajout.addEventListener("click", ajouterLigne);
        source.addEventListener("change", () => lines.querySelectorAll("select").forEach(remplirProduits));
        destination.addEventListener("change", () => { if (destination.value === source.value) destination.value = stores.find(s=>s.idBoutique!==source.value)?.idBoutique || ""; });
        ajouterLigne();
        form.addEventListener("submit", async event => {
            event.preventDefault();
            if (button.disabled) return;
            const products = Array.from(lines.querySelectorAll(".multiboutique-transfer-line")).map(row=>({idProduit:row.querySelector("select").value,quantite:Number(row.querySelector("input").value)}));
            const idempotence = typeof crypto?.randomUUID === "function" ? crypto.randomUUID() : `TRF-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            message.textContent = "";
            delete message.dataset.type;
            button.disabled = fields.disabled = true;
            transfertEnCours = true;
            button.setAttribute("aria-busy", "true");
            closeButtons.forEach(b => { b.disabled = true; });
            let transfertValide = false;
            try {
                const result = await apiPost("creerTransfertBoutiques", {idBoutiqueSource:source.value,idBoutiqueDestination:destination.value,produits:products,commentaire:form.elements.commentaire.value,cleIdempotence:idempotence});
                if (!result?.success) throw new Error(result?.message || "Transfert impossible.");
                transfertValide = true;
                invaliderDonneesBoutiquesVisibl();
                message.dataset.type = "success";
                message.textContent = result.message || "Transfert enregistré.";
                await chargerMouvementsStock();
            } catch (error) {
                message.dataset.type = transfertValide ? "success" : "error";
                message.textContent = transfertValide ? "Transfert enregistré. Actualisation des mouvements impossible." : (error.message || "Transfert impossible.");
            } finally {
                button.removeAttribute("aria-busy");
                if (transfertValide) {
                    window.setTimeout(() => modal.close(), 400);
                } else {
                    transfertEnCours = false;
                    button.disabled = fields.disabled = false;
                    closeButtons.forEach(b => { b.disabled = false; });
                }
            }
        });
    } catch (error) {
        if (!modal?.open) {
            if (!modal) afficherToastLocal(error.message);
            else modal.remove();
            return;
        }
        modal.querySelector(".store-transfer-loading").hidden = true;
        const message = modal.querySelector("#store-transfer-message");
        message.dataset.type = "error";
        message.textContent = error.message;
    }
}

function appliquerFiltresMouvements() {
    const recherche = String(
        document.getElementById("header-stock-movements-search-input")?.value || ""
    ).trim().toLowerCase();

    const type = String(document.getElementById("stock-movement-type-filter")?.value || "").trim().toLowerCase();
    const dateChoisie = document.getElementById("stock-movement-date-from")?.value || "";

    mouvementsStockFiltres = mouvementsStock.filter(m => {
        const texte = [m.produit,m.referenceProduit,m.reference,m.moduleOrigine,m.utilisateur,m.commentaire]
            .join(" ").toLowerCase();
        const mt = String(m.typeMouvement || "").toLowerCase();
        const d = convertirDateFrIso(m.date);
        return (!recherche || texte.includes(recherche)) &&
               (!type || mt === type) &&
               (!dateChoisie || d === dateChoisie);
    });

    pageMouvement = 1;
    afficherMouvements();
}

function reinitialiserFiltresMouvements() {
    ["header-stock-movements-search-input","stock-movement-date-from"].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = "";
    });
    const type = document.getElementById("stock-movement-type-filter");
    if (type) type.value = "";
    mouvementsStockFiltres = [...mouvementsStock];
    pageMouvement = 1;
    afficherMouvements();
}

function quantiteAfficheeMouvement(mouvement) {
    const quantite = Number(mouvement.quantite || 0);
    const type = String(mouvement.typeMouvement || "").trim().toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    // Le journal enregistre une magnitude positive sur les deux lignes d'un transfert.
    if (type === "transfert entre boutiques - sortie") return -Math.abs(quantite);
    if (type === "transfert entre boutiques - entree") return Math.abs(quantite);
    return quantite;
}

function afficherMouvements() {
    const tbody = document.getElementById("stock-movements-table-body");
    if (!tbody) return;

    const totalPages = Math.max(1, Math.ceil(mouvementsStockFiltres.length / taillePageMouvement));
    if (pageMouvement > totalPages) pageMouvement = totalPages;
    const debut = (pageMouvement - 1) * taillePageMouvement;
    const lignes = mouvementsStockFiltres.slice(debut, debut + taillePageMouvement);

    tbody.innerHTML = lignes.length ? lignes.map((m,index) => {
        const typeClasse=classeTypeMouvement(m.typeMouvement);
        const quantite = quantiteAfficheeMouvement(m);
        return `
        <tr>
            <td>${echapper(m.date || "—")}</td>
            <td>${echapper(m.heure || "—")}</td>
            <td>${echapper(m.produit || m.idProduit || "—")}</td>
            <td>${echapper(m.boutique || "—")}</td>
            <td><span class="movement-type-badge ${typeClasse}">${echapper(m.typeMouvement || "—")}</span></td>
            <td><strong class="movement-quantity ${quantite>0?"movement-quantity-positive":quantite<0?"movement-quantity-negative":""}">${quantite>0?"+":""}${formatQ(quantite)}</strong></td>
            <td>${formatQ(m.stockAvant)}</td>
            <td>${formatQ(m.stockApres)}</td>
            <td>${echapper(m.reference || "—")}</td>
            <td>${echapper(m.moduleOrigine || "—")}</td>
            <td>${echapper(m.utilisateur || m.idUtilisateur || "SYSTEM")}</td>
            <td>${echapper(m.commentaire || "—")}</td>
        </tr>`;
    }).join("") : `<tr><td colspan="12" class="empty-table-message">Aucun mouvement trouvé.</td></tr>`;

    const resume = document.getElementById("stock-movements-pagination-summary");
    if (resume) resume.textContent = `${mouvementsStockFiltres.length} mouvement(s)`;

    afficherPaginationMouvements();
}

function afficherPaginationMouvements() {
    const c = document.getElementById("stock-movements-pagination-controls");
    if (!c) return;
    const total = Math.max(1, Math.ceil(mouvementsStockFiltres.length / taillePageMouvement));
    let html = `<button type="button" data-mvt-page="${pageMouvement-1}" ${pageMouvement<=1?"disabled":""}>‹</button>`;
    for (let p=1; p<=total; p++) html += `<button type="button" data-mvt-page="${p}" ${p===pageMouvement?'class="active"':""}>${p}</button>`;
    html += `<button type="button" data-mvt-page="${pageMouvement+1}" ${pageMouvement>=total?"disabled":""}>›</button>`;
    c.innerHTML = html;
    c.querySelectorAll("[data-mvt-page]").forEach(btn => btn.addEventListener("click", () => {
        const p = Number(btn.dataset.mvtPage);
        if (p>=1 && p<=total) { pageMouvement=p; afficherMouvements(); }
    }));
}

function mettreAJourKpiMouvements(meta) {
    texte("kpi-total-stock-movements", meta.totalMouvements || mouvementsStock.length);
    texte("kpi-stock-entries", formatQ(meta.totalEntrees || 0));
    texte("kpi-stock-exits", formatQ(meta.totalSorties || 0));
    texte("kpi-stock-adjustments", meta.totalAjustements || 0);
}

function ouvrirAjustementManuel() {
    const modal = document.getElementById("manual-adjustment-modal");
    document.getElementById("manual-adjustment-form")?.reset();
    alimenterSelecteurBoutiqueAjustement();
    alimenterProduitsAjustement();
    recalculerAjustement();
    if (modal) {
        modal.hidden = false;
        modal.setAttribute("aria-hidden", "false");
        document.body.classList.add("modal-open");
    }
}

function fermerAjustementManuel() {
    const modal = document.getElementById("manual-adjustment-modal");
    if (modal) {
        modal.hidden = true;
        modal.setAttribute("aria-hidden", "true");
        document.body.classList.remove("modal-open");
    }
}

function alimenterProduitsAjustement() {
    const select = document.getElementById("manual-adjustment-product");
    if (!select) return;
    const valeur = select.value;
    const storeId = document.getElementById("manual-adjustment-store")?.value || "";
    const source = stockReference.filter(p => !storeId || p.idBoutique === storeId);
    select.innerHTML = `<option value="">Sélectionner un produit</option>` +
        source.map(p => `<option value="${echapper(p.idProduit)}">${echapper(p.produit || p.idProduit)} — vendable ${formatQ(p.stockVendable ?? p.stockDisponible)}</option>`).join("");
    if ([...select.options].some(o => o.value === valeur)) select.value = valeur;
}

function recalculerAjustement() {
    const id = document.getElementById("manual-adjustment-product")?.value || "";
    const type = String(document.getElementById("manual-adjustment-type")?.value || "").toLowerCase();
    const q = Math.max(0, Math.trunc(Number(document.getElementById("manual-adjustment-quantity")?.value || 0)));
    const storeId = document.getElementById("manual-adjustment-store")?.value || "";
    const p = stockReference.find(x => String(x.idProduit) === id && (!storeId || x.idBoutique === storeId));

    const avant = p ? Number(p.stockPhysique || 0) : 0;
    let apres = avant;
    if (["ajustement positif"].includes(type)) apres += q;
    if (["ajustement négatif","perte","casse","vol","don"].includes(type)) apres -= q;

    texte("manual-adjustment-stock-before", p ? formatQ(avant) : "—");
    texte("manual-adjustment-stock-after", p ? formatQ(apres) : "—");
    const h1 = document.getElementById("manual-adjustment-stock-before-value");
    const h2 = document.getElementById("manual-adjustment-stock-after-value");
    if (h1) h1.value = p ? avant : "";
    if (h2) h2.value = p ? apres : "";
}

async function enregistrerAjustementManuel(event) {
    event.preventDefault();

    const formulaire = event.currentTarget;
    const bouton =
        formulaire?.querySelector('button[type="submit"]') ||
        document.querySelector('#manual-adjustment-form button[type="submit"]');

    if (bouton?.disabled) {
        return;
    }

    const libelleInitial = bouton?.innerHTML || "Enregistrer";

    const data = {
        idProduit: document.getElementById("manual-adjustment-product")?.value || "",
        idBoutique: document.getElementById("manual-adjustment-store")?.value || "",
        typeMouvement: document.getElementById("manual-adjustment-type")?.value || "",
        quantite: Number(document.getElementById("manual-adjustment-quantity")?.value || 0),
        commentaire: document.getElementById("manual-adjustment-comment")?.value || "",
        idUtilisateur: obtenirUtilisateurCourant()
    };
    if (!formulaire.dataset.idempotencyKey) formulaire.dataset.idempotencyKey = globalThis.crypto?.randomUUID?.() || `adj-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    data.cleIdempotence = formulaire.dataset.idempotencyKey;

    const message = document.getElementById("manual-adjustment-form-message");
    if (message) {
        message.hidden = true;
        message.textContent = "";
    }

    if (bouton) {
        bouton.disabled = true;
        bouton.setAttribute("aria-busy", "true");
        bouton.classList.add("is-loading");
        bouton.innerHTML = '<span class="manual-adjustment-spinner" aria-hidden="true"></span><span>Enregistrement…</span>';
    }

    try {
        if (typeof apiPost !== "function") {
            throw new Error("La fonction apiPost est indisponible.");
        }

        const res = await apiPost("createMouvementStockBoutique", data);

        if (!res?.success) {
            throw new Error(
                res?.message ||
                "Impossible d'enregistrer l'ajustement."
            );
        }

        fermerAjustementManuel();
        delete formulaire.dataset.idempotencyKey;
        invaliderDonneesBoutiquesVisibl();
        await chargerMouvementsStock();
        afficherToastLocal(
            res.message ||
            "Mouvement enregistré."
        );

    } catch (error) {
        if (message) {
            message.textContent = error.message;
            message.hidden = false;
        } else {
            afficherToastLocal(error.message);
        }

    } finally {
        if (bouton) {
            bouton.disabled = false;
            bouton.removeAttribute("aria-busy");
            bouton.classList.remove("is-loading");
            bouton.innerHTML = libelleInitial;
        }
    }
}


async function exporterMouvementsExcel() {
    const lignes = mouvementsStockFiltres.length ? mouvementsStockFiltres : mouvementsStock;
    if (!lignes.length) {
        afficherToastLocal("Aucun mouvement à exporter.");
        return;
    }

    const donnees = lignes.map(m => ({
        "Date": m.date || "",
        "Heure": m.heure || "",
        "Produit": m.produit || m.idProduit || "",
        "Boutique": m.boutique || m.idBoutique || "",
        "Type de mouvement": m.typeMouvement || "",
        "Quantité": quantiteAfficheeMouvement(m),
        "Stock avant": Number(m.stockAvant || 0),
        "Stock après": Number(m.stockApres || 0),
        "Référence": m.reference || "",
        "Module d'origine": m.moduleOrigine || "",
        "Utilisateur": m.utilisateur || m.idUtilisateur || "SYSTEM",
        "Commentaire": m.commentaire || ""
    }));

    await chargerBibliothequeExport("excel");
    if (window.XLSX?.utils) {
        const feuille = XLSX.utils.json_to_sheet(donnees);
        const classeur = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(classeur, feuille, "Mouvements");
        XLSX.writeFile(classeur, `mouvements_stock_${new Date().toISOString().slice(0,10)}.xlsx`);
        return;
    }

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
    a.download = `mouvements_stock_${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
}

function obtenirUtilisateurCourant() {
    try {
        const u = JSON.parse(localStorage.getItem("user") || localStorage.getItem("currentUser") || "{}");
        return String(u.idUtilisateur || u.id || u.userId || "SYSTEM");
    } catch (_) {
        return "SYSTEM";
    }
}

function convertirDateFrIso(v) {
    const s = String(v || "");
    const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    return m ? `${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}` : "";
}

function texte(id, valeur) {
    const el = document.getElementById(id);
    if (el) el.textContent = String(valeur ?? "");
}
function formatQ(v) {
    const n = Number(v || 0);
    return new Intl.NumberFormat("fr-FR").format(Number.isFinite(n) ? Math.trunc(n) : 0);
}
function echapper(v) {
    return String(v ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;");
}
function afficherToastLocal(message) {
    if (typeof showToast === "function") return showToast(message);
    if (typeof afficherToast === "function") return afficherToast(message);
    alert(message);
}



/* ===== Harmonisation Ventes — Mouvements ===== */
document.addEventListener("DOMContentLoaded",()=>{initialiserToolbarMouvementsHarmonisee();});
function obtenirCleMouvement(m,index){return String(m.idMouvement||m["ID Mouvement"]||m.reference||[m.date,m.heure,m.idProduit,m.typeMouvement,index].join("|"))}
function classeTypeMouvement(type){const t=String(type||"").toLowerCase();if(/approvisionnement|stock initial|retour client|liberation|libération|remise en vendable|ajustement positif/.test(t))return "movement-type-entry";if(/vente|sortie|perte|casse|vol|non vendable|ajustement négatif|ajustement negatif|reservation|réservation/.test(t))return "movement-type-exit";if(/ajustement/.test(t))return "movement-type-adjustment";return "movement-type-neutral"}


function initialiserToolbarMouvementsHarmonisee() {
    const trigger = document.getElementById("stock-movements-actions-trigger");
    const menu = document.getElementById("stock-movements-actions-dropdown");

    if (!trigger || !menu) return;

    const fermerMenu = () => {
        menu.hidden = true;
        trigger.setAttribute("aria-expanded", "false");
    };

    trigger.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();

        const doitOuvrir = menu.hidden;
        menu.hidden = !doitOuvrir;
        trigger.setAttribute("aria-expanded", String(doitOuvrir));
    });

    menu.addEventListener("click", event => {
        if (event.target.closest("button, a")) {
            setTimeout(fermerMenu, 0);
        }
    });

    document.addEventListener("click", event => {
        if (
            !event.target.closest("#stock-movements-actions-trigger") &&
            !event.target.closest("#stock-movements-actions-dropdown")
        ) {
            fermerMenu();
        }
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            fermerMenu();
        }
    });
}
