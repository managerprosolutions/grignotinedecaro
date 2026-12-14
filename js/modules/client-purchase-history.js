/* Historique des achats client — section autonome chargée à la demande. */
(function () {
  const PAGE_SIZE = 10;
  let clientId = "";
  let products = [];
  let page = 1;
  let requestSequence = 0;

  const byId = id => document.getElementById(id);
  const amount = value => `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Number(value) || 0)} FCFA`;
  const quantity = value => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(Number(value) || 0);
  const formatDate = value => {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return new Intl.DateTimeFormat("fr-FR").format(value);
    }
    const raw = String(value ?? "").trim();
    if (!raw) return "—";
    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
    const local = raw.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})/);
    if (local) return `${local[1].padStart(2, "0")}/${local[2].padStart(2, "0")}/${local[3]}`;
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? raw : new Intl.DateTimeFormat("fr-FR").format(parsed);
  };
  const dateKey = value => {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value.getTime();
    const raw = String(value ?? "").trim();
    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    const local = raw.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})/);
    if (local) return Date.UTC(Number(local[3]), Number(local[2]) - 1, Number(local[1]));
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
  };
  const make = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  };

  function status(message, isError = false) {
    const el = byId("client-purchase-status");
    if (el) { el.textContent = message; el.dataset.state = isError ? "error" : "info"; }
    const retry = byId("client-purchase-retry");
    if (retry) retry.hidden = !isError;
  }

  function createDetailRow(product) {
    const row = make("tr", undefined, "client-purchase-detail-row");
    const cell = make("td");
    cell.colSpan = 4;
    const table = make("table", undefined, "client-purchase-detail-table");
    const settlementBySale = new Map();
    (product.details || []).forEach(item => {
      if (item.type !== "achat" || settlementBySale.has(item.idVente)) return;
      settlementBySale.set(item.idVente, { cash: Number(item.montantEncaisse) || 0, credit: Number(item.montantAvoirUtilise) || 0 });
    });
    const settlementTotals = [...settlementBySale.values()].reduce((sum, item) => ({ cash: sum.cash + item.cash, credit: sum.credit + item.credit }), { cash: 0, credit: 0 });
    const caption = make("caption", `Règlements des transactions : encaissé ${amount(settlementTotals.cash)} · avoir utilisé ${amount(settlementTotals.credit)}`);
    table.append(caption);
    const head = make("thead");
    const headerRow = make("tr");
    ["Date", "Référence", "Opération", "Quantité", "Prix unitaire appliqué", "Montant", "Règlement"].forEach(label => headerRow.append(make("th", label)));
    head.append(headerRow);
    const body = make("tbody");
    const displayedSettlement = new Set();
    (product.details || []).forEach(item => {
      const tr = make("tr");
      const settlement = item.type === "achat"
        ? (displayedSettlement.has(item.idVente) ? "—" : `Encaissé ${amount(item.montantEncaisse)} · Avoir utilisé ${amount(item.montantAvoirUtilise)}`)
        : [item.montantRembourse > 0 ? `Remboursé ${amount(item.montantRembourse)}` : "", item.montantAvoirEmis > 0 ? `Avoir émis ${amount(item.montantAvoirEmis)}` : ""].filter(Boolean).join(" · ") || "—";
      if (item.type === "achat") displayedSettlement.add(item.idVente);
      [formatDate(item.date), [item.referenceCommande, item.idRetour].filter(Boolean).join(" · ") || "—", item.type || "Achat", quantity(item.quantite), amount(item.prixUnitaireNet ?? item.prixUnitaire), amount(item.montant), settlement].forEach(value => tr.append(make("td", value)));
      body.append(tr);
    });
    table.append(head, body);
    const detailWrap = make("div", undefined, "client-purchase-detail-table-wrap");
    detailWrap.append(table);
    cell.append(detailWrap);
    row.append(cell);
    return row;
  }

  function createPurchaseDatesRow(product) {
    const row = make("tr", undefined, "client-purchase-dates-row");
    const cell = make("td");
    cell.colSpan = 4;
    const panel = make("div", undefined, "client-purchase-dates-panel");
    panel.append(make("strong", "Dates d’achat", "client-purchase-dates-title"));
    const list = make("ul", undefined, "client-purchase-dates-list");
    const seen = new Set();
    const purchases = (product.details || [])
      .filter(item => String(item.type || "Achat").trim().toLocaleLowerCase("fr") === "achat")
      .filter(item => {
        const key = item.idVente
          ? `vente:${item.idVente}`
          : `transaction:${item.referenceCommande || ""}|${String(item.date || "")}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((item, index) => ({ item, index }))
      .sort((a, b) => dateKey(a.item.date) - dateKey(b.item.date) || a.index - b.index);

    if (!purchases.length) list.append(make("li", "Aucune date d’achat disponible."));
    else purchases.forEach(({ item }) => list.append(make("li", formatDate(item.date))));
    panel.append(list);
    cell.append(panel);
    row.append(cell);
    return row;
  }

  function bindDisclosure(button, parentRow, detailId, createRow) {
    button.addEventListener("click", () => {
      const existing = byId(detailId);
      if (existing) {
        existing.remove();
        button.setAttribute("aria-expanded", "false");
        return;
      }
      const detailRow = createRow();
      detailRow.id = detailId;
      parentRow.after(detailRow);
      button.setAttribute("aria-expanded", "true");
    });
  }

  function render() {
    const tbody = byId("client-purchase-table-body");
    const search = byId("client-purchase-search");
    if (!tbody) return;
    const term = String(search?.value || "").trim().toLocaleLowerCase("fr");
    const filtered = products.filter(item => `${item.nomProduit} ${item.referenceProduit}`.toLocaleLowerCase("fr").includes(term));
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    page = Math.min(page, pages);
    const slice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    tbody.replaceChildren();

    slice.forEach((item, itemIndex) => {
      const row = make("tr");
      const nameCell = make("td");
      nameCell.dataset.label = "Produit";
      const productCell = make("div", undefined, "client-purchase-product-cell");
      const productInfo = make("div", undefined, "client-purchase-product-info");
      productInfo.append(make("span", item.nomProduit || item.idProduit, "client-purchase-product-name"));
      if (item.referenceProduit) productInfo.append(make("span", item.referenceProduit, "client-purchase-product-ref"));
      const productRowId = `client-purchase-${page}-${itemIndex}`;
      row.id = `${productRowId}-row`;
      const detailId = `${productRowId}-details`;
      const toggle = make("button", undefined, "client-purchase-detail-toggle");
      toggle.type = "button";
      toggle.setAttribute("aria-label", `Afficher le détail des achats de ${item.nomProduit || item.idProduit}`);
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-controls", detailId);
      const icon = make("i", undefined, "fa-solid fa-chevron-down");
      icon.setAttribute("aria-hidden", "true");
      toggle.append(icon);
      bindDisclosure(toggle, row, detailId, () => createDetailRow(item));
      productCell.append(productInfo, toggle);
      nameCell.append(productCell);
      const quantityCell = make("td", quantity(item.quantiteTotale));
      quantityCell.dataset.label = "Quantité cumulée";
      const amountCell = make("td", amount(item.montantTotalNet));
      amountCell.dataset.label = "Montant";
      const dateCell = make("td", undefined, "client-purchase-date-cell");
      dateCell.dataset.label = "Dernier achat";
      dateCell.append(make("span", formatDate(item.dateDernierAchat)));
      const datesId = `${productRowId}-dates`;
      const datesToggle = make("button", undefined, "client-purchase-detail-toggle client-purchase-date-toggle");
      datesToggle.type = "button";
      datesToggle.setAttribute("aria-label", `Afficher toutes les dates d’achat de ${item.nomProduit || item.idProduit}`);
      datesToggle.setAttribute("aria-expanded", "false");
      datesToggle.setAttribute("aria-controls", datesId);
      const datesIcon = make("i", undefined, "fa-solid fa-chevron-down");
      datesIcon.setAttribute("aria-hidden", "true");
      datesToggle.append(datesIcon);
      bindDisclosure(datesToggle, row, datesId, () => createPurchaseDatesRow(item));
      dateCell.append(datesToggle);
      row.append(nameCell, quantityCell, amountCell, dateCell);
      tbody.append(row);
    });

    const pagination = byId("client-purchase-pagination");
    if (pagination) pagination.hidden = pages <= 1;
    const prev = byId("client-purchase-prev");
    const next = byId("client-purchase-next");
    if (prev) prev.disabled = page <= 1;
    if (next) next.disabled = page >= pages;
    if (products.length && !filtered.length) status("Aucun produit ne correspond à cette recherche.");
    else if (!products.length) status("Aucun achat éligible n’est enregistré pour ce client.");
    else status("");
  }

  async function load(id) {
    clientId = String(id || "").trim();
    if (!clientId) return;
    const sequence = ++requestSequence;
    products = [];
    page = 1;
    const search = byId("client-purchase-search");
    if (search) search.value = "";
    const tbody = byId("client-purchase-table-body");
    tbody?.replaceChildren();
    status("Chargement de l’historique…");
    try {
      const result = await apiPost("getHistoriqueProduitsAchetesClient", { idClient: clientId });
      if (sequence !== requestSequence || clientId !== String(id).trim()) return;
      if (result?.success !== true || !Array.isArray(result.products)) throw new Error(result?.message || "Réponse invalide du serveur.");
      products = result.products;
      render();
    } catch (error) {
      if (sequence !== requestSequence) return;
      status(error?.message || "Impossible de charger l’historique des achats.", true);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    byId("client-purchase-search")?.addEventListener("input", () => { page = 1; render(); });
    byId("client-purchase-prev")?.addEventListener("click", () => { page = Math.max(1, page - 1); render(); });
    byId("client-purchase-next")?.addEventListener("click", () => { page += 1; render(); });
    byId("client-purchase-retry")?.addEventListener("click", () => load(clientId));
  });

  window.chargerHistoriqueProduitsAchetesClient = load;
})();
