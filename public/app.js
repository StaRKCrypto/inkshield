const $ = (id) => document.getElementById(id);
let currentAudit = null;
let radarData = null;
let radarMode = "trending";
let flaggedOnly = false;

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtUsd(v) {
  if (v == null || !Number.isFinite(Number(v))) return "—";
  const n = Number(v);
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  if (n >= 1) return "$" + n.toFixed(2);
  if (n > 0) return "$" + n.toPrecision(4);
  return "$0";
}

function fmtAge(min) {
  if (min == null) return "—";
  if (min < 60) return min + "m";
  if (min < 1440) return Math.round(min / 60) + "h";
  return Math.round(min / 1440) + "d";
}

function shortAddr(a) {
  if (!a || a.length < 12) return a || "—";
  return a.slice(0, 6) + "…" + a.slice(-4);
}

function showToast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2200);
}

function toneClass(level) {
  const l = String(level || "").toLowerCase();
  if (l === "critical" || l === "grifter_alert" || l === "block") return "critical";
  if (l === "high" || l === "high_risk") return "high";
  if (l === "medium" || l === "caution" || l === "warn") return "medium";
  if (l === "low" || l === "safe" || l === "pass" || l === "allow") return "safe";
  return "info";
}

function scoreColor(score) {
  if (score >= 75) return "#ff2e55";
  if (score >= 50) return "#ff6b2b";
  if (score >= 25) return "#ffb020";
  return "#00e599";
}

function switchTab(tab) {
  document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  document.querySelectorAll(".panel").forEach(p => p.classList.toggle("active", p.id === "panel-" + tab));
}

async function loadStats() {
  try {
    const r = await fetch("/api/stats");
    const d = await r.json();
    if (d.block_number) {
      $("chainTelemetry").innerHTML = `<span class="dot-live"></span><span>INK 57073 · #${d.block_number.toLocaleString()} · ${d.rpc_latency_ms}ms</span>`;
    }
  } catch {}
}

async function runAudit(address, pushUrl = true) {
  const clean = (address || "").trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(clean)) {
    showToast("Enter a valid 42-char 0x Ink address");
    return;
  }
  $("addrInput").value = clean;
  $("auditBtn").disabled = true;
  $("auditBtn").textContent = "Auditing…";
  switchTab("audit");

  if (pushUrl) {
    const u = new URL(location.href);
    u.searchParams.set("address", clean);
    history.replaceState(null, "", u.toString());
  }

  $("auditOutput").innerHTML = `<div class="card empty-state">Disassembling EVM bytecode &amp; reading Ink Mainnet state for <span class="mono">${esc(shortAddr(clean))}</span>…</div>`;

  try {
    const r = await fetch("/api/audit?address=" + encodeURIComponent(clean));
    const d = await r.json();
    if (!r.ok) throw new Error(d.message || d.error || "Audit failed");
    currentAudit = d;
    renderAudit(d);
  } catch (e) {
    $("auditOutput").innerHTML = `<div class="card empty-state">Audit error: ${esc(e.message)}</div>`;
  } finally {
    $("auditBtn").disabled = false;
    $("auditBtn").textContent = "Run Deep Audit";
  }
}

