(function () {
  "use strict";

  var G = window.MomoraGift;
  var DRAFT_KEY = "momora-gift-draft";
  var SAMPLE = {
    parents: "Sam and Alex",
    children: "Ari",
    giver: "Nina",
    note: "For all the little things you're too busy to write down. I want to see every one of them.",
  };
  var card = window.MomoraGiftCard;
  var photo = "";
  var busy = false;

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

  // The card's details, kept for this tab so a cancelled payment or a reload doesn't lose them.
  function saveCard() {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
        parents: value("pv-parents"),
        giver: value("pv-giver"),
        note: value("pv-note"),
      }));
    } catch (_) {}
    card.save({ children: value("pv-children").slice(0, 60), photo: photo });
  }

  function restoreCard() {
    try {
      var draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "null") || {};
      if (typeof draft.parents === "string") $("pv-parents").value = draft.parents;
      if (typeof draft.giver === "string") $("pv-giver").value = draft.giver;
      if (typeof draft.note === "string") $("pv-note").value = draft.note;
    } catch (_) {}
    var front = card.load();
    $("pv-children").value = front.children;
    photo = front.photo;
  }

  // Straight to payment. Names and the note go along as a draft, so they are already filled in
  // afterwards on any device. The photo and the kids' names never leave this browser.
  async function buy(button) {
    if (busy) return;
    busy = true;
    var message = $(button.id + "-msg");
    var payload = { product: button.getAttribute("data-product") };
    if (value("pv-parents")) payload.recipientName = value("pv-parents").slice(0, 80);
    if (value("pv-giver")) payload.giverName = value("pv-giver").slice(0, 80);
    if (value("pv-note")) payload.note = value("pv-note").slice(0, 600);
    saveCard();
    button.disabled = true;
    message.textContent = "Taking you to payment…";
    try {
      var data = await G.api("create_checkout", payload);
      if (!/^https:\/\//.test(data.checkoutUrl || "")) throw new Error("invalid response");
      location.href = data.checkoutUrl;
    } catch (_) {
      message.textContent = "We couldn't start the payment. Please try again.";
      button.disabled = false;
      busy = false;
    }
  }

  window.MomoraGiftLanding = { isHolidaySeason: isHolidaySeason };

  $("holiday-banner").hidden = !isHolidaySeason(new Date());

  [["pv-parents", true], ["pv-note", true], ["pv-giver", true], ["pv-children", false]].forEach(function (field) {
    $(field[0]).addEventListener("input", function () {
      render();
      showSide(field[1]);
      saveCard();
    });
  });
  $("pv-photo").addEventListener("change", function () {
    var file = $("pv-photo").files && $("pv-photo").files[0];
    card.readPhoto(file).then(function (result) {
      if (!result) return;
      photo = result;
      render();
      showSide(false);
      saveCard();
    });
  });
  restoreCard();
  showSide(true); // the note side comes first, even when the browser restores the old state
  render();
  if (document.fonts) document.fonts.ready.then(function () { card.fitNote($("out-note")); });
  $("preview-form").addEventListener("submit", function (event) {
    event.preventDefault();
    saveCard();
    $("card-saved").hidden = !touched();
    $("gift").scrollIntoView();
  });

  var buttons = document.querySelectorAll("button[data-product]");
  buttons.forEach(function (button) {
    button.addEventListener("click", function () {
      return buy(button);
    });
  });
  // Coming back from Stripe with the Back button restores this page as it was left.
  window.addEventListener("pageshow", function (event) {
    if (!event.persisted) return;
    busy = false;
    buttons.forEach(function (button) {
      button.disabled = false;
      $(button.id + "-msg").textContent = "";
    });
  });

  var cancelled = false;
  try {
    cancelled = new URLSearchParams(location.search).get("checkout") === "cancelled";
  } catch (_) {}
  if (cancelled) {
    history.replaceState(null, "", location.pathname);
    $("cancel-notice").hidden = false;
    $("gift").scrollIntoView();
  }
})();
