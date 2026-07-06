import assert from "node:assert/strict";
import sendHandler from "../mirror/api/send.js";
import configHandler from "../mirror/api/send-config.js";
import { PREFIX } from "../mirror/api/send.js";
import { authorize } from "../mirror/auth-core.js";
import middleware from "../mirror/middleware.js";

function mockReq(method, body, cookie = "") {
  return {
    method,
    body,
    headers: { cookie },
    async *[Symbol.asyncIterator]() {},
  };
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: "",
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(key, value) {
      this.headers[key] = value;
    },
    end(value) {
      this.body = value;
    },
    json(value) {
      this.end(JSON.stringify(value));
    },
  };
}

async function call(handler, req) {
  const res = mockRes();
  await handler(req, res);
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

const oldAccess = process.env.DASHBOARD_ACCESS_KEY;
const oldWebhook = process.env.DISCORD_WEBHOOK_URL;
const oldFetch = globalThis.fetch;
process.env.DASHBOARD_ACCESS_KEY = "local-secret";
delete process.env.DISCORD_WEBHOOK_URL;

assert.deepEqual(authorize({ expectedKey: "" }), {
  ok: false,
  status: 503,
  detail: "DASHBOARD_ACCESS_KEY not configured",
});
assert.deepEqual(authorize({ expectedKey: "local-secret", cookieHeader: "" }), {
  ok: false,
  status: 401,
  detail: "unauthorized",
});
assert.deepEqual(authorize({ expectedKey: "local-secret", providedKey: "local-secret" }), {
  ok: true,
  setCookie: true,
});
assert.deepEqual(authorize({ expectedKey: "local-secret", cookieHeader: "dashboard_access=local-secret" }), {
  ok: true,
  setCookie: false,
});

const blockedPage = middleware(new Request("https://dashboard.example/office"));
assert.equal(blockedPage.status, 401);
const allowedRedirect = middleware(new Request("https://dashboard.example/office?access_key=local-secret"));
assert.equal(allowedRedirect.status, 307);
assert.match(allowedRedirect.headers.get("set-cookie") || "", /dashboard_access=local-secret/);

const unauthorized = await call(configHandler, mockReq("GET", null));
assert.equal(unauthorized.status, 401);

const config = await call(configHandler, mockReq("GET", null, "dashboard_access=local-secret"));
assert.equal(config.status, 200);
assert.equal(config.body.enabled, false);
assert.equal(config.body.prefix, "[dashboard]");

const missingWebhook = await call(
  sendHandler,
  mockReq("POST", { target: "karpathy", message: "smoke" }, "dashboard_access=local-secret")
);
assert.equal(missingWebhook.status, 200);
assert.equal(missingWebhook.body.sent, false);
assert.equal(missingWebhook.body.enabled, false);
assert.match(missingWebhook.body.preview, /^\[dashboard\] <@1490867891707445410> smoke$/);
assert.equal(PREFIX, "[dashboard]");

let relayContent = "";
process.env.DISCORD_WEBHOOK_URL = "https://relay.example/webhook";
globalThis.fetch = async (_url, options) => {
  relayContent = JSON.parse(options.body).content;
  return { ok: true, status: 204 };
};
const sent = await call(
  sendHandler,
  mockReq("POST", { target: "karpathy", message: "live smoke" }, "dashboard_access=local-secret")
);
assert.equal(sent.status, 200);
assert.equal(sent.body.sent, true);
assert.equal(sent.body.enabled, true);
assert.equal(relayContent, "[dashboard] <@1490867891707445410> live smoke");

if (oldAccess === undefined) delete process.env.DASHBOARD_ACCESS_KEY;
else process.env.DASHBOARD_ACCESS_KEY = oldAccess;
if (oldWebhook === undefined) delete process.env.DISCORD_WEBHOOK_URL;
else process.env.DISCORD_WEBHOOK_URL = oldWebhook;
globalThis.fetch = oldFetch;

console.log("OK mirror auth/api smoke: auth_core=pass middleware=401/307 unauthorized=401 config=200 send_preview=200 relay_prefix=[dashboard]");
