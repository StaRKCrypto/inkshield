import {
  CHAIN_ID,
  EXPLORER,
  WETH,
  CANONICAL_TOKENS,
  json,
  rpc,
  hexNum,
  normAddr,
  fetchWithTimeout,
  fetchDexScreenerTokens
} from "./_lib.js";

const GT_BASE = "https://api.geckoterminal.com/api/v2/networks/ink";
const V4_POOL_MANAGER = "0x360e68faccca8ca495c1b759fd9eee466db9fb32";
const V4_INIT_TOPIC = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438";
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

// Known active Ink ecosystem tokens so the radar always has rich live pairs alongside newly discovered on-chain pools
const SEED_INK_TOKENS = [
  "0xc7d264d906b488ef6660005af5450c979f58006c", // WIRED
  "0x0200c29006150606b650577bbe7b6248f58470c1", // USDT0
  "0x2d270e6886d130d724215a266106e6832161eaed", // USDC
  "0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98", // kBTC
  "0x4200000000000000000000000000000000000006", // WETH
  "0xe343167631d89b6ffc58b88d6b7fb0228795491d", // USDG
  "0xf1815bd50389c46847f0bda824ec8da914045d14"  // USDC.e
];

function computeQuickBadges(pool) {
  const badges = [];
  const addr = normAddr(pool.base_token?.address);
  if (CANONICAL_TOKENS[addr]) {
    badges.push({ id: "canonical", label: "CANONICAL", tone: "safe" });
    return { badges, quick_risk: "LOW" };
  }
  const liq = Number(pool.liquidity_usd || 0);
  const fdv = Number(pool.fdv_usd || 0);
  const ratio = liq > 0 && fdv > 0 ? fdv / liq : null;
  const buys = Number(pool.buys_24h || 0);
  const sells = Number(pool.sells_24h || 0);
  const ageMin = pool.age_minutes;

  let riskPts = 0;
  if (liq < 3000) { badges.push({ id: "micro_lp", label: "MICRO LP", tone: "critical" }); riskPts += 40; }
  else if (liq < 15000) { badges.push({ id: "thin_lp", label: "THIN LP", tone: "high" }); riskPts += 22; }

  if (ratio != null && ratio > 80) { badges.push({ id: "fdv_trap", label: `FDV ${Math.round(ratio)}x LP`, tone: "high" }); riskPts += 25; }
  if (buys >= 10 && sells === 0) { badges.push({ id: "zero_sells", label: "0 SELLS", tone: "critical" }); riskPts += 45; }
  if (ageMin != null && ageMin < 180) { badges.push({ id: "fresh", label: "FRESH <3H", tone: "medium" }); riskPts += 15; }
  if (badges.length === 0) { badges.push({ id: "active", label: "HEALTHY LP", tone: "safe" }); }

  const quick_risk = riskPts >= 50 ? "CRITICAL" : riskPts >= 30 ? "HIGH" : riskPts >= 15 ? "MEDIUM" : "LOW";
  return { badges, quick_risk };
}

