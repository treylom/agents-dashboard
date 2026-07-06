#!/usr/bin/env node
"use strict";

const { chromium } = require("playwright");

const baseUrl = process.argv[2] || "http://127.0.0.1:8787";
const taskId = process.argv[3] || "2026-07-02-live-dashboard";

function pathSegments(d) {
  const numbers = [...String(d || "").matchAll(/[ML]\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map((match) => ({
    x: Number(match[1]),
    y: Number(match[2]),
  }));
  const segments = [];
  for (let index = 0; index < numbers.length - 1; index += 1) {
    segments.push({ a: numbers[index], b: numbers[index + 1] });
  }
  return segments;
}

function between(value, left, right) {
  return value >= Math.min(left, right) && value <= Math.max(left, right);
}

function segmentIntersectsRect(segment, rect) {
  const vertical = segment.a.x === segment.b.x;
  const horizontal = segment.a.y === segment.b.y;
  if (vertical) {
    return segment.a.x > rect.left && segment.a.x < rect.right && between(rect.top, segment.a.y, segment.b.y) && between(rect.bottom, segment.a.y, segment.b.y);
  }
  if (horizontal) {
    return segment.a.y > rect.top && segment.a.y < rect.bottom && between(rect.left, segment.a.x, segment.b.x) && between(rect.right, segment.a.x, segment.b.x);
  }
  throw new Error(`non-orthogonal segment: ${JSON.stringify(segment)}`);
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(`${baseUrl.replace(/\/$/, "")}/task/${encodeURIComponent(taskId)}`, { waitUntil: "networkidle" });
  await page.waitForSelector("#workflowWrap", { timeout: 5000 });

  const geometry = await page.evaluate(() => {
    const wrapRect = document.getElementById("workflowWrap").getBoundingClientRect();
    const cardRects = Array.from(document.querySelectorAll(".workflow-event")).map((card) => {
      const rect = card.getBoundingClientRect();
      return {
        left: rect.left - wrapRect.left + 1,
        right: rect.right - wrapRect.left - 1,
        top: rect.top - wrapRect.top + 1,
        bottom: rect.bottom - wrapRect.top - 1,
        label: card.innerText.split("\n").slice(0, 2).join(" "),
      };
    });
    const paths = Array.from(document.querySelectorAll("#connectorLayer > path")).map((path, index) => ({
      index,
      d: path.getAttribute("d"),
    }));
    const layerStyle = getComputedStyle(document.getElementById("connectorLayer"));
    const bandStyle = getComputedStyle(document.querySelector(".workflow-band"));
    return {
      cardRects,
      paths,
      layerZIndex: layerStyle.zIndex,
      layerPointerEvents: layerStyle.pointerEvents,
      bandZIndex: bandStyle.zIndex,
    };
  });

  const overlaps = [];
  for (const path of geometry.paths) {
    for (const segment of pathSegments(path.d)) {
      for (const rect of geometry.cardRects) {
        if (segmentIntersectsRect(segment, rect)) {
          overlaps.push({ path: path.index, segment, card: rect.label });
        }
      }
    }
  }

  await browser.close();

  if (geometry.layerZIndex !== "0" || geometry.layerPointerEvents !== "none" || geometry.bandZIndex !== "2") {
    throw new Error(`bad layer order: ${JSON.stringify({ layerZIndex: geometry.layerZIndex, layerPointerEvents: geometry.layerPointerEvents, bandZIndex: geometry.bandZIndex })}`);
  }
  if (overlaps.length) {
    throw new Error(`connector overlaps cards: ${JSON.stringify(overlaps.slice(0, 5))}`);
  }

  console.log(`OK connector no-overlap: paths=${geometry.paths.length} cards=${geometry.cardRects.length} overlaps=0 layerZ=${geometry.layerZIndex} bandZ=${geometry.bandZIndex}`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
