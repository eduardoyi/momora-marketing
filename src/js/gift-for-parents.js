(function () {
  "use strict";

  // Hands the card's details to the /gift/ checkout form (read once there by gift-script.js).
  var PREFILL_KEY = "momora-gift-prefill";
  var SAMPLE = {
    parents: "Sam and Alex",
    children: "Ari",
    giver: "Nina",
    note: "For all the little things you're too busy to write down. I want to see every one of them.",
  };
  var card = window.MomoraGiftCard;
  var photo = "";

  function $(id) {
    return document.getElementById(id);
  }

  function value(id) {
    return $(id).value.trim();
  }

  // The holiday banner shows from mid-November through New Year's Eve, every year.
  function isHolidaySeason(now) {
    return now.getMonth() === 11 || (now.getMonth() === 10 && now.getDate() >= 15);
  }

  function touched() {
    return !!(value("pv-parents") || value("pv-children") || value("pv-giver") || value("pv-note") || photo);
  }

  function render() {
    var children = value("pv-children") || (touched() ? "" : SAMPLE.children);
    $("out-title").textContent = card.titleFor(children);
    $("out-to").textContent = "For " + (value("pv-parents") || SAMPLE.parents);
    $("out-note").textContent = value("pv-note") || SAMPLE.note;
    $("out-from").textContent = "From " + (value("pv-giver") || SAMPLE.giver);
    card.fitNote($("out-note"));
    if (photo) {
      $("out-photo").src = photo;
      $("out-photo").alt = "Your photo on the front of the card";
      $("sample-hint").hidden = true;
    }
  }

  function showSide(back) {
    $("flip").checked = back;
  }

  function saveForCheckout(product, useCard) {
    var data = {};
    if (useCard || touched()) data.delivery = "self";
    if (product === "year" || product === "year_book") data.product = product;
    if (value("pv-parents")) data["recipient-name"] = value("pv-parents").slice(0, 80);
    if (value("pv-giver")) data["giver-name"] = value("pv-giver").slice(0, 80);
    if (value("pv-note")) data.note = value("pv-note").slice(0, 600);
    try {
      sessionStorage.setItem(PREFILL_KEY, JSON.stringify(data));
    } catch (_) {}
    card.save({ children: value("pv-children").slice(0, 60), photo: photo });
  }

  window.MomoraGiftForParents = { isHolidaySeason: isHolidaySeason };

  $("holiday-banner").hidden = !isHolidaySeason(new Date());

  [["pv-parents", true], ["pv-note", true], ["pv-giver", true], ["pv-children", false]].forEach(function (field) {
    $(field[0]).addEventListener("input", function () {
      render();
      showSide(field[1]);
    });
  });
  $("pv-photo").addEventListener("change", function () {
    var file = $("pv-photo").files && $("pv-photo").files[0];
    card.readPhoto(file).then(function (result) {
      if (!result) return;
      photo = result;
      render();
      showSide(false);
    });
  });
  showSide(true); // the note side comes first, even when the browser restores the old state
  render();
  if (document.fonts) document.fonts.ready.then(function () { card.fitNote($("out-note")); });
  $("preview-form").addEventListener("submit", function (event) {
    event.preventDefault();
    $("pv-continue").click();
  });

  document.querySelectorAll("[data-gift-cta], #pv-continue").forEach(function (link) {
    link.addEventListener("click", function () {
      saveForCheckout(link.getAttribute("data-product"), link.id === "pv-continue");
    });
  });
})();
