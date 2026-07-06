#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertMeetingRoomClockLayout() {
  const pixel = read("public/pixel-office.js");
  assert(pixel.includes("clock: '12'"), "H1 missing 12 o'clock meeting room anchor");
  assert(pixel.includes("clock: '2'"), "H1 missing 2 o'clock meeting room anchor");
  assert(pixel.includes("clock: '5'"), "H1 missing 5 o'clock meeting room anchor");
  assert(pixel.includes("ISO_LARGE_OFFICE_ANCHOR"), "H1 missing large 5 o'clock office anchor");
  assert(pixel.includes("drawLargeOfficeArea"), "H1 missing large office renderer");
  assert(pixel.includes("__isoOfficeRoomAudit"), "H1 missing browser room audit surface");
}

function assertEventsRoute() {
  const html = read("public/index.html");
  const app = read("public/app.js");
  const css = read("public/styles.css");
  assert(html.includes('href="/events"'), "H2 nav missing /events route");
  assert(app.includes('["office", "events", "demo", "board", "workload", "control"]'), "H2 parseRoute missing events/demo");
  assert(app.includes("function renderEvents"), "H2 missing events view renderer");
  assert(app.includes("allDashboardEvents"), "H2 missing event aggregation");
  assert(css.includes(".events-view"), "H2 missing events view styling");
  assert(app.includes("office-event-feed"), "H2 must preserve office popup feed");
}

function assertDataBranchRefresh() {
  const app = read("public/app.js");
  const push = read("scripts/push_mirror.py");
  assert(app.includes("RAW_DATA_BRANCH_BASE"), "H3 app missing raw data branch base URL");
  assert(app.includes("remoteDataSnapshotUrl"), "H3 app missing raw data snapshot helper");
  assert(app.includes("dataBranch") && app.includes("bundled"), "H3 app missing raw->bundled fallback source labels");
  assert(push.includes("push_data_branch"), "H3 push_mirror missing data branch push function");
  assert(push.includes("--data-only"), "H3 push_mirror missing data-only mode");
  assert(push.includes("data-branch-metadata.json"), "H3 data branch missing metadata artifact");
  assert(push.includes('"deploymentEnabled"') && push.includes('"data": False'), "H3 data branch must disable Vercel deployments");
  assert(push.includes('{"source": "/events", "destination": "/index.html"}'), "H2 mirror config missing /events SPA rewrite");
}

function main() {
  assertMeetingRoomClockLayout();
  assertEventsRoute();
  assertDataBranchRefresh();
  console.log("OK R4 feedback: room layout events route data branch refresh");
}

main();
