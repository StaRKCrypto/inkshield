// InkShield Core Library — 100% live on-chain Ink Mainnet (Chain ID 57073)
export const CHAIN_ID = 57073;
export const RPCS = [
  "https://rpc-gel.inkonchain.com",
  "https://rpc-qnd.inkonchain.com",
  "https://ink.drpc.org"
];
export const EXPLORER = "https://explorer.inkonchain.com";
export const WETH = "0x4200000000000000000000000000000000000006";
export const ZERO_ADDR = "0x0000000000000000000000000000000000000000";
export const DEAD_ADDR = "0x000000000000000000000000000000000000dead";
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

// EIP-1967 standard storage slots
export const EIP1967_IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
export const EIP1967_ADMIN_SLOT = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";
export const EIP1967_BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";

export const CANONICAL_TOKENS = {
  "0x4200000000000000000000000000000000000006": { symbol: "WETH", name: "Wrapped Ether", tier: "canonical" },
  "0x0200c29006150606b650577bbe7b6248f58470c1": { symbol: "USDT0", name: "USDT0", tier: "canonical" },
  "0x2d270e6886d130d724215a266106e6832161eaed": { symbol: "USDC", name: "USD Coin", tier: "canonical" },
  "0xe343167631d89b6ffc58b88d6b7fb0228795491d": { symbol: "USDG", name: "Global Dollar", tier: "canonical" },
  "0xf1815bd50389c46847f0bda824ec8da914045d14": { symbol: "USDC.e", name: "Bridged USDC", tier: "canonical" },
  "0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98": { symbol: "kBTC", name: "Kraken Wrapped BTC", tier: "canonical" }
};

export function isValidAddress(addr) {
  return typeof addr === "string" && /^0x[0-9a-fA-F]{40}$/.test(addr.trim());
}

export function normAddr(addr) {
  return (addr || "").trim().toLowerCase();
}

export function json(obj, status = 200, maxAge = 15) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "cache-control": `public, max-age=${maxAge}`,
      "x-inkshield-chain": String(CHAIN_ID),
      "x-powered-by": "InkShield/1.0 (MIT Open Source)"
    }
  });
}

export async function rpc(method, params = []) {
  let lastErr;
  for (const url of RPCS) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
      });
      if (!r.ok) { lastErr = new Error("rpc_" + r.status); continue; }
      const d = await r.json();
      if (d.error) { lastErr = new Error(d.error.message || "rpc_error"); continue; }
      return d.result;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("rpc_failed");
}

export async function rpcBatch(calls) {
  if (!calls.length) return [];
  const payload = calls.map((c, i) => ({
    jsonrpc: "2.0",
    id: i,
    method: c.method,
    params: c.params || []
  }));
  let lastErr;
  for (const url of RPCS) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!r.ok) { lastErr = new Error("rpc_batch_" + r.status); continue; }
      const arr = await r.json();
      if (!Array.isArray(arr)) { lastErr = new Error("batch_invalid"); continue; }
      const out = new Array(calls.length).fill(null);
      for (const item of arr) {
        if (typeof item.id === "number") out[item.id] = item.error ? null : item.result;
      }
      return out;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("rpc_batch_failed");
}

export function hexNum(h) {
  return h && h !== "0x" ? parseInt(h, 16) : 0;
}

export function hexBig(h) {
  try {
    return h && h !== "0x" ? BigInt(h) : 0n;
  } catch {
    return 0n;
  }
}

export function decodeAddressWord(hex) {
  if (!hex || typeof hex !== "string" || hex.length < 42) return null;
  const clean = hex.replace(/^0x/, "").toLowerCase();
  if (clean.length < 40) return null;
  const addr = "0x" + clean.slice(-40);
  if (addr === ZERO_ADDR) return null;
  return addr;
}

export function decodeBoolWord(hex) {
  if (!hex || hex === "0x") return null;
  try {
    return BigInt(hex) !== 0n;
  } catch {
    return null;
  }
}

export function decodeString(hex) {
  if (!hex || hex === "0x" || hex.length < 66) return null;
  try {
    const b = hex.slice(2);
    let rawHex = "";
    if (b.length === 64) {
      rawHex = b;
    } else if (b.length >= 128) {
      const offset = parseInt(b.slice(0, 64), 16) * 2;
      if (offset + 64 <= b.length) {
        const len = parseInt(b.slice(offset, offset + 64), 16);
        rawHex = b.slice(offset + 64, offset + 64 + len * 2);
      } else {
        rawHex = b.slice(0, 64);
      }
    }
    const bytes = [];
    for (let i = 0; i < rawHex.length; i += 2) {
      const v = parseInt(rawHex.slice(i, i + 2), 16);
      if (v !== 0) bytes.push(v);
    }
    const str = new TextDecoder().decode(new Uint8Array(bytes)).replace(/[\x00-\x1f\x7f]/g, "").trim();
    return str || null;
  } catch {
    return null;
  }
}

