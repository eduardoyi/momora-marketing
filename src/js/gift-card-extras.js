(function () {
  "use strict";

  // The front of the printable gift card: a photo and the kids' names. Shared by the
  // landing page preview and /gift/card/. Kept in sessionStorage so it survives the trip
  // through checkout in the same tab. Never sent to a server.
  var KEY = "momora-gift-card";
  var MAX_SIDE = 1500;

  function load() {
    try {
      var data = JSON.parse(sessionStorage.getItem(KEY) || "null") || {};
      return {
        children: typeof data.children === "string" ? data.children.slice(0, 60) : "",
        photo: /^data:image\/jpeg;base64,/.test(data.photo || "") ? data.photo : "",
      };
    } catch (_) {
      return { children: "", photo: "" };
    }
  }

  function save(data) {
    try {
      if (!data.children && !data.photo) sessionStorage.removeItem(KEY);
      else sessionStorage.setItem(KEY, JSON.stringify({ children: data.children, photo: data.photo }));
    } catch (_) {}
  }

  function titleFor(children) {
    return children ? "The story of " + children : "The story of your family";
  }

  // Sets the note as large as the space above the dashed line allows. Sizes are in cqw, so the
  // result is the same on screen and on paper.
  function fitNote(note) {
    var letter = note.parentNode;
    if (!letter) return;
    for (var size = 9; size >= 2.5; size -= 0.25) {
      note.style.fontSize = size + "cqw";
      if (letter.scrollHeight <= letter.clientHeight) return;
    }
  }

  // Resizes a picked photo in the browser and resolves to a JPEG data URL, or "" if it can't be read.
  function readPhoto(file) {
    return new Promise(function (resolve) {
      if (!file || !/^image\//.test(file.type)) return resolve("");
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        var canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/jpeg", 0.86));
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        resolve("");
      };
      img.src = url;
    });
  }

  window.MomoraGiftCard = { load: load, save: save, titleFor: titleFor, fitNote: fitNote, readPhoto: readPhoto };
})();