function normGtPool(p, inc, now) {
  const a = p.attributes || {};
  const rel = p.relationships || {};
  const baseId = rel.base_token?.data?.id || "";
  const quoteId = rel.quote_token?.data?.id || "";
  const dexId = rel.dex?.data?.id || "ink-dex";
  const base = inc[baseId] || {};
  const quote = inc[quoteId] || {};
  const baseAddr = normAddr(base.address || baseId.replace(/^ink_/, ""));
  const created = a.pool_created_at ? Date.parse(a.pool_created_at) : null;
  const h24 = a.transactions?.h24 || {};
  const liq = a.reserve_in_usd != null ? Number(a.reserve_in_usd) : 0;
  const fdv = a.fdv_usd != null ? Number(a.fdv_usd) : (a.market_cap_usd != null ? Number(a.market_cap_usd) : null);
  const baseObj = {
    pool_address: a.address,
    pair_name: a.name,
    dex: inc[dexId]?.name || dexId,
    base_token: {
      address: baseAddr,
      symbol: base.symbol || (a.name || "").split(" / ")[0] || "TOKEN",
      name: base.name || base.symbol || "Unknown"
    },
    quote_symbol: quote.symbol || (a.name || "").split(" / ")[1] || "WETH",
    price_usd: a.base_token_price_usd != null ? Number(a.base_token_price_usd) : null,
    price_change_24h: a.price_change_percentage?.h24 != null ? Number(a.price_change_percentage.h24) : null,
    liquidity_usd: liq,
    volume_24h_usd: a.volume_usd?.h24 != null ? Number(a.volume_usd.h24) : 0,
    fdv_usd: fdv,
    fdv_to_lp: liq > 0 && fdv ? Number((fdv / liq).toFixed(1)) : null,
    buys_24h: Number(h24.buys || 0),
    sells_24h: Number(h24.sells || 0),
    age_minutes: created ? Math.max(0, Math.round((now - created) / 60000)) : null,
    pool_created_at: a.pool_created_at || null,
    links: {
      explorer_token: `${EXPLORER}/token/${baseAddr}`,
      dexscreener: `https://dexscreener.com/ink/${a.address}`
    }
  };
  return { ...baseObj, ...computeQuickBadges(baseObj) };
}

function normDexPair(p, now) {
  const baseAddr = normAddr(p.baseToken?.address);
  const liq = Number(p.liquidity?.usd || 0);
  const fdv = p.fdv != null ? Number(p.fdv) : (p.marketCap != null ? Number(p.marketCap) : null);
  const created = p.pairCreatedAt ? Number(p.pairCreatedAt) : null;
  const baseObj = {
    pool_address: p.pairAddress,
    pair_name: `${p.baseToken?.symbol || "?"} / ${p.quoteToken?.symbol || "?"}`,
    dex: p.dexId || "ink-dex",
    base_token: {
      address: baseAddr,
      symbol: p.baseToken?.symbol || "TOKEN",
      name: p.baseToken?.name || p.baseToken?.symbol || "Unknown"
    },
    quote_symbol: p.quoteToken?.symbol || "WETH",
    price_usd: p.priceUsd != null ? Number(p.priceUsd) : null,
    price_change_24h: p.priceChange?.h24 != null ? Number(p.priceChange.h24) : null,
    liquidity_usd: liq,
    volume_24h_usd: Number(p.volume?.h24 || 0),
    fdv_usd: fdv,
    fdv_to_lp: liq > 0 && fdv ? Number((fdv / liq).toFixed(1)) : null,
    buys_24h: Number(p.txns?.h24?.buys || 0),
    sells_24h: Number(p.txns?.h24?.sells || 0),
    age_minutes: created ? Math.max(0, Math.round((now - created) / 60000)) : null,
    pool_created_at: created ? new Date(created).toISOString() : null,
    links: {
      explorer_token: `${EXPLORER}/token/${baseAddr}`,
      dexscreener: p.url || `https://dexscreener.com/ink/${p.pairAddress}`
    }
  };
  return { ...baseObj, ...computeQuickBadges(baseObj) };
}

async function discoverLiveOnchainTokens(blockNum) {
  const found = new Set(SEED_INK_TOKENS);
  try {
    const fromHex = "0x" + Math.max(0, blockNum - 1800).toString(16);
    const toHex = "0x" + blockNum.toString(16);
    const [v4Logs, recentTransfers] = await Promise.all([
      rpc("eth_getLogs", [{ address: V4_POOL_MANAGER, topics: [V4_INIT_TOPIC], fromBlock: fromHex, toBlock: toHex }]).catch(() => []),
      rpc("eth_getLogs", [{ topics: [TRANSFER_TOPIC], fromBlock: "0x" + Math.max(0, blockNum - 35).toString(16), toBlock: toHex }]).catch(() => [])
    ]);
    for (const l of v4Logs || []) {
      if (l.topics?.[2]) found.add("0x" + l.topics[2].slice(-40).toLowerCase());
      if (l.topics?.[3]) found.add("0x" + l.topics[3].slice(-40).toLowerCase());
    }
    const counts = new Map();
    for (const l of recentTransfers || []) {
      const a = normAddr(l.address);
      counts.set(a, (counts.get(a) || 0) + 1);
    }
    const topActive = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 35)
      .map(([a]) => a);
    for (const a of topActive) found.add(a);
  } catch {}
  found.delete("0x0000000000000000000000000000000000000000");
  return Array.from(found).slice(0, 48);
}

