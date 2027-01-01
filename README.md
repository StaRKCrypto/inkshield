# InkShield — Open-Source Anti-Grifter Scanner & AI Agent Safety API for Ink

**Live App:** https://tools.stark-bot.com/inkshield/  
**Chain:** Ink Mainnet (Chain ID `57073`)  
**License:** MIT (100% Open Source)

<p align="center">
  <a href="https://tools.stark-bot.com/inkshield/"><img src="assets/app.png" alt="InkShield deep bytecode audit of a WIRED token on Ink" width="900"></a>
</p>

InkShield protects both human traders and autonomous AI trading agents on **Ink (Kraken's L2)** from rug pulls, honeypots, mutable sell-tax traps, upgradeable proxy backdoors, and thin-liquidity grifter launches.

## What InkShield Does (100% Live On-Chain Data)

1. **Direct EVM Bytecode Static Analyzer (`/api/audit?address=0x...`)**
   - Walks runtime EVM opcodes directly from Ink Mainnet RPC (`eth_getCode`), accurately skipping `PUSH1..PUSH32` data bytes to extract 4-byte function selectors with zero third-party API dependency.
   - Detects 20+ high-risk selectors: arbitrary `mint`, `blacklist` / `freeze`, `pause`, `setTrading`, `setSellFee` / `setTax`, `setMaxTxAmount`, `upgradeTo`, plus `DELEGATECALL` and `SELFDESTRUCT` opcodes.
   - Reads **EIP-1967** implementation/admin/beacon storage slots and **EIP-1167** minimal proxy clones — and **automatically follows the implementation contract** to audit its bytecode too.
   - Checks on-chain `owner()` / `admin()` / `paused()` / `tradingEnabled()`, owner token balance share vs `totalSupply()`, Sourcify verification, and live Ink DEX liquidity, FDV/LP distortion, pool age, and 24h buy/sell honeypot asymmetry.
   - Outputs a deterministic **0–100 Grifter Risk Score** plus an explicit `agent_action` (`ALLOW` | `WARN` | `BLOCK`).

2. **Live Ink Grifter Radar (`/api/radar`)**
   - Real-time feed of trending & newly launched Ink DEX pools combining GeckoTerminal + direct Ink Mainnet RPC log discovery + DexScreener live pools.
   - Instant automated risk badges (`MICRO LP`, `THIN LP`, `FDV >80x LP`, `0 SELLS`, `FRESH <3H`) with one-click deep bytecode audit.

3. **Open-Source TypeScript AI Agent SDK & MCP Tool (`sdk/`)**
   - Drop-in `InkShieldClient` (`sdk/index.ts`) and MCP tool definition (`sdk/mcp-tool.json`) so any autonomous AI trading agent on Ink can gate swaps in 3 lines of code.

## Quick Start (AI Agent Safety Guard)

```ts
import { InkShieldClient } from "./sdk";

const shield = new InkShieldClient("https://tools.stark-bot.com/inkshield/");
const check = await shield.isSafeToTrade("0xC7d264d906B488ef6660005af5450c979F58006c", {
  maxRiskScore: 45,
  minLiquidityUsd: 10000,
  blockZeroSells: true,
});

if (!check.safe) {
  throw new Error(`Swap blocked by InkShield: ${check.reason}`);
}
```

## REST API

```bash
# Deep on-chain bytecode + liquidity audit
curl "__KEEP__https://tools.stark-bot.com/inkshield/api/audit?address=0xC7d264d906B488ef6660005af5450c979F58006c"

# Live Ink new-pool & trending grifter radar
curl "__KEEP__https://tools.stark-bot.com/inkshield/api/radar"

# Live Ink Mainnet RPC telemetry
curl "__KEEP__https://tools.stark-bot.com/inkshield/api/stats"
```

## Self-Host on Cloudflare Pages

```bash
npm install
npx wrangler pages deploy public --project-name inkshield
```

Built by **StaRK Systems** for the Ink ecosystem.

## Contributing

Issues and pull requests are welcome. Good places to start:

- Add more high-risk selectors to the bytecode scanner, with a short note on why each one matters.
- [#1 Add tests for the InkShield SDK client](https://github.com/StaRKCrypto/inkshield/issues/1)
