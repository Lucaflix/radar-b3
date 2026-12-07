(() => {
  "use strict";

  const DEFAULT_TICKERS = ["PETR4", "VALE3", "ITUB4", "MGLU3"];
  const COMPANY_INFO = {
    PETR4: { company: "Petrobras", sector: "Petróleo" },
    VALE3: { company: "Vale", sector: "Mineração" },
    ITUB4: { company: "Itaú Unibanco", sector: "Bancos" },
    MGLU3: { company: "Magazine Luiza", sector: "Varejo" }
  };
  const VIEW_NAMES = {
    overview: "Visão geral",
    multiple: "Preço e lucro",
    dividends: "Dividendos",
    watchlist: "Minha lista",
    all: "Visão geral"
  };
  const VIEW_TITLES = {
    overview: "Acompanhe o mercado. Compare os indicadores.",
    multiple: "Compare preço e lucro das empresas.",
    dividends: "Veja quem mais pagou dividendos.",
    watchlist: "Sua lista, atualizada."
  };

  const $ = selector => document.querySelector(selector);
  const nodes = {
    rows: $("#stockRows"),
    marketSnapshot: $("#marketSnapshot"),
    insights: $("#insights"),
    search: $("#searchInput"),
    priceFilter: $("#priceFilter"),
    addForm: $("#addSymbolForm"),
    newTicker: $("#newTicker"),
    refresh: $("#connectButton"),
    historyTicker: $("#historyTicker"),
    historyYears: $("#historyYears"),
    historyChart: $("#marketCapChart"),
    historyEmpty: $("#historyEmpty"),
    calcTicker: $("#calcTicker"),
    calcAmount: $("#calcAmount"),
    installButton: $("#installButton"),
    status: $("#marketState"),
    statusText: $("#marketStateText"),
    statusTitle: $("#statusTitle"),
    statusMessage: $("#statusMessage"),
    clock: $("#clock"),
    quoteTimestamp: $("#quoteTimestamp"),
    modal: $("#infoModal"),
    modalSteps: $("#modalSteps"),
    toast: $("#toast")
  };

  const loadList = (key, fallback) => {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "null");
      return Array.isArray(value) ? value : fallback;
    } catch { return fallback; }
  };
  let symbols = loadList("radar-b3-symbols", DEFAULT_TICKERS)
    .map(value => String(value).toUpperCase())
    .filter((value, index, list) => /^[A-Z0-9]{4,12}$/.test(value) && list.indexOf(value) === index)
    .slice(0, 20);
  if (!symbols.length) symbols = DEFAULT_TICKERS.slice();
  const saved = new Set(loadList("radar-b3-watchlist", []).map(value => String(value).toUpperCase()));

  let stocks = [];
  let activeView = "overview";
  let tableView = "all";
  let sortBy = "dy";
  let sortDirection = -1;
  let toastTimer;
  let autoRefreshTimer;
  let authenticated = false;
  let historyRequestId = 0;
  let deferredInstallPrompt = null;

  const currency = value => Number.isFinite(value)
    ? value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    : "—";
  const shortCurrency = value => {
    if (!Number.isFinite(value)) return "—";
    if (value >= 1e12) return `R$ ${(value / 1e12).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} tri`;
    if (value >= 1e9) return `R$ ${(value / 1e9).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} bi`;
    if (value >= 1e6) return `R$ ${(value / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
    return currency(value);
  };
  const percent = value => Number.isFinite(value)
    ? `${value > 0 ? "+" : ""}${value.toFixed(2).replace(".", ",")}%`
    : "—";
  const ratio = value => {
    if (!Number.isFinite(value)) return "—";
    if (value < 0) return "Negativo";
    return value.toFixed(2).replace(".", ",");
  };
  const safeDate = value => {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  };
  const dateTime = value => {
    const date = safeDate(value);
    return date ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(date) : "—";
  };
  const dateLabel = value => {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return dateTime(value).split(",")[0];
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(date);
  };
  const hasLocalServer = location.hostname === "localhost" || location.hostname === "127.0.0.1";

  function setStatus(kind, title, message) {
    nodes.status.classList.toggle("online", kind === "online");
    nodes.status.classList.toggle("offline", kind === "offline");
    nodes.status.classList.toggle("delayed", kind === "delayed");
    nodes.statusText.textContent = kind === "online" ? "Conectado" : kind === "delayed" ? "Com atraso" : kind === "offline" ? "Sem conexão" : "Atualizando";
    nodes.statusTitle.textContent = title;
    nodes.statusMessage.textContent = message;
  }

  function showToast(message) {
    nodes.toast.textContent = message;
    nodes.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { nodes.toast.hidden = true; }, 3500);
  }

  function updateSummary() {
    const usablePE = stocks.filter(stock => Number.isFinite(stock.pe) && stock.pe > 0).sort((a, b) => a.pe - b.pe);
    const dividendLeader = stocks.filter(stock => Number.isFinite(stock.dy)).sort((a, b) => b.dy - a.dy)[0];
    const cheapest = stocks.filter(stock => Number.isFinite(stock.price)).sort((a, b) => a.price - b.price)[0];

    $("#assetTotal").textContent = String(stocks.length).padStart(2, "0");
    $("#lowestPE").textContent = usablePE.length ? ratio(usablePE[0].pe) : "—";
    $("#lowestPETicker").textContent = usablePE[0]?.ticker || "sem dados de P/L";
    $("#topYield").textContent = dividendLeader ? `${dividendLeader.dy.toFixed(2).replace(".", ",")}%` : "—";
    $("#topYieldTicker").textContent = dividendLeader?.ticker || "sem dados de proventos";
    $("#lowestPrice").textContent = cheapest ? currency(cheapest.price) : "—";
    $("#lowestPriceTicker").textContent = cheapest?.ticker || "—";
    $("#multipleCount").textContent = stocks.filter(stock => Number.isFinite(stock.pe) && stock.pe > 0).length;
    $("#watchCount").textContent = saved.size;
  }

  function createSnapshot() {
    nodes.marketSnapshot.replaceChildren();
    if (!stocks.length) {
      const placeholder = document.createElement("div");
      placeholder.className = "snapshot-placeholder";
      placeholder.textContent = "Nenhuma cotação disponível.";
      nodes.marketSnapshot.append(placeholder);
      return;
    }
    stocks.slice(0, 6).forEach(stock => {
      const item = document.createElement("div");
      item.className = "snapshot-item";
      const identity = document.createElement("div");
      identity.className = "snapshot-id";
      const details = document.createElement("div");
      const ticker = document.createElement("div");
      ticker.className = "snapshot-ticker";
      ticker.textContent = stock.ticker;
      const name = document.createElement("div");
      name.className = "snapshot-company";
      name.textContent = stock.company;
      details.append(ticker, name);
      identity.append(details);
      const quote = document.createElement("div");
      const price = document.createElement("div");
      price.className = "snapshot-price";
      price.textContent = currency(stock.price);
      const movement = document.createElement("div");
      movement.className = `snapshot-change ${stock.change >= 0 ? "up" : "down"}`;
      movement.textContent = percent(stock.change);
      quote.append(price, movement);
      item.append(identity, quote);
      nodes.marketSnapshot.append(item);
    });
    if (stocks.length > 6) {
      const more = document.createElement("div");
      more.className = "snapshot-placeholder";
      more.textContent = `+ ${stocks.length - 6} outras ações na tabela`;
      nodes.marketSnapshot.append(more);
    }
  }

  function createInsights() {
    nodes.insights.replaceChildren();
    const candidates = [
      {
        stock: stocks.filter(s => Number.isFinite(s.dy)).sort((a, b) => b.dy - a.dy)[0],
        label: "Maior pagamento no último ano",
        value: stock => `${stock.dy.toFixed(2).replace(".", ",")}%`
      },
      {
        stock: stocks.filter(s => Number.isFinite(s.pe) && s.pe > 0).sort((a, b) => a.pe - b.pe)[0],
        label: "Menor preço/lucro",
        value: stock => ratio(stock.pe)
      },
      {
        stock: stocks.filter(s => Number.isFinite(s.price)).sort((a, b) => a.price - b.price)[0],
        label: "Menor preço por ação",
        value: stock => currency(stock.price)
      }
    ];
    for (const candidate of candidates) {
      if (!candidate.stock) continue;
      const row = document.createElement("div");
      row.className = "insight-row";
      const logo = document.createElement("div");
      logo.className = "ticker-logo";
      logo.textContent = candidate.stock.ticker.slice(0, 4);
      const label = document.createElement("div");
      const name = document.createElement("div");
      name.className = "insight-name";
      name.textContent = candidate.stock.company;
      const type = document.createElement("div");
      type.className = "insight-type";
      type.textContent = candidate.label;
      label.append(name, type);
      const value = document.createElement("div");
      value.className = "insight-value";
      value.textContent = candidate.value(candidate.stock);
      const note = document.createElement("small");
      note.textContent = candidate.label.includes("DY") ? "12 meses" : candidate.label.includes("preço") ? "cotação" : "múltiplo";
      value.append(note);
      row.append(logo, label, value);
      nodes.insights.append(row);
    }
    if (!nodes.insights.childElementCount) {
      const empty = document.createElement("div");
      empty.className = "snapshot-placeholder";
      empty.textContent = "Os indicadores aparecem quando a fonte os disponibilizar.";
      nodes.insights.append(empty);
    }
  }

  function getVisibleStocks() {
    const query = nodes.search.value.trim().toLocaleLowerCase("pt-BR");
    const limit = nodes.priceFilter.value;
    const view = activeView === "overview" ? tableView : activeView;
    return stocks.filter(stock => {
      const matchesText = !query || stock.ticker.toLowerCase().includes(query) || stock.company.toLocaleLowerCase("pt-BR").includes(query);
      const matchesPrice = limit === "all" || (Number.isFinite(stock.price) && stock.price <= Number(limit));
      const matchesView = view === "all" || view === "overview" ||
        (view === "multiple" && Number.isFinite(stock.pe) && stock.pe > 0) ||
        (view === "dividends" && Number.isFinite(stock.dy) && stock.dy > 0) ||
        (view === "watchlist" && saved.has(stock.ticker));
      return matchesText && matchesPrice && matchesView;
    }).sort((a, b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      if (!Number.isFinite(av)) return 1;
      if (!Number.isFinite(bv)) return -1;
      return (av - bv) * sortDirection;
    });
  }

  function addCell(row, text, className = "") {
    const cell = document.createElement("td");
    if (className) cell.className = className;
    cell.textContent = text;
    row.append(cell);
    return cell;
  }

  function renderTable() {
    nodes.rows.replaceChildren();
    const visible = getVisibleStocks();
    if (!visible.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 8;
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = activeView === "watchlist" || tableView === "watchlist"
        ? "Sua lista está vazia. Use ☆ ao lado de uma ação para salvá-la."
        : "Nenhuma ação corresponde a este filtro.";
      cell.append(empty);
      row.append(cell);
      nodes.rows.append(row);
    } else {
      visible.forEach(stock => {
        const row = document.createElement("tr");
        const companyCell = document.createElement("td");
        const stockCell = document.createElement("div");
        stockCell.className = "stock-cell";
        const monogram = document.createElement("div");
        monogram.className = "stock-monogram";
        monogram.textContent = stock.ticker.slice(0, 4);
        const details = document.createElement("div");
        const code = document.createElement("div");
        code.className = "stock-code";
        code.textContent = stock.ticker;
        const company = document.createElement("div");
        company.className = "stock-company";
        company.textContent = stock.company;
        details.append(code, company);
        stockCell.append(monogram, details);
        companyCell.append(stockCell);
        row.append(companyCell);

        addCell(row, currency(stock.price), "price");
        addCell(row, percent(stock.change), `mono ${stock.change >= 0 ? "up" : "down"}`);
        addCell(row, ratio(stock.pe), "mono");
        addCell(row, ratio(stock.pb), "mono");
        addCell(row, Number.isFinite(stock.dy) ? `${stock.dy.toFixed(2).replace(".", ",")}%` : "—", "mono");
        addCell(row, stock.sector || "—");

        const actionCell = document.createElement("td");
        const star = document.createElement("button");
        star.type = "button";
        star.className = `star-btn ${saved.has(stock.ticker) ? "saved" : ""}`;
        star.textContent = saved.has(stock.ticker) ? "★" : "☆";
        star.setAttribute("aria-label", `${saved.has(stock.ticker) ? "Remover" : "Adicionar"} ${stock.ticker} ${saved.has(stock.ticker) ? "da" : "à"} lista`);
        star.title = "Salvar na minha lista";
        star.addEventListener("click", () => toggleSaved(stock.ticker));
        actionCell.append(star);
        row.append(actionCell);
        nodes.rows.append(row);
      });
    }
    $("#resultsLabel").textContent = `${visible.length} ${visible.length === 1 ? "ação" : "ações"} · ${authenticated ? "brapi.dev com chave" : "brapi.dev público"}`;
  }

  function renderAll() {
    updateSummary();
    createSnapshot();
    createInsights();
    renderTable();
    updateHistoryTickerOptions();
    updateCalculatorTickerOptions();
  }

  function updateHistoryTickerOptions() {
    if (!nodes.historyTicker) return;
    const previous = nodes.historyTicker.value;
    nodes.historyTicker.replaceChildren();
    stocks.forEach(stock => {
      const option = document.createElement("option");
      option.value = stock.ticker;
      option.textContent = stock.ticker;
      nodes.historyTicker.append(option);
    });
    if (stocks.some(stock => stock.ticker === previous)) nodes.historyTicker.value = previous;
  }

  function updateCalculatorTickerOptions() {
    const previous = nodes.calcTicker.value;
    nodes.calcTicker.replaceChildren();
    stocks.forEach(stock => {
      const option = document.createElement("option");
      option.value = stock.ticker;
      option.textContent = stock.ticker;
      nodes.calcTicker.append(option);
    });
    if (stocks.some(stock => stock.ticker === previous)) {
      nodes.calcTicker.value = previous;
    } else {
      const highestYield = stocks.filter(stock => Number.isFinite(stock.dy)).sort((a, b) => b.dy - a.dy)[0];
      if (highestYield) nodes.calcTicker.value = highestYield.ticker;
    }
    calculateDividends();
  }

  function calculateDividends() {
    const ticker = nodes.calcTicker.value;
    const stock = stocks.find(item => item.ticker === ticker);
    const amount = nodes.calcAmount.valueAsNumber;
    if (!stock) {
      $("#calcShares").textContent = "—";
      $("#calcAnnual").textContent = "—";
      $("#calcMonthly").textContent = "—";
      $("#calcYield").textContent = "—";
      $("#calcPriceHint").textContent = "Carregue cotações para iniciar o cálculo.";
      return;
    }
    $("#calcYield").textContent = Number.isFinite(stock.dy) ? `${stock.dy.toFixed(2).replace(".", ",")}%` : "—";
    if (!Number.isFinite(stock.price) || stock.price <= 0) {
      $("#calcShares").textContent = "—";
      $("#calcAnnual").textContent = "—";
      $("#calcMonthly").textContent = "—";
      $("#calcPriceHint").textContent = "Preço atual indisponível para esta ação.";
      return;
    }
    if (!Number.isFinite(stock.dividends12m)) {
      $("#calcShares").textContent = "—";
      $("#calcAnnual").textContent = "—";
      $("#calcMonthly").textContent = "—";
      $("#calcPriceHint").textContent = `Cotação usada: ${currency(stock.price)}. Histórico de proventos não disponível.`;
      return;
    }
    const investment = Number.isFinite(amount) && amount > 0 ? amount : 0;
    const shareCount = Math.floor(investment / stock.price);
    const yearly = shareCount * stock.dividends12m;
    $("#calcShares").textContent = shareCount.toLocaleString("pt-BR");
    $("#calcAnnual").textContent = currency(yearly);
    $("#calcMonthly").textContent = currency(yearly / 12);
    $("#calcPriceHint").textContent = `Cotação usada: ${currency(stock.price)} · proventos por ação pagos em 12 meses: ${currency(stock.dividends12m)}.`;
  }

  function svgElement(name, attributes = {}) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, value));
    return element;
  }

  function axisLabel(value) {
    if (!Number.isFinite(value)) return "—";
    if (Math.abs(value) >= 1e12) return `${(value / 1e12).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} tri`;
    return `${(value / 1e9).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} bi`;
  }

  function renderMarketCapChart(historyPoints, currentPoint) {
    const allPoints = [...historyPoints, ...(currentPoint ? [currentPoint] : [])];
    nodes.historyChart.replaceChildren();
    if (allPoints.length < 2) {
      nodes.historyChart.style.display = "none";
      nodes.historyEmpty.hidden = false;
      nodes.historyEmpty.textContent = "Ainda não há pontos históricos suficientes para desenhar o gráfico.";
      return;
    }

    nodes.historyEmpty.hidden = true;
    nodes.historyChart.style.display = "block";
    const width = 760;
    const height = 190;
    const left = 58;
    const right = 12;
    const top = 14;
    const bottom = 31;
    const values = allPoints.map(point => point.marketCap).filter(Number.isFinite);
    let minValue = Math.min(...values);
    let maxValue = Math.max(...values);
    if (minValue === maxValue) {
      minValue *= 0.95;
      maxValue *= 1.05;
    }
    const x = index => left + index / (allPoints.length - 1) * (width - left - right);
    const y = value => top + (maxValue - value) / (maxValue - minValue) * (height - top - bottom);

    const defs = svgElement("defs");
    const gradient = svgElement("linearGradient", { id: "historyFill", x1: "0", x2: "0", y1: "0", y2: "1" });
    gradient.append(
      svgElement("stop", { offset: "0%", "stop-color": "#70e1a1", "stop-opacity": ".18" }),
      svgElement("stop", { offset: "100%", "stop-color": "#70e1a1", "stop-opacity": "0" })
    );
    defs.append(gradient);
    nodes.historyChart.append(defs);

    const grid = svgElement("g", { class: "history-grid" });
    const axis = svgElement("g", { class: "history-axis" });
    for (let index = 0; index < 4; index++) {
      const fraction = index / 3;
      const py = top + fraction * (height - top - bottom);
      const val = maxValue - fraction * (maxValue - minValue);
      grid.append(svgElement("line", { x1: left, y1: py, x2: width - right, y2: py }));
      const label = svgElement("text", { x: 0, y: py + 3 });
      label.textContent = axisLabel(val);
      axis.append(label);
    }
    nodes.historyChart.append(grid, axis);

    const coordinates = allPoints.map((point, index) => `${x(index)},${y(point.marketCap)}`);
    const linePath = `M ${coordinates.join(" L ")}`;
    const areaPath = `${linePath} L ${x(allPoints.length - 1)},${height - bottom} L ${x(0)},${height - bottom} Z`;
    nodes.historyChart.append(
      svgElement("path", { class: "history-area", d: areaPath }),
      svgElement("path", { class: "history-line", d: linePath })
    );

    const labelIndexes = new Set([0, Math.floor((allPoints.length - 1) / 2), allPoints.length - 1]);
    allPoints.forEach((point, index) => {
      const circle = svgElement("circle", {
        class: point.isCurrent ? "history-now" : "history-point",
        cx: x(index),
        cy: y(point.marketCap),
        r: point.isCurrent ? 4.5 : 3
      });
      const tooltip = svgElement("title");
      tooltip.textContent = `${point.isCurrent ? "Agora" : dateLabel(point.date)} · ${shortCurrency(point.marketCap)}`;
      circle.append(tooltip);
      nodes.historyChart.append(circle);
      if (labelIndexes.has(index)) {
        const label = svgElement("text", {
          class: "history-axis",
          x: x(index),
          y: height - 8,
          "text-anchor": index === 0 ? "start" : index === allPoints.length - 1 ? "end" : "middle"
        });
        label.textContent = point.isCurrent ? "Agora" : dateLabel(point.date);
        nodes.historyChart.append(label);
      }
    });
  }

  async function loadCompanyHistory() {
    const ticker = nodes.historyTicker.value || stocks[0]?.ticker;
    if (!ticker) return;
    const requestId = ++historyRequestId;
    nodes.historyEmpty.hidden = false;
    nodes.historyEmpty.textContent = `Carregando histórico de ${ticker}…`;
    nodes.historyChart.style.display = "none";

    try {
      const years = Number(nodes.historyYears.value || 3);
      let payload;
      if (!hasLocalServer) {
        payload = await fetchPublicCompanyHistory(ticker, years);
      } else {
        try {
          const response = await fetch(`/api/history?symbol=${encodeURIComponent(ticker)}&years=${years}`, { cache: "no-store" });
          if (response.ok) {
            payload = await response.json();
          } else if (response.status === 404) {
            payload = await fetchPublicCompanyHistory(ticker, years);
          } else {
            const errorBody = await response.json().catch(() => ({}));
            throw new Error(errorBody.error || `Falha ao consultar o histórico (${response.status}).`);
          }
        } catch (error) {
          if (error instanceof TypeError) payload = await fetchPublicCompanyHistory(ticker, years);
          else throw error;
        }
      }
      if (requestId !== historyRequestId) return;

      const points = (payload.points || []).filter(point => Number.isFinite(point.marketCap) && point.marketCap > 0);
      const current = stocks.find(stock => stock.ticker === ticker);
      const first = points[0];
      $("#oldMarketCap").textContent = first ? shortCurrency(first.marketCap) : "—";
      $("#oldMarketCapDate").textContent = first ? `${dateLabel(first.date)} · fechamento trimestral` : "Sem valor histórico disponível";
      $("#currentMarketCap").textContent = current?.marketCap ? shortCurrency(current.marketCap) : "—";
      $("#currentMarketCapDate").textContent = current?.marketCap && current?.marketTime
        ? `Cotação de ${dateTime(current.marketTime)}`
        : "Valor atual não informado pela fonte";

      if (first && current?.marketCap) {
        const change = (current.marketCap / first.marketCap - 1) * 100;
        const deltaNode = $("#marketCapDelta");
        deltaNode.textContent = percent(change);
        deltaNode.classList.toggle("negative", change < 0);
        $("#marketCapDeltaLabel").textContent = `mudança desde ${dateLabel(first.date)}`;
      } else {
        $("#marketCapDelta").textContent = "—";
        $("#marketCapDeltaLabel").textContent = "variação indisponível";
      }

      $("#oldSharePrice").textContent = first?.price ? `${currency(first.price)} (${dateLabel(first.date)})` : "—";
      $("#currentSharePrice").textContent = current?.price ? currency(current.price) : "—";
      const priceChange = first?.price && current?.price ? (current.price / first.price - 1) * 100 : null;
      const priceDelta = $("#sharePriceDelta");
      priceDelta.textContent = Number.isFinite(priceChange) ? `${percent(priceChange)} no preço da ação` : "";
      priceDelta.style.color = Number.isFinite(priceChange) && priceChange < 0 ? "var(--red)" : "var(--green)";

      const chartPoints = points.map(point => ({ ...point, isCurrent: false }));
      const currentPoint = current?.marketCap
        ? { date: current.marketTime, marketCap: current.marketCap, price: current.price, isCurrent: true }
        : null;
      renderMarketCapChart(chartPoints, currentPoint);
      if (!points.length) {
        nodes.historyEmpty.hidden = false;
        nodes.historyEmpty.textContent = `A fonte não retornou histórico de valor de mercado para ${ticker}.`;
      }
    } catch (error) {
      if (requestId !== historyRequestId) return;
      nodes.historyChart.style.display = "none";
      nodes.historyEmpty.hidden = false;
      nodes.historyEmpty.textContent = error.message || "Não foi possível carregar o histórico da empresa.";
      $("#oldMarketCap").textContent = "—";
      $("#currentMarketCap").textContent = "—";
      $("#marketCapDelta").textContent = "—";
      $("#marketCapDeltaLabel").textContent = "histórico indisponível";
    }
  }

  function setView(view) {
    activeView = view;
    tableView = "all";
    sortBy = view === "dividends" ? "dy" : view === "multiple" ? "pe" : "dy";
    sortDirection = view === "multiple" || view === "watchlist" ? 1 : -1;
    document.querySelectorAll(".nav [data-view]").forEach(button => button.classList.toggle("active", button.dataset.view === view));
    $("#crumbTitle").textContent = VIEW_NAMES[view];
    $("#pageTitle").textContent = VIEW_TITLES[view];
    document.querySelectorAll("[data-table-view]").forEach(tab => tab.classList.toggle("active", tab.dataset.tableView === "all"));
    renderTable();
  }

  function toggleSaved(ticker) {
    if (saved.has(ticker)) saved.delete(ticker);
    else saved.add(ticker);
    try { localStorage.setItem("radar-b3-watchlist", JSON.stringify([...saved])); } catch {}
    updateSummary();
    renderTable();
    showToast(saved.has(ticker) ? `${ticker} adicionada à sua lista.` : `${ticker} removida da sua lista.`);
  }

  function showModal(type) {
    const connect = type === "connect";
    const install = type === "install";
    $("#modalTitle").textContent = connect ? "Adicionar mais ações" : install ? "Instalar no celular" : "Como ler os indicadores";
    $("#modalIntro").textContent = connect
      ? "O app usa a API brapi.dev. Os quatro tickers iniciais funcionam para teste; outros podem exigir uma chave da API."
      : install
        ? "Você pode colocar o Radar B3 na tela inicial e abri-lo como um app."
        : "Estes números ajudam a comparar empresas, mas não garantem que uma ação esteja barata ou que vá pagar dividendos.";
    $(".modal-callout").innerHTML = connect
      ? "<strong>A chave é guardada só no servidor local.</strong> Não publique o arquivo brapi-config.json nem compartilhe sua chave."
      : install
        ? "<strong>O site precisa de internet para atualizar os preços.</strong> A última consulta fica salva neste aparelho."
        : "<strong>Dados informativos, não recomendação.</strong> Cotações podem ter atraso e alguns dados podem faltar.";
    nodes.modalSteps.replaceChildren();
    const steps = connect
      ? [
          ["1", "Crie uma chave gratuita em brapi.dev/dashboard (a frequência e os ativos disponíveis dependem do plano)."],
          ["2", "Copie brapi-config.example.json para brapi-config.json e coloque sua chave no campo apiKey."],
          ["3", "Reinicie o Radar B3. Digite o ticker no campo “Adicionar ticker”; a chave nunca é enviada ao navegador."]
        ]
      : install
        ? [
            ["1", "Android: abra o menu do navegador e escolha “Instalar app” ou “Adicionar à tela inicial”."],
            ["2", "iPhone: no Safari, toque em Compartilhar e escolha “Adicionar à Tela de Início”."],
            ["3", "O app guarda a última consulta, mas precisa de internet para receber preços novos."]
          ]
        : [
          ["1", "Preço/lucro compara o preço da ação com o lucro da empresa. Preço/patrimônio compara o preço com o valor dos bens e recursos da empresa."],
          ["2", "O percentual de pagamento soma dividendos e juros sobre capital próprio (JCP) pagos no último ano e compara com o preço atual. É histórico, não promessa."],
          ["3", "O preço de uma ação, sozinho, não mostra se a empresa está barata. O app não prevê o preço futuro nem recomenda compra."]
          ];
    for (const [number, text] of steps) {
      const item = document.createElement("li");
      const index = document.createElement("span");
      index.className = "list-number";
      index.textContent = number;
      const content = document.createElement("span");
      content.textContent = text;
      item.append(index, content);
      nodes.modalSteps.append(item);
    }
    nodes.modal.hidden = false;
    $("#closeModal").focus();
  }

  async function requestPublicBrapi(endpoint) {
    const response = await fetch(`https://brapi.dev/api/v2/stocks/${endpoint}`, { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) throw new Error("Esse ticker pede uma chave da brapi.dev. No site público, a chave não pode ficar exposta.");
      if (response.status === 403) throw new Error("A brapi.dev não libera esse dado para o plano usado.");
      if (response.status === 429) throw new Error("Muitas consultas seguidas. Espere um pouco e tente novamente.");
      throw new Error(payload.message || `A fonte de dados respondeu com erro (${response.status}).`);
    }
    return payload;
  }

  async function fetchPublicMarket(requestedSymbols) {
    const encoded = encodeURIComponent(requestedSymbols.join(","));
    const end = new Date();
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 365);
    const startDate = start.toISOString().slice(0, 10);
    const endDate = end.toISOString().slice(0, 10);
    const quotesPayload = await requestPublicBrapi(`quote?symbols=${encoded}`);
    const statsPayload = await requestPublicBrapi(`statistics?symbols=${encoded}`).catch(() => ({ results: [] }));
    const dividendsPayload = await requestPublicBrapi(`dividends?symbols=${encoded}&startDate=${startDate}&endDate=${endDate}`).catch(() => ({ results: [] }));
    const statsByTicker = new Map((statsPayload.results || []).map(result => [result.symbol || result.requestedSymbol, result.data || {}]));
    const dividendsByTicker = new Map((dividendsPayload.results || []).map(result => [result.symbol || result.requestedSymbol, result.data || {}]));
    const cutoff = Date.now() - 365 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const results = (quotesPayload.results || []).map(result => {
      const ticker = result.symbol || result.requestedSymbol;
      const quote = result.data || {};
      const stats = statsByTicker.get(ticker) || {};
      const dividends = dividendsByTicker.get(ticker);
      const paidPerShare = dividends ? (dividends.cashDividends || []).reduce((total, item) => {
        const date = item.paymentDate ? Date.parse(item.paymentDate) : NaN;
        const label = String(item.label || "").toUpperCase();
        const accepted = label === "DIVIDENDO" || label === "JCP";
        const rate = Number(item.rate);
        if (!Number.isFinite(date) || date < cutoff || date > now || !accepted || item.verified === false || !Number.isFinite(rate)) return total;
        return total + Math.max(0, rate);
      }, 0) : null;
      const price = quote.regularMarketPrice;
      return {
        ticker,
        company: quote.longName || quote.shortName || ticker,
        price: Number.isFinite(price) ? price : null,
        change: Number.isFinite(quote.regularMarketChangePercent) ? quote.regularMarketChangePercent : null,
        marketCap: Number.isFinite(quote.marketCap) ? quote.marketCap : null,
        previousClose: Number.isFinite(quote.regularMarketPreviousClose) ? quote.regularMarketPreviousClose : null,
        pe: Number.isFinite(stats.trailingPE) ? stats.trailingPE : null,
        pb: Number.isFinite(stats.priceToBook) ? stats.priceToBook : null,
        dy: Number.isFinite(price) && price > 0 && paidPerShare !== null ? paidPerShare / price * 100 : null,
        dividends12m: paidPerShare,
        marketTime: quote.regularMarketTime || null,
        sector: null
      };
    }).filter(stock => stock.price !== null);
    const times = results.map(stock => stock.marketTime).filter(Boolean).sort();
    const warnings = [];
    if (!statsPayload.results?.length) warnings.push("Os números de preço/lucro e preço/patrimônio não vieram da fonte.");
    if (!dividendsPayload.results?.length) warnings.push("O histórico de dividendos ainda não está disponível.");
    return {
      provider: "brapi.dev",
      authenticated: false,
      receivedAt: new Date().toISOString(),
      marketTime: times.at(-1) || null,
      warnings,
      results
    };
  }

  async function fetchPublicCompanyHistory(ticker, years) {
    const start = new Date();
    start.setUTCFullYear(start.getUTCFullYear() - years);
    const startDate = start.toISOString().slice(0, 10);
    const payload = await requestPublicBrapi(
      `statistics?symbols=${encodeURIComponent(ticker)}&mode=history&period=quarterly&startDate=${startDate}`
    );
    const result = (payload.results || []).find(item => (item.symbol || item.requestedSymbol) === ticker);
    const history = Array.isArray(result?.data) ? result.data : [];
    return {
      ticker,
      years,
      points: history.map(item => ({
        date: item.endDate || null,
        marketCap: Number.isFinite(item.marketCap) ? item.marketCap : null,
        price: Number.isFinite(item.price) ? item.price : null
      })).filter(item => item.date && (item.marketCap !== null || item.price !== null))
        .sort((a, b) => a.date.localeCompare(b.date))
    };
  }

  async function loadMarket({ silent = false } = {}) {
    if (!silent) {
      nodes.refresh.disabled = true;
      nodes.refresh.querySelector(".connect-label").textContent = "Atualizando…";
      setStatus("loading", "Consultando brapi.dev…", "Buscando cotações e indicadores da sua lista.");
    }
    try {
      const query = encodeURIComponent(symbols.join(","));
      let payload;
      if (!hasLocalServer) {
        payload = await fetchPublicMarket(symbols);
      } else {
        try {
          const response = await fetch(`/api/market?symbols=${query}`, { cache: "no-store" });
          if (response.ok) {
            payload = await response.json();
          } else if (response.status === 404) {
            payload = await fetchPublicMarket(symbols);
          } else {
            const errorBody = await response.json().catch(() => ({}));
            throw new Error(errorBody.error || `Falha ao consultar dados (${response.status}).`);
          }
        } catch (error) {
          if (error instanceof TypeError) payload = await fetchPublicMarket(symbols);
          else throw error;
        }
      }

      try { localStorage.setItem("radar-b3-last-market", JSON.stringify(payload)); } catch {}
      authenticated = payload.authenticated === true;
      stocks = (payload.results || []).map(item => ({
        ...item,
        company: COMPANY_INFO[item.ticker]?.company || item.company || item.ticker,
        sector: COMPANY_INFO[item.ticker]?.sector || item.sector || "—"
      }));
      const returnedSymbols = new Set(stocks.map(stock => stock.ticker));
      const missing = symbols.filter(symbol => !returnedSymbols.has(symbol));
      renderAll();
      loadCompanyHistory();

      const marketDate = dateTime(payload.marketTime);
      const receivedDate = dateTime(payload.receivedAt);
      nodes.clock.textContent = `FONTE RECEBIDA ${receivedDate}`;
      nodes.quoteTimestamp.textContent = payload.marketTime ? `Pregão: ${marketDate}` : "Horário do pregão indisponível";
      $("#sidebarSource").textContent = authenticated
        ? "Chave guardada no servidor local."
        : "Fonte pública; para outros tickers pode ser necessária uma chave.";
      if (payload.warnings?.length) {
        setStatus("delayed", "Dados com atraso; alguns números não chegaram.", payload.warnings.join(" "));
      } else if (missing.length) {
        setStatus("delayed", "Dados com atraso; algumas ações não carregaram.", `Sem dados para: ${missing.join(", ")}. Confira o código da ação ou a chave.`);
      } else {
        setStatus("delayed", "Cotações com atraso — não são ao vivo.", `A brapi atualiza conforme o plano. No gratuito, pode atrasar cerca de 30 minutos. Horário informado: ${marketDate}.`);
      }
      if (!silent) showToast("Dados de mercado atualizados.");
    } catch (error) {
      if (stocks.length) {
        let lastSeen = "horário desconhecido";
        try {
          const cached = JSON.parse(localStorage.getItem("radar-b3-last-market") || "null");
          if (cached?.receivedAt) lastSeen = dateTime(cached.receivedAt);
        } catch {}
        setStatus("offline", "Sem atualização. Mostrando a última consulta.", `${error.message || "Verifique a internet."} Última consulta: ${lastSeen}.`);
        renderAll();
      } else {
        setStatus("offline", "Não foi possível carregar os dados.", error.message || "Verifique a conexão e tente novamente.");
        nodes.marketSnapshot.innerHTML = "";
        const placeholder = document.createElement("div");
        placeholder.className = "snapshot-placeholder";
        placeholder.textContent = "Confira a conexão com a internet e tente novamente.";
        nodes.marketSnapshot.append(placeholder);
        nodes.rows.replaceChildren();
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 8;
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = error.message || "Sem conexão com a fonte de dados.";
        cell.append(empty);
        row.append(cell);
        nodes.rows.append(row);
        $("#resultsLabel").textContent = "Sem dados de mercado";
      }
      if (!silent) showToast(error.message || "Erro ao consultar a brapi.dev.");
    } finally {
      nodes.refresh.disabled = false;
      nodes.refresh.querySelector(".connect-label").textContent = "Atualizar cotações";
    }
  }

  async function addTicker(event) {
    event.preventDefault();
    const ticker = nodes.newTicker.value.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(ticker)) {
      showToast("Digite um ticker válido, como ABEV3.");
      return;
    }
    if (symbols.includes(ticker)) {
      showToast(`${ticker} já está no radar.`);
      return;
    }
    if (symbols.length >= 20) {
      showToast("O limite local é de 20 tickers; remova algum antes de adicionar.");
      return;
    }
    const previous = symbols.slice();
    symbols.push(ticker);
    nodes.newTicker.value = "";
    await loadMarket();
    if (!stocks.some(stock => stock.ticker === ticker)) {
      symbols = previous;
      showToast(`${ticker} não foi adicionado. Talvez a brapi.dev exija uma chave ou outro plano.`);
      return;
    }
    try { localStorage.setItem("radar-b3-symbols", JSON.stringify(symbols)); } catch {}
    showToast(`${ticker} adicionado ao radar.`);
  }

  function tickersFromLocalStorage() {
    try { localStorage.setItem("radar-b3-symbols", JSON.stringify(symbols)); } catch {}
  }

  function restoreLastMarket() {
    try {
      const cached = JSON.parse(localStorage.getItem("radar-b3-last-market") || "null");
      if (!Array.isArray(cached?.results) || !cached.results.length) return;
      authenticated = cached.authenticated === true;
      stocks = cached.results.map(item => ({
        ...item,
        company: COMPANY_INFO[item.ticker]?.company || item.company || item.ticker,
        sector: COMPANY_INFO[item.ticker]?.sector || item.sector || "—"
      }));
      renderAll();
      nodes.clock.textContent = `ÚLTIMA CONSULTA ${dateTime(cached.receivedAt)}`;
      setStatus("loading", "Exibindo os últimos dados salvos.", "Tentando buscar preços atualizados.");
      loadCompanyHistory();
    } catch {}
  }

  function setupInstallButton() {
    const alreadyInstalled = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    if (!nodes.installButton || alreadyInstalled) return;
    nodes.installButton.hidden = false;
    window.addEventListener("beforeinstallprompt", event => {
      event.preventDefault();
      deferredInstallPrompt = event;
    });
    nodes.installButton.addEventListener("click", async () => {
      if (!deferredInstallPrompt) {
        showModal("install");
        return;
      }
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (choice?.outcome === "accepted") showToast("Radar B3 instalado.");
    });
    window.addEventListener("appinstalled", () => {
      nodes.installButton.hidden = true;
      showToast("Radar B3 instalado.");
    });
  }

  document.querySelectorAll(".nav [data-view]").forEach(button => button.addEventListener("click", () => setView(button.dataset.view)));
  document.querySelectorAll("[data-table-view]").forEach(button => button.addEventListener("click", () => {
    tableView = button.dataset.tableView;
    activeView = "overview";
    sortBy = tableView === "dividends" ? "dy" : tableView === "multiple" ? "pe" : "price";
    sortDirection = tableView === "multiple" ? 1 : -1;
    document.querySelectorAll(".nav [data-view]").forEach(nav => nav.classList.toggle("active", nav.dataset.view === "overview"));
    $("#crumbTitle").textContent = VIEW_NAMES[tableView] || VIEW_NAMES.overview;
    $("#pageTitle").textContent = tableView === "all" ? VIEW_TITLES.overview : VIEW_TITLES[tableView] || VIEW_TITLES.overview;
    document.querySelectorAll("[data-table-view]").forEach(tab => tab.classList.toggle("active", tab === button));
    renderTable();
  }));
  document.querySelectorAll("[data-sort]").forEach(button => button.addEventListener("click", () => {
    const key = button.dataset.sort;
    sortDirection = sortBy === key ? -sortDirection : (key === "pe" || key === "pb" || key === "price" ? 1 : -1);
    sortBy = key;
    renderTable();
  }));
  nodes.search.addEventListener("input", renderTable);
  nodes.priceFilter.addEventListener("change", renderTable);
  nodes.addForm.addEventListener("submit", addTicker);
  nodes.refresh.addEventListener("click", () => loadMarket());
  nodes.historyTicker.addEventListener("change", loadCompanyHistory);
  nodes.historyYears.addEventListener("change", loadCompanyHistory);
  nodes.calcTicker.addEventListener("change", calculateDividends);
  nodes.calcAmount.addEventListener("input", calculateDividends);
  $("#setupButton").addEventListener("click", () => showModal("connect"));
  $("#criteriaButton").addEventListener("click", () => showModal("criteria"));
  $("#footerCriteria").addEventListener("click", () => showModal("criteria"));
  $("#closeModal").addEventListener("click", () => { nodes.modal.hidden = true; });
  $("#modalDone").addEventListener("click", () => { nodes.modal.hidden = true; });
  nodes.modal.addEventListener("click", event => { if (event.target === nodes.modal) nodes.modal.hidden = true; });
  document.addEventListener("keydown", event => { if (event.key === "Escape") nodes.modal.hidden = true; });

  try { localStorage.setItem("radar-b3-watchlist", JSON.stringify([...saved])); } catch {}
  tickersFromLocalStorage();
  restoreLastMarket();
  setupInstallButton();
  if ("serviceWorker" in navigator && (location.protocol === "https:" || hasLocalServer)) {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
  }
  loadMarket();
  autoRefreshTimer = setInterval(() => loadMarket({ silent: true }), 30 * 60 * 1000);
  window.addEventListener("beforeunload", () => clearInterval(autoRefreshTimer));
})();
