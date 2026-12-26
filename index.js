
const PAY_TO = "0xdaaaf869248d250c725ba341898953516c6cb657";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const FACILITATOR = "https://facilitator.payai.network";
const COINS = { BTC: "bitcoin", ETH: "ethereum", SOL: "solana", USDC: "usd-coin", XRP: "ripple", DOGE: "dogecoin" };

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", ...headers });
  res.end(JSON.stringify(body));
}
function requirements(req) {
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return {
    scheme: "exact", network: "base", maxAmountRequired: "10000",
    resource: `https://${host}/api/price`,
    description: "Crypto spot price in USD and IDR (BTC, ETH, SOL, USDC, XRP, DOGE). $0.01 per request via x402.",
    mimeType: "application/json", payTo: PAY_TO, maxTimeoutSeconds: 60,
    asset: USDC_BASE, extra: { name: "USD Coin", version: "2" }
  };
}
async function facilitator(path, paymentPayload, paymentRequirements) {
  const r = await fetch(FACILITATOR + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ x402Version: 1, paymentPayload, paymentRequirements }) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
export default async function handler(req, res) {
  const url = new URL(req.url, "https://example.com");
  if (req.method === "OPTIONS") { res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "X-PAYMENT, Content-Type", "access-control-allow-methods": "GET, OPTIONS" }); return res.end(); }
  if (url.pathname === "/health") return send(res, 200, { ok: true, service: "toserba-crypto-price", network: "base", priceUsdc: "0.01" });
  if (url.pathname === "/openapi.json") return send(res, 200, { openapi: "3.0.3", info: { title: "Toserba Crypto Price API", version: "1.0.0", description: "Crypto spot prices via x402. $0.01 USDC on Base per request." }, paths: { "/api/price": { get: { summary: "Get crypto spot price", parameters: [{ name: "symbol", in: "query", required: false, schema: { type: "string", enum: Object.keys(COINS), default: "ETH" } }], responses: { "200": { description: "Price in USD and IDR" }, "402": { description: "Payment required (x402)" } } } } } });
  if (url.pathname === "/" ) return send(res, 200, { service: "Toserba Crypto Price API", endpoint: "/api/price?symbol=ETH", price: "$0.01 USDC on Base via x402", openapi: "/openapi.json", health: "/health" });
  if (url.pathname !== "/api/price") return send(res, 404, { error: "not_found" });
  const reqs = requirements(req);
  const payment = req.headers["x-payment"];
  if (!payment) return send(res, 402, { x402Version: 1, error: "X-PAYMENT header is required", accepts: [reqs] });
  let payload;
  try { payload = JSON.parse(Buffer.from(payment, "base64").toString("utf8")); } catch { return send(res, 402, { x402Version: 1, error: "Invalid X-PAYMENT header", accepts: [reqs] }); }
  const verify = await facilitator("/verify", payload, reqs);
  if (!verify.body.isValid) return send(res, 402, { x402Version: 1, error: verify.body.invalidReason || "Payment verification failed", accepts: [reqs] });
  const settle = await facilitator("/settle", payload, reqs);
  if (!settle.body.success) return send(res, 402, { x402Version: 1, error: settle.body.errorReason || "Payment settlement failed", accepts: [reqs] });
  const symbol = (url.searchParams.get("symbol") || "ETH").toUpperCase();
  const id = COINS[symbol] || "ethereum";
  const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd,idr&include_24hr_change=true`);
  const data = await r.json();
  const p = data[id] || {};
  return send(res, 200, { symbol: COINS[symbol] ? symbol : "ETH", usd: p.usd ?? null, idr: p.idr ?? null, usd24hChange: p.usd_24h_change ?? null, source: "CoinGecko", timestamp: new Date().toISOString() }, { "x-payment-response": Buffer.from(JSON.stringify(settle.body)).toString("base64") });
}
