(function () {
  "use strict";
  var authJson, authUpload;
  var series = [], selected = null;
  var artworkRef = "", artworkUrl = "", previewObjectUrl = "";
  var backArtworkRef = "", backArtworkUrl = "", backPreviewObjectUrl = "";
  var fontRef = "", fontUrl = "", customFontFamily = "", fontSeq = 0;
  var dragMode = false, flipped = false, activeLayerKey = null;
  var hasLayerDesign = false;
  var sensorOn = false, sensorOrigin = null;
  var sensorAsked = false, target = {x:0,y:0}, smooth = {x:0,y:0}, frame = 0;
  var rarityNames = {common:"Обычная",rare:"Редкая",epic:"Эпическая",legendary:"Легендарная"};
  var fontClasses = {system:"cc-font--system",display:"cc-font--display",rounded:"cc-font--rounded",serif:"cc-font--serif",mono:"cc-font--mono",script:"cc-font--script"};
  var layerLabels = {badge:"Метка WYX",title:"Название",subtitle:"Подпись",serial:"Экземпляр",recipient:"Ник получателя"};

  var $ = function (id) { return document.getElementById(id); };
  var escapeHtml = function (value) { return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
  }); };
  var clamp = function (n, low, high) { return Math.min(high, Math.max(low, n)); };

  function defaultDesign() {
    return {
      font: "system",
      show_recipient: false,
      hide_shade: false,
      no_text_shadow: false,
      full_bleed: false,
      fit_contain: false,
      holo: { pattern: "none", text: "WYX", color: "#facc15", intensity: 0.7 },
      layers: {
        badge: { x: 6, y: 5, size: 10, color: "#ffffff", align: "left", hidden: false },
        title: { x: 6, y: 78, size: 22, color: "#ffffff", align: "left", hidden: false },
        subtitle: { x: 6, y: 88, size: 12, color: "#e5e5ee", align: "left", hidden: false },
        serial: { x: 94, y: 73, size: 10, color: "#ffffff", align: "right", hidden: false },
        recipient: { x: 6, y: 73, size: 10, color: "#fde047", align: "left", hidden: false }
      },
      texts: []
    };
  }

  function mergeDesign(raw) {
    var base = defaultDesign();
    if (!raw || typeof raw !== "object") return base;
    if (fontClasses[raw.font]) base.font = raw.font;
    base.show_recipient = !!raw.show_recipient;
    base.hide_shade = !!raw.hide_shade;
    base.no_text_shadow = !!raw.no_text_shadow;
    base.full_bleed = !!raw.full_bleed;
    base.fit_contain = !!raw.fit_contain;
    if (raw.holo && typeof raw.holo === "object") {
      base.holo = {
        pattern: raw.holo.pattern || "none",
        text: raw.holo.text || "WYX",
        color: /^#[0-9a-f]{6}$/i.test(raw.holo.color || "") ? raw.holo.color : "#facc15",
        intensity: clamp(Number(raw.holo.intensity) || 0.7, 0.15, 1)
      };
    }
    if (raw.layers && typeof raw.layers === "object") {
      Object.keys(base.layers).forEach(function (k) {
        var src = raw.layers[k];
        if (!src || typeof src !== "object") return;
        base.layers[k] = {
          x: clamp(Number(src.x), 0, 100),
          y: clamp(Number(src.y), 0, 100),
          size: clamp(Number(src.size) || base.layers[k].size, 8, 42),
          color: /^#[0-9a-f]{6}$/i.test(src.color || "") ? src.color : base.layers[k].color,
          align: ["left","center","right"].indexOf(src.align) >= 0 ? src.align : base.layers[k].align,
          hidden: !!src.hidden
        };
      });
    }
    if (Array.isArray(raw.texts)) {
      base.texts = raw.texts.slice(0, 8).map(function (t, i) {
        return {
          id: String(t.id || ("t" + (i + 1))),
          side: t.side === "back" ? "back" : "front",
          text: String(t.text || ""),
          x: clamp(Number(t.x != null ? t.x : 50), 0, 100),
          y: clamp(Number(t.y != null ? t.y : 50), 0, 100),
          size: clamp(Number(t.size) || 14, 8, 42),
          color: /^#[0-9a-f]{6}$/i.test(t.color || "") ? t.color : "#ffffff",
          weight: clamp(Number(t.weight) || 700, 400, 900)
        };
      });
    }
    return base;
  }

  var design = defaultDesign();

  function loadCustomFont(url) {
    if (!url) { customFontFamily = ""; return Promise.resolve(); }
    var family = "WyxStudioFont_" + (++fontSeq);
    if (!("FontFace" in window)) return Promise.resolve();
    var face = new FontFace(family, 'url("' + url + '")', { weight: "100 900" });
    return face.load().then(function (loaded) {
      document.fonts.add(loaded);
      customFontFamily = family;
    }).catch(function () {
      customFontFamily = "";
    });
  }

  function holoMaskUrl(pattern, text) {
    var svg = "";
    if (pattern === "wyx" || pattern === "text") {
      var label = escapeHtml((pattern === "wyx" ? "WYX" : (text || "WYX")).slice(0, 16));
      var w = Math.max(92, label.length * 16 + 44);
      svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="58" viewBox="0 0 ' + w + ' 58">' +
        '<g fill="white" font-family="system-ui,-apple-system,sans-serif" font-weight="900" font-size="11" letter-spacing="2">' +
        '<text x="8" y="22" transform="rotate(-24 22 18)">' + label + '</text>' +
        '<text x="' + Math.round(w * 0.5) + '" y="48" transform="rotate(-24 ' + Math.round(w * 0.5 + 14) + ' 44)">' + label + '</text>' +
        '</g></svg>';
      return { url: 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")', tile: w + "px 58px" };
    }
    if (pattern === "stars") {
      svg = '<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72">' +
        '<path fill="white" d="M20 8 L22 16 L30 18 L22 20 L20 28 L18 20 L10 18 L18 16 Z"/>' +
        '<path fill="white" opacity="0.7" d="M54 38 L55.5 44 L61 45.5 L55.5 47 L54 53 L52.5 47 L47 45.5 L52.5 44 Z"/>' +
        '<circle cx="14" cy="56" r="1.6" fill="white"/><circle cx="58" cy="14" r="1.4" fill="white"/></svg>';
      return { url: 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")', tile: "72px 72px" };
    }
    if (pattern === "grid") {
      svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">' +
        '<path stroke="white" stroke-width="1" fill="none" opacity="0.75" d="M0 16 H32 M16 0 V32 M0 0 L32 32 M32 0 L0 32"/></svg>';
      return { url: 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")', tile: "32px 32px" };
    }
    return null;
  }

  function syncVisBoxes() {
    $("ccVisBadge").checked = !design.layers.badge.hidden;
    $("ccVisTitle").checked = !design.layers.title.hidden;
    $("ccVisSubtitle").checked = !design.layers.subtitle.hidden;
    $("ccVisSerial").checked = !design.layers.serial.hidden;
    $("ccShowRecipient").checked = !!design.show_recipient;
    $("ccHideShade").checked = !!design.hide_shade;
    $("ccNoTextShadow").checked = !!design.no_text_shadow;
    $("ccFullBleed").checked = !!design.full_bleed;
    $("ccFitContain").checked = !!design.fit_contain;
  }

  function formData() {
    design.font = $("ccFont").value;
    design.layers.badge.hidden = !$("ccVisBadge").checked;
    design.layers.title.hidden = !$("ccVisTitle").checked;
    design.layers.subtitle.hidden = !$("ccVisSubtitle").checked;
    design.layers.serial.hidden = !$("ccVisSerial").checked;
    design.show_recipient = $("ccShowRecipient").checked;
    design.hide_shade = $("ccHideShade").checked;
    design.no_text_shadow = $("ccNoTextShadow").checked;
    design.full_bleed = $("ccFullBleed").checked;
    design.fit_contain = $("ccFitContain").checked;
    design.holo = {
      pattern: $("ccHoloPattern").value,
      text: $("ccHoloText").value.trim() || "WYX",
      color: $("ccHoloColor").value,
      intensity: clamp(Number($("ccHoloIntensity").value) || 0.7, 0.15, 1)
    };
    var designPayload = JSON.parse(JSON.stringify(design));
    if (!hasLayerDesign) designPayload.layers = {};
    return {
      title: $("ccTitle").value.trim(), subtitle: $("ccSubtitle").value.trim(),
      description: $("ccDescription").value.trim(), back_content: $("ccBackContent").value.trim(),
      note: $("ccNote").value.trim(), artwork_ref: artworkRef,
      back_artwork_ref: backArtworkRef, font_ref: fontRef,
      effect: $("ccEffect").value, rarity: $("ccRarity").value,
      accent: $("ccAccent").value, edition_size: Number($("ccEdition").value),
      auto: $("ccAuto") ? $("ccAuto").value : "manual",
      design: designPayload
    };
  }

  function notify(id, message, error) {
    var node = $(id); node.className = "result " + (error ? "err" : "ok"); node.textContent = message;
  }
  function clearNotice(id) { $(id).className = "result"; $(id).textContent = ""; }

  function paint() {
    var card = $("ccPreview").querySelector(".cc-card"); if (!card) return;
    smooth.x += (target.x - smooth.x) * .16;
    smooth.y += (target.y - smooth.y) * .16;
    card.style.setProperty("--rx", (-smooth.y * 6).toFixed(2) + "deg");
    card.style.setProperty("--ry", (smooth.x * 6).toFixed(2) + "deg");
    card.style.setProperty("--mx", (50 + smooth.x * 32).toFixed(1) + "%");
    card.style.setProperty("--my", (50 + smooth.y * 32).toFixed(1) + "%");
    card.style.setProperty("--shine", (.44 + (Math.abs(smooth.x) + Math.abs(smooth.y)) * .09).toFixed(2));
    if (Math.abs(target.x - smooth.x) + Math.abs(target.y - smooth.y) > .003) frame = requestAnimationFrame(paint);
    else frame = 0;
  }
  function tilt(x, y) {
    if (dragMode || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    target.x = clamp(x,-1,1); target.y = clamp(y,-1,1);
    if (!frame) frame = requestAnimationFrame(paint);
  }
  function inlineMarkup(value) {
    return escapeHtml(value).replace(/\*\*([^*]+)\*\*/g,"<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g,"<em>$1</em>").replace(/`([^`]+)`/g,"<code>$1</code>");
  }
  function backMarkup(value) {
    return String(value || "").split("\n").map(function (line) {
      var text = line.trim(); if (!text) return '<div class="cc-card__space"></div>';
      if (/^#{1,2} /.test(text)) return '<h3>' + inlineMarkup(text.replace(/^#{1,2} /,"")) + '</h3>';
      if (/^[-*] /.test(text)) return '<p class="cc-card__list">' + inlineMarkup(text.slice(2)) + '</p>';
      if (/^> /.test(text)) return '<blockquote>' + inlineMarkup(text.slice(2)) + '</blockquote>';
      return '<p>' + inlineMarkup(text) + '</p>';
    }).join("");
  }

  function layerStyle(l, extra) {
    var tx = l.align === "center" ? "-50%" : (l.align === "right" ? "-100%" : "0");
    return 'left:' + l.x + '%;top:' + l.y + '%;font-size:' + l.size + 'px;color:' + escapeHtml(l.color) +
      ';text-align:' + (l.align || "left") + ';transform:translateX(' + tx + ')' + (extra || "");
  }

  function findLayerRef(key) {
    if (!key) return null;
    if (design.layers[key]) return { type: "builtin", key: key, obj: design.layers[key], label: layerLabels[key] || key };
    var t = design.texts.find(function (item) { return item.id === key; });
    if (t) return { type: "custom", key: key, obj: t, label: "Текст: " + (t.text.slice(0, 14) || "без текста") };
    return null;
  }

  function syncLayerBar() {
    var bar = $("ccLayerBar");
    var found = dragMode ? findLayerRef(activeLayerKey) : null;
    bar.hidden = !found;
    if (!found) return;
    $("ccLayerName").textContent = found.label;
    $("ccLayerSize").value = String(found.obj.size || 14);
    $("ccLayerColor").value = found.obj.color || "#ffffff";
    $("ccLayerAlign").value = found.obj.align || "left";
    $("ccLayerAlign").hidden = found.type === "custom";
    $("ccLayerHide").textContent = found.type === "custom" ? "Удалить" : "Скрыть";
  }

  function cardSerialLabel(card, compact) {
    var n = card.serial || 1;
    if (card.edition_size > 0) {
      return compact ? ("#" + n + " / " + card.edition_size) : ("№" + n + "/" + card.edition_size);
    }
    if (card.issue_until) {
      var dt = new Date(card.issue_until);
      return compact
        ? ("#" + n + " · до " + dt.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit" }))
        : ("№" + n + " · до " + dt.toLocaleDateString("ru-RU"));
    }
    return compact ? ("#" + n) : ("№" + n);
  }

  function cardMarkup(card) {
    var effect = ["prism","foil","cosmos","frost","none"].indexOf(card.effect) >= 0 ? card.effect : "prism";
    var color = /^#[0-9a-f]{6}$/i.test(card.accent || "") ? card.accent : "#a78bfa";
    var title = escapeHtml(card.title || "Новая карточка");
    var sub = escapeHtml(card.subtitle || "WYX Collectibles");
    var rarity = escapeHtml(rarityNames[card.rarity] || rarityNames.rare);
    var d = design;
    var fontCls = customFontFamily ? "" : (fontClasses[d.font] || "cc-font--system");
    var cardStyle = "--accent:" + color + (customFontFamily ? ";font-family:" + customFontFamily + ",sans-serif" : "");
    var image = card.artwork_url ? '<img class="cc-card__art" src="' + escapeHtml(card.artwork_url) + '" alt="">'
      : '<div class="cc-card__placeholder">✦</div>';
    var backImg = backArtworkUrl
      ? '<img class="cc-card__back-art" src="' + escapeHtml(backArtworkUrl) + '" alt=""><div class="cc-card__back-scrim"></div>'
      : '';
    var mask = holoMaskUrl(d.holo.pattern, d.holo.text);
    var holoEl = mask
      ? '<div class="cc-card__holo-custom" style="--holo-mask:' + mask.url + ';--holo-tile:' + mask.tile +
        ';--holo-color:' + escapeHtml(d.holo.color) + ';--holo-opacity:' + d.holo.intensity + '"></div>'
      : (card.holo_watermark ? '<div class="cc-card__holo-wyx"></div>' : '');

    var serialStr = cardSerialLabel(card, true);
    var serialBack = cardSerialLabel(card, false);
    var recipName = ($("ccRecipient").value.trim().replace(/^@/, "") || "username");

    var frontLayers = "";
    if (!hasLayerDesign) {
      frontLayers = '<div class="cc-card__content"><div class="cc-card__top"><span>WYX · ' + rarity + '</span><span>' + serialStr + '</span></div><div class="cc-card__title">' + title + '</div><div class="cc-card__subtitle">' + sub + '</div></div>';
    } else if (!d.layers.badge.hidden) {
      frontLayers += '<div class="cc-layer cc-layer--badge' + (activeLayerKey === "badge" ? " is-active" : "") + '" data-layer="badge" style="' + layerStyle(d.layers.badge) + '">WYX · ' + rarity + '</div>';
    }
    if (hasLayerDesign && !d.layers.serial.hidden) {
      frontLayers += '<div class="cc-layer cc-layer--serial' + (activeLayerKey === "serial" ? " is-active" : "") + '" data-layer="serial" style="' + layerStyle(d.layers.serial, ";text-transform:uppercase") + '">' + serialStr + '</div>';
    }
    if (hasLayerDesign && !d.layers.title.hidden) {
      frontLayers += '<div class="cc-layer cc-layer--title' + (activeLayerKey === "title" ? " is-active" : "") + '" data-layer="title" style="' + layerStyle(d.layers.title) + '">' + title + '</div>';
    }
    if (hasLayerDesign && !d.layers.subtitle.hidden) {
      frontLayers += '<div class="cc-layer cc-layer--subtitle' + (activeLayerKey === "subtitle" ? " is-active" : "") + '" data-layer="subtitle" style="' + layerStyle(d.layers.subtitle) + '">' + sub + '</div>';
    }
    if (hasLayerDesign && d.show_recipient && !d.layers.recipient.hidden) {
      frontLayers += '<div class="cc-layer cc-layer--recipient' + (activeLayerKey === "recipient" ? " is-active" : "") + '" data-layer="recipient" style="' + layerStyle(d.layers.recipient) + '">@' + escapeHtml(recipName) + '</div>';
    }
    var backCustomLayers = "";
    d.texts.forEach(function (t) {
      if (!t.text) return;
      var html = '<div class="cc-layer' + (activeLayerKey === t.id ? " is-active" : "") + '" data-layer="' + escapeHtml(t.id) +
        '" style="left:' + t.x + '%;top:' + t.y + '%;font-size:' + t.size + 'px;color:' + escapeHtml(t.color) + ';font-weight:' + t.weight + '">' +
        escapeHtml(t.text) + '</div>';
      if (t.side === "back") backCustomLayers += html;
      else frontLayers += html;
    });

    return '<div class="cc-card cc-card--' + effect + ' ' + fontCls +
      (d.hide_shade ? ' cc-card--noshade' : '') + (d.no_text_shadow ? ' cc-card--noshadow' : '') + (d.full_bleed ? ' cc-card--fullbleed' : '') +
      (d.fit_contain ? ' cc-card--contain' : '') +
      (flipped ? ' is-flipped' : '') + (dragMode ? ' cc-card--drag' : '') +
      '" style="' + cardStyle + '" role="button" tabindex="0" aria-label="Карточка ' + title + '">' +
      '<div class="cc-card__rotor"><div class="cc-card__face cc-card__face--front"><div class="cc-card__base"></div>' + image + '<div class="cc-card__foil"></div>' + holoEl + '<div class="cc-card__shade"></div>' +
      '<div class="cc-card__glint"></div>' + frontLayers + '</div>' +
      '<div class="cc-card__face cc-card__face--back">' + backImg + '<div class="cc-card__back-top"><b>WYX</b><span>' + escapeHtml(serialBack) +
      '</span></div><div class="cc-card__back-body"><h2>' + title + '</h2><div class="cc-card__markdown">' + backMarkup(card.back_content || card.description || "Коллекционная карточка WYX") +
      '</div>' + (card.note ? '<div class="cc-card__note"><span>За что выдано</span><p>' + escapeHtml(card.note) + '</p></div>' : '') +
      '</div><div class="cc-card__back-bottom">' + (card.creator ? '@' + escapeHtml(card.creator) : 'WYX') + ' · ' + rarity + '</div>' + backCustomLayers + '</div></div></div>';
  }

  function bindCardDrag(cardEl) {
    var dragging = null;
    cardEl.addEventListener("pointerdown", function (e) {
      if (!dragMode) return;
      var layerEl = e.target.closest(".cc-layer[data-layer]");
      if (!layerEl) return;
      e.preventDefault(); e.stopPropagation();
      var key = layerEl.getAttribute("data-layer");
      var ref = findLayerRef(key);
      if (!ref) return;
      activeLayerKey = key;
      cardEl.querySelectorAll(".cc-layer.is-active").forEach(function (n) { n.classList.remove("is-active"); });
      layerEl.classList.add("is-active");
      syncLayerBar();
      var rect = cardEl.getBoundingClientRect();
      dragging = { el: layerEl, ref: ref, startX: e.clientX, startY: e.clientY, origX: ref.obj.x, origY: ref.obj.y, w: rect.width, h: rect.height };
      layerEl.setPointerCapture(e.pointerId);
    });
    cardEl.addEventListener("pointermove", function (e) {
      if (dragging) {
        var dxPct = ((e.clientX - dragging.startX) / dragging.w) * 100;
        var dyPct = ((e.clientY - dragging.startY) / dragging.h) * 100;
        dragging.ref.obj.x = Math.round(clamp(dragging.origX + dxPct, 2, 96) * 10) / 10;
        dragging.ref.obj.y = Math.round(clamp(dragging.origY + dyPct, 2, 95) * 10) / 10;
        dragging.el.style.left = dragging.ref.obj.x + "%";
        dragging.el.style.top = dragging.ref.obj.y + "%";
        return;
      }
      if (dragMode || sensorOn || (e.pointerType !== "mouse" && e.pointerType !== "pen")) return;
      var r = cardEl.getBoundingClientRect();
      tilt(((e.clientX - r.left) / r.width - .5) * 2, ((e.clientY - r.top) / r.height - .5) * 2);
    });
    var endDrag = function () { dragging = null; };
    cardEl.addEventListener("pointerup", endDrag);
    cardEl.addEventListener("pointercancel", endDrag);
    cardEl.addEventListener("click", function () {
      if (dragMode) return;
      flipped = !flipped;
      cardEl.classList.toggle("is-flipped", flipped);
      enableMotion();
    });
    cardEl.addEventListener("keydown", function (e) {
      if (!dragMode && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); cardEl.click(); }
    });
    cardEl.addEventListener("pointerleave", function () { if (!sensorOn && !dragMode) tilt(0, 0); });
  }

  function renderPreview() {
    var data = formData(); data.artwork_url = artworkUrl;
    data.serial = selected && selected.issued_count ? selected.issued_count : null;
    data.holo_watermark = selected ? !!selected.holo_watermark : false;
    data.issue_until = selected ? selected.issue_until : null;
    data.creator = selected ? selected.creator : null;
    if (selected && selected.edition_size === 0) data.edition_size = 0;
    $("ccHoloTextWrap").style.display = data.design.holo.pattern === "text" ? "" : "none";
    $("ccHoloExtra").style.display = data.design.holo.pattern === "none" ? "none" : "";
    $("ccHoloIntWrap").style.display = data.design.holo.pattern === "none" ? "none" : "";
    $("ccHoloIntVal").textContent = Math.round(data.design.holo.intensity * 100) + "%";
    $("ccPreview").innerHTML = cardMarkup(data);
    var card = $("ccPreview").querySelector(".cc-card");
    if (card) bindCardDrag(card);
    syncLayerBar();
  }

  function renderTextsList() {
    var box = $("ccTextsList");
    box.innerHTML = "";
    var fixed = !!(selected && selected.issued_count);
    design.texts.forEach(function (t, idx) {
      var row = document.createElement("div");
      row.className = "cc-text-row";
      row.innerHTML = '<input type="text" maxlength="80" value="' + escapeHtml(t.text) + '" placeholder="Надпись">' +
        '<select title="Сторона"><option value="front"' + (t.side === "front" ? " selected" : "") + '>Лицо</option><option value="back"' + (t.side === "back" ? " selected" : "") + '>Оборот</option></select>' +
        '<input type="number" min="8" max="42" value="' + t.size + '" title="Размер px">' +
        '<input type="color" value="' + escapeHtml(t.color) + '" title="Цвет">' +
        '<button type="button" class="btn sm danger" title="Удалить">✕</button>';
      var inputs = row.children;
      for (var i = 0; i < inputs.length; i++) inputs[i].disabled = fixed;
      inputs[0].addEventListener("input", function () { t.text = this.value; renderPreview(); });
      inputs[1].addEventListener("change", function () { t.side = this.value; renderPreview(); });
      inputs[2].addEventListener("input", function () { t.size = clamp(Number(this.value) || 14, 8, 42); renderPreview(); });
      inputs[3].addEventListener("input", function () { t.color = this.value; renderPreview(); });
      inputs[4].addEventListener("click", function () { design.texts.splice(idx, 1); if (activeLayerKey === t.id) activeLayerKey = null; renderTextsList(); renderPreview(); });
      box.appendChild(row);
    });
  }

  function renderGallery() {
    $("ccCount").textContent = series.length;
    var gallery = $("ccGallery"); gallery.innerHTML = "";
    if (!series.length) { gallery.innerHTML = '<div class="cc-gallery-empty">Пока нет серий. Создайте первую карточку выше.</div>'; return; }
    series.forEach(function (item) {
      var button = document.createElement("button"); button.type = "button";
      button.className = "cc-gallery-item" + (selected && selected.id === item.id ? " on" : "");
      var autoBadge = item.auto === "expedition" ? " · 🎒 Походы" : (item.auto === "premium" ? " · 👑 Premium" : (item.auto === "all" ? " · 🌐 Всем" : ""));
      button.innerHTML = '<img src="' + escapeHtml(item.artwork_url) + '" alt=""><span><b>' + escapeHtml(item.title) +
        '</b><small>' + item.issued_count + (item.edition_size ? ' / ' + item.edition_size : '') + ' выдано' + autoBadge + '</small></span>';
      button.addEventListener("click", function () { select(item); window.scrollTo({top:0,behavior:"smooth"}); });
      gallery.appendChild(button);
    });
  }

  function select(item) {
    selected = item || null;
    artworkRef = item ? item.artwork_ref : "";
    artworkUrl = item ? item.artwork_url : "";
    backArtworkRef = item ? (item.back_artwork_ref || "") : "";
    backArtworkUrl = item ? (item.back_artwork_url || "") : "";
    fontRef = item ? (item.font_ref || "") : "";
    fontUrl = item ? (item.font_url || "") : "";
    if (previewObjectUrl) { URL.revokeObjectURL(previewObjectUrl); previewObjectUrl = ""; }
    if (backPreviewObjectUrl) { URL.revokeObjectURL(backPreviewObjectUrl); backPreviewObjectUrl = ""; }
    design = mergeDesign(item && item.design);
    hasLayerDesign = !item || !!(item.design && item.design.layers && Object.keys(item.design.layers).length);
    activeLayerKey = null;
    $("ccTitle").value = item ? item.title : "";
    $("ccSubtitle").value = item ? item.subtitle : "";
    $("ccDescription").value = item ? item.description : "";
    $("ccBackContent").value = item ? (item.back_content || "") : "";
    $("ccNote").value = "";
    $("ccEffect").value = item ? item.effect : "prism";
    $("ccRarity").value = item ? item.rarity : "rare";
    $("ccAccent").value = item ? item.accent : "#a78bfa";
    $("ccEdition").value = item ? item.edition_size : 25;
    if ($("ccAuto")) $("ccAuto").value = item && item.auto ? item.auto : "manual";
    $("ccFont").value = design.font;
    syncVisBoxes();
    $("ccHoloPattern").value = design.holo.pattern;
    $("ccHoloText").value = design.holo.text;
    $("ccHoloColor").value = design.holo.color;
    $("ccHoloIntensity").value = String(design.holo.intensity);
    $("ccArtwork").value = ""; $("ccBackArtwork").value = ""; $("ccCustomFont").value = "";
    $("ccArtworkName").textContent = item ? "Изображение загружено" : "Вертикальная картинка, от 200 × 280 px.";
    $("ccBackArtClear").hidden = !backArtworkUrl;
    $("ccFontClear").hidden = !fontUrl;
    $("ccFontName").textContent = fontUrl ? "Свой шрифт загружен" : "Перетащите файл шрифта или нажмите";
    var fixed = !!(item && item.issued_count && !item.can_manage_issued);
    ["ccTitle","ccSubtitle","ccDescription","ccBackContent","ccEffect","ccRarity","ccAccent","ccEdition","ccAuto","ccArtwork","ccBackArtwork",
      "ccFont","ccCustomFont","ccVisBadge","ccVisTitle","ccVisSubtitle","ccVisSerial","ccShowRecipient","ccHideShade","ccNoTextShadow","ccFullBleed","ccFitContain",
      "ccHoloPattern","ccHoloText","ccHoloColor","ccHoloIntensity","ccAddText","ccSave","ccDelete"].forEach(function (id) {
      if ($(id)) $(id).disabled = fixed;
    });
    $("ccBackArtClear").disabled = fixed;
    $("ccFontClear").disabled = fixed;
    $("ccEditorTitle").textContent = item ? (fixed ? "Серия выпущена" : "Редактировать серию") : "Новая серия";
    $("ccSave").hidden = false;
    $("ccSave").textContent = item ? "Сохранить" : "Создать серию";
    $("ccSave").title = fixed ? "После первой выдачи серия не меняется" : "Сохранить изменения";
    $("ccDelete").hidden = !item;
    $("ccDelete").title = fixed ? "Выданную серию нельзя удалить" : "Удалить серию";
    $("ccIssueBox").hidden = !item;
    $("ccIssueInfo").textContent = item ? "Выдано " + item.issued_count + (item.edition_size ? " из " + item.edition_size : "") + ". Каждый экземпляр получает свой номер." : "";
    $("ccIssue").disabled = !!(item && item.edition_size && item.issued_count >= item.edition_size);
    clearNotice("ccResult"); clearNotice("ccIssueResult");
    renderTextsList();
    loadCustomFont(fontUrl).then(renderPreview);
    renderGallery();
  }

  function errMsg(res, fallback) {
    var msg = (res && res.data && (res.data.error || res.data.detail)) || "";
    return msg || (fallback + (res && res.status ? " (HTTP " + res.status + ")" : ""));
  }

  function reload(keepId) {
    return authJson("/api/collectibles/series/", "GET").then(function (res) {
      if (!res.ok) throw new Error(errMsg(res, "Не удалось загрузить серии"));
      series = res.data.series || [];
      if (keepId) select(series.find(function (s) { return s.id === keepId; }) || null);
      else renderGallery();
    }).catch(function (error) { notify("ccResult", error.message || "Сеть недоступна", true); });
  }

  function handleArtworkFile(file, isBack) {
    if (!file) return;
    var url = URL.createObjectURL(file);
    if (isBack) {
      if (backPreviewObjectUrl) URL.revokeObjectURL(backPreviewObjectUrl);
      backPreviewObjectUrl = url; backArtworkUrl = url; backArtworkRef = "";
      $("ccBackArtClear").hidden = false;
      flipped = true;
    } else {
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = url; artworkUrl = url; artworkRef = "";
      $("ccArtworkName").textContent = "Загружаю " + file.name + "…";
      flipped = false;
    }
    renderPreview();
    var fd = new FormData(); fd.append("file", file);
    authUpload("/api/collectibles/artwork/", fd).then(function (res) {
      if (!res.ok) throw new Error(errMsg(res, "Не удалось загрузить картинку"));
      if (isBack) { backArtworkRef = res.data.artwork_ref; backArtworkUrl = res.data.artwork_url; }
      else { artworkRef = res.data.artwork_ref; artworkUrl = res.data.artwork_url; $("ccArtworkName").textContent = "Загружено: " + file.name; }
      renderPreview();
    }).catch(function (error) {
      if (isBack) { backArtworkRef = ""; backArtworkUrl = ""; $("ccBackArtClear").hidden = true; }
      else { artworkRef = ""; $("ccArtworkName").textContent = "Загрузка не удалась"; }
      notify("ccResult", error.message || "Ошибка загрузки", true);
    });
  }

  function handleFontFile(file) {
    if (!file) return;
    $("ccFontName").textContent = "Загружаю " + file.name + "…";
    var fd = new FormData(); fd.append("file", file);
    authUpload("/api/collectibles/font/", fd).then(function (res) {
      if (!res.ok) throw new Error(errMsg(res, "Не удалось загрузить шрифт"));
      fontRef = res.data.font_ref; fontUrl = res.data.font_url;
      $("ccFontName").textContent = "Шрифт: " + file.name;
      $("ccFontClear").hidden = false;
      return loadCustomFont(fontUrl).then(renderPreview);
    }).catch(function (error) {
      fontRef = ""; fontUrl = ""; customFontFamily = "";
      $("ccFontName").textContent = "Не удалось загрузить шрифт";
      notify("ccResult", error.message || "Ошибка загрузки шрифта", true);
    });
  }

  function setupDropzone(el, inputEl, onFile) {
    el.addEventListener("dragover", function (e) { e.preventDefault(); if (!inputEl.disabled) el.classList.add("is-drag"); });
    el.addEventListener("dragleave", function () { el.classList.remove("is-drag"); });
    el.addEventListener("drop", function (e) {
      e.preventDefault(); el.classList.remove("is-drag");
      if (inputEl.disabled) return;
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) onFile(file);
    });
    inputEl.addEventListener("change", function () {
      var file = this.files && this.files[0];
      if (file) onFile(file);
    });
  }

  function onOrientation(event) {
    if (!sensorOn || dragMode || $("cardsView").hidden || event.beta == null || event.gamma == null) return;
    if (!sensorOrigin) sensorOrigin = {beta:event.beta,gamma:event.gamma};
    tilt((event.gamma - sensorOrigin.gamma) / 45, (event.beta - sensorOrigin.beta) / 45);
  }
  function enableMotion() {
    if (sensorOn || sensorAsked || !("DeviceOrientationEvent" in window)) return;
    sensorAsked = true;
    var Orientation = window.DeviceOrientationEvent;
    var permission = Orientation && Orientation.requestPermission;
    Promise.resolve(permission ? permission.call(Orientation) : "granted").then(function (status) {
      if (status !== "granted") return;
      sensorOn = true; sensorOrigin = null;
    }).catch(function () { sensorAsked = false; });
  }

  function init(helpers) {
    authJson = helpers.authJson; authUpload = helpers.authUpload;
    ["ccTitle","ccSubtitle","ccDescription","ccBackContent","ccNote","ccEffect","ccRarity","ccAccent","ccEdition",
      "ccFont","ccVisBadge","ccVisTitle","ccVisSubtitle","ccVisSerial","ccShowRecipient","ccHideShade","ccNoTextShadow","ccFullBleed","ccFitContain",
      "ccHoloPattern","ccHoloText","ccHoloColor","ccHoloIntensity","ccRecipient"].forEach(function (id) {
      var enableLayers = ["ccVisBadge","ccVisTitle","ccVisSubtitle","ccVisSerial","ccShowRecipient"].indexOf(id) >= 0;
      var onEdit = function () { if (enableLayers) hasLayerDesign = true; renderPreview(); };
      $(id).addEventListener("input", onEdit);
      $(id).addEventListener("change", onEdit);
    });
    $("ccDragMode").addEventListener("click", function () {
      dragMode = !dragMode;
      this.classList.toggle("on", dragMode);
      this.textContent = dragMode ? "Готово (3D-просмотр)" : "Перетаскивать слои";
      if (dragMode) { hasLayerDesign = true; target = {x:0,y:0}; smooth = {x:0,y:0}; }
      renderPreview();
    });
    $("ccFlipBtn").addEventListener("click", function () {
      flipped = !flipped;
      var card = $("ccPreview").querySelector(".cc-card");
      if (card) card.classList.toggle("is-flipped", flipped);
    });
    $("ccResetPos").addEventListener("click", function () {
      hasLayerDesign = true;
      design.layers = defaultDesign().layers;
      syncVisBoxes();
      activeLayerKey = null;
      renderPreview();
    });
    $("ccLayerSize").addEventListener("input", function () {
      var ref = findLayerRef(activeLayerKey);
      if (!ref) return;
      ref.obj.size = Number(this.value);
      if (ref.type === "custom") renderTextsList();
      renderPreview();
    });
    $("ccLayerColor").addEventListener("input", function () {
      var ref = findLayerRef(activeLayerKey);
      if (!ref) return;
      ref.obj.color = this.value;
      if (ref.type === "custom") renderTextsList();
      renderPreview();
    });
    $("ccLayerAlign").addEventListener("change", function () {
      var ref = findLayerRef(activeLayerKey);
      if (!ref || ref.type === "custom") return;
      ref.obj.align = this.value;
      renderPreview();
    });
    $("ccLayerHide").addEventListener("click", function () {
      var ref = findLayerRef(activeLayerKey);
      if (!ref) return;
      if (ref.type === "custom") {
        var idx = design.texts.findIndex(function (item) { return item.id === ref.key; });
        if (idx >= 0) design.texts.splice(idx, 1);
        renderTextsList();
      } else if (ref.key === "recipient") {
        design.show_recipient = false;
      } else {
        ref.obj.hidden = true;
      }
      activeLayerKey = null;
      syncVisBoxes();
      renderPreview();
    });
    $("ccAddText").addEventListener("click", function () {
      if (design.texts.length >= 8) { notify("ccResult", "Максимум 8 дополнительных надписей", true); return; }
      var item = { id: "t" + Date.now().toString(36), side: flipped ? "back" : "front", text: "Новый текст", x: 50, y: 45, size: 14, color: "#ffffff", weight: 700 };
      design.texts.push(item);
      activeLayerKey = item.id;
      if (!dragMode) $("ccDragMode").click();
      renderTextsList(); renderPreview();
    });
    $("ccBackArtClear").addEventListener("click", function () {
      backArtworkRef = ""; backArtworkUrl = ""; $("ccBackArtwork").value = "";
      this.hidden = true; renderPreview();
    });
    $("ccFontClear").addEventListener("click", function () {
      fontRef = ""; fontUrl = ""; customFontFamily = ""; $("ccCustomFont").value = "";
      $("ccFontName").textContent = "Перетащите файл шрифта или нажмите";
      this.hidden = true; renderPreview();
    });
    $("ccNew").addEventListener("click", function () { select(null); });
    setupDropzone($("ccArtDrop"), $("ccArtwork"), function (f) { handleArtworkFile(f, false); });
    setupDropzone($("ccBackArtDrop"), $("ccBackArtwork"), function (f) { handleArtworkFile(f, true); });
    setupDropzone($("ccFontDrop"), $("ccCustomFont"), handleFontFile);
    $("ccSave").addEventListener("click", function () {
      var data = formData(), button = this;
      if (!data.artwork_ref) { notify("ccResult", "Сначала загрузите лицевое изображение", true); return; }
      button.disabled = true;
      authJson(selected ? "/api/collectibles/series/" + selected.id + "/" : "/api/collectibles/series/", selected ? "PATCH" : "POST", data)
        .then(function (res) {
          if (!res.ok) throw new Error(errMsg(res, "Не удалось сохранить"));
          return reload(res.data.id).then(function () { notify("ccResult", "Серия сохранена. Теперь можно выдать экземпляр.", false); });
        }).catch(function (error) { notify("ccResult", error.message || "Сеть недоступна", true); })
        .finally(function () { button.disabled = false; });
    });
    $("ccDelete").addEventListener("click", function () {
      if (!selected || !confirm("Удалить серию «" + selected.title + "»?")) return;
      authJson("/api/collectibles/series/" + selected.id + "/", "DELETE").then(function (res) {
        if (!res.ok) throw new Error(errMsg(res, "Не удалось удалить серию"));
        select(null); return reload();
      }).catch(function (error) { notify("ccResult", error.message || "Сеть недоступна", true); });
    });
    $("ccIssue").addEventListener("click", function () {
      if (!selected) return;
      var name = $("ccRecipient").value.trim().replace(/^@/, "");
      if (!name) { notify("ccIssueResult", "Введите ник получателя", true); return; }
      var button = this; button.disabled = true;
      authJson("/api/collectibles/series/" + selected.id + "/issue/", "POST", {username:name,note:$("ccNote").value.trim()}).then(function (res) {
        if (!res.ok) throw new Error(errMsg(res, "Не удалось выдать карточку"));
        var pk = selected.id, serial = res.data.serial;
        $("ccRecipient").value = ""; $("ccNote").value = "";
        return reload(pk).then(function () { notify("ccIssueResult", "Экземпляр №" + serial + " выдан пользователю @" + name, false); });
      }).catch(function (error) { notify("ccIssueResult", error.message || "Сеть недоступна", true); })
        .finally(function () { button.disabled = false; });
    });
    if ("DeviceOrientationEvent" in window && !window.DeviceOrientationEvent.requestPermission) enableMotion();
    window.addEventListener("deviceorientation", onOrientation);
    window.addEventListener("orientationchange", function () { sensorOrigin = null; });
    syncVisBoxes(); renderTextsList(); renderPreview();
  }
  function open() { reload(selected && selected.id); }
  window.StudioCards = {init:init, open:open};
})();
