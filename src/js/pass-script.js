(function () {
  "use strict";

  var rawToken = location.hash.slice(1);
  var token = /^[a-f0-9]{48}$/.test(rawToken) ? rawToken : null;
  // Remove the private token before any navigation or network request.
  history.replaceState(null, "", location.pathname);

  var config = window.MOMORA_PASS_CONFIG || {};
  var email = "";
  var accessToken = "";
  var isBusy = false;
  var message = document.getElementById("message");
  var states = ["intro", "verify", "success", "unavailable", "already"];
  var controls = [
    document.getElementById("email-form").querySelector("button"),
    document.getElementById("code-form").querySelector("button"),
    document.getElementById("resend"),
    document.getElementById("change-email"),
    document.getElementById("email"),
    document.getElementById("code"),
  ];

  function show(id) {
    states.forEach(function (name) {
      document.getElementById(name).hidden = name !== id;
    });
    message.textContent = "";
  }

  async function request(path, body, bearer) {
    if (!config.url || !config.anonKey) throw new Error("unconfigured");
    var headers = {
      "Content-Type": "application/json",
      apikey: config.anonKey,
    };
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

  async function sendCode() {
    await request("/auth/v1/otp", { email: email, create_user: true });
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

  document
    .getElementById("email-form")
    .addEventListener("submit", function (event) {
      event.preventDefault();
      if (isBusy) return;
      email = document.getElementById("email").value.trim();
      busy(async function () {
        await sendCode();
        document.getElementById("sent-email").textContent = email;
        show("verify");
      });
    });

  document.getElementById("resend").addEventListener("click", function () {
    busy(async function () {
      await sendCode();
      message.textContent =
        "If the address can receive a code, another is on its way.";
    });
  });

  document
    .getElementById("change-email")
    .addEventListener("click", function () {
      if (isBusy) return;
      accessToken = "";
      show("intro");
    });

  document
    .getElementById("code-form")
    .addEventListener("submit", function (event) {
      event.preventDefault();
      busy(async function () {
        if (!accessToken) {
          var auth = await request("/auth/v1/verify", {
            email: email,
            token: document.getElementById("code").value.trim(),
            type: "email",
          });
          accessToken = auth.access_token;
          if (!accessToken) throw new Error("missing session");
        }
        var result = await request(
          "/rest/v1/rpc/redeem_friend_pass",
          { p_token: token },
          accessToken,
        );
        if (result.status === "unavailable") return show("unavailable");
        if (result.status === "already_has_access") return show("already");
        var date = new Date(result.expires_at);
        if (
          result.status !== "claimed" ||
          !result.expires_at ||
          isNaN(date.getTime())
        ) {
          throw new Error("invalid response");
        }
        document.getElementById("end-date").textContent =
          new Intl.DateTimeFormat("en", {
            year: "numeric",
            month: "long",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "short",
          }).format(date);
        document.getElementById("claimed-email").textContent = email;
        token = null;
        show("success");
      });
    });

  if (!token) show("unavailable");
})();
