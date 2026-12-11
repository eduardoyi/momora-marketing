const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(file, "utf8");
const SCRIPTS = {
  common: read("src/js/gift-common.js"),
  manage: read("src/js/gift-manage-script.js"),
  claim: read("src/js/gift-claim-script.js"),
  card: read("src/js/gift-card-script.js"),
  extras: read("src/js/gift-card-extras.js"),
  qr: read("src/js/vendor/qrcode.js"),
};

const CODE = "0123456789ABCDEF";
const DASHED = "0123-4567-89AB-CDEF";
const TOKEN = "123e4567-e89b-12d3-a456-426614174000.abcdefghijklmnopqrstuvwxyz012345";
const EVIL = '<img src=x onerror="alert(1)">';

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

// A tiny DOM: elements are created on demand by id. Setting innerHTML is
// recorded so tests can prove user text never goes through it.
function env({ page, hash = "", search = "", responses = [], cardFront = null, extra = {} }) {
  const nodes = {};
  const calls = [];
  const htmlWrites = [];
  const node = (id) =>
    (nodes[id] ||= {
      id,
      hidden: false,
      value: "",
      checked: false,
      disabled: false,
      textContent: "",
      href: "",
      handlers: {},
      addEventListener(type, fn) {
        this.handlers[type] = fn;
      },
      querySelector() {
        return (this.button ||= {});
      },
      select() {},
      set innerHTML(value) {
        htmlWrites.push([id, value]);
        this._html = value;
      },
      get innerHTML() {
        return this._html || "";
      },
    });
  const store = { front: cardFront };
  const slot = (key) => ({ "momora-gift-card": "front" })[key] || key;
  const location = { hash, search, pathname: { manage: "/gift/manage/", claim: "/gift/claim/", card: "/gift/card/" }[page], href: "" };
  const context = {
    location,
    history: {
      replaceState(...args) {
        calls.push(["history", ...args]);
      },
    },
    window: {
      MOMORA_GIFT_CONFIG: { url: "https://example.test", anonKey: "sb_publishable_test" },
      print() {
        calls.push(["print"]);
      },
    },
    document: { getElementById: node },
    sessionStorage: {
      getItem: (key) => store[slot(key)],
      setItem: (key, value) => (store[slot(key)] = value),
      removeItem: (key) => (store[slot(key)] = null),
    },
    navigator: { clipboard: { writeText: async (text) => calls.push(["copy", text]) } },
    fetch: async (url, opts) => {
      calls.push([url, JSON.parse(opts.body), opts.headers]);
      const response = await responses.shift();
      if (response instanceof Error) throw response;
      const status = response.status || 200;
      return { ok: status < 400, status, json: async () => response.data || {} };
    },
    setTimeout: (fn) => fn(),
    URLSearchParams,
    Intl,
    Date,
    Error,
    Object,
    JSON,
    isNaN,
    ...extra,
  };
  context.window.print = context.window.print.bind(context.window);
  vm.createContext(context);
  vm.runInContext(SCRIPTS.common, context);
  if (page === "card") {
    vm.runInContext(SCRIPTS.qr, context);
    vm.runInContext(SCRIPTS.extras, context);
  }
  vm.runInContext(SCRIPTS[page], context);
  return {
    nodes: new Proxy(nodes, { get: (_, id) => node(id) }),
    calls,
    htmlWrites,
    location,
    store,
    G: context.window.MomoraGift,
    async submit(id) {
      node(id).handlers.submit({ preventDefault() {} });
      await flush();
    },
    async click(id) {
      node(id).handlers.click();
      await flush();
    },
  };
}

