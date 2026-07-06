#!/usr/bin/env node
/* Verify the office page uses document scrolling and cards remain reachable. */

const { chromium } = require('playwright');

const DEFAULT_BASE_URL = 'http://127.0.0.1:8787';

function baseUrl() {
  return process.argv[2] || process.env.DASHBOARD_BASE_URL || DEFAULT_BASE_URL;
}

async function assertVisibleInViewport(page, locator, label) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error(`${label}: no bounding box`);
  }
  const viewport = page.viewportSize();
  if (!viewport) {
    throw new Error(`${label}: no viewport`);
  }
  const margin = 2;
  if (box.y < margin || box.y + box.height > viewport.height - margin) {
    throw new Error(`${label}: not fully reachable in viewport y=${box.y} h=${box.height}`);
  }
  const hiddenByChrome = await locator.evaluate((node) => {
    function overlaps(left, right) {
      return left.left < right.right && left.right > right.left && left.top < right.bottom && left.bottom > right.top;
    }
    const rect = node.getBoundingClientRect();
    const topbar = document.querySelector('.topbar')?.getBoundingClientRect();
    const source = document.querySelector('.source-row')?.getBoundingClientRect();
    return Boolean((topbar && overlaps(rect, topbar)) || (source && overlaps(rect, source)));
  });
  if (hiddenByChrome) {
    throw new Error(`${label}: hidden behind sticky dashboard chrome`);
  }
}

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));

  try {
    const response = await page.goto(new URL('/office', baseUrl()).toString(), { waitUntil: 'networkidle', timeout: 15000 });
    if (!response || response.status() >= 400) {
      throw new Error(`/office failed with ${response ? response.status() : 'no response'}`);
    }

    const metrics = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
      topbarBottom: document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0,
      sourceTop: document.querySelector('.source-row')?.getBoundingClientRect().top ?? 0,
    }));
    if (metrics.scrollHeight <= metrics.viewportHeight + 120) {
      throw new Error(`office page is not document-scrollable: ${metrics.scrollHeight}/${metrics.viewportHeight}`);
    }
    if (metrics.sourceTop < metrics.topbarBottom) {
      throw new Error(`source row starts under sticky topbar: sourceTop=${metrics.sourceTop} topbarBottom=${metrics.topbarBottom}`);
    }

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(120);
    const bottom = await page.evaluate(() => ({
      scrollY: window.scrollY,
      maxScrollY: document.documentElement.scrollHeight - window.innerHeight,
    }));
    if (bottom.scrollY < bottom.maxScrollY - 4) {
      throw new Error(`could not reach office page bottom: ${bottom.scrollY}/${bottom.maxScrollY}`);
    }

    const coffeeCards = page.locator('.coffee-zone .agent-card');
    const coffeeCount = await coffeeCards.count();
    if (coffeeCount < 2) {
      throw new Error(`expected at least two coffee cards, got ${coffeeCount}`);
    }
    for (let index = 0; index < coffeeCount; index += 1) {
      await assertVisibleInViewport(page, coffeeCards.nth(index), `coffee card ${index + 1}`);
    }

    const sleepZone = page.locator('.sleep-zone');
    await assertVisibleInViewport(page, sleepZone, 'offline sleep zone');
    const sleepWidth = await sleepZone.evaluate((node) => node.getBoundingClientRect().width);
    if (sleepWidth < 240) {
      throw new Error(`offline sleep zone too narrow: ${sleepWidth}`);
    }

    if (consoleErrors.length > 0) {
      throw new Error(`JS console errors:\n${consoleErrors.map((error) => `- ${error}`).join('\n')}`);
    }
    console.log(`OK office scroll: coffee_cards=${coffeeCount} bottom=${Math.round(bottom.scrollY)}/${Math.round(bottom.maxScrollY)}`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
