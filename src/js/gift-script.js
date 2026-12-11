(function () {
  "use strict";

  var G = window.MomoraGift;
  var STORE_KEY = "momora-gift-form";
  // Details typed on a campaign page (e.g. /gift/for-parents/), read once on arrival.
  var PREFILL_KEY = "momora-gift-prefill";
  var EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  var TEXT_FIELDS = ["giver-name", "recipient-name", "recipient-email", "deliver-date", "note"];
  var busy = false;

  function $(id) {
    return document.getElementById(id);
  }

  function product() {
    return $("product-year_book").checked ? "year_book" : "year";
  }

  function delivery() {
    return $("delivery-self").checked ? "self" : "email";
  }

  function refreshDelivery() {
    var self = delivery() === "self";
    $("email-fields").hidden = self;
    $("recipient-email").required = !self;
    $("deliver-date").required = !self;
    $("recipient-hint").textContent = self
      ? "Printed on the gift card."
      : "We use it in the email to them.";
  }

  function refreshCount() {
    $("note-count").textContent = $("note").value.length + " / 600";
  }

  // Only the form fields the buyer typed; never sent anywhere but checkout.
  function save() {
    try {
      var data = { product: product(), delivery: delivery() };
      TEXT_FIELDS.forEach(function (id) {
        data[id] = $(id).value;
      });
      sessionStorage.setItem(STORE_KEY, JSON.stringify(data));
    } catch (_) {}
  }

  function restore(key) {
    try {
      var data = JSON.parse(sessionStorage.getItem(key) || "null");
      if (!data) return;
      $("product-year_book").checked = data.product === "year_book";
      $("product-year").checked = data.product !== "year_book";
      $("delivery-self").checked = data.delivery === "self";
      $("delivery-email").checked = data.delivery !== "self";
      TEXT_FIELDS.forEach(function (id) {
        if (typeof data[id] === "string" && data[id]) $(id).value = data[id];
      });
    } catch (_) {}
  }

  function buildPayload(now) {
    var type = delivery();
    var giverName = $("giver-name").value.trim();
    var recipientName = $("recipient-name").value.trim();
    var note = $("note").value.replace(/\r\n/g, "\n").trim();
    if (!giverName || giverName.length > 80) return { error: "Add your name, up to 80 characters." };
    if (!recipientName || recipientName.length > 80) return { error: "Add their name, up to 80 characters." };
    if (note.length > 600) return { error: "Your note can be up to 600 characters." };
    var payload = {
      product: product(),
      delivery: type,
      giverName: giverName,
      recipientName: recipientName,
      note: note,
    };
    if (type === "email") {
      var email = $("recipient-email").value.trim();
      if (!EMAIL_PATTERN.test(email)) return { error: "Add a valid email address for them." };
      payload.recipientEmail = email;
      payload.deliverAt = G.deliverAtFor($("deliver-date").value || G.localDateString(now), now);
    }
    return { payload: payload };
  }

  function setUp() {
    var now = new Date();
    var today = G.localDateString(now);
    var date = $("deliver-date");
    date.min = today;
    date.max = G.localDateString(new Date(now.getTime() + G.MAX_DAYS * 24 * 60 * 60 * 1000));
    date.value = today;

    var cancelled = false;
    try {
      cancelled = new URLSearchParams(location.search).get("checkout") === "cancelled";
    } catch (_) {}
    if (cancelled) {
      restore(STORE_KEY);
      $("cancel-notice").hidden = false;
      history.replaceState(null, "", location.pathname);
    } else {
      try {
        sessionStorage.removeItem(STORE_KEY);
      } catch (_) {}
      restore(PREFILL_KEY);
      try {
        sessionStorage.removeItem(PREFILL_KEY);
      } catch (_) {}
      var chosen = null;
      try {
        chosen = new URLSearchParams(location.search).get("product");
      } catch (_) {}
      if (chosen === "year" || chosen === "year_book") {
        $("product-year_book").checked = chosen === "year_book";
        $("product-year").checked = chosen !== "year_book";
      }
    }
    refreshDelivery();
    refreshCount();
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    var message = $("message");
    var built = buildPayload(new Date());
    if (built.error) {
      message.textContent = built.error;
      return;
    }
    busy = true;
    $("submit").disabled = true;
    message.textContent = "Taking you to payment…";
    try {
      var data = await G.api("create_checkout", built.payload);
      if (!/^https:\/\//.test(data.checkoutUrl || "")) throw new Error("invalid response");
      save();
      location.href = data.checkoutUrl;
    } catch (_) {
      message.textContent = "We couldn't start the payment. Check the details and try again.";
    } finally {
      busy = false;
      $("submit").disabled = false;
    }
  }

  ["product-year", "product-year_book", "delivery-email", "delivery-self"].forEach(function (id) {
    $(id).addEventListener("change", function () {
      refreshDelivery();
      save();
    });
  });
  TEXT_FIELDS.forEach(function (id) {
    $(id).addEventListener("input", function () {
      if (id === "note") refreshCount();
      save();
    });
  });
  $("gift-form").addEventListener("submit", submit);
  setUp();
})();