export function formatUnits(val, decimals = 18) {
  if (val == null) return null;
  const d = Math.max(0, Math.min(36, Number(decimals) || 0));
  const neg = val < 0n;
  const v = neg ? -val : val;
  const base = 10n ** BigInt(d);
  const whole = v / base;
  const frac = (v % base).toString().padStart(d, "0").replace(/0+$/, "").slice(0, 6);
  return (neg ? "-" : "") + whole.toString() + (frac ? "." + frac : "");
}

// Known high-signal EVM 4-byte function selectors for grifter / rug-pull detection
export const RISK_SELECTORS = {
  "40c10f19": { name: "mint(address,uint256)", category: "mint", severity: "high", label: "Arbitrary Mint", desc: "Contract contains mint(address,uint256) selector — privileged actor may dilute supply." },
  "a0712d68": { name: "mint(uint256)", category: "mint", severity: "high", label: "Unrestricted Mint", desc: "Contract contains mint(uint256) selector." },
  "f9f92be4": { name: "blacklist(address)", category: "blacklist", severity: "high", label: "Address Blacklist", desc: "Contract can blacklist holder addresses and block sells." },
  "0ecb93c0": { name: "addBlacklist(address)", category: "blacklist", severity: "high", label: "Blacklist Trap", desc: "Contract exposes addBlacklist(address) selector." },
  "153b0d1e": { name: "setBlacklist(address,bool)", category: "blacklist", severity: "high", label: "Blacklist Toggle", desc: "Contract can toggle blacklist status per wallet." },
  "44337ea1": { name: "blacklistAddress(address,bool)", category: "blacklist", severity: "high", label: "Blacklist Toggle", desc: "Contract can blacklist wallets from transferring." },
  "8d1fdf2f": { name: "freeze(address)", category: "blacklist", severity: "high", label: "Account Freeze", desc: "Contract can freeze individual user balances." },
  "b9e93700": { name: "setBot(address,bool)", category: "blacklist", severity: "high", label: "Anti-Bot Blocklist", desc: "Contract can flag wallets as bots to block transfers." },
  "8456cb59": { name: "pause()", category: "pause", severity: "medium", label: "Pausable Transfers", desc: "Contract includes pause() — transfers can be halted." },
  "16c38b3c": { name: "setPaused(bool)", category: "pause", severity: "medium", label: "Pausable State", desc: "Contract can pause token transfers via setPaused(bool)." },
  "8a8c523c": { name: "enableTrading()", category: "honeypot", severity: "medium", label: "Trading Gate", desc: "Contract gates trading via enableTrading()." },
  "8f70ccf7": { name: "setTrading(bool)", category: "honeypot", severity: "high", label: "Trading Kill-Switch", desc: "Owner can disable trading on demand via setTrading(bool)." },
  "69fe0e2d": { name: "setFee(uint256)", category: "tax", severity: "high", label: "Mutable Fee", desc: "Contract can modify transfer fee dynamically (potential 99% sell tax)." },
  "61d027b3": { name: "setTax(uint256)", category: "tax", severity: "high", label: "Mutable Tax", desc: "Contract can alter swap tax dynamically." },
  "76856557": { name: "setBuyFee(uint256)", category: "tax", severity: "medium", label: "Mutable Buy Tax", desc: "Contract allows modifying buy tax." },
  "024c2ddd": { name: "setSellFee(uint256)", category: "tax", severity: "high", label: "Mutable Sell Tax", desc: "Contract allows modifying sell tax (classic honeypot vector)." },
  "ec28438a": { name: "setMaxTxAmount(uint256)", category: "limit", severity: "medium", label: "Max Tx Limit", desc: "Owner can throttle max transaction size to block exits." },
  "31c2d847": { name: "setMaxWalletSize(uint256)", category: "limit", severity: "low", label: "Max Wallet Cap", desc: "Contract enforces configurable max wallet size." },
  "3659cfe6": { name: "upgradeTo(address)", category: "proxy", severity: "high", label: "UUPS Upgradeable", desc: "Contract bytecode can be swapped via upgradeTo(address)." },
  "4f1ef286": { name: "upgradeToAndCall(address,bytes)", category: "proxy", severity: "high", label: "UUPS Upgradeable", desc: "Contract logic can be upgraded via upgradeToAndCall." },
  "f2fde38b": { name: "transferOwnership(address)", category: "ownership", severity: "info", label: "Ownable", desc: "Standard Ownable pattern present." },
  "715018a6": { name: "renounceOwnership()", category: "ownership", severity: "info", label: "Renounceable", desc: "Contract supports renounceOwnership()." }
};

/**
 * Pure-JS EVM bytecode scanner: walks opcodes accurately (skipping PUSH1..PUSH32 data bytes)
 * to extract 4-byte function selectors, EIP-1167 clones, DELEGATECALL, and SELFDESTRUCT.
 */
