// Servidor local do Radar B3. Requer Node.js 18+ (fetch nativo).
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || "127.0.0.1";
const CONFIG_FILE = path.join(ROOT, "brapi-config.json");
const DEFAULT_SYMBOLS = ["PETR4", "VALE3", "ITUB4", "MGLU3"];
const MAX_SYMBOLS = 20;
const QUOTE_CACHE_MS = Number(process.env.QUOTE_CACHE_MS) || 15 * 60 * 1000;
const FUNDAMENTALS_CACHE_MS = 12 * 60 * 60 * 1000;
const DIVIDENDS_CACHE_MS = 12 * 60 * 60 * 1000;
const cache = new Map();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml"
};

function getApiKey() {
  if (process.env.BRAPI_API_KEY) return process.env.BRAPI_API_KEY.trim();
  try {
    const config = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    return typeof config.apiKey === "string" ? config.apiKey.trim() : "";
  } catch {
    return "";
  }
}

function sendJson(res, status, value) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(value));
}

function getCached(key, ttl, loader) {
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;

  const entry = { expiresAt: Date.now() + ttl, promise: null };
  entry.promise = loader().catch(error => {
    if (cache.get(key) === entry) cache.delete(key);
    throw error;
  });
  cache.set(key, entry);
  return entry.promise;
}

async function requestBrapi(endpoint) {
  const headers = { Accept: "application/json" };
  const apiKey = getApiKey();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let response;
  try {
    response = await fetch(`https://brapi.dev/api${endpoint}`, {
      headers,
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    const error = new Error("Não foi possível conectar à brapi.dev. Verifique a internet e tente novamente.");
    error.status = 502;
    throw error;
  }

  let body = {};
  try { body = await response.json(); } catch {}
  if (!response.ok) {
    const status = response.status;
    let message = `A brapi.dev respondeu com erro (${status}).`;
    if (status === 401) message = "A brapi.dev exige uma chave válida para esse ticker. Configure sua chave no arquivo brapi-config.json.";
    if (status === 403) message = "O plano da brapi.dev não inclui esses dados ou a quantidade de tickers solicitada.";
    if (status === 404) message = "Não encontrei cotação para os tickers informados.";
    if (status === 429) message = "Limite de consultas da brapi.dev atingido. Aguarde antes de atualizar.";
    const error = new Error(message);
    error.status = status === 401 || status === 403 || status === 404 || status === 429 ? status : 502;
    throw error;
  }
  return body;
}

function latestDividendDateRange() {
  const end = new Date();
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 365);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10)
  };
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function getMarket(symbols) {
  const encoded = encodeURIComponent(symbols.join(","));
  const quoteKey = `quote:${symbols.join(",")}`;
  const statsKey = `stats:${symbols.join(",")}`;
  const range = latestDividendDateRange();
  const dividendKey = `dividends:${symbols.join(",")}:${range.startDate}:${range.endDate}`;

  const quotePayload = await getCached(quoteKey, QUOTE_CACHE_MS, () =>
    requestBrapi(`/v2/stocks/quote?symbols=${encoded}`)
  );
  let statsResult;
  try {
    statsResult = {
      status: "fulfilled",
      value: await getCached(statsKey, FUNDAMENTALS_CACHE_MS, () =>
        requestBrapi(`/v2/stocks/statistics?symbols=${encoded}`)
      )
    };
  } catch (reason) {
    statsResult = { status: "rejected", reason };
  }
  let dividendsResult;
  try {
    dividendsResult = {
      status: "fulfilled",
      value: await getCached(dividendKey, DIVIDENDS_CACHE_MS, () =>
        requestBrapi(`/v2/stocks/dividends?symbols=${encoded}&startDate=${range.startDate}&endDate=${range.endDate}`)
      )
    };
  } catch (reason) {
    dividendsResult = { status: "rejected", reason };
  }

  const quotes = quotePayload.results || [];
  const stats = statsResult.status === "fulfilled" ? (statsResult.value.results || []) : [];
  const dividendResults = dividendsResult.status === "fulfilled" ? (dividendsResult.value.results || []) : [];
  const statsBySymbol = new Map(stats.map(item => [item.symbol || item.requestedSymbol, item.data || {}]));
  const dividendsBySymbol = new Map(dividendResults.map(item => [item.symbol || item.requestedSymbol, item.data || {}]));
  const cutoff = Date.now() - 365 * 24 * 60 * 60 * 1000;
  const now = Date.now();

  const results = quotes.map(item => {
    const symbol = item.symbol || item.requestedSymbol;
    const quote = item.data || {};
    const fundamentals = statsBySymbol.get(symbol) || {};
    const dividendData = dividendsBySymbol.get(symbol);
    const cashDividends = dividendData?.cashDividends || [];
    const dividends12m = dividendData ? cashDividends.reduce((total, event) => {
      const eventDate = event.paymentDate ? Date.parse(event.paymentDate) : NaN;
      const label = String(event.label || "").toUpperCase();
      const isCash = label === "DIVIDENDO" || label === "JCP";
      if (!Number.isFinite(eventDate) || eventDate < cutoff || eventDate > now || !isCash || event.verified === false) return total;
      const rate = Number(event.rate);
      return total + (Number.isFinite(rate) && rate > 0 ? rate : 0);
    }, 0) : null;
    const price = finiteNumber(quote.regularMarketPrice);
    const change = finiteNumber(quote.regularMarketChangePercent);
    const pe = finiteNumber(fundamentals.trailingPE);
    const pb = finiteNumber(fundamentals.priceToBook);
    return {
      ticker: symbol,
      company: quote.longName || quote.shortName || symbol,
      price,
      change,
      marketCap: finiteNumber(quote.marketCap),
      previousClose: finiteNumber(quote.regularMarketPreviousClose),
      pe,
      pb,
      dy: price !== null && price > 0 && dividends12m !== null ? dividends12m / price * 100 : null,
      dividends12m,
      marketTime: quote.regularMarketTime || null,
      sector: null
    };
  }).filter(item => item.price !== null);

  const warningMessages = [];
  if (statsResult.status === "rejected") warningMessages.push("Os múltiplos P/L e P/VP estão temporariamente indisponíveis.");
  if (dividendsResult.status === "rejected") warningMessages.push("Os proventos dos últimos 12 meses estão temporariamente indisponíveis.");
  const marketTimes = results.map(item => item.marketTime).filter(Boolean).sort();

  return {
    provider: "brapi.dev",
    authenticated: Boolean(getApiKey()),
    receivedAt: new Date().toISOString(),
    marketTime: marketTimes.at(-1) || null,
    quoteCacheMinutes: Math.round(QUOTE_CACHE_MS / 60000),
    warnings: warningMessages,
    results
  };
}

