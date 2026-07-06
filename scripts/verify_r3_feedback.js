#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertReplaySeekUi() {
  const html = read("public/index.html");
  const app = read("public/app.js");
  const css = read("public/styles.css");
  assert(html.includes("office-replay-seek"), "G1 index missing replay seek input");
  assert(html.includes("office-replay-jump"), "G1 index missing replay timestamp jump input");
  assert(app.includes("function seekOfficeReplay"), "G1 app missing seekOfficeReplay");
  assert(app.includes("function jumpOfficeReplayToTimestamp"), "G1 app missing jumpOfficeReplayToTimestamp");
  assert(app.includes("function initOfficeReplayControls"), "G1 app missing replay control binding");
  assert(app.includes("/api/office-replay"), "G1 app missing office replay API fetch");
  assert(app.includes("/demo/office-demo.json"), "G1 app missing static replay fallback for mirror");
  assert(css.includes(".office-replay-seek"), "G1 css missing replay seek styling");
}

function assertMobileTopbarCompaction() {
  const html = read("public/index.html");
  const app = read("public/app.js");
  const css = read("public/styles.css");
  assert(html.includes("topbar-actions-toggle"), "G2 index missing mobile topbar actions toggle");
  assert(app.includes("agents-topbar-actions-collapsed"), "G2 app missing persisted topbar collapsed state");
  assert(app.includes("data-topbar-actions-toggle"), "G2 app missing topbar action toggle binding");
  assert(css.includes("@media (max-width: 560px)") && css.includes(".topbar-actions.collapsed"), "G2 css missing 560px collapsed topbar rule");
  assert(css.includes(".relay-form-collapsible"), "G2 css missing relay form collapsible wrapper");
}

function main() {
  assertReplaySeekUi();
  assertMobileTopbarCompaction();
  console.log("OK R3 feedback: replay seek/jump UI and mobile topbar compaction");
}

main();
