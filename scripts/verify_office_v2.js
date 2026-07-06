#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "artifacts", "office-v2");
const DEFAULT_BASE_URL = "http://127.0.0.1:8787";
const EXPECTED_ATLAS_STATES = "idle,walk,work,talk,sleep";
const EXPECTED_SPRITE_COUNT = 7;
const EXPECTED_ATLAS_WIDTH = 192;
const EXPECTED_ATLAS_HEIGHT = 320;

function baseUrl() {
  return process.argv[2] || process.env.DASHBOARD_BASE_URL || DEFAULT_BASE_URL;
}

function expectedZone(bot) {
  if (bot.status === "offline") return "sleep";
  if (bot.status === "active" || (bot.active_work_ids || []).length) return "desk";
  return "coffee";
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const url = baseUrl();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });

  try {
    const stateResponse = await page.request.get(new URL("/api/state", url).toString());
    if (!stateResponse.ok()) throw new Error(`/api/state failed: ${stateResponse.status()}`);
    const state = await stateResponse.json();
    const bots = Array.isArray(state.bots) ? state.bots : [];
    const works = Array.isArray(state.works) ? state.works : [];
    if (!bots.length || !works.length) throw new Error(`state missing bots/works: bots=${bots.length} works=${works.length}`);

    const response = await page.goto(new URL("/office", url).toString(), { waitUntil: "networkidle", timeout: 15000 });
    if (!response || response.status() >= 400) throw new Error(`/office failed: ${response ? response.status() : "no response"}`);

    await page.locator(".office-v2-scene").waitFor({ state: "visible", timeout: 5000 });
    await page.locator("[data-office-canvas]").waitFor({ state: "visible", timeout: 5000 });
    for (const selector of [".meeting-table-area", ".desk-area", ".coffee-area", ".sleep-area", ".done-board-area"]) {
      await page.locator(selector).waitFor({ state: "visible", timeout: 5000 });
    }

    await page.waitForFunction(() => {
      const canvas = document.querySelector("[data-office-canvas]");
      if (!canvas || !canvas.width || !canvas.height) return false;
      const context = canvas.getContext("2d");
      if (!context) return false;
      const sample = context.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let index = 3; index < sample.length; index += 4) {
        if (sample[index] > 0) return true;
      }
      return false;
    }, { timeout: 5000 });

    await page.waitForFunction((expectedCount) => {
      const audit = window.__officeSpriteAudit;
      if (!Array.isArray(audit) || audit.length < expectedCount) return false;
      return audit.every((sprite) => sprite.loaded && sprite.width >= 192 && sprite.height >= 320);
    }, EXPECTED_SPRITE_COUNT, { timeout: 7000 });

    const audit = await page.evaluate((rawBots) => rawBots.map((bot) => {
      const card = document.querySelector(`.agent-card[data-relay-target="${CSS.escape(bot.id)}"]`);
      return {
        id: bot.id,
        expectedZone: bot.expectedZone,
        found: Boolean(card),
        zone: card?.dataset.zone || "",
        replayState: card?.dataset.replayState || "",
        sprite: card?.classList.contains("agent-sprite") || false,
      };
    }), bots.map((bot) => ({ ...bot, expectedZone: expectedZone(bot) })));

    const missing = audit.filter((item) => !item.found);
    if (missing.length) throw new Error(`missing office agents: ${missing.map((item) => item.id).join(", ")}`);
    const wrongZone = audit.filter((item) => item.zone !== item.expectedZone);
    if (wrongZone.length) throw new Error(`office v2 zone mismatch: ${JSON.stringify(wrongZone)}`);
    const notSprites = audit.filter((item) => !item.sprite);
    if (notSprites.length) throw new Error(`office agents without sprite class: ${JSON.stringify(notSprites)}`);
    const invalidReplay = audit.filter((item) => !EXPECTED_ATLAS_STATES.split(",").includes(item.replayState));
    if (invalidReplay.length) throw new Error(`office agents with invalid replay state: ${JSON.stringify(invalidReplay)}`);

    const canvasAudit = await page.evaluate((expectedStates) => {
      const canvas = document.querySelector("[data-office-canvas]");
      const context = canvas?.getContext("2d");
      let paintedPixels = 0;
      if (canvas && context) {
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let index = 3; index < data.length; index += 4) {
          if (data[index] > 0) paintedPixels += 1;
        }
      }
      return {
        found: Boolean(canvas),
        width: canvas?.width || 0,
        height: canvas?.height || 0,
        states: canvas?.dataset.atlasStates || "",
        mode: canvas?.dataset.atlasMode || "",
        spriteCount: canvas?.dataset.spriteCount || "",
        columns: canvas?.dataset.atlasColumns || "",
        frameWidth: canvas?.dataset.frameWidth || "",
        frameHeight: canvas?.dataset.frameHeight || "",
        paintedPixels,
        expectedStates,
        spriteAudit: Array.isArray(window.__officeSpriteAudit) ? window.__officeSpriteAudit : [],
      };
    }, EXPECTED_ATLAS_STATES);

    if (!canvasAudit.found) throw new Error("office replay canvas missing");
    if (canvasAudit.states !== EXPECTED_ATLAS_STATES) throw new Error(`office atlas states mismatch: ${JSON.stringify(canvasAudit)}`);
    if (canvasAudit.columns !== "4" || canvasAudit.frameWidth !== "48" || canvasAudit.frameHeight !== "64") {
      throw new Error(`office atlas frame contract mismatch: ${JSON.stringify(canvasAudit)}`);
    }
    if (canvasAudit.mode !== "bot-specific" || Number(canvasAudit.spriteCount) < EXPECTED_SPRITE_COUNT) {
      throw new Error(`office sprite atlas mode/count mismatch: ${JSON.stringify(canvasAudit)}`);
    }
    const spriteAudit = canvasAudit.spriteAudit || [];
    if (spriteAudit.length < EXPECTED_SPRITE_COUNT) {
      throw new Error(`office sprite audit missing bots: ${JSON.stringify(spriteAudit)}`);
    }
    const unloadedSprites = spriteAudit.filter((sprite) => !sprite.loaded || sprite.width !== EXPECTED_ATLAS_WIDTH || sprite.height !== EXPECTED_ATLAS_HEIGHT);
    if (unloadedSprites.length) throw new Error(`office sprites failed to load atlas contract: ${JSON.stringify(unloadedSprites)}`);
    if (canvasAudit.width < 320 || canvasAudit.height < 520 || canvasAudit.paintedPixels < 200) {
      throw new Error(`office replay canvas did not render enough pixels: ${JSON.stringify(canvasAudit)}`);
    }

    const activeWorks = works.filter((work) => work.polarity !== "done" && work.stage !== "완료");
    const tableCount = await page.locator(".meeting-table-card").count();
    if (activeWorks.length && tableCount < 1) throw new Error("active works exist but no meeting table rendered");

    const speechCount = await page.locator(".speech-bubble").count();
    const botsWithActiveWork = bots.filter((bot) => (bot.active_work_ids || []).length).length;
    if (botsWithActiveWork && speechCount < 1) throw new Error("active work bots exist but no speech bubble rendered");

    await page.screenshot({ path: path.join(OUT_DIR, "office-v2-desktop.png"), fullPage: true });
    await page.locator("[data-office-canvas]").screenshot({ path: path.join(OUT_DIR, "office-v2-canvas.png") });
    const canvasDataUrl = await page.evaluate(() => document.querySelector("[data-office-canvas]").toDataURL("image/png"));
    fs.writeFileSync(path.join(OUT_DIR, "office-v2-canvas-buffer.png"), Buffer.from(canvasDataUrl.split(",")[1], "base64"));

    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await mobile.goto(new URL("/office", url).toString(), { waitUntil: "networkidle", timeout: 15000 });
    await mobile.locator(".office-v2-layout").waitFor({ state: "visible", timeout: 5000 });
    await mobile.screenshot({ path: path.join(OUT_DIR, "office-v2-mobile.png"), fullPage: true });
    await mobile.close();

    console.log(`OK office v2: bots=${bots.length} sprites=${spriteAudit.length} tables=${tableCount} speech=${speechCount} canvas_pixels=${canvasAudit.paintedPixels} atlas=${canvasAudit.states} screenshots=${path.relative(ROOT, OUT_DIR)}`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
