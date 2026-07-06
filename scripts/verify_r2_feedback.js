#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const STATES = ["idle", "walk", "work", "talk", "sleep"];

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

function readJson(file) {
  return JSON.parse(read(file));
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertRosterAndSprites() {
  const roster = readJson("config/bot-roster.json");
  const slugs = new Set(roster.map((entry) => entry.slug));
  assert(slugs.has("hassabis"), "F1 roster missing hassabis");
  assert(slugs.has("geuljaegyeong"), "F1 roster missing canonical geuljaegyeong");

  const spriteManifest = readJson("assets/agent-sprites/manifest.json");
  const spriteBots = new Set(spriteManifest.bots.map((entry) => entry.id));
  assert(spriteBots.has("hassabis"), "F1 sprite atlas missing hassabis");
  assert(spriteBots.has("geuljaegyeong"), "F1 sprite atlas missing geuljaegyeong");

  const isoManifest = readJson("assets/iso-office-v1/manifest.json");
  for (const slug of ["hassabis", "gjk"]) {
    for (const state of STATES) {
      const key = `char-${slug}-${state}-01`;
      assert(isoManifest.characters[key], `F1 iso character missing ${key}`);
      assert(fs.existsSync(path.join(ROOT, "assets/iso-office-v1", isoManifest.characters[key])), `F1 iso character file missing ${key}`);
    }
  }
}

function assertControlSnapshotFallback() {
  const app = read("public/app.js");
  const push = read("scripts/push_mirror.py");
  assert(app.includes("control-snapshot.json"), "F4 app missing static control snapshot fallback");
  assert(app.includes("controlSnapshotLabel"), "F4 app missing snapshot label");
  assert(!app.includes("Control API fetch failed"), "F4 app still exposes fetch failed banner text");
  assert(push.includes("write_control_snapshot"), "F4 push_mirror missing control snapshot writer");
  assert(push.includes('"source": "/control-snapshot.json"') && push.includes("Cache-Control"), "F4 mirror config missing control snapshot no-store header");
}

function assertBoardWorkloadSnapshotSync() {
  const sampleState = readJson("dashboard-state.sample.json");
  assert(Array.isArray(sampleState.works) && sampleState.works.length > 0, "F3 sample state missing works");
  assert(Array.isArray(sampleState.bots) && sampleState.bots.length >= 6, "F3 sample state missing bots");
  const app = read("public/app.js");
  assert(app.includes("stateSnapshotSignature"), "F3 app missing snapshot-aware render signature");
  assert(app.includes("snapshotUpdatedAt"), "F3 board/workload missing snapshot timestamp surface");
}

function assertDraggableEventFeed() {
  const app = read("public/app.js");
  const css = read("public/styles.css");
  assert(app.includes("agents-office-event-feed-position"), "F2 app missing persisted event feed position");
  assert(app.includes("data-office-feed-drag"), "F2 app missing drag handle");
  assert(app.includes("pointerdown") && app.includes("pointermove"), "F2 app missing pointer drag handlers");
  assert(css.includes(".office-event-feed-host.dragging"), "F2 css missing dragging state");
  assert(css.includes("@media (max-width: 700px)") && css.includes("inset: auto 10px 10px"), "F2 mobile bottom sheet guard missing");
}

function assertMeetingRooms() {
  const pixel = read("public/pixel-office.js");
  assert(pixel.includes("DEFAULT_MEETING_ROOMS"), "F5 pixel office missing persistent default meeting rooms");
  assert(pixel.includes("ensureMeetingRooms"), "F5 pixel office missing room normalizer");
  assert(pixel.includes("room.active"), "F5 meeting room overlays missing active/empty distinction");
  assert(pixel.includes("transitionPlan"), "F5 meeting movement transition missing");
}

function main() {
  assertRosterAndSprites();
  assertControlSnapshotFallback();
  assertBoardWorkloadSnapshotSync();
  assertDraggableEventFeed();
  assertMeetingRooms();
  console.log("OK R2 feedback: sprites drag board/workload control fallback meeting rooms");
}

main();