function renderAudit(d) {
  const color = scoreColor(d.risk_score);
  const arcLen = 220;
  const dashOffset = arcLen - (arcLen * Math.min(100, Math.max(0, d.risk_score))) / 100;
  const c = d.contract || {};
  const t = d.token || {};
  const m = d.market || {};

  const signalsHtml = (d.signals || []).map(s => {
    const ptsClass = s.points > 0 ? "pos" : s.points < 0 ? "neg" : "zero";
    const ptsText = s.points > 0 ? "+" + s.points : String(s.points);
    return `
      <div class="signal">
        <div class="signal-main">
          <h4>
            <span class="badge ${toneClass(s.severity)}">${esc(s.severity.toUpperCase())}</span>
            <span>${esc(s.title)}</span>
          </h4>
          <p>${esc(s.detail)}</p>
        </div>
        <span class="pts ${ptsClass}">${ptsText} pts</span>
      </div>
    `;
  }).join("");

  const selectorsHtml = (c.detected_selectors || []).length
    ? c.detected_selectors.map(sel => `
        <span class="sel-chip ${sel.severity === "info" ? "info" : ""}" title="${esc(sel.desc)}">
          ${esc(sel.selector)} · ${esc(sel.name)}
        </span>
      `).join("")
    : `<span class="badge safe">No privileged rug/tax/blacklist selectors found in bytecode</span>`;

  $("auditOutput").innerHTML = `
    <div class="audit-grid">
      <div class="card">
        <div class="card-title">
          <span>${esc(t.symbol || "CONTRACT")} · ${esc(t.name || shortAddr(d.address))}</span>
          <span class="mono">${d.audit_latency_ms}ms</span>
        </div>

        <div class="gauge-wrap">
          <svg class="gauge-svg" viewBox="0 0 180 110">
            <path d="M 20 95 A 70 70 0 0 1 160 95" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="14" stroke-linecap="round"/>
            <path d="M 20 95 A 70 70 0 0 1 160 95" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round"
                  stroke-dasharray="${arcLen}" stroke-dashoffset="${dashOffset}" style="filter:drop-shadow(0 0 10px ${color})"/>
          </svg>
          <div class="gauge-score" style="color:${color}">${d.risk_score}</div>
          <div class="gauge-sub">GRIFTER RISK SCORE / 100</div>
          <div class="verdict-row">
            <span class="badge ${toneClass(d.verdict)}">VERDICT: ${esc(d.verdict)}</span>
            <span class="badge ${toneClass(d.agent_action)}">AGENT: ${esc(d.agent_action)}</span>
          </div>
        </div>

        <p class="summary-text">${esc(d.summary)}</p>

        <div class="kv-grid">
          <div class="kv"><div class="kv-k">PRICE USD</div><div class="kv-v">${fmtUsd(m.price_usd)}</div></div>
          <div class="kv"><div class="kv-k">LIQUIDITY</div><div class="kv-v">${fmtUsd(m.liquidity_usd)}</div></div>
          <div class="kv"><div class="kv-k">24H VOLUME</div><div class="kv-v">${fmtUsd(m.volume_24h_usd)}</div></div>
          <div class="kv"><div class="kv-k">FDV / LP RATIO</div><div class="kv-v">${m.fdv_to_liquidity_ratio != null ? m.fdv_to_liquidity_ratio + "x" : "—"}</div></div>
          <div class="kv"><div class="kv-k">24H BUYS / SELLS</div><div class="kv-v">${m.buys_24h ?? 0} / ${m.sells_24h ?? 0}</div></div>
          <div class="kv"><div class="kv-k">POOL AGE</div><div class="kv-v">${fmtAge(m.pool_age_minutes)}</div></div>
        </div>

        <div class="action-row" style="margin-bottom:10px;">
          <button class="btn-ghost" id="copyReportBtn">Copy X / TG Report</button>
          <button class="btn-ghost" id="copyJsonBtn">Copy JSON</button>
        </div>
        <div class="action-row">
          <a class="btn-ghost" href="${esc(d.links.explorer)}" target="_blank" rel="noopener">Blockscout ↗</a>
          <a class="btn-ghost" href="${esc(d.links.dexscreener)}" target="_blank" rel="noopener">DexScreener ↗</a>
        </div>
      </div>

      <div class="stack">
        <div class="card">
          <div class="card-title">
            <span>On-Chain Risk Signals &amp; Evidence</span>
            <span class="mono">BLOCK #${(d.block_number || 0).toLocaleString()}</span>
          </div>
          <div class="signal-list">${signalsHtml}</div>
        </div>

        <div class="card">
          <div class="card-title">
            <span>EVM Bytecode &amp; Proxy Forensics</span>
            <span class="mono">${(c.bytecode_bytes || 0).toLocaleString()} BYTES</span>
          </div>
          <div class="kv-grid" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr));">
            <div class="kv"><div class="kv-k">UPGRADEABLE PROXY</div><div class="kv-v">${c.is_proxy ? "YES (" + shortAddr(c.implementation_address || c.beacon_address) + ")" : "NO"}</div></div>
            <div class="kv"><div class="kv-k">OWNER</div><div class="kv-v">${c.is_renounced ? "Renounced / None" : shortAddr(c.owner) + (c.owner_is_contract ? " (Contract)" : " (EOA)")}</div></div>
            <div class="kv"><div class="kv-k">OWNER SUPPLY %</div><div class="kv-v">${t.owner_balance_pct ?? 0}%</div></div>
            <div class="kv"><div class="kv-k">SOURCIFY VERIFIED</div><div class="kv-v">${c.sourcify_verified ? "YES" : "NO"}</div></div>
            <div class="kv"><div class="kv-k">DELEGATECALL / KILL</div><div class="kv-v">${c.has_delegatecall ? "DELEGATECALL" : "Clean"} / ${c.has_selfdestruct ? "SELFDESTRUCT!" : "No Kill"}</div></div>
            <div class="kv"><div class="kv-k">TOTAL SUPPLY</div><div class="kv-v">${t.total_supply ? Number(t.total_supply).toLocaleString(undefined,{maximumFractionDigits:2}) : "—"}</div></div>
          </div>

          <div class="kv-k" style="margin-top:8px;">DETECTED PRIVILEGED 4-BYTE SELECTORS (DIRECT OPCODE WALK)</div>
          <div class="selector-grid">${selectorsHtml}</div>
        </div>
      </div>
    </div>
  `;

  $("copyReportBtn").onclick = () => {
    const topFlags = (d.signals || []).filter(s => s.points > 0).slice(0, 3).map(s => "• " + s.title).join("\n") || "• Clean on-chain bytecode & liquidity";
    const text = [
      `InkShield Audit: ${t.symbol || shortAddr(d.address)} on Ink (57073)`,
      `Risk Score: ${d.risk_score}/100 (${d.risk_level}) | Agent Gate: ${d.agent_action}`,
      `Liquidity: ${fmtUsd(m.liquidity_usd)} | 24h Vol: ${fmtUsd(m.volume_24h_usd)} | 24h B/S: ${m.buys_24h}/${m.sells_24h}`,
      topFlags,
      `Full live report: ${location.origin}/?address=${d.address}`
    ].join("\n");
    navigator.clipboard.writeText(text);
    showToast("Copied X / TG audit card");
  };

  $("copyJsonBtn").onclick = () => {
    navigator.clipboard.writeText(JSON.stringify(d, null, 2));
    showToast("Copied raw audit JSON");
  };
}

