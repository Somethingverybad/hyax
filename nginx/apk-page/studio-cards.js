(function () {
  "use strict";
  var authJson, authUpload;
  var series = [], selected = null, artworkRef = "", artworkUrl = "", previewObjectUrl = "";
  var sensorOn = false, sensorOrigin = null;
  var rarityNames = {common:"Обычная",rare:"Редкая",epic:"Эпическая",legendary:"Легендарная"};
  var $ = function (id) { return document.getElementById(id); };
  var escapeHtml = function (value) { return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
  }); };
  var clamp = function (n, low, high) { return Math.min(high, Math.max(low, n)); };

  function formData() {
    return {
      title: $("ccTitle").value.trim(), subtitle: $("ccSubtitle").value.trim(),
      description: $("ccDescription").value.trim(), artwork_ref: artworkRef,
      effect: $("ccEffect").value, rarity: $("ccRarity").value,
      accent: $("ccAccent").value, edition_size: Number($("ccEdition").value)
    };
  }
  function notify(id, message, error) {
    var node = $(id); node.className = "result " + (error ? "err" : "ok"); node.textContent = message;
  }
  function clearNotice(id) { $(id).className = "result"; $(id).textContent = ""; }
  function tilt(card, x, y) {
    if (!card || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    card.style.setProperty("--rx", (-y * 14).toFixed(2) + "deg");
    card.style.setProperty("--ry", (x * 14).toFixed(2) + "deg");
    card.style.setProperty("--mx", ((x + 1) * 50).toFixed(1) + "%");
    card.style.setProperty("--my", ((y + 1) * 50).toFixed(1) + "%");
    card.style.setProperty("--shine", (.48 + (Math.abs(x) + Math.abs(y)) * .16).toFixed(2));
  }
  function cardMarkup(card) {
    var effect = ["prism","foil","cosmos","frost"].indexOf(card.effect) >= 0 ? card.effect : "prism";
    var color = /^#[0-9a-f]{6}$/i.test(card.accent || "") ? card.accent : "#a78bfa";
    var title = escapeHtml(card.title || "Новая карточка");
    var sub = escapeHtml(card.subtitle || "WYX Collectibles");
    var rarity = escapeHtml(rarityNames[card.rarity] || rarityNames.rare);
    var image = card.artwork_url ? '<img class="cc-card__art" src="' + escapeHtml(card.artwork_url) + '" alt="">'
      : '<div class="cc-card__placeholder">✦</div>';
    return '<div class="cc-card cc-card--' + effect + '" style="--accent:' + color + '" role="img" aria-label="Карточка ' + title + '">' +
      '<div class="cc-card__base"></div>' + image + '<div class="cc-card__foil"></div><div class="cc-card__shade"></div>' +
      '<div class="cc-card__glint"></div><div class="cc-card__content"><div class="cc-card__top"><span>WYX · ' + rarity + '</span><span>' +
      (card.serial ? '#' + card.serial + ' / ' : '№ / ') + escapeHtml(card.edition_size || 25) +
      '</span></div><div class="cc-card__title">' + title + '</div><div class="cc-card__subtitle">' + sub + '</div></div></div>';
  }
  function renderPreview() {
    var data = formData(); data.artwork_url = artworkUrl;
    data.serial = selected && selected.issued_count ? selected.issued_count : null;
    $("ccPreview").innerHTML = cardMarkup(data);
    var card = $("ccPreview").querySelector(".cc-card");
    card.addEventListener("pointermove", function (e) {
      if (sensorOn) return;
      var r = card.getBoundingClientRect();
      tilt(card, clamp(((e.clientX - r.left) / r.width - .5) * 2, -1, 1), clamp(((e.clientY - r.top) / r.height - .5) * 2, -1, 1));
    });
    card.addEventListener("pointerleave", function () { if (!sensorOn) tilt(card, 0, 0); });
  }
  function renderGallery() {
    $("ccCount").textContent = series.length;
    var gallery = $("ccGallery"); gallery.innerHTML = "";
    if (!series.length) { gallery.innerHTML = '<div class="cc-gallery-empty">Пока нет серий. Создайте первую карточку выше.</div>'; return; }
    series.forEach(function (item) {
      var button = document.createElement("button"); button.type = "button";
      button.className = "cc-gallery-item" + (selected && selected.id === item.id ? " on" : "");
      button.innerHTML = '<img src="' + escapeHtml(item.artwork_url) + '" alt=""><span><b>' + escapeHtml(item.title) +
        '</b><small>' + item.issued_count + ' / ' + item.edition_size + ' выдано</small></span>';
      button.addEventListener("click", function () { select(item); window.scrollTo({top:0,behavior:"smooth"}); });
      gallery.appendChild(button);
    });
  }
  function select(item) {
    selected = item || null;
    artworkRef = item ? item.artwork_ref : "";
    artworkUrl = item ? item.artwork_url : "";
    if (previewObjectUrl) { URL.revokeObjectURL(previewObjectUrl); previewObjectUrl = ""; }
    $("ccTitle").value = item ? item.title : "";
    $("ccSubtitle").value = item ? item.subtitle : "";
    $("ccDescription").value = item ? item.description : "";
    $("ccEffect").value = item ? item.effect : "prism";
    $("ccRarity").value = item ? item.rarity : "rare";
    $("ccAccent").value = item ? item.accent : "#a78bfa";
    $("ccEdition").value = item ? item.edition_size : 25;
    $("ccArtwork").value = "";
    $("ccArtworkName").textContent = item ? "Изображение загружено" : "Вертикальная картинка, минимум 200 × 280 пикселей.";
    var fixed = !!(item && item.issued_count);
    ["ccTitle","ccSubtitle","ccDescription","ccEffect","ccRarity","ccAccent","ccEdition","ccArtwork"].forEach(function (id) { $(id).disabled = fixed; });
    $("ccEditorTitle").textContent = item ? (fixed ? "Серия выпущена" : "Редактировать серию") : "Новая серия";
    $("ccSave").hidden = fixed;
    $("ccSave").textContent = item ? "Сохранить" : "Создать серию";
    $("ccDelete").hidden = !item || fixed;
    $("ccIssueBox").hidden = !item;
    $("ccIssueInfo").textContent = item ? "Выдано " + item.issued_count + " из " + item.edition_size + ". Каждый экземпляр получает свой номер." : "";
    $("ccIssue").disabled = !!(item && item.issued_count >= item.edition_size);
    clearNotice("ccResult"); clearNotice("ccIssueResult");
    renderPreview(); renderGallery();
  }
  function reload(keepId) {
    return authJson("/api/collectibles/series/", "GET").then(function (res) {
      if (!res.ok) throw new Error(res.data.error || "Не удалось загрузить серии");
      series = res.data.series || [];
      if (keepId) select(series.find(function (s) { return s.id === keepId; }) || null);
      else renderGallery();
    }).catch(function (error) { notify("ccResult", error.message || "Сеть недоступна", true); });
  }
  function onOrientation(event) {
    if (!sensorOn || $("cardsView").hidden || event.beta == null || event.gamma == null) return;
    if (!sensorOrigin) sensorOrigin = {beta:event.beta,gamma:event.gamma};
    tilt($("ccPreview").querySelector(".cc-card"),
      clamp((event.gamma - sensorOrigin.gamma) / 25, -1, 1),
      clamp((event.beta - sensorOrigin.beta) / 25, -1, 1));
  }
  function init(helpers) {
    authJson = helpers.authJson; authUpload = helpers.authUpload;
    ["ccTitle","ccSubtitle","ccDescription","ccEffect","ccRarity","ccAccent","ccEdition"].forEach(function (id) {
      $(id).addEventListener("input", renderPreview);
    });
    $("ccNew").addEventListener("click", function () { select(null); });
    $("ccArtwork").addEventListener("change", function () {
      var file = this.files && this.files[0]; if (!file) return;
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = URL.createObjectURL(file); artworkUrl = previewObjectUrl; artworkRef = "";
      $("ccArtworkName").textContent = "Загружаю " + file.name + "…"; renderPreview();
      var fd = new FormData(); fd.append("file", file);
      authUpload("/api/collectibles/artwork/", fd).then(function (res) {
        if (!res.ok) throw new Error(res.data.error || "Не удалось загрузить картинку");
        artworkRef = res.data.artwork_ref; artworkUrl = res.data.artwork_url;
        $("ccArtworkName").textContent = "Загружено: " + file.name;
        renderPreview();
      }).catch(function (error) { artworkRef = ""; $("ccArtworkName").textContent = "Загрузка не удалась"; notify("ccResult", error.message || "Ошибка загрузки", true); });
    });
    $("ccSave").addEventListener("click", function () {
      var data = formData(), button = this;
      if (!data.artwork_ref) { notify("ccResult", "Сначала загрузите изображение", true); return; }
      button.disabled = true;
      authJson(selected ? "/api/collectibles/series/" + selected.id + "/" : "/api/collectibles/series/", selected ? "PATCH" : "POST", data)
        .then(function (res) {
          if (!res.ok) throw new Error(res.data.error || "Не удалось сохранить");
          var row = res.data;
          return reload(row.id).then(function () { notify("ccResult", "Серия сохранена. Теперь можно выдать экземпляр.", false); });
        }).catch(function (error) { notify("ccResult", error.message || "Сеть недоступна", true); })
        .finally(function () { button.disabled = false; });
    });
    $("ccDelete").addEventListener("click", function () {
      if (!selected || !confirm("Удалить серию «" + selected.title + "»?")) return;
      var pk = selected.id;
      authJson("/api/collectibles/series/" + pk + "/", "DELETE").then(function (res) {
        if (!res.ok) throw new Error(res.data.error || "Не удалось удалить серию");
        select(null); return reload();
      }).catch(function (error) { notify("ccResult", error.message || "Сеть недоступна", true); });
    });
    $("ccIssue").addEventListener("click", function () {
      if (!selected) return;
      var name = $("ccRecipient").value.trim().replace(/^@/, "");
      if (!name) { notify("ccIssueResult", "Введите ник получателя", true); return; }
      var button = this; button.disabled = true;
      authJson("/api/collectibles/series/" + selected.id + "/issue/", "POST", {username:name}).then(function (res) {
        if (!res.ok) throw new Error(res.data.error || "Не удалось выдать карточку");
        var pk = selected.id, serial = res.data.serial;
        $("ccRecipient").value = "";
        return reload(pk).then(function () { notify("ccIssueResult", "Экземпляр №" + serial + " выдан пользователю @" + name, false); });
      }).catch(function (error) { notify("ccIssueResult", error.message || "Сеть недоступна", true); })
        .finally(function () { button.disabled = false; });
    });
    if (!("DeviceOrientationEvent" in window)) $("ccMotion").hidden = true;
    $("ccMotion").addEventListener("click", function () {
      var Orientation = window.DeviceOrientationEvent;
      var permission = Orientation && Orientation.requestPermission;
      Promise.resolve(permission ? permission.call(Orientation) : "granted").then(function (status) {
        if (status !== "granted") throw new Error("Доступ к датчику движения не разрешён");
        sensorOn = true; sensorOrigin = null;
        $("ccMotion").textContent = "Наклон включён";
        $("ccMotionHint").textContent = "Поворачивайте телефон — карточка и блик следуют за движением.";
      }).catch(function (error) { $("ccMotionHint").textContent = error.message || "Гироскоп недоступен"; });
    });
    window.addEventListener("deviceorientation", onOrientation);
    window.addEventListener("orientationchange", function () { sensorOrigin = null; });
    renderPreview();
  }
  function open() { reload(selected && selected.id); }
  window.StudioCards = {init:init, open:open};
})();
