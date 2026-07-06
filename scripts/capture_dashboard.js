#!/usr/bin/env node
/* Capture dashboard screenshots and assert the rendered page uses real state. */

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'artifacts', 'screenshots');
const DEFAULT_BASE_URL = 'http://127.0.0.1:8787';

function argBaseUrl() {
  return process.argv[2] || process.env.DASHBOARD_BASE_URL || DEFAULT_BASE_URL;
}

function safeName(input) {
  return input.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
}

function loadLocalState() {
  for (const filename of ['dashboard-state.json', 'dashboard-state.sample.json']) {
    const filePath = path.join(ROOT, filename);
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  }
  return null;
}

async function loadServerState(page, baseUrl) {
  try {
    const response = await page.request.get(new URL('/dashboard-state.json', baseUrl).toString());
    if (response.ok()) {
      return await response.json();
    }
  } catch (_) {
    // Local sample state is an acceptable fallback for assertions.
  }
  return loadLocalState();
}

function realMeetingNames(state) {
  if (!state || !Array.isArray(state.works)) {
    return [];
  }
  return state.works
    .map((work) => work && (work.title || work.id))
    .filter((name) => typeof name === 'string' && name.trim().length > 0);
}

async function pageText(page) {
  return page.locator('body').innerText({ timeout: 3000 }).catch(() => '');
}

async function assertVisibleMeetingName(page, names, label) {
  const text = await pageText(page);
  const matched = names.find((name) => text.includes(name));
  if (!matched) {
    throw new Error(`${label}: no real meeting name was visible`);
  }
  return matched;
}

async function gotoRequired(page, url, label) {
  const response = await page.goto(url, { waitUntil: 'networkidle', timeout: 15000 });
  if (!response) {
    throw new Error(`${label}: no response for ${url}`);
  }
  if (response.status() >= 400) {
    throw new Error(`${label}: HTTP ${response.status()} for ${url}`);
  }
  await page.locator('body').waitFor({ state: 'visible', timeout: 5000 });
  return response;
}

async function routeExists(page, url) {
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 7000 });
    if (!response || response.status() >= 400) {
      return false;
    }
    await page.locator('body').waitFor({ state: 'visible', timeout: 3000 });
    const text = await pageText(page);
    return text.trim().length > 0;
  } catch (_) {
    return false;
  }
}

async function screenshot(page, filename) {
  const outputPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: outputPath, fullPage: true });
  console.log(`captured ${path.relative(ROOT, outputPath)}`);
}

async function withTheme(page, theme) {
  await page.addInitScript((value) => {
    window.localStorage.setItem('agents-dashboard-theme', value === 'light' ? 'warm' : value);
  }, theme);
}

async function applyThemeClass(page, theme) {
  await page.evaluate((value) => {
    const normalized = value === 'light' ? 'warm' : value;
    document.documentElement.dataset.theme = normalized;
    document.documentElement.classList.toggle('dark', normalized === 'dark');
    document.documentElement.classList.toggle('light', normalized === 'warm');
  }, theme);
}

async function captureMain(page, baseUrl, names, theme) {
  await withTheme(page, theme);
  await gotoRequired(page, baseUrl, `main ${theme}`);
  await applyThemeClass(page, theme);
  const matched = await assertVisibleMeetingName(page, names, `main ${theme}`);
  await screenshot(page, `main-${theme}.png`);
  return matched;
}

async function captureFirstWork(page, baseUrl, names, firstWork) {
  const id = firstWork && firstWork.id;
  const title = firstWork && firstWork.title;
  const candidates = [];
  if (id) {
    candidates.push(`/task/${encodeURIComponent(id)}`);
    candidates.push(`/?work=${encodeURIComponent(id)}`);
    candidates.push(`/?task=${encodeURIComponent(id)}`);
  }

  for (const route of candidates) {
    const url = new URL(route, baseUrl).toString();
    if (await routeExists(page, url)) {
      await applyThemeClass(page, 'dark');
      await assertVisibleMeetingName(page, names, `first work ${route}`);
      await screenshot(page, `workflow-task-${safeName(id || 'first-work')}.png`);
      return route;
    }
  }

  await gotoRequired(page, baseUrl, 'main for first work click');
  if (title) {
    const link = page.getByText(title, { exact: false }).first();
    if (await link.isVisible({ timeout: 2000 }).catch(() => false)) {
      await link.click();
      await page.waitForLoadState('networkidle').catch(() => {});
      await applyThemeClass(page, 'dark');
      await assertVisibleMeetingName(page, names, 'first work click');
      await screenshot(page, `workflow-task-${safeName(id || title)}.png`);
      return 'clicked first work title';
    }
  }

  throw new Error('could not open workflow/task view for the first work');
}

async function captureOptionalFullscreen(page, baseUrl, routeName, routes, names) {
  for (const route of routes) {
    const url = new URL(route, baseUrl).toString();
    if (await routeExists(page, url)) {
      await applyThemeClass(page, 'dark');
      await assertVisibleMeetingName(page, names, `${routeName} ${route}`);
      await screenshot(page, `fullscreen-${routeName}.png`);
      return route;
    }
  }
  console.log(`skipped fullscreen ${routeName}: route not found`);
  return null;
}

async function main() {
  const baseUrl = argBaseUrl();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      if (message.text().startsWith('Failed to load resource:')) {
        return;
      }
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    consoleErrors.push(error.message);
  });

  try {
    const state = await loadServerState(page, baseUrl);
    const names = realMeetingNames(state);
    if (names.length === 0) {
      throw new Error('no real meeting names available from dashboard state');
    }
    const firstWork = state.works[0];

    await captureMain(page, baseUrl, names, 'dark');
    await captureMain(page, baseUrl, names, 'light');
    await captureFirstWork(page, baseUrl, names, firstWork);
    await captureOptionalFullscreen(page, baseUrl, 'office', ['/office', '/fullscreen/office'], names);
    await captureOptionalFullscreen(page, baseUrl, 'board', ['/board', '/fullscreen/board'], names);
    await captureOptionalFullscreen(page, baseUrl, 'workload', ['/workload', '/fullscreen/workload'], names);

    if (consoleErrors.length > 0) {
      throw new Error(`JS console errors:\n${consoleErrors.map((error) => `- ${error}`).join('\n')}`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
