#!/usr/bin/env node
/* Verify server-owned collector refreshes dashboard-state.json repeatedly. */

const DEFAULT_BASE_URL = 'http://127.0.0.1:8787';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseArgs() {
  return {
    baseUrl: process.argv[2] || process.env.DASHBOARD_BASE_URL || DEFAULT_BASE_URL,
    requiredChanges: Number(process.argv[3] || process.env.COLLECTOR_REQUIRED_CHANGES || 2),
    timeoutMs: Number(process.argv[4] || process.env.COLLECTOR_TIMEOUT_MS || 135000),
  };
}

async function fetchState(baseUrl) {
  const response = await fetch(new URL('/api/state', baseUrl));
  if (!response.ok) {
    throw new Error(`GET /api/state failed: ${response.status}`);
  }
  return response.json();
}

async function main() {
  const { baseUrl, requiredChanges, timeoutMs } = parseArgs();
  const deadline = Date.now() + timeoutMs;
  const observed = [];
  let last = null;

  while (Date.now() < deadline && observed.length < requiredChanges + 1) {
    const state = await fetchState(baseUrl);
    const collectedAt = state && state.meta && state.meta.collected_at;
    const karpathy = (state.bots || []).find((bot) => bot.id === 'karpathy');
    if (!karpathy || karpathy.status !== 'active') {
      throw new Error(`karpathy status not active: ${karpathy ? karpathy.status : 'missing'}`);
    }
    if (collectedAt && collectedAt !== last) {
      observed.push(collectedAt);
      last = collectedAt;
    }
    if (observed.length >= requiredChanges + 1) break;
    await sleep(5000);
  }

  const changes = Math.max(0, observed.length - 1);
  if (changes < requiredChanges) {
    throw new Error(`collector refreshed ${changes}/${requiredChanges} times: ${observed.join(', ')}`);
  }
  console.log(`OK collector refresh: changes=${changes} collected_at=${observed.join(' -> ')}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
