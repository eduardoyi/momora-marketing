const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(file, "utf8");
const SCRIPTS = {
  common: read("src/js/gift-common.js"),
  purchase: read("src/js/gift-script.js"),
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
function env({ page, hash = "", search = "", responses = [], stored = null, prefill = null, cardFront = null, extra = {} }) {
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
  // store.value is the checkout form (momora-gift-form); store.prefill is a campaign page handoff.
  const store = { value: stored, prefill, front: cardFront };
  const slot = (key) => ({ "momora-gift-prefill": "prefill", "momora-gift-card": "front" })[key] || "value";
  const location = { hash, search, pathname: { purchase: "/gift/", manage: "/gift/manage/", claim: "/gift/claim/", card: "/gift/card/" }[page], href: "" };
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
  const { G } = env({ page: "purchase" });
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
  const { G } = env({ page: "purchase" });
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
  const s = env({ page: "purchase" });
  s.calls.length = 0;
  const bad = env({ page: "purchase", responses: [{ status: 404, data: { error: "x", code: "GIFT_NOT_FOUND" } }] });
  await assert.rejects(() => bad.G.api("get_manage", { manageToken: "t" }), (e) => e.code === "GIFT_NOT_FOUND" && e.status === 404);
  const [url, body, headers] = bad.calls[0];
  assert.equal(url, "https://example.test/functions/v1/gift-orders");
  assert.deepEqual({ ...body }, { op: "get_manage", manageToken: "t" });
  assert.equal(headers.apikey, "sb_publishable_test");
  assert.equal(headers.Authorization, "Bearer sb_publishable_test");
});

// ---------- purchase page ----------

function fillCommon(s, extra = {}) {
  s.nodes["giver-name"].value = " Grandma Jo ";
  s.nodes["recipient-name"].value = "Maya";
  s.nodes.note.value = "Welcome to the world.";
  Object.entries(extra).forEach(([id, value]) => (s.nodes[id].value = value));
}

test("email delivery posts create_checkout with a 9am local deliverAt and redirects", async () => {
  const s = env({
    page: "purchase",
    responses: [{ data: { success: true, checkoutUrl: "https://checkout.stripe.com/c/pay/cs_123" } }],
  });
  fillCommon(s, { "recipient-email": "maya@example.com", "deliver-date": dateInput(localNine(30)) });
  s.nodes["product-year_book"].checked = true;
  s.nodes["product-year"].checked = false;
  await s.submit("gift-form");
  const [url, body, headers] = s.calls[0];
  assert.equal(url, "https://example.test/functions/v1/gift-orders");
  assert.equal(headers.Authorization, "Bearer sb_publishable_test");
  assert.deepEqual(
    { ...body },
    {
      op: "create_checkout",
      product: "year_book",
      delivery: "email",
      giverName: "Grandma Jo",
      recipientName: "Maya",
      note: "Welcome to the world.",
      recipientEmail: "maya@example.com",
      deliverAt: localNine(30).toISOString(),
    },
  );
  assert.equal(s.location.href, "https://checkout.stripe.com/c/pay/cs_123");
});

test("give-myself delivery omits the email fields", async () => {
  const s = env({
    page: "purchase",
    responses: [{ data: { success: true, checkoutUrl: "https://checkout.stripe.com/x" } }],
  });
  s.nodes["delivery-self"].checked = true;
  s.nodes["delivery-email"].checked = false;
  s.nodes["recipient-email"].value = "ignored@example.com";
  fillCommon(s);
  await s.submit("gift-form");
  const body = s.calls[0][1];
  assert.equal(body.delivery, "self");
  assert.equal(body.product, "year");
  assert.equal("recipientEmail" in body, false);
  assert.equal("deliverAt" in body, false);
  assert.equal(body.recipientName, "Maya");
});

test("purchase page blocks bad input and refuses non-https checkout urls", async () => {
  const s = env({ page: "purchase", responses: [{ data: { success: true, checkoutUrl: "javascript:alert(1)" } }] });
  fillCommon(s, { "recipient-email": "not-an-email" });
  await s.submit("gift-form");
  assert.equal(s.calls.length, 0);
  assert.match(s.nodes.message.textContent, /valid email/);
  s.nodes["recipient-email"].value = "maya@example.com";
  await s.submit("gift-form");
  assert.equal(s.location.href, "");
  assert.match(s.nodes.message.textContent, /try again/);
  assert.equal(s.nodes.submit.disabled, false);
});

