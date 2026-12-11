(function () {
  "use strict";

  // Hands the preview's details to the /gift/ checkout form (read once there by gift-script.js).
  var PREFILL_KEY = "momora-gift-prefill";
  var DEFAULTS = {
    parents: "Sam and Alex",
    child: "Ari",
    giver: "Grandma Rosa",
    note: "For all the little things you're too busy to write down. I want to see every one of them.",
  };

  function $(id) {
    return document.getElementById(id);
  }

  function value(id) {
    var el = $(id);
    return el ? el.value.trim() : "";
  }

  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }

  // Christmas Day this year, as <input type="date"> wants it, while it's still ahead.
  function christmasDate(now) {
    var christmas = new Date(now.getFullYear(), 11, 25);
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (today.getTime() > christmas.getTime()) return "";
    return christmas.getFullYear() + "-12-" + pad(christmas.getDate());
  }

  function render() {
    var parents = value("pv-parents") || DEFAULTS.parents;
    var child = value("pv-child") || DEFAULTS.child;
    var giver = value("pv-giver") || DEFAULTS.giver;
    var note = value("pv-note") || DEFAULTS.note;
    $("out-to").textContent = "For " + parents;
    $("out-note").textContent = note;
    $("out-from").textContent = "Love, " + giver;
    $("out-child").textContent = child;
    $("out-react").textContent = giver;
    $("out-memory").textContent = "Christmas morning. " + child + " clapped for every single box, then ate the bow.";
    if (!$("out-photo").dataset.own) $("out-photo").alt = child + " clapping on the living room rug";
  }

  // The photo never leaves the browser: it is shown from a local object URL only.
  var photoUrl = null;
  function showPhoto() {
    var input = $("pv-photo");
    var file = input && input.files && input.files[0];
    if (!file || !/^image\//.test(file.type)) return;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(file);
    var img = $("out-photo");
    img.src = photoUrl;
    img.dataset.own = "1";
    img.alt = "Your photo of " + (value("pv-child") || "the little one");
  }

  function savePrefill(product) {
    var data = { delivery: "email" };
    if (product === "year" || product === "year_book") data.product = product;
    if (value("pv-parents")) data["recipient-name"] = value("pv-parents").slice(0, 80);
    if (value("pv-giver")) data["giver-name"] = value("pv-giver").slice(0, 80);
    if (value("pv-note")) data.note = value("pv-note").slice(0, 600);
    var date = christmasDate(new Date());
    if (date) data["deliver-date"] = date;
    try {
      sessionStorage.setItem(PREFILL_KEY, JSON.stringify(data));
    } catch (_) {}
  }

  ["pv-parents", "pv-child", "pv-giver", "pv-note"].forEach(function (id) {
    var el = $(id);
    if (el) el.addEventListener("input", render);
  });
  var photo = $("pv-photo");
  if (photo) photo.addEventListener("change", showPhoto);
  var form = $("preview-form");
  if (form) form.addEventListener("submit", function (event) {
    event.preventDefault();
    $("pv-continue").click();
  });

  document.querySelectorAll("[data-gift-cta], #pv-continue").forEach(function (link) {
    link.addEventListener("click", function () {
      savePrefill(link.getAttribute("data-product"));
    });
  });

  window.MomoraGiftChristmas = { christmasDate: christmasDate };
})();
