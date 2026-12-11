(function () {
  "use strict";

  var G = window.MomoraGift;
  var POLL_MS = 2000;
  var POLL_LIMIT = 15;
  var token = "";
  var gift = null;
  var editing = false;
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
      case "needs_setup":
        return {
          title: "It's yours to give.",
          detail: "Thank you! Your payment went through. How do you want to give it?",
        };
      case "scheduled":
        return {
          title: "We'll email " + name + " on " + G.formatDate(g.deliverAt) + ".",
          detail: g.canChangeDelivery
            ? "Their email has your note and a link to start their journal. You can change anything until they claim it."
            : "Their email has your note and a link to start their journal.",
        };
      case "sent":
        return {
          title: "We emailed " + name + " on " + G.formatDate(g.deliveredAt) + ".",
          detail: g.canChangeDelivery
            ? "Wrong address? Change it and we'll send the gift again right away."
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
          title: (g.recipientName ? name + " claimed your gift on " : "Your gift was claimed on ") + G.formatDate(g.claimedAt) + ".",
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

  function emailChosen() {
    return $("delivery-email").checked;
  }

  function refreshForm() {
    var email = emailChosen();
    var resend = gift.status === "sent" && email;
    $("email-fields").hidden = !email;
    $("edit-email").required = email;
    $("edit-date-field").hidden = resend;
    $("edit-date").required = email && !resend;
    $("note-count").textContent = $("note").value.length + " / 600";
    $("setup-submit").textContent = resend
      ? "Send it again now"
      : email
        ? gift.status === "scheduled" ? "Save changes" : "Schedule the email"
        : gift.status === "ready_to_give" ? "Save changes" : "Make my gift card";
  }

  // Names and note may already be there: typed on the landing page, or saved earlier.
  function fillForm(g) {
    $("delivery-email").checked = g.delivery === "email";
    $("delivery-self").checked = g.delivery !== "email";
    $("recipient-name").value = g.recipientName || "";
    $("giver-name").value = g.giverName || "";
    $("note").value = g.note || "";
    $("edit-email").value = g.recipientEmail || "";
    var now = new Date();
    var existing = new Date(g.deliverAt || NaN);
    $("edit-date").min = G.localDateString(now);
    $("edit-date").max = G.localDateString(new Date(now.getTime() + G.MAX_DAYS * 24 * 60 * 60 * 1000));
    $("edit-date").value = isNaN(existing.getTime()) || existing < now ? G.localDateString(now) : G.localDateString(existing);
    refreshForm();
  }

  function render(g) {
    gift = g;
    var info = describe(g);
    $("gift-title").textContent = info.title;
    $("gift-detail").textContent = info.detail;
    setMessage("");

    var hasDelivery = g.status === "scheduled" || g.status === "sent";
    $("facts").hidden = !hasDelivery || editing;
    if (hasDelivery) {
      $("fact-email").textContent = g.recipientEmail || "";
      $("fact-date-label").textContent = g.status === "sent" ? "Sent on" : "Sending on";
      $("fact-date").textContent = G.formatDate(g.status === "sent" ? g.deliveredAt : g.deliverAt);
    }

    var setup = g.status === "needs_setup";
    var changeable = g.canChangeDelivery === true && !setup;
    $("setup-form").hidden = !(setup || (changeable && editing));
    $("edit").hidden = !changeable || editing;
    if (!$("setup-form").hidden) fillForm(g);

    $("quick").hidden = !setup;
    if (setup) {
      $("quick-url").textContent = g.claimUrl || "";
      $("quick-url").href = g.claimUrl || "#";
      $("quick-code").textContent = g.code || "";
    }

    var ready = g.status === "ready_to_give";
    $("give-box").hidden = !ready || editing;
    if (ready) {
      $("card-link").href = "/gift/card/#" + token;
      $("claim-url").value = g.claimUrl || "";
      $("gift-code").textContent = g.code || "";
    }

    $("emailed").hidden = ["awaiting_payment", "cancelled"].indexOf(g.status) !== -1;
    $("start-over").hidden = ["cancelled", "awaiting_payment"].indexOf(g.status) === -1;
    show("gift");
  }

  // Right after paying, Stripe can confirm before its webhook has reached our database. Wait for
  // it, so the buyer never sees "waiting for payment" or fills in a form that can't be saved.
  async function load(justPaid) {
    try {
      var data = await G.api("get_manage", { manageToken: token });
      for (var attempt = 1; justPaid && data.status === "awaiting_payment" && attempt < POLL_LIMIT; attempt++) {
        await sleep(POLL_MS);
        data = await G.api("get_manage", { manageToken: token });
      }
      if (justPaid && data.status === "awaiting_payment") return stillPending();
      editing = false;
      render(data);
    } catch (error) {
      if (error && error.status === 404) return notFound();
      problem("We couldn't load your gift.", "Check your connection and reload this page.");
    }
  }

  function stillPending() {
    problem(
      "Your payment is still going through.",
      "We'll email you the link to this page as soon as it is confirmed. You can close this tab.",
    );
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
          sessionStorage.removeItem("momora-gift-draft");
        } catch (_) {}
        return load(true);
      }
      if (data.status !== "awaiting_payment") {
        // Refunded or cancelled: no manage token, so there is no page to open.
        $("gift-title").textContent = describe({ status: data.status }).title;
        $("gift-detail").textContent = describe({ status: data.status }).detail;
        $("facts").hidden = true;
        $("setup-form").hidden = true;
        $("edit").hidden = true;
        $("quick").hidden = true;
        $("give-box").hidden = true;
        $("emailed").hidden = true;
        $("start-over").hidden = false;
        return show("gift");
      }
      if (attempt < POLL_LIMIT - 1) await sleep(POLL_MS);
    }
    stillPending();
  }

  async function submitSetup(event) {
    event.preventDefault();
    if (busy || !gift) return;
    var now = new Date();
    var payload = {
      manageToken: token,
      delivery: emailChosen() ? "email" : "self",
      giverName: $("giver-name").value.trim(),
      recipientName: $("recipient-name").value.trim(),
      note: $("note").value.replace(/\r\n/g, "\n").trim(),
    };
    if (!payload.recipientName) return setMessage("Add their name.");
    if (!payload.giverName) return setMessage("Add your name.");
    if (payload.delivery === "email") {
      payload.recipientEmail = $("edit-email").value.trim().toLowerCase();
      if (!payload.recipientEmail) return setMessage("Add their email address.");
      var existing = new Date(gift.deliverAt || NaN);
      var date = $("edit-date").value;
      // An already sent gift goes out again now. An unchanged future date keeps its exact time.
      payload.deliverAt = gift.status === "sent"
        ? now.toISOString()
        : existing > now && date === G.localDateString(existing)
          ? existing.toISOString()
          : G.deliverAtFor(date, now);
    }
    var first = gift.status === "needs_setup";
    var resent = gift.status === "sent" && payload.delivery === "email";
    busy = true;
    $("setup-submit").disabled = true;
    setMessage("");
    try {
      var updated = await G.api("set_delivery", payload);
      editing = false;
      render(updated);
      if (resent) setMessage("We're sending it again now.");
      else if (!first) setMessage("Saved.");
      if (window.scrollTo) window.scrollTo(0, 0);
    } catch (error) {
      if (error && error.code === "GIFT_NOT_CHANGEABLE") {
        await load();
        setMessage("This gift can't be changed any more.");
      } else if (error && error.code === "validation_error") {
        setMessage("Check the names, email address and date, then try again.");
      } else {
        setMessage("Something went wrong. Please try again.");
      }
    } finally {
      busy = false;
      $("setup-submit").disabled = false;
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

  $("setup-form").addEventListener("submit", submitSetup);
  ["delivery-self", "delivery-email"].forEach(function (id) {
    $(id).addEventListener("change", refreshForm);
  });
  $("note").addEventListener("input", refreshForm);
  $("edit").addEventListener("click", function () {
    editing = true;
    render(gift);
  });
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
