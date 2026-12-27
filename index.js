const PAY_TO = "0xdaaaf869248d250c725ba341898953516c6cb657";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const FACILITATOR = "https://facilitator.payai.network";
const COINS = { BTC: "bitcoin", ETH: "ethereum", SOL: "solana", USDC: "usd-coin", XRP: "ripple", DOGE: "dogecoin" };
const DESC = "Crypto spot price in USD and IDR (BTC, ETH, SOL, USDC, XRP, DOGE). $0.009 per request via x402.";
function send(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE", ...headers });
  res.end(JSON.stringify(body));
}
function offer(req) {
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const resource = { url: `https://${host}/api/price`, description: DESC, mimeType: "application/json", serviceName: "Toserba Crypto Price API", tags: ["crypto", "price", "market-data"] };
  const accepts = [{ scheme: "exact", network: "eip155:8453", amount: "9000", asset: USDC_BASE, payTo: PAY_TO, maxTimeoutSeconds: 60, extra: { name: "USD Coin", version: "2" } }];
  const extensions = { bazaar: { info: { input: { type: "http", method: "GET", queryParams: { symbol: { type: "string", enum: Object.keys(COINS), default: "ETH", description: "Crypto symbol" } } }, output: { type: "json", example: { symbol: "ETH", usd: 3000, idr: 48000000, usd24hChange: 1.2, source: "CoinGecko", timestamp: "2026-12-27T00:00:00.000Z" } } }, schema: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", properties: { input: { type: "object", properties: { type: { type: "string", const: "http" }, method: { type: "string", const: "GET" }, queryParams: { type: "object" } }, required: ["type", "method"] }, output: { type: "object", properties: { type: { type: "string", const: "json" }, example: { type: "object" } } } }, required: ["input", "output"] } } };
  return { resource, accepts, extensions };
}
function challenge(req, res, error) {
  const o = offer(req);
  const body = { x402Version: 2, error, resource: o.resource, accepts: o.accepts, extensions: o.extensions };
  return send(res, 402, body, { "payment-required": Buffer.from(JSON.stringify(body)).toString("base64") });
}
async function facilitator(path, paymentPayload, paymentRequirements) {
  const r = await fetch(FACILITATOR + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements }) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
export default async function handler(req, res) {
  const url = new URL(req.url, "https://example.com");
  if (req.method === "OPTIONS") { res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "PAYMENT-SIGNATURE, X-PAYMENT, Content-Type", "access-control-allow-methods": "GET, OPTIONS", "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE" }); return res.end(); }
  if (url.pathname === "/health") return send(res, 200, { ok: true, service: "toserba-crypto-price", network: "eip155:8453", priceUsdc: "0.009", x402Version: 2 });
  if (url.pathname === "/openapi.json") return send(res, 200, { openapi: "3.0.3", info: { title: "Toserba Crypto Price API", version: "1.0.0", description: DESC }, servers: [{ url: `https://${req.headers["x-forwarded-host"] || req.headers.host}` }], paths: { "/api/price": { get: { operationId: "getCryptoPrice", summary: "Get crypto spot price", parameters: [{ name: "symbol", in: "query", required: false, schema: { type: "string", enum: Object.keys(COINS), default: "ETH" } }], responses: { "200": { description: "Price in USD and IDR" }, "402": { description: "Payment required (x402 v2)" } } } } } });
  if (url.pathname === "/") return send(res, 200, { service: "Toserba Crypto Price API", endpoint: "/api/price?symbol=ETH", price: "$0.009 USDC on Base via x402 v2", openapi: "/openapi.json", health: "/health" });
  if (url.pathname !== "/api/price") return send(res, 404, { error: "not_found" });
  const payment = req.headers["payment-signature"] || req.headers["x-payment"];
  if (!payment) return challenge(req, res, "PAYMENT-SIGNATURE header is required");
  let payload;
  try { payload = JSON.parse(Buffer.from(payment, "base64").toString("utf8")); } catch { return challenge(req, res, "Invalid payment header"); }
  const reqs = offer(req).accepts[0];
  const verify = await facilitator("/verify", payload, reqs);
  if (!verify.body.isValid) return challenge(req, res, verify.body.invalidReason || "Payment verification failed");
  const settle = await facilitator("/settle", payload, reqs);
  if (!settle.body.success) return challenge(req, res, settle.body.errorReason || "Payment settlement failed");
  const symbol = (url.searchParams.get("symbol") || "ETH").toUpperCase();
  const id = COINS[symbol] || "ethereum";
  const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd,idr&include_24hr_change=true`);
  const data = await r.json();
  const p = data[id] || {};
  const enc = Buffer.from(JSON.stringify(settle.body)).toString("base64");
  return send(res, 200, { symbol: COINS[symbol] ? symbol : "ETH", usd: p.usd ?? null, idr: p.idr ?? null, usd24hChange: p.usd_24h_change ?? null, source: "CoinGecko", timestamp: new Date().toISOString() }, { "payment-response": enc, "x-payment-response": enc });
}
