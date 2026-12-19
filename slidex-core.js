/* SlideX pure helpers: crop, export, playlists, locate-folder, framing.
   Loaded as a classic script (window.SlideXCore). Unit tests eval this file. */
(function (root) {
  'use strict';

  var CROP_VERSION = 1;
  var PLAYLIST_SSP_VERSION = 1;
  var ASPECTS = { free: null, '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1, '9:16': 9 / 16 };
  var CLR_DEF = { b: 100, c: 100, s: 100, h: 0, hl: 0, sh: 0, g: 100, shp: 100 };

  function orientedSize(rawW, rawH, orientation) {
    var o = orientation | 0;
    if (o >= 5 && o <= 8) return { w: rawH, h: rawW };
    return { w: rawW, h: rawH };
  }

  function clamp01Crop(crop) {
    var w = Math.max(0.02, Math.min(1, crop.w));
    var h = Math.max(0.02, Math.min(1, crop.h));
    var x = Math.max(0, Math.min(1 - w, crop.x));
    var y = Math.max(0, Math.min(1 - h, crop.y));
    var aspect = Object.prototype.hasOwnProperty.call(ASPECTS, crop.aspect) ? crop.aspect : 'free';
    return { x: x, y: y, w: w, h: h, aspect: aspect };
  }

  function normalizeCrop(crop) {
    if (!crop || typeof crop !== 'object') return null;
    var x = Number(crop.x), y = Number(crop.y), w = Number(crop.w), h = Number(crop.h);
    if (![x, y, w, h].every(function (n) { return Number.isFinite(n); })) return null;
    if (w <= 0 || h <= 0) return null;
    return clamp01Crop({ x: x, y: y, w: w, h: h, aspect: crop.aspect || 'free' });
  }

  function isActiveCrop(crop) {
    var c = normalizeCrop(crop);
    if (!c) return false;
    return c.x > 0.001 || c.y > 0.001 || c.w < 0.999 || c.h < 0.999;
  }

  function applyAspect(crop, aspectKey, dispW, dispH) {
    var ratio = ASPECTS[aspectKey];
    var base = crop && Number.isFinite(Number(crop.x)) ? crop : { x: 0, y: 0, w: 1, h: 1 };
    if (!ratio || !(dispW > 0) || !(dispH > 0)) {
      var plain = normalizeCrop(base) || { x: 0, y: 0, w: 1, h: 1, aspect: 'free' };
      plain.aspect = aspectKey && Object.prototype.hasOwnProperty.call(ASPECTS, aspectKey) ? aspectKey : 'free';
      return plain;
    }
    var fracRatio = ratio * (dispH / dispW);
    var bw = Number(base.w); if (!Number.isFinite(bw) || bw <= 0) bw = 1;
    var bh = Number(base.h); if (!Number.isFinite(bh) || bh <= 0) bh = 1;
    var bx = Number(base.x); if (!Number.isFinite(bx)) bx = 0;
    var by = Number(base.y); if (!Number.isFinite(by)) by = 0;
    var cx = bx + bw / 2;
    var cy = by + bh / 2;
    var w = bw;
    var h = w / fracRatio;
    if (h > 1) { h = 1; w = h * fracRatio; }
    if (w > 1) { w = 1; h = w / fracRatio; }
    if (h > 1) { h = 1; w = Math.min(1, h * fracRatio); }
    return clamp01Crop({ x: cx - w / 2, y: cy - h / 2, w: w, h: h, aspect: aspectKey });
  }

  function mapDisplayedPointToRaw(dx, dy, rawW, rawH, orientation) {
    switch (orientation | 0) {
      case 2: return { x: rawW - dx, y: dy };
      case 3: return { x: rawW - dx, y: rawH - dy };
      case 4: return { x: dx, y: rawH - dy };
      case 5: return { x: dy, y: dx };
      case 6: return { x: dy, y: rawH - dx };
      case 7: return { x: rawW - dy, y: rawH - dx };
      case 8: return { x: rawW - dy, y: dx };
      default: return { x: dx, y: dy };
    }
  }

  function displayedRectToRaw(dx, dy, dw, dh, rawW, rawH, orientation) {
    var pts = [
      mapDisplayedPointToRaw(dx, dy, rawW, rawH, orientation),
      mapDisplayedPointToRaw(dx + dw, dy, rawW, rawH, orientation),
      mapDisplayedPointToRaw(dx, dy + dh, rawW, rawH, orientation),
      mapDisplayedPointToRaw(dx + dw, dy + dh, rawW, rawH, orientation)
    ];
    var minX = Math.min(pts[0].x, pts[1].x, pts[2].x, pts[3].x);
    var maxX = Math.max(pts[0].x, pts[1].x, pts[2].x, pts[3].x);
    var minY = Math.min(pts[0].y, pts[1].y, pts[2].y, pts[3].y);
    var maxY = Math.max(pts[0].y, pts[1].y, pts[2].y, pts[3].y);
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  function exportSourceRect(rawW, rawH, orientation, crop) {
    var d = orientedSize(rawW, rawH, orientation || 1);
    var c = isActiveCrop(crop) ? normalizeCrop(crop) : { x: 0, y: 0, w: 1, h: 1 };
    var dx = c.x * d.w, dy = c.y * d.h, dw = c.w * d.w, dh = c.h * d.h;
    var raw = displayedRectToRaw(dx, dy, dw, dh, rawW, rawH, orientation || 1);
    var sx = Math.max(0, Math.min(rawW - 1, raw.x));
    var sy = Math.max(0, Math.min(rawH - 1, raw.y));
    var sw = Math.max(1, Math.min(rawW - sx, raw.w));
    var sh = Math.max(1, Math.min(rawH - sy, raw.h));
    return {
      sx: sx, sy: sy, sw: sw, sh: sh,
      outW: Math.max(1, Math.round(dw)),
      outH: Math.max(1, Math.round(dh)),
      displayedW: d.w,
      displayedH: d.h
    };
  }

  function exportPixelSize(rawW, rawH, orientation, crop) {
    var r = exportSourceRect(rawW, rawH, orientation, crop);
    return { width: r.outW, height: r.outH };
  }

  function displayedCropPixels(rawW, rawH, orientation, crop) {
    var d = orientedSize(rawW, rawH, orientation || 1);
    var c = isActiveCrop(crop) ? normalizeCrop(crop) : { x: 0, y: 0, w: 1, h: 1 };
    return { x: c.x * d.w, y: c.y * d.h, w: c.w * d.w, h: c.h * d.h, displayedW: d.w, displayedH: d.h };
  }

  function extOf(name) {
    var n = String(name || '');
    var i = n.lastIndexOf('.');
    return i >= 0 ? n.slice(i + 1).toLowerCase() : '';
  }

  function exportFormatForSource(name, mime) {
    var ext = extOf(name);
    var m = String(mime || '').toLowerCase();
    if (ext === 'png' || m === 'image/png') return { ext: 'png', mime: 'image/png' };
    return { ext: 'jpg', mime: 'image/jpeg', quality: 0.95 };
  }

  function cropDownloadName(originalName, formatExt) {
    var base = String(originalName || 'image').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'image';
    base = base.replace(/\.[^.]+$/, '') || 'image';
    return base + '_crop.' + (formatExt || 'jpg');
  }

  function uniqueExportName(desired, existingNames) {
    var taken = Object.create(null);
    (existingNames || []).forEach(function (n) { taken[String(n).toLowerCase()] = true; });
    if (!taken[String(desired).toLowerCase()]) return desired;
    var m = String(desired).match(/^(.*?)(\.[^.]+)$/);
    var stem = m ? m[1] : String(desired);
    var ext = m ? m[2] : '';
    var base = stem.replace(/ \((\d+)\)$/, '');
    for (var n = 2; n < 10000; n++) {
      var candidate = base + ' (' + n + ')' + ext;
      if (!taken[candidate.toLowerCase()]) return candidate;
    }
    return desired;
  }

  function sidecarFileName(mediaFileName) {
    return String(mediaFileName || 'media') + '.sspcrop.json';
  }

  function samePath(a, b) {
    if (!a || !b) return false;
    return toWindows(String(a)).toLowerCase() === toWindows(String(b)).toLowerCase();
  }

  function isDefaultGrade(clr) {
    if (!clr) return true;
    var keys = Object.keys(CLR_DEF);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (clr[k] == null) continue;
      if (Number(clr[k]) !== CLR_DEF[k]) return false;
    }
    return true;
  }

  function cropSidecarDocument(item, crop) {
    return {
      sspCropVersion: CROP_VERSION,
      app: 'SlideX',
      savedAt: new Date().toISOString(),
      source: {
        name: item && item.name || null,
        path: item && item.path || null,
        type: item && item.type || null,
        id: item && item.id || null
      },
      crop: normalizeCrop(crop)
    };
  }

  function parseCropSidecar(text) {
    var data;
    try { data = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return null; }
    if (!data || data.sspCropVersion !== CROP_VERSION || !data.crop) return null;
    return normalizeCrop(data.crop);
  }

  /* Future Cast media server: stills can be cropped on the fly from these fractions.
     Videos cannot be cropped on the TV. */
  function castMediaHook(item) {
    if (!item) return { kind: 'none' };
    var crop = isActiveCrop(item.crop) ? normalizeCrop(item.crop) : null;
    if (item.type === 'video') {
      return {
        kind: 'video',
        path: item.path || null,
        crop: crop,
        cropOnTv: false,
        message: crop ? "Cropped videos can't be cropped on the TV." : null
      };
    }
    return { kind: 'still', path: item.path || null, crop: crop, cropOnTv: true };
  }

  function containRect(vpW, vpH, contentW, contentH) {
    var vw = Math.max(0, vpW), vh = Math.max(0, vpH);
    var cw = Math.max(1, contentW), ch = Math.max(1, contentH);
    var s = Math.min(vw / cw, vh / ch);
    if (!Number.isFinite(s) || s <= 0) s = 1;
    var w = cw * s, h = ch * s;
    return { x: (vw - w) / 2, y: (vh - h) / 2, w: w, h: h };
  }

  function quarterTurn(rotation) {
    var rot = ((Number(rotation) || 0) % 360 + 360) % 360;
    return rot === 90 || rot === 270;
  }

  /* Pane size for each layout. single is the full stage; the others split it. */
  function layoutViewport(layout, stageW, stageH) {
    var sw = stageW > 0 ? stageW : 0;
    var sh = stageH > 0 ? stageH : 0;
    if (layout === 'hmax3') return { w: sw / 3, h: sh };
    if (layout === 'vmax') return { w: sw, h: sh / 2 };
    if (layout === 'vmax3') return { w: sw, h: sh / 3 };
    return { w: sw, h: sh };
  }

  /*
   * At 90/270 the fitted image's width and height swap against the viewport
   * before the pan limits are applied. Mirrors do not swap.
   */
  function clampLimitAxes(fittedW, fittedH, vpW, vpH, rotation) {
    if (quarterTurn(rotation)) return { w: fittedW, h: fittedH, limW: vpH, limH: vpW };
    return { w: fittedW, h: fittedH, limW: vpW, limH: vpH };
  }

  function clampView(view, vpW, vpH, contentW, contentH, rotation) {
    var zoom = Number(view && view.zoom);
    if (!Number.isFinite(zoom) || zoom < 1) zoom = 1;
    if (zoom > 10) zoom = 10;
    var base = containRect(vpW, vpH, contentW, contentH);
    var fittedW = base.w * zoom;
    var fittedH = base.h * zoom;
    var axes = clampLimitAxes(fittedW, fittedH, vpW, vpH, rotation);
    var panX = Number(view && view.panX); if (!Number.isFinite(panX)) panX = 0;
    var panY = Number(view && view.panY); if (!Number.isFinite(panY)) panY = 0;
    var maxX = Math.max(0, (axes.w - axes.limW) / 2);
    var maxY = Math.max(0, (axes.h - axes.limH) / 2);
    if (panX > maxX) panX = maxX;
    if (panX < -maxX) panX = -maxX;
    if (panY > maxY) panY = maxY;
    if (panY < -maxY) panY = -maxY;
    return { zoom: zoom, panX: panX, panY: panY };
  }

  /* One clamp entry for every layout. flipH/flipV do not change the limits. */
  function clampOrientedView(view, vpW, vpH, contentW, contentH, orient) {
    var o = orient || {};
    return clampView(view, vpW, vpH, contentW, contentH, o.rotation || 0);
  }

  function placedRect(view, vpW, vpH, contentW, contentH, rotation) {
    var c = clampView(view, vpW, vpH, contentW, contentH, rotation);
    var base = containRect(vpW, vpH, contentW, contentH);
    var w = base.w * c.zoom;
    var h = base.h * c.zoom;
    return {
      x: (vpW - w) / 2 + c.panX,
      y: (vpH - h) / 2 + c.panY,
      w: w, h: h, zoom: c.zoom, panX: c.panX, panY: c.panY, base: base
    };
  }

  function zoomToward(view, factor, pointerX, pointerY, vpW, vpH, contentW, contentH, rotation) {
    var cur = clampView(view, vpW, vpH, contentW, contentH, rotation);
    var rect = placedRect(cur, vpW, vpH, contentW, contentH, rotation);
    var zoom = cur.zoom * (Number(factor) > 0 ? Number(factor) : 1);
    if (!Number.isFinite(zoom)) zoom = cur.zoom;
    var nextUnclamped = { zoom: zoom, panX: 0, panY: 0 };
    if (!(rect.w > 0) || !(rect.h > 0)) return clampView(nextUnclamped, vpW, vpH, contentW, contentH, rotation);
    var relX = (pointerX - rect.x) / rect.w;
    var relY = (pointerY - rect.y) / rect.h;
    var base = containRect(vpW, vpH, contentW, contentH);
    var clampedZoom = clampView({ zoom: zoom, panX: 0, panY: 0 }, vpW, vpH, contentW, contentH, rotation).zoom;
    var nw = base.w * clampedZoom;
    var nh = base.h * clampedZoom;
    var newX = pointerX - relX * nw;
    var newY = pointerY - relY * nh;
    return clampView({
      zoom: clampedZoom,
      panX: newX - (vpW - nw) / 2,
      panY: newY - (vpH - nh) / 2
    }, vpW, vpH, contentW, contentH, rotation);
  }

  function wholeImageEndpoints(preset, zoomInt, panInt) {
    var zInt = Number.isFinite(zoomInt) ? zoomInt : 1;
    var pInt = Number.isFinite(panInt) ? panInt : 1;
    function z(s) { return 1 + ((s || 1) - 1) * zInt; }
    var from = { s: z(preset.fs), x: (preset.fx || 0) * pInt, y: (preset.fy || 0) * pInt };
    var to = { s: z(preset.ts), x: (preset.tx || 0) * pInt, y: (preset.ty || 0) * pInt };
    if (from.s <= to.s) {
      return { from: { s: 1, x: 0, y: 0 }, to: { s: Math.max(1, to.s), x: to.x, y: to.y } };
    }
    return { from: { s: Math.max(1, from.s), x: from.x, y: from.y }, to: { s: 1, x: 0, y: 0 } };
  }

  function toWindows(p) {
    var s = String(p || '');
    if (s.startsWith('//')) return '\\\\' + s.slice(2).replace(/\//g, '\\');
    if (s.startsWith('\\\\')) return '\\\\' + s.slice(2).replace(/\//g, '\\');
    return s.replace(/\//g, '\\');
  }

  function rewritePathPrefix(filePath, oldPrefix, newPrefix, opts) {
    if (!filePath || oldPrefix == null || newPrefix == null || oldPrefix === '') return null;
    var ci = !!(opts && opts.caseInsensitive);
    var file = toWindows(filePath);
    var oldP = toWindows(oldPrefix).replace(/\\+$/, '');
    var neu = toWindows(newPrefix).replace(/\\+$/, '');
    if (!oldP) return null;
    var fileCmp = ci ? file.toLowerCase() : file;
    var oldCmp = ci ? oldP.toLowerCase() : oldP;
    var rest;
    if (fileCmp === oldCmp) rest = '';
    else if (fileCmp.startsWith(oldCmp + '\\')) rest = file.slice(oldP.length + 1);
    else return null;
    var joined = rest ? (neu + '\\' + rest) : neu;
    if (String(newPrefix).indexOf('/') !== -1 && String(newPrefix).indexOf('\\') === -1) {
      return joined.replace(/\\/g, '/');
    }
    return joined;
  }

  function ancestorPrefixes(filePath) {
    var file = toWindows(filePath);
    var raw = file.split('\\');
    var prefixes = [];
    var n;
    if (raw.length >= 2 && raw[0] === '' && raw[1] === '') {
      for (n = raw.length - 1; n >= 3; n--) prefixes.push(raw.slice(0, n).join('\\'));
      return prefixes;
    }
    for (n = raw.length - 1; n >= 1; n--) {
      var pre = raw.slice(0, n).join('\\');
      if (pre) prefixes.push(pre);
    }
    return prefixes;
  }

  var DEFAULT_IMAGE_DURATION_MS = 10000;
  var IMAGE_DURATION_CHOICES_MS = [3000, 4000, 6000, 8000, 10000, 12000, 20000];

  function isCastSkipMessage(msg) {
    var s = String(msg || '');
    return s === 'Preparing for TV…'
      || /unsupported|skipped/i.test(s)
      || /aren't supported by the TV/i.test(s)
      || /isn't supported by the TV/i.test(s)
      || /may not play on this TV/i.test(s)
      || /can't play this/i.test(s)
      || /still being written/i.test(s)
      || /Couldn't check this video/i.test(s)
      || /TV copy failed/i.test(s);
  }

  function castBannerText(status, itemName) {
    var err = status && status.error;
    if (err) return String(err);
    var state = String((status && status.player_state) || '').toLowerCase();
    if (state === 'paused') return 'Paused';
    var name = itemName ? String(itemName) : 'the current slide';
    return 'Casting ' + name + '.';
  }

  function itemUnsupportedForCast(item, opts) {
    if (!item) return true;
    opts = opts || {};
    var name = String(item.name || '');
    var notes = opts.skippedNotes || [];
    var i;
    if (name) {
      for (i = 0; i < notes.length; i++) {
        if (String(notes[i]).indexOf(name) !== -1) return true;
      }
    }
    var path = item.path || '';
    if (!path) return false;
    var bad = opts.badPaths;
    if (bad && bad[path]) return true;
    var skipped = opts.skippedPaths;
    if (!skipped) return false;
    if (Array.isArray(skipped)) {
      for (i = 0; i < skipped.length; i++) {
        if (skipped[i] === path) return true;
      }
      return false;
    }
    return !!skipped[path];
  }

  /* Index of the next castable slide, or null when every other slide is unsupported. */
  function nextIndexSkippingUnsupported(cur, items, opts) {
    items = items || [];
    var n = items.length;
    if (!n) return null;
    opts = opts || {};
    var step = opts.reverse ? -1 : 1;
    var i = cur | 0;
    var k;
    for (k = 0; k < n; k++) {
      i = (i + step + n) % n;
      if (i === (cur | 0)) return null;
      if (!itemUnsupportedForCast(items[i], opts)) return i;
    }
    return null;
  }

  function savedImageDuration(stored) {
    var n = parseInt(stored, 10);
    if (!isFinite(n)) return DEFAULT_IMAGE_DURATION_MS;
    for (var i = 0; i < IMAGE_DURATION_CHOICES_MS.length; i++) {
      if (IMAGE_DURATION_CHOICES_MS[i] === n) return n;
    }
    var best = IMAGE_DURATION_CHOICES_MS[0];
    var bestDist = Math.abs(n - best);
    for (var j = 1; j < IMAGE_DURATION_CHOICES_MS.length; j++) {
      var dist = Math.abs(n - IMAGE_DURATION_CHOICES_MS[j]);
      if (dist < bestDist) {
        best = IMAGE_DURATION_CHOICES_MS[j];
        bestDist = dist;
      }
    }
    if (n >= 0 && typeof window !== 'undefined' && window.__TAURI__ && window.__TAURI__.core
        && typeof window.__TAURI__.core.invoke === 'function') {
      try {
        window.__TAURI__.core.invoke('cast_log_dur_fallback', { fromMs: n, toMs: best }).catch(() => {});
      } catch (e) {}
    }
    return best;
  }

  /* Per-item playlist duration wins, including values outside the old default menu (20s). */
  function resolveImageDuration(custom, fallback) {
    var n = parseInt(custom, 10);
    if (n > 0) return n;
    return savedImageDuration(fallback);
  }

  /* Hold time for the photo on screen. A 20s session or per-item duration
     stays 20s. Only a missing or unknown value uses the 10s default. */
  function castPhotoHoldMs(item, sessionMs) {
    var custom = item && item.customDur;
    if (!(parseInt(custom, 10) > 0) && item && item.imageUpdates) custom = item.imageUpdates.customDur;
    return resolveImageDuration(custom, sessionMs);
  }

  function loadingStatusText(index, total) {
    return 'Loading ' + index + ' of ' + total + '\u2026';
  }

  /* index is the 1-based file currently loading. Finished loads are not visible and never block clicks. */
  function backgroundLoadStep(index, total) {
    var t = total | 0;
    var i = index | 0;
    var visible = t > 0 && i >= 1 && i <= t;
    return {
      text: visible ? loadingStatusText(i, t) : '',
      visible: visible,
      blocksClicks: false
    };
  }

  function playlistNameKey(name) {
    return String(name || '').trim().toLowerCase();
  }

  function playlistNamesMatch(a, b) {
    var ka = playlistNameKey(a);
    return ka.length > 0 && ka === playlistNameKey(b);
  }

  /* One ancestor level for paths that have not matched yet. Depth 0 is the nearest parent. */
  function nextLocateProbes(paths, newRoot, foundPaths, depth, opts) {
    var found = Object.create(null);
    (foundPaths || []).forEach(function (p) { found[p] = true; });
    var probes = [];
    var more = false;
    (paths || []).forEach(function (p) {
      if (!p || found[p]) return;
      var prefs = ancestorPrefixes(p);
      if (depth + 1 < prefs.length) more = true;
      if (depth < 0 || depth >= prefs.length) return;
      var rewritten = rewritePathPrefix(p, prefs[depth], newRoot, opts);
      if (!rewritten) return;
      probes.push({ path: p, prefix: prefs[depth], rewritten: rewritten });
    });
    return { probes: probes, more: more, depth: depth };
  }

  function samePrefix(a, b, opts) {
    if (a == null || b == null) return false;
    if (opts && opts.caseInsensitive) return String(a).toLowerCase() === String(b).toLowerCase();
    return String(a) === String(b);
  }

  function planLocate(missingPaths, newRoot, existsFn, opts) {
    var paths = (missingPaths || []).filter(Boolean);
    var found = [];
    var hits = Object.create(null);
    var depth = 0;
    while (depth < 64) {
      var step = nextLocateProbes(paths, newRoot, found, depth, opts);
      if (!step.probes.length) {
        if (!step.more) break;
        depth++;
        continue;
      }
      step.probes.forEach(function (probe) {
        if (existsFn && existsFn(probe.rewritten)) {
          hits[probe.path] = probe;
          found.push(probe.path);
        }
      });
      if (!step.more) break;
      depth++;
    }
    var groups = Object.create(null);
    var order = [];
    found.forEach(function (p) {
      var hit = hits[p];
      if (!hit) return;
      var key = (opts && opts.caseInsensitive) ? hit.prefix.toLowerCase() : hit.prefix;
      if (!groups[key]) {
        groups[key] = { prefix: hit.prefix, count: 0 };
        order.push(key);
      }
      groups[key].count++;
    });
    var bestKey = null;
    order.forEach(function (key) {
      var g = groups[key];
      if (!bestKey) { bestKey = key; return; }
      var cur = groups[bestKey];
      if (g.count > cur.count || (g.count === cur.count && g.prefix.length > cur.prefix.length)) bestKey = key;
    });
    var chosen = bestKey ? groups[bestKey].prefix : null;
    var rows = paths.map(function (p) {
      if (!chosen) return { path: p, rewritten: null, exists: false, outside: true };
      var rewritten = rewritePathPrefix(p, chosen, newRoot, opts);
      if (!rewritten) return { path: p, rewritten: null, exists: false, outside: true };
      var hit = hits[p];
      var exists = !!(hit && samePrefix(hit.prefix, chosen, opts));
      return { path: p, rewritten: rewritten, exists: exists, outside: false };
    });
    var foundCount = rows.filter(function (r) { return r.exists; }).length;
    var eligible = rows.filter(function (r) { return !r.outside; }).length;
    if (!chosen && !paths.length) return null;
    return { prefix: chosen, found: foundCount, eligible: eligible, rows: rows };
  }

  function imageUpdatesFromItem(it) {
    return {
      clr: it.clr,
      rotation: it.rotation,
      mirrorX: it.mirrorX,
      mirrorY: it.mirrorY,
      zoom: it.zoom,
      panX: it.panX,
      panY: it.panY,
      customDur: it.customDur,
      kbPreset: it.kbPreset,
      crop: it.crop || null
    };
  }

  function buildPlaylistDocument(opts) {
    var o = opts || {};
    var items = (o.items || []).map(function (it) {
      if (it.type === 'folder') {
        return { type: 'folder', id: it.id, name: it.name, open: it.open !== false };
      }
      return {
        id: it.id,
        type: it.type,
        name: it.name,
        path: it.path || undefined,
        imageUpdates: imageUpdatesFromItem(it)
      };
    });
    var doc = { sspVersion: PLAYLIST_SSP_VERSION, version: 2, savedAt: o.savedAt || Date.now(), items: items };
    if (o.name) doc.name = o.name;
    if (o.kb) doc.kb = o.kb;
    return doc;
  }

  function normalizePlaylist(data) {
    if (!data || typeof data !== 'object' || !Array.isArray(data.items)) {
      throw new Error('invalid playlist');
    }
    var sspVersion = data.sspVersion;
    if (!sspVersion && data.version === 2) sspVersion = 1;
    if (!sspVersion) sspVersion = 1;
    return {
      sspVersion: sspVersion,
      version: data.version || 2,
      name: data.name || null,
      savedAt: data.savedAt || null,
      kb: data.kb || null,
      items: data.items.map(function (entry) { return entry; })
    };
  }

  function restoreItemFields(entry) {
    if (!entry || entry.type === 'folder') return entry;
    var u = entry.imageUpdates !== undefined ? entry.imageUpdates : {};
    return {
      id: entry.id,
      type: entry.type,
      name: entry.name,
      path: entry.path,
      clr: u.clr,
      rotation: u.rotation,
      mirrorX: u.mirrorX,
      mirrorY: u.mirrorY,
      zoom: u.zoom,
      panX: u.panX,
      panY: u.panY,
      customDur: u.customDur,
      kbPreset: u.kbPreset,
      crop: u.crop || null
    };
  }

  function copyItem(it) {
    var copy = {};
    if (!it) return copy;
    Object.keys(it).forEach(function (k) { copy[k] = it[k]; });
    return copy;
  }

  /*
   * Continue / restoreFromSnapshot. Count a file only when it has a saved path
   * and that path is not on disk. An entry with no path is kept and not counted.
   * Missing entries stay in the list so the next save still has \\server\share\...
   */
  function planSessionRestore(items, pathExists) {
    var missing = 0;
    var exists = typeof pathExists === 'function' ? pathExists : function () { return false; };
    var out = (items || []).map(function (it) {
      if (!it || it.type === 'folder') return copyItem(it);
      var path = it.path;
      if (!path) return copyItem(it);
      if (exists(path)) {
        var ok = copyItem(it);
        ok.missing = false;
        return ok;
      }
      missing++;
      var miss = copyItem(it);
      miss.missing = true;
      miss.unavailable = true;
      return miss;
    });
    return { items: out, missing: missing };
  }

  function markMissing(items, pathExists) {
    var missing = 0;
    var out = (items || []).map(function (it) {
      if (!it || it.type === 'folder') return it;
      var path = it.path;
      var gone = !path || !pathExists(path);
      if (!gone) {
        var copy = {};
        Object.keys(it).forEach(function (k) { copy[k] = it[k]; });
        copy.missing = false;
        if (copy.unavailable && copy.missingWas) copy.unavailable = false;
        return copy;
      }
      missing++;
      var miss = {};
      Object.keys(it).forEach(function (k) { miss[k] = it[k]; });
      miss.missing = true;
      miss.unavailable = true;
      return miss;
    });
    return { items: out, missing: missing };
  }

  /*
   * Index stored in selectedItems. Media Manager rows (buildPlRows) assign `mi`
   * only to a non-folder that is not unavailable and not missing; a missing file
   * is shown in the list with mi -1 and is not part of the selection. The filmstrip
   * and both reorder paths use this same index.
   */
  function countsForMediaIndex(it) {
    return !!(it && it.type !== 'folder' && !it.unavailable && !it.missing);
  }

  function slideshowItems(items) {
    return (items || []).filter(countsForMediaIndex);
  }

  function isAltBackspaceReset(e) {
    return !!(e && e.altKey && e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.shiftKey);
  }

  function willRemovePlaylistItem(e) {
    if (!e || (e.key !== 'Backspace' && e.key !== 'Delete')) return false;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
    return true;
  }

  function playlistCountAfterKey(count, e) {
    if (willRemovePlaylistItem(e)) return Math.max(0, count - 1);
    return count;
  }

  function isHueUpKey(key) { return key === '0'; }
  function isZoomInKey(key) { return key === '+' || key === '='; }
  function isZoomOutKey(key) { return key === '-'; }
  function isResetPanKey(key) { return key === 'p'; }

  /* JPEG APP1 Exif with Orientation=1 and DateTimeOriginal. Dates are baked as ASCII. */
  function buildExifApp1(dateStr) {
    var date = String(dateStr || '');
    if (!/^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(date)) return null;
    var ascii = [];
    for (var i = 0; i < date.length; i++) ascii.push(date.charCodeAt(i));
    ascii.push(0);
    // TIFF layout (little-endian)
    // 0: header 8 bytes
    // 8: IFD0 count + 3 entries + next
    // then date string, then Exif IFD, then second date string
    var ifd0 = 8;
    var date0 = ifd0 + 2 + 3 * 12 + 4;
    var exifIfd = date0 + 20;
    var date1 = exifIfd + 2 + 2 * 12 + 4;
    var end = date1 + 20;
    var b = new Uint8Array(end);
    b[0] = 0x49; b[1] = 0x49; b[2] = 0x2a; b[3] = 0x00;
    b[4] = 8; // offset to IFD0
    function u16(off, v) { b[off] = v & 255; b[off + 1] = (v >> 8) & 255; }
    function u32(off, v) { u16(off, v & 65535); u16(off + 2, (v >>> 16) & 65535); }
    u16(ifd0, 3);
    // Orientation SHORT = 1
    u16(ifd0 + 2, 0x0112); u16(ifd0 + 4, 3); u32(ifd0 + 6, 1); u16(ifd0 + 10, 1);
    // DateTime ASCII
    u16(ifd0 + 14, 0x0132); u16(ifd0 + 16, 2); u32(ifd0 + 18, 20); u32(ifd0 + 22, date0);
    // Exif IFD pointer
    u16(ifd0 + 26, 0x8769); u16(ifd0 + 28, 4); u32(ifd0 + 30, 1); u32(ifd0 + 34, exifIfd);
    u32(ifd0 + 38, 0);
    b.set(ascii, date0);
    u16(exifIfd, 2);
    u16(exifIfd + 2, 0x9003); u16(exifIfd + 4, 2); u32(exifIfd + 6, 20); u32(exifIfd + 10, date1);
    u16(exifIfd + 14, 0x9004); u16(exifIfd + 16, 2); u32(exifIfd + 18, 20); u32(exifIfd + 22, date1);
    u32(exifIfd + 26, 0);
    b.set(ascii, date1);
    var app1 = new Uint8Array(b.length + 10);
    app1[0] = 0xff; app1[1] = 0xe1;
    var len = b.length + 8;
    app1[2] = (len >> 8) & 255; app1[3] = len & 255;
    app1[4] = 0x45; app1[5] = 0x78; app1[6] = 0x69; app1[7] = 0x66; app1[8] = 0; app1[9] = 0;
    app1.set(b, 10);
    return app1;
  }

  function readJpegDate(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    var i = 2;
    while (i + 4 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      var marker = bytes[i + 1];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) { i += 2; continue; }
      var segLen = (bytes[i + 2] << 8) | bytes[i + 3];
      if (segLen < 2 || i + 2 + segLen > bytes.length) break;
      if (marker === 0xe1 && segLen > 8) {
        if (bytes[i + 4] === 0x45 && bytes[i + 5] === 0x78 && bytes[i + 6] === 0x69 && bytes[i + 7] === 0x66) {
          var tiff = i + 10;
          var found = readTiffDate(bytes, tiff, i + 2 + segLen);
          if (found) return found;
        }
      }
      i += 2 + segLen;
    }
    return null;
  }

  function readTiffDate(bytes, tiff, end) {
    if (tiff + 8 > end) return null;
    var le = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
    function u16(off) {
      if (off + 1 >= end) return 0;
      return le ? (bytes[off] | (bytes[off + 1] << 8)) : ((bytes[off] << 8) | bytes[off + 1]);
    }
    function u32(off) {
      if (off + 3 >= end) return 0;
      return le
        ? (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0
        : ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0;
    }
    var ifd = tiff + u32(tiff + 4);
    var date = null;
    var guard = 0;
    while (ifd && guard++ < 8) {
      if (ifd + 2 > end) break;
      var count = u16(ifd);
      var exifPtr = 0;
      for (var e = 0; e < count; e++) {
        var ent = ifd + 2 + e * 12;
        if (ent + 12 > end) break;
        var tag = u16(ent);
        var typ = u16(ent + 2);
        var cnt = u32(ent + 4);
        var valOff = cnt * (typ === 2 ? 1 : 1) > 4 ? tiff + u32(ent + 8) : ent + 8;
        if (tag === 0x0132 || tag === 0x9003 || tag === 0x9004) {
          var s = readAscii(bytes, valOff, Math.min(cnt, 32), end);
          if (s && /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}/.test(s)) date = s.slice(0, 19);
        }
        if (tag === 0x8769) exifPtr = tiff + u32(ent + 8);
      }
      var next = u32(ifd + 2 + count * 12);
      if (!date && exifPtr) { ifd = exifPtr; continue; }
      if (date) return date;
      if (!next) break;
      ifd = tiff + next;
    }
    return date;
  }

  function readAscii(bytes, off, len, end) {
    var s = '';
    for (var i = 0; i < len && off + i < end && off + i < bytes.length; i++) {
      var c = bytes[off + i];
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  }

  function readLatin1(bytes, off, len, end) {
    var s = '';
    for (var i = 0; i < len && off + i < end && off + i < bytes.length; i++) {
      s += String.fromCharCode(bytes[off + i]);
    }
    return s;
  }

  function firstExifDate(text) {
    var re = /\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}/;
    var m = re.exec(text || '');
    return m ? m[0] : null;
  }

  function injectJpegExif(jpegBytes, dateStr) {
    var app1 = buildExifApp1(dateStr);
    if (!app1 || !jpegBytes || jpegBytes.length < 2 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) return jpegBytes;
    var parts = [jpegBytes.subarray(0, 2)];
    var i = 2;
    while (i + 4 < jpegBytes.length) {
      if (jpegBytes[i] !== 0xff) break;
      var marker = jpegBytes[i + 1];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) break;
      var segLen = (jpegBytes[i + 2] << 8) | jpegBytes[i + 3];
      if (segLen < 2 || i + 2 + segLen > jpegBytes.length) break;
      var isExif = marker === 0xe1 && segLen > 8
        && jpegBytes[i + 4] === 0x45 && jpegBytes[i + 5] === 0x78 && jpegBytes[i + 6] === 0x69 && jpegBytes[i + 7] === 0x66;
      if (!isExif) parts.push(jpegBytes.subarray(i, i + 2 + segLen));
      i += 2 + segLen;
    }
    parts.push(app1);
    parts.push(jpegBytes.subarray(i));
    var total = parts.reduce(function (n, p) { return n + p.length; }, 0);
    var out = new Uint8Array(total);
    var o = 0;
    parts.forEach(function (p) { out.set(p, o); o += p.length; });
    return out;
  }

  function readPngDate(bytes) {
    if (!bytes || bytes.length < 8) return null;
    var sig = [137, 80, 78, 71, 13, 10, 26, 10];
    for (var s = 0; s < 8; s++) if (bytes[s] !== sig[s]) return null;
    var i = 8;
    while (i + 8 <= bytes.length) {
      var len = (bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3];
      len = len >>> 0;
      var type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
      if (i + 12 + len > bytes.length) break;
      if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt' || type === 'eXIf') {
        var text = readLatin1(bytes, i + 8, len, i + 8 + len);
        var found = firstExifDate(text);
        if (found) return found;
      }
      if (type === 'IEND') break;
      i += 12 + len;
    }
    return null;
  }

  function crc32(buf) {
    var c = ~0;
    for (var n = 0; n < buf.length; n++) {
      c ^= buf[n];
      for (var k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  }

  function injectPngDate(pngBytes, dateStr) {
    if (!/^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(dateStr || '')) return pngBytes;
    var sigOk = pngBytes && pngBytes.length > 8 && pngBytes[0] === 137 && pngBytes[1] === 80;
    if (!sigOk) return pngBytes;
    var keyword = 'DateTimeOriginal';
    var payload = [];
    for (var i = 0; i < keyword.length; i++) payload.push(keyword.charCodeAt(i));
    payload.push(0);
    for (var j = 0; j < dateStr.length; j++) payload.push(dateStr.charCodeAt(j));
    var data = new Uint8Array(payload);
    var type = [116, 69, 88, 116]; // tEXt
    var chunk = new Uint8Array(12 + data.length);
    chunk[0] = (data.length >>> 24) & 255;
    chunk[1] = (data.length >>> 16) & 255;
    chunk[2] = (data.length >>> 8) & 255;
    chunk[3] = data.length & 255;
    chunk.set(type, 4);
    chunk.set(data, 8);
    var crcBuf = new Uint8Array(4 + data.length);
    crcBuf.set(type, 0);
    crcBuf.set(data, 4);
    var crc = crc32(crcBuf);
    chunk[8 + data.length] = (crc >>> 24) & 255;
    chunk[9 + data.length] = (crc >>> 16) & 255;
    chunk[10 + data.length] = (crc >>> 8) & 255;
    chunk[11 + data.length] = crc & 255;
    // Insert before IEND
    var iend = -1;
    var p = 8;
    while (p + 8 <= pngBytes.length) {
      var len = ((pngBytes[p] << 24) | (pngBytes[p + 1] << 16) | (pngBytes[p + 2] << 8) | pngBytes[p + 3]) >>> 0;
      var t = String.fromCharCode(pngBytes[p + 4], pngBytes[p + 5], pngBytes[p + 6], pngBytes[p + 7]);
      if (t === 'IEND') { iend = p; break; }
      p += 12 + len;
    }
    if (iend < 0) return pngBytes;
    var out = new Uint8Array(pngBytes.length + chunk.length);
    out.set(pngBytes.subarray(0, iend), 0);
    out.set(chunk, iend);
    out.set(pngBytes.subarray(iend), iend + chunk.length);
    return out;
  }

  function findLooseDate(bytes) {
    if (!bytes || !bytes.length) return null;
    var s = '';
    var limit = Math.min(bytes.length, 8 * 1024 * 1024);
    for (var i = 0; i < limit; i++) {
      var c = bytes[i];
      s += (c >= 32 && c < 127) ? String.fromCharCode(c) : '\n';
    }
    return firstExifDate(s);
  }

  function readDateTaken(bytes) {
    return readJpegDate(bytes) || readPngDate(bytes) || findLooseDate(bytes);
  }

  function copyDateTaken(sourceBytes, destBytes) {
    var date = readDateTaken(sourceBytes);
    if (!date || !destBytes || destBytes.length < 2) return destBytes;
    if (destBytes[0] === 0xff && destBytes[1] === 0xd8) return injectJpegExif(destBytes, date);
    if (destBytes[0] === 137 && destBytes[1] === 80) return injectPngDate(destBytes, date);
    return destBytes;
  }

  function matIdent() {
    return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  }

  function matMul(A, B) {
    return {
      a: A.a * B.a + A.c * B.b,
      b: A.b * B.a + A.d * B.b,
      c: A.a * B.c + A.c * B.d,
      d: A.b * B.c + A.d * B.d,
      e: A.a * B.e + A.c * B.f + A.e,
      f: A.b * B.e + A.d * B.f + A.f
    };
  }

  function matTranslate(x, y) {
    return { a: 1, b: 0, c: 0, d: 1, e: x, f: y };
  }

  function matScale(sx, sy) {
    return { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
  }

  function matRotate(deg) {
    var r = (Number(deg) || 0) * Math.PI / 180;
    var c = Math.cos(r), s = Math.sin(r);
    return { a: c, b: s, c: -s, d: c, e: 0, f: 0 };
  }

  function applyMatrix(m, x, y) {
    return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
  }

  function matrixDet(m) {
    return m.a * m.d - m.c * m.b;
  }

  /* Screen delta → shared-pan delta. Inverse of the linear part only. */
  function mapPanDelta(matrix, dx, dy) {
    var m = matrix || matIdent();
    var det = matrixDet(m);
    if (!det || !Number.isFinite(det)) return { x: dx, y: dy };
    return {
      x: (m.d * dx - m.c * dy) / det,
      y: (-m.b * dx + m.a * dy) / det
    };
  }

  /* Screen point → pane-local point, including translation. */
  function mapFocusPoint(matrix, x, y) {
    var m = matrix || matIdent();
    var det = matrixDet(m);
    if (!det || !Number.isFinite(det)) return { x: x, y: y };
    var px = x - (m.e || 0), py = y - (m.f || 0);
    return {
      x: (m.d * px - m.c * py) / det,
      y: (-m.b * px + m.a * py) / det
    };
  }

  /*
   * Pane transform with pan inside orientation and zoom, origin at the box center.
   * CSS equivalent: translate(origin) rotate scale(flip) scale(zoom) translate(pan) translate(-origin).
   */
  function paneContentMatrix(opts) {
    var o = opts || {};
    var w = o.w > 0 ? o.w : 0;
    var h = o.h > 0 ? o.h : 0;
    var ox = w / 2, oy = h / 2;
    var mh = o.flipH ? -1 : 1;
    var mv = o.flipV ? -1 : 1;
    var z = Number.isFinite(o.scale) ? o.scale : 1;
    var panX = Number.isFinite(o.panX) ? o.panX : 0;
    var panY = Number.isFinite(o.panY) ? o.panY : 0;
    var M = matTranslate(ox, oy);
    M = matMul(M, matRotate(o.rotation || 0));
    M = matMul(M, matScale(mh, mv));
    M = matMul(M, matScale(z, z));
    M = matMul(M, matTranslate(panX, panY));
    M = matMul(M, matTranslate(-ox, -oy));
    return M;
  }

  function clampedPanAfterDelta(view, matrix, dx, dy, vpW, vpH, contentW, contentH, orient) {
    var d = mapPanDelta(matrix, dx, dy);
    var panX = Number(view && view.panX);
    var panY = Number(view && view.panY);
    if (!Number.isFinite(panX)) panX = 0;
    if (!Number.isFinite(panY)) panY = 0;
    return clampOrientedView({
      zoom: view && view.zoom,
      panX: panX + d.x,
      panY: panY + d.y
    }, vpW, vpH, contentW, contentH, orient);
  }

  /* Arrow nudge: map the screen step, then the same 8/zoom step, then clamp. */
  function arrowNudgeThenClamp(view, matrix, dirX, dirY, vpW, vpH, contentW, contentH, orient) {
    var d = mapPanDelta(matrix, dirX, dirY);
    var z = Number(view && view.zoom);
    if (!Number.isFinite(z) || z < 1) z = 1;
    var s = 8 / z;
    return clampedPanAfterDelta(
      view, matIdent(), d.x * s, d.y * s, vpW, vpH, contentW, contentH, orient
    );
  }

  /*
   * Arrow keys follow the pane under the pointer right now.
   * No pane, or the pointer has left the window: the main image.
   * There is no remembered pane.
   */
  function paneForArrow(pointer, panes, mainId) {
    var fallback = mainId || 'main';
    if (!pointer || pointer.insideWindow === false || pointer.inside === false) return fallback;
    var x = Number(pointer.x), y = Number(pointer.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return fallback;
    var hit = null;
    var list = panes || [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (!p) continue;
      var px = Number(p.x), py = Number(p.y), pw = Number(p.w), ph = Number(p.h);
      if (![px, py, pw, ph].every(Number.isFinite)) continue;
      if (x >= px && x < px + pw && y >= py && y < py + ph) hit = p.id;
    }
    return hit || fallback;
  }

  function arrowGestureMatrix(pointer, panes, matrices, mainId) {
    var id = paneForArrow(pointer, panes, mainId || 'main');
    var table = matrices || {};
    if (table[id]) return table[id];
    var fb = mainId || 'main';
    if (table[fb]) return table[fb];
    return matIdent();
  }

  /* Map a pointer in a pane box into the shared view box (main-image zoom space). */
  function zoomFocusInView(matrix, pointerX, pointerY, paneW, paneH, viewW, viewH) {
    var local = mapFocusPoint(matrix, pointerX, pointerY);
    var pw = paneW > 0 ? paneW : 1;
    var ph = paneH > 0 ? paneH : 1;
    var vw = Number.isFinite(viewW) ? viewW : pw;
    var vh = Number.isFinite(viewH) ? viewH : ph;
    return { x: local.x / pw * vw, y: local.y / ph * vh };
  }

  /* Orient-only matrix: same inverse the pan helper uses, around the pane center. */
  function orientationMatrix(vpW, vpH, orient) {
    var o = orient || {};
    return paneContentMatrix({
      w: vpW, h: vpH,
      flipH: !!o.flipH,
      flipV: !!o.flipV,
      rotation: o.rotation || 0,
      scale: 1,
      panX: 0,
      panY: 0
    });
  }

  function zoomAtPointer(view, factor, pointerX, pointerY, vpW, vpH, contentW, contentH, orient) {
    var o = orient || {};
    var local = mapFocusPoint(orientationMatrix(vpW, vpH, o), pointerX, pointerY);
    return zoomToward(view, factor, local.x, local.y, vpW, vpH, contentW, contentH, o.rotation || 0);
  }

  function isTextEditingTarget(target) {
    if (!target) return false;
    var tag = target.tagName ? String(target.tagName).toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (target.isContentEditable) return true;
    var ce = target.contentEditable;
    if (ce && ce !== 'false' && ce !== 'inherit') return true;
    var cls = target.className && typeof target.className === 'string' ? target.className : '';
    if (cls.split(/\s+/).indexOf('pl-rename') !== -1) return true;
    if (typeof target.closest === 'function') {
      try {
        if (target.closest('input, textarea, select, [contenteditable="true"]')) return true;
      } catch (_) {}
    }
    return false;
  }

  /* Plain bound key only. Ctrl, Alt, and Meta stay with the browser. */
  function moreToolsKeyFires(e, boundKey) {
    if (!e || boundKey == null || boundKey === '') return false;
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    if (e.key !== boundKey) return false;
    if (isTextEditingTarget(e.target)) return false;
    return true;
  }

  function nextMoreToolsOpen(open) { return !open; }

  /** Tools panel type-to-find: every word of the query must appear in the row's label, key or tooltip. */
  function toolMatches(text, query) {
    var words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    var hay = String(text || '').toLowerCase();
    return words.every(function (w) { return hay.indexOf(w) >= 0; });
  }

  /*
   * Overlay saved keys on defaults. A saved key always wins: when a default
   * (for example a command added after the user saved their map) uses a key
   * the user saved for another command, the user keeps the key and the
   * default command is left unbound, so no key is shared and the first match
   * in the list never wins silently. If More tools would still share its key
   * with another action, leave More tools unbound. An explicit saved '' stays
   * unbound. Returns { map, unbound: [{ id, key, keptBy }] }.
   */
  function resolveKeyMapReport(actions, saved) {
    var map = {};
    var fromSaved = {};
    var list = actions || [];
    var hasSaved = !!(saved && typeof saved === 'object');
    list.forEach(function (a) {
      if (hasSaved && typeof saved[a.id] === 'string') {
        map[a.id] = saved[a.id];
        fromSaved[a.id] = true;
      } else {
        map[a.id] = a.def;
      }
    });
    var savedOwner = Object.create(null);
    list.forEach(function (a) {
      var k = map[a.id];
      if (fromSaved[a.id] && k && savedOwner[k] == null) savedOwner[k] = a.id;
    });
    var unbound = [];
    list.forEach(function (a) {
      var k = map[a.id];
      if (fromSaved[a.id] || !k) return;
      var owner = savedOwner[k];
      if (owner != null && owner !== a.id) {
        map[a.id] = '';
        unbound.push({ id: a.id, key: k, keptBy: owner });
      }
    });
    var key = map.moreTools;
    if (key) {
      var clash = list.some(function (a) {
        return a.id !== 'moreTools' && map[a.id] === key;
      });
      if (clash) map.moreTools = '';
    }
    return { map: map, unbound: unbound };
  }

  function resolveKeyMap(actions, saved) {
    return resolveKeyMapReport(actions, saved).map;
  }

  /* Keys used by more than one action's defaults (primary or co-default). Empty means none. */
  function duplicateDefaultKeys(actions) {
    var seen = Object.create(null);
    var dup = [];
    (actions || []).forEach(function (a) {
      var keys = [a.def].concat(Array.isArray(a.coDefs) ? a.coDefs : []);
      keys.forEach(function (k) {
        if (k == null || k === '') return;
        if (seen[k] != null && seen[k] !== a.id) {
          if (dup.indexOf(k) === -1) dup.push(k);
        } else {
          seen[k] = a.id;
        }
      });
    });
    return dup;
  }

  function sessionItemCount(session) {
    var items = session && session.items;
    return items && items.length ? items.length : 0;
  }

  /* Empty snapshots never replace a saved session. Otherwise only loaded or dirty. */
  function shouldSaveSessionOnClose(opts) {
    var o = opts || {};
    if (sessionItemCount(o.session) === 0) return false;
    return !!(o.loaded || o.dirty);
  }

  /**
   * The user removed or recycled the last item. The saved session still lists
   * it, so the welcome screen would offer "Continue · 1 file" for a file that is
   * gone. Forget that session. Returns true when it was cleared.
   */
  function forgetEmptiedSession(storage, remainingCount) {
    if ((remainingCount | 0) > 0) return false;
    try { storage.removeItem('ssp_autosave'); } catch (e) { return false; }
    return true;
  }

  function saveBeforeExitThenAck(storage, durationMs, session, ack, opts) {
    storage.setItem('ssp_default_dur', String(durationMs));
    var write = true;
    if (opts && (opts.loaded !== undefined || opts.dirty !== undefined)) {
      write = shouldSaveSessionOnClose({
        loaded: !!opts.loaded,
        dirty: !!opts.dirty,
        session: session
      });
    } else if (sessionItemCount(session) === 0) {
      var existing = '';
      try { existing = storage.getItem('ssp_autosave') || ''; } catch (e) { existing = ''; }
      if (existing) write = false;
    }
    if (write) storage.setItem('ssp_autosave', JSON.stringify(session));
    if (typeof ack === 'function') ack();
  }

  function missingFilesNotice(count) {
    var n = count | 0;
    if (n <= 0) return '';
    if (n === 1) return "1 file couldn't be found";
    return n + " files couldn't be found";
  }

  /* A Promise from the Tauri confirm shim is not an answer. */
  function confirmMeansYes(result) {
    if (result && typeof result.then === 'function') return false;
    return result === true;
  }

  function resetShortcutsIfConfirmed(confirmed, map, defaults) {
    if (confirmed !== true) return map;
    var next = {};
    var src = defaults || {};
    Object.keys(src).forEach(function (id) { next[id] = src[id]; });
    return next;
  }

  function namedPlaylistsAfterReplace(list, name, doc, confirmed, exists) {
    var rows = (list || []).map(function (row) {
      return { name: row.name, json: row.json };
    });
    if (exists && confirmed !== true) return rows;
    var key = playlistNameKey(name);
    var found = false;
    var next = rows.map(function (row) {
      if (playlistNameKey(row.name) !== key) return row;
      found = true;
      return { name: name, json: doc };
    });
    if (!found) next.push({ name: name, json: doc });
    return next;
  }

  function namedPlaylistsAfterDelete(list, name, confirmed) {
    var rows = (list || []).slice();
    if (confirmed !== true) return rows;
    var key = playlistNameKey(name);
    return rows.filter(function (row) {
      var n = typeof row === 'string' ? row : row && row.name;
      return playlistNameKey(n) !== key;
    });
  }

  function itemsAfterLocateConfirm(items, rewrites, confirmed) {
    var list = items || [];
    var map = rewrites || {};
    return list.map(function (it) {
      var path = it && it.path;
      var missing = !!(it && it.missing);
      if (confirmed !== true) return { path: path, missing: missing };
      var next = missing ? map[path] : null;
      if (!next) return { path: path, missing: missing };
      return { path: next, missing: false };
    });
  }

  function joinPath(dir, name) {
    var d = String(dir || '');
    var sep = d.indexOf('\\') !== -1 ? '\\' : '/';
    if (!d) return name;
    if (d.endsWith('\\') || d.endsWith('/')) return d + name;
    return d + sep + name;
  }

  /*
   * Playlist reorder is pointer-driven. On Windows, Tauri's native file-drop
   * target (dragDropEnabled, default true) calls RegisterDragDrop on the
   * WebView2 child HWND and replaces WebView2's drop target, so HTML5
   * dragstart never fires. Pointer events still do. Native tauri://drag-drop
   * stays on so Explorer drops keep real paths.
   */
  var STRIP_THUMB_W = 64;
  var STRIP_GAP = 8;
  var STRIP_PAD_X = 16;
  var PL_PAD_Y = 12;
  var PL_MEDIA_IMAGE_H = 78;
  var REORDER_DRAG_THRESHOLD_PX = 4;
  var EXPLORER_MEDIA_EXTS = {
    jpg: 1, jpeg: 1, png: 1, gif: 1, webp: 1, bmp: 1, tif: 1, tiff: 1, ico: 1,
    mp4: 1, mov: 1, webm: 1, m4v: 1, mkv: 1, avi: 1
  };

  function pointerPassedReorderThreshold(dx, dy, threshold) {
    var t = (threshold == null || !isFinite(threshold)) ? REORDER_DRAG_THRESHOLD_PX : threshold;
    var x = dx || 0;
    var y = dy || 0;
    return Math.sqrt(x * x + y * y) >= t;
  }

  function playbackMedia(items) {
    return slideshowItems(items);
  }

  function itemsIndexForPlayback(items, mediaIndex) {
    var n = 0;
    var list = items || [];
    for (var i = 0; i < list.length; i++) {
      if (!countsForMediaIndex(list[i])) continue;
      if (n === mediaIndex) return i;
      n++;
    }
    return -1;
  }

  function singleMoveItems(list, srcIdx, tgtIdx, after) {
    var tgtItem = list[tgtIdx];
    var moved = list.splice(srcIdx, 1)[0];
    var tgt = list.indexOf(tgtItem);
    if (tgt < 0) tgt = Math.min(tgtIdx, list.length);
    list.splice(after ? tgt + 1 : tgt, 0, moved);
    return list;
  }

  /* Playlist undo (P1-10): whole snapshots, newest last. commit() clears redo. */
  var PLAYLIST_UNDO_CAP = 100;
  function undoHistory() { return { past: [], future: [] }; }
  function undoCommit(hist, label, snapshot, cap) {
    var max = cap > 0 ? cap : PLAYLIST_UNDO_CAP;
    var past = (hist && hist.past ? hist.past : []).concat([{ label: String(label || 'Edit'), snap: snapshot }]);
    if (past.length > max) past = past.slice(past.length - max);
    return { past: past, future: [] };
  }
  function undoStep(hist, current) {
    if (!hist || !hist.past || !hist.past.length) return null;
    var entry = hist.past[hist.past.length - 1];
    return {
      history: { past: hist.past.slice(0, -1), future: hist.future.concat([{ label: entry.label, snap: current }]) },
      label: entry.label,
      snap: entry.snap
    };
  }
  function redoStep(hist, current) {
    if (!hist || !hist.future || !hist.future.length) return null;
    var entry = hist.future[hist.future.length - 1];
    return {
      history: { past: hist.past.concat([{ label: entry.label, snap: current }]), future: hist.future.slice(0, -1) },
      label: entry.label,
      snap: entry.snap
    };
  }
  /** 'undo' for Ctrl+Z, 'redo' for Ctrl+Y or Ctrl+Shift+Z, else null. Alt chords are not undo. */
  function undoKeyAction(e) {
    if (!e || !(e.ctrlKey || e.metaKey) || e.altKey) return null;
    var k = String(e.key || '').toLowerCase();
    if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
    if (k === 'y' && !e.shiftKey) return 'redo';
    return null;
  }

  function movePlaylistItems(items, srcIdx, tgtIdx, after, selectedMediaIndexes) {
    var source = items || [];
    if (srcIdx == null || tgtIdx == null) return { items: source.slice(), moved: false, clearedSelection: false };
    srcIdx = srcIdx | 0;
    tgtIdx = tgtIdx | 0;
    if (srcIdx < 0 || tgtIdx < 0 || srcIdx >= source.length || tgtIdx >= source.length || srcIdx === tgtIdx) {
      return { items: source.slice(), moved: false, clearedSelection: false };
    }
    var srcItem = source[srcIdx];
    if (!srcItem) return { items: source.slice(), moved: false, clearedSelection: false };
    var selected = selectedMediaIndexes || [];
    var list = source.slice();
    if (srcItem.type !== 'folder' && selected.length > 1) {
      var selSet = {};
      for (var s = 0; s < selected.length; s++) selSet[selected[s]] = true;
      var selIdxs = {};
      var mc = 0;
      for (var i = 0; i < list.length; i++) {
        if (!countsForMediaIndex(list[i])) continue;
        if (selSet[mc]) selIdxs[i] = true;
        mc++;
      }
      if (!selIdxs[srcIdx]) {
        singleMoveItems(list, srcIdx, tgtIdx, after);
        return { items: list, moved: true, clearedSelection: false };
      }
      var tgtItem = list[tgtIdx];
      var moved = [];
      var remaining = [];
      for (var j = 0; j < list.length; j++) {
        if (selIdxs[j]) moved.push(list[j]);
        else remaining.push(list[j]);
      }
      var tgt = remaining.indexOf(tgtItem);
      if (tgt < 0) tgt = remaining.length;
      var at = after ? tgt + 1 : tgt;
      for (var k = 0; k < moved.length; k++) remaining.splice(at + k, 0, moved[k]);
      return { items: remaining, moved: true, clearedSelection: true };
    }
    singleMoveItems(list, srcIdx, tgtIdx, after);
    return { items: list, moved: true, clearedSelection: false };
  }

  function listReorderHit(rows, clientY, listTop, scrollTop) {
    if (!rows || !rows.length) return null;
    var y = (clientY - (listTop || 0)) + (scrollTop || 0);
    var i;
    for (i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (y < row.top + row.height) {
        return { rowIdx: i, itemsIdx: row.itemsIdx, after: y >= row.top + row.height / 2 };
      }
    }
    var last = rows[rows.length - 1];
    return { rowIdx: rows.length - 1, itemsIdx: last.itemsIdx, after: true };
  }

  function stackMediaRows(count, opts) {
    var pad = opts && opts.padY != null ? opts.padY : PL_PAD_Y;
    var h = opts && opts.height != null ? opts.height : PL_MEDIA_IMAGE_H;
    var rows = [];
    var top = pad;
    for (var i = 0; i < count; i++) {
      rows.push({ kind: 'media', itemsIdx: i, mi: i, top: top, height: h });
      top += h;
    }
    return rows;
  }

  function reorderByHandle(opts) {
    opts = opts || {};
    var items = opts.items || [];
    var hit = listReorderHit(opts.rows, opts.clientY, opts.listTop, opts.scrollTop);
    if (!hit || hit.itemsIdx === opts.fromItemsIdx) {
      return { items: items.slice(), hit: hit, moved: false, clearedSelection: false };
    }
    var moved = movePlaylistItems(items, opts.fromItemsIdx, hit.itemsIdx, hit.after, opts.selected);
    moved.hit = hit;
    return moved;
  }

  function stripReorderHit(clientX, stripLeft, scrollLeft, count, metrics) {
    if (!count) return null;
    var m = metrics || {};
    var thumbW = m.thumbW || STRIP_THUMB_W;
    var gap = m.gap == null ? STRIP_GAP : m.gap;
    var padX = m.padX == null ? STRIP_PAD_X : m.padX;
    var cell = thumbW + gap;
    var x = (clientX - (stripLeft || 0)) + (scrollLeft || 0) - padX;
    if (x < 0) return { mediaIndex: 0, after: false };
    var i = Math.floor(x / cell);
    if (i >= count) return { mediaIndex: count - 1, after: true };
    var within = x - i * cell;
    return { mediaIndex: i, after: within >= thumbW / 2 };
  }

  function reorderByStrip(opts) {
    opts = opts || {};
    var items = opts.items || [];
    var media = playbackMedia(items);
    var hit = stripReorderHit(opts.clientX, opts.stripLeft, opts.scrollLeft, media.length, opts.metrics);
    var src = itemsIndexForPlayback(items, opts.fromMediaIndex);
    if (!hit || src < 0) return { items: items.slice(), hit: hit, moved: false, clearedSelection: false };
    var tgt = itemsIndexForPlayback(items, hit.mediaIndex);
    if (tgt < 0 || tgt === src) return { items: items.slice(), hit: hit, moved: false, clearedSelection: false };
    var moved = movePlaylistItems(items, src, tgt, hit.after, opts.selected);
    moved.hit = hit;
    return moved;
  }

  function stepMediaIndex(len, cur, reverse) {
    len = len | 0;
    if (!len) return 0;
    var c = ((cur % len) + len) % len;
    return reverse ? (c - 1 + len) % len : (c + 1) % len;
  }

  function playbackIndexAfterReorder(beforeItems, beforeCur, afterItems) {
    var before = playbackMedia(beforeItems);
    var after = playbackMedia(afterItems);
    var curItem = before[beforeCur];
    var nc = curItem ? after.indexOf(curItem) : -1;
    if (nc < 0) nc = beforeCur || 0;
    if (!after.length) return 0;
    return Math.max(0, Math.min(nc, after.length - 1));
  }

  function playbackNames(items, start, steps, reverse) {
    var media = playbackMedia(items);
    var out = [];
    if (!media.length) return out;
    var i = ((start || 0) % media.length + media.length) % media.length;
    var n = steps == null ? media.length : steps;
    for (var k = 0; k < n; k++) {
      out.push(media[i].name);
      i = stepMediaIndex(media.length, i, !!reverse);
    }
    return out;
  }

  var CAST_CONNECT_TIMEOUT_MS = 15000;
  /** 0.2.0 brings Undock back: the main window owns the state, the second window is a remote. */
  var UNDOCK_MAIN_WINDOW = true;

  function castFailureMessage(tv) {
    var name = tv ? String(tv) : 'the TV';
    return "Couldn't connect to " + name + ". Make sure the TV is on and on the same Wi-Fi. If Windows asked about the firewall, allow SlideX on Private networks.";
  }

  function castDetailsText(rawError, logPath) {
    var lines = [];
    if (rawError) lines.push(String(rawError));
    if (logPath) lines.push('Log: ' + logPath);
    return lines.join('\n');
  }

  function beginCastConnect(tv) {
    return {
      phase: 'connecting',
      tv: String(tv || 'the TV'),
      elapsedMs: 0,
      seconds: 0,
      step: 1,
      connected: false,
      active: false,
      canRetry: false,
      cancelled: false,
      timedOut: false,
      message: '',
      rawError: null,
      logPath: null,
      details: '',
      detailsOpen: false
    };
  }

  function castConnectStepTexts(state) {
    var tv = (state && state.tv) || 'the TV';
    var seconds = state && state.seconds ? state.seconds : 0;
    return [
      'Found ' + tv,
      'Opening a secure link to the TV… ' + seconds + ' s',
      'Starting the stream'
    ];
  }

  function castConnectStepMarks(state) {
    var step = state && state.step ? state.step : 1;
    return [
      'done',
      step > 1 ? 'done' : 'current',
      step >= 2 ? 'current' : 'wait'
    ];
  }

  function failCastConnect(state, rawError, logPath, timedOut) {
    var tv = (state && state.tv) || '';
    var raw = rawError == null ? '' : String(rawError);
    var path = logPath || (state && state.logPath) || '';
    return {
      phase: 'failed',
      tv: tv,
      elapsedMs: state && state.elapsedMs ? state.elapsedMs : CAST_CONNECT_TIMEOUT_MS,
      seconds: state && state.seconds ? state.seconds : Math.floor(CAST_CONNECT_TIMEOUT_MS / 1000),
      step: state && state.step ? state.step : 1,
      connected: false,
      active: false,
      canRetry: true,
      cancelled: false,
      timedOut: !!timedOut,
      message: castFailureMessage(tv),
      rawError: raw,
      logPath: path,
      details: castDetailsText(raw, path),
      detailsOpen: false
    };
  }

  function tickCastConnect(state, deltaMs) {
    if (!state || state.phase !== 'connecting') return state;
    // The 15 s budget is only for opening the secure link (step 1).
    // Starting the stream is a separate step and must not be cancelled by that clock.
    if ((state.step || 1) >= 2) return state;
    var elapsed = (state.elapsedMs || 0) + (deltaMs > 0 ? deltaMs : 0);
    if (elapsed >= CAST_CONNECT_TIMEOUT_MS) {
      var failed = failCastConnect(state, 'Opening a secure link to the TV timed out (15 s)', state.logPath, true);
      failed.elapsedMs = CAST_CONNECT_TIMEOUT_MS;
      failed.seconds = 15;
      return failed;
    }
    var next = {};
    Object.keys(state).forEach(function (k) { next[k] = state[k]; });
    next.elapsedMs = elapsed;
    next.seconds = Math.floor(elapsed / 1000);
    next.connected = false;
    next.active = false;
    return next;
  }

  function castLinkOpenApplies(eventGen, currentGen, state) {
    if (eventGen !== currentGen) return false;
    return !!(state && state.phase === 'connecting');
  }

  function advanceCastConnect(state, step) {
    if (!state || state.phase !== 'connecting') return state;
    var next = {};
    Object.keys(state).forEach(function (k) { next[k] = state[k]; });
    next.step = step;
    return next;
  }

  function cancelCastConnect(state) {
    return {
      phase: 'idle',
      tv: state && state.tv ? state.tv : '',
      elapsedMs: 0,
      seconds: 0,
      step: 0,
      connected: false,
      active: false,
      canRetry: true,
      cancelled: true,
      timedOut: false,
      message: '',
      rawError: null,
      logPath: null,
      details: '',
      detailsOpen: false
    };
  }

  function retryCastConnect(state, tv) {
    return beginCastConnect(tv || (state && state.tv) || '');
  }

  function toggleCastDetails(state) {
    if (!state || state.phase !== 'failed') return state;
    var next = {};
    Object.keys(state).forEach(function (k) { next[k] = state[k]; });
    next.detailsOpen = !state.detailsOpen;
    next.details = castDetailsText(state.rawError, state.logPath);
    return next;
  }

  function withCastLogPath(state, logPath) {
    if (!state) return state;
    var next = {};
    Object.keys(state).forEach(function (k) { next[k] = state[k]; });
    next.logPath = logPath || '';
    next.details = castDetailsText(next.rawError, next.logPath);
    return next;
  }

  function undockControlShown(enabled) {
    return enabled === true;
  }

  /*
   * Second window (0.2.0). The main window owns the playlist and playback
   * state. It sends sw://snapshot {v, state} on open and after every change,
   * and sw://beat {v} every 2 s. The second window keeps a frozen copy, renders
   * it, and sends only sw://intent {op, ...}. It never writes state itself.
   */
  var SW_EVENTS = {
    snapshot: 'sw://snapshot',
    beat: 'sw://beat',
    hello: 'sw://hello',
    intent: 'sw://intent',
    closed: 'sw://closed'
  };
  var SW_BEAT_MS = 2000;
  var SW_LINK_TIMEOUT_MS = 6000;
  var SW_HELLO_RETRY_MS = 500;
  var SW_DURATIONS_MS = [3000, 4000, 6000, 8000, 10000, 12000, 20000];
  var SW_TOOL_IDS = ['pladd', 'plopenfolder', 'plshuffle', 'plnewfolder', 'plsave', 'plload', 'pllocate'];
  var SW_MAX_IDS = 20000;

  function swId(v) {
    if (typeof v !== 'string') return null;
    if (!v || v.length > 200) return null;
    return v;
  }

  function swIdList(list, allowEmpty) {
    if (!Array.isArray(list) || list.length > SW_MAX_IDS) return null;
    if (!allowEmpty && !list.length) return null;
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var id = swId(list[i]);
      if (id == null || seen[id]) return null;
      seen[id] = true;
      out.push(id);
    }
    return out;
  }

  /*
   * Validate one intent from the second window. Returns a new object holding
   * only the fields that op needs, or null. Unknown ops and bad fields are null.
   */
  function swNormalizeIntent(msg) {
    if (!msg || typeof msg !== 'object') return null;
    var op = msg.op;
    var out = { op: op };
    switch (op) {
      case 'goTo': {
        var id = swId(msg.id);
        if (id == null) return null;
        out.id = id;
        out.clearSelection = msg.clearSelection === true;
        return out;
      }
      case 'select': {
        var ids = swIdList(msg.ids, true);
        if (!ids) return null;
        out.ids = ids;
        out.lastId = msg.lastId == null ? null : swId(msg.lastId);
        if (msg.lastId != null && out.lastId == null) return null;
        return out;
      }
      case 'step':
        if (msg.dir !== 1 && msg.dir !== -1) return null;
        out.dir = msg.dir;
        return out;
      case 'reorder': {
        var order = swIdList(msg.order, false);
        if (!order) return null;
        out.order = order;
        return out;
      }
      case 'remove': {
        var rm = swIdList(msg.ids, false);
        if (!rm) return null;
        out.ids = rm;
        return out;
      }
      case 'toggleFolder': {
        var fid = swId(msg.id);
        if (fid == null) return null;
        out.id = fid;
        return out;
      }
      case 'renameFolder': {
        var rid = swId(msg.id);
        var name = typeof msg.name === 'string' ? msg.name.trim() : '';
        if (rid == null || !name || name.length > 200) return null;
        out.id = rid;
        out.name = name;
        return out;
      }
      case 'setDuration': {
        var did = swId(msg.id);
        if (did == null || SW_DURATIONS_MS.indexOf(msg.ms) === -1) return null;
        out.id = did;
        out.ms = msg.ms;
        return out;
      }
      case 'setKenBurns': {
        var kid = swId(msg.id);
        if (kid == null) return null;
        var preset = msg.preset;
        if (preset !== 'auto' && !(typeof preset === 'number' && Number.isInteger(preset) && preset >= -1 && preset < 64)) return null;
        out.id = kid;
        out.preset = preset;
        return out;
      }
      case 'tool':
        if (SW_TOOL_IDS.indexOf(msg.id) === -1) return null;
        out.id = msg.id;
        return out;
      case 'undo':
        // Ctrl+Z / Ctrl+Y in the second window. Main runs its own history.
        out.redo = msg.redo === true;
        return out;
      case 'togglePlay':
      case 'dock':
        return out;
      default:
        return null;
    }
  }

  /*
   * A reorder intent carries the new id order. Main applies it only when it is
   * an exact permutation of the ids it holds now, so a stale or partial order
   * can never drop, add or duplicate an item. Returns the reordered items or null.
   */
  function swApplyOrder(items, order) {
    var list = items || [];
    if (!Array.isArray(order) || order.length !== list.length) return null;
    var byId = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var id = list[i] && list[i].id;
      if (!id || byId[id]) return null;
      byId[id] = list[i];
    }
    var out = [];
    var used = Object.create(null);
    for (var j = 0; j < order.length; j++) {
      var it = byId[order[j]];
      if (!it || used[order[j]]) return null;
      used[order[j]] = true;
      out.push(it);
    }
    var same = out.every(function (x, k) { return x === list[k]; });
    return same ? null : out;
  }

  function swIdsToIndices(mediaIds, ids) {
    var pos = Object.create(null);
    (mediaIds || []).forEach(function (id, i) { if (id != null && pos[id] == null) pos[id] = i; });
    var out = [];
    (ids || []).forEach(function (id) { if (pos[id] != null) out.push(pos[id]); });
    return out;
  }

  function swIndicesToIds(mediaIds, indices) {
    var out = [];
    var list = mediaIds || [];
    (indices || []).forEach(function (n) {
      var id = list[n];
      if (id != null && out.indexOf(id) === -1) out.push(id);
    });
    return out;
  }

  function swClone(v) {
    return v == null ? v : JSON.parse(JSON.stringify(v));
  }

  function swDeepFreeze(v) {
    if (v && typeof v === 'object' && !Object.isFrozen(v)) {
      Object.freeze(v);
      Object.keys(v).forEach(function (k) { swDeepFreeze(v[k]); });
    }
    return v;
  }

  /*
   * Main side. send(event, payload) emits to the second window. snapshot()
   * returns the state to send. apply(intent) runs one validated intent on
   * main's own state and returns true when it changed something.
   * open(label) takes the window label Rust built or focused. From then on,
   * hello and intents count only when msg.from is that label; any other
   * window (an old one still closing) is refused with reason 'stale'. Opened
   * without a label, the hub refuses everything.
   */
  function createSwHub(opts) {
    var o = opts || {};
    var hub = { open: false, v: 0, from: null };
    // Fail closed: with no label from Rust, no window is the live one.
    function fromOk(msg) { return hub.from != null && msg.from === hub.from; }
    function send(ev, payload) { if (typeof o.send === 'function') o.send(ev, payload); }
    function sendSnapshot() {
      if (!hub.open) return null;
      hub.v += 1;
      var payload = { v: hub.v, origin: 'main', state: swClone(o.snapshot ? o.snapshot() : null) };
      send(SW_EVENTS.snapshot, payload);
      return payload;
    }
    return {
      get isOpen() { return hub.open; },
      get version() { return hub.v; },
      get label() { return hub.from; },
      open: function (label) {
        hub.open = true;
        hub.from = typeof label === 'string' && label ? label : null;
        return sendSnapshot();
      },
      close: function () { hub.open = false; },
      changed: function () { return sendSnapshot(); },
      beat: function () {
        if (!hub.open) return null;
        var payload = { v: hub.v, origin: 'main' };
        send(SW_EVENTS.beat, payload);
        return payload;
      },
      onHello: function (msg) {
        if (!hub.open || !msg || msg.origin !== 'playlist' || !fromOk(msg)) return null;
        return sendSnapshot();
      },
      onIntent: function (msg) {
        if (!hub.open) return { ok: false, reason: 'closed' };
        if (!msg || msg.origin !== 'playlist') return { ok: false, reason: 'origin' };
        // Not the live window: do not touch state, and do not answer it.
        if (!fromOk(msg)) return { ok: false, reason: 'stale' };
        var intent = swNormalizeIntent(msg);
        if (!intent) {
          sendSnapshot();
          return { ok: false, reason: 'invalid' };
        }
        var changed = false;
        try { changed = typeof o.apply === 'function' ? o.apply(intent) === true : false; } catch (e) { changed = false; }
        // Always answer with main's truth, so a refused intent snaps the window back.
        if (hub.open) sendSnapshot();
        return { ok: changed, reason: changed ? '' : 'refused', op: intent.op };
      }
    };
  }

  /*
   * Second-window side. It holds a frozen copy of the last snapshot and the
   * link state: 'opening' until the first snapshot, 'linked', or 'unlinked'
   * after SW_LINK_TIMEOUT_MS without a snapshot or beat. Intents are refused
   * unless linked, except Dock back.
   */
  function createSwChild(opts) {
    var o = opts || {};
    var now = typeof o.now === 'function' ? o.now : function () { return Date.now(); };
    var st = { v: 0, state: null, lastHeard: 0, openedAt: now(), link: 'opening' };
    function send(ev, payload) { if (typeof o.send === 'function') o.send(ev, payload); }
    function linkAt(t) {
      if (!st.state) return (t - st.openedAt) > SW_LINK_TIMEOUT_MS ? 'unlinked' : 'opening';
      return (t - st.lastHeard) > SW_LINK_TIMEOUT_MS ? 'unlinked' : 'linked';
    }
    var from = typeof o.from === 'string' && o.from ? o.from : null;
    function hello() {
      var payload = { origin: 'playlist', v: st.v };
      if (from) payload.from = from;
      send(SW_EVENTS.hello, payload);
      return payload;
    }
    return {
      get state() { return st.state; },
      get version() { return st.v; },
      get link() { return st.link; },
      lastHeardAgo: function () { return st.lastHeard ? now() - st.lastHeard : null; },
      hello: hello,
      onSnapshot: function (msg) {
        if (!msg || msg.origin !== 'main' || typeof msg.v !== 'number' || !msg.state || typeof msg.state !== 'object') return false;
        st.lastHeard = now();
        if (st.state && msg.v <= st.v) { st.link = 'linked'; return false; }
        st.v = msg.v;
        st.state = swDeepFreeze(swClone(msg.state));
        st.link = 'linked';
        return true;
      },
      onBeat: function (msg) {
        if (!msg || msg.origin !== 'main' || typeof msg.v !== 'number') return false;
        if (!st.state) { hello(); return false; }
        st.lastHeard = now();
        st.link = 'linked';
        if (msg.v > st.v) { hello(); return true; }
        return false;
      },
      tick: function () {
        var next = linkAt(now());
        var changed = next !== st.link;
        st.link = next;
        return changed;
      },
      intent: function (op, args) {
        var msg = { op: op };
        if (args && typeof args === 'object') Object.keys(args).forEach(function (k) { if (k !== 'op') msg[k] = args[k]; });
        var intent = swNormalizeIntent(msg);
        if (!intent) return false;
        st.link = linkAt(now());
        if (st.link !== 'linked' && intent.op !== 'dock') return false;
        intent.origin = 'playlist';
        if (from) intent.from = from;
        intent.baseV = st.v;
        send(SW_EVENTS.intent, intent);
        return true;
      }
    };
  }

  /* Ctrl+Shift+U opens the second window from main and docks it back from either window. */
  function isDockToggleKey(e) {
    if (!e || !e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return false;
    return e.code === 'KeyU' || String(e.key || '').toLowerCase() === 'u';
  }

  /* Text for the second window's link chip and banner. */
  function swLinkText(link, agoMs) {
    if (link === 'linked') return { chip: 'Linked to main window', banner: '' };
    if (link === 'opening') return { chip: 'Connecting to main window…', banner: '' };
    var secs = agoMs == null ? null : Math.max(0, Math.round(agoMs / 1000));
    var ago = secs == null ? 'No update yet' : (secs < 60 ? 'Last update ' + secs + ' s ago' : 'Last update ' + Math.round(secs / 60) + ' min ago');
    return {
      chip: 'Not linked',
      ago: ago,
      banner: 'Lost the link to the main window. This is the last copy it sent. Editing is paused so nothing gets out of step. Reconnect, or dock back to continue.'
    };
  }

  var DRIVE_REMOVABLE = 2;
  var DRIVE_FIXED = 3;
  var DRIVE_REMOTE = 4;

  function isNetworkSharePath(path) {
    var trimmed = String(path || '').trim();
    if (!trimmed) return false;
    var slash = trimmed.replace(/\//g, '\\');
    var lower = slash.toLowerCase();
    if (lower.indexOf('\\\\?\\unc\\') === 0) return true;
    if (lower.indexOf('\\\\?\\') === 0) {
      var rest = slash.slice(4);
      return !/^[a-zA-Z]:\\/.test(rest);
    }
    return slash.indexOf('\\\\') === 0;
  }

  function deviceTargetIsNetwork(target) {
    var lower = String(target || '').toLowerCase();
    var slash = lower.replace(/\//g, '\\');
    // `\\unc\\` is the UNC component. A folder named Func must not match.
    return slash.indexOf('\\unc\\') >= 0 || slash.indexOf('\\device\\mup') >= 0 || slash.indexOf('lanmanredirector') >= 0 || slash.indexOf('\\\\') === 0;
  }

  // `net use` letters resolve through the redirector; `subst` letters point at \??\.
  function deviceTargetIsRedirector(target) {
    var lower = String(target || '').toLowerCase().replace(/\//g, '\\');
    return lower.indexOf('\\device\\mup') >= 0 || lower.indexOf('lanmanredirector') >= 0;
  }
  function deviceTargetIsSubstLocal(target) {
    var lower = String(target || '').trim().toLowerCase().replace(/\//g, '\\');
    return /^\\\?\?\\[a-z]:/.test(lower);
  }

  function driveRefuseMessage(file) {
    var name = (file && file.name) || 'this file';
    var kind = file && file.driveType;
    var target = file && file.deviceTarget;
    if (kind === DRIVE_REMOTE || deviceTargetIsRedirector(target)) {
      return "Couldn't move " + name + " to the Recycle Bin. It's on a network drive, which has no Recycle Bin. Nothing was deleted.";
    }
    if (file && deviceTargetIsNetwork(target)) {
      return "Couldn't move " + name + " to the Recycle Bin. The drive is a substitute for a network share, which has no Recycle Bin. Nothing was deleted.";
    }
    if (kind != null && kind !== DRIVE_FIXED && deviceTargetIsSubstLocal(target)) {
      return "Couldn't move " + name + " to the Recycle Bin. Its drive letter was made with subst, which has no Recycle Bin. Open the file from its real folder to recycle it. Nothing was deleted.";
    }
    if (kind === DRIVE_REMOVABLE) {
      return "Couldn't move " + name + " to the Recycle Bin. It's on a removable drive, which has no Recycle Bin. Nothing was deleted.";
    }
    if (kind != null && kind !== DRIVE_FIXED) {
      return "Couldn't move " + name + " to the Recycle Bin. It's not on a fixed drive on this PC. Nothing was deleted.";
    }
    return '';
  }

  function playlistDeleteWarning(names) {
    var list = (names || []).filter(Boolean);
    if (!list.length) return '';
    if (list.length === 1) {
      return 'Also in the saved playlist ' + list[0] + '. That playlist will show the file as missing.';
    }
    return 'Also in saved playlists ' + list.join(', ') + '. Those playlists will show the file as missing.';
  }

  function otherSavedPlaylists(files, playlists, currentName) {
    var paths = (files || []).map(function (f) { return f && f.path; }).filter(Boolean);
    var hits = [];
    (playlists || []).forEach(function (pl) {
      if (!pl || playlistNamesMatch(pl.name, currentName)) return;
      var used = (pl.items || []).some(function (it) {
        return paths.some(function (p) { return samePath(p, it && it.path); });
      });
      if (used) hits.push(pl.name);
    });
    return hits;
  }

  function deleteConfirmModel(files, opts) {
    opts = opts || {};
    var list = (files || []).filter(Boolean);
    var names = list.map(function (f) { return String((f && f.name) || 'file'); });
    var count = names.length;
    var inTauri = opts.inTauri !== false;
    var shares = list.filter(function (f) { return !!(f && f.path && isNetworkSharePath(f.path)); });
    var unfixed = list.filter(function (f) { return !isNetworkSharePath(f && f.path) && driveRefuseMessage(f); });
    var missingPath = list.filter(function (f) { return !f || !f.path; });
    var recycleOk = !!(inTauri && count > 0 && !shares.length && !unfixed.length && !missingPath.length);
    var shareWarn = '';
    if (!inTauri) {
      shareWarn = "The Recycle Bin isn't available here. Nothing was deleted.";
    } else if (shares.length) {
      shareWarn = count === 1
        ? "Couldn't move " + names[0] + " to the Recycle Bin. It's on a network share, which has no Recycle Bin. Nothing was deleted."
        : "Couldn't move these files to the Recycle Bin. A network share has no Recycle Bin, so SlideX won't delete them. Nothing was deleted.";
    } else if (unfixed.length) {
      shareWarn = driveRefuseMessage(unfixed[0]);
    } else if (missingPath.length) {
      shareWarn = "Couldn't move " + (names[0] || 'this file') + " to the Recycle Bin. SlideX doesn't have a path on this PC for it. Nothing was deleted.";
    }
    var playlistWarn = playlistDeleteWarning(opts.otherPlaylists || []);
    var title = recycleOk
      ? (count === 1 ? 'Move ' + names[0] + ' to the Recycle Bin?' : 'Move ' + count + ' files to the Recycle Bin?')
      : (count === 1 ? "Can't move " + (names[0] || 'this file') + " to the Recycle Bin" : "Can't move these files to the Recycle Bin");
    var body = recycleOk
      ? 'This deletes the files from your PC, not just from this playlist. You can restore them from the Recycle Bin.'
      : shareWarn;
    return {
      open: true,
      title: title,
      body: body,
      names: names,
      count: count,
      playlistWarn: playlistWarn,
      shareWarn: recycleOk ? '' : shareWarn,
      recycleOk: recycleOk,
      focus: 'cancel',
      actions: recycleOk ? ['remove-only', 'cancel', 'recycle'] : ['remove-only', 'cancel']
    };
  }

  function deleteConfirmRefused(files, message, partial) {
    var model = deleteConfirmModel(files, { inTauri: true, otherPlaylists: [] });
    var plain = message ? String(message) : model.shareWarn;
    if (!partial && plain && plain.indexOf('Nothing was deleted') < 0) plain += ' Nothing was deleted.';
    model.recycleOk = false;
    model.actions = ['remove-only', 'cancel'];
    model.focus = 'cancel';
    model.shareWarn = plain;
    model.body = plain;
    model.title = model.count === 1
      ? "Can't move " + (model.names[0] || 'this file') + " to the Recycle Bin"
      : "Can't move these files to the Recycle Bin";
    return model;
  }

  function deleteConfirmText(model) {
    if (!model) return '';
    return [model.title, model.body, model.playlistWarn, (model.names || []).join('\n'), String(model.count)]
      .filter(Boolean)
      .join('\n');
  }

  function deleteConfirmWarnLine(model) {
    if (!model) return '';
    var bits = [];
    if (model.playlistWarn) bits.push(model.playlistWarn);
    if (model.shareWarn && model.shareWarn !== model.body) bits.push(model.shareWarn);
    return bits.join(' ');
  }

  function deleteConfirmKey(model, key) {
    if (!model || model.open === false) return null;
    if (key === 'Escape') return 'cancel';
    if (key === 'Tab' || key === 'Enter' || key === ' ') return 'dialog';
    return 'swallow';
  }

  function retryCastTarget(typedHost, typedPort, lastDev) {
    var host = String(typedHost || '').trim();
    if (host) {
      var port = typedPort > 0 ? typedPort : null;
      return { host: host, port: port, name: 'TV' };
    }
    return lastDev && lastDev.host ? lastDev : null;
  }

  function playlistItemId(item) {
    if (!item || item.id == null || item.id === '') return '';
    return String(item.id);
  }

  // A copied confirm row matches the playlist entry by id, or by normalized
  // path when it has no id. The same path on another id stays in the list.
  function playlistItemMatches(item, file) {
    if (!item || !file) return false;
    var fileId = playlistItemId(file);
    if (fileId) return playlistItemId(item) === fileId;
    return !!(file.path && item.path && samePath(file.path, item.path));
  }

  function isShownMedia(item) {
    return !!(item && item.type !== 'folder' && !item.unavailable && !item.missing);
  }

  // byPath (after a recycle): the file is gone from disk, so every row with
  // the same normalized path is dropped too, whatever its id.
  function removePlaylistMatches(items, files, cur, byPath) {
    var list = (items || []).slice();
    var drop = (files || []).filter(Boolean);
    var matched = [];
    var next = [];
    list.forEach(function (it) {
      var hit = drop.some(function (file) {
        if (byPath && file.path && it && it.path && samePath(file.path, it.path)) return true;
        return playlistItemMatches(it, file);
      });
      if (hit) matched.push(it);
      else next.push(it);
    });
    var media = list.filter(isShownMedia);
    var nextMedia = next.filter(isShownMedia);
    var current = cur > 0 ? (cur | 0) : 0;
    var showing = media[current] || null;
    var nextCur = 0;
    if (nextMedia.length && showing && nextMedia.indexOf(showing) >= 0) {
      nextCur = nextMedia.indexOf(showing);
    } else if (nextMedia.length) {
      var removedBefore = 0;
      for (var i = 0; i < current && i < media.length; i++) {
        if (matched.indexOf(media[i]) >= 0) removedBefore++;
      }
      nextCur = current - removedBefore;
      if (nextCur >= nextMedia.length) nextCur = nextMedia.length - 1;
      if (nextCur < 0) nextCur = 0;
    }
    return {
      items: next,
      cur: nextCur,
      removed: matched.length,
      matched: matched,
      shown: nextMedia[nextCur] || null,
      touchedDisk: false
    };
  }

  // Recycle may delete on disk first. Remove-only never does.
  function applyPlaylistRemoval(items, files, cur, action, deleter) {
    var kind = action === 'recycled' ? 'recycled' : 'remove-only';
    var touched = false;
    if (kind === 'recycled' && typeof deleter === 'function') {
      (files || []).forEach(function (file) {
        if (file && file.path) {
          deleter(file.path);
          touched = true;
        }
      });
    }
    var plan = removePlaylistMatches(items, files, cur, kind === 'recycled');
    plan.action = kind;
    plan.touchedDisk = touched;
    return plan;
  }

  function applyDeleteChoice(items, indexes, choice) {
    var list = (items || []).slice();
    if (choice !== 'remove-only' && choice !== 'recycled') return list;
    var drop = {};
    (indexes || []).forEach(function (i) { drop[i] = true; });
    return list.filter(function (_, i) { return !drop[i]; });
  }

  function planExplorerFileDrop(paths, state) {
    var media = [];
    var skipped = [];
    (paths || []).forEach(function (p) {
      if (p == null || p === '') return;
      var s = String(p);
      var norm = s.replace(/\\/g, '/');
      var cut = norm.lastIndexOf('/');
      var name = cut >= 0 ? norm.slice(cut + 1) : norm;
      var dot = name.lastIndexOf('.');
      var ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
      if (EXPLORER_MEDIA_EXTS[ext]) media.push(s);
      else skipped.push(s);
    });
    var viewerOpen = !!(state && state.viewerOpen);
    var itemCount = state && state.itemCount ? state.itemCount : 0;
    return { media: media, skipped: skipped, append: !!(viewerOpen && itemCount > 0) };
  }

  /* ── 0.2.0 soundtrack: a generic audio queue (local files only, no streaming).
     The main window owns this state; the 0.3.0 karaoke queue can reuse it. ── */
  var AUDIO_MIME = {
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav',
    flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg'
  };
  var AUDIO_EXTS = Object.keys(AUDIO_MIME);
  var AUDIO_QUEUE_VERSION = 1;
  var AUDIO_REPEAT_MODES = ['all', 'one', 'off'];
  var AUDIO_DEFAULT_VOLUME = 0.8;

  function audioExt(path) {
    var s = String(path || '');
    var base = s.split(/[\\/]/).pop() || '';
    var dot = base.lastIndexOf('.');
    return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  }

  function audioMimeForPath(path) {
    var ext = audioExt(path);
    return Object.prototype.hasOwnProperty.call(AUDIO_MIME, ext) ? AUDIO_MIME[ext] : null;
  }

  function isAudioPath(path) { return audioMimeForPath(path) !== null; }

  function trackDisplayName(path) {
    var base = String(path || '').split(/[\\/]/).pop() || '';
    var dot = base.lastIndexOf('.');
    return dot > 0 ? base.slice(0, dot) : base;
  }

  function audioPathKey(path) {
    // Windows paths are case-insensitive; one key per file stops duplicates.
    return String(path || '').replace(/\//g, '\\').toLowerCase();
  }

  function clampVolume(v) {
    var n = Number(v);
    if (!Number.isFinite(n)) return AUDIO_DEFAULT_VOLUME;
    return Math.max(0, Math.min(1, n));
  }

  function createAudioQueue(opts) {
    var o = opts || {};
    return {
      tracks: [],
      index: -1,
      repeat: AUDIO_REPEAT_MODES.indexOf(o.repeat) >= 0 ? o.repeat : 'all',
      volume: o.volume === undefined ? AUDIO_DEFAULT_VOLUME : clampVolume(o.volume),
      on: o.on !== false
    };
  }

  function copyQueue(q, patch) {
    var out = {
      tracks: q.tracks.slice(), index: q.index, repeat: q.repeat, volume: q.volume, on: q.on
    };
    for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) out[k] = patch[k];
    return out;
  }

  /** entries: paths (strings) or { path, name, url } (browser File picks carry a blob url). */
  function queueAddTracks(q, entries) {
    var seen = Object.create(null);
    q.tracks.forEach(function (t) { seen[audioPathKey(t.path)] = true; });
    var tracks = q.tracks.slice();
    var added = 0, skipped = [];
    (entries || []).forEach(function (e) {
      var path = typeof e === 'string' ? e : (e && e.path);
      var name = (e && typeof e === 'object' && e.name) || path;
      if (!path) return;
      if (!isAudioPath(name) && !isAudioPath(path)) { skipped.push(trackDisplayName(name) || String(path)); return; }
      var key = audioPathKey(path);
      if (seen[key]) return;
      seen[key] = true;
      var t = { path: String(path), name: trackDisplayName(name) };
      if (e && typeof e === 'object' && e.url) t.url = e.url;
      // Browser File picks carry File.size / File.lastModified: the beat cache keys on them.
      if (e && typeof e === 'object' && Number(e.size) > 0) t.size = Math.round(Number(e.size));
      if (e && typeof e === 'object' && Number(e.mtimeMs) > 0) t.mtimeMs = Math.round(Number(e.mtimeMs));
      tracks.push(t);
      added++;
    });
    var index = q.index;
    if (index < 0 && tracks.length) index = 0;
    return { queue: copyQueue(q, { tracks: tracks, index: index }), added: added, skipped: skipped };
  }

  function queueRemoveAt(q, i) {
    if (i < 0 || i >= q.tracks.length) return q;
    var tracks = q.tracks.slice();
    tracks.splice(i, 1);
    var index = q.index;
    if (!tracks.length) index = -1;
    else if (i < index) index -= 1;
    else if (i === index) index = Math.min(index, tracks.length - 1);
    return copyQueue(q, { tracks: tracks, index: index });
  }

  /** dir +1/-1. auto=true is "the track ended"; manual skips always wrap.
      Returns { index, stop }: stop=true means the queue ran out (repeat off). */
  function queueStep(q, dir, auto) {
    var n = q.tracks.length;
    if (!n) return { index: -1, stop: true };
    var i = q.index < 0 ? 0 : q.index;
    if (auto && q.repeat === 'one') return { index: i, stop: false };
    var next = i + (dir < 0 ? -1 : 1);
    if (next >= n || next < 0) {
      if (auto && q.repeat === 'off') return { index: 0, stop: true };
      next = (next + n) % n;
    }
    return { index: next, stop: false };
  }

  function nextRepeatMode(mode) {
    var i = AUDIO_REPEAT_MODES.indexOf(mode);
    return AUDIO_REPEAT_MODES[(i + 1) % AUDIO_REPEAT_MODES.length];
  }

  /** Music follows the slideshow: it plays only while slides play, in the main window. */
  function soundtrackShouldPlay(s) {
    return !!(s && s.slideshowPlaying && s.on && s.hasTrack && s.mainWindow && s.sessionLoaded);
  }

  /** Only real paths persist; browser blob picks die with the page. */
  function serializeAudioQueue(q) {
    var tracks = q.tracks.filter(function (t) { return !t.url; });
    var idx = q.index >= 0 && q.tracks[q.index] && !q.tracks[q.index].url
      ? tracks.indexOf(q.tracks[q.index]) : (tracks.length ? 0 : -1);
    return JSON.stringify({
      v: AUDIO_QUEUE_VERSION,
      tracks: tracks.map(function (t) { return t.path; }),
      index: idx, repeat: q.repeat, volume: q.volume, on: q.on
    });
  }

  function parseAudioQueue(text) {
    var data;
    try { data = JSON.parse(text); } catch (_) { return createAudioQueue(); }
    if (!data || data.v !== AUDIO_QUEUE_VERSION || !Array.isArray(data.tracks)) return createAudioQueue();
    var q = queueAddTracks(createAudioQueue({ repeat: data.repeat, volume: data.volume, on: data.on }),
      data.tracks.filter(function (p) { return typeof p === 'string'; })).queue;
    var idx = Number(data.index);
    if (Number.isInteger(idx) && idx >= 0 && idx < q.tracks.length) q.index = idx;
    return q;
  }

  function formatTrackTime(sec) {
    var s = Number(sec);
    if (!Number.isFinite(s) || s < 0) return '—';
    s = Math.floor(s);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  /** Where the loaded song sits after removing row i: -1 if it was the one removed. */
  function loadedIndexAfterRemove(i, loadedIdx) {
    if (loadedIdx < 0 || i === loadedIdx) return -1;
    return i < loadedIdx ? loadedIdx - 1 : loadedIdx;
  }

  /* ── 0.2.0 beat sync: offline tempo + beat grid from decoded PCM (in-house, no services).
     Pure and generic so export (PR 3) and the 0.3.0 karaoke screen can reuse the grid. ── */
  var BEAT_ANALYZER_VERSION = 1;
  var BEAT_HOP = 256;
  var BEAT_MIN_CONFIDENCE = 2.2;
  var BEAT_SYNC_MODES = ['off', 'beat', 'bar'];

  /** Onset strength per hop: log energy, positive difference, minus a ~0.5 s local mean. */
  function onsetEnvelope(samples, sampleRate, hop) {
    var h = hop || BEAT_HOP;
    var n = Math.floor(samples.length / h);
    var logE = new Float64Array(n);
    for (var f = 0; f < n; f++) {
      var s = 0, base = f * h;
      for (var k = 0; k < h; k++) { var x = samples[base + k]; s += x * x; }
      logE[f] = Math.log(1 + 1000 * (s / h));
    }
    var flux = new Float64Array(n);
    for (var j = 1; j < n; j++) flux[j] = Math.max(0, logE[j] - logE[j - 1]);
    var w = Math.max(1, Math.round((sampleRate / h) * 0.25));
    var out = new Float64Array(n), acc = 0;
    var pre = new Float64Array(n + 1);
    for (var p = 0; p < n; p++) { acc += flux[p]; pre[p + 1] = acc; }
    for (var q = 0; q < n; q++) {
      var a = Math.max(0, q - w), b = Math.min(n, q + w + 1);
      out[q] = Math.max(0, flux[q] - (pre[b] - pre[a]) / (b - a));
    }
    return out;
  }

  function envAt(env, pos) {
    var i = Math.floor(pos);
    if (i < 0 || i + 1 >= env.length) return i >= 0 && i < env.length ? env[i] : 0;
    var fr = pos - i;
    return env[i] * (1 - fr) + env[i + 1] * fr;
  }

  /** Comb score: mean onset strength at offset + k*period (frames). */
  function combScore(env, period, offset) {
    var s = 0, c = 0;
    for (var t = offset; t < env.length - 1; t += period) { s += envAt(env, t); c++; }
    return c ? s / c : 0;
  }

  /** Tempo from an onset envelope. Returns { bpm, period (frames), offset (frames), confidence }. */
  function estimateTempo(env, frameRate, opts) {
    var o = opts || {};
    var minBpm = o.minBpm || 70, maxBpm = o.maxBpm || 180;
    var minLag = Math.max(1, Math.floor(frameRate * 60 / maxBpm));
    var maxLag = Math.ceil(frameRate * 60 / minBpm);
    var n = env.length;
    if (n < maxLag * 4) return { bpm: 0, period: 0, offset: 0, confidence: 0 };
    var mean = 0;
    for (var i = 0; i < n; i++) mean += env[i];
    mean /= n;
    var ac = [], best = -1, bestLag = 0;
    for (var lag = minLag; lag <= maxLag; lag++) {
      var s = 0;
      for (var t = 0; t + lag < n; t++) s += (env[t] - mean) * (env[t + lag] - mean);
      s /= (n - lag);
      // Gentle prior toward ~120 BPM so half/double tempo loses ties.
      var bpm = frameRate * 60 / lag;
      var prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 1.0, 2));
      ac[lag] = s * prior;
      if (ac[lag] > best) { best = ac[lag]; bestLag = lag; }
    }
    if (!(best > 0)) return { bpm: 0, period: 0, offset: 0, confidence: 0 };
    var p0 = bestLag;
    if (bestLag > minLag && bestLag < maxLag) {
      var y0 = ac[bestLag - 1], y1 = ac[bestLag], y2 = ac[bestLag + 1];
      var d = y0 - 2 * y1 + y2;
      if (d < 0) p0 = bestLag + 0.5 * (y0 - y2) / d;
    }
    // Refine period and phase together over the whole track so the grid doesn't drift.
    var bestScore = -1, bestP = p0, bestOff = 0;
    for (var pp = p0 * 0.97; pp <= p0 * 1.03; pp += p0 * 0.0005) {
      for (var off = 0; off < pp; off += 0.5) {
        var sc = combScore(env, pp, off);
        if (sc > bestScore) { bestScore = sc; bestP = pp; bestOff = off; }
      }
    }
    var sum = 0, cnt = 0;
    for (var off2 = 0; off2 < bestP; off2 += 0.5) { sum += combScore(env, bestP, off2); cnt++; }
    var avg = cnt ? sum / cnt : 0;
    var confidence = avg > 0 ? bestScore / avg : 0;
    return { bpm: frameRate * 60 / bestP, period: bestP, offset: bestOff, confidence: confidence };
  }

  /** Grid in seconds. Beat k is at offset + k * period; bars start at beat barPhase (mod beatsPerBar). */
  function buildBeatGrid(g) {
    var bpm = Number(g && g.bpm);
    if (!(bpm > 0)) return null;
    var period = 60 / bpm;
    var offset = Number(g.offset) || 0;
    offset = ((offset % period) + period) % period;
    var bpb = Math.max(1, Math.round(Number(g.beatsPerBar) || 4));
    return {
      v: BEAT_ANALYZER_VERSION, bpm: bpm, period: period, offset: offset,
      beatsPerBar: bpb, barPhase: ((Math.round(Number(g.barPhase) || 0) % bpb) + bpb) % bpb,
      duration: Number(g.duration) > 0 ? Number(g.duration) : Infinity,
      // null = not measured (a hand-set grid); a measured grid keeps its score.
      confidence: g.confidence == null || !Number.isFinite(Number(g.confidence)) ? null : Number(g.confidence)
    };
  }

  /** A grid slides may snap to: measured grids need BEAT_MIN_CONFIDENCE (2.2) or more.
      Below it the show keeps the unsynced slide time. */
  function beatGridUsable(grid) {
    if (!grid || !(grid.bpm > 0) || !(grid.period > 0)) return false;
    return grid.confidence == null || grid.confidence >= BEAT_MIN_CONFIDENCE;
  }

  /** Full analysis of mono PCM. Returns { ok: true, grid } or { ok: false, reason }. */
  function analyzeBeats(samples, sampleRate, opts) {
    var o = opts || {};
    var hop = o.hop || BEAT_HOP;
    if (!samples || !(sampleRate > 0)) return { ok: false, reason: 'no-audio' };
    var duration = samples.length / sampleRate;
    if (duration < 8) return { ok: false, reason: 'too-short' };
    if (duration > (o.maxSeconds || BEAT_MAX_SECONDS)) return { ok: false, reason: 'too-long' };
    var env = onsetEnvelope(samples, sampleRate, hop);
    var frameRate = sampleRate / hop;
    var t = estimateTempo(env, frameRate, o);
    if (!(t.bpm > 0) || t.confidence < (o.minConfidence || BEAT_MIN_CONFIDENCE)) {
      return { ok: false, reason: 'tempo-unclear', bpm: t.bpm, confidence: t.confidence };
    }
    var bpb = o.beatsPerBar || 4, bestPhase = 0, bestSum = -1;
    for (var ph = 0; ph < bpb; ph++) {
      var s = 0;
      for (var k = ph; t.offset + k * t.period < env.length - 1; k += bpb) s += envAt(env, t.offset + k * t.period);
      if (s > bestSum) { bestSum = s; bestPhase = ph; }
    }
    return {
      ok: true,
      grid: buildBeatGrid({
        bpm: t.bpm, offset: t.offset / frameRate, beatsPerBar: bpb, barPhase: bestPhase,
        duration: duration, confidence: t.confidence
      })
    };
  }

  /** Grid times (s) of the given unit ('beat' | 'bar') in [from, to]. */
  function gridTimes(grid, from, to, unit) {
    if (!grid) return [];
    var step = unit === 'bar' ? grid.period * grid.beatsPerBar : grid.period;
    var first = grid.offset + (unit === 'bar' ? grid.barPhase * grid.period : 0);
    var k = Math.ceil((from - first) / step - 1e-9);
    var out = [];
    for (var t = first + k * step; t <= to + 1e-9 && out.length < 100000; t += step) {
      if (t >= 0) out.push(t);
    }
    return out;
  }

  /** Nearest grid time to t (unit 'beat' | 'bar'). */
  function snapToGrid(grid, t, unit) {
    if (!grid) return t;
    var step = unit === 'bar' ? grid.period * grid.beatsPerBar : grid.period;
    var first = grid.offset + (unit === 'bar' ? grid.barPhase * grid.period : 0);
    var k = Math.round((t - first) / step);
    var snapped = first + k * step;
    if (snapped < 0) snapped += step;
    return snapped;
  }

  /** Slide delay snapped to the music. now = song position (s), targetMs = the user's slide time.
      Keeps the delay near targetMs: lands on the nearest beat/bar, never under half the
      setting (or minMs). Bars longer than the slide fall back to beats. Off-grid → targetMs. */
  function beatSyncDelayMs(o) {
    var grid = o && o.grid, targetMs = Number(o && o.targetMs);
    if (!(targetMs > 0)) return targetMs;
    var now = Number(o.now);
    if (!grid || !Number.isFinite(now) || now < 0) return targetMs;
    var unit = o.unit === 'bar' ? 'bar' : 'beat';
    if (unit === 'bar' && grid.period * grid.beatsPerBar * 1000 > targetMs * 1.5) unit = 'beat';
    var step = (unit === 'bar' ? grid.period * grid.beatsPerBar : grid.period);
    var minDelay = Math.max(Number(o.minMs) || 250, targetMs * (o.minFrac || 0.5)) / 1000;
    var target = now + targetMs / 1000;
    if (target > grid.duration) return targetMs;
    var t = snapToGrid(grid, target, unit);
    while (t - now < minDelay) t += step;
    if (t > grid.duration) return targetMs;
    return Math.round((t - now) * 1000);
  }

  var BEAT_MAX_SECONDS = 12 * 60;

  /** 1 = same tempo, 0.5 / 2 = half / double (accepted as a match), 0 = no match. */
  function tempoMatch(bpm, ref, tolBpm) {
    var tol = tolBpm || 1;
    if (!(bpm > 0) || !(ref > 0)) return 0;
    if (Math.abs(bpm - ref) <= tol) return 1;
    if (Math.abs(bpm - ref / 2) <= tol / 2) return 0.5;
    if (Math.abs(bpm - ref * 2) <= tol * 2) return 2;
    return 0;
  }

  /** The slide delay to use. Every fallback returns targetMs unchanged (the #46 timer). */
  function beatSnapDelay(s) {
    var targetMs = s && s.targetMs;
    if (!s || s.mode !== 'beat' && s.mode !== 'bar') return targetMs;
    if (s.audioPaused || s.casting || !beatGridUsable(s.grid)) return targetMs;
    // Sync offset: speakers or HDMI that lag by L ms are heard L ms behind audio.currentTime,
    // so the grid is matched against the heard position (now - L) and slides change L ms later.
    var now = Number(s.now) - clampSyncOffsetMs(s.offsetMs) / 1000;
    return beatSyncDelayMs({ grid: s.grid, now: now, targetMs: targetMs, unit: s.mode });
  }

  var SYNC_OFFSET_MIN_MS = -200, SYNC_OFFSET_MAX_MS = 400;
  /** Saved sync offset in ms, whole 10 ms steps within [-200, 400]; junk → 0. */
  function clampSyncOffsetMs(v) {
    var n = Number(v);
    if (!Number.isFinite(n)) return 0;
    n = Math.round(n / 10) * 10;
    return Math.min(SYNC_OFFSET_MAX_MS, Math.max(SYNC_OFFSET_MIN_MS, n)) || 0;
  }

  /* Per-file beat cache (localStorage), so a song isn't read, decoded or analysed on every play
     or every launch. Key (v2) = file path (case-folded like the queue) + size + mtime + analyzer
     version, from a stat (Tauri) or File metadata (browser), so a hit reads no file bytes.
     Only when neither is available does the key use a fingerprint of the first and last 64 KB.
     A changed file or a new analyzer misses the cache. Stores the grid or the unclear reason. */
  var BEAT_CACHE_MAX = 200;
  var BEAT_CACHE_KEY_VERSION = 2;
  var BEAT_FINGERPRINT_BYTES = 64 * 1024;
  /** stat: { size, mtimeMs } or { size, fingerprint }. null when there is nothing to key on. */
  function beatCacheKey(path, stat, version) {
    var size = Number(stat && stat.size), mtime = Number(stat && stat.mtimeMs);
    var fp = stat && typeof stat.fingerprint === 'string' && /^[0-9a-f]{8,}$/.test(stat.fingerprint) ? stat.fingerprint : '';
    if (!path || !(size > 0)) return null;
    var id = mtime > 0 ? 'm' + Math.round(mtime) : (fp ? 'f' + fp : '');
    if (!id) return null;
    return 'k' + BEAT_CACHE_KEY_VERSION + '|' + audioPathKey(path) + '|' + Math.round(size) + '|' + id +
      '|a' + (version == null ? BEAT_ANALYZER_VERSION : version);
  }
  /** Stat from track metadata (browser File) or the Tauri audio_file_stat reply; null if neither. */
  function trackStatFrom(track, reply) {
    if (track && Number(track.size) > 0 && Number(track.mtimeMs) > 0) {
      return { size: Number(track.size), mtimeMs: Number(track.mtimeMs) };
    }
    if (reply && Number(reply.size) > 0 && Number(reply.mtime_ms) > 0) {
      return { size: Number(reply.size), mtimeMs: Number(reply.mtime_ms) };
    }
    return null;
  }
  /** FNV-1a 32-bit over head bytes, tail bytes and the size (fallback key only). */
  function beatFingerprint(head, tail, size) {
    var h = 0x811c9dc5;
    function eat(b) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
    [head, tail].forEach(function (u8, part) {
      eat(part);
      var a = u8 || [];
      for (var i = 0; i < a.length; i++) eat(a[i] & 255);
    });
    String(Math.round(Number(size) || 0)).split('').forEach(function (ch) { eat(ch.charCodeAt(0)); });
    return ('0000000' + h.toString(16)).slice(-8);
  }
  /** Cache entry from an analyzeBeats result. */
  function beatCacheEntry(res) {
    if (res && res.ok && res.grid) {
      var g = res.grid;
      return { ok: 1, bpm: g.bpm, offset: g.offset, beatsPerBar: g.beatsPerBar, barPhase: g.barPhase,
        duration: Number.isFinite(g.duration) ? g.duration : 0, confidence: g.confidence };
    }
    return { ok: 0, reason: (res && res.reason) || 'tempo-unclear' };
  }
  /** Read a key back as the in-app state: { state: 'ok', grid } | { state: 'unclear', reason } | null.
      A cached grid under the confidence bar reads as unclear. */
  function beatCacheRead(store, key) {
    var e = key && store && Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    if (!e || typeof e !== 'object') return null;
    if (e.ok) {
      var grid = buildBeatGrid(e);
      if (!grid) return null;
      if (!beatGridUsable(grid)) return { state: 'unclear', reason: 'tempo-unclear' };
      return { state: 'ok', grid: grid };
    }
    var r = String(e.reason || 'tempo-unclear');
    if (r !== 'tempo-unclear' && r !== 'too-long' && r !== 'too-short' && r !== 'no-audio') r = 'tempo-unclear';
    return { state: 'unclear', reason: r };
  }
  /** New store with key set (most recent last); oldest entries dropped past max. */
  function beatCacheWrite(store, key, entry, max) {
    var out = {}, keys = Object.keys(store && typeof store === 'object' ? store : {}).filter(function (k) { return k !== key; });
    var cap = Math.max(1, max || BEAT_CACHE_MAX);
    keys = keys.slice(Math.max(0, keys.length - (cap - 1)));
    keys.forEach(function (k) { out[k] = store[k]; });
    if (key) out[key] = entry;
    return out;
  }
  function parseBeatCache(raw) {
    try {
      var o = JSON.parse(raw || '{}');
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (_) { return {}; }
  }

  /** Rough main-thread cost of analyzeBeats for a song (measured ~2 ms per second of audio). */
  function analysisWorkMs(durationSec) {
    var d = Number(durationSec);
    return Math.ceil((Number.isFinite(d) && d > 0 ? d : BEAT_MAX_SECONDS) * 3) + 50;
  }

  /** Heavy analysis runs only when it can't touch a slide change: slideshow not playing, or
      after the transition has finished with enough slide time left for the work plus a margin. */
  function analysisWindowOk(s) {
    if (!s || !s.slideshowPlaying) return true;
    var transition = s.transitionMs == null ? 900 : s.transitionMs;
    var margin = s.marginMs == null ? 300 : s.marginMs;
    var since = Number(s.sinceSlideStartMs), left = Number(s.remainingMs);
    if (!Number.isFinite(since) || !Number.isFinite(left)) return false;
    return since >= transition && left >= Number(s.workMs) + margin;
  }

  /** Songs to analyse, in order: the current one, then the one that plays next (one ahead).
      done(path) says whether a song already has a result (or is in progress). */
  function beatAnalysisTargets(q, done) {
    var out = [];
    if (!q || !q.tracks || !q.tracks.length) return out;
    var cur = q.index < 0 ? 0 : q.index;
    var idx = [cur];
    if (q.tracks.length > 1) {
      var nx = queueStep(q, 1, true);
      var next = (nx.stop || nx.index === cur) ? (cur + 1) % q.tracks.length : nx.index;
      if (next !== cur) idx.push(next);
    }
    idx.forEach(function (i) {
      var t = q.tracks[i];
      if (t && !(done && done(t.path))) out.push(t.path);
    });
    return out;
  }

  function nextBeatSyncMode(mode) {
    var i = BEAT_SYNC_MODES.indexOf(mode);
    return BEAT_SYNC_MODES[(i + 1) % BEAT_SYNC_MODES.length];
  }

  /** Stereo → mono for analysis. channels: array of Float32Array. */
  function mixToMono(channels) {
    if (!channels || !channels.length) return new Float32Array(0);
    if (channels.length === 1) return channels[0];
    var n = channels[0].length, out = new Float32Array(n), c = channels.length;
    for (var i = 0; i < n; i++) {
      var s = 0;
      for (var j = 0; j < c; j++) s += channels[j][i];
      out[i] = s / c;
    }
    return out;
  }


  /* =========================================================================
     Phase 2 (PR A): 3D music-reactive particles — pure helpers
     - Instant 0-MB heuristic depth map + bounded LRU cache
     - Offline bass / mid / treble band extraction + #49 beat grid sampling
     - Quality tiers + auto-FPS downgrade guard
     - Beat-timed slide-to-slide morph curves & orbit clamping
     ========================================================================= */

  var PARTICLE_DEPTH_DEFAULT_MAX_DIM = 256;
  var PARTICLE_AUDIO_FPS = 50;
  var PARTICLE_QUALITY_ORDER = ['low', 'medium', 'high'];
  var PARTICLE_QUALITY_TIERS = {
    low:    { id: 'low',    label: 'Low (~60k)',    cols: 320, rows: 180, points: 320 * 180, maxDpr: 1.5 },
    medium: { id: 'medium', label: 'Medium (~130k)', cols: 480, rows: 270, points: 480 * 270, maxDpr: 1.75 },
    high:   { id: 'high',   label: 'High (~250k)',  cols: 640, rows: 360, points: 640 * 360, maxDpr: 2.0 }
  };
  var PARTICLE_ORBIT_LIMITS = {
    maxYawDeg: 35,
    maxPitchDeg: 25,
    minZoom: 0.55,
    maxZoom: 2.2
  };

  function clamp01(v) {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
  }

  function boxBlur2D(src, width, height, radius) {
    var n = width * height;
    var tmp = new Float32Array(n);
    var dst = new Float32Array(n);
    var r = Math.max(1, radius | 0);
    var x, y, k, sum, cnt, idx;
    // Horizontal pass
    for (y = 0; y < height; y++) {
      var row = y * width;
      for (x = 0; x < width; x++) {
        sum = 0; cnt = 0;
        var x0 = x - r < 0 ? 0 : x - r;
        var x1 = x + r >= width ? width - 1 : x + r;
        for (k = x0; k <= x1; k++) { sum += src[row + k]; cnt++; }
        tmp[row + x] = sum / cnt;
      }
    }
    // Vertical pass
    for (x = 0; x < width; x++) {
      for (y = 0; y < height; y++) {
        sum = 0; cnt = 0;
        var y0 = y - r < 0 ? 0 : y - r;
        var y1 = y + r >= height ? height - 1 : y + r;
        for (k = y0; k <= y1; k++) { sum += tmp[k * width + x]; cnt++; }
        idx = y * width + x;
        dst[idx] = sum / cnt;
      }
    }
    return dst;
  }

  /** Instant 0-MB heuristic pseudo-depth from RGBA pixels.
      Combines luminance, blurred luminance, Sobel gradient edges, and a
      centre/lower-frame prior. Always returns finite values normalized to [0, 1]. */
  function computeHeuristicDepth(rgba, width, height, opts) {
    var w = Math.floor(Number(width) || 0);
    var h = Math.floor(Number(height) || 0);
    if (w <= 0 || h <= 0 || !rgba || rgba.length < w * h * 4) {
      return { width: 0, height: 0, data: new Float32Array(0), source: 'empty' };
    }
    var n = w * h;
    if (n === 1) {
      var single = new Float32Array(1);
      single[0] = 0.5;
      return { width: 1, height: 1, data: single, source: 'heuristic' };
    }
    var o = opts || {};
    var wLuma = Number.isFinite(o.lumaWeight) ? o.lumaWeight : 0.30;
    var wBlur = Number.isFinite(o.blurWeight) ? o.blurWeight : 0.25;
    var wEdge = Number.isFinite(o.edgeWeight) ? o.edgeWeight : 0.20;
    var wPrior = Number.isFinite(o.priorWeight) ? o.priorWeight : 0.25;

    var luma = new Float32Array(n);
    var i, x, y;
    for (i = 0; i < n; i++) {
      var p = i * 4;
      luma[i] = (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) / 255;
    }

    var blurRadius = Math.max(1, Math.min(4, Math.round(Math.min(w, h) / 64)));
    var lumaBlur = boxBlur2D(luma, w, h, blurRadius);

    // Sobel gradient magnitude (clamped border sampling)
    var edge = new Float32Array(n);
    var maxEdge = 0;
    for (y = 0; y < h; y++) {
      var ym = y > 0 ? y - 1 : 0;
      var yp = y + 1 < h ? y + 1 : h - 1;
      for (x = 0; x < w; x++) {
        var xm = x > 0 ? x - 1 : 0;
        var xp = x + 1 < w ? x + 1 : w - 1;
        var tl = luma[ym * w + xm], tc = luma[ym * w + x], tr = luma[ym * w + xp];
        var ml = luma[y * w + xm],                         mr = luma[y * w + xp];
        var bl = luma[yp * w + xm], bc = luma[yp * w + x], br = luma[yp * w + xp];
        var gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        var gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        var mag = Math.sqrt(gx * gx + gy * gy);
        edge[y * w + x] = mag;
        if (mag > maxEdge) maxEdge = mag;
      }
    }
    var invEdge = maxEdge > 1e-6 ? 1 / maxEdge : 0;

    // Combine luminance + blurred luminance + normalized Sobel edge + centre/lower-frame prior
    var raw = new Float32Array(n);
    var denomX = w > 1 ? w - 1 : 1;
    var denomY = h > 1 ? h - 1 : 1;
    for (y = 0; y < h; y++) {
      var ny = h > 1 ? (y / denomY - 0.58) : 0;
      for (x = 0; x < w; x++) {
        var nx = w > 1 ? (x / denomX - 0.5) : 0;
        var prior = Math.exp(-(nx * nx * 2.2 + ny * ny * 2.0));
        var idx = y * w + x;
        raw[idx] = wLuma * luma[idx] + wBlur * lumaBlur[idx] + wEdge * (edge[idx] * invEdge) + wPrior * prior;
      }
    }

    var smooth = boxBlur2D(raw, w, h, 1);

    // Normalize to [0, 1]
    var minV = Infinity, maxV = -Infinity;
    for (i = 0; i < n; i++) {
      var v = smooth[i];
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    var span = maxV - minV;
    var out = new Float32Array(n);
    if (span < 1e-6) {
      for (i = 0; i < n; i++) out[i] = 0.5;
    } else {
      for (i = 0; i < n; i++) out[i] = clamp01((smooth[i] - minV) / span);
    }
    return { width: w, height: h, data: out, source: 'heuristic' };
  }

  /** Flat depth fallback (e.g. cross-origin/tainted image where getImageData fails). */
  function flatDepthMap(width, height, value) {
    var w = Math.max(1, Math.floor(Number(width) || 1));
    var h = Math.max(1, Math.floor(Number(height) || 1));
    var v = clamp01(Number.isFinite(value) ? value : 0.5);
    var data = new Float32Array(w * h);
    for (var i = 0; i < data.length; i++) data[i] = v;
    return { width: w, height: h, data: data, source: 'flat' };
  }

  /** Deterministic cache key for a slide's depth map. */
  function depthCacheKey(slide) {
    if (!slide) return '';
    if (typeof slide === 'string') return 's:' + slide;
    var id = slide.id != null ? String(slide.id) : (slide.path || slide.name || slide.url || '');
    var size = slide.size != null ? String(slide.size) : (slide.file && slide.file.size != null ? String(slide.file.size) : '');
    var mtime = slide.lastModified != null ? String(slide.lastModified)
      : (slide.mtime != null ? String(slide.mtime)
        : (slide.file && slide.file.lastModified != null ? String(slide.file.lastModified) : ''));
    var dim = (slide.width && slide.height) ? (slide.width + 'x' + slide.height) : '';
    return [id, size, mtime, dim].join('|');
  }

  /** Bounded LRU cache for computed depth maps. */
  function createDepthCache(maxEntries) {
    var cap = Math.max(1, Math.floor(Number(maxEntries) || 16));
    var map = new Map();
    return {
      get: function (key) {
        if (!key || !map.has(key)) return null;
        var val = map.get(key);
        map.delete(key);
        map.set(key, val);
        return val;
      },
      set: function (key, val) {
        if (!key) return;
        if (map.has(key)) map.delete(key);
        map.set(key, val);
        while (map.size > cap) {
          var oldest = map.keys().next().value;
          map.delete(oldest);
        }
      },
      has: function (key) { return !!(key && map.has(key)); },
      delete: function (key) { return !!(key && map.delete(key)); },
      clear: function () { map.clear(); },
      size: function () { return map.size; },
      capacity: cap
    };
  }

  /** Offline audio band extraction (bass ~20-150 Hz, mid ~150-2000 Hz, treble ~2000 Hz+)
      plus local bass-onset pulse fallback when no #49 beat grid is usable.
      Runs on mono Float32Array samples without touching live #musicAudio. */
  function extractAudioBands(samples, sampleRate, opts) {
    var o = opts || {};
    var fps = Math.max(10, Math.min(120, Math.floor(Number(o.fps) || PARTICLE_AUDIO_FPS)));
    var sr = Number(sampleRate) || 0;
    if (!samples || !samples.length || sr <= 0) {
      return {
        fps: fps,
        duration: 0,
        frames: 0,
        bass: new Float32Array(0),
        mid: new Float32Array(0),
        treble: new Float32Array(0),
        onset: new Float32Array(0)
      };
    }

    var n = samples.length;
    var hop = Math.max(1, Math.round(sr / fps));
    var frames = Math.max(1, Math.ceil(n / hop));
    var rawBass = new Float32Array(frames);
    var rawMid = new Float32Array(frames);
    var rawTreble = new Float32Array(frames);

    // Independent 2-pole RC lowpass (150 Hz), bandpass (150-2000 Hz), and highpass (2000 Hz)
    var dt = 1 / sr;
    var rc150 = 1 / (2 * Math.PI * 150);
    var aLp150 = dt / (rc150 + dt);
    var aHp150 = rc150 / (rc150 + dt);
    var rc2000 = 1 / (2 * Math.PI * 2000);
    var aLp2000 = dt / (rc2000 + dt);
    var aHp2000 = rc2000 / (rc2000 + dt);

    var lp150a = 0, lp150b = 0;
    var hp150a = 0, hp150aPrevX = 0, hp150b = 0, hp150bPrevX = 0;
    var midLpA = 0, midLpB = 0;
    var hp2000a = 0, hp2000aPrevX = 0, hp2000b = 0, hp2000bPrevX = 0;

    for (var f = 0; f < frames; f++) {
      var start = f * hop;
      var end = start + hop;
      if (end > n) end = n;
      var count = end - start;
      if (count <= 0) break;
      var sb = 0, sm = 0, st = 0;
      for (var i = start; i < end; i++) {
        var x = samples[i];
        // Bass: 2-pole LP at 150 Hz
        lp150a += aLp150 * (x - lp150a);
        lp150b += aLp150 * (lp150a - lp150b);
        // Mid: 2-pole HP at 150 Hz -> 2-pole LP at 2000 Hz
        hp150a = aHp150 * (hp150a + x - hp150aPrevX);
        hp150aPrevX = x;
        hp150b = aHp150 * (hp150b + hp150a - hp150bPrevX);
        hp150bPrevX = hp150a;
        midLpA += aLp2000 * (hp150b - midLpA);
        midLpB += aLp2000 * (midLpA - midLpB);
        // Treble: 2-pole HP at 2000 Hz
        hp2000a = aHp2000 * (hp2000a + x - hp2000aPrevX);
        hp2000aPrevX = x;
        hp2000b = aHp2000 * (hp2000b + hp2000a - hp2000bPrevX);
        hp2000bPrevX = hp2000a;

        sb += lp150b * lp150b;
        sm += midLpB * midLpB;
        st += hp2000b * hp2000b;
      }
      rawBass[f] = Math.sqrt(sb / count);
      rawMid[f] = Math.sqrt(sm / count);
      rawTreble[f] = Math.sqrt(st / count);
    }

    function normalizeAndSmooth(arr, attack, release) {
      var peak = 0;
      for (var i = 0; i < arr.length; i++) {
        if (arr[i] > peak) peak = arr[i];
      }
      var out = new Float32Array(arr.length);
      if (peak < 1e-5) return out;
      // Use 95th percentile (approximated via sorted copy) to avoid single-spike crushing
      var sorted = Array.prototype.slice.call(arr).sort(function (a, b) { return a - b; });
      var ref = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
      var denom = Math.max(ref, peak * 0.5, 1e-4);
      var env = 0;
      for (var j = 0; j < arr.length; j++) {
        var v = clamp01(arr[j] / denom);
        env += (v > env ? attack : release) * (v - env);
        out[j] = clamp01(env);
      }
      return out;
    }

    var bass = normalizeAndSmooth(rawBass, 0.50, 0.14);
    var mid = normalizeAndSmooth(rawMid, 0.45, 0.15);
    var treble = normalizeAndSmooth(rawTreble, 0.55, 0.18);

    // Local bass-onset envelope for fallback when no #49 beat grid exists
    var onset = new Float32Array(frames);
    var onsetEnv = 0;
    for (var k = 0; k < frames; k++) {
      var prev = k > 0 ? bass[k - 1] : 0;
      var rise = Math.max(0, (bass[k] - prev) * 3.5);
      onsetEnv = Math.max(rise, onsetEnv * 0.80);
      onset[k] = clamp01(onsetEnv);
    }

    return {
      fps: fps,
      duration: n / sr,
      frames: frames,
      bass: bass,
      mid: mid,
      treble: treble,
      onset: onset
    };
  }

  /** Time-lookup helper returning { bass, mid, treble, beatPulse, ambient } at playback time now (sec).
      Uses #49 beat grid when usable; otherwise falls back to offline bass onsets.
      Safe zero/ambient fallback when paused or no music is loaded. */
  function sampleAudioFeatures(opts) {
    var o = opts || {};
    var track = o.track || null;
    var grid = o.grid || null;
    var playing = o.playing !== false;
    var nowSec = Number(o.now) || 0;
    var offsetMs = Number(o.offsetMs) || 0;
    var t = nowSec - offsetMs / 1000;

    if (!playing || (!track && !beatGridUsable(grid))) {
      return { bass: 0, mid: 0, treble: 0, beatPulse: 0, ambient: true };
    }

    var bass = 0, mid = 0, treble = 0, fallbackOnset = 0;
    var hasTrack = !!(track && track.frames > 0 && track.fps > 0);
    if (hasTrack) {
      var pos = t * track.fps;
      if (pos < 0) pos = 0;
      var maxIdx = track.frames - 1;
      if (pos >= maxIdx) {
        bass = track.bass[maxIdx];
        mid = track.mid[maxIdx];
        treble = track.treble[maxIdx];
        fallbackOnset = track.onset ? track.onset[maxIdx] : 0;
      } else {
        var i0 = Math.floor(pos);
        var i1 = i0 + 1;
        var frac = pos - i0;
        bass = track.bass[i0] + (track.bass[i1] - track.bass[i0]) * frac;
        mid = track.mid[i0] + (track.mid[i1] - track.mid[i0]) * frac;
        treble = track.treble[i0] + (track.treble[i1] - track.treble[i0]) * frac;
        if (track.onset) {
          fallbackOnset = track.onset[i0] + (track.onset[i1] - track.onset[i0]) * frac;
        }
      }
    }

    var beatPulse = fallbackOnset;
    if (beatGridUsable(grid) && grid.period > 0) {
      var k = Math.floor((t - grid.offset) / grid.period);
      var lastBeat = grid.offset + k * grid.period;
      var dt = t - lastBeat;
      if (dt >= 0 && dt < grid.period) {
        beatPulse = Math.exp(-dt / 0.11);
      } else {
        beatPulse = 0;
      }
    }

    return {
      bass: clamp01(bass),
      mid: clamp01(mid),
      treble: clamp01(treble),
      beatPulse: clamp01(beatPulse),
      ambient: !hasTrack && !beatGridUsable(grid)
    };
  }

  /** Step quality tier by delta (-1 or +1), clamped to ['low', 'medium', 'high']. */
  function stepParticleQuality(tier, delta) {
    var idx = PARTICLE_QUALITY_ORDER.indexOf(tier);
    if (idx < 0) idx = 1; // default medium
    var next = Math.max(0, Math.min(PARTICLE_QUALITY_ORDER.length - 1, idx + (delta | 0)));
    return PARTICLE_QUALITY_ORDER[next];
  }

  /** Auto-FPS downgrade guard: drops quality tier when median frame time exceeds
      thresholdMs (default 20 ms) over windowMs (default 2000 ms). */
  function createFpsGuard(opts) {
    var o = opts || {};
    var tier = PARTICLE_QUALITY_TIERS[o.initialTier] ? o.initialTier : 'medium';
    var auto = o.auto !== false;
    var thresholdMs = Number.isFinite(o.thresholdMs) && o.thresholdMs > 0 ? o.thresholdMs : 20;
    var windowMs = Number.isFinite(o.windowMs) && o.windowMs > 0 ? o.windowMs : 2000;
    var samples = [];
    var windowStart = null;
    var lastMedianMs = 16.67;

    function computeMedian(arr) {
      if (!arr.length) return 16.67;
      var s = arr.slice().sort(function (a, b) { return a - b; });
      var m = Math.floor(s.length / 2);
      return (s.length % 2 === 1) ? s[m] : (s[m - 1] + s[m]) * 0.5;
    }

    return {
      recordFrame: function (dtMs, nowMs) {
        var dt = Number(dtMs);
        var now = Number(nowMs);
        if (!Number.isFinite(dt) || dt <= 0 || dt > 1000) {
          return { tier: tier, downgraded: false, medianMs: lastMedianMs, fps: lastMedianMs > 0 ? 1000 / lastMedianMs : 60 };
        }
        if (windowStart === null) windowStart = Number.isFinite(now) ? now : 0;
        samples.push(dt);
        if (samples.length > 240) samples.shift();
        lastMedianMs = computeMedian(samples);
        var elapsed = Number.isFinite(now) ? (now - windowStart) : (samples.length * lastMedianMs);
        var downgraded = false;
        if (auto && elapsed >= windowMs && samples.length >= 10) {
          if (lastMedianMs > thresholdMs && tier !== 'low') {
            tier = stepParticleQuality(tier, -1);
            downgraded = true;
          }
          samples = [];
          windowStart = Number.isFinite(now) ? now : 0;
        }
        return {
          tier: tier,
          downgraded: downgraded,
          medianMs: lastMedianMs,
          fps: lastMedianMs > 0 ? 1000 / lastMedianMs : 60
        };
      },
      setTier: function (nextTier, manual) {
        if (PARTICLE_QUALITY_TIERS[nextTier]) tier = nextTier;
        if (manual === true) auto = false;
        else if (manual === false) auto = true;
        samples = [];
        windowStart = null;
      },
      setAuto: function (isAuto) {
        auto = !!isAuto;
        samples = [];
        windowStart = null;
      },
      getState: function () {
        return {
          tier: tier,
          auto: auto,
          medianMs: lastMedianMs,
          fps: lastMedianMs > 0 ? 1000 / lastMedianMs : 60
        };
      }
    };
  }

  /** Slide-to-slide morph curve: smooth interpolation endpoints (0 -> 1) and
      scatter envelope (0 at endpoints, peak at beatPeakFrac when beat-aligned). */
  function computeMorphProgress(opts) {
    var o = opts || {};
    var durationMs = Math.max(1, Number(o.durationMs) || 600);
    var elapsedMs = Number(o.elapsedMs) || 0;
    var u = clamp01(elapsedMs / durationMs);
    var mix = u * u * (3 - 2 * u); // smoothstep
    var beatAligned = !!o.beatAligned;
    var peakFrac = Number.isFinite(o.beatPeakFrac) ? Math.max(0.15, Math.min(0.85, o.beatPeakFrac)) : 0.5;
    var scatter;
    if (u <= 0 || u >= 1) {
      scatter = 0;
    } else if (beatAligned) {
      var d = (u - peakFrac) / 0.18;
      var taper = Math.sin(Math.PI * u);
      scatter = clamp01(Math.exp(-d * d) * Math.min(1, taper * 2.5));
    } else {
      scatter = Math.sin(Math.PI * u);
    }
    return { raw: u, mix: mix, scatter: scatter };
  }

  /** Plan morph timing relative to the #49 beat grid so peak scatter lands on the beat. */
  function planBeatMorphStart(opts) {
    var o = opts || {};
    var durationMs = Math.max(150, Math.min(2000, Number(o.durationMs) || 600));
    var grid = o.grid || null;
    var nowSec = Number(o.nowSec) || 0;
    var offsetMs = Number(o.offsetMs) || 0;
    if (!beatGridUsable(grid) || !(grid.period > 0)) {
      return { beatAligned: false, beatPeakFrac: 0.5, durationMs: durationMs };
    }
    var t = nowSec - offsetMs / 1000;
    var k = Math.ceil((t - grid.offset) / grid.period);
    var nextBeat = grid.offset + k * grid.period;
    var msToBeat = (nextBeat - t) * 1000;
    if (msToBeat >= 40 && msToBeat <= durationMs * 0.85) {
      return {
        beatAligned: true,
        beatPeakFrac: Math.max(0.15, Math.min(0.85, msToBeat / durationMs)),
        durationMs: durationMs
      };
    }
    return { beatAligned: true, beatPeakFrac: 0.5, durationMs: durationMs };
  }

  /** Clamp orbit yaw/pitch/zoom within comfortable viewing bounds. */
  function clampParticleOrbit(orbit) {
    var o = orbit || {};
    var yaw = Number(o.yawDeg) || 0;
    var pitch = Number(o.pitchDeg) || 0;
    var zoom = Number.isFinite(o.zoom) ? o.zoom : 1;
    return {
      yawDeg: Math.max(-PARTICLE_ORBIT_LIMITS.maxYawDeg, Math.min(PARTICLE_ORBIT_LIMITS.maxYawDeg, yaw)),
      pitchDeg: Math.max(-PARTICLE_ORBIT_LIMITS.maxPitchDeg, Math.min(PARTICLE_ORBIT_LIMITS.maxPitchDeg, pitch)),
      zoom: Math.max(PARTICLE_ORBIT_LIMITS.minZoom, Math.min(PARTICLE_ORBIT_LIMITS.maxZoom, zoom))
    };
  }


  /* ============================================================================
     Phase 2 (PR B): Carry-forward cleanups, AI Depth Anything V2 Small helpers,
     and deterministic offline MP4 render timeline math
     ============================================================================ */

  var DEPTH_MODEL_DEFAULTS = {
    inputSize: 252,
    nativeInputSize: 518,
    patchMultiple: 14,
    inputName: 'pixel_values',
    outputName: 'predicted_depth',
    mean: [0.485, 0.456, 0.406],
    std: [0.229, 0.224, 0.225]
  };

  var DEPTH_MODES = ['auto', 'ai', 'heuristic'];

  function resolveDepthMode(mode) {
    return DEPTH_MODES.indexOf(mode) >= 0 ? mode : 'auto';
  }

  /** True LRU cache for offline music energy tracks (re-inserts on get & set). */
  function createEnergyTrackCache(maxEntries) {
    var limit = Math.max(1, Math.floor(Number(maxEntries) || 24));
    var map = new Map();
    return {
      get: function (key) {
        if (!key || !map.has(key)) return null;
        var val = map.get(key);
        map.delete(key);
        map.set(key, val);
        return val;
      },
      set: function (key, val) {
        if (!key) return;
        if (map.has(key)) map.delete(key);
        map.set(key, val);
        while (map.size > limit) {
          var oldest = map.keys().next().value;
          map.delete(oldest);
        }
      },
      has: function (key) {
        return !!(key && map.has(key));
      },
      clear: function () {
        map.clear();
      },
      size: function () {
        return map.size;
      },
      keys: function () {
        return Array.from(map.keys());
      }
    };
  }

  /** Gate QA-only hooks (e.g. setTestAudioOverride) behind explicit QA opt-in. */
  function isQaModeEnabled(opts) {
    var o = opts || {};
    if (o.qaGlobal === true) return true;
    var search = typeof o.search === 'string' ? o.search : '';
    if (search) {
      var q = search.charAt(0) === '?' ? search.slice(1) : search;
      var parts = q.split('&');
      for (var i = 0; i < parts.length; i++) {
        var kv = parts[i].split('=');
        if (kv[0] === 'qa' && (kv[1] === '1' || kv[1] === 'true')) return true;
      }
    }
    return false;
  }

  /** Decide whether capture-phase particle keys (r/R/[ / ]) should be intercepted. */
  function shouldInterceptParticleKey(opts) {
    var o = opts || {};
    if (!o.enabled || o.detached) return false;
    if (o.shortcutEditorListening || o.shortcutEditorOpen) return false;
    var tag = o.targetTag ? String(o.targetTag).toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || o.isContentEditable) return false;
    if (o.ctrlKey || o.metaKey || o.altKey) return false;
    var k = o.key;
    return k === 'r' || k === 'R' || k === '[' || k === ']';
  }

  /** Aspect-preserving multiple-of-14 dimensions for Depth Anything V2 Small ONNX input. */
  function computeDepthInputDims(srcW, srcH, maxDim, patchMultiple) {
    var mult = Math.max(1, Math.floor(Number(patchMultiple) || DEPTH_MODEL_DEFAULTS.patchMultiple));
    var cap = Math.max(mult, Math.floor(Number(maxDim) || DEPTH_MODEL_DEFAULTS.inputSize));
    var w = Math.max(1, Math.floor(Number(srcW) || 1));
    var h = Math.max(1, Math.floor(Number(srcH) || 1));
    var scale = Math.min(1, cap / Math.max(w, h));
    var rw = Math.max(mult, Math.round((w * scale) / mult) * mult);
    var rh = Math.max(mult, Math.round((h * scale) / mult) * mult);
    if (rw > cap) rw = Math.max(mult, Math.floor(cap / mult) * mult);
    if (rh > cap) rh = Math.max(mult, Math.floor(cap / mult) * mult);
    return { width: rw, height: rh };
  }

  /** Convert RGBA pixel buffer (width x height) to NCHW Float32Array normalized with ImageNet mean/std. */
  function preprocessDepthImage(rgba, width, height, opts) {
    var w = Math.max(1, width | 0);
    var h = Math.max(1, height | 0);
    var n = w * h;
    var o = opts || {};
    var mean = Array.isArray(o.mean) && o.mean.length === 3 ? o.mean : DEPTH_MODEL_DEFAULTS.mean;
    var std = Array.isArray(o.std) && o.std.length === 3 ? o.std : DEPTH_MODEL_DEFAULTS.std;
    var out = new Float32Array(3 * n);
    var inv255 = 1 / 255;
    var invStd0 = 1 / std[0], invStd1 = 1 / std[1], invStd2 = 1 / std[2];
    var m0 = mean[0], m1 = mean[1], m2 = mean[2];
    for (var i = 0; i < n; i++) {
      var p = i * 4;
      out[i] = ((rgba[p] * inv255) - m0) * invStd0;
      out[n + i] = ((rgba[p + 1] * inv255) - m1) * invStd1;
      out[2 * n + i] = ((rgba[p + 2] * inv255) - m2) * invStd2;
    }
    return out;
  }

  /** Normalize raw ONNX predicted_depth tensor into [0, 1] Float32Array with percentile outlier clipping. */
  function postprocessDepthOutput(rawDepth, width, height, opts) {
    var w = Math.max(1, width | 0);
    var h = Math.max(1, height | 0);
    var n = w * h;
    var out = new Float32Array(n);
    if (!rawDepth || rawDepth.length < n) {
      out.fill(0.5);
      return { width: w, height: h, data: out, source: 'ai-depth-v2-small', min: 0.5, max: 0.5, span: 0 };
    }
    var o = opts || {};
    var invert = !!o.invert;
    var clipPct = typeof o.clipPercentile === 'number' ? Math.max(0, Math.min(0.15, o.clipPercentile)) : 0.01;
    var finite = [];
    for (var i = 0; i < n; i++) {
      var v = rawDepth[i];
      if (Number.isFinite(v)) finite.push(v);
    }
    if (!finite.length) {
      out.fill(0.5);
      return { width: w, height: h, data: out, source: 'ai-depth-v2-small', min: 0.5, max: 0.5, span: 0 };
    }
    finite.sort(function (a, b) { return a - b; });
    var loIdx = Math.min(finite.length - 1, Math.floor(finite.length * clipPct));
    var hiIdx = Math.max(loIdx, Math.min(finite.length - 1, Math.floor(finite.length * (1 - clipPct))));
    var lo = finite[loIdx];
    var hi = finite[hiIdx];
    var span = hi - lo;
    if (!(span > 1e-6)) {
      lo = finite[0];
      hi = finite[finite.length - 1];
      span = hi - lo;
    }
    if (!(span > 1e-6)) {
      out.fill(0.5);
      return { width: w, height: h, data: out, source: 'ai-depth-v2-small', min: lo, max: hi, span: 0 };
    }
    var invSpan = 1 / span;
    for (var j = 0; j < n; j++) {
      var raw = rawDepth[j];
      var norm = Number.isFinite(raw) ? (raw - lo) * invSpan : 0.5;
      if (norm < 0) norm = 0;
      else if (norm > 1) norm = 1;
      out[j] = invert ? (1 - norm) : norm;
    }
    return { width: w, height: h, data: out, source: 'ai-depth-v2-small', min: lo, max: hi, span: span };
  }

  /** Validate scripts/depth-model.pin.json manifest structure & 64-hex SHA-256 pins. */
  function validateDepthPinManifest(manifest) {
    var errors = [];
    var hex64 = /^[0-9a-f]{64}$/i;
    if (!manifest || typeof manifest !== 'object') {
      return { ok: false, errors: ['manifest must be an object'] };
    }
    var m = manifest.model;
    if (!m || typeof m !== 'object') {
      errors.push('missing model section');
    } else {
      if (m.license !== 'Apache-2.0') errors.push('model license must be Apache-2.0');
      if (typeof m.url !== 'string' || !/^https:\/\//.test(m.url)) errors.push('model url must be https');
      if (!hex64.test(String(m.sha256 || ''))) errors.push('model sha256 must be 64 hex chars');
      if (!(typeof m.bytes === 'number' && m.bytes > 0)) errors.push('model bytes must be positive');
      if (typeof m.filename !== 'string' || !m.filename) errors.push('model filename required');
    }
    var r = manifest.runtime;
    if (!r || typeof r !== 'object') {
      errors.push('missing runtime section');
    } else {
      if (r.license !== 'MIT') errors.push('runtime license must be MIT');
      if (typeof r.tarball_url !== 'string' || !/^https:\/\//.test(r.tarball_url)) errors.push('runtime tarball_url must be https');
      if (!hex64.test(String(r.tarball_sha256 || ''))) errors.push('runtime tarball_sha256 must be 64 hex chars');
      if (!Array.isArray(r.files) || r.files.length === 0) {
        errors.push('runtime files list required');
      } else {
        for (var i = 0; i < r.files.length; i++) {
          var f = r.files[i];
          if (!f || !f.filename || !f.archive_path || !hex64.test(String(f.sha256 || ''))) {
            errors.push('runtime file #' + i + ' missing filename/archive_path/sha256');
          }
        }
      }
    }
    return { ok: errors.length === 0, errors: errors };
  }

  /** Deterministic offline MP4 render presets & timeline math. */
  var PARTICLE_RENDER_PRESETS = {
    '720p30': { id: '720p30', label: '720p · 30 fps (Cast)', width: 1280, height: 720, fps: 30 },
    '1080p30': { id: '1080p30', label: '1080p · 30 fps', width: 1920, height: 1080, fps: 30 },
    '720p24': { id: '720p24', label: '720p · 24 fps (Fast)', width: 1280, height: 720, fps: 24 }
  };

  function computeParticleRenderPlan(opts) {
    var o = opts || {};
    var preset = PARTICLE_RENDER_PRESETS[o.preset] || PARTICLE_RENDER_PRESETS['720p30'];
    var width = Math.max(320, Math.min(3840, Math.floor((Number(o.width) || preset.width) / 2) * 2));
    var height = Math.max(240, Math.min(2160, Math.floor((Number(o.height) || preset.height) / 2) * 2));
    var fps = Math.max(10, Math.min(60, Math.round(Number(o.fps) || preset.fps)));
    var slideCount = Math.max(1, Math.floor(Number(o.slideCount) || 1));
    var slideDurationMs = Math.max(500, Math.min(60000, Math.round(Number(o.slideDurationMs) || 4000)));
    var transitionMs = Math.max(0, Math.min(Math.floor(slideDurationMs * 0.5), Math.round(Number(o.transitionMs) || 600)));
    var rawDurationSec = (slideCount * slideDurationMs) / 1000;
    var maxDurationSec = typeof o.maxDurationSec === 'number' && o.maxDurationSec > 0 ? o.maxDurationSec : 300;
    var durationSec = Math.min(rawDurationSec, maxDurationSec);
    var totalFrames = Math.max(1, Math.round(durationSec * fps));
    return {
      width: width,
      height: height,
      fps: fps,
      slideCount: slideCount,
      slideDurationMs: slideDurationMs,
      transitionMs: transitionMs,
      durationSec: durationSec,
      totalFrames: totalFrames
    };
  }

  function frameToTimelineState(frameIndex, plan) {
    var p = plan || computeParticleRenderPlan({});
    var idx = Math.max(0, Math.min(p.totalFrames - 1, Math.floor(Number(frameIndex) || 0)));
    var tSec = idx / p.fps;
    var tMs = tSec * 1000;
    var slideIndex = Math.min(p.slideCount - 1, Math.floor(tMs / p.slideDurationMs));
    var localMs = tMs - slideIndex * p.slideDurationMs;
    var nextSlideIndex = slideIndex + 1 < p.slideCount ? slideIndex + 1 : slideIndex;
    var transStartMs = p.slideDurationMs - p.transitionMs;
    var inTransition = p.slideCount > 1 && nextSlideIndex !== slideIndex && p.transitionMs > 0 && localMs >= transStartMs;
    var morph = inTransition
      ? computeMorphProgress({ elapsedMs: localMs - transStartMs, durationMs: p.transitionMs, beatAligned: false })
      : { raw: 1, mix: 1, scatter: 0 };
    return {
      frameIndex: idx,
      tSec: tSec,
      slideIndex: slideIndex,
      nextSlideIndex: inTransition ? nextSlideIndex : slideIndex,
      inTransition: inTransition,
      morphRaw: morph.raw,
      morphMix: inTransition ? morph.mix : 1,
      morphScatter: inTransition ? morph.scatter : 0
    };
  }

  root.SlideXCore = {
    loadedIndexAfterRemove: loadedIndexAfterRemove,
    BEAT_ANALYZER_VERSION: BEAT_ANALYZER_VERSION,
    BEAT_SYNC_MODES: BEAT_SYNC_MODES,
    onsetEnvelope: onsetEnvelope,
    estimateTempo: estimateTempo,
    buildBeatGrid: buildBeatGrid,
    analyzeBeats: analyzeBeats,
    gridTimes: gridTimes,
    snapToGrid: snapToGrid,
    beatSyncDelayMs: beatSyncDelayMs,
    nextBeatSyncMode: nextBeatSyncMode,
    mixToMono: mixToMono,
    BEAT_MAX_SECONDS: BEAT_MAX_SECONDS,
    tempoMatch: tempoMatch,
    beatSnapDelay: beatSnapDelay,
    BEAT_MIN_CONFIDENCE: BEAT_MIN_CONFIDENCE,
    beatGridUsable: beatGridUsable,
    SYNC_OFFSET_MIN_MS: SYNC_OFFSET_MIN_MS,
    SYNC_OFFSET_MAX_MS: SYNC_OFFSET_MAX_MS,
    clampSyncOffsetMs: clampSyncOffsetMs,
    BEAT_CACHE_MAX: BEAT_CACHE_MAX,
    BEAT_CACHE_KEY_VERSION: BEAT_CACHE_KEY_VERSION,
    BEAT_FINGERPRINT_BYTES: BEAT_FINGERPRINT_BYTES,
    beatCacheKey: beatCacheKey,
    trackStatFrom: trackStatFrom,
    beatFingerprint: beatFingerprint,
    beatCacheEntry: beatCacheEntry,
    beatCacheRead: beatCacheRead,
    beatCacheWrite: beatCacheWrite,
    parseBeatCache: parseBeatCache,
    analysisWorkMs: analysisWorkMs,
    analysisWindowOk: analysisWindowOk,
    beatAnalysisTargets: beatAnalysisTargets,
    AUDIO_EXTS: AUDIO_EXTS,
    audioMimeForPath: audioMimeForPath,
    isAudioPath: isAudioPath,
    trackDisplayName: trackDisplayName,
    clampVolume: clampVolume,
    createAudioQueue: createAudioQueue,
    queueAddTracks: queueAddTracks,
    queueRemoveAt: queueRemoveAt,
    queueStep: queueStep,
    nextRepeatMode: nextRepeatMode,
    soundtrackShouldPlay: soundtrackShouldPlay,
    serializeAudioQueue: serializeAudioQueue,
    parseAudioQueue: parseAudioQueue,
    formatTrackTime: formatTrackTime,
    CROP_VERSION: CROP_VERSION,
    PLAYLIST_SSP_VERSION: PLAYLIST_SSP_VERSION,
    ASPECTS: ASPECTS,
    CLR_DEF: CLR_DEF,
    orientedSize: orientedSize,
    normalizeCrop: normalizeCrop,
    isActiveCrop: isActiveCrop,
    applyAspect: applyAspect,
    displayedRectToRaw: displayedRectToRaw,
    exportSourceRect: exportSourceRect,
    exportPixelSize: exportPixelSize,
    displayedCropPixels: displayedCropPixels,
    exportFormatForSource: exportFormatForSource,
    cropDownloadName: cropDownloadName,
    uniqueExportName: uniqueExportName,
    sidecarFileName: sidecarFileName,
    samePath: samePath,
    isDefaultGrade: isDefaultGrade,
    cropSidecarDocument: cropSidecarDocument,
    parseCropSidecar: parseCropSidecar,
    castMediaHook: castMediaHook,
    containRect: containRect,
    quarterTurn: quarterTurn,
    layoutViewport: layoutViewport,
    clampLimitAxes: clampLimitAxes,
    clampView: clampView,
    clampOrientedView: clampOrientedView,
    placedRect: placedRect,
    zoomToward: zoomToward,
    wholeImageEndpoints: wholeImageEndpoints,
    matIdent: matIdent,
    matScale: matScale,
    matRotate: matRotate,
    applyMatrix: applyMatrix,
    mapPanDelta: mapPanDelta,
    mapFocusPoint: mapFocusPoint,
    paneContentMatrix: paneContentMatrix,
    clampedPanAfterDelta: clampedPanAfterDelta,
    arrowNudgeThenClamp: arrowNudgeThenClamp,
    paneForArrow: paneForArrow,
    arrowGestureMatrix: arrowGestureMatrix,
    zoomFocusInView: zoomFocusInView,
    orientationMatrix: orientationMatrix,
    zoomAtPointer: zoomAtPointer,
    isTextEditingTarget: isTextEditingTarget,
    moreToolsKeyFires: moreToolsKeyFires,
    toolMatches: toolMatches,
    nextMoreToolsOpen: nextMoreToolsOpen,
    resolveKeyMap: resolveKeyMap,
    resolveKeyMapReport: resolveKeyMapReport,
    duplicateDefaultKeys: duplicateDefaultKeys,
    sessionItemCount: sessionItemCount,
    shouldSaveSessionOnClose: shouldSaveSessionOnClose,
    saveBeforeExitThenAck: saveBeforeExitThenAck,
    forgetEmptiedSession: forgetEmptiedSession,
    missingFilesNotice: missingFilesNotice,
    confirmMeansYes: confirmMeansYes,
    resetShortcutsIfConfirmed: resetShortcutsIfConfirmed,
    namedPlaylistsAfterReplace: namedPlaylistsAfterReplace,
    namedPlaylistsAfterDelete: namedPlaylistsAfterDelete,
    itemsAfterLocateConfirm: itemsAfterLocateConfirm,
    rewritePathPrefix: rewritePathPrefix,
    ancestorPrefixes: ancestorPrefixes,
    nextLocateProbes: nextLocateProbes,
    planLocate: planLocate,
    playlistNameKey: playlistNameKey,
    playlistNamesMatch: playlistNamesMatch,
    DEFAULT_IMAGE_DURATION_MS: DEFAULT_IMAGE_DURATION_MS,
    IMAGE_DURATION_CHOICES_MS: IMAGE_DURATION_CHOICES_MS,
    isCastSkipMessage: isCastSkipMessage,
    castBannerText: castBannerText,
    nextIndexSkippingUnsupported: nextIndexSkippingUnsupported,
    savedImageDuration: savedImageDuration,
    resolveImageDuration: resolveImageDuration,
    castPhotoHoldMs: castPhotoHoldMs,
    loadingStatusText: loadingStatusText,
    backgroundLoadStep: backgroundLoadStep,
    buildPlaylistDocument: buildPlaylistDocument,
    normalizePlaylist: normalizePlaylist,
    restoreItemFields: restoreItemFields,
    planSessionRestore: planSessionRestore,
    markMissing: markMissing,
    slideshowItems: slideshowItems,
    isAltBackspaceReset: isAltBackspaceReset,
    willRemovePlaylistItem: willRemovePlaylistItem,
    playlistCountAfterKey: playlistCountAfterKey,
    isHueUpKey: isHueUpKey,
    isZoomInKey: isZoomInKey,
    isZoomOutKey: isZoomOutKey,
    isResetPanKey: isResetPanKey,
    readJpegDate: readJpegDate,
    injectJpegExif: injectJpegExif,
    readPngDate: readPngDate,
    injectPngDate: injectPngDate,
    readDateTaken: readDateTaken,
    copyDateTaken: copyDateTaken,
    joinPath: joinPath,
    STRIP_THUMB_W: STRIP_THUMB_W,
    STRIP_GAP: STRIP_GAP,
    STRIP_PAD_X: STRIP_PAD_X,
    PL_PAD_Y: PL_PAD_Y,
    PL_MEDIA_IMAGE_H: PL_MEDIA_IMAGE_H,
    REORDER_DRAG_THRESHOLD_PX: REORDER_DRAG_THRESHOLD_PX,
    pointerPassedReorderThreshold: pointerPassedReorderThreshold,
    playbackMedia: playbackMedia,
    itemsIndexForPlayback: itemsIndexForPlayback,
    movePlaylistItems: movePlaylistItems,
    PLAYLIST_UNDO_CAP: PLAYLIST_UNDO_CAP,
    undoHistory: undoHistory,
    undoCommit: undoCommit,
    undoStep: undoStep,
    redoStep: redoStep,
    undoKeyAction: undoKeyAction,
    listReorderHit: listReorderHit,
    stackMediaRows: stackMediaRows,
    reorderByHandle: reorderByHandle,
    stripReorderHit: stripReorderHit,
    reorderByStrip: reorderByStrip,
    stepMediaIndex: stepMediaIndex,
    playbackIndexAfterReorder: playbackIndexAfterReorder,
    playbackNames: playbackNames,
    planExplorerFileDrop: planExplorerFileDrop,
    CAST_CONNECT_TIMEOUT_MS: CAST_CONNECT_TIMEOUT_MS,
    UNDOCK_MAIN_WINDOW: UNDOCK_MAIN_WINDOW,
    castFailureMessage: castFailureMessage,
    beginCastConnect: beginCastConnect,
    tickCastConnect: tickCastConnect,
    advanceCastConnect: advanceCastConnect,
    cancelCastConnect: cancelCastConnect,
    failCastConnect: failCastConnect,
    retryCastConnect: retryCastConnect,
    toggleCastDetails: toggleCastDetails,
    withCastLogPath: withCastLogPath,
    castConnectStepTexts: castConnectStepTexts,
    castConnectStepMarks: castConnectStepMarks,
    undockControlShown: undockControlShown,
    SW_EVENTS: SW_EVENTS,
    SW_BEAT_MS: SW_BEAT_MS,
    SW_LINK_TIMEOUT_MS: SW_LINK_TIMEOUT_MS,
    SW_HELLO_RETRY_MS: SW_HELLO_RETRY_MS,
    SW_TOOL_IDS: SW_TOOL_IDS,
    swNormalizeIntent: swNormalizeIntent,
    swApplyOrder: swApplyOrder,
    swIdsToIndices: swIdsToIndices,
    swIndicesToIds: swIndicesToIds,
    createSwHub: createSwHub,
    createSwChild: createSwChild,
    isDockToggleKey: isDockToggleKey,
    swLinkText: swLinkText,
    DRIVE_FIXED: DRIVE_FIXED,
    DRIVE_REMOVABLE: DRIVE_REMOVABLE,
    DRIVE_REMOTE: DRIVE_REMOTE,
    isNetworkSharePath: isNetworkSharePath,
    deviceTargetIsNetwork: deviceTargetIsNetwork,
    driveRefuseMessage: driveRefuseMessage,
    retryCastTarget: retryCastTarget,
    castLinkOpenApplies: castLinkOpenApplies,
    otherSavedPlaylists: otherSavedPlaylists,
    deleteConfirmModel: deleteConfirmModel,
    deleteConfirmRefused: deleteConfirmRefused,
    deleteConfirmText: deleteConfirmText,
    deleteConfirmWarnLine: deleteConfirmWarnLine,
    deleteConfirmKey: deleteConfirmKey,
    applyDeleteChoice: applyDeleteChoice,
    playlistItemMatches: playlistItemMatches,
    removePlaylistMatches: removePlaylistMatches,
    applyPlaylistRemoval: applyPlaylistRemoval,
    PARTICLE_DEPTH_DEFAULT_MAX_DIM: PARTICLE_DEPTH_DEFAULT_MAX_DIM,
    PARTICLE_AUDIO_FPS: PARTICLE_AUDIO_FPS,
    PARTICLE_QUALITY_ORDER: PARTICLE_QUALITY_ORDER,
    PARTICLE_QUALITY_TIERS: PARTICLE_QUALITY_TIERS,
    PARTICLE_ORBIT_LIMITS: PARTICLE_ORBIT_LIMITS,
    computeHeuristicDepth: computeHeuristicDepth,
    flatDepthMap: flatDepthMap,
    depthCacheKey: depthCacheKey,
    createDepthCache: createDepthCache,
    extractAudioBands: extractAudioBands,
    sampleAudioFeatures: sampleAudioFeatures,
    stepParticleQuality: stepParticleQuality,
    createFpsGuard: createFpsGuard,
    computeMorphProgress: computeMorphProgress,
    planBeatMorphStart: planBeatMorphStart,
    clampParticleOrbit: clampParticleOrbit,
    DEPTH_MODEL_DEFAULTS: DEPTH_MODEL_DEFAULTS,
    DEPTH_MODES: DEPTH_MODES,
    resolveDepthMode: resolveDepthMode,
    createEnergyTrackCache: createEnergyTrackCache,
    isQaModeEnabled: isQaModeEnabled,
    shouldInterceptParticleKey: shouldInterceptParticleKey,
    computeDepthInputDims: computeDepthInputDims,
    preprocessDepthImage: preprocessDepthImage,
    postprocessDepthOutput: postprocessDepthOutput,
    validateDepthPinManifest: validateDepthPinManifest,
    PARTICLE_RENDER_PRESETS: PARTICLE_RENDER_PRESETS,
    computeParticleRenderPlan: computeParticleRenderPlan,
    frameToTimelineState: frameToTimelineState
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