export function analyzeBytecode(hexCode) {
  if (!hexCode || hexCode === "0x" || hexCode.length <= 2) {
    return {
      isContract: false,
      byteSize: 0,
      isEip1167Clone: false,
      cloneTarget: null,
      hasDelegatecall: false,
      hasSelfdestruct: false,
      hasCreate2: false,
      selectors: [],
      riskMatches: []
    };
  }
  const clean = hexCode.startsWith("0x") ? hexCode.slice(2).toLowerCase() : hexCode.toLowerCase();
  const byteSize = clean.length / 2;

  // Check EIP-1167 minimal proxy pattern: 363d3d373d3d3d363d73<20-byte-addr>5af43d82803e903d91602b57fd5bf3
  let isEip1167Clone = false;
  let cloneTarget = null;
  const cloneIdx = clean.indexOf("363d3d373d3d3d363d73");
  if (cloneIdx !== -1 && clean.length >= cloneIdx + 20 + 40) {
    isEip1167Clone = true;
    cloneTarget = "0x" + clean.slice(cloneIdx + 20, cloneIdx + 60);
  }

  const selectorSet = new Set();
  let hasDelegatecall = false;
  let hasSelfdestruct = false;
  let hasCreate2 = false;

  // Walk bytecode opcodes up to metadata boundary (or full length capped at 48KB for safety)
  const maxBytes = Math.min(byteSize, 49152);
  let i = 0;
  while (i < maxBytes) {
    const op = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (op === 0xf4) hasDelegatecall = true;
    else if (op === 0xff) hasSelfdestruct = true;
    else if (op === 0xf5) hasCreate2 = true;

    if (op >= 0x60 && op <= 0x7f) {
      const pushLen = op - 0x5f;
      if (pushLen === 4 && i + 5 <= maxBytes) {
        const sel = clean.slice((i + 1) * 2, (i + 5) * 2);
        selectorSet.add(sel);
      }
      i += 1 + pushLen;
    } else {
      i += 1;
    }
  }

  const riskMatches = [];
  for (const [sel, meta] of Object.entries(RISK_SELECTORS)) {
    if (selectorSet.has(sel)) {
      riskMatches.push({ selector: "0x" + sel, ...meta });
    }
  }

  return {
    isContract: true,
    byteSize,
    isEip1167Clone,
    cloneTarget,
    hasDelegatecall,
    hasSelfdestruct,
    hasCreate2,
    selectorsCount: selectorSet.size,
    riskMatches
  };
}

export async function fetchWithTimeout(url, opts = {}, timeoutMs = 4500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function fetchDexScreenerTokens(addresses) {
  const list = Array.from(new Set(addresses.map(normAddr).filter(isValidAddress)));
  if (!list.length) return [];
  const results = [];
  for (let i = 0; i < list.length; i += 25) {
    const chunk = list.slice(i, i + 25).join(",");
    try {
      const r = await fetchWithTimeout(
        `https://api.dexscreener.com/tokens/v1/ink/${chunk}`,
        { headers: { accept: "application/json" } },
        5000
      );
      if (r.ok) {
        const d = await r.json();
        if (Array.isArray(d)) results.push(...d);
      }
    } catch {}
  }
  return results;
}

export async function fetchSourcify(address) {
  try {
    const r = await fetchWithTimeout(
      `https://sourcify.dev/server/v2/contract/${CHAIN_ID}/${address}`,
      { headers: { accept: "application/json" } },
      3500
    );
    if (!r.ok) return { verified: false, match: null };
    const d = await r.json();
    return {
      verified: Boolean(d.match),
      match: d.match || null,
      creationMatch: d.creationMatch || null,
      runtimeMatch: d.runtimeMatch || null
    };
  } catch {
    return { verified: false, match: null };
  }
}

export async function fetchBlockscoutBestEffort(address) {
  try {
    const [addrRes, tokenRes] = await Promise.all([
      fetchWithTimeout(`${EXPLORER}/api/v2/addresses/${address}`, { headers: { accept: "application/json" } }, 2500).catch(() => null),
      fetchWithTimeout(`${EXPLORER}/api/v2/tokens/${address}/holders`, { headers: { accept: "application/json" } }, 2500).catch(() => null)
    ]);
    const out = { available: false, isVerified: null, creator: null, holders: null, holderCount: null };
    if (addrRes && addrRes.ok) {
      const ct = addrRes.headers.get("content-type") || "";
      if (ct.includes("json")) {
        const a = await addrRes.json();
        out.available = true;
        out.isVerified = typeof a.is_verified === "boolean" ? a.is_verified : null;
        out.creator = a.creator_address_hash || null;
        out.contractName = a.name || null;
      }
    }
    if (tokenRes && tokenRes.ok) {
      const ct = tokenRes.headers.get("content-type") || "";
      if (ct.includes("json")) {
        const h = await tokenRes.json();
        if (Array.isArray(h.items)) {
          out.holders = h.items.slice(0, 10).map(item => ({
            address: item.address?.hash,
            value: item.value,
            isContract: Boolean(item.address?.is_contract)
          }));
        }
      }
    }
    return out;
  } catch {
    return { available: false, isVerified: null, creator: null, holders: null };
  }
}