export async function onRequestGet() {
  const now = Date.now();
  const sources = [];
  let trending = [];
  let newest = [];
  let blockNumber = null;

  try {
    const blockHex = await rpc("eth_blockNumber").catch(() => null);
    blockNumber = blockHex ? hexNum(blockHex) : null;

    // Try GeckoTerminal first (often succeeds from Cloudflare edge IPs)
    const [gtTrendRes, gtNewRes] = await Promise.all([
      fetchWithTimeout(`${GT_BASE}/trending_pools?include=base_token,quote_token,dex&page=1`, { headers: { accept: "application/json" } }, 3500).catch(() => null),
      fetchWithTimeout(`${GT_BASE}/new_pools?include=base_token,quote_token,dex&page=1`, { headers: { accept: "application/json" } }, 3500).catch(() => null)
    ]);

    if (gtTrendRes && gtTrendRes.ok) {
      const d = await gtTrendRes.json();
      const inc = {};
      for (const i of d.included || []) inc[i.id] = i.attributes || {};
      trending = (d.data || []).map(p => normGtPool(p, inc, now));
      if (trending.length) sources.push("geckoterminal_trending");
    }
    if (gtNewRes && gtNewRes.ok) {
      const d = await gtNewRes.json();
      const inc = {};
      for (const i of d.included || []) inc[i.id] = i.attributes || {};
      newest = (d.data || []).map(p => normGtPool(p, inc, now));
      if (newest.length) sources.push("geckoterminal_new");
    }

    // Always enrich or fallback with direct Ink RPC log discovery + DexScreener live pools
    if (trending.length < 6 || newest.length < 6) {
      const discovered = await discoverLiveOnchainTokens(blockNumber || 64900000);
      const dexPairs = await fetchDexScreenerTokens(discovered);
      const inkPairs = dexPairs.filter(p => p.chainId === "ink" && p.baseToken?.address);

      // Dedupe by pool address
      const seen = new Set([...trending, ...newest].map(p => normAddr(p.pool_address)));
      const normalized = [];
      for (const p of inkPairs) {
        const key = normAddr(p.pairAddress);
        if (seen.has(key)) continue;
        seen.add(key);
        normalized.push(normDexPair(p, now));
      }

      if (normalized.length) {
        sources.push("ink_rpc_dexscreener");
        if (trending.length < 6) {
          const byVol = [...normalized].sort((a, b) => (b.volume_24h_usd - a.volume_24h_usd) || (b.liquidity_usd - a.liquidity_usd));
          trending = [...trending, ...byVol].slice(0, 20);
        }
        if (newest.length < 6) {
          const byAge = [...normalized]
            .filter(p => p.age_minutes != null)
            .sort((a, b) => a.age_minutes - b.age_minutes);
          newest = [...newest, ...byAge].slice(0, 20);
        }
      }
    }

    // Dedupe final lists by base token for clean quick-test pills
    const flaggedCount = [...trending, ...newest].filter(p => p.quick_risk === "HIGH" || p.quick_risk === "CRITICAL").length;

    return json({
      chain: "Ink Mainnet",
      chain_id: CHAIN_ID,
      block_number: blockNumber,
      sources,
      stats: {
        trending_count: trending.length,
        new_pools_count: newest.length,
        flagged_pools: flaggedCount
      },
      trending,
      new_pools: newest,
      updated_at: new Date().toISOString()
    }, 200, 20);
  } catch (err) {
    return json({
      error: "radar_failed",
      message: String(err?.message || err)
    }, 500, 0);
  }
}
