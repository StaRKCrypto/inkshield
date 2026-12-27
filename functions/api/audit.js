import {
  CHAIN_ID,
  EXPLORER,
  ZERO_ADDR,
  DEAD_ADDR,
  EIP1967_IMPL_SLOT,
  EIP1967_ADMIN_SLOT,
  EIP1967_BEACON_SLOT,
  CANONICAL_TOKENS,
  isValidAddress,
  normAddr,
  json,
  rpcBatch,
  hexNum,
  hexBig,
  decodeAddressWord,
  decodeBoolWord,
  decodeString,
  formatUnits,
  analyzeBytecode,
  fetchDexScreenerTokens,
  fetchSourcify,
  fetchBlockscoutBestEffort
} from "./_lib.js";

function clamp(n, lo = 0, hi = 100) {
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

function padAddr(addr) {
  return normAddr(addr).replace(/^0x/, "").padStart(64, "0");
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const rawAddr = (url.searchParams.get("address") || "").trim();
  if (!isValidAddress(rawAddr)) {
    return json({
      error: "invalid_address",
      message: "Provide a valid 42-character EVM address via ?address=0x..."
    }, 400, 0);
  }

  const address = normAddr(rawAddr);
  const t0 = Date.now();
  const canonical = CANONICAL_TOKENS[address] || null;

  try {
    // 1. Parallel on-chain RPC batch + Sourcify + DexScreener + Blockscout best-effort
    const [rpcRes, sourcify, dexPairs, blockscout] = await Promise.all([
      rpcBatch([
        { method: "eth_blockNumber" },
        { method: "eth_getCode", params: [address, "latest"] },
        { method: "eth_getStorageAt", params: [address, EIP1967_IMPL_SLOT, "latest"] },
        { method: "eth_getStorageAt", params: [address, EIP1967_ADMIN_SLOT, "latest"] },
        { method: "eth_getStorageAt", params: [address, EIP1967_BEACON_SLOT, "latest"] },
        { method: "eth_call", params: [{ to: address, data: "0x06fdde03" }, "latest"] }, // name()
        { method: "eth_call", params: [{ to: address, data: "0x95d89b41" }, "latest"] }, // symbol()
        { method: "eth_call", params: [{ to: address, data: "0x313ce567" }, "latest"] }, // decimals()
        { method: "eth_call", params: [{ to: address, data: "0x18160ddd" }, "latest"] }, // totalSupply()
        { method: "eth_call", params: [{ to: address, data: "0x8da5cb5b" }, "latest"] }, // owner()
        { method: "eth_call", params: [{ to: address, data: "0x893d20e8" }, "latest"] }, // getOwner()
        { method: "eth_call", params: [{ to: address, data: "0xf851a440" }, "latest"] }, // admin()
        { method: "eth_call", params: [{ to: address, data: "0x5c975abb" }, "latest"] }, // paused()
        { method: "eth_call", params: [{ to: address, data: "0x4ada218b" }, "latest"] }, // tradingEnabled()
      ]),
      fetchSourcify(address),
      fetchDexScreenerTokens([address]),
      fetchBlockscoutBestEffort(address)
    ]);

    const [
      blockHex,
      bytecode,
      implSlotHex,
      adminSlotHex,
      beaconSlotHex,
      nameHex,
      symbolHex,
      decimalsHex,
      totalSupplyHex,
      ownerHex,
      getOwnerHex,
      adminHex,
      pausedHex,
      tradingEnabledHex
    ] = rpcRes;

    const blockNumber = hexNum(blockHex);
    const mainCode = analyzeBytecode(bytecode);

    // Determine proxy implementation if EIP-1967 or EIP-1167
    const implFromSlot = decodeAddressWord(implSlotHex);
    const proxyAdmin = decodeAddressWord(adminSlotHex);
    const beaconAddr = decodeAddressWord(beaconSlotHex);
    const implementationAddress = implFromSlot || mainCode.cloneTarget || null;
    const isProxy = Boolean(implementationAddress || beaconAddr || mainCode.isEip1167Clone);

    // Follow proxy implementation bytecode + owner balance in a second fast batch
    const ownerAddr = decodeAddressWord(ownerHex) || decodeAddressWord(getOwnerHex) || decodeAddressWord(adminHex) || null;
    const isRenounced = ownerAddr === null || ownerAddr === ZERO_ADDR || ownerAddr === DEAD_ADDR;
    const isPaused = decodeBoolWord(pausedHex);
    const tradingEnabled = decodeBoolWord(tradingEnabledHex);

    const followCalls = [];
    let implIdx = -1, ownerBalIdx = -1, ownerCodeIdx = -1, deadBalIdx = -1;
    if (implementationAddress && implementationAddress !== address) {
      implIdx = followCalls.length;
      followCalls.push({ method: "eth_getCode", params: [implementationAddress, "latest"] });
    }
    if (ownerAddr && !isRenounced && mainCode.isContract) {
      ownerBalIdx = followCalls.length;
      followCalls.push({ method: "eth_call", params: [{ to: address, data: "0x70a08231" + padAddr(ownerAddr) }, "latest"] });
      ownerCodeIdx = followCalls.length;
      followCalls.push({ method: "eth_getCode", params: [ownerAddr, "latest"] });
    }
    if (mainCode.isContract) {
      deadBalIdx = followCalls.length;
      followCalls.push({ method: "eth_call", params: [{ to: address, data: "0x70a08231" + padAddr(DEAD_ADDR) }, "latest"] });
    }

    const [followRes, implSourcify] = await Promise.all([
      followCalls.length ? rpcBatch(followCalls) : Promise.resolve([]),
      implementationAddress ? fetchSourcify(implementationAddress) : Promise.resolve({ verified: false, match: null })
    ]);

    const implCode = implIdx !== -1 ? analyzeBytecode(followRes[implIdx]) : null;
    const ownerIsContract = ownerCodeIdx !== -1 ? (followRes[ownerCodeIdx] && followRes[ownerCodeIdx] !== "0x" && followRes[ownerCodeIdx].length > 2) : false;

    // Combine selectors from main contract + proxy implementation
    const combinedRiskMap = new Map();
    for (const m of mainCode.riskMatches) combinedRiskMap.set(m.selector, { ...m, source: "proxy_or_main" });
    if (implCode) {
      for (const m of implCode.riskMatches) {
        if (!combinedRiskMap.has(m.selector)) combinedRiskMap.set(m.selector, { ...m, source: "implementation" });
      }
    }
    const riskMatches = Array.from(combinedRiskMap.values());

    // Token metadata
    const decimals = decimalsHex && decimalsHex !== "0x" ? Math.min(36, hexNum(decimalsHex)) : 18;
    const totalSupplyRaw = hexBig(totalSupplyHex);
    const totalSupplyFormatted = totalSupplyRaw > 0n ? formatUnits(totalSupplyRaw, decimals) : null;
    const ownerBalRaw = ownerBalIdx !== -1 ? hexBig(followRes[ownerBalIdx]) : 0n;
    const deadBalRaw = deadBalIdx !== -1 ? hexBig(followRes[deadBalIdx]) : 0n;
    const ownerBalancePct = (totalSupplyRaw > 0n && ownerBalRaw > 0n)
      ? Number((ownerBalRaw * 10000n) / totalSupplyRaw) / 100
      : 0;
    const burnedPct = (totalSupplyRaw > 0n && deadBalRaw > 0n)
      ? Number((deadBalRaw * 10000n) / totalSupplyRaw) / 100
      : 0;

    // Market metrics from DexScreener
    const inkPairs = dexPairs
      .filter(p => p.chainId === "ink")
      .sort((a, b) => (Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0)));
    const topPair = inkPairs[0] || null;
    const totalLiquidityUsd = inkPairs.reduce((s, p) => s + Number(p.liquidity?.usd || 0), 0);
    const totalVol24hUsd = inkPairs.reduce((s, p) => s + Number(p.volume?.h24 || 0), 0);
    const fdvUsd = topPair?.fdv != null ? Number(topPair.fdv) : (topPair?.marketCap != null ? Number(topPair.marketCap) : null);
    const priceUsd = topPair?.priceUsd != null ? Number(topPair.priceUsd) : null;
    const fdvToLiquidityRatio = (fdvUsd && totalLiquidityUsd > 0) ? Number((fdvUsd / totalLiquidityUsd).toFixed(2)) : null;
    const buys24h = inkPairs.reduce((s, p) => s + Number(p.txns?.h24?.buys || 0), 0);
    const sells24h = inkPairs.reduce((s, p) => s + Number(p.txns?.h24?.sells || 0), 0);
    const oldestPairMs = inkPairs.reduce((min, p) => (p.pairCreatedAt && p.pairCreatedAt < min ? p.pairCreatedAt : min), Infinity);
    const poolAgeMinutes = Number.isFinite(oldestPairMs) ? Math.max(0, Math.round((Date.now() - oldestPairMs) / 60000)) : null;

    const tokenName = decodeString(nameHex) || canonical?.name || topPair?.baseToken?.name || blockscout.contractName || null;
    const tokenSymbol = decodeString(symbolHex) || canonical?.symbol || topPair?.baseToken?.symbol || null;

    // Top-10 holder concentration if Blockscout responded
    let top10HolderPct = null;
    if (blockscout.holders && blockscout.holders.length && totalSupplyRaw > 0n) {
      let sum = 0n;
      for (const h of blockscout.holders) {
        try { sum += BigInt(h.value || "0"); } catch {}
      }
      top10HolderPct = Math.min(100, Number((sum * 10000n) / totalSupplyRaw) / 100);
    }

    // 2. Deterministic Grifter Risk Scoring Engine (0 = Safe, 100 = Critical Grifter Alert)
    const signals = [];
    let score = 0;

    const addSignal = (id, severity, category, title, detail, points) => {
      score += points;
      signals.push({ id, severity, category, title, detail, points });
    };

    if (!mainCode.isContract) {
      addSignal("not_a_contract", "critical", "bytecode", "Not a Smart Contract (EOA)", "No runtime bytecode deployed at this address on Ink Mainnet.", 90);
    } else if (canonical) {
      addSignal("canonical_asset", "pass", "verification", "Canonical Ink Infrastructure Asset", `Recognized core Ink Mainnet asset (${canonical.symbol} — ${canonical.name}).`, 0);
    }

    if (mainCode.isContract && !canonical) {
      // Verification status
      const verifiedAny = sourcify.verified || implSourcify.verified || blockscout.isVerified === true;
      if (verifiedAny) {
        addSignal("verified_source", "pass", "verification", "Verified Source Code", `Source verified via ${sourcify.verified || implSourcify.verified ? "Sourcify" : "Ink Blockscout"}.`, -5);
      } else {
        addSignal("unverified_sourcify", "medium", "verification", "Unverified on Sourcify", "No matching open-source verification found on Sourcify for chain 57073 (bytecode audited directly).", 10);
      }

      // Proxy / Upgradeability
      if (isProxy) {
        addSignal("upgradeable_proxy", "high", "bytecode", "Upgradeable Proxy Contract", `Delegates execution to implementation ${implementationAddress || beaconAddr}. Logic can be swapped if admin is an EOA.`, 18);
      }

      if (mainCode.hasSelfdestruct || implCode?.hasSelfdestruct) {
        addSignal("selfdestruct_opcode", "critical", "bytecode", "SELFDESTRUCT Opcode Detected", "Runtime bytecode contains opcode 0xFF (SELFDESTRUCT), allowing contract destruction.", 30);
      }

      // Privileged selectors
      const hasMint = riskMatches.some(r => r.category === "mint");
      const hasBlacklist = riskMatches.some(r => r.category === "blacklist");
      const hasTax = riskMatches.some(r => r.category === "tax");
      const hasPause = riskMatches.some(r => r.category === "pause");
      const hasHoneypotSwitch = riskMatches.some(r => r.category === "honeypot");
      const hasLimit = riskMatches.some(r => r.category === "limit");

      if (hasMint) {
        addSignal("mint_selector", isRenounced ? "low" : "high", "bytecode", "Mint Function in Bytecode", isRenounced ? "Mint selector present, but ownership appears renounced." : "Active owner + mint selector detected — supply inflation / rug vector.", isRenounced ? 4 : 20);
      }
      if (hasBlacklist) {
        addSignal("blacklist_selector", isRenounced ? "low" : "high", "bytecode", "Blacklist / Freeze Capability", isRenounced ? "Blacklist selector present, but owner is zero/dead." : "Active owner can blacklist or freeze holder wallets from selling.", isRenounced ? 5 : 22);
      }
      if (hasTax) {
        addSignal("mutable_tax", isRenounced ? "low" : "high", "bytecode", "Mutable Fee / Tax Selector", isRenounced ? "Fee setter selector exists, ownership renounced." : "Owner can dynamically raise buy/sell tax (classic 99% sell-tax rug).", isRenounced ? 3 : 18);
      }
      if (hasHoneypotSwitch) {
        addSignal("trading_switch", isRenounced ? "low" : "high", "honeypot", "Trading Gate / Kill-Switch", "Bytecode contains trading toggle selector (enableTrading / setTrading).", isRenounced ? 3 : 16);
      }
      if (hasPause) {
        addSignal("pausable", isPaused ? "critical" : "medium", "bytecode", isPaused ? "Contract Currently PAUSED" : "Pausable Transfers", isPaused ? "paused() currently returns TRUE — transfers are frozen." : "Contract exposes pause() selector.", isPaused ? 40 : 8);
      }
      if (hasLimit && !isRenounced) {
        addSignal("tx_limit", "medium", "bytecode", "Configurable Max Tx / Wallet Limit", "Owner can throttle transaction or wallet limits.", 8);
      }
      if (tradingEnabled === false) {
        addSignal("trading_disabled", "critical", "honeypot", "Trading Disabled On-Chain", "tradingEnabled() currently returns FALSE.", 35);
      }

      // Ownership
      if (isRenounced) {
        addSignal("ownership_renounced", "pass", "ownership", "No Active EOA Owner Detected", "owner()/getOwner()/admin() returned zero or unimplemented.", 0);
      } else if (ownerIsContract) {
        addSignal("owner_is_contract", "info", "ownership", "Owner is a Smart Contract / Multisig", `Owner ${ownerAddr} has deployed bytecode (likely multisig, timelock, or DAO).`, 4);
      } else {
        addSignal("active_eoa_owner", "medium", "ownership", "Active EOA Owner", `Single EOA ${ownerAddr} holds contract ownership.`, 10);
      }

      if (ownerBalancePct >= 20) {
        addSignal("owner_heavy_bag", "critical", "ownership", "Owner Holds Extreme Supply Share", `Owner wallet holds ${ownerBalancePct}% of total supply.`, 25);
      } else if (ownerBalancePct >= 5) {
        addSignal("owner_bag", "high", "ownership", "Owner Holds Significant Supply", `Owner wallet holds ${ownerBalancePct}% of total supply.`, 12);
      }

      if (top10HolderPct != null && top10HolderPct >= 80) {
        addSignal("whale_concentration", "high", "ownership", "Top-10 Holder Concentration", `Top 10 addresses hold ${top10HolderPct}% of total supply.`, 15);
      }

      // Market & Liquidity checks
      if (inkPairs.length === 0) {
        addSignal("no_dex_liquidity", "high", "liquidity", "No Active Indexed Ink DEX Liquidity", "Zero active Ink DEX liquidity indexed on DexScreener — untradeable or unseeded pool.", 38);
      } else {
        if (totalLiquidityUsd < 2000) {
          addSignal("micro_liquidity", "critical", "liquidity", "Dangerously Thin Liquidity", `Total Ink DEX liquidity is only $${totalLiquidityUsd.toFixed(0)} — extreme slippage & rug risk.`, 25);
        } else if (totalLiquidityUsd < 15000) {
          addSignal("thin_liquidity", "high", "liquidity", "Low Liquidity Depth", `Total Ink DEX liquidity is $${totalLiquidityUsd.toFixed(0)} (< $15k).`, 14);
        } else if (totalLiquidityUsd >= 100000) {
          addSignal("deep_liquidity", "pass", "liquidity", "Healthy Liquidity Depth", `$${Math.round(totalLiquidityUsd).toLocaleString()} live liquidity across ${inkPairs.length} Ink pool(s).`, -6);
        }

        if (fdvToLiquidityRatio != null && fdvToLiquidityRatio > 100) {
          addSignal("extreme_fdv_lp", "high", "market", "Extreme FDV / Liquidity Distortion", `FDV is ${fdvToLiquidityRatio}x liquidity — classic low-float / grifter valuation trap.`, 18);
        } else if (fdvToLiquidityRatio != null && fdvToLiquidityRatio > 35) {
          addSignal("high_fdv_lp", "medium", "market", "Elevated FDV / Liquidity Ratio", `FDV is ${fdvToLiquidityRatio}x liquidity.`, 8);
        }

        if (buys24h >= 15 && sells24h === 0) {
          addSignal("zero_sells_honeypot", "critical", "honeypot", "Probable Honeypot (Zero Sells)", `${buys24h} buys vs 0 sells in the last 24h — holders may be unable to exit.`, 45);
        } else if (buys24h >= 20 && sells24h > 0 && buys24h / sells24h >= 10) {
          addSignal("asymmetric_sells", "high", "honeypot", "Severe Buy/Sell Asymmetry", `${buys24h} buys vs ${sells24h} sells in 24h — check for hidden sell restrictions.`, 18);
        }

        if (poolAgeMinutes != null && poolAgeMinutes < 180) {
          addSignal("fresh_pool", "medium", "market", "Brand-New Pool (< 3 Hours)", `Oldest Ink DEX pool is only ${poolAgeMinutes} minutes old.`, 10);
        }
      }
    }

    const riskScore = canonical ? 4 : clamp(score, 0, 100);
    const riskLevel = riskScore >= 75 ? "CRITICAL" : riskScore >= 50 ? "HIGH" : riskScore >= 25 ? "MEDIUM" : "LOW";
    const verdict = riskScore >= 75 ? "GRIFTER_ALERT" : riskScore >= 50 ? "HIGH_RISK" : riskScore >= 25 ? "CAUTION" : "SAFE";
    const agentAction = riskScore >= 55 ? "BLOCK" : riskScore >= 30 ? "WARN" : "ALLOW";

    return json({
      address,
      chain: "Ink Mainnet",
      chain_id: CHAIN_ID,
      block_number: blockNumber,
      audit_latency_ms: Date.now() - t0,
      risk_score: riskScore,
      risk_level: riskLevel,
      verdict,
      agent_action: agentAction,
      summary: canonical
        ? `${canonical.symbol} is a canonical Ink Mainnet asset with minimal contract risk.`
        : `${tokenSymbol || address.slice(0, 10)} scored ${riskScore}/100 (${riskLevel}) across bytecode, ownership, and live Ink liquidity checks. Recommended AI agent action: ${agentAction}.`,
      token: {
        name: tokenName,
        symbol: tokenSymbol,
        decimals,
        total_supply: totalSupplyFormatted,
        owner_balance_pct: ownerBalancePct,
        burned_pct: burnedPct,
        top10_holder_pct: top10HolderPct,
        is_canonical: Boolean(canonical)
      },
      contract: {
        is_contract: mainCode.isContract,
        bytecode_bytes: mainCode.byteSize,
        is_proxy: isProxy,
        is_eip1167_clone: mainCode.isEip1167Clone,
        implementation_address: implementationAddress,
        proxy_admin: proxyAdmin,
        beacon_address: beaconAddr,
        has_delegatecall: mainCode.hasDelegatecall || Boolean(implCode?.hasDelegatecall),
        has_selfdestruct: mainCode.hasSelfdestruct || Boolean(implCode?.hasSelfdestruct),
        owner: ownerAddr,
        owner_is_contract: ownerIsContract,
        is_renounced: isRenounced,
        is_paused: isPaused,
        trading_enabled: tradingEnabled,
        sourcify_verified: sourcify.verified || implSourcify.verified,
        blockscout_verified: blockscout.isVerified,
        creator: blockscout.creator,
        detected_selectors: riskMatches
      },
      market: {
        price_usd: priceUsd,
        liquidity_usd: Math.round(totalLiquidityUsd * 100) / 100,
        volume_24h_usd: Math.round(totalVol24hUsd * 100) / 100,
        fdv_usd: fdvUsd,
        fdv_to_liquidity_ratio: fdvToLiquidityRatio,
        buys_24h: buys24h,
        sells_24h: sells24h,
        pool_age_minutes: poolAgeMinutes,
        pair_count: inkPairs.length,
        top_dex: topPair?.dexId || null,
        top_pair_address: topPair?.pairAddress || null,
        price_change_24h_pct: topPair?.priceChange?.h24 ?? null
      },
      signals,
      links: {
        explorer: `${EXPLORER}/address/${address}`,
        explorer_token: `${EXPLORER}/token/${address}`,
        dexscreener: topPair?.url || `https://dexscreener.com/ink/${address}`,
        sourcify: `https://repo.sourcify.dev/contracts/full_match/${CHAIN_ID}/${address}/`
      },
      audited_at: new Date().toISOString()
    }, 200, 15);
  } catch (err) {
    return json({
      error: "audit_failed",
      address,
      message: String(err?.message || err)
    }, 500, 0);
  }
}