test("purchase page sets date limits, counts the note, and toggles email fields", () => {
  const s = env({ page: "purchase" });
  assert.equal(s.nodes["deliver-date"].value, dateInput(new Date()));
  assert.equal(s.nodes["deliver-date"].min, dateInput(new Date()));
  assert.equal(s.nodes["deliver-date"].max, dateInput(new Date(Date.now() + 400 * 86400000)));
  assert.equal(s.nodes["email-fields"].hidden, false);
  s.nodes["delivery-self"].checked = true;
  s.nodes["delivery-self"].handlers.change();
  assert.equal(s.nodes["email-fields"].hidden, true);
  s.nodes.note.value = "hello";
  s.nodes.note.handlers.input();
  assert.equal(s.nodes["note-count"].textContent, "5 / 600");
});

test("cancelled checkout restores the saved form and shows a gentle notice", () => {
  const saved = JSON.stringify({
    product: "year_book",
    delivery: "self",
    "giver-name": "Grandma Jo",
    "recipient-name": "Maya",
    note: "Hi",
  });
  const s = env({ page: "purchase", search: "?checkout=cancelled", stored: saved });
  assert.equal(s.nodes["cancel-notice"].hidden, false);
  assert.equal(s.nodes["giver-name"].value, "Grandma Jo");
  assert.equal(s.nodes["product-year_book"].checked, true);
  assert.equal(s.nodes["delivery-self"].checked, true);
  assert.equal(s.nodes["email-fields"].hidden, true);
  // A normal visit discards the saved form.
  const fresh = env({ page: "purchase", stored: saved });
  assert.equal(fresh.store.value, null);
  assert.equal(fresh.nodes["giver-name"].value, "");
});

test("purchase page works when sessionStorage is unavailable", async () => {
  const s = env({
    page: "purchase",
    responses: [{ data: { success: true, checkoutUrl: "https://checkout.stripe.com/x" } }],
    extra: { sessionStorage: undefined },
  });
  fillCommon(s, { "recipient-email": "maya@example.com" });
  await s.submit("gift-form");
  assert.equal(s.location.href, "https://checkout.stripe.com/x");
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
  assert.equal(scheduled.nodes["delivery-form"].hidden, false);
  assert.equal(scheduled.nodes["edit-date-field"].hidden, false);
  assert.equal(scheduled.nodes.emailed.hidden, false);

  const sent = await manageWith({ status: "sent", deliveredAt: "2027-01-02T12:00:00Z" });
  assert.match(sent.nodes["gift-title"].textContent, /We emailed Maya on January 2, 2027/);
  assert.equal(sent.nodes["delivery-form"].hidden, false);
  assert.equal(sent.nodes["edit-date-field"].hidden, true);

  const locked = await manageWith({ status: "scheduled", canChangeDelivery: false });
  assert.equal(locked.nodes["delivery-form"].hidden, true);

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

  const refunded = await manageWith({ status: "refunded" });
  assert.match(refunded.nodes["gift-title"].textContent, /refunded/);
  const cancelled = await manageWith({ status: "cancelled" });
  assert.match(cancelled.nodes["gift-title"].textContent, /never paid/);
  assert.equal(cancelled.nodes.emailed.hidden, true);
  const awaiting = await manageWith({ status: "awaiting_payment" });
  assert.match(awaiting.nodes["gift-title"].textContent, /waiting for your payment/);
});

test("changing the email and date sends update_delivery with the 9am rule", async () => {
  const s = env({
    page: "manage",
    hash: "#" + TOKEN,
    responses: [
      { data: { ...MANAGE, status: "scheduled" } },
      { data: { ...MANAGE, status: "scheduled", recipientEmail: "new@example.com" } },
    ],
  });
  await flush();
  s.nodes["edit-email"].value = " New@Example.com ";
  s.nodes["edit-date"].value = dateInput(localNine(60));
  await s.submit("delivery-form");
  assert.deepEqual(
    { ...s.calls.at(-1)[1] },
    { op: "update_delivery", manageToken: TOKEN, recipientEmail: "new@example.com", deliverAt: localNine(60).toISOString() },
  );
  assert.equal(s.nodes["fact-email"].textContent, "new@example.com");
});

