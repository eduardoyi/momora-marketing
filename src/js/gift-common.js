(function () {
  "use strict";

  var DAY_MS = 24 * 60 * 60 * 1000;
  var MAX_DAYS = 400;
  var CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{16}$/;
  var MANAGE_TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{16,64}$/;

  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }

  // YYYY-MM-DD in the visitor's local time, the format of <input type="date">.
  function localDateString(date) {
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

  // 9:00 in the visitor's local time on the chosen date. A date that is today
  // (or earlier) and already past 9:00 means "send now". Never beyond what the
  // server accepts (400 days ahead).
  function deliverAtFor(dateString, now) {
    now = now || new Date();
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString || "");
    if (!match) return now.toISOString();
    var at = new Date(+match[1], +match[2] - 1, +match[3], 9, 0, 0, 0);
    if (isNaN(at.getTime()) || at.getTime() <= now.getTime()) return now.toISOString();
    var latest = now.getTime() + MAX_DAYS * DAY_MS - 60 * 1000;
    if (at.getTime() > latest) at = new Date(latest);
    return at.toISOString();
  }

  // Accepts a code with or without dashes, in any case (Crockford: O is 0, I and L are 1).
  function normalizeCode(input) {
    return String(input || "")
      .replace(/[\s-]/g, "")
      .toUpperCase()
      .replace(/O/g, "0")
      .replace(/[IL]/g, "1");
  }

  function isCode(code) {
    return CODE_PATTERN.test(code);
  }

  function formatCode(code) {
    return (code.match(/.{1,4}/g) || []).join("-");
  }

  function formatDate(value) {
    var date = new Date(value);
    if (!value || isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat("en", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(date);
  }

  // POST to the gift-orders Edge Function. Errors carry `status` and `code`.
  async function api(op, body) {
    var config = window.MOMORA_GIFT_CONFIG || {};
    if (!config.url || !config.anonKey) throw new Error("unconfigured");
    var payload = { op: op };
    Object.keys(body || {}).forEach(function (key) {
      payload[key] = body[key];
    });
    var response = await fetch(config.url.replace(/\/$/, "") + "/functions/v1/gift-orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: config.anonKey,
        Authorization: "Bearer " + config.anonKey,
      },
      body: JSON.stringify(payload),
      referrerPolicy: "no-referrer",
    });
    var data = await response.json().catch(function () {
      return {};
    });
    if (!response.ok || data.success === false) {
      var error = new Error(data.error || "request failed");
      error.status = response.status;
      error.code = data.code;
      throw error;
    }
    return data;
  }

  window.MomoraGift = {
    MAX_DAYS: MAX_DAYS,
    MANAGE_TOKEN_PATTERN: MANAGE_TOKEN_PATTERN,
    localDateString: localDateString,
    deliverAtFor: deliverAtFor,
    normalizeCode: normalizeCode,
    isCode: isCode,
    formatCode: formatCode,
    formatDate: formatDate,
    api: api,
  };
})();
