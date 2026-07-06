#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

function readJson(file) {
  return JSON.parse(read(file));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertFreshCloneTestContract() {
  const pkg = readJson("package.json");
  assert(pkg.scripts.test && !pkg.scripts.test.includes("mirror/"), "npm test must not require the untracked mirror tree");
  assert(pkg.scripts["test:mirror"] && pkg.scripts["test:mirror"].includes("mirror/"), "mirror checks must live in test:mirror");
}

function assertDemoUiContract() {
  const app = read("public/app.js");
  const html = read("public/index.html");
  assert(app.includes("/api/demo-data"), "demo UI must fetch /api/demo-data");
  assert(app.includes("/demo/office-demo.json"), "demo UI must keep the static JSON fallback");
  assert(app.includes("function renderDemo"), "demo route renderer missing");
  assert(app.includes("function demoDashboardState"), "demo data hydration missing");
  assert(html.includes('href="/demo"'), "top navigation must expose /demo");
}

function assertCollectorAndRosterContract() {
  assert(!fs.existsSync(path.join(ROOT, "collectors", "claude_code.py")), "unused claude_code.py duplicate must be removed");
  assert(!fs.existsSync(path.join(ROOT, "collectors", "meeting_watchdog.py")), "unused meeting_watchdog.py duplicate must be removed");
  assert(!fs.existsSync(path.join(ROOT, "agent-office", "config", "bot-roster.json")), "agent-office roster duplicate must be removed");
  const collector = read("agent-office/collectors/claude-code.js");
  assert(collector.includes("loadBotRoster"), "agent-office collector must use loadBotRoster");
  assert(collector.includes("..\", \"..\", \"config\"") || collector.includes("..', '..', 'config'"), "agent-office collector must prefer the root roster");
}

function assertDocsContract() {
  const readme = read("README.md");
  const buildLog = read("docs/phase-e-build-log.md");
  for (const token of ["npm install", "python3 -m venv .venv", "npm run serve", "/demo"]) {
    assert(readme.includes(token), `README missing ${token}`);
  }
  assert(readme.includes("collectors/pipelines.py"), "README must document Python collectors");
  assert(readme.includes("agent-office/collectors/*.js"), "README must document office JS collectors");
  assert(buildLog.includes("Python duplicate collectors removed"), "build log must record collector disposition");
  assert(buildLog.includes("root config/bot-roster.json"), "build log must record roster single source");
}

assertFreshCloneTestContract();
assertDemoUiContract();
assertCollectorAndRosterContract();
assertDocsContract();

console.log("OK Phase E package verifier");