test("an unchanged form sends nothing; a sent gift resends now to the fixed address", async () => {
  const s = await manageWith({ status: "scheduled" });
  await s.submit("delivery-form");
  assert.equal(s.calls.length, 1);
  assert.match(s.nodes.message.textContent, /Nothing to change/);

  const sent = env({
    page: "manage",
    hash: "#" + TOKEN,
    responses: [
      { data: { ...MANAGE, status: "sent", deliveredAt: "2027-01-02T12:00:00Z" } },
      { data: { ...MANAGE, status: "scheduled" } },
    ],
  });
  await flush();
  sent.nodes["edit-email"].value = "fixed@example.com";
  const before = Date.now();
  await sent.submit("delivery-form");
  const body = sent.calls.at(-1)[1];
  assert.equal(body.recipientEmail, "fixed@example.com");
  const at = new Date(body.deliverAt).getTime();
  assert.ok(at >= before && at <= Date.now());
});

test("a gift that can no longer change reloads with an explanation", async () => {
  const s = env({
    page: "manage",
    hash: "#" + TOKEN,
    responses: [
      { data: { ...MANAGE, status: "scheduled" } },
      { status: 409, data: { error: "x", code: "GIFT_NOT_CHANGEABLE" } },
      { data: { ...MANAGE, status: "claimed", claimedAt: "2027-02-02T12:00:00Z", canChangeDelivery: false } },
    ],
  });
  await flush();
  s.nodes["edit-email"].value = "x@example.com";
  await s.submit("delivery-form");
  assert.match(s.nodes.message.textContent, /can't be changed any more/);
  assert.match(s.nodes["gift-title"].textContent, /claimed/);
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

test("a campaign page prefill fills the form once and picks the product from the link", () => {
  const prefill = JSON.stringify({
    delivery: "email",
    "giver-name": "Grandma Rosa",
    "recipient-name": "Sam and Alex",
    note: "Merry Christmas",
    "deliver-date": "2026-12-25",
  });
  const s = env({ page: "purchase", search: "?from=parents&product=year_book", prefill });
  assert.equal(s.nodes["giver-name"].value, "Grandma Rosa");
  assert.equal(s.nodes["recipient-name"].value, "Sam and Alex");
  assert.equal(s.nodes["deliver-date"].value, "2026-12-25");
  assert.equal(s.nodes["product-year_book"].checked, true);
  assert.equal(s.nodes["delivery-email"].checked, true);
  assert.equal(s.store.prefill, null);
  // An unknown product in the link is ignored.
  const odd = env({ page: "purchase", search: "?product=lifetime" });
  assert.equal(odd.nodes["product-year_book"].checked, false);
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

function landing() {
  const nodes = {};
  const store = {};
  const node = (id) =>
    (nodes[id] ||= { id, value: "", handlers: {}, addEventListener(t, f) { this.handlers[t] = f; }, getAttribute: () => null });
  const context = {
    window: {},
    document: { getElementById: node, querySelectorAll: () => [node("pv-continue"), node("cta")] },
    sessionStorage: {
      getItem: (key) => store[key] || null,
      setItem: (key, value) => (store[key] = value),
      removeItem: (key) => delete store[key],
    },
  };
  vm.createContext(context);
  vm.runInContext(SCRIPTS.extras, context);
  vm.runInContext(read("src/js/gift-for-parents.js"), context);
  return { node, store, api: context.window.MomoraGiftForParents };
}

test("landing page: the card preview hands off names, note and a printed card", () => {
  const { node, store } = landing();
  node("cta").handlers.click();
  assert.deepEqual(JSON.parse(store["momora-gift-prefill"]), {}); // untouched: checkout keeps its defaults
  node("pv-parents").value = "Sam and Alex";
  node("pv-parents").handlers.input();
  assert.equal(node("out-to").textContent, "For Sam and Alex");
  assert.equal(node("out-title").textContent, "The story of your family"); // no sample child on a real card
  assert.equal(node("flip").checked, true);
  node("pv-children").value = "Maya and Theo";
  node("pv-children").handlers.input();
  assert.equal(node("flip").checked, false);
  node("pv-continue").handlers.click();
  assert.deepEqual(JSON.parse(store["momora-gift-prefill"]), { delivery: "self", "recipient-name": "Sam and Alex" });
  assert.equal(JSON.parse(store["momora-gift-card"]).children, "Maya and Theo");
});

test("landing page: the holiday banner only shows in season", () => {
  const { isHolidaySeason } = landing().api;
  assert.equal(isHolidaySeason(new Date(2026, 11, 11)), true);
  assert.equal(isHolidaySeason(new Date(2026, 10, 14)), false);
  assert.equal(isHolidaySeason(new Date(2027, 0, 1)), false);
});
