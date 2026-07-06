#!/usr/bin/env node
"use strict";

const { chromium } = require("playwright");

const baseUrl = process.argv[2] || "http://127.0.0.1:8787";
const taskId = process.argv[3] || "2026-07-02-live-dashboard";

function overlap(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function overlapArea(a, b) {
  const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return x * y;
}

async function assertRelayLauncher(page, route, selector, expectedTarget) {
  await page.goto(new URL(route, baseUrl).toString(), { waitUntil: "networkidle", timeout: 15000 });
  const launcher = page.locator(selector).first();
  await launcher.waitFor({ state: "visible", timeout: 5000 });
  await launcher.click();
  const state = await page.evaluate(() => ({
    target: document.querySelector("#relayTarget")?.value || "",
    focused: document.activeElement === document.querySelector("#relayMessage"),
    placeholder: document.querySelector("#relayMessage")?.getAttribute("placeholder") || "",
  }));
  if (state.target !== expectedTarget) {
    throw new Error(`${route} ${selector}: relay target ${state.target}, expected ${expectedTarget}`);
  }
  if (!state.focused) {
    throw new Error(`${route} ${selector}: relay message input was not focused`);
  }
  if (!state.placeholder.includes("카파시")) {
    throw new Error(`${route} ${selector}: relay placeholder did not name target (${state.placeholder})`);
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const consoleErrors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    page.on("console", (message) => {
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource:")) {
        consoleErrors.push(message.text());
      }
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));

    await page.goto(new URL("/workload", baseUrl).toString(), { waitUntil: "networkidle", timeout: 15000 });
    const topbar = await page.evaluate(() => {
      const nav = document.querySelector('.nav-tabs a[href="/workload"]').getBoundingClientRect();
      const relay = document.querySelector(".relay-form").getBoundingClientRect();
      const select = document.querySelector("#relayTarget");
      return {
        nav,
        relay,
        selectLabel: select.options[select.selectedIndex]?.textContent || "",
        overlap: nav.left < relay.right && nav.right > relay.left && nav.top < relay.bottom && nav.bottom > relay.top,
      };
    });
    if (topbar.overlap) {
      throw new Error(`topbar overlap: ${JSON.stringify(topbar)}`);
    }
    if (!topbar.selectLabel.trim()) {
      throw new Error("relay select has blank default label");
    }

    await assertRelayLauncher(page, "/office", '.agent-card[data-relay-target="karpathy"]', "karpathy");
    await assertRelayLauncher(page, "/board", '.participant-chip[data-relay-target="karpathy"]', "karpathy");
    await assertRelayLauncher(page, "/workload", '.workload-row[data-relay-target="karpathy"]', "karpathy");

    await page.goto(new URL("/office", baseUrl).toString(), { waitUntil: "networkidle", timeout: 15000 });
    const office = await page.evaluate(() => {
      function areaOverlap(a, b) {
        const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        return x * y;
      }
      const scene = document.querySelector(".office-scene").getBoundingClientRect();
      const rug = document.querySelector(".office-rug").getBoundingClientRect();
      const zones = Array.from(document.querySelectorAll(".zone")).map((zone) => ({
        className: zone.className,
        rect: zone.getBoundingClientRect(),
      }));
      return {
        rugSceneRatio: (rug.width * rug.height) / (scene.width * scene.height),
        rugZoneOverlap: zones.map((zone) => ({ className: zone.className, area: areaOverlap(rug, zone.rect) })),
      };
    });
    if (office.rugSceneRatio > 0.16) {
      throw new Error(`office rug too dominant: ratio=${office.rugSceneRatio}`);
    }
    if (!office.rugZoneOverlap.some((item) => item.area > 8000)) {
      throw new Error(`office rug is not integrated with bot zones: ${JSON.stringify(office.rugZoneOverlap)}`);
    }
    const cards = page.locator(".agent-card");
    for (let index = 0; index < await cards.count(); index += 1) {
      await cards.nth(index).scrollIntoViewIfNeeded();
      const visible = await cards.nth(index).evaluate((node) => {
        function rectsOverlap(a, b) {
          return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        }
        const card = node.getBoundingClientRect();
        const topbar = document.querySelector(".topbar").getBoundingClientRect();
        const source = document.querySelector(".source-row").getBoundingClientRect();
        return {
          card,
          topbar,
          source,
          hiddenByChrome: rectsOverlap(card, topbar) || rectsOverlap(card, source),
        };
      });
      if (visible.hiddenByChrome) {
        throw new Error(`office card ${index + 1} hidden behind fixed chrome: ${JSON.stringify(visible)}`);
      }
    }

    await page.goto(new URL(`/task/${encodeURIComponent(taskId)}`, baseUrl).toString(), { waitUntil: "networkidle", timeout: 15000 });
    await page.waitForTimeout(200);
    const workflow = await page.evaluate(() => {
      const paths = Array.from(document.querySelectorAll("#connectorLayer > path"));
      const events = Array.from(document.querySelectorAll(".workflow-event"));
      const bands = Array.from(document.querySelectorAll(".workflow-band")).map((band) => {
        const scroller = band.querySelector(".band-events");
        const last = scroller?.querySelector(".workflow-event:last-child")?.getBoundingClientRect();
        const rect = scroller?.getBoundingClientRect();
        return {
          title: band.querySelector(".band-title")?.innerText || "",
          scrollWidth: scroller?.scrollWidth || 0,
          clientWidth: scroller?.clientWidth || 0,
          lastClipped: Boolean(last && rect && last.right > rect.right + 1),
        };
      });
      return {
        pathCount: paths.length,
        arrowCount: paths.filter((path) => path.getAttribute("marker-end")).length,
        missingIndexes: events.filter((event) => !event.querySelector(".flow-index")).length,
        clippedBands: bands.filter((band) => band.scrollWidth > band.clientWidth + 2 || band.lastClipped),
      };
    });
    if (workflow.pathCount || workflow.arrowCount) {
      throw new Error(`workflow SVG connectors still rendered: ${JSON.stringify(workflow)}`);
    }
    if (workflow.missingIndexes) {
      throw new Error(`workflow events missing sequence badges: ${JSON.stringify(workflow)}`);
    }
    if (workflow.clippedBands.length) {
      throw new Error(`workflow band cards clipped: ${JSON.stringify(workflow.clippedBands)}`);
    }

    if (consoleErrors.length) {
      throw new Error(`JS console errors:\n${consoleErrors.map((error) => `- ${error}`).join("\n")}`);
    }
    console.log("OK R25 UI: relay launchers=office/board/workload connector=badges-only topbar=clear office=reachable workflow=unclipped");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