async function loadRadar() {
  try {
    const r = await fetch("/api/radar");
    const d = await r.json();
    if (!r.ok) throw new Error(d.message || "Radar error");
    radarData = d;
    const total = (d.trending || []).length;
    $("radarBadge").textContent = total ? `(${total})` : "";
    renderRadar();

    // Update quick pills with live trending Ink tokens
    const pills = [];
    const seen = new Set();
    for (const p of [...(d.trending || []), ...(d.new_pools || [])]) {
      const a = p.base_token?.address;
      if (!a || seen.has(a)) continue;
      seen.add(a);
      pills.push({ symbol: p.base_token.symbol, address: a });
      if (pills.length >= 6) break;
    }
    if (pills.length) {
      $("quickPills").innerHTML = `<span class="quick-label">LIVE INK TARGETS:</span>` + pills.map(x =>
        `<button class="pill" data-addr="${esc(x.address)}">${esc(x.symbol)}</button>`
      ).join("");
      bindQuickPills();
    }
  } catch (e) {
    $("radarBody").innerHTML = `<tr><td colspan="9" class="empty-state">Radar error: ${esc(e.message)}</td></tr>`;
  }
}

function renderRadar() {
  if (!radarData) return;
  const q = ($("radarSearch").value || "").trim().toLowerCase();
  const list = radarMode === "new" ? (radarData.new_pools || []) : (radarData.trending || []);
  const filtered = list.filter(p => {
    if (flaggedOnly && p.quick_risk !== "HIGH" && p.quick_risk !== "CRITICAL") return false;
    if (!q) return true;
    return (p.pair_name || "").toLowerCase().includes(q)
      || (p.base_token?.address || "").toLowerCase().includes(q)
      || (p.dex || "").toLowerCase().includes(q);
  });

  if (!filtered.length) {
    $("radarBody").innerHTML = `<tr><td colspan="9" class="empty-state">No Ink pools match the current filter.</td></tr>`;
    return;
  }

  $("radarBody").innerHTML = filtered.map(p => {
    const chg = p.price_change_24h;
    const chgStr = chg == null ? "—" : `<span class="${chg >= 0 ? "pos-txt" : "neg-txt"}">${chg >= 0 ? "+" : ""}${chg.toFixed(1)}%</span>`;
    const badges = (p.badges || []).map(b => `<span class="badge ${toneClass(b.tone)}">${esc(b.label)}</span>`).join(" ");
    return `
      <tr>
        <td>
          <div style="font-weight:600">${esc(p.base_token?.symbol || "?")} <span style="color:var(--muted);font-weight:400">/ ${esc(p.quote_symbol)}</span></div>
          <div class="mono" style="font-size:11px;color:var(--muted)">${esc(shortAddr(p.base_token?.address))} · ${fmtAge(p.age_minutes)}</div>
        </td>
        <td class="mono">${esc(p.dex)}</td>
        <td class="mono">${fmtUsd(p.price_usd)}<div style="font-size:11px">${chgStr}</div></td>
        <td class="mono">${fmtUsd(p.liquidity_usd)}</td>
        <td class="mono">${fmtUsd(p.volume_24h_usd)}</td>
        <td class="mono">${p.fdv_to_lp != null ? p.fdv_to_lp + "x" : "—"}</td>
        <td class="mono"><span class="pos-txt">${p.buys_24h}</span> / <span class="neg-txt">${p.sells_24h}</span></td>
        <td><div style="display:flex;gap:5px;flex-wrap:wrap">${badges}</div></td>
        <td><button class="btn-audit-sm" data-audit-addr="${esc(p.base_token?.address)}">Audit →</button></td>
      </tr>
    `;
  }).join("");

  document.querySelectorAll("[data-audit-addr]").forEach(btn => {
    btn.onclick = () => runAudit(btn.dataset.auditAddr);
  });
}