function localNine(daysAhead) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(9, 0, 0, 0);
  return d;
}
function dateInput(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

// ---------- shared helpers ----------

test("normalizes gift codes typed with or without dashes, in any case", () => {
  const { G } = env({ page: "manage" });
  assert.equal(G.normalizeCode("0123-4567-89ab-cdef"), CODE);
  assert.equal(G.normalizeCode(" 0123 4567 89ab cdef "), CODE);
  assert.equal(G.normalizeCode("O123-4567-89AB-CDEF"), CODE); // O reads as 0
  assert.equal(G.normalizeCode("l"), "1");
  assert.equal(G.formatCode(CODE), DASHED);
  assert.equal(G.isCode(CODE), true);
  assert.equal(G.isCode("0123"), false);
  assert.equal(G.isCode("U".repeat(16)), false); // U is not in the alphabet
});

test("deliverAt is 9:00 local on the chosen day, or now when 9:00 has passed", () => {
  const { G } = env({ page: "manage" });
  const now = new Date(2027, 0, 10, 14, 30);
  assert.equal(G.deliverAtFor("2027-02-01", now), new Date(2027, 1, 1, 9, 0).toISOString());
  // Today, before 9:00: still 9:00 today.
  assert.equal(
    G.deliverAtFor("2027-01-10", new Date(2027, 0, 10, 7, 0)),
    new Date(2027, 0, 10, 9, 0).toISOString(),
  );
  // Today, after 9:00: deliver now.
  assert.equal(G.deliverAtFor("2027-01-10", now), now.toISOString());
  // Garbage or empty: deliver now.
  assert.equal(G.deliverAtFor("", now), now.toISOString());
  // The last allowed day is clamped inside the server's 400-day window.
  const early = new Date(2027, 0, 10, 7, 0);
  const far = new Date(2027, 0, 10 + G.MAX_DAYS, 9, 0);
  const result = new Date(G.deliverAtFor(dateInput(far), early));
  assert.ok(result.getTime() <= early.getTime() + G.MAX_DAYS * 86400000);
});

test("api sends the anon key and surfaces the error code", async () => {
  const bad = env({ page: "manage", responses: [{ status: 404, data: { error: "x", code: "GIFT_NOT_FOUND" } }] });
  await assert.rejects(() => bad.G.api("get_manage", { manageToken: "t" }), (e) => e.code === "GIFT_NOT_FOUND" && e.status === 404);
  const [url, body, headers] = bad.calls[0];
  assert.equal(url, "https://example.test/functions/v1/gift-orders");
  assert.deepEqual({ ...body }, { op: "get_manage", manageToken: "t" });
  assert.equal(headers.apikey, "sb_publishable_test");
  assert.equal(headers.Authorization, "Bearer sb_publishable_test");
});

// ---------- manage page ----------

const MANAGE = {
  success: true,
  product: "year",
  delivery: "email",
  giverName: "Grandma Jo",
  recipientName: "Maya",
  recipientEmail: "maya@example.com",
  deliverAt: "2027-03-05T14:00:00Z",
  deliveredAt: null,
  claimedAt: null,
  note: "Hi",
  code: null,
  claimUrl: null,
  canChangeDelivery: true,
};

test("confirmation polls until paid, then moves the token into the fragment", async () => {
  const s = env({
    page: "manage",
    search: "?session_id=cs_test_abc123",
    responses: [
      { data: { success: true, status: "awaiting_payment" } },
      { data: { success: true, status: "awaiting_payment" } },
      { data: { success: true, status: "paid", manageToken: TOKEN } },
      { data: { ...MANAGE, status: "scheduled" } },
    ],
  });
  assert.equal(s.nodes["loading-title"].textContent, "Confirming your payment…");
  await flush();
  assert.equal(s.calls[0][0], "history");
  assert.equal(s.calls[0][3], "/gift/manage/"); // session_id removed first
  assert.equal(s.calls.filter((c) => c[1] && c[1].op === "confirmation").length, 3);
  assert.deepEqual(s.calls.find((c) => c[0] === "history" && String(c[3]).includes("#")).slice(3), ["/gift/manage/#" + TOKEN]);
  assert.equal(s.calls.at(-1)[1].op, "get_manage");
  assert.equal(s.calls.at(-1)[1].manageToken, TOKEN);
  assert.equal(s.nodes.gift.hidden, false);
  assert.match(s.nodes["gift-title"].textContent, /^We'll email Maya on March [45], 2027\.$/);
});

test("confirmation gives up politely after about 30 seconds", async () => {
  const waiting = Array.from({ length: 20 }, () => ({ data: { success: true, status: "awaiting_payment" } }));
  const s = env({ page: "manage", search: "?session_id=cs_test_abc123", responses: waiting });
  await flush();
  assert.equal(s.calls.filter((c) => c[1] && c[1].op === "confirmation").length, 15);
  assert.equal(s.nodes.problem.hidden, false);
  assert.match(s.nodes["problem-title"].textContent, /still going through/);
});

test("a bad or missing token shows a not-found message", async () => {
  const none = env({ page: "manage", hash: "#nope" });
  assert.equal(none.nodes.problem.hidden, false);
  assert.equal(none.calls.length, 0);
  const bad = env({ page: "manage", hash: "#" + TOKEN, responses: [{ status: 404, data: { error: "x", code: "GIFT_NOT_FOUND" } }] });
  await flush();
  assert.match(bad.nodes["problem-title"].textContent, /couldn't find/);
});

async function manageWith(gift, hash = "#" + TOKEN) {
  const s = env({ page: "manage", hash, responses: [{ data: { ...MANAGE, ...gift } }] });
  await flush();
  return s;
}

test("manage page renders each status", async () => {
  const scheduled = await manageWith({ status: "scheduled" });
  assert.equal(scheduled.calls.length, 1); // fragment stays so a bookmark works
  assert.match(scheduled.nodes["gift-title"].textContent, /We'll email Maya on March [45], 2027/);
  assert.equal(scheduled.nodes["fact-email"].textContent, "maya@example.com");
  assert.equal(scheduled.nodes.edit.hidden, false);
  assert.equal(scheduled.nodes.emailed.hidden, false);

  const sent = await manageWith({ status: "sent", deliveredAt: "2027-01-02T12:00:00Z" });
  assert.match(sent.nodes["gift-title"].textContent, /We emailed Maya on January 2, 2027/);
  assert.equal(sent.nodes.edit.hidden, false);

  const locked = await manageWith({ status: "scheduled", canChangeDelivery: false });
  assert.equal(locked.nodes.edit.hidden, true);

  const ready = await manageWith({
    status: "ready_to_give",
    delivery: "self",
    recipientEmail: null,
    deliverAt: null,
    code: DASHED,
    claimUrl: "https://usemomora.com/gift/claim/#" + DASHED,
    canChangeDelivery: false,
  });
  assert.equal(ready.nodes["give-box"].hidden, false);
  assert.equal(ready.nodes["card-link"].href, "/gift/card/#" + TOKEN);
  assert.equal(ready.nodes["claim-url"].value, "https://usemomora.com/gift/claim/#" + DASHED);
  assert.equal(ready.nodes["gift-code"].textContent, DASHED);
  assert.equal(ready.nodes.facts.hidden, true);
  await ready.click("copy-link");
  assert.deepEqual(ready.calls.at(-1), ["copy", "https://usemomora.com/gift/claim/#" + DASHED]);

  const claimed = await manageWith({ status: "claimed", claimedAt: "2027-02-02T12:00:00Z" });
  assert.match(claimed.nodes["gift-title"].textContent, /Maya claimed your gift on February 2, 2027/);
  assert.equal(claimed.nodes["give-box"].hidden, true);
  const unnamed = await manageWith({ status: "claimed", recipientName: null, claimedAt: "2027-02-02T12:00:00Z" });
  assert.match(unnamed.nodes["gift-title"].textContent, /^Your gift was claimed on February 2, 2027/);

  const refunded = await manageWith({ status: "refunded" });
  assert.match(refunded.nodes["gift-title"].textContent, /refunded/);
  const cancelled = await manageWith({ status: "cancelled" });
  assert.match(cancelled.nodes["gift-title"].textContent, /never paid/);
  assert.equal(cancelled.nodes.emailed.hidden, true);
  const awaiting = await manageWith({ status: "awaiting_payment" });
  assert.match(awaiting.nodes["gift-title"].textContent, /waiting for your payment/);
});

const UNSET = {
  status: "needs_setup",
  delivery: null,
  giverName: null,
  recipientName: null,
  recipientEmail: null,
  deliverAt: null,
  note: "",
  code: DASHED,
  claimUrl: "https://usemomora.com/gift/claim/#" + DASHED,
};

function choose(s, delivery) {
  s.nodes["delivery-self"].checked = delivery === "self";
  s.nodes["delivery-email"].checked = delivery === "email";
  s.nodes["delivery-" + delivery].handlers.change();
}

async function manageFlow(first, ...rest) {
  const s = env({ page: "manage", hash: "#" + TOKEN, responses: [{ data: { ...MANAGE, ...first } }, ...rest] });
  await flush();
  return s;
}

test("after paying, the details typed on the landing page are already filled in", async () => {
  const s = await manageFlow({ ...UNSET, giverName: "Nina", recipientName: "Sam and Alex", note: "For the little things." });
  assert.equal(s.nodes["gift-title"].textContent, "It's yours to give.");
  assert.equal(s.nodes["setup-form"].hidden, false);
  assert.equal(s.nodes["recipient-name"].value, "Sam and Alex");
  assert.equal(s.nodes["giver-name"].value, "Nina");
  assert.equal(s.nodes.note.value, "For the little things.");
  assert.equal(s.nodes["delivery-self"].checked, true);
  assert.equal(s.nodes["email-fields"].hidden, true);
  // The gift works even if they stop here.
  assert.equal(s.nodes.quick.hidden, false);
  assert.equal(s.nodes["quick-url"].href, UNSET.claimUrl);
  assert.equal(s.nodes["quick-code"].textContent, DASHED);
  assert.equal(s.nodes["give-box"].hidden, true);
});

test("setup as a card saves everything and shows the card", async () => {
  const s = await manageFlow(UNSET, { data: { ...MANAGE, ...UNSET, status: "ready_to_give", delivery: "self", giverName: "Nina", recipientName: "Ada" } });
  await s.submit("setup-form");
  assert.equal(s.calls.length, 1); // names are required
  assert.match(s.nodes.message.textContent, /their name/);
  s.nodes["recipient-name"].value = " Ada ";
  s.nodes["giver-name"].value = "Nina";
  s.nodes["edit-email"].value = "ignored@example.com";
  await s.submit("setup-form");
  assert.deepEqual({ ...s.calls.at(-1)[1] }, { op: "set_delivery", manageToken: TOKEN, delivery: "self", giverName: "Nina", recipientName: "Ada", note: "" });
  assert.equal(s.nodes["give-box"].hidden, false);
  assert.equal(s.nodes["setup-form"].hidden, true);
  assert.equal(s.nodes.quick.hidden, true);
});

test("setup as an email sends the 9am rule and the address", async () => {
  const s = await manageFlow({ ...UNSET, giverName: "Nina", recipientName: "Ada" }, { data: { ...MANAGE, status: "scheduled" } });
  choose(s, "email");
  assert.equal(s.nodes["email-fields"].hidden, false);
  assert.equal(s.nodes["edit-date"].value, dateInput(new Date()));
  s.nodes["edit-email"].value = " Ada@Example.com ";
  s.nodes["edit-date"].value = dateInput(localNine(60));
  await s.submit("setup-form");
  const body = s.calls.at(-1)[1];
  assert.equal(body.delivery, "email");
  assert.equal(body.recipientEmail, "ada@example.com");
  assert.equal(body.deliverAt, localNine(60).toISOString());
});

test("details can change until the gift is claimed, including email to card", async () => {
  const future = localNine(40).toISOString();
  const s = await manageFlow({ status: "scheduled", deliverAt: future }, { data: { ...MANAGE, status: "scheduled", deliverAt: future } }, { data: { ...MANAGE, ...UNSET, status: "ready_to_give", delivery: "self", recipientName: "Maya" } });
  assert.equal(s.nodes["setup-form"].hidden, true);
  assert.equal(s.nodes.edit.hidden, false);
  await s.click("edit");
  assert.equal(s.nodes["setup-form"].hidden, false);
  assert.equal(s.nodes["edit-email"].value, "maya@example.com");
  await s.submit("setup-form");
  assert.equal(s.calls.at(-1)[1].deliverAt, future); // an unchanged date keeps its exact time
  assert.match(s.nodes.message.textContent, /Saved/);
  await s.click("edit");
  choose(s, "self");
  await s.submit("setup-form");
  assert.equal(s.calls.at(-1)[1].delivery, "self");
  assert.equal("recipientEmail" in s.calls.at(-1)[1], false);
  assert.equal(s.nodes["give-box"].hidden, false);
});

test("a sent gift goes out again now to the fixed address", async () => {
  const s = await manageFlow({ status: "sent", deliveredAt: "2027-01-02T12:00:00Z" }, { data: { ...MANAGE, status: "scheduled" } });
  await s.click("edit");
  assert.equal(s.nodes["edit-date-field"].hidden, true);
  assert.equal(s.nodes["setup-submit"].textContent, "Send it again now");
  s.nodes["edit-email"].value = "fixed@example.com";
  const before = Date.now();
  await s.submit("setup-form");
  const body = s.calls.at(-1)[1];
  assert.equal(body.recipientEmail, "fixed@example.com");
  const at = new Date(body.deliverAt).getTime();
  assert.ok(at >= before && at <= Date.now());
});

test("a gift that can no longer change reloads with an explanation", async () => {
  const s = await manageFlow(
    { status: "scheduled" },
    { status: 409, data: { error: "x", code: "GIFT_NOT_CHANGEABLE" } },
    { data: { ...MANAGE, status: "claimed", claimedAt: "2027-02-02T12:00:00Z", canChangeDelivery: false } },
  );
  await s.click("edit");
  await s.submit("setup-form");
  assert.match(s.nodes.message.textContent, /can't be changed any more/);
  assert.match(s.nodes["gift-title"].textContent, /claimed/);
  assert.equal(s.nodes["setup-form"].hidden, true);
});

test("right after payment the page waits for our own records before asking anything", async () => {
  const s = env({
    page: "manage",
    search: "?session_id=cs_test_abc123",
    responses: [
      { data: { success: true, status: "paid", manageToken: TOKEN } },
      { data: { ...MANAGE, ...UNSET, status: "awaiting_payment", code: null, claimUrl: null } },
      { data: { ...MANAGE, ...UNSET } },
    ],
  });
  await flush();
  assert.equal(s.calls.filter((c) => c[1] && c[1].op === "get_manage").length, 2);
  assert.equal(s.nodes["gift-title"].textContent, "It's yours to give.");
});

test("names and notes are rendered as text, never markup", async () => {
  const s = await manageWith({ status: "scheduled", recipientName: EVIL, giverName: EVIL });
  assert.ok(s.nodes["gift-title"].textContent.includes(EVIL));
  assert.equal(s.htmlWrites.length, 0);
});

// ---------- claim page ----------

const PREVIEW = { success: true, status: "available", product: "year", giverName: "Grandma Jo", recipientName: "Maya", note: "Hi Maya" };
const CLAIMED = {
  status: "claimed",
  starts_at: "2027-01-02T12:00:00Z",
  ends_at: "2028-01-02T12:00:00Z",
  includes_book: false,
  starts_after_store_subscription: false,
};

async function toVerified(responses, hash = "#" + DASHED) {
  const s = env({ page: "claim", hash, responses });
  await flush();
  return s;
}
async function signIn(s) {
  s.nodes.email.value = "maya@example.com";
  await s.submit("email-form");
  s.nodes.code.value = "123456";
  await s.submit("code-form");
}

test("claim page reads the fragment, strips it from history first, and previews the gift", async () => {
  const s = await toVerified([{ data: PREVIEW }]);
  assert.deepEqual(s.calls[0], ["history", null, "", "/gift/claim/"]);
  assert.deepEqual({ ...s.calls[1][1] }, { op: "preview", code: CODE });
  assert.equal(s.nodes.intro.hidden, false);
  assert.equal(s.nodes["gift-title"].textContent, "Grandma Jo gave you a year of Momora Plus.");
  assert.equal(s.nodes["gift-note"].textContent, "Hi Maya");
  assert.equal(s.nodes["gift-note"].hidden, false);
});

test("claim page mentions the book and hides an empty note", async () => {
  const s = await toVerified([{ data: { ...PREVIEW, product: "year_book", note: "" } }]);
  assert.equal(
    s.nodes["gift-title"].textContent,
    "Grandma Jo gave you a year of Momora Plus and a printed memory book of your first year.",
  );
  assert.equal(s.nodes["gift-note"].hidden, true);
});

test("claim page asks for the code when there is no fragment, and accepts any format", async () => {
  const s = await toVerified([{ data: PREVIEW }], "");
  assert.equal(s.nodes.enter.hidden, false);
  assert.equal(s.calls.length, 1); // only the history cleanup
  s.nodes["gift-code"].value = "0123 4567 89ab cdef";
  await s.submit("enter-form");
  assert.equal(s.calls[1][1].code, CODE);
  assert.equal(s.nodes.intro.hidden, false);
  // A mistyped code makes no request.
  const bad = await toVerified([], "");
  bad.nodes["gift-code"].value = "12";
  await bad.submit("enter-form");
  assert.equal(bad.calls.length, 1);
  assert.match(bad.nodes.message.textContent, /doesn't look right/);
});

test("claim page shows claimed and unavailable previews", async () => {
  const claimed = await toVerified([{ data: { success: true, status: "claimed" } }]);
  assert.equal(claimed.nodes.claimed.hidden, false);
  const gone = await toVerified([{ data: { success: true, status: "unavailable" } }]);
  assert.equal(gone.nodes.unavailable.hidden, false);
});

test("claim page signs in with an email code, then redeems the gift", async () => {
  const s = await toVerified([
    { data: PREVIEW },
    { data: {} },
    { data: { access_token: "session" } },
    { data: { ...CLAIMED, includes_book: true } },
  ]);
  await signIn(s);
  const urls = s.calls.slice(2).map((c) => c[0]);
  assert.deepEqual(urls, [
    "https://example.test/auth/v1/otp",
    "https://example.test/auth/v1/verify",
    "https://example.test/rest/v1/rpc/redeem_gift",
  ]);
  assert.equal(s.calls[2][1].create_user, true);
  assert.equal(s.calls[4][2].Authorization, "Bearer session");
  assert.equal(s.calls[2][2].Authorization, undefined);
  assert.deepEqual({ ...s.calls[4][1] }, { p_code: CODE });
  assert.equal(s.nodes.success.hidden, false);
  assert.equal(s.nodes["claimed-email"].textContent, "maya@example.com");
  assert.match(s.nodes["end-date"].textContent, /January 2, 2028/);
  assert.equal(s.nodes["book-note"].hidden, false);
  assert.equal(s.nodes["store-note"].hidden, true);
});

test("claim page explains a year that starts after a store subscription", async () => {
  const s = await toVerified([
    { data: PREVIEW },
    { data: {} },
    { data: { access_token: "session" } },
    { data: { ...CLAIMED, starts_after_store_subscription: true, starts_at: "2027-06-10T12:00:00Z" } },
  ]);
  await signIn(s);
  assert.equal(s.nodes["store-note"].hidden, false);
  assert.match(s.nodes["starts-date"].textContent, /June 10, 2027/);
  assert.equal(s.nodes["book-note"].hidden, true);
});

for (const [status, section] of [
  ["already_claimed", "claimed"],
  ["unavailable", "unavailable"],
  ["already_has_permanent_access", "permanent"],
]) {
  test(`redeem result ${status} shows the ${section} copy`, async () => {
    const s = await toVerified([{ data: PREVIEW }, { data: {} }, { data: { access_token: "t" } }, { data: { status } }]);
    await signIn(s);
    assert.equal(s.nodes[section].hidden, false);
    assert.equal(s.nodes.success.hidden, true);
    if (section === "permanent") assert.equal(s.nodes["permanent-giver"].textContent, "Grandma Jo");
  });
}

test("a failed redeem retries without reusing the one-time code", async () => {
  const s = await toVerified([
    { data: PREVIEW },
    { data: {} },
    { data: { access_token: "session" } },
    new Error("offline"),
    { data: CLAIMED },
  ]);
  await signIn(s);
  assert.match(s.nodes.message.textContent, /try again/);
  await s.submit("code-form");
  assert.equal(s.nodes.success.hidden, false);
  assert.equal(s.calls.filter((c) => String(c[0]).includes("/verify")).length, 1);
});

test("claim page renders names and notes as text", async () => {
  const s = await toVerified([{ data: { ...PREVIEW, giverName: EVIL, note: EVIL } }]);
  assert.ok(s.nodes["gift-title"].textContent.includes(EVIL));
  assert.equal(s.nodes["gift-note"].textContent, EVIL);
  assert.equal(s.htmlWrites.length, 0);
});

// ---------- card page ----------

const READY = {
  ...MANAGE,
  status: "ready_to_give",
  delivery: "self",
  recipientEmail: null,
  deliverAt: null,
  code: DASHED,
  claimUrl: "https://usemomora.com/gift/claim/#" + DASHED,
  canChangeDelivery: false,
};

test("card renders for a ready gift with a local QR code, and prints", async () => {
  const s = env({ page: "card", hash: "#" + TOKEN, responses: [{ data: { ...READY, product: "year_book", recipientName: EVIL } }] });
  await flush();
  assert.equal(s.nodes.ready.hidden, false);
  assert.equal(s.nodes["card-to"].textContent, "For " + EVIL);
  assert.equal(s.nodes["card-from"].textContent, "From Grandma Jo");
  assert.equal(s.nodes["card-note"].textContent, "Hi");
  assert.equal(s.nodes["card-code"].textContent, DASHED);
  assert.equal(s.nodes["card-book"].hidden, false);
  // The only network call is get_manage: the claim link is encoded in the browser.
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0][1].op, "get_manage");
  // innerHTML is used once, for the generated QR svg, which holds no text from the gift.
  assert.equal(s.htmlWrites.length, 1);
  assert.equal(s.htmlWrites[0][0], "card-qr");
  assert.match(s.htmlWrites[0][1], /^<svg [^>]*viewBox="0 0 \d+ \d+"/);
  assert.equal(s.htmlWrites[0][1].includes("onerror"), false);
  assert.equal(s.nodes["back-link"].href, "/gift/manage/#" + TOKEN);
  await s.click("print");
  assert.deepEqual(s.calls.at(-1), ["print"]);
});

test("card is withheld unless the gift is ready to give", async () => {
  const s = env({ page: "card", hash: "#" + TOKEN, responses: [{ data: { ...MANAGE, status: "scheduled" } }] });
  await flush();
  assert.equal(s.nodes.ready.hidden, true);
  assert.equal(s.nodes.problem.hidden, false);
  assert.equal(s.nodes["manage-link"].href, "/gift/manage/#" + TOKEN);
  const unset = env({ page: "card", hash: "#" + TOKEN, responses: [{ data: { ...MANAGE, ...UNSET } }] });
  await flush();
  assert.match(unset.nodes["problem-title"].textContent, /few details first/);
  const none = env({ page: "card", hash: "" });
  assert.equal(none.nodes.problem.hidden, false);
  assert.equal(none.calls.length, 0);
});

test("the QR encoder is vendored locally with its MIT header", () => {
  assert.match(SCRIPTS.qr, /Licensed under the MIT license/);
  for (const page of ["card"]) {
    const html = read(`src/pages/gift-${page}.html`);
    assert.match(html, /\/js\/vendor\/qrcode\.js/);
    assert.equal(/https?:\/\/[^"']*qr/i.test(html), false);
  }
});

test("private pages are noindex, no-referrer, and carry no analytics", () => {
  for (const page of ["manage", "claim", "card"]) {
    const html = read(`src/pages/gift-${page}.html`);
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
    assert.match(html, /<meta name="referrer" content="no-referrer">/);
    assert.equal(/googletagmanager|{{HEAD}}|{{GTM_BODY}}/.test(html), false);
  }
  assert.match(read("src/pages/gift.html"), /{{HEAD}}/);
});

test("the card front shows the names and photo from this tab, and never sends them", async () => {
  const front = JSON.stringify({ children: "Maya and Theo", photo: "data:image/jpeg;base64,AAAA" });
  const s = env({ page: "card", hash: "#" + TOKEN, cardFront: front, responses: [{ data: READY }] });
  await flush();
  assert.equal(s.nodes["card-title"].textContent, "The story of Maya and Theo");
  assert.equal(s.nodes["card-photo"].src, "data:image/jpeg;base64,AAAA");
  assert.equal(s.nodes["card-photo-box"].hidden, false);
  assert.deepEqual(Object.keys(s.calls[0][1]), ["op", "manageToken"]);
  s.nodes["card-photo-remove"].handlers.click();
  s.nodes["card-children"].value = "";
  s.nodes["card-children"].handlers.input();
  assert.equal(s.nodes["card-title"].textContent, "The story of your family");
  assert.equal(s.nodes["card-photo-box"].hidden, true);
  assert.equal(s.store.front, null);
  // Anything that isn't a JPEG data URL made here is ignored.
  const odd = env({ page: "card", hash: "#" + TOKEN, cardFront: '{"photo":"https://evil.test/x.jpg"}', responses: [{ data: READY }] });
  await flush();
  assert.equal(odd.nodes["card-photo-box"].hidden, true);
});

function landing({ responses = [], search = "", session = {}, noStorage = false } = {}) {
  const nodes = {};
  const store = { ...session };
  const calls = [];
  const node = (id) =>
    (nodes[id] ||= {
      id,
      value: "",
      style: {},
      handlers: {},
      addEventListener(t, f) { this.handlers[t] = f; },
      getAttribute: () => (id === "buy-year" ? "year" : "year_book"),
      scrollIntoView() { calls.push(["scroll", id]); },
    });
  const buttons = ["buy-book", "buy-bundle", "buy-year"].map(node);
  const context = {
    window: { MOMORA_GIFT_CONFIG: { url: "https://example.test", anonKey: "k" }, handlers: {}, addEventListener(t, f) { this.handlers[t] = f; } },
    document: { getElementById: node, querySelectorAll: () => buttons },
    location: { search, pathname: "/gift/", href: "" },
    history: { replaceState: (...args) => calls.push(["history", ...args]) },
    fetch: async (url, opts) => {
      calls.push([url, JSON.parse(opts.body)]);
      const r = responses.shift();
      if (r instanceof Error) throw r;
      return { ok: true, status: 200, json: async () => r };
    },
    URLSearchParams,
    sessionStorage: noStorage
      ? undefined
      : {
          getItem: (key) => store[key] || null,
          setItem: (key, value) => (store[key] = value),
          removeItem: (key) => delete store[key],
        },
  };
  vm.createContext(context);
  vm.runInContext(SCRIPTS.common, context);
  vm.runInContext(SCRIPTS.extras, context);
  vm.runInContext(read("src/js/gift-landing.js"), context);
  return { node, store, calls, location: context.location, window: context.window, api: context.window.MomoraGiftLanding };
}
const PAY = { success: true, checkoutUrl: "https://checkout.stripe.com/c/pay/cs_123" };

test("landing page: a plan button goes straight to payment with nothing to fill in", async () => {
  const s = landing({ responses: [PAY] });
  await s.node("buy-year").handlers.click();
  assert.deepEqual({ ...s.calls[0][1] }, { op: "create_checkout", product: "year" });
  assert.equal(s.location.href, PAY.checkoutUrl);
});

test("landing page: the card maker's names and note go along; the kids' names and photo don't", async () => {
  const s = landing({ responses: [PAY] });
  s.node("pv-parents").value = "Sam and Alex";
  s.node("pv-parents").handlers.input();
  assert.equal(s.node("out-to").textContent, "For Sam and Alex");
  assert.equal(s.node("out-title").textContent, "The story of your family"); // no sample child on a real card
  assert.equal(s.node("flip").checked, true);
  s.node("pv-giver").value = "Nina";
  s.node("pv-note").value = "Hi";
  s.node("pv-children").value = "Maya and Theo";
  s.node("pv-children").handlers.input();
  assert.equal(s.node("flip").checked, false);
  s.node("preview-form").handlers.submit({ preventDefault() {} });
  assert.equal(s.node("card-saved").hidden, false);
  assert.deepEqual(s.calls.at(-1), ["scroll", "gift"]);
  await s.node("buy-bundle").handlers.click();
  assert.deepEqual({ ...s.calls.at(-1)[1] }, {
    op: "create_checkout", product: "year_book", recipientName: "Sam and Alex", giverName: "Nina", note: "Hi",
  });
  assert.equal(JSON.parse(s.store["momora-gift-card"]).children, "Maya and Theo");
});

test("landing page: a cancelled payment brings the card back", () => {
  const s = landing({
    search: "?checkout=cancelled",
    session: { "momora-gift-draft": JSON.stringify({ parents: "Sam", giver: "Nina", note: "Hi" }), "momora-gift-card": '{"children":"Maya"}' },
  });
  assert.equal(s.node("cancel-notice").hidden, false);
  assert.equal(s.node("out-to").textContent, "For Sam");
  assert.equal(s.node("out-title").textContent, "The story of Maya");
  assert.equal(s.node("pv-note").value, "Hi");
});

test("landing page: a failed or unsafe checkout says so and can be retried", async () => {
  const s = landing({ responses: [new Error("offline"), { success: true, checkoutUrl: "javascript:alert(1)" }, PAY], noStorage: true });
  for (let i = 0; i < 2; i++) {
    await s.node("buy-bundle").handlers.click();
    assert.equal(s.location.href, "");
    assert.match(s.node("buy-bundle-msg").textContent, /try again/);
    assert.equal(s.node("buy-bundle").disabled, false);
  }
  await s.node("buy-bundle").handlers.click();
  assert.equal(s.location.href, PAY.checkoutUrl);
  // Back from Stripe: the buttons work again.
  assert.equal(s.node("buy-bundle").disabled, true);
  s.window.handlers.pageshow({ persisted: true });
  assert.equal(s.node("buy-bundle").disabled, false);
});

test("landing page: the holiday banner only shows in season", () => {
  const { isHolidaySeason } = landing().api;
  assert.equal(isHolidaySeason(new Date(2026, 11, 11)), true);
  assert.equal(isHolidaySeason(new Date(2026, 10, 14)), false);
  assert.equal(isHolidaySeason(new Date(2027, 0, 1)), false);
});