async function getCompanyHistory(symbol, years) {
  const end = new Date();
  const start = new Date(end);
  start.setUTCFullYear(start.getUTCFullYear() - years);
  const startDate = start.toISOString().slice(0, 10);
  const key = `history:${symbol}:${years}`;
  const payload = await getCached(key, 12 * 60 * 60 * 1000, () =>
    requestBrapi(`/v2/stocks/statistics?symbols=${encodeURIComponent(symbol)}&mode=history&period=quarterly&startDate=${startDate}`)
  );
  const result = (payload.results || []).find(item => (item.symbol || item.requestedSymbol) === symbol);
  const rows = Array.isArray(result?.data) ? result.data : [];
  const points = rows.map(row => ({
    date: row.endDate || null,
    marketCap: finiteNumber(row.marketCap),
    price: finiteNumber(row.price),
    sharesOutstanding: finiteNumber(row.sharesOutstanding)
  })).filter(point => point.date && (point.marketCap !== null || point.price !== null))
    .sort((a, b) => a.date.localeCompare(b.date));
  return {
    provider: "brapi.dev",
    ticker: symbol,
    years,
    frequency: "quarterly",
    receivedAt: new Date().toISOString(),
    points
  };
}

function getRequestedSymbols(url) {
  const input = url.searchParams.get("symbols");
  const values = (input ? input.split(",") : DEFAULT_SYMBOLS)
    .map(value => value.trim().toUpperCase())
    .filter(Boolean);
  const unique = [...new Set(values)];
  if (!unique.length || unique.length > MAX_SYMBOLS) {
    const error = new Error(`Informe de 1 a ${MAX_SYMBOLS} tickers.`);
    error.status = 400;
    throw error;
  }
  if (unique.some(value => !/^[A-Z0-9]{4,12}$/.test(value))) {
    const error = new Error("Ticker inválido. Use letras e números, sem espaços ou pontuação.");
    error.status = 400;
    throw error;
  }
  return unique;
}

function serveFile(req, res, pathname) {
  let decodedPath;
  try { decodedPath = decodeURIComponent(pathname); } catch {
    res.writeHead(400).end("Caminho inválido");
    return;
  }
  const requestedPath = decodedPath === "/" ? "/index.html" : decodedPath;
  const file = path.resolve(ROOT, `.${requestedPath}`);
  const relative = path.relative(ROOT, file);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    res.writeHead(403).end("Acesso negado");
    return;
  }
  fs.readFile(file, (error, contents) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Não encontrado");
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[path.extname(file)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": file.endsWith(".html") || file.endsWith(".js") ? "no-cache" : "public, max-age=3600"
    });
    res.end(contents);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  if (url.pathname === "/api/config") {
    if (req.method !== "GET") return sendJson(res, 405, { error: "Use GET." });
    return sendJson(res, 200, { provider: "brapi.dev", authenticated: Boolean(getApiKey()) });
  }
  if (url.pathname === "/api/market") {
    if (req.method !== "GET") return sendJson(res, 405, { error: "Use GET." });
    try {
      const symbols = getRequestedSymbols(url);
      const data = await getMarket(symbols);
      return sendJson(res, 200, data);
    } catch (error) {
      return sendJson(res, error.status || 502, { error: error.message || "Falha ao consultar o mercado." });
    }
  }
  if (url.pathname === "/api/history") {
    if (req.method !== "GET") return sendJson(res, 405, { error: "Use GET." });
    const symbol = String(url.searchParams.get("symbol") || "").trim().toUpperCase();
    const years = Number(url.searchParams.get("years") || 3);
    if (!/^[A-Z0-9]{4,12}$/.test(symbol)) {
      return sendJson(res, 400, { error: "Informe um ticker válido para consultar o histórico." });
    }
    if (![1, 3, 5, 10].includes(years)) {
      return sendJson(res, 400, { error: "Período inválido. Use 1, 3, 5 ou 10 anos." });
    }
    try {
      return sendJson(res, 200, await getCompanyHistory(symbol, years));
    } catch (error) {
      return sendJson(res, error.status || 502, { error: error.message || "Falha ao consultar o histórico da empresa." });
    }
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  serveFile(req, res, url.pathname);
});

server.listen(PORT, HOST, () => {
  console.log(`Radar B3 aberto em http://${HOST}:${PORT}`);
  console.log(getApiKey() ? "Chave brapi.dev carregada no servidor." : "Sem chave: disponíveis os tickers de teste da brapi.dev.");
});
