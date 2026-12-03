const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const script = fs.readFileSync("src/js/pass-script.js", "utf8");
function setup(responses, hash = "#" + "a".repeat(48)) {
  const nodes = {};
  for (const id of [
    "intro",
    "verify",
    "success",
    "unavailable",
    "already",
    "message",
    "email-form",
    "code-form",
    "email",
    "code",
    "sent-email",
    "claimed-email",
    "end-date",
    "resend",
    "change-email",
  ])
    nodes[id] = {
      hidden: false,
      value: "",
      textContent: "",
      handlers: {},
      addEventListener(type, fn) {
        this.handlers[type] = fn;
      },
      querySelector() {
        return (this.button ||= {});
      },
    };
  const calls = [];
  const context = {
    location: { hash, pathname: "/pass/" },
    history: {
      replaceState(...args) {
        calls.push(["history", ...args]);
      },
    },
    window: {
      MOMORA_PASS_CONFIG: {
        url: "https://example.test",
        anonKey: "sb_publishable_test",
      },
    },
    document: { getElementById: (id) => nodes[id] },
    fetch: async (url, opts) => {
      calls.push([url, JSON.parse(opts.body), opts.headers]);
      const response = await responses.shift();
      if (response instanceof Error) throw response;
      return {
        ok: response.ok !== false,
        json: async () => response.data || {},
      };
    },
    URLSearchParams,
    Intl,
    Date,
    Error,
    isNaN,
  };
  vm.runInNewContext(script, context);
  async function submit(id) {
    nodes[id].handlers.submit({
      preventDefault() {},
      currentTarget: nodes[id],
    });
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { nodes, calls, submit };
}
test("claims only after email verification and displays exact expiry", async () => {
  const s = setup([
    { data: {} },
    { data: { access_token: "session" } },
    { data: { status: "claimed", expires_at: "2027-01-02T12:00:00Z" } },
  ]);
  s.nodes.email.value = "parent@example.com";
  await s.submit("email-form");
  assert.equal(s.nodes.verify.hidden, false);
  s.nodes.code.value = "123456";
  await s.submit("code-form");
  assert.equal(s.nodes.success.hidden, false);
  assert.match(s.nodes["end-date"].textContent, /January 2, 2027/);
  assert.equal(s.nodes["claimed-email"].textContent, "parent@example.com");
  assert.equal(s.calls[0][0], "history");
  assert.equal(s.calls[3][1].p_token, "a".repeat(48));
});
test("retries redemption without verifying an already used code again", async () => {
  const s = setup([
    { data: {} },
    { data: { access_token: "session" } },
    new Error("offline"),
    { data: { status: "unavailable" } },
  ]);
  s.nodes.email.value = "parent@example.com";
  await s.submit("email-form");
  s.nodes.code.value = "123456";
  await s.submit("code-form");
  assert.match(s.nodes.message.textContent, /try again/);
  await s.submit("code-form");
  assert.equal(s.nodes.unavailable.hidden, false);
  assert.equal(
    s.calls.filter((c) => String(c[0]).includes("/verify")).length,
    1,
  );
});
test("rejects malformed or missing token without requests", () => {
  const s = setup([], "#bad");
  assert.equal(s.nodes.unavailable.hidden, false);
  assert.equal(s.calls.length, 1);
});
test("shows existing access without claiming success", async () => {
  const s = setup([
    { data: {} },
    { data: { access_token: "session" } },
    { data: { status: "already_has_access", expires_at: null } },
  ]);
  s.nodes.email.value = "parent@example.com";
  await s.submit("email-form");
  await s.submit("code-form");
  assert.equal(s.nodes.already.hidden, false);
});

test("uses publishable key as apikey and only sends verified bearer to RPC", async () => {
  const s = setup([
    { data: {} },
    { data: { access_token: "verified-session" } },
    { data: { status: "already_has_access" } },
  ]);
  s.nodes.email.value = "parent@example.com";
  await s.submit("email-form");
  await s.submit("code-form");
  assert.equal(s.calls[1][2].apikey, "sb_publishable_test");
  assert.equal(s.calls[1][2].Authorization, undefined);
  assert.equal(s.calls[2][2].Authorization, undefined);
  assert.equal(s.calls[3][2].Authorization, "Bearer verified-session");
});

test("blocks email change and duplicate verification while request is pending", async () => {
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const s = setup([
    { data: {} },
    pending,
    { data: { status: "claimed", expires_at: "2027-01-02T12:00:00Z" } },
  ]);
  s.nodes.email.value = "first@example.com";
  await s.submit("email-form");
  const verification = s.submit("code-form");
  assert.equal(s.nodes["change-email"].disabled, true);
  s.nodes["change-email"].handlers.click();
  s.nodes.email.value = "second@example.com";
  await s.submit("email-form");
  await s.submit("code-form");
  assert.equal(
    s.calls.filter((c) => String(c[0]).includes("/verify")).length,
    1,
  );
  release({ data: { access_token: "session" } });
  await verification;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(s.nodes["claimed-email"].textContent, "first@example.com");
});
