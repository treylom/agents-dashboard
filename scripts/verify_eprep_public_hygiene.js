#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SKIP_DIRS = new Set([".git", "node_modules", "artifacts", "mirror", "__pycache__"]);
const SKIP_FILES = new Set(["dashboard-state.json"]);
const TEXT_EXTENSIONS = new Set([".js", ".json", ".md", ".py", ".txt", ".yml", ".yaml", ".html", ".css"]);

const privateRoots = [
  "/" + ["Users", "tofu_mac"].join("/"),
  "/" + ["home", "tofu"].join("/"),
];
const privateName = "\uc7ac\uacbd\ub2d8";
const staleDelayLabels = [
  ["2", "~", "5", "분"].join(""),
  ["2", "-", "5", "분"].join(""),
  ["미러 데이터 ", "1", "~", "2", "분 지연"].join(""),
];

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    if (SKIP_FILES.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (TEXT_EXTENSIONS.has(path.extname(entry.name))) files.push(full);
  }
  return files;
}

function readRelative(file) {
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  const files = walk(ROOT);
  const violations = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file);
    for (const needle of [...privateRoots, privateName, ...staleDelayLabels]) {
      if (text.includes(needle)) violations.push(`${rel}: contains reserved public string`);
    }
  }
  assert(violations.length === 0, violations.join("\n"));

  const app = readRelative("public/app.js");
  assert(app.includes("미러 main 15분 스냅샷"), "freshness label must disclose main snapshot cadence");
  assert(app.includes("data 브랜치 90초(공개 후 raw 활성)"), "freshness label must disclose data branch activation condition");

  const readme = readRelative("README.md");
  assert(readme.includes("UI language policy"), "README missing UI language policy");
  assert(readme.includes("Korean"), "README must state Korean UI policy");
  assert(readme.includes("15 minutes") && readme.includes("90 seconds"), "README missing two-tier freshness policy");

  console.log("OK E-prep public hygiene: paths labels delay copy README");
}

main();
