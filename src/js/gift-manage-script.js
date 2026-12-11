(function () {
  "use strict";

  var G = window.MomoraGift;
  var POLL_MS = 2000;
  var POLL_LIMIT = 15;
  var token = "";
  var gift = null;
  var busy = false;

  function $(id) {
    return document.getElementById(id);
  }

  function setMessage(text) {
    $("message").textContent = text || "";
  }

  function show(id) {
    ["loading", "gift", "problem"].forEach(function (name) {
      $(name).hidden = name !== id;
    });
  }

  function problem(title, detail) {
    $("problem-title").textContent = title;
    $("problem-detail").textContent = detail;
    setMessage("");
    show("problem");
  }

  function notFound() {
    problem(
      "We couldn't find this gift.",
      "Open the link from your receipt email again. Still stuck? Email hello@usemomora.com.",
    );
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  // Headline and detail for each status. Names go in as text, never markup.
  function describe(g) {
    var name = g.recipientName || "them";
    switch (g.status) {
      case "scheduled":
        return {
          title: "We'll email " + name + " on " + G.formatDate(g.deliverAt) + ".",
          detail: g.canChangeDelivery
            ? "Their email has your note and a link to start their journal. You can change the address or the day until it is sent."
            : "Their email has your note and a link to start their journal.",
        };
      case "sent":
        return {
          title: "We emailed " + name + " on " + G.formatDate(g.deliveredAt) + ".",
          detail: g.canChangeDelivery
            ? "Wrong address? Fix it below and we'll send the gift again right away."
            : "Their email has your note and a link to start their journal.",
        };
      case "ready_to_give":
        return {
          title: "Your gift for " + name + " is ready to give.",
          detail:
            "Print the card to slip into a shower gift, or share the link yourself. We won't contact " + name + ".",
        };
      case "claimed":
        return {
          title: name + " claimed your gift on " + G.formatDate(g.claimedAt) + ".",
          detail:
            "Their year of Momora Plus has started." +
            (g.product === "year_book" ? " They can order their printed memory book in the app." : "") +
            " Thank you for the gift.",
        };
      case "refunded":
        return {
          title: "This gift was refunded.",
          detail:
            "Your payment went back to your card. It can take a few days to show up. Questions? Email hello@usemomora.com.",
        };
      case "cancelled":
        return {
          title: "This gift was never paid for.",
          detail: "No payment was taken. You can start a new gift whenever you like.",
        };
      default:
        return {
          title: "We're still waiting for your payment.",
          detail: "If you finished paying, check back in a minute. If not, you can start again.",
        };
    }
  }

  function render(g) {
    gift = g;
    var info = describe(g);
    $("gift-title").textContent = info.title;
    $("gift-detail").textContent = info.detail;
    setMessage("");

    var hasDelivery = g.status === "scheduled" || g.status === "sent";
    $("facts").hidden = !hasDelivery;
    if (hasDelivery) {
      $("fact-email").textContent = g.recipientEmail || "";
      $("fact-date-label").textContent = g.status === "sent" ? "Sent on" : "Sending on";
      $("fact-date").textContent = G.formatDate(g.status === "sent" ? g.deliveredAt : g.deliverAt);
    }

    var editable = hasDelivery && g.canChangeDelivery === true;
    $("delivery-form").hidden = !editable;
    if (editable) {
      var scheduled = g.status === "scheduled";
      $("edit-email").value = g.recipientEmail || "";
      $("edit-date-field").hidden = !scheduled;
      $("edit-date").required = scheduled;
      var existing = new Date(g.deliverAt);
      var min = new Date();
      $("edit-date").min = G.localDateString(min);
      $("edit-date").max = G.localDateString(new Date(min.getTime() + G.MAX_DAYS * 24 * 60 * 60 * 1000));
      $("edit-date").value = isNaN(existing.getTime()) ? G.localDateString(min) : G.localDateString(existing);
      $("edit-submit").textContent = scheduled ? "Save changes" : "Send to this address now";
    }

    var ready = g.status === "ready_to_give";
    $("give-box").hidden = !ready;
    if (ready) {
      $("card-link").href = "/gift/card/#" + token;
      $("claim-url").value = g.claimUrl || "";
      $("gift-code").textContent = g.code || "";
    }

    $("emailed").hidden = ["awaiting_payment", "cancelled"].indexOf(g.status) !== -1;
    $("start-over").hidden = ["cancelled", "awaiting_payment"].indexOf(g.status) === -1;
    show("gift");
  }

  async function load() {
    try {
      render(await G.api("get_manage", { manageToken: token }));
    } catch (error) {
      if (error && error.status === 404) return notFound();
      problem("We couldn't load your gift.", "Check your connection and reload this page.");
    }
  }

  async function confirm(sessionId) {
    for (var attempt = 0; attempt < POLL_LIMIT; attempt++) {
      var data;
      try {
        data = await G.api("confirmation", { sessionId: sessionId });
      } catch (error) {
        if (error && error.status === 404) return notFound();
        return problem("We couldn't confirm your payment.", "Reload this page in a moment. We also emailed you a link once the payment went through.");
      }
      if (data.status === "paid" && data.manageToken) {
        token = data.manageToken;
        history.replaceState(null, "", "/gift/manage/#" + token);
        try {
          sessionStorage.removeItem("momora-gift-form");
        } catch (_) {}
        return load();
      }
      if (data.status !== "awaiting_payment") {
        // Refunded or cancelled: no manage token, so there is no page to open.
        $("gift-title").textContent = describe({ status: data.status }).title;
        $("gift-detail").textContent = describe({ status: data.status }).detail;
        $("facts").hidden = true;
        $("delivery-form").hidden = true;
        $("give-box").hidden = true;
        $("emailed").hidden = true;
        $("start-over").hidden = false;
        return show("gift");
      }
      if (attempt < POLL_LIMIT - 1) await sleep(POLL_MS);
    }
    problem(
      "Your payment is still going through.",
      "We'll email you the link to this page as soon as it is confirmed. You can close this tab.",
    );
  }

  async function submitDelivery(event) {
    event.preventDefault();
    if (busy || !gift) return;
    var now = new Date();
    var email = $("edit-email").value.trim().toLowerCase();
    var payload = { manageToken: token };
    if (gift.status === "sent") {
      payload.recipientEmail = email;
      payload.deliverAt = now.toISOString();
    } else {
      var dateValue = $("edit-date").value;
      var existing = new Date(gift.deliverAt);
      if (email !== String(gift.recipientEmail || "").toLowerCase()) payload.recipientEmail = email;
      if (isNaN(existing.getTime()) || dateValue !== G.localDateString(existing)) {
        payload.deliverAt = G.deliverAtFor(dateValue, now);
      }
      if (payload.recipientEmail === undefined && payload.deliverAt === undefined) {
        return setMessage("Nothing to change yet.");
      }
    }
    busy = true;
    $("edit-submit").disabled = true;
    setMessage("");
    try {
      var updated = await G.api("update_delivery", payload);
      render(updated);
      setMessage(gift.status === "scheduled" ? "Saved." : "Sent again.");
    } catch (error) {
      if (error && error.code === "GIFT_NOT_CHANGEABLE") {
        await load();
        setMessage("This gift can't be changed any more.");
      } else if (error && error.code === "validation_error") {
        setMessage("Check the email address and date, then try again.");
      } else {
        setMessage("Something went wrong. Please try again.");
      }
    } finally {
      busy = false;
      $("edit-submit").disabled = false;
    }
  }

  async function copyLink() {
    var url = $("claim-url").value;
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Link copied.");
    } catch (_) {
      try {
        $("claim-url").select();
      } catch (__) {}
      setMessage("Press and hold the link to copy it.");
    }
  }

  $("delivery-form").addEventListener("submit", submitDelivery);
  $("copy-link").addEventListener("click", copyLink);

  var sessionId = "";
  try {
    sessionId = new URLSearchParams(location.search).get("session_id") || "";
  } catch (_) {}
  var hash = location.hash.slice(1);

  if (/^cs_[A-Za-z0-9_]{4,200}$/.test(sessionId)) {
    // The session id is single-purpose, but keep it out of history anyway.
    history.replaceState(null, "", location.pathname);
    show("loading");
    $("loading-title").textContent = "Confirming your payment…";
    $("loading-detail").textContent = "This usually takes a few seconds.";
    confirm(sessionId);
  } else if (G.MANAGE_TOKEN_PATTERN.test(hash)) {
    // Unlike the claim page, the buyer needs to come back, so the token
    // stays in the fragment (never sent to a server) for bookmarking.
    token = hash;
    load();
  } else {
    notFound();
  }
})();
