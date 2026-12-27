/**
 * InkShield TypeScript SDK (MIT License)
 * Pre-trade anti-grifter & EVM bytecode safety guard for AI agents and dApps on Ink (Chain ID 57073).
 */

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type Verdict = "SAFE" | "CAUTION" | "HIGH_RISK" | "GRIFTER_ALERT";
export type AgentAction = "ALLOW" | "WARN" | "BLOCK";

export interface RiskSignal {
  id: string;
  severity: "critical" | "high" | "medium" | "low" | "info" | "pass";
  category: string;
  title: string;
  detail: string;
  points: number;
}

export interface InkShieldAudit {
  address: string;
  chain: string;
  chain_id: number;
  block_number: number;
  audit_latency_ms: number;
  risk_score: number;
  risk_level: RiskLevel;
  verdict: Verdict;
  agent_action: AgentAction;
  summary: string;
  token: {
    name: string | null;
    symbol: string | null;
    decimals: number;
    total_supply: string | null;
    owner_balance_pct: number;
    burned_pct: number;
    top10_holder_pct: number | null;
    is_canonical: boolean;
  };
  contract: {
    is_contract: boolean;
    bytecode_bytes: number;
    is_proxy: boolean;
    implementation_address: string | null;
    owner: string | null;
    is_renounced: boolean;
    is_paused: boolean | null;
    sourcify_verified: boolean;
    detected_selectors: Array<{
      selector: string;
      name: string;
      category: string;
      severity: string;
      label: string;
      desc: string;
    }>;
  };
  market: {
    price_usd: number | null;
    liquidity_usd: number;
    volume_24h_usd: number;
    fdv_usd: number | null;
    fdv_to_liquidity_ratio: number | null;
    buys_24h: number;
    sells_24h: number;
    pool_age_minutes: number | null;
    pair_count: number;
    top_dex: string | null;
  };
  signals: RiskSignal[];
  links: {
    explorer: string;
    explorer_token: string;
    dexscreener: string;
    sourcify: string;
  };
  audited_at: string;
}

export interface SafetyPolicy {
  maxRiskScore?: number;       // default: 45
  minLiquidityUsd?: number;    // default: 10000
  blockUpgradeable?: boolean;  // default: false
  blockZeroSells?: boolean;    // default: true
}

export class InkShieldClient {
  private readonly baseUrl: string;

  constructor(baseUrl = "https://inkshield-ogv.pages.dev") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async auditToken(address: string): Promise<InkShieldAudit> {
    const res = await fetch(`${this.baseUrl}/api/audit?address=${encodeURIComponent(address)}`);
    if (!res.ok) throw new Error(`InkShield API error: ${res.status}`);
    return (await res.json()) as InkShieldAudit;
  }

  async getRadar(): Promise<unknown> {
    const res = await fetch(`${this.baseUrl}/api/radar`);
    if (!res.ok) throw new Error(`InkShield Radar error: ${res.status}`);
    return res.json();
  }

  async isSafeToTrade(
    address: string,
    policy: SafetyPolicy = {}
  ): Promise<{ safe: boolean; reason: string; audit: InkShieldAudit }> {
    const audit = await this.auditToken(address);
    const maxScore = policy.maxRiskScore ?? 45;
    const minLiq = policy.minLiquidityUsd ?? 10000;

    if (audit.token.is_canonical) {
      return { safe: true, reason: "Canonical Ink Mainnet asset", audit };
    }
    if (!audit.contract.is_contract) {
      return { safe: false, reason: "Address has no deployed smart contract bytecode", audit };
    }
    if (audit.risk_score > maxScore) {
      return { safe: false, reason: `Risk score ${audit.risk_score}/100 exceeds policy limit ${maxScore}`, audit };
    }
    if (audit.market.liquidity_usd < minLiq) {
      return { safe: false, reason: `Liquidity $${audit.market.liquidity_usd} below minimum $${minLiq}`, audit };
    }
    if (policy.blockUpgradeable && audit.contract.is_proxy) {
      return { safe: false, reason: "Upgradeable proxy blocked by policy", audit };
    }
    if ((policy.blockZeroSells ?? true) && audit.market.buys_24h >= 10 && audit.market.sells_24h === 0) {
      return { safe: false, reason: "Zero sells with active buys (probable honeypot)", audit };
    }
    return { safe: true, reason: `Passed InkShield policy (${audit.risk_score}/100 ${audit.risk_level})`, audit };
  }
}
