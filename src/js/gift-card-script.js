(function () {
  "use strict";

  var G = window.MomoraGift;
  var hash = location.hash.slice(1);
  var token = G.MANAGE_TOKEN_PATTERN.test(hash) ? hash : "";

  function $(id) {
    return document.getElementById(id);
  }

  function show(id) {
    ["loading", "problem", "ready"].forEach(function (name) {
      $(name).hidden = name !== id;
    });
  }

  function problem(title, detail) {
    $("problem-title").textContent = title;
    $("problem-detail").textContent = detail;
    if (token) $("manage-link").href = "/gift/manage/#" + token;
    show("problem");
  }

  // The QR code is drawn here from numbers only: the claim link never leaves the browser.
  function qrSvg(text) {
    var qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    var count = qr.getModuleCount();
    var path = "";
    for (var row = 0; row < count; row++) {
      for (var col = 0; col < count; col++) {
        if (qr.isDark(row, col)) path += "M" + col + " " + row + "h1v1h-1z";
      }
    }
    var size = count + 8;
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + " " + size +
      '" shape-rendering="crispEdges" role="img" aria-label="QR code to claim the gift">' +
      '<rect width="' + size + '" height="' + size + '" fill="#fff"/>' +
      '<path transform="translate(4 4)" fill="#2c2418" d="' + path + '"/></svg>'
    );
  }

  // The front: a photo and the kids' names. Both live only in this browser tab.
  var extras = window.MomoraGiftCard;
  var front = extras.load();

  function renderFront() {
    $("card-photo-box").hidden = !front.photo;
    $("card-photo-remove").hidden = !front.photo;
    if (front.photo) $("card-photo").src = front.photo;
    $("card-title").textContent = extras.titleFor(front.children);
  }

  function render(gift) {
    if (gift.status === "needs_setup") {
      return problem("Your card needs a few details first.", "Open your gift to add the names and your note.");
    }
    if (gift.status !== "ready_to_give" || !gift.claimUrl) {
      return problem(
        "This gift doesn't have a card to print.",
        gift.status === "scheduled" || gift.status === "sent"
          ? "You chose to email this gift, so there is no card. Open your gift to switch to a card instead."
          : "A card is only available for a gift you give yourself that hasn't been claimed. Open your gift to see where it stands.",
      );
    }
    $("card-to").textContent = "For " + gift.recipientName;
    $("card-book").hidden = gift.product !== "year_book";
    $("card-note").textContent = gift.note || "";
    $("card-note").hidden = !gift.note;
    $("card-from").textContent = "From " + gift.giverName;
    $("card-code").textContent = gift.code || "";
    $("card-qr").innerHTML = qrSvg(gift.claimUrl);
    $("card-children").value = front.children;
    renderFront();
    $("back-link").href = "/gift/manage/#" + token;
    show("ready");
    extras.fitNote($("card-note"));
    if (document.fonts) document.fonts.ready.then(function () { extras.fitNote($("card-note")); });
  }

  $("card-children").addEventListener("input", function () {
    front.children = $("card-children").value.trim();
    extras.save(front);
    renderFront();
  });
  $("card-photo-input").addEventListener("change", function () {
    var file = $("card-photo-input").files && $("card-photo-input").files[0];
    extras.readPhoto(file).then(function (photo) {
      if (!photo) return;
      front.photo = photo;
      extras.save(front);
      renderFront();
    });
  });
  $("card-photo-remove").addEventListener("click", function () {
    front.photo = "";
    $("card-photo-input").value = "";
    extras.save(front);
    renderFront();
  });

  $("print").addEventListener("click", function () {
    window.print();
  });

  if (!token) {
    problem("We couldn't find this gift.", "Open the card link from your gift page or receipt email again.");
  } else {
    G.api("get_manage", { manageToken: token }).then(render, function (error) {
      if (error && error.status === 404) {
        problem("We couldn't find this gift.", "Open the card link from your gift page or receipt email again.");
      } else {
        problem("We couldn't load your gift card.", "Check your connection and reload this page.");
      }
    });
  }
})();
