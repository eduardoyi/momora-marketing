(function () {
  "use strict";

  var G = window.MomoraGift;
  var rawHash = location.hash.slice(1);
  // Remove the private code before any navigation or network request.
  history.replaceState(null, "", location.pathname);

  var config = window.MOMORA_GIFT_CONFIG || {};
  var code = "";
  var giverName = "";
  var email = "";
  var accessToken = "";
  var isBusy = false;
  var message = document.getElementById("message");
  var states = ["enter", "intro", "verify", "success", "claimed", "unavailable", "permanent"];
  var controls = [
    "enter-submit",
    "gift-code",
    "email-submit",
    "email",
    "code-submit",
    "code",
    "resend",
    "change-email",
  ].map(function (id) {
    return document.getElementById(id);
  });

  function $(id) {
    return document.getElementById(id);
  }

  function show(id) {
    states.forEach(function (name) {
      $(name).hidden = name !== id;
    });
    message.textContent = "";
  }

  // Supabase Auth and PostgREST over fetch, as on the friends pass page.
  async function request(path, body, bearer) {
    if (!config.url || !config.anonKey) throw new Error("unconfigured");
    var headers = { "Content-Type": "application/json", apikey: config.anonKey };
    if (bearer) headers.Authorization = "Bearer " + bearer;
    var response = await fetch(config.url.replace(/\/$/, "") + path, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(body),
      referrerPolicy: "no-referrer",
    });
    var data = await response.json().catch(function () {
      return {};
    });
    if (!response.ok) throw new Error("request failed");
    return data;
  }

  async function busy(action) {
    if (isBusy) return;
    isBusy = true;
    controls.forEach(function (control) {
      control.disabled = true;
    });
    message.textContent = "";
    try {
      await action();
    } catch (_) {
      message.textContent = "Something went wrong. Please try again.";
    } finally {
      isBusy = false;
      controls.forEach(function (control) {
        control.disabled = false;
      });
    }
  }

  async function lookUp() {
    var preview = await G.api("preview", { code: code });
    if (preview.status === "claimed") return show("claimed");
    if (preview.status !== "available") return show("unavailable");
    giverName = preview.giverName || "Someone";
    $("gift-title").textContent =
      giverName +
      " gave you a year of Momora Plus" +
      (preview.product === "year_book" ? " and a printed memory book of your first year." : ".");
    var note = $("gift-note");
    note.textContent = preview.note || "";
    note.hidden = !preview.note;
    show("intro");
  }

  function finishRedeem(result) {
    if (!result) throw new Error("invalid response");
    if (result.status === "already_claimed") return show("claimed");
    if (result.status === "unavailable") return show("unavailable");
    if (result.status === "already_has_permanent_access") {
      $("permanent-giver").textContent = giverName || "the person who gave it";
      return show("permanent");
    }
    var ends = G.formatDate(result.ends_at);
    if (result.status !== "claimed" || !ends) throw new Error("invalid response");
    $("claimed-email").textContent = email;
    $("end-date").textContent = ends;
    $("book-note").hidden = !result.includes_book;
    var later = result.starts_after_store_subscription === true && !!G.formatDate(result.starts_at);
    $("store-note").hidden = !later;
    if (later) $("starts-date").textContent = G.formatDate(result.starts_at);
    code = "";
    show("success");
  }

  $("enter-form").addEventListener("submit", function (event) {
    event.preventDefault();
    if (isBusy) return;
    var entered = G.normalizeCode($("gift-code").value);
    if (!G.isCode(entered)) {
      message.textContent = "That code doesn't look right. Check it and try again.";
      return;
    }
    code = entered;
    busy(lookUp);
  });

  $("email-form").addEventListener("submit", function (event) {
    event.preventDefault();
    if (isBusy) return;
    email = $("email").value.trim();
    busy(async function () {
      await request("/auth/v1/otp", { email: email, create_user: true });
      $("sent-email").textContent = email;
      show("verify");
    });
  });

  $("resend").addEventListener("click", function () {
    busy(async function () {
      await request("/auth/v1/otp", { email: email, create_user: true });
      message.textContent = "If the address can receive a code, another is on its way.";
    });
  });

  $("change-email").addEventListener("click", function () {
    if (isBusy) return;
    accessToken = "";
    show("intro");
  });

  $("code-form").addEventListener("submit", function (event) {
    event.preventDefault();
    busy(async function () {
      // A verified session is reused on retry: the one-time code is spent.
      if (!accessToken) {
        var auth = await request("/auth/v1/verify", {
          email: email,
          token: $("code").value.trim(),
          type: "email",
        });
        accessToken = auth.access_token;
        if (!accessToken) throw new Error("missing session");
      }
      var result = await request("/rest/v1/rpc/redeem_gift", { p_code: code }, accessToken);
      finishRedeem(result);
    });
  });

  var fromLink = G.normalizeCode(rawHash);
  if (G.isCode(fromLink)) {
    code = fromLink;
    busy(async function () {
      try {
        await lookUp();
      } catch (error) {
        $("gift-code").value = G.formatCode(code);
        show("enter");
        throw error;
      }
    });
  } else {
    show("enter");
    if (rawHash) message.textContent = "That code doesn't look right. Check it and try again.";
  }
})();
