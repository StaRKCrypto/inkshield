import assert from "node:assert/strict";
import { test } from "node:test";
import { InkShieldClient } from "./index.ts";

const client = new InkShieldClient("https://sdk.test/");
const address = "0x1111111111111111111111111111111111111111";

function mockResponse(t, path, response) {
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, `https://sdk.test/api/${path}`);
    return response;
  });
}

const audit = {
  address,
  token: { is_canonical: false },
  contract: { is_contract: true, is_proxy: false },
  market: { liquidity_usd: 20000, buys_24h: 12, sells_24h: 3 },
};

test("isSafeToTrade allows a low-risk non-canonical token", async (t) => {
  const data = { ...audit, risk_score: 10, risk_level: "LOW", agent_action: "ALLOW" };
  mockResponse(t, `audit?address=${address}`, Response.json(data));
  const result = await client.isSafeToTrade(address);
  assert.equal(result.safe, true);
  assert.deepEqual(result.audit, data);
});

test("isSafeToTrade blocks a high score even with sufficient liquidity", async (t) => {
  const data = { ...audit, risk_score: 80, risk_level: "CRITICAL", agent_action: "BLOCK" };
  mockResponse(t, `audit?address=${address}`, Response.json(data));
  const result = await client.isSafeToTrade(address);
  assert.equal(result.safe, false);
  assert.match(result.reason, /risk score/i);
  assert.deepEqual(result.audit, data);
});

test("isSafeToTrade propagates an audit error before parsing the body", async (t) => {
  mockResponse(t, `audit?address=${address}`, new Response("Unavailable", { status: 503 }));
  await assert.rejects(client.isSafeToTrade(address), /InkShield API error: 503/);
});

test("getRadar returns the radar payload", async (t) => {
  const data = [{ address }];
  mockResponse(t, "radar", Response.json(data));
  assert.deepEqual(await client.getRadar(), data);
});

test("getRadar reports the HTTP status on failure", async (t) => {
  mockResponse(t, "radar", new Response(null, { status: 429 }));
  await assert.rejects(client.getRadar(), /InkShield Radar error: 429/);
});
