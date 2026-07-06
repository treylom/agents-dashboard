#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "artifacts", "screenshots");
const baseUrl = process.argv[2] || "http://127.0.0.1:8787";
const viewports = [
  { label: "iphone", width: 390, height: 844 },
  { label: "tablet", width: 768, height: 1024 },
];
const routes = ["/office", "/board", "/workload"];

function safeName(route) {
  return route.replace(/^\//, "").replace(/[^a-z0-9_-]+/gi, "-");
}

async function assertMobileUsable(page, route, viewport) {
  await page.goto(new URL(route, baseUrl).toString(), { waitUntil: "networkidle", timeout: 15000 });
  await page.locator("body").waitFor({ state: "visible", timeout: 5000 });
  const result = await page.evaluate(() => {
    const overflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const smallTargets = Array.from(document.querySelectorAll("button, input, select, .nav-tabs a"))
      .map((node) => {
        const rect = node.getBoundingClientRect();
        return { tag: node.tagName, width: rect.width, height: rect.height };
      })
      .filter((rect) => rect.width < 44 || rect.height < 44);
    const cards = Array.from(document.querySelectorAll(".work-card, .workload-row, .agent-card, .workflow-event"));
    const tooWideCards = cards.filter((node) => {
      const rect = node.getBoundingClientRect();
      return rect.width > document.documentElement.clientWidth + 1;
    }).length;
    return { overflowX, smallTargets, tooWideCards, text: document.body.innerText };
  });
  if (result.overflowX > 2) {
    throw new Error(`${viewport.label} ${route}: horizontal overflow ${result.overflowX}`);
  }
  if (result.smallTargets.length) {
    throw new Error(`${viewport.label} ${route}: touch targets below 44px ${JSON.stringify(result.smallTargets.slice(0, 3))}`);
  }
  if (result.tooWideCards) {
    throw new Error(`${viewport.label} ${route}: ${result.tooWideCards} cards wider than viewport`);
  }
  if (!/Agent Office|Work board|Load strips|Agent floor/.test(result.text)) {
    throw new Error(`${viewport.label} ${route}: expected dashboard text missing`);
  }
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of viewports) {
      const page = await browser.newPage({ viewport });
      for (const route of routes) {
        await assertMobileUsable(page, route, viewport);
        const output = path.join(OUT_DIR, `mobile-${viewport.label}-${safeName(route)}.png`);
        await page.screenshot({ path: output, fullPage: true });
        console.log(`captured ${path.relative(ROOT, output)}`);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