function bindQuickPills() {
  document.querySelectorAll(".pill[data-addr]").forEach(b => {
    b.onclick = () => runAudit(b.dataset.addr);
  });
}

// Event wiring
$("auditForm").onsubmit = (e) => {
  e.preventDefault();
  runAudit($("addrInput").value);
};

document.querySelectorAll(".tab-btn").forEach(b => {
  b.onclick = () => switchTab(b.dataset.tab);
});

$("radarTrendingBtn").onclick = () => { radarMode = "trending"; renderRadar(); };
$("radarNewBtn").onclick = () => { radarMode = "new"; renderRadar(); };
$("radarFlaggedBtn").onclick = () => {
  flaggedOnly = !flaggedOnly;
  $("radarFlaggedBtn").textContent = "Flagged Only: " + (flaggedOnly ? "ON" : "OFF");
  renderRadar();
};
$("radarSearch").oninput = renderRadar;
$("radarRefreshBtn").onclick = loadRadar;

document.querySelectorAll("[data-copy]").forEach(btn => {
  btn.onclick = () => {
    const el = $(btn.dataset.copy);
    if (el) {
      navigator.clipboard.writeText(el.textContent);
      showToast("Snippet copied");
    }
  };
});

$("testApiBtn").onclick = async () => {
  const target = $("addrInput").value.trim() || "0xc7d264d906b488ef6660005af5450c979f58006c";
  $("liveApiPreview").textContent = "Fetching live GET /api/audit?address=" + target + " ...";
  try {
    const r = await fetch("/api/audit?address=" + encodeURIComponent(target));
    const d = await r.json();
    $("liveApiPreview").textContent = JSON.stringify(d, null, 2);
  } catch (e) {
    $("liveApiPreview").textContent = "Error: " + e.message;
  }
};

bindQuickPills();
loadStats();
loadRadar();

const initialAddr = new URLSearchParams(location.search).get("address") || "0xc7d264d906b488ef6660005af5450c979f58006c";
runAudit(initialAddr, false);
