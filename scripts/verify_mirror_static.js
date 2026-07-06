#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const MIRROR = path.join(ROOT, "mirror");
const banned = [
  /\/Users\/tofu_mac/g,
  /DISCORD_WEBHOOK_URL\s*=\s*https?:/g,
  /DASHBOARD_ACCESS_KEY\s*=\s*[^"'\s]+/g,
  /cdn\.discordapp\.com\/avatars/g,
];

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return files(full);
    return [full];
  });
}

const leaks = [];
for (const file of files(MIRROR)) {
  if (/\.(png|jpg|jpeg|webp)$/i.test(file)) continue;
  const text = fs.readFileSync(file, "utf8");
  for (const pattern of banned) {
    if (pattern.test(text)) leaks.push(`${path.relative(ROOT, file)} matches ${pattern}`);
    pattern.lastIndex = 0;
  }
}

const state = JSON.parse(fs.readFileSync(path.join(MIRROR, "state.json"), "utf8"));
if (!Array.isArray(state.works) || !Array.isArray(state.bots)) {
  leaks.push("mirror/state.json missing works/bots arrays");
}
const controlSnapshotPath = path.join(MIRROR, "control-snapshot.json");
if (!fs.existsSync(controlSnapshotPath)) {
  leaks.push("mirror/control-snapshot.json missing");
} else {
  const controlSnapshot = JSON.parse(fs.readFileSync(controlSnapshotPath, "utf8"));
  if (!controlSnapshot.snapshot || !controlSnapshot.generatedAt) {
    leaks.push("mirror/control-snapshot.json missing snapshot contract");
  }
}
const vercelConfig = JSON.parse(fs.readFileSync(path.join(MIRROR, "vercel.json"), "utf8"));
if (!vercelConfig.headers?.some((entry) => entry.source === "/control-snapshot.json")) {
  leaks.push("mirror/vercel.json missing control snapshot no-store header");
}
if (!vercelConfig.rewrites?.some((entry) => entry.source === "/control")) {
  leaks.push("mirror/vercel.json missing /control rewrite");
}
if (!vercelConfig.rewrites?.some((entry) => entry.source === "/demo")) {
  leaks.push("mirror/vercel.json missing /demo rewrite");
}
if (leaks.length) {
  console.error(leaks.join("\n"));
  process.exit(1);
}
console.log(`OK mirror static scan: files=${files(MIRROR).length} works=${state.works.length} bots=${state.bots.length}`);
