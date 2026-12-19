import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const context = { console, Uint8Array, Float32Array, Float64Array, Date, Object, Math, String, Number, Array };
context.globalThis = context;
vm.runInNewContext(fs.readFileSync(new URL('./slidex-core.js', import.meta.url), 'utf8'), context);
const C = context.SlideXCore;

const KB = [
  { fs: 1.0, ts: 1.15, fx: 0, fy: 0, tx: -3, ty: -3 },
  { fs: 1.15, ts: 1.0, fx: -3, fy: -3, tx: 0, ty: 0 },
  { fs: 1.0, ts: 1.12, fx: 3, fy: 3, tx: -2, ty: -2 },
  { fs: 1.12, ts: 1.0, fx: -2, fy: 2, tx: 2, ty: -2 },
  { fs: 1.0, ts: 1.1, fx: -4, fy: 0, tx: 4, ty: 0 }
];
const ASPECTS = ['free', '16:9', '4:3', '1:1', '9:16'];

test('export size follows the displayed frame for EXIF orientations 1–8', () => {
  const rawW = 4000, rawH = 3001;
  const crop = { x: 0.1, y: 0.2, w: 0.3333, h: 0.4, aspect: 'free' };
  for (let o = 1; o <= 8; o++) {
    const d = C.orientedSize(rawW, rawH, o);
    if (o >= 5) { assert.equal(d.w, rawH); assert.equal(d.h, rawW); }
    else { assert.equal(d.w, rawW); assert.equal(d.h, rawH); }
    const size = C.exportPixelSize(rawW, rawH, o, crop);
    assert.ok(Math.abs(size.width - crop.w * d.w) < 1, `w ori ${o}`);
    assert.ok(Math.abs(size.height - crop.h * d.h) < 1, `h ori ${o}`);
    const full = C.exportPixelSize(rawW, rawH, o, { x: 0, y: 0, w: 1, h: 1 });
    assert.equal(full.width, d.w);
    assert.equal(full.height, d.h);
    const raw = C.displayedRectToRaw(0, 0, d.w, d.h, rawW, rawH, o);
    assert.ok(Math.abs(raw.w - rawW) < 1e-6 && Math.abs(raw.h - rawH) < 1e-6, `raw ori ${o}`);
  }
});

test('aspect presets lock the displayed crop for every EXIF orientation', () => {
  const frames = [];
  for (let o = 1; o <= 8; o++) frames.push([4000, 3000, o]);
  for (const [rawW, rawH, o] of frames) {
    const d = C.orientedSize(rawW, rawH, o);
    for (const aspect of ASPECTS) {
      const crop = C.applyAspect({ x: 0, y: 0, w: 1, h: 1 }, aspect, d.w, d.h);
      assert.ok(crop.x >= -1e-9 && crop.y >= -1e-9);
      assert.ok(crop.x + crop.w <= 1 + 1e-6 && crop.y + crop.h <= 1 + 1e-6);
      assert.equal(crop.aspect, aspect);
      if (aspect === 'free') continue;
      const px = C.displayedCropPixels(rawW, rawH, o, crop);
      const got = px.w / px.h;
      const want = C.ASPECTS[aspect];
      assert.ok(Math.abs(got - want) / want < 0.02, `${aspect} ori ${o} got ${got}`);
      const size = C.exportPixelSize(rawW, rawH, o, crop);
      assert.ok(Math.abs(size.width - px.w) < 1);
      assert.ok(Math.abs(size.height - px.h) < 1);
    }
  }
});

test('portrait orientation 6 maps a displayed top crop onto the stored pixels', () => {
  // 4000x3000 stored, orientation 6 displays as 3000x4000.
  const crop = { x: 0, y: 0, w: 1, h: 0.5, aspect: 'free' };
  const size = C.exportPixelSize(4000, 3000, 6, crop);
  assert.equal(size.width, 3000);
  assert.equal(size.height, 2000);
  const src = C.exportSourceRect(4000, 3000, 6, crop);
  assert.ok(Math.abs(src.sw - 2000) < 1);
  assert.ok(Math.abs(src.sh - 3000) < 1);
});

test('unique export names add (2) and never reuse the original', () => {
  assert.equal(C.cropDownloadName('Vacation.jpg', 'jpg'), 'Vacation_crop.jpg');
  assert.equal(C.cropDownloadName('shot.PNG', 'png'), 'shot_crop.png');
  assert.equal(C.uniqueExportName('Vacation_crop.jpg', []), 'Vacation_crop.jpg');
  assert.equal(C.uniqueExportName('Vacation_crop.jpg', ['Vacation_crop.jpg']), 'Vacation_crop (2).jpg');
  assert.equal(
    C.uniqueExportName('Vacation_crop.jpg', ['Vacation_crop.jpg', 'Vacation_crop (2).jpg']),
    'Vacation_crop (3).jpg'
  );
  assert.equal(C.uniqueExportName('Vacation_crop.jpg', ['vacation_crop.jpg']), 'Vacation_crop (2).jpg');
  assert.notEqual(C.cropDownloadName('Vacation.jpg', 'jpg'), 'Vacation.jpg');
  assert.equal(C.sidecarFileName('Vacation.jpg'), 'Vacation.jpg.sspcrop.json');
  assert.equal(C.samePath('G:\\Photos\\a.jpg', 'g:/photos/a.jpg'), true);
  assert.equal(C.samePath('G:\\Photos\\a.jpg', 'G:\\Photos\\a_crop.jpg'), false);
});

test('HEIC and JPEG export as JPEG, PNG stays PNG', () => {
  assert.equal(C.exportFormatForSource('a.heic', '').ext, 'jpg');
  assert.equal(C.exportFormatForSource('a.HEIC', 'image/heic').quality, 0.95);
  assert.equal(C.exportFormatForSource('a.jpg', 'image/jpeg').ext, 'jpg');
  assert.equal(C.exportFormatForSource('a.png', 'image/png').ext, 'png');
});

test('broken crop sidecars are ignored', () => {
  assert.equal(C.parseCropSidecar('not json'), null);
  assert.equal(C.parseCropSidecar('{"sspCropVersion":1}'), null);
  assert.equal(C.parseCropSidecar('{"sspCropVersion":2,"crop":{"x":0,"y":0,"w":1,"h":1}}'), null);
  const ok = C.parseCropSidecar('{"sspCropVersion":1,"crop":{"x":0.1,"y":0.2,"w":0.5,"h":0.4,"aspect":"16:9"}}');
  assert.equal(ok.aspect, '16:9');
  assert.ok(Math.abs(ok.w - 0.5) < 1e-9);
});

test('playlist round trip keeps order, crop, grade, timing, and Ken Burns', () => {
  const doc = C.buildPlaylistDocument({
    name: 'Weekend',
    savedAt: 1700000000000,
    kb: { enabled: true, zoomInt: 4, panInt: 4, direction: 'mix', easing: 'ease' },
    items: [
      { type: 'folder', id: 'f1', name: 'Day', open: true },
      {
        id: 'a', type: 'image', name: 'portrait.jpg', path: 'G:\\Photos\\portrait.jpg',
        clr: { b: 110, c: 100, s: 120, h: 5, hl: 0, sh: 0, g: 100, shp: 110 },
        customDur: 8000, kbPreset: 2, zoom: 1.05, panX: 0, panY: 0, rotation: 0,
        crop: { x: 0.1, y: 0.05, w: 0.8, h: 0.9, aspect: '4:3' }
      },
      {
        id: 'b', type: 'video', name: 'clip.mp4', path: 'G:\\Photos\\clip.mp4',
        clr: C.CLR_DEF, customDur: undefined, kbPreset: -1, crop: null
      }
    ]
  });
  assert.equal(doc.sspVersion, 1);
  const back = C.normalizePlaylist(JSON.parse(JSON.stringify(doc)));
  assert.equal(back.name, 'Weekend');
  assert.equal(back.items[0].type, 'folder');
  assert.deepEqual(back.items.map(it => it.path || it.name), ['Day', 'G:\\Photos\\portrait.jpg', 'G:\\Photos\\clip.mp4']);
  const a = C.restoreItemFields(back.items[1]);
  assert.equal(a.customDur, 8000);
  assert.equal(a.kbPreset, 2);
  assert.equal(a.clr.b, 110);
  assert.equal(a.clr.shp, 110);
  assert.ok(Math.abs(a.crop.w - 0.8) < 1e-9);
  assert.equal(a.crop.aspect, '4:3');
  const b = C.restoreItemFields(back.items[2]);
  assert.equal(b.kbPreset, -1);
  assert.equal(b.crop, null);
});

test('legacy SlideX and SlideShowX playlist JSON loads', () => {
  const slideshowx = {
    version: 2,
    items: [{
      id: 'old', type: 'image', name: 'lake.jpg', path: 'D:\\lake.jpg',
      imageUpdates: { clr: { b: 90 }, customDur: 3000, kbPreset: 0 }
    }]
  };
  const legacy = C.normalizePlaylist(slideshowx);
  assert.equal(legacy.sspVersion, 1);
  const item = C.restoreItemFields(legacy.items[0]);
  assert.equal(item.path, 'D:\\lake.jpg');
  assert.equal(item.customDur, 3000);
  assert.equal(item.kbPreset, 0);
  assert.equal(item.clr.b, 90);

  const slidex = {
    sspVersion: 1, version: 2, name: 'Trip',
    items: [{ type: 'image', name: 'a.jpg', path: 'G:\\a.jpg', imageUpdates: { crop: { x: 0, y: 0, w: 0.5, h: 1, aspect: 'free' } } }]
  };
  const cur = C.normalizePlaylist(slidex);
  assert.equal(cur.sspVersion, 1);
  assert.equal(C.restoreItemFields(cur.items[0]).crop.w, 0.5);
  assert.throws(() => C.normalizePlaylist({ name: 'nope' }));
});

test('session restore counts one file missing from disk and ignores entries with no path', () => {
  const items = [
    { type: 'folder', name: 'F' },
    { id: 'a', type: 'image', name: 'here.jpg', path: 'D:\\here.jpg' },
    { id: 'b', type: 'image', name: 'gone.jpg', path: '\\\\AX03\\share\\gone.jpg' },
    { id: 'c', type: 'image', name: 'nopath.jpg' }
  ];
  const plan = C.planSessionRestore(items, (p) => p === 'D:\\here.jpg');
  assert.equal(plan.missing, 1);
  assert.equal(C.missingFilesNotice(plan.missing), "1 file couldn't be found");
  assert.equal(plan.items.length, 4);
  assert.equal(plan.items[1].missing, false);
  assert.equal(plan.items[2].missing, true);
  assert.equal(plan.items[2].unavailable, true);
  assert.equal(plan.items[2].path, '\\\\AX03\\share\\gone.jpg');
  assert.ok(!plan.items[3].missing);
  assert.equal(items[2].missing, undefined);
});

test('session restore counts every file missing from disk', () => {
  const items = [
    { id: 'a', type: 'image', name: 'a.jpg', path: '\\\\AX03\\share\\a.jpg' },
    { id: 'b', type: 'video', name: 'b.mp4', path: '\\\\AX03\\share\\b.mp4' }
  ];
  const plan = C.planSessionRestore(items, () => false);
  assert.equal(plan.missing, 2);
  assert.equal(C.missingFilesNotice(plan.missing), "2 files couldn't be found");
  assert.equal(plan.items.length, 2);
  assert.equal(plan.items[0].missing, true);
  assert.equal(plan.items[1].missing, true);
});

test('a 0.1.8 session with \\\\?\\ paths is fully present and the saved strings stay', () => {
  const session = {
    sspVersion: 1,
    savedAt: 1710000000000,
    items: [
      {
        id: 'a',
        type: 'image',
        name: 'lake.jpg',
        path: '\\\\?\\C:\\Users\\qa\\Pictures\\lake.jpg',
        imageUpdates: { customDur: 10000 }
      },
      {
        id: 'b',
        type: 'image',
        name: 'dock.jpg',
        path: '\\\\?\\UNC\\AX03\\photos\\dock.jpg',
        imageUpdates: { customDur: 8000 }
      }
    ]
  };
  const plan = C.planSessionRestore(session.items, () => true);
  assert.equal(plan.missing, 0);
  assert.equal(C.missingFilesNotice(plan.missing), '');
  assert.equal(plan.items[0].missing, false);
  assert.equal(plan.items[0].unavailable, undefined);
  assert.equal(plan.items[0].path, '\\\\?\\C:\\Users\\qa\\Pictures\\lake.jpg');
  assert.equal(plan.items[1].path, '\\\\?\\UNC\\AX03\\photos\\dock.jpg');
  assert.equal(plan.items[1].imageUpdates.customDur, 8000);
  const doc = C.buildPlaylistDocument({ items: plan.items, savedAt: session.savedAt });
  assert.equal(doc.items.length, 2);
  assert.equal(doc.items[0].path, session.items[0].path);
  assert.equal(doc.items[1].path, session.items[1].path);
});

test('session restore keeps missing entries so the next save still has their paths', () => {
  const items = [
    { id: 'keep', type: 'image', name: 'keep.jpg', path: 'D:\\keep.jpg', imageUpdates: { customDur: 4000 } },
    { id: 'gone', type: 'image', name: 'gone.jpg', path: '\\\\AX03\\share\\gone.jpg', imageUpdates: { customDur: 8000 } }
  ];
  const plan = C.planSessionRestore(items, (p) => p === 'D:\\keep.jpg');
  const doc = C.buildPlaylistDocument({ items: plan.items, savedAt: 1 });
  assert.equal(doc.items.length, 2);
  assert.equal(doc.items[0].path, 'D:\\keep.jpg');
  assert.equal(doc.items[1].path, '\\\\AX03\\share\\gone.jpg');
  assert.equal(plan.items[1].imageUpdates.customDur, 8000);
  assert.equal(items[1].path, '\\\\AX03\\share\\gone.jpg');
});

test('missing items are marked and skipped without dropping the playlist', () => {
  const items = [
    { type: 'folder', name: 'F' },
    { type: 'image', name: 'keep.jpg', path: 'G:\\keep.jpg' },
    { type: 'image', name: 'gone.jpg', path: 'G:\\gone.jpg' },
    { type: 'video', name: 'gone.mp4', path: 'G:\\gone.mp4' }
  ];
  const marked = C.markMissing(items, (p) => p === 'G:\\keep.jpg');
  assert.equal(marked.missing, 2);
  assert.equal(marked.items.length, 4);
  assert.equal(marked.items[0].type, 'folder');
  assert.equal(marked.items[1].missing, false);
  assert.equal(marked.items[2].missing, true);
  assert.equal(marked.items[2].unavailable, true);
  assert.deepEqual(C.slideshowItems(marked.items).map(it => it.name), ['keep.jpg']);
});

test('prefix rewrite: drive to UNC, UNC to UNC, case, and segment boundaries', () => {
  const ci = { caseInsensitive: true };
  assert.equal(
    C.rewritePathPrefix('G:\\Photos\\Vacation\\a.jpg', 'G:\\', '\\\\AX03\\Archive01', ci),
    '\\\\AX03\\Archive01\\Photos\\Vacation\\a.jpg'
  );
  assert.equal(
    C.rewritePathPrefix('\\\\AX03\\G\\Photos\\a.jpg', '\\\\AX03\\G', '\\\\AX03\\Archive01', ci),
    '\\\\AX03\\Archive01\\Photos\\a.jpg'
  );
  assert.equal(
    C.rewritePathPrefix('\\\\old\\share\\b.jpg', '\\\\old\\share', '\\\\AX03\\Archive01', ci),
    '\\\\AX03\\Archive01\\b.jpg'
  );
  assert.equal(
    C.rewritePathPrefix('g:\\photos\\A.JPG', 'G:\\Photos', '\\\\AX03\\Archive01', ci),
    '\\\\AX03\\Archive01\\A.JPG'
  );
  assert.equal(C.rewritePathPrefix('G:\\Photos2\\a.jpg', 'G:\\Photos', '\\\\AX03\\Archive01', ci), null);
  assert.equal(C.rewritePathPrefix('G:\\Photos\\a.jpg', 'G:\\Photo', 'D:\\X', ci), null);
  assert.equal(C.rewritePathPrefix('D:\\Other\\b.jpg', 'G:\\', '\\\\AX03\\Archive01', ci), null);
});

test('playlist name keys ignore case while the saved display name stays as typed', () => {
  assert.equal(C.playlistNameKey('Beach'), C.playlistNameKey('beach'));
  assert.equal(C.playlistNameKey(' Beach '), C.playlistNameKey('BEACH'));
  assert.equal(C.playlistNamesMatch('Beach', 'beach'), true);
  assert.equal(C.playlistNamesMatch('Beach', 'Shore'), false);
  const doc = C.buildPlaylistDocument({ name: 'Beach', items: [{ id: '1', type: 'image', name: 'a.jpg', path: 'G:\\a.jpg' }] });
  assert.equal(doc.name, 'Beach');
});

test('locate probing stops at the first matching parent', () => {
  const n = 40;
  const files = [];
  for (let i = 0; i < n; i++) files.push('\\\\AX03\\Archive01\\Show\\Reel\\Take\\Clip' + i + '.mp4');
  const ancestors = C.ancestorPrefixes(files[0]).length;
  assert.ok(ancestors > 1);
  let probes = 0;
  const exists = (p) => {
    probes++;
    return /\\zb23\\media\\clip\d+\.mp4$/i.test(String(p));
  };
  const plan = C.planLocate(files, '\\\\ZB23\\Media', exists, { caseInsensitive: true });
  assert.equal(plan.found, n);
  assert.equal(probes, n);
  assert.ok(n * ancestors > probes);
});

test('locate plan only rewrites paths that exist and leaves outsiders', () => {
  const missing = [
    'G:\\Photos\\a.jpg',
    'G:\\Photos\\b.jpg',
    'D:\\Other\\c.jpg',
    'G:\\Photos2\\d.jpg'
  ];
  const have = new Set([
    '\\\\ax03\\archive01\\photos\\a.jpg',
    '\\\\ax03\\archive01\\photos\\b.jpg'
  ]);
  const exists = (p) => have.has(String(p).toLowerCase());
  const plan = C.planLocate(missing, '\\\\AX03\\Archive01', exists, { caseInsensitive: true });
  assert.equal(plan.found, 2);
  assert.ok(plan.eligible >= 2);
  const byPath = Object.fromEntries(plan.rows.map(r => [r.path, r]));
  assert.equal(byPath['G:\\Photos\\a.jpg'].exists, true);
  assert.equal(byPath['G:\\Photos\\b.jpg'].exists, true);
  assert.equal(byPath['G:\\Photos\\a.jpg'].rewritten, '\\\\AX03\\Archive01\\Photos\\a.jpg');
  assert.equal(byPath['D:\\Other\\c.jpg'].outside, true);
  assert.equal(byPath['G:\\Photos2\\d.jpg'].exists, false);
  assert.equal(
    C.rewritePathPrefix('G:\\Photos2\\d.jpg', 'G:\\Photos', '\\\\AX03\\Archive01', { caseInsensitive: true }),
    null
  );
});

test('contain and clamp: portrait, landscape, panorama, and a crop', () => {
  const vp = { w: 1920, h: 1080 };
  const portrait = C.containRect(vp.w, vp.h, 1080, 1920);
  assert.ok(Math.abs(portrait.h - 1080) < 1e-6);
  assert.ok(portrait.w < vp.w - 10);
  assert.ok(portrait.x > 0);

  const landscape = C.containRect(vp.w, vp.h, 4000, 3000);
  assert.ok(Math.abs(landscape.w - 1440) < 1e-6 || Math.abs(landscape.h - 1080) < 1e-6);
  assert.ok(landscape.w <= vp.w + 1e-6 && landscape.h <= vp.h + 1e-6);

  const pano = C.containRect(vp.w, vp.h, 6000, 800);
  assert.ok(Math.abs(pano.w - 1920) < 1e-6);
  assert.ok(pano.h < vp.h - 10);

  const square = C.containRect(vp.w, vp.h, 1000, 1000);
  assert.ok(Math.abs(square.w - square.h) < 1e-6);
  assert.ok(square.h <= vp.h + 1e-6);

  const floored = C.clampView({ zoom: 0.2, panX: 400, panY: 400 }, vp.w, vp.h, 1080, 1920);
  assert.equal(floored.zoom, 1);
  assert.ok(Math.abs(floored.panX) < 1e-6 && Math.abs(floored.panY) < 1e-6);

  const dragged = C.clampView({ zoom: 3, panX: 99999, panY: -99999 }, vp.w, vp.h, 6000, 800);
  const rect = C.placedRect(dragged, vp.w, vp.h, 6000, 800);
  assert.ok(rect.x <= 0.01);
  assert.ok(rect.x + rect.w >= vp.w - 0.01);
  assert.equal(dragged.zoom, 3);

  const portraitZoom = C.clampView({ zoom: 2, panX: 5000, panY: 5000 }, vp.w, vp.h, 1080, 1920);
  const prect = C.placedRect(portraitZoom, vp.w, vp.h, 1080, 1920);
  assert.ok(prect.y <= 0.01 && prect.y + prect.h >= vp.h - 0.01);
  // Still pillarboxed horizontally, so it stays centered on X.
  assert.ok(Math.abs(prect.x - (vp.w - prect.w) / 2) < 1e-4);
});

test('zoom toward the pointer does not go below the whole image', () => {
  const before = { zoom: 1, panX: 0, panY: 0 };
  const zoomed = C.zoomToward(before, 2, 100, 540, 1920, 1080, 1080, 1920);
  assert.ok(zoomed.zoom >= 1.9 && zoomed.zoom <= 2);
  const back = C.zoomToward(zoomed, 0.01, 100, 540, 1920, 1080, 1080, 1920);
  assert.equal(back.zoom, 1);
  assert.ok(Math.abs(back.panX) < 1e-6 && Math.abs(back.panY) < 1e-6);
});

test('Ken Burns wide end is the whole image and the other end only zooms in', () => {
  for (const preset of KB) {
    const ends = C.wholeImageEndpoints(preset, 4, 4);
    const wide = ends.from.s <= ends.to.s ? ends.from : ends.to;
    const close = ends.from.s <= ends.to.s ? ends.to : ends.from;
    assert.equal(wide.s, 1);
    assert.equal(wide.x, 0);
    assert.equal(wide.y, 0);
    assert.ok(close.s >= 1);
  }
});

test('Alt+Backspace resets and does not change the playlist count; 0 is not reset', () => {
  const alt = { key: 'Backspace', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false };
  const plain = { key: 'Backspace', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
  assert.equal(C.isAltBackspaceReset(alt), true);
  assert.equal(C.willRemovePlaylistItem(alt), false);
  assert.equal(C.playlistCountAfterKey(5, alt), 5);
  assert.equal(C.willRemovePlaylistItem(plain), true);
  assert.equal(C.playlistCountAfterKey(5, plain), 4);
  assert.equal(C.isHueUpKey('0'), true);
  assert.equal(C.isResetPanKey('0'), false);
  assert.equal(C.isZoomInKey('+'), true);
  assert.equal(C.isZoomInKey('='), true);
  assert.equal(C.isZoomOutKey('-'), true);
  assert.equal(C.isResetPanKey('p'), true);
});

test('date-taken survives a JPEG and PNG rewrite and a loose HEIC scan', () => {
  const date = '2019:07:04 12:30:45';
  const jpeg = C.injectJpegExif(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), date);
  assert.equal(C.readJpegDate(jpeg), date);
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const iend = new Uint8Array([0, 0, 0, 0, 73, 69, 78, 68, 0xae, 0x42, 0x60, 0x82]);
  const pngIn = new Uint8Array(sig.length + iend.length);
  pngIn.set(sig, 0); pngIn.set(iend, sig.length);
  const png = C.injectPngDate(pngIn, date);
  assert.equal(C.readPngDate(png), date);
  const heic = new Uint8Array(32);
  const stamp = '2020:01:02 03:04:05';
  for (let i = 0; i < stamp.length; i++) heic[4 + i] = stamp.charCodeAt(i);
  const copied = C.copyDateTaken(heic, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
  assert.equal(C.readJpegDate(copied), stamp);
});

test('cast hook crops stills on the fly and refuses cropped video on TV', () => {
  const still = C.castMediaHook({ type: 'image', path: 'G:\\a.jpg', crop: { x: 0, y: 0, w: 0.5, h: 0.5, aspect: '1:1' } });
  assert.equal(still.kind, 'still');
  assert.equal(still.cropOnTv, true);
  assert.ok(still.crop && still.crop.w === 0.5);
  const video = C.castMediaHook({ type: 'video', path: 'G:\\a.mp4', crop: { x: 0, y: 0, w: 0.5, h: 1, aspect: 'free' } });
  assert.equal(video.cropOnTv, false);
  assert.match(video.message, /can't be cropped on the TV/);
});

test('the slideshow wires Alt+Backspace before Backspace removal and keeps Hue + on 0', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const resetAt = html.indexOf('isAltBackspaceReset');
  const backAt = html.indexOf("if (e.key === 'Backspace')");
  assert.ok(resetAt !== -1 && backAt !== -1 && resetAt < backAt);
  assert.match(html, /id:'hueUp',\s+label:'Hue \+',\s+def:'0'/);
  assert.match(html, /k === '=' && keysEqual\(keyMap\.zoomIn, '\+'\)/);
  assert.match(html, /id:'zoomIn',\s+label:'Zoom In',\s+def:'\+'/);
  assert.match(html, /id:'zoomOut',\s+label:'Zoom Out',\s+def:'-'/);
  assert.match(html, /id:'panRst',\s+label:'Reset Pan\/Zoom',\s+def:'p'/);
});

test('background load status names the current file and never blocks clicks', () => {
  const mid = C.backgroundLoadStep(3, 12);
  assert.equal(mid.text, 'Loading 3 of 12…');
  assert.equal(mid.visible, true);
  assert.equal(mid.blocksClicks, false);
  assert.equal(C.loadingStatusText(3, 12), 'Loading 3 of 12…');
  const done = C.backgroundLoadStep(13, 12);
  assert.equal(done.visible, false);
  assert.equal(done.text, '');
  assert.equal(done.blocksClicks, false);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /id="loadstatus"/);
  assert.match(html, /#loadstatus\{[^}]*pointer-events:none/);
  assert.doesNotMatch(html, /id="loadstatus"[^>]*aria-modal/);
  assert.match(html, /showLoadStatus\(i \+ 1, total\)/);
  assert.match(html, /await yieldToMain\(\)/);
});

test('default image duration is 10 seconds and a saved per-item duration wins', () => {
  assert.equal(C.DEFAULT_IMAGE_DURATION_MS, 10000);
  assert.ok(C.IMAGE_DURATION_CHOICES_MS.includes(10000));
  assert.equal(C.savedImageDuration(null), 10000);
  assert.equal(C.savedImageDuration('8000'), 8000);
  assert.equal(C.savedImageDuration('999'), 3000);
  assert.equal(C.resolveImageDuration(undefined, 10000), 10000);
  assert.equal(C.resolveImageDuration(4000, 10000), 4000);
  assert.equal(C.resolveImageDuration(20000, 10000), 20000);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /value="10000" selected>10s/);
  assert.match(html, /ssp_default_dur/);
  assert.match(html, /\[10000,'10s'\]/);
});

test('readable text in the main UI is at least 60% white and meets WCAG AA', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  /* Decoration only (P1-8 keeps 30% for these): glyph icons that carry no state. */
  const decor = new Set(['.pc', '.pldrag']);
  const styles = [];
  html.replace(/<style[^>]*>([\s\S]*?)<\/style>/g, (m, body, at) => { styles.push([at, at + m.length]); return m; });
  const inStyle = i => styles.some(([a, b]) => i >= a && i < b);
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = rgb => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  const ratio = (a, bg) => { const fg = bg.map(v => a * 255 + (1 - a) * v); const x = lum(fg), y = lum(bg); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const re = /(?<![-a-z])color:\s*rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([0-9.]+)\s*\)/g;
  const low = [];
  let m;
  while ((m = re.exec(html))) {
    const a = Number(m[1]);
    if (a >= 0.6) continue;
    let sel = '(inline)';
    if (inStyle(m.index)) {
      const open = html.lastIndexOf('{', m.index);
      const prevClose = html.lastIndexOf('}', open);
      sel = html.slice(prevClose + 1, open).trim();
    }
    if (decor.has(sel)) continue;
    low.push(sel + ' @' + html.slice(0, m.index).split('\n').length + ' = ' + a);
  }
  assert.deepEqual(low, [], 'text below 60% white:\n' + low.join('\n'));
  /* 60% white passes AA (4.5:1) on the lightest main-UI panel (#1a1a1a) and on the Cast panel (#1a2230). */
  assert.ok(ratio(0.6, [26, 26, 26]) >= 4.5);
  assert.ok(ratio(0.6, [26, 34, 48]) >= 4.5);
  assert.ok(ratio(0.45, [26, 26, 26]) < 4.5, 'the old 45% text failed AA');
  /* Meaningful glyphs (folder open arrow, modified-key marker) reach 3:1 as graphics, even on a hovered row. */
  const rule = sel => { const i = html.indexOf(sel + '{') >= 0 ? html.indexOf(sel + '{') : html.indexOf(sel + ' {'); assert.ok(i >= 0, sel); return html.slice(i, html.indexOf('}', i)); };
  const alpha = (sel, prop) => Number((rule(sel).match(new RegExp('(?<![-a-z])' + prop + ':\\s*rgba\\([^)]*,\\s*([0-9.]+)\\s*\\)')) || [])[1]);
  for (const sel of ['.pf-arr', '.kerow.modified .kelbl::after']) {
    const a = alpha(sel, 'color');
    assert.ok(ratio(a, [26, 26, 26]) >= 3 && ratio(a, [44, 44, 44]) >= 3, sel + ' reaches 3:1');
  }
  /* Text overlays on the slide (#fnov file name, #watchbadge) stay readable over a pure white slide. */
  for (const sel of ['#fnov', '#watchbadge']) {
    const bgA = alpha(sel, 'background'), fgA = alpha(sel, 'color');
    assert.ok(bgA >= 0.75, sel + ' backing is at least 75% black');
    const backing = [255, 255, 255].map(v => v * (1 - bgA));
    const r = ratio(fgA, backing);
    assert.ok(r >= 4.5, sel + ' over #fff is ' + r.toFixed(2) + ':1');
  }
  assert.ok(ratio(0.75, [255 * 0.45, 255 * 0.45, 255 * 0.45]) < 4.5, 'the old .55 backing failed over white');
});

test('a saved duration off the list falls back to the closest choice', () => {
  const lines = [];
  const orig = console.log;
  console.log = function () {
    lines.push(Array.prototype.join.call(arguments, ' '));
  };
  context.window = {
    __TAURI__: {
      core: {
        invoke: function (cmd, args) {
          lines.push(cmd + ' from=' + args.fromMs + ' to=' + args.toMs);
          return Promise.resolve();
        }
      }
    }
  };
  try {
    lines.length = 0;
    assert.equal(C.savedImageDuration('999'), 3000);
    assert.deepEqual(lines, ['cast_log_dur_fallback from=999 to=3000']);
    lines.length = 0;
    assert.equal(C.savedImageDuration('3500'), 3000);
    assert.deepEqual(lines, ['cast_log_dur_fallback from=3500 to=3000']);
    lines.length = 0;
    assert.equal(C.savedImageDuration('25000'), 20000);
    assert.deepEqual(lines, ['cast_log_dur_fallback from=25000 to=20000']);
    lines.length = 0;
    assert.equal(C.savedImageDuration('20000'), 20000);
    assert.equal(C.savedImageDuration(null), 10000);
    assert.equal(C.savedImageDuration(''), 10000);
    assert.equal(C.savedImageDuration('nope'), 10000);
    assert.deepEqual(lines, []);
    assert.equal(C.castPhotoHoldMs(null, 999), 3000);
  } finally {
    console.log = orig;
    delete context.window;
  }
});

test('dur_fallback invoke uses camelCase argument names', async () => {
  const calls = [];
  context.window = {
    __TAURI__: {
      core: {
        invoke: function (cmd, args) {
          calls.push({ cmd: cmd, args: args });
          return Promise.reject(new Error('rejected'));
        }
      }
    }
  };
  try {
    assert.equal(C.savedImageDuration('999'), 3000);
    await Promise.resolve();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, 'cast_log_dur_fallback');
    assert.deepEqual(Object.keys(calls[0].args).sort(), ['fromMs', 'toMs']);
    assert.equal(calls[0].args.fromMs, 999);
    assert.equal(calls[0].args.toMs, 3000);
    assert.equal(calls[0].args.from_ms, undefined);
    assert.equal(calls[0].args.to_ms, undefined);
  } finally {
    delete context.window;
  }
});

test('the cast timer skips unsupported files without another photo wait', () => {
  const items = [
    { name: 'one.jpg', path: '/p/one.jpg' },
    { name: 'bad.mp4', path: '/p/bad.mp4' },
    { name: 'skip.webp', path: '/p/skip.webp' },
    { name: 'three.jpg', path: '/p/three.jpg' },
  ];
  const opts = {
    skippedNotes: ['skip.webp: Unsupported media. Cast plays JPEG, PNG, and MP4 (H.264 + AAC). Skipped.'],
    badPaths: { '/p/bad.mp4': true },
  };
  assert.equal(C.nextIndexSkippingUnsupported(0, items, opts), 3);
  assert.equal(C.nextIndexSkippingUnsupported(3, items, opts), 0);
  assert.equal(C.nextIndexSkippingUnsupported(0, items, { reverse: true, badPaths: { '/p/three.jpg': true } }), 2);
  assert.equal(C.nextIndexSkippingUnsupported(0, [{ name: 'only.jpg', path: '/p/only.jpg' }], { badPaths: {} }), null);
  assert.equal(C.nextIndexSkippingUnsupported(0, items, {
    badPaths: { '/p/bad.mp4': true, '/p/skip.webp': true, '/p/three.jpg': true },
  }), null);

  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const sched = html.slice(html.indexOf('function schedNext()'), html.indexOf('function goTo('));
  assert.match(sched, /goTo\(nextMI\(\), 'timer'\)/);
  assert.match(sched, /if \(!playing \|\| isV\(cur\)\) return/);
  assert.match(sched, /typeof window\.SlideXCore\.nextIndexSkippingUnsupported === "function"/);

  const timers = [];
  let seq = 1;
  const visits = [];
  const sandbox = {
    console,
    SlideXCore: C,
    cur: 0,
    playing: true,
    tmr: null,
    reversePlay: false,
    items,
    getMediaItems() { return sandbox.items; },
    isV() { return false; },
    nextMI() { return (sandbox.cur + 1) % sandbox.items.length; },
    getEDur() { return 10000; },
    slideMs() { return sandbox.getEDur(); },
    setTimeout(fn, ms) { const id = seq++; timers.push({ id, fn, ms }); return id; },
    clearTimeout() {},
    goTo(i, source) { visits.push({ i, source }); sandbox.cur = i; },
    window: {
      SlideXCore: C,
      __sspCastActive: true,
      __sspCastSkipped: opts.skippedNotes,
      __sspCastBadPaths: opts.badPaths,
    },
  };
  vm.runInNewContext(sched, sandbox);
  sandbox.schedNext();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 10000);
  timers[0].fn();
  assert.deepEqual(visits, [{ i: 3, source: 'timer' }]);
  assert.equal(timers.length, 2, 'the landing photo arms one timer, not one per skipped file');
});

test('a 20s cast photo uses that duration, and a change waits for the next photo', () => {
  assert.equal(C.savedImageDuration('20000'), 20000);
  assert.equal(C.castPhotoHoldMs(null, 20000), 20000);
  assert.equal(C.castPhotoHoldMs({ customDur: 20000 }, 10000), 20000);
  assert.equal(C.castPhotoHoldMs({ imageUpdates: { customDur: 20000 } }, 10000), 20000);
  assert.equal(C.castPhotoHoldMs(null, 10000), 10000);
  assert.equal(C.castPhotoHoldMs(null, 999), 3000);
  assert.equal(C.resolveImageDuration(undefined, 20000), 20000);

  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /value="20000">20s/);
  assert.doesNotMatch(html, /__sspCastHoldMs/);
  const durFns = html.slice(html.indexOf('const getDur = () =>'), html.indexOf('/* ── Zoom / Pan ── */'));
  const sched = html.slice(html.indexOf('function schedNext()'), html.indexOf('function goTo('));
  const onchange = html.slice(html.indexOf("g('dsel').onchange"), html.indexOf('(function initDefaultImageDuration'));
  const hook = html.slice(html.indexOf('function sspCastHook('), html.indexOf('function sspCastPlaying'));
  assert.match(onchange, /__sspCastActive/);
  assert.ok(onchange.indexOf('return') < onchange.indexOf('clearTimeout(tmr)'));
  const castBranch = onchange.slice(onchange.indexOf('__sspCastActive'), onchange.indexOf('clearTimeout(tmr)'));
  assert.match(castBranch, /startKB\(cur\)/);
  assert.match(castBranch, /startProg\(\)/);
  assert.doesNotMatch(castBranch, /schedNext/);
  assert.match(sched, /goTo\(nextMI\(\), 'timer'\)/);
  assert.doesNotMatch(sched, /__sspCastHoldMs/);
  assert.match(hook, /getEDur\(\)/);
  const load = html.slice(html.indexOf('function loadCurrent'), html.indexOf('function syncTransport'));
  assert.match(load, /src === ['"]timer['"]/);
  assert.match(load, /durationMs/);
  assert.doesNotMatch(load, /__sspCastHoldMs/);
  const slideStart = html.indexOf('slide: function (source, holdMs)');
  const slideFn = html.slice(slideStart, html.indexOf('transport: function', slideStart)).replace(/,\s*$/, '');
  assert.doesNotMatch(slideFn, /getEDur|__sspCastHoldMs/);
  assert.ok(slideFn.indexOf('holdMs') < slideFn.indexOf('enqueue'), 'the loaded duration is captured before the load is queued');

  const timers = [];
  const loads = [];
  let seq = 1;
  let kb = 0;
  let prog = 0;
  const sandbox = {
    console,
    SlideXCore: C,
    SSP_IS_PLAYLIST_WINDOW: false,
    sspIsMainWindow() { return !sandbox.SSP_IS_PLAYLIST_WINDOW; },
    cur: 0,
    playing: true,
    tmr: null,
    ptmr: null,
    spd: 100,
    dsel: '20000',
    dselEl: { value: '20000' },
    items: [
      { name: 'one.jpg' },
      { name: 'two.jpg', customDur: 12000 },
      { name: 'three.jpg' },
    ],
    castActive: true,
    getMediaItems() { return sandbox.items; },
    getSpd() { return sandbox.spd / 100; },
    isV() { return false; },
    nextMI() { return (sandbox.cur + 1) % sandbox.items.length; },
    g(id) {
      if (id === 'dsel') {
        sandbox.dselEl.value = sandbox.dsel;
        return sandbox.dselEl;
      }
      return {};
    },
    localStorage: { setItem(k, v) { this[k] = v; } },
    startKB() { kb += 1; },
    startProg() { prog += 1; },
    clearInterval() {},
    enqueue(fn) { fn(); },
    loadCurrent(source, holdMs) { loads.push({ source, holdMs }); },
    setTimeout(fn, ms) {
      const id = seq++;
      timers.push({ id, fn, ms });
      return id;
    },
    clearTimeout(id) {
      const i = timers.findIndex(t => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    goTo(i, source) {
      sandbox.cur = i;
      sandbox.sspCastHook('slide', source);
    },
    window: { SlideXCore: C, __sspCastActive: true, __sspCastGen: 1 },
  };
  sandbox.window.window = sandbox.window;
  vm.runInNewContext(`
    ${durFns}
    ${sched}
    ${hook}
    ${onchange}
    window.__sspCast = { ${slideFn} };
  `, sandbox);
  sandbox.schedNext();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 20000);
  sandbox.dsel = '8000';
  sandbox.dselEl.onchange();
  assert.equal(kb, 1, 'a duration change while casting restarts Ken Burns');
  assert.equal(prog, 1, 'a duration change while casting restarts the progress bar');
  assert.equal(timers.length, 1, 'changing duration while casting must not restart this photo');
  assert.equal(timers[0].ms, 20000);
  sandbox.playing = false;
  kb = 0;
  prog = 0;
  sandbox.dselEl.onchange();
  assert.equal(kb, 1, 'a paused cast still restarts Ken Burns');
  assert.equal(prog, 1, 'a paused cast still restarts the progress bar');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 20000, 'a paused cast does not restart the photo timer');
  sandbox.playing = true;
  const fired = timers[0];
  timers.splice(0, 1);
  fired.fn();
  assert.equal(sandbox.cur, 1);
  assert.deepEqual(loads, [{ source: 'timer', holdMs: 12000 }], 'dur_ms is the loaded item, not the 20s hold that just ended');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 12000, 'the loaded photo keeps its own duration');
  const firedNext = timers[0];
  timers.splice(0, 1);
  firedNext.fn();
  assert.equal(sandbox.cur, 2);
  assert.deepEqual(loads[1], { source: 'timer', holdMs: 8000 });
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 8000, 'a photo without its own duration uses the setting changed during the previous one');
  sandbox.window.__sspCastActive = false;
  sandbox.cur = 0;
  sandbox.dsel = '6000';
  kb = 0;
  prog = 0;
  sandbox.dselEl.onchange();
  assert.equal(kb, 1);
  assert.equal(prog, 1);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 6000, 'off cast, the photo timer restarts at the new duration');
});

test('0.1.24 versions match and the welcome screen reads getVersion()', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
  const tauri = JSON.parse(fs.readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  const cargo = fs.readFileSync(new URL('./src-tauri/Cargo.toml', import.meta.url), 'utf8');
  const lock = fs.readFileSync(new URL('./package-lock.json', import.meta.url), 'utf8');
  const cargoLock = fs.readFileSync(new URL('./src-tauri/Cargo.lock', import.meta.url), 'utf8');
  const lib = fs.readFileSync(new URL('./src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.equal(pkg.version, '0.1.24');
  assert.equal(tauri.version, '0.1.24');
  assert.equal(tauri.identifier, 'com.johnalindogan.slideshowpro');
  assert.match(cargo, /^version = "0\.1\.24"/m);
  assert.match(lock, /"version": "0\.1\.24"/);
  assert.match(cargoLock, /name = "slideshowpro"\nversion = "0\.1\.24"/);
  assert.equal(
    tauri.app.windows[0].additionalBrowserArgs,
    '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --force_high_performance_gpu'
  );
  assert.match(lib, /HIGH_PERF_BROWSER_ARGS/);
  assert.match(lib, /additional_browser_args\(HIGH_PERF_BROWSER_ARGS\)/);
  assert.match(lib, /tauri_plugin_single_instance::init/);
  assert.match(lib, /api\.prevent_close\(\)/);
  assert.match(lib, /slidex:\/\/save-before-exit/);
  assert.match(lib, /fn slidex_save_done/);
  assert.doesNotMatch(lib, /window\.app_handle\(\)\.exit\(0\)/);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /id="lver"/);
  assert.match(html, /const getVersion = window\.__TAURI__ && window\.__TAURI__\.app && window\.__TAURI__\.app\.getVersion/);
  assert.match(html, /el\.textContent = String\(version\)/);
});

test('installer asks SlideX to close and never deletes app data on update', () => {
  const nsi = fs.readFileSync(new URL('./src-tauri/windows/installer.nsi', import.meta.url), 'utf8');
  assert.match(nsi, /SlideX will close to finish the update\./);
  assert.doesNotMatch(nsi, /Click OK to kill it/);
  assert.match(nsi, /taskkill\.exe" \/IM/);
  assert.match(nsi, /taskkill\.exe" \/F \/T \/IM/);
  assert.match(nsi, /\$R0 = 1/);
  assert.match(nsi, /StrCpy \$R1 "\$R1 \/UPDATE"/);
  assert.match(nsi, /EBWebView/);
  assert.match(nsi, /UPGRADEPRODUCTNAME "SlideShowX"/);
  const deleteAt = nsi.indexOf('RmDir /r "$LOCALAPPDATA\\${BUNDLEID}"');
  const guardAt = nsi.lastIndexOf('$UpdateMode <> 1', deleteAt);
  assert.ok(deleteAt !== -1 && guardAt !== -1 && deleteAt - guardAt < 500);
  assert.match(nsi, /SlideX will close to finish uninstalling\./);
  assert.ok(nsi.indexOf('!macro CloseSlideXForUpdate') < nsi.indexOf('reinst_uninstall:'));
  const macroStart = nsi.indexOf('!macro CloseSlideXForUpdate');
  const macroEnd = nsi.indexOf('!macroend', macroStart);
  const macro = nsi.slice(macroStart, macroEnd);
  assert.ok(macro.indexOf('Push $R0') < macro.indexOf('FindProcess'));
  assert.match(macro, /Pop \$R0/);
  assert.match(macro, /!define UniqueID \$\{__COUNTER__\}/);
  assert.doesNotMatch(macro, /__LINE__/);
  assert.ok(macro.indexOf('BringToFront') < macro.indexOf('Abort'));
  const labelUses = macro.match(/slidex_(?:close|wait|done|cancel)_\$\{UniqueID\}/g) || [];
  assert.ok(labelUses.length >= 4);
  const start = nsi.indexOf('reinst_uninstall:');
  const end = nsi.indexOf('reinst_done:', start);
  const block = nsi.slice(start, end);
  const closes = block.match(/!insertmacro CloseSlideXForUpdate/g) || [];
  const execs = block.match(/ExecWait '\$R1'/g) || [];
  assert.equal(closes.length, 2);
  assert.equal(execs.length, 2);
  assert.ok(block.indexOf('!insertmacro CloseSlideXForUpdate') < block.indexOf("ExecWait '$R1'"));
  const updateAt = block.indexOf('StrCpy $R1 "$R1 /UPDATE"');
  const secondClose = block.lastIndexOf('!insertmacro CloseSlideXForUpdate');
  const secondExec = block.lastIndexOf("ExecWait '$R1'");
  assert.ok(updateAt !== -1 && updateAt < secondClose && secondClose < secondExec);
  const firstClose = block.indexOf('!insertmacro CloseSlideXForUpdate');
  const firstHide = block.indexOf('HideWindow');
  const firstExec = block.indexOf("ExecWait '$R1'");
  const secondHide = block.lastIndexOf('HideWindow');
  assert.equal((block.match(/^\s*HideWindow/gm) || []).length, 2);
  assert.ok(firstClose < firstHide && firstHide < firstExec);
  assert.ok(secondClose < secondHide && secondHide < secondExec);
  const insertions = nsi.match(/!insertmacro CloseSlideXForUpdate/g) || [];
  assert.ok(insertions.length >= 2);
});

test('save before exit writes the duration and the session, then acks', () => {
  const order = [];
  const storage = {
    setItem(k, v) { order.push(k + '=' + v); }
  };
  C.saveBeforeExitThenAck(storage, 12000, { items: [{ id: 'a' }] }, () => { order.push('ack'); });
  assert.deepEqual(order, [
    'ssp_default_dur=12000',
    'ssp_autosave={"items":[{"id":"a"}]}',
    'ack'
  ]);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /function saveSessionBeforeExit/);
  assert.match(html, /slidex:\/\/save-before-exit/);
  assert.match(html, /slidex_save_done/);
  const caps = fs.readFileSync(new URL('./src-tauri/capabilities/default.json', import.meta.url), 'utf8');
  assert.match(caps, /allow-slidex-save-done/);
});

test('More tools toggles on plain d, ignores typing and modifier chords, and yields a colliding key', () => {
  const actions = [
    { id: 'mirrorH', def: 'h' },
    { id: 'moreTools', def: 'd' },
    { id: 'playlist', def: 'l' }
  ];
  assert.equal(C.resolveKeyMap(actions, null).moreTools, 'd');
  assert.equal(C.resolveKeyMap(actions, { mirrorH: 'd' }).moreTools, '');
  assert.equal(C.resolveKeyMap(actions, { moreTools: '' }).moreTools, '');
  assert.equal(C.resolveKeyMap(actions, { moreTools: 'd', playlist: 'd' }).moreTools, '');
  assert.equal(C.resolveKeyMap(actions, { moreTools: 'k' }).moreTools, 'k');
  assert.equal(C.nextMoreToolsOpen(false), true);
  assert.equal(C.nextMoreToolsOpen(true), false);
  const plain = { key: 'd', ctrlKey: false, altKey: false, metaKey: false, target: { tagName: 'DIV' } };
  assert.equal(C.moreToolsKeyFires(plain, 'd'), true);
  assert.equal(C.moreToolsKeyFires({ ...plain, key: 'D' }, 'd'), false);
  assert.equal(C.moreToolsKeyFires({ ...plain, ctrlKey: true }, 'd'), false);
  assert.equal(C.moreToolsKeyFires({ ...plain, altKey: true }, 'd'), false);
  assert.equal(C.moreToolsKeyFires({ ...plain, metaKey: true }, 'd'), false);
  assert.equal(C.moreToolsKeyFires({ ...plain, target: { tagName: 'INPUT' } }, 'd'), false);
  assert.equal(C.moreToolsKeyFires({ ...plain, target: { tagName: 'TEXTAREA' } }, 'd'), false);
  assert.equal(C.isTextEditingTarget({ tagName: 'DIV', className: 'ssp-handle', closest: () => null }), false);
  const cropInput = {
    tagName: 'INPUT',
    closest: (sel) => String(sel).includes('#cropbox') || String(sel).includes('input') ? {} : null
  };
  const renameInput = { tagName: 'INPUT', className: 'pl-rename', closest: () => null };
  assert.equal(C.isTextEditingTarget(cropInput), true);
  assert.equal(C.isTextEditingTarget(renameInput), true);
  assert.equal(C.moreToolsKeyFires({ ...plain, target: cropInput }, 'd'), false);
  assert.equal(C.moreToolsKeyFires({ ...plain, target: renameInput }, 'd'), false);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /id:'moreTools'/);
  assert.match(html, /def:'d'/);
  assert.match(html, /className = 'pl-rename'/);
  assert.match(html, /'Tools \(' \+ keyLabel\(k\)/);
});

function close(a, b, eps = 1e-6) {
  assert.ok(Math.abs(a - b) < eps, a + ' vs ' + b);
}

test('pan delta keeps the content under the pointer for every flip and rotation', () => {
  const content = { x: 80, y: 40 };
  const dx = 12, dy = -7;
  const flips = [false, true];
  const rots = [0, 90, 180, 270];
  const cases = [];
  flips.forEach(flipH => flips.forEach(flipV => rots.forEach(rotation => {
    cases.push({ flipH, flipV, rotation, scale: 1 });
  })));
  cases.push({ flipH: true, flipV: true, rotation: 90, scale: 2.5 });
  cases.forEach(spec => {
    const base = Object.assign({ panX: 5, panY: -3, w: 200, h: 120 }, spec);
    const beforeM = C.paneContentMatrix(base);
    const before = C.applyMatrix(beforeM, content.x, content.y);
    const d = C.mapPanDelta(beforeM, dx, dy);
    const afterM = C.paneContentMatrix(Object.assign({}, base, { panX: base.panX + d.x, panY: base.panY + d.y }));
    const after = C.applyMatrix(afterM, content.x, content.y);
    close(after.x, before.x + dx);
    close(after.y, before.y + dy);
  });
});

test('keyboard focus shows a 2px white ring that outline:none cannot hide', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const css = (html.match(/<style[^>]*>([\s\S]*?)<\/style>/) || [])[1] || '';
  const ring = css.match(/(^|[}\s]):focus-visible\s*\{([^}]*)\}/);
  assert.ok(ring, 'a global :focus-visible rule exists');
  assert.match(ring[2], /outline:\s*2px solid #fff\s*!important/);
  /* No rule hides the ring for keyboard users. */
  assert.doesNotMatch(css, /:focus-visible[^{]*\{[^}]*outline:\s*(none|0)/);
  assert.doesNotMatch(css, /(^|[,}\s])\*?:focus\s*\{[^}]*outline:\s*(none|0)/);
  /* Fields that set outline:none still get the ring, because the global rule is !important. */
  assert.match(css, /#kedsearch\{[^}]*outline:none/);

  /* Dark halo: a black box-shadow wider than offset + outline, so black shows inside and outside the ring. */
  const offset = Number((ring[2].match(/outline-offset:\s*(\d+)px/) || [])[1]);
  const width = Number((ring[2].match(/outline:\s*(\d+)px/) || [])[1]);
  const halo = ring[2].match(/box-shadow:\s*0 0 0 (\d+)px #000\s*!important/);
  assert.ok(halo, 'black halo box-shadow');
  assert.ok(Number(halo[1]) >= offset + width + 2, 'halo shows at least 2px outside the ring');
  assert.ok(offset >= 2, 'halo shows at least 2px inside the ring');
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = v => lin(v);
  const cr = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  /* Ring against its halo, and the outer edge against the page: on a white slide the halo meets white,
     on the black UI the white ring meets black. Both are 21:1, so at least 3:1 everywhere. */
  assert.ok(cr(255, 0) >= 3, 'white ring on black halo');
  for (const page of [255, 0]) assert.ok(Math.max(cr(0, page), cr(255, page)) >= 3, 'ring set reads on ' + page);
});

test('zoom focus maps back to the content point on a mirrored rotated pane', () => {
  const spec = { flipH: true, flipV: false, rotation: 90, scale: 1.4, panX: 15, panY: -8, w: 300, h: 180 };
  const M = C.paneContentMatrix(spec);
  const local = { x: 70, y: 40 };
  const screen = C.applyMatrix(M, local.x, local.y);
  const back = C.mapFocusPoint(M, screen.x, screen.y);
  close(back.x, local.x);
  close(back.y, local.y);
  const main = C.paneContentMatrix({ flipH: false, flipV: false, rotation: 0, scale: 1, panX: 0, panY: 0, w: 200, h: 100 });
  const copy = C.paneContentMatrix({ flipH: true, flipV: false, rotation: 0, scale: 1, panX: 0, panY: 0, w: 200, h: 100 });
  const c = { x: 40, y: 50 };
  const fMain = C.mapFocusPoint(main, C.applyMatrix(main, c.x, c.y).x, C.applyMatrix(main, c.x, c.y).y);
  const fCopy = C.mapFocusPoint(copy, C.applyMatrix(copy, c.x, c.y).x, C.applyMatrix(copy, c.x, c.y).y);
  close(fMain.x, c.x); close(fMain.y, c.y);
  close(fCopy.x, c.x); close(fCopy.y, c.y);
  const mirror = C.paneContentMatrix({ flipH: true, w: 200, h: 100, scale: 1, rotation: 0 });
  const left = C.mapFocusPoint(mirror, 10, 50);
  close(left.x, 190);
  close(left.y, 50);
  const focus = C.zoomFocusInView(mirror, 10, 50, 200, 100, 800, 400);
  close(focus.x, 190 / 200 * 800);
  close(focus.y, 50 / 100 * 400);
});

test('arrow keys use the pane under the pointer and clamp after the inverse map', () => {
  const panes = [
    { id: 'main', x: 0, y: 0, w: 100, h: 100 },
    { id: 'maxcomp', x: 100, y: 0, w: 100, h: 100 },
    { id: 'maxcomp2', x: 200, y: 0, w: 100, h: 100 }
  ];
  const mats = {
    main: C.matIdent(),
    maxcomp: C.matScale(-1, 1),
    maxcomp2: C.matRotate(90)
  };
  assert.equal(C.paneForArrow({ x: 150, y: 10, insideWindow: true }, panes, 'main'), 'maxcomp');
  assert.equal(C.paneForArrow({ x: 250, y: 10, insideWindow: true }, panes, 'main'), 'maxcomp2');
  assert.equal(C.paneForArrow({ x: 10, y: 10, insideWindow: true }, panes, 'main'), 'main');
  assert.equal(C.paneForArrow({ x: 150, y: 400, insideWindow: true }, panes, 'main'), 'main');
  assert.equal(C.paneForArrow({ x: 150, y: 10, insideWindow: false }, panes, 'main'), 'main');
  const over = C.arrowGestureMatrix({ x: 150, y: 10, insideWindow: true }, panes, mats, 'main');
  const left = C.arrowGestureMatrix({ x: 150, y: 10, insideWindow: false }, panes, mats, 'main');
  const away = C.arrowGestureMatrix({ x: 10, y: 400, insideWindow: true }, panes, mats, 'main');
  assert.equal(over.a, -1);
  assert.equal(left.a, 1);
  assert.equal(away.a, 1);
  const view = { zoom: 2, panX: 0, panY: 0 };
  const vp = [1000, 800, 2000, 1600];
  const identNudge = C.arrowNudgeThenClamp(view, mats.main, 1, 0, ...vp);
  close(identNudge.panX, 4);
  const flipNudge = C.arrowNudgeThenClamp(view, mats.maxcomp, 1, 0, ...vp);
  close(flipNudge.panX, -4);
  const fallen = C.arrowNudgeThenClamp(view, left, 1, 0, ...vp);
  close(fallen.panX, identNudge.panX);
  const hit = C.clampedPanAfterDelta(view, C.matIdent(), 5000, 0, ...vp);
  const hitMirror = C.clampedPanAfterDelta(view, C.matScale(-1, 1), -5000, 0, ...vp);
  const hitRot = C.clampedPanAfterDelta(view, C.matRotate(90), 0, 5000, ...vp);
  close(hit.panX, hitMirror.panX);
  close(hit.panY, hitMirror.panY);
  close(hit.panX, hitRot.panX);
  close(hit.panY, hitRot.panY);
  assert.ok(hit.panX < 5000);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /new DOMMatrix\(/);
  assert.match(html, /getComputedStyle\(node\)\.transform/);
  assert.match(html, /mapPanDelta|clampedPanAfterDelta|arrowNudgeThenClamp/);
  assert.match(html, /paneForArrow/);
  assert.match(html, /insideWindow/);
  assert.doesNotMatch(html, /isMirror && !isVmax/);
  const panAt = html.indexOf('function doPan');
  const panBody = html.slice(panAt, html.indexOf('function resetPan', panAt));
  assert.ok(panBody.indexOf('arrowNudgeThenClamp') !== -1 || panBody.indexOf('mapPanDelta') !== -1);
  assert.ok(panBody.indexOf('clampManualView') > panBody.indexOf('mapPanDelta') || panBody.includes('arrowNudgeThenClamp'));
});

function coverGap(panX, panY, vpW, vpH, contentW, contentH, rotation) {
  const zoomed = C.placedRect({ zoom: 3.2, panX: 0, panY: 0 }, vpW, vpH, contentW, contentH, rotation);
  const boxW = zoomed.w;
  const boxH = zoomed.h;
  const rot = ((rotation % 360) + 360) % 360;
  const quarter = rot === 90 || rot === 270;
  const visW = quarter ? boxH : boxW;
  const visH = quarter ? boxW : boxH;
  let ox = panX;
  let oy = panY;
  if (rot === 90) { ox = -panY; oy = panX; }
  else if (rot === 270) { ox = panY; oy = -panX; }
  else if (rot === 180) { ox = -panX; oy = -panY; }
  const left = vpW / 2 + ox - visW / 2;
  const top = vpH / 2 + oy - visH / 2;
  const right = left + visW;
  const bottom = top + visH;
  return {
    gapX: visW + 0.5 >= vpW ? Math.max(0, left, vpW - right) : 0,
    gapY: visH + 0.5 >= vpH ? Math.max(0, top, vpH - bottom) : 0
  };
}

test('rotated pan limits cover the viewport in every layout, flip, and quarter turn', () => {
  const stage = { w: 1600, h: 1000 };
  const content = { w: 1080, h: 1920 };
  const layouts = ['single', 'hmax3', 'vmax', 'vmax3'];
  const flips = [false, true];
  const turns = [0, 90];
  const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  layouts.forEach(layout => {
    const vp = C.layoutViewport(layout, stage.w, stage.h);
    flips.forEach(flipH => flips.forEach(flipV => turns.forEach(rotation => {
      corners.forEach(sign => {
        const view = { zoom: 3.2, panX: sign[0] * 1e9, panY: sign[1] * 1e9 };
        const orient = { flipH, flipV, rotation };
        const clamped = C.clampOrientedView(view, vp.w, vp.h, content.w, content.h, orient);
        const plain = C.clampOrientedView(view, vp.w, vp.h, content.w, content.h, { rotation });
        close(clamped.panX, plain.panX);
        close(clamped.panY, plain.panY);
        const gap = coverGap(clamped.panX, clamped.panY, vp.w, vp.h, content.w, content.h, rotation);
        assert.ok(gap.gapX < 1 && gap.gapY < 1, layout + ' H' + flipH + ' V' + flipV + ' r' + rotation + ' ' + sign);
      });
    })));
  });
  const raw = C.clampView({ zoom: 3.2, panX: 1e9, panY: 1e9 }, stage.w, stage.h, content.w, content.h, 0);
  const black = coverGap(raw.panX, raw.panY, stage.w, stage.h, content.w, content.h, 90);
  assert.ok(Math.max(black.gapX, black.gapY) > 250);
  const fixed = C.clampOrientedView(
    { zoom: 3.2, panX: 1e9, panY: 1e9 }, stage.w, stage.h, content.w, content.h, { rotation: 90, flipH: true, flipV: true }
  );
  const flush = coverGap(fixed.panX, fixed.panY, stage.w, stage.h, content.w, content.h, 90);
  assert.ok(flush.gapX < 1 && flush.gapY < 1);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /clampOrientedView/);
});

function screenOfContent(view, relX, relY, vpW, vpH, contentW, contentH, orient) {
  const rect = C.placedRect(view, vpW, vpH, contentW, contentH, orient.rotation || 0);
  const M = C.orientationMatrix(vpW, vpH, orient);
  return C.applyMatrix(M, rect.x + relX * rect.w, rect.y + relY * rect.h);
}

test('scroll zoom keeps the point under the pointer within 1px for H, V, and 90', () => {
  const vpW = 1600, vpH = 1000, cw = 1080, ch = 1920;
  const orients = [
    { flipH: true, flipV: false, rotation: 0 },
    { flipH: false, flipV: true, rotation: 0 },
    { flipH: false, flipV: false, rotation: 90 },
    { flipH: true, flipV: false, rotation: 90 }
  ];
  orients.forEach(orient => {
    const view = C.clampOrientedView({ zoom: 4, panX: 30, panY: -20 }, vpW, vpH, cw, ch, orient);
    const relX = 0.37, relY = 0.58;
    const before = screenOfContent(view, relX, relY, vpW, vpH, cw, ch, orient);
    const next = C.zoomAtPointer(view, 1.15, before.x, before.y, vpW, vpH, cw, ch, orient);
    const after = screenOfContent(next, relX, relY, vpW, vpH, cw, ch, orient);
    close(after.x, before.x, 1);
    close(after.y, before.y, 1);
  });
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const focusAt = html.indexOf('function focusForZoom');
  const focus = html.slice(focusAt, html.indexOf('function stopCompanionMotion', focusAt));
  assert.match(focus, /mapFocusPoint/);
  const zoomAt = html.indexOf('function changeZoom');
  const zoom = html.slice(zoomAt, html.indexOf('let pointerOver', zoomAt));
  assert.match(zoom, /zoomToward\(/);
});

test('closing the start screen leaves the saved session byte-identical', () => {
  const saved = '{"sspVersion":1,"savedAt":1,"items":[{"id":"a","type":"image","name":"a.jpg"}]}';
  const data = { ssp_autosave: saved };
  const storage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem(k, v) { data[k] = String(v); }
  };
  C.saveBeforeExitThenAck(storage, 10000, { items: [] }, () => {}, { loaded: false, dirty: false });
  assert.equal(storage.getItem('ssp_autosave'), saved);
  assert.equal(C.shouldSaveSessionOnClose({ loaded: false, dirty: false, session: { items: [] } }), false);
  assert.equal(C.shouldSaveSessionOnClose({ loaded: true, dirty: false, session: { items: [] } }), false);
  assert.equal(C.shouldSaveSessionOnClose({ loaded: true, dirty: false, session: { items: [{ id: 'a' }] } }), true);
  assert.equal(C.shouldSaveSessionOnClose({ loaded: false, dirty: true, session: { items: [{ id: 'a' }] } }), true);
  assert.equal(C.shouldSaveSessionOnClose({ loaded: false, dirty: false, session: { items: [{ id: 'a' }] } }), false);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /shouldSaveSessionOnClose/);
  assert.match(html, /sessionLoaded/);
});

test('cancel leaves shortcuts, playlists, and locate paths unchanged', () => {
  const pending = Promise.resolve(true);
  assert.equal(C.confirmMeansYes(pending), false);
  assert.equal(C.confirmMeansYes(false), false);
  assert.equal(C.confirmMeansYes(true), true);
  const map = { rotCW: 'x', moreTools: 'q' };
  const defaults = { rotCW: 'r', moreTools: 'd' };
  assert.equal(C.resetShortcutsIfConfirmed(false, map, defaults), map);
  assert.equal(C.resetShortcutsIfConfirmed(pending, map, defaults), map);
  const reset = C.resetShortcutsIfConfirmed(true, map, defaults);
  assert.equal(reset.rotCW, 'r');
  assert.equal(reset.moreTools, 'd');
  assert.notEqual(reset, map);

  const store = [{ name: 'Trip', json: '{"items":[1]}' }];
  const kept = C.namedPlaylistsAfterReplace(store, 'Trip', '{"items":[2]}', false, true);
  assert.equal(kept[0].json, '{"items":[1]}');
  assert.equal(kept.length, 1);
  const replaced = C.namedPlaylistsAfterReplace(store, 'Trip', '{"items":[2]}', true, true);
  assert.equal(replaced[0].json, '{"items":[2]}');
  assert.equal(store[0].json, '{"items":[1]}');

  const names = ['Trip', 'Home'];
  assert.deepEqual(C.namedPlaylistsAfterDelete(names, 'Trip', false), names);
  assert.deepEqual(C.namedPlaylistsAfterDelete(names, 'Trip', pending), names);
  assert.deepEqual(C.namedPlaylistsAfterDelete(names, 'Trip', true), ['Home']);

  const items = [{ path: 'C:\\old\\a.jpg', missing: true }, { path: 'C:\\keep\\b.jpg', missing: false }];
  const rewrites = { 'C:\\old\\a.jpg': 'D:\\new\\a.jpg' };
  const cancelled = C.itemsAfterLocateConfirm(items, rewrites, false);
  assert.equal(cancelled[0].path, items[0].path);
  assert.equal(cancelled[0].missing, true);
  assert.equal(cancelled[1].path, items[1].path);
  const applied = C.itemsAfterLocateConfirm(items, rewrites, true);
  assert.equal(applied[0].path, 'D:\\new\\a.jpg');
  assert.equal(applied[0].missing, false);
  assert.equal(applied[1].path, items[1].path);
  assert.equal(items[0].path, 'C:\\old\\a.jpg');

  assert.equal(C.missingFilesNotice(3), "3 files couldn't be found");
  assert.equal(C.missingFilesNotice(1), "1 file couldn't be found");
  assert.equal(C.missingFilesNotice(0), '');
});

test('one Settings modal holds Ken Burns, shortcuts and Image Updates; no other settings modals', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const markup = html.slice(0, html.indexOf('<script'));
  /* Exactly one settings dialog, with the three sections inside it. */
  assert.equal((markup.match(/id="settings"/g) || []).length, 1);
  const box = markup.slice(markup.indexOf('id="settings"'), markup.indexOf('<!-- Context menu -->'));
  for (const id of ['setPane-kb', 'setPane-keys', 'setPane-adv', 'kbbody', 'kedbody', 'kedlist', 'kbslidelist', 'setImgUpd']) {
    assert.ok(box.includes('id="' + id + '"'), id + ' is inside #settings');
  }
  /* The old separate modals and their own Close buttons are gone. */
  for (const id of ['kbmodal', 'keditor', 'kbclose', 'kedclose', 'lbupdates-link']) {
    assert.ok(!markup.includes('id="' + id + '"'), id + ' is not a separate surface');
    assert.ok(!html.includes("g('" + id + "')"), id + ' is not wired');
  }
  /* Every way in opens the same modal. */
  assert.match(html, /g\('bkb'\)\.onclick = toggleKBModal;/);
  assert.match(html, /function toggleKBModal\(\) \{[^\n]*openSettings\('kb'\)/);
  assert.match(html, /function toggleKeyEditor\(force\) \{[\s\S]{0,200}openSettings\('keys'\)/);
  assert.match(html, /g\('bsettings'\)\.onclick = /);
  assert.match(html, /g\('lbsettings'\)\.onclick = \(e\) => \{ e\.preventDefault\(\); openSettings\(\); \};/);
  assert.match(html, /g\('setImgUpd'\)\.onclick = \(\) => openImageUpdatesPicker\(\);/);
  /* Ctrl+, toggles it and Esc closes it. */
  assert.match(html, /\(e\.ctrlKey \|\| e\.metaKey\) && !e\.altKey && !e\.shiftKey && e\.key === ','\)/);
  assert.match(html, /if \(settingsOpen\(\)\) \{ closeSettings\(\); return; \}/);
  /* The undocked Media Manager window still hides it. */
  assert.match(html, /body\.ssp-playlist-window #settings,/);
});

test('HTML and JS have no bare confirm() and the four prompts await a dialog', () => {
  const bare = /(?<![\w$.])confirm\s*\(/;
  ['./SlideShowPro.html', './slidex-core.js', './demo/SlideShowPro.html'].forEach(rel => {
    const text = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.equal(bare.test(text), false, rel);
  });
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /async function sspConfirm/);
  assert.match(html, /dialog\.confirm\(/);
  assert.match(html, /window\.confirm\(message\)/);
  const resetAt = html.indexOf("g('kedresetall').onclick");
  const reset = html.slice(resetAt, html.indexOf("g('kedsearch')", resetAt));
  assert.match(reset, /await sspConfirm\(/);
  assert.ok(reset.indexOf('await sspConfirm') < reset.indexOf('keyMap[f.id]'));
  const save = html.slice(html.indexOf('async function saveNamedPlaylistFlow'), html.indexOf('function closePlaylistLibrary'));
  assert.match(save, /await sspConfirm\(/);
  assert.ok(save.indexOf('await sspConfirm') < save.indexOf('save_named_playlist'));
  const delAt = html.indexOf('del.onclick = async');
  const del = html.slice(delAt, html.indexOf('btns.appendChild(load)', delAt));
  assert.match(del, /await sspConfirm\(/);
  assert.ok(del.indexOf('await sspConfirm') < del.indexOf('delete_named_playlist'));
  const locate = html.slice(html.indexOf('async function locateMissingFolder'), html.indexOf('function bindFramingExtras'));
  assert.match(locate, /await sspConfirm\(/);
  assert.ok(locate.indexOf('await sspConfirm') < locate.indexOf('register_allowed_paths'));
  assert.ok(locate.indexOf('items[idx] = hit') < locate.indexOf('autoSave()'));
  assert.ok(locate.indexOf('autoSave()') < locate.lastIndexOf('showToast'));
  const caps = fs.readFileSync(new URL('./src-tauri/capabilities/default.json', import.meta.url), 'utf8');
  assert.match(caps, /dialog:allow-ask/);
  assert.match(caps, /dialog:allow-confirm/);
  assert.match(html, /missingFilesNotice/);
  assert.match(html, /planSessionRestore/);
  assert.match(html, /async function restoreTauriSession/);
  assert.match(html, /toggleTimer/);
});

test('launch paths: a later Open-with with new paths is ingested again; the same path set is ingested once (#7)', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const bridge = html.match(/SSP Tauri bridge \(launch-path ingest \+ native drag-drop\)[\s\S]*?(?=<\/script>)/)?.[0];
  assert.ok(bridge, 'expected the Tauri launch-path bridge');
  assert.doesNotMatch(bridge, /\bingested\b/, 'the bridge must allow more than one ingest');
  assert.equal((bridge.match(/\blastIngestKey\s*=(?!=)/g) || []).length, 2,
    'the key should only be assigned at initialization and after opening');
  assert.match(bridge, /let lastIngestKey = '';/);
  const ingest = bridge.match(/async function ingest\(\) \{[\s\S]*?(?=\n  \})/)?.[0];
  assert.ok(ingest, 'expected the ingest function');
  assert.match(ingest, /const paths = await fetchLaunchPaths\(\);\s+if \(!paths\.length\) return;\s+const key = paths\.join\('\\0'\);\s+if \(key === lastIngestKey\) return;\s+const ok = await openLaunchPaths\(paths\);\s+if \(ok\) lastIngestKey = key;/);
  assert.match(bridge, /event\.listen\('ssp-launch-paths', function \(\) \{ ingest\(\); \}\);/);
});

test('the Cast panel can copy the Cast log path', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /id="castLog"/);
  assert.match(html, /Copy Cast log path/);
  assert.match(html, /cast_log_path/);
  const caps = fs.readFileSync(new URL('./src-tauri/capabilities/default.json', import.meta.url), 'utf8');
  assert.match(caps, /allow-cast-log-path/);
  const perms = fs.readFileSync(new URL('./src-tauri/permissions/launch.toml', import.meta.url), 'utf8');
  assert.match(perms, /allow-cast-log-path/);
  assert.match(perms, /cast_log_path/);
  assert.match(perms, /cast_log_dur_fallback/);
  assert.match(caps, /allow-cast-log-dur-fallback/);
});

test('a cast skip message names TV limits and a level the TV may not play', () => {
  assert.equal(C.isCastSkipMessage('Preparing for TV…'), true);
  assert.equal(C.isCastSkipMessage("90 fps, 2560x2560 and 245 Mbit/s aren't supported by the TV"), true);
  assert.equal(C.isCastSkipMessage("10-bit isn't supported by the TV"), true);
  assert.equal(C.isCastSkipMessage('H.264 level 5.2 may not play on this TV'), true);
  assert.equal(C.isCastSkipMessage('HEVC level 5.2 may not play on this TV'), true);
  assert.equal(C.isCastSkipMessage('Unsupported media. Cast plays JPEG, PNG, and MP4 (H.264 + AAC). Skipped.'), true);
  assert.equal(C.isCastSkipMessage("The TV can't play this MKV as-is."), true);
  assert.equal(C.isCastSkipMessage("The TV can't play this HEVC as-is."), true);
  assert.equal(C.isCastSkipMessage('This video is still being written, or it has no moov index yet.'), true);
  assert.equal(C.isCastSkipMessage("Couldn't check this video (file is missing)."), true);
  assert.equal(C.isCastSkipMessage('The TV copy failed.'), true);
  assert.equal(C.isCastSkipMessage('TV unreachable. It may be off or the Wi-Fi dropped.'), false);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const load = html.slice(html.indexOf('function loadCurrent'), html.indexOf('function syncTransport'));
  assert.match(load, /castSkipMessage\(msg\)/);
  assert.match(load, /rememberCastBad\(path\)/);
  assert.match(html, /__sspCastBadPaths/);
});

test('mkv, webm, and mp4 names are kept so cast can verify them', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const src = html.slice(html.indexOf('const IMAGE_EXTS'), html.indexOf('function normalizeMediaPathEntry'));
  const kind = vm.runInNewContext(`${src}
    ({
      mkv: mediaKindFromName('clip.mkv'),
      webm: mediaKindFromName('clip.webm'),
      avi: mediaKindFromName('clip.avi'),
      mp4: mediaKindFromName('cut.mp4'),
      txt: mediaKindFromName('notes.txt'),
      mkvFile: isAcceptedMediaFile({ name: 'clip.mkv', type: '' }),
      webmFile: isAcceptedMediaFile({ name: 'clip.webm', type: '' })
    })`, { String });
  assert.equal(kind.mkv, 'video');
  assert.equal(kind.webm, 'video');
  assert.equal(kind.avi, 'video');
  assert.equal(kind.mp4, 'video');
  assert.equal(kind.txt, null);
  assert.equal(kind.mkvFile, true);
  assert.equal(kind.webmFile, true);
  assert.match(html, /\.mkv/);
});

test('a cast skip during loadCurrent moves straight to the next slide', async () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const src = html.slice(html.indexOf('function currentSkipped'), html.indexOf('function syncTransport'));
  const moves = [];
  const timers = [];
  const core = {
    isCastSkipMessage: C.isCastSkipMessage,
    DEFAULT_IMAGE_DURATION_MS: C.DEFAULT_IMAGE_DURATION_MS
  };
  const sandbox = {
    Promise,
    String,
    Number,
    Math,
    Object,
    window: { __sspCastActive: true, SlideXCore: core },
    SlideXCore: core,
    castActive: true,
    skipBurst: 0,
    skippedNotes: [],
    cur: 0,
    setTimeout(fn, ms) { timers.push(ms); return 0; },
    setStatus() {},
    showToast() {},
    esc(s) { return String(s); },
    sspCastCurrentPath() { return 'C:/slides/bad.mp4'; },
    sspCastCurrentName() { return 'bad.mp4'; },
    sspCastPaths() { return ['C:/slides/a.jpg', 'C:/slides/bad.mp4', 'C:/slides/c.jpg']; },
    sspCastPlaying() { return true; },
    nextMI() { return 1; },
    goTo(index, source) { moves.push([index, source]); },
    call(cmd) {
      assert.equal(cmd, 'cast_load');
      return Promise.reject(new Error("90 fps isn't supported by the TV"));
    }
  };
  const done = vm.runInNewContext(src + '\nloadCurrent("user");', sandbox);
  await done;
  assert.deepEqual(moves, [[1, 'user']]);
  assert.deepEqual(timers, []);
  assert.equal(sandbox.window.__sspCastBadPaths['C:/slides/bad.mp4'], true);
  assert.equal(sandbox.skipBurst, 1);
  assert.equal(sandbox.cur, 0);
});

test('Preparing for TV moves on without marking the item bad', async () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const src = html.slice(html.indexOf('function currentSkipped'), html.indexOf('function syncTransport'));
  const caps = fs.readFileSync(new URL('./src-tauri/capabilities/default.json', import.meta.url), 'utf8');
  const perms = fs.readFileSync(new URL('./src-tauri/permissions/launch.toml', import.meta.url), 'utf8');
  const nsi = fs.readFileSync(new URL('./src-tauri/windows/installer.nsi', import.meta.url), 'utf8');
  const pin = JSON.parse(fs.readFileSync(new URL('./src-tauri/ffmpeg.pin.json', import.meta.url), 'utf8'));
  const tauri = JSON.parse(fs.readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  assert.equal(pin.version, '9.0.2');
  assert.equal(pin.archive_sha256, 'f0e46253c70dfe902bac915dfb4224f0cf1b7c6eeab9da2ccc9a5581f9a71b13');
  assert.equal(pin.exe_sha256, '589e50b766d251afdf181dd664d40bd94407e200b019989fd7468c7d118a28d0');
  assert.equal(tauri.bundle.resources['resources/ffmpeg/ffmpeg.exe'], 'ffmpeg.exe');
  assert.equal(tauri.bundle.resources['resources/ffmpeg/LICENSE'], 'ffmpeg-license.txt');
  assert.match(html, /id="castEncoder"/);
  assert.match(html, /value="libx264"/);
  assert.match(html, /value="h264_mf"/);
  assert.match(html, /value="h264_nvenc"/);
  assert.match(html, /value="h264_qsv"/);
  assert.match(html, /cast_get_tv_encoder/);
  assert.match(html, /cast_set_tv_encoder/);
  assert.match(caps, /allow-cast-get-tv-encoder/);
  assert.match(caps, /allow-cast-set-tv-encoder/);
  assert.match(perms, /cast_get_tv_encoder/);
  assert.match(perms, /cast_set_tv_encoder/);
  assert.doesNotMatch(nsi, /ffmpeg\.exe/);
  assert.equal(
    C.castBannerText({ player_state: 'playing', error: 'Preparing for TV…' }, 'clip.mkv'),
    'Preparing for TV…'
  );
  function runLoad(paths, rejectMessage) {
    const moves = [];
    const statuses = [];
    const core = {
      isCastSkipMessage: C.isCastSkipMessage,
      DEFAULT_IMAGE_DURATION_MS: C.DEFAULT_IMAGE_DURATION_MS
    };
    const sandbox = {
      Promise,
      String,
      Number,
      Math,
      Object,
      window: { __sspCastActive: true, SlideXCore: core },
      SlideXCore: core,
      castActive: true,
      skipBurst: 0,
      skippedNotes: [],
      cur: 0,
      setTimeout() { return 0; },
      setStatus(msg) { statuses.push(msg); },
      showToast() {},
      esc(s) { return String(s); },
      sspCastCurrentPath() { return paths[0]; },
      sspCastCurrentName() { return 'clip.mkv'; },
      sspCastPaths() { return paths; },
      sspCastPlaying() { return true; },
      nextMI() { return 1; },
      goTo(index, source) { moves.push([index, source]); },
      call() { return Promise.reject(new Error(rejectMessage)); }
    };
    return vm.runInNewContext(src + '\nloadCurrent("user");', sandbox).then(() => ({ moves, statuses, sandbox }));
  }
  const moved = await runLoad(
    ['C:/slides/clip.mkv', 'C:/slides/next.jpg'],
    'Preparing for TV…'
  );
  assert.deepEqual(moved.moves, [[1, 'user']]);
  assert.equal(moved.sandbox.window.__sspCastBadPaths, undefined);
  assert.equal(moved.statuses[0], 'Preparing for TV…');
  assert.equal(moved.sandbox.skipBurst, 1);
  const stayed = await runLoad(['C:/slides/clip.mkv'], 'Preparing for TV…');
  assert.deepEqual(stayed.moves, []);
  assert.equal(stayed.sandbox.window.__sspCastBadPaths, undefined);
  assert.equal(stayed.statuses[0], 'Preparing for TV…');
  assert.equal(stayed.sandbox.skipBurst, 0);
});

test('a cast ignores local video events and tags the command source', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /window\.__sspCastActive/);
  assert.match(html, /window\.__sspCastGen/);
  assert.match(html, /stopImmediatePropagation/);
  assert.match(html, /function sspCastHook\(name, source\)/);
  assert.match(html, /goTo\(nextMI\(\), 'timer'\)/);
  const sched = html.slice(html.indexOf('function schedNext()'), html.indexOf('function goTo('));
  assert.match(sched, /if \(!playing \|\| isV\(cur\)\) return/);
  assert.match(html, /ev === "finished"/);
  assert.match(html, /else if \(ev === "finished" && sspCastPlaying\(\)\)/);
  assert.match(html, /loaded > 0 && loaded - 1 !== cur\) goTo\(loaded - 1, 'remote'\)/);
  assert.doesNotMatch(html, /__sspCastMoved/);
  assert.match(html, /ev === "load_failed"/);
  const failed = html.slice(html.indexOf('ev === "load_failed"'), html.indexOf('ev === "paused"'));
  assert.doesNotMatch(failed, /goTo\(/);
  const finished = html.slice(html.indexOf('ev === "finished"'), html.indexOf('if (!field(st, "connected"))'));
  assert.match(finished, /sspCastPlaying\(\)/);
  assert.match(finished, /__sspCastEcho = true/);
  assert.doesNotMatch(finished, /__sspCastMoved/);
  assert.match(finished, /loaded - 1 !== cur/);
  assert.match(finished, /goTo\(loaded - 1, 'remote'\)/);
  assert.match(finished, /item_index/);
  assert.match(html, /sspCastHook\('transport', window\.__sspCastEcho \? 'remote' : 'user'\)/);
  assert.match(html, /sspCastHook\('slide', source \|\| 'user'\)/);
  assert.match(html, /source: src/);
  const play = html.slice(html.indexOf('async function playCurVid'), html.indexOf('function showSlide'));
  assert.match(play, /if \(window\.__sspCastActive\) return/);
  const ended = html.slice(html.indexOf('med.onended'), html.indexOf('return sl;'));
  assert.match(ended, /if \(window\.__sspCastActive\) return/);
  const disc = html.slice(html.indexOf('castDisconnect'), html.indexOf('setInterval(watchNetwork'));
  assert.match(disc, /stopLocalCast\(\)/);
  assert.match(disc, /cast_disconnect/);
});

test('the cast banner follows status immediately and shows Paused', () => {
  assert.equal(C.castBannerText({ player_state: 'paused' }, 'clip.mp4'), 'Paused');
  assert.equal(C.castBannerText({ player_state: 'PAUSED', error: '' }, 'clip.mp4'), 'Paused');
  assert.equal(C.castBannerText({ player_state: 'playing' }, 'clip.mp4'), 'Casting clip.mp4.');
  assert.equal(C.castBannerText({ player_state: 'playing' }, ''), 'Casting the current slide.');
  assert.equal(
    C.castBannerText({ player_state: 'playing', error: '90 fps isn\'t supported by the TV' }, 'clip.mp4'),
    '90 fps isn\'t supported by the TV'
  );
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const load = html.slice(html.indexOf('function loadCurrent'), html.indexOf('function syncTransport'));
  const sync = html.slice(html.indexOf('function syncTransport'), html.indexOf('function poll'));
  const poll = html.slice(html.indexOf('function poll()'), html.indexOf('window.__sspCast = {'));
  assert.match(load, /refreshCastBanner\(\)/);
  assert.doesNotMatch(load, /setTimeout/);
  assert.match(sync, /refreshCastBanner\(\)/);
  assert.doesNotMatch(sync, /setTimeout/);
  assert.match(poll, /applyCastBanner\(st\)/);
  assert.doesNotMatch(poll, /setTimeout/);
  assert.match(html, /SlideXCore\.castBannerText/);
});

test('batch 6 FW1: the firewall line says "Checking firewall…" until the check returns', async () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const sentence = 'No Private inbound rule for slideshowpro.exe. Cast needs TCP 30200-30215 and UDP 5353 on private networks. Re-run the installer and accept the Windows prompt.';
  const markup = html.slice(html.indexOf('id="castFirewall"'), html.indexOf('id="castFirewall"') + 400);
  assert.match(markup, /id="castFirewall">Checking firewall…<\/div>/);
  assert.doesNotMatch(markup, /No Private inbound rule/);
  const refresh = html.slice(html.indexOf('function refreshFirewall'), html.indexOf('function watchNetwork'));
  // Every check starts from "Checking firewall…", also when the panel opens again.
  assert.match(refresh, /firewallEl\.textContent = FW_CHECKING;/);
  assert.ok(refresh.indexOf('FW_CHECKING;') < refresh.indexOf('call("cast_firewall_status")'));
  assert.match(html, /var FW_CHECKING = "Checking firewall…";/);
  assert.ok(html.includes('var FW_MISSING = "' + sentence + '";'), 'the missing-rules sentence is kept');
  // A failed check falls back to the missing-rules sentence, and not after Close.
  const catchBody = refresh.slice(refresh.indexOf('.catch'));
  assert.match(catchBody, /if \(!panel\.classList\.contains\("open"\)\) return;/);
  assert.match(catchBody, /firewallEl\.textContent = FW_MISSING;/);
  assert.match(refresh, /status=match/);
  assert.match(refresh, /status=present/);
  const sandbox = {
    Promise,
    panel: { classList: { contains: () => true } },
    firewallEl: { textContent: sentence },
    FW_CHECKING: 'Checking firewall…',
    FW_MISSING: sentence,
    call() {
      return Promise.resolve({
        state: 'added',
        detail: 'Private firewall rules are installed for slideshowpro.exe: TCP 30200-30215 and UDP 5353.'
      });
    }
  };
  vm.runInNewContext(refresh + '\nrefreshFirewall();', sandbox);
  await Promise.resolve();
  assert.equal(
    sandbox.firewallEl.textContent,
    'Private firewall rules are installed for slideshowpro.exe: TCP 30200-30215 and UDP 5353.'
  );
  sandbox.firewallEl.textContent = sentence;
  sandbox.call = () => Promise.resolve({ state: 'present', detail: '' });
  vm.runInNewContext(refresh + '\nrefreshFirewall();', sandbox);
  await Promise.resolve();
  assert.equal(sandbox.firewallEl.textContent, '');
  sandbox.firewallEl.textContent = sentence;
  sandbox.call = () => Promise.resolve({ state: 'match', detail: 'status=match' });
  vm.runInNewContext(refresh + '\nrefreshFirewall();', sandbox);
  await Promise.resolve();
  assert.equal(sandbox.firewallEl.textContent, '');
  sandbox.firewallEl.textContent = sentence;
  sandbox.call = () => Promise.reject(new Error('query failed'));
  vm.runInNewContext(refresh + '\nrefreshFirewall();', sandbox);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sandbox.firewallEl.textContent, sentence);
});

test('Tools panel has four labelled groups, every control keeps its ID, and rows show keys', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const start = html.indexOf('<div id="ctrls-overflow"');
  const panel = html.slice(start, html.indexOf('<!-- Unified Media Dock -->', start));
  assert.match(panel, /role="region" aria-label="Tools"/);
  assert.match(html, /id="bmore"[^>]*>Tools<\/button>/, 'the bar button says Tools');
  const groups = [...panel.matchAll(/<div class="tglbl" id="[^"]+">([^<]+)<\/div>/g)].map(m => m[1]);
  assert.deepEqual(groups, ['Playback', 'Image', 'Motion &amp; view', 'Export &amp; create']);
  for (const id of ['brev', 'bsd', 'slb', 'bsu', 'bmu', 'vsl', 'dsel', 'tsel', 'vskip', 'bru', 'bcol', 'bcrop', 'bmh', 'bmv', 'brcw', 'brccw',
    'btheme', 'bhmax', 'bvmax', 'bfname', 'bss', 'bexport', 'bexportcrop', 'toolsFind']) {
    assert.equal((html.match(new RegExp('id="' + id + '"', 'g')) || []).length, 1, id + ' appears once');
    assert.ok(panel.includes('id="' + id + '"'), id + ' is in the Tools panel');
  }
  /* Every labelled row names its command; key badges point at real keymap ids. */
  const labels = [...panel.matchAll(/<span class="tlbl">([^<]*)<\/span>/g)].map(m => m[1]);
  assert.ok(labels.length >= 20 && labels.every(Boolean), 'rows have text labels');
  const cmds = [...panel.matchAll(/data-cmd="(\w+)"/g)].map(m => m[1]);
  for (const c of cmds) assert.match(html, new RegExp("\\{id:'" + c + "'"), c + ' is a keymap command');
  assert.match(html, /querySelectorAll\('#ctrls-overflow \.kbd\[data-cmd\]'\)/);
  /* Type-to-find. */
  assert.equal(C.toolMatches('Mirror horizontal h', 'mirror'), true);
  assert.equal(C.toolMatches('Mirror horizontal h', 'MIRROR hor'), true);
  assert.equal(C.toolMatches('Rotate clockwise r', 'mirror'), false);
  assert.equal(C.toolMatches('Screenshot s', '  '), true);
});

test('the TV unreachable banner comes only from cast_status', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const load = html.slice(html.indexOf('function loadCurrent'), html.indexOf('function syncTransport'));
  const sync = html.slice(html.indexOf('function syncTransport'), html.indexOf('function poll'));
  const poll = html.slice(html.indexOf('if (!field(st, "connected"))'), html.indexOf('window.__sspCast = {'));
  assert.doesNotMatch(load, /stopLocalCast/);
  assert.doesNotMatch(load, /unreachable/);
  assert.doesNotMatch(sync, /stopLocalCast/);
  assert.doesNotMatch(sync, /unreachable/);
  assert.match(poll, /if \(!field\(st, "connected"\)\)/);
  assert.match(poll, /stopLocalCast\(\)/);
  assert.match(poll, /TV unreachable/);
});

test('a photo timer then a video FINISHED leaves cur on item 3', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const goToSrc = html.slice(html.indexOf('function goTo('), html.indexOf('function updPlayBtn'));
  const finishedSrc = html.slice(
    html.indexOf('else if (ev === "finished" && sspCastPlaying())'),
    html.indexOf('if (!field(st, "connected"))')
  );
  const sandbox = {
    console,
    clearTimeout,
    clearInterval,
    setTimeout,
    cancelAnimationFrame() {},
    cur: 0,
    playing: true,
    tmr: null,
    ptmr: null,
    kbId: null,
    compKbId: null,
    kbManualHold: false,
    transitionType: 'none',
    sls: [],
    stage: { classList: { remove() {} } },
    getMediaItems() {
      return [
        { name: 'one.jpg', path: '/p/one.jpg' },
        { name: 'two.mp4', path: '/p/two.mp4' },
        { name: 'three.jpg', path: '/p/three.jpg' },
      ];
    },
    isV(i) { return i === 1; },
    remountStageWindow() {},
    getSl() { return null; },
    sspCastHook() {},
    applySlideSettings() {},
    scrollStripTo() {},
    updStripActive() {},
    g() { return { textContent: '' }; },
    pauseVids() {},
    showMaxCompanion() {},
    staticT() {},
    startKB() {},
    startProg() {},
    schedNext() {},
    updPlCur() {},
    scheduleStagePrune() {},
    notifyPlaylistSync() {},
    playCurVid() {},
    startVProg() {},
    SSP_IS_PLAYLIST_WINDOW: false,
    window: { __sspCastActive: true },
  };
  vm.runInNewContext(`
    function field(obj, name) {
      if (!obj) return undefined;
      if (obj[name] != null) return obj[name];
      return undefined;
    }
    function sspCastPlaying() { return !!playing; }
    ${goToSrc}
    function applyFinished(st) {
      var ev = field(st, "remote_event");
      if (false) {}
      ${finishedSrc}
    }
  `, sandbox);
  sandbox.goTo(1, 'timer');
  assert.equal(sandbox.cur, 1);
  sandbox.applyFinished({ remote_event: 'finished', item_index: 3 });
  assert.equal(sandbox.cur, 2);
});

function whatsappShots(n) {
  const items = [];
  for (let i = 1; i <= n; i++) {
    const name = `WhatsApp Image 2026-10-14 at 09.0${i}.0${i}.jpg`;
    items.push({
      id: `wa-${i}`,
      type: 'image',
      name,
      path: `C:\\Users\\John\\Pictures\\${name}`
    });
  }
  return items;
}

function shotNames(items) {
  return items.map(it => it.name);
}

const pageHtml = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
const tauriConf = JSON.parse(fs.readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf8'));

test('reordering by handle works', () => {
  const shots = whatsappShots(8);
  const rows = C.stackMediaRows(shots.length);
  assert.equal(C.pointerPassedReorderThreshold(2, 2), false);
  assert.equal(pageHtml.includes('pointerPassedReorderThreshold'), true);
  assert.equal(pageHtml.includes('reorderByHandle'), true);
  assert.equal(pageHtml.includes("addEventListener('dragstart'"), false);
  assert.equal(pageHtml.includes('div.draggable = true'), false);
  const below = C.reorderByHandle({
    items: shots,
    rows,
    fromItemsIdx: 0,
    clientY: rows[0].top + 2,
    listTop: 0,
    scrollTop: 0,
    selected: []
  });
  assert.equal(below.moved, false);
  assert.deepEqual(Array.from(shotNames(below.items)), shotNames(shots));
  const moved = C.reorderByHandle({
    items: shots,
    rows,
    fromItemsIdx: 0,
    clientY: rows[2].top + rows[2].height * 0.75,
    listTop: 0,
    scrollTop: 0,
    selected: []
  });
  assert.equal(moved.moved, true);
  assert.equal(moved.hit.after, true);
  assert.equal(moved.hit.itemsIdx, 2);
  assert.deepEqual(Array.from(shotNames(moved.items)), [
    shots[1].name, shots[2].name, shots[0].name,
    shots[3].name, shots[4].name, shots[5].name, shots[6].name, shots[7].name
  ]);
  const multi = C.reorderByHandle({
    items: shots,
    rows,
    fromItemsIdx: 0,
    clientY: rows[7].top + rows[7].height * 0.75,
    selected: [0, 1]
  });
  assert.equal(multi.clearedSelection, true);
  assert.deepEqual(Array.from(shotNames(multi.items)), [
    shots[2].name, shots[3].name, shots[4].name, shots[5].name, shots[6].name, shots[7].name,
    shots[0].name, shots[1].name
  ]);
});

test('reordering by strip works', () => {
  const shots = whatsappShots(8);
  assert.equal(pageHtml.includes('reorderByStrip'), true);
  const leftOfFirst = C.STRIP_PAD_X + C.STRIP_THUMB_W * 0.25;
  const moved = C.reorderByStrip({
    items: shots,
    fromMediaIndex: 7,
    clientX: leftOfFirst,
    stripLeft: 0,
    scrollLeft: 0
  });
  assert.equal(moved.moved, true);
  assert.equal(moved.hit.mediaIndex, 0);
  assert.equal(moved.hit.after, false);
  assert.deepEqual(Array.from(shotNames(moved.items)), [
    shots[7].name, shots[0].name, shots[1].name, shots[2].name,
    shots[3].name, shots[4].name, shots[5].name, shots[6].name
  ]);
  const withFolder = [
    { type: 'folder', id: 'f', name: 'Trip' },
    shots[0], shots[1]
  ];
  const folderMove = C.reorderByStrip({
    items: withFolder,
    fromMediaIndex: 1,
    clientX: C.STRIP_PAD_X + C.STRIP_THUMB_W * 0.25,
    stripLeft: 0,
    scrollLeft: 0
  });
  assert.deepEqual(Array.from(folderMove.items.map(it => it.name)), ['Trip', shots[1].name, shots[0].name]);
  assert.deepEqual(Array.from(C.playbackNames(folderMove.items)), [shots[1].name, shots[0].name]);
});

function missingFile() {
  return {
    id: 'gone',
    type: 'image',
    name: 'missing.jpg',
    path: 'C:\\Users\\John\\Pictures\\missing.jpg',
    missing: true,
    unavailable: true
  };
}

// [s0, missing, s1, s2, s3]. selectedItems is the Media Manager mi, which skips
// the missing file, so [1, 2] is s1 and s2. Dropping them after s3 leaves the
// missing file where it is.
function playlistPastUnavailable(shots) {
  return [shots[0], missingFile(), shots[1], shots[2], shots[3]];
}

function rowsForPlaylist(items) {
  const h = C.PL_MEDIA_IMAGE_H;
  return items.map((_, i) => ({
    itemsIdx: i,
    top: C.PL_PAD_Y + i * h,
    height: h
  }));
}

test('multi-select drag by the list handle moves past one unavailable item', () => {
  const shots = whatsappShots(4);
  const items = playlistPastUnavailable(shots);
  const rows = rowsForPlaylist(items);
  const moved = C.reorderByHandle({
    items,
    rows,
    fromItemsIdx: 2,
    clientY: rows[4].top + rows[4].height * 0.75,
    selected: [1, 2]
  });
  assert.equal(moved.moved, true);
  assert.equal(moved.clearedSelection, true);
  assert.deepEqual(Array.from(shotNames(moved.items)), [
    shots[0].name, 'missing.jpg', shots[3].name, shots[1].name, shots[2].name
  ]);
  assert.equal(moved.items[1].unavailable, true);
  assert.equal(moved.items[1], items[1]);
});

test('multi-select drag by the strip moves past one unavailable item', () => {
  const shots = whatsappShots(4);
  const items = playlistPastUnavailable(shots);
  assert.deepEqual(Array.from(C.playbackNames(items)), [
    shots[0].name, shots[1].name, shots[2].name, shots[3].name
  ]);
  const cell = C.STRIP_THUMB_W + C.STRIP_GAP;
  const clientX = C.STRIP_PAD_X + 3 * cell + C.STRIP_THUMB_W / 2;
  const moved = C.reorderByStrip({
    items,
    fromMediaIndex: 1,
    clientX,
    stripLeft: 0,
    scrollLeft: 0,
    selected: [1, 2]
  });
  assert.equal(moved.moved, true);
  assert.equal(moved.hit.mediaIndex, 3);
  assert.equal(moved.hit.after, true);
  assert.equal(moved.clearedSelection, true);
  assert.deepEqual(Array.from(shotNames(moved.items)), [
    shots[0].name, 'missing.jpg', shots[3].name, shots[1].name, shots[2].name
  ]);
  assert.equal(moved.items[1].unavailable, true);
  assert.match(
    pageHtml,
    /function getMediaItems\(\) \{ return items\.filter\(it => it\.type !== 'folder' && !it\.unavailable && !it\.missing\); \}/
  );
});

test('a single drag with nothing selected keeps the slide on screen', () => {
  const shots = whatsappShots(8);
  const rows = C.stackMediaRows(shots.length);
  const beforeCur = 3;
  const cell = C.STRIP_THUMB_W + C.STRIP_GAP;
  const byHandle = C.reorderByHandle({
    items: shots,
    rows,
    fromItemsIdx: 1,
    clientY: rows[2].top + rows[2].height * 0.75,
    listTop: 0,
    scrollTop: 0,
    selected: []
  });
  assert.equal(byHandle.moved, true);
  assert.equal(byHandle.clearedSelection, false);
  const handleCur = C.playbackIndexAfterReorder(shots, beforeCur, byHandle.items);
  assert.equal(C.playbackMedia(byHandle.items)[handleCur].name, shots[beforeCur].name);
  const handleSelf = C.reorderByHandle({
    items: shots,
    rows,
    fromItemsIdx: beforeCur,
    clientY: rows[4].top + rows[4].height * 0.75,
    listTop: 0,
    scrollTop: 0,
    selected: []
  });
  assert.equal(handleSelf.moved, true);
  const handleSelfCur = C.playbackIndexAfterReorder(shots, beforeCur, handleSelf.items);
  assert.equal(C.playbackMedia(handleSelf.items)[handleSelfCur].name, shots[beforeCur].name);
  const byStrip = C.reorderByStrip({
    items: shots,
    fromMediaIndex: 1,
    clientX: C.STRIP_PAD_X + 2 * cell + C.STRIP_THUMB_W * 0.75,
    stripLeft: 0,
    scrollLeft: 0,
    selected: []
  });
  assert.equal(byStrip.moved, true);
  assert.equal(byStrip.clearedSelection, false);
  const stripCur = C.playbackIndexAfterReorder(shots, beforeCur, byStrip.items);
  assert.equal(C.playbackMedia(byStrip.items)[stripCur].name, shots[beforeCur].name);
  const stripSelf = C.reorderByStrip({
    items: shots,
    fromMediaIndex: beforeCur,
    clientX: C.STRIP_PAD_X + 4 * cell + C.STRIP_THUMB_W * 0.75,
    stripLeft: 0,
    scrollLeft: 0,
    selected: []
  });
  assert.equal(stripSelf.moved, true);
  const stripSelfCur = C.playbackIndexAfterReorder(shots, beforeCur, stripSelf.items);
  assert.equal(C.playbackMedia(stripSelf.items)[stripSelfCur].name, shots[beforeCur].name);
});

test('the slide on screen stays the same after a move', () => {
  const shots = whatsappShots(8);
  const rows = C.stackMediaRows(shots.length);
  const beforeCur = 2;
  const moved = C.reorderByHandle({
    items: shots,
    rows,
    fromItemsIdx: 0,
    clientY: rows[2].top + rows[2].height * 0.75,
    selected: []
  });
  const next = C.playbackIndexAfterReorder(shots, beforeCur, moved.items);
  assert.equal(C.playbackMedia(moved.items)[next].name, shots[2].name);
  assert.notEqual(C.playbackMedia(moved.items)[beforeCur].name, shots[2].name);
  const apply = pageHtml.slice(pageHtml.indexOf('function applyReorderResult'), pageHtml.indexOf('function plHitTest'));
  assert.match(apply, /playbackIndexAfterReorder\(beforeItems, beforeCur, items\)/);
  assert.equal(apply.includes('rebuildSlides(cur)'), false);
  const assignAt = apply.indexOf('cur = nextCur');
  const rebuildAt = apply.indexOf('rebuildSlides(nextCur)');
  assert.ok(assignAt >= 0 && rebuildAt > assignAt);
});

test('clicking a strip thumbnail jumps to that slide', () => {
  const thumb = pageHtml.slice(pageHtml.indexOf('function createStripThumb'), pageHtml.indexOf('function unmountStripThumb'));
  assert.equal(thumb.includes('ti.onclick'), false);
  assert.match(thumb, /tw\.addEventListener\('click', \(\) => goTo\(i\)\)/);
  const start = pageHtml.slice(pageHtml.indexOf('function startPointerReorder'), pageHtml.indexOf('function onReorderPointerMove'));
  assert.equal(start.includes('setPointerCapture'), false);
  const move = pageHtml.slice(pageHtml.indexOf('function onReorderPointerMove'), pageHtml.indexOf('function onReorderPointerEnd'));
  const thresholdAt = move.indexOf('pointerPassedReorderThreshold');
  const captureAt = move.indexOf('setPointerCapture');
  assert.ok(thresholdAt >= 0 && captureAt > thresholdAt);
  const row = pageHtml.slice(pageHtml.indexOf('function createPlMediaRow'), pageHtml.indexOf('function plRowMatchesEl'));
  assert.match(row, /goTo\(thisMI\)/);
  assert.equal(row.includes('setPointerCapture'), false);
  assert.match(row, /div\.onclick = e =>/);
  assert.match(move, /maybeAutoScrollList\(e\.clientY\)/);
  assert.equal(C.pointerPassedReorderThreshold(0, 0), false);
  assert.equal(C.pointerPassedReorderThreshold(3, 0), false);
  assert.equal(C.pointerPassedReorderThreshold(4, 0), true);
});

test('playlist undo: Remove, Shuffle and Reorder undo and redo in order, capped at 100', () => {
  const a = { id: 'a' }, b = { id: 'b' }, c = { id: 'c' };
  let h = C.undoHistory();
  let list = [a, b, c];
  h = C.undoCommit(h, 'Remove', { items: list.slice(), cur: 1 });
  list = [a, c];
  h = C.undoCommit(h, 'Shuffle', { items: list.slice(), cur: 0 });
  list = [c, a];
  let step = C.undoStep(h, { items: list.slice(), cur: 0 });
  assert.equal(step.label, 'Shuffle');
  assert.deepEqual(step.snap.items.map(x => x.id), ['a', 'c']);
  h = step.history; list = step.snap.items;
  step = C.undoStep(h, { items: list.slice(), cur: 0 });
  assert.equal(step.label, 'Remove');
  assert.deepEqual(step.snap.items.map(x => x.id), ['a', 'b', 'c']);
  assert.equal(step.snap.cur, 1);
  assert.strictEqual(step.snap.items[1], b, 'the removed item object comes back, edits and all');
  h = step.history; list = step.snap.items;
  assert.equal(C.undoStep(h, { items: list, cur: 1 }), null, 'nothing left to undo');
  step = C.redoStep(h, { items: list.slice(), cur: 1 });
  assert.equal(step.label, 'Remove');
  assert.deepEqual(step.snap.items.map(x => x.id), ['a', 'c']);
  h = step.history;
  /* A new edit clears redo. */
  h = C.undoCommit(h, 'Reorder', { items: [a, c], cur: 0 });
  assert.equal(h.future.length, 0);
  assert.equal(C.redoStep(h, { items: [c, a], cur: 0 }), null);
  /* Cap. */
  let big = C.undoHistory();
  for (let i = 0; i < 130; i++) big = C.undoCommit(big, 'Reorder ' + i, { items: [], cur: i });
  assert.equal(big.past.length, C.PLAYLIST_UNDO_CAP);
  assert.equal(C.PLAYLIST_UNDO_CAP, 100);
  assert.equal(big.past[0].snap.cur, 30, 'the oldest steps drop off first');
});

test('playlist undo keys are Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z, and every playlist edit records a step', () => {
  const k = (key, mods = {}) => C.undoKeyAction({ key, ctrlKey: true, ...mods });
  assert.equal(k('z'), 'undo');
  assert.equal(k('Z', { shiftKey: true }), 'redo');
  assert.equal(k('y'), 'redo');
  assert.equal(C.undoKeyAction({ key: 'z', metaKey: true }), 'undo');
  assert.equal(C.undoKeyAction({ key: 'z' }), null, 'plain z stays free');
  assert.equal(C.undoKeyAction({ key: 'y' }), null, 'plain y stays Lowlights −');
  assert.equal(k('z', { altKey: true }), null);
  assert.equal(k('x'), null);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const body = name => {
    const i = html.indexOf('function ' + name + '(');
    assert.ok(i >= 0, name);
    return html.slice(i, html.indexOf('\n}\n', i));
  };
  assert.match(body('removeItem'), /recordPlaylistEdit\('Remove'\)/);
  assert.match(body('shufflePlaylist'), /recordPlaylistEdit\('Shuffle'\)[\s\S]*toastPlaylistEdit\('Shuffle'\)/);
  assert.match(body('applyReorderResult'), /recordPlaylistEdit\('Reorder'\)/);
  assert.match(html, /recordPlaylistEdit\('Duplicate'\);\n  const dup = /);
  /* Recycle Bin moves restart history; remove-only is a step. */
  assert.match(body('removePlaylistFiles'), /if \(clearLS\) clearPlaylistUndo\(\); else recordPlaylistEdit\('Remove'\);/);
  /* New session, a loaded playlist, and a restored list start with empty history. */
  assert.match(body('build'), /clearPlaylistUndo\(\)/);
  /* The key check sits after the text-field guard, so fields keep their own Ctrl+Z. */
  /* After the merge with Undock (#55), the second-window key guard sits between them: the second window never runs undo. */
  const guard = html.indexOf('  if (editing) return;\n\n  /* Second window: keys become intents for main; stage keys do nothing here. */\n  if (SSP_IS_PLAYLIST_WINDOW) { swChildKey(e); return; }\n\n  /* Ctrl+Z');
  assert.ok(guard > 0, 'undo keys run after the text-editing guard and the second-window key guard');
  assert.match(html, /data-pl-undo/);
});

test('removing the last item can be undone: the toast shows Undo and Ctrl+Z brings it back', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const fn = name => {
    const i = html.indexOf('\nfunction ' + name + '(');
    assert.ok(i >= 0, name);
    return html.slice(i + 1, html.indexOf('\n}\n', i) + 2);
  };
  const src = ['playlistSnapshot', 'recordPlaylistEdit', 'clearPlaylistUndo', 'playlistUndoPending', 'emptyPlaylistKeepUndo',
    'toastPlaylistEdit', 'undoPlaylistEdit', 'removeItem', 'removePlaylistFiles'].map(fn).join('\n');
  const toasts = [];
  const view = { dz: 'none', viewer: 'flex' };
  const sb = {
    SlideXCore: C, console, Math,
    /* Main window (Undock #55): removeItem's second-window early return is not taken. */
    SSP_IS_PLAYLIST_WINDOW: false, sspIsMainWindow: () => true, swChildIntent() { throw new Error('main window must not send intents'); },
    items: [], cur: 0, sessionLoaded: true, lastClickedMI: -1, selectedItems: new Set(),
    plUndo: { past: [], future: [] },
    localStorage: { removeItem() {} }, lsKey: k => k,
    getMediaItems() { return sb.items.filter(it => it.type !== 'folder'); },
    showToast(html) { toasts.push(html); },
    rebuildSlides() {}, buildPlRows() {}, playlistChromeOpen: () => true, autoSave() {}, notifyPlaylistSync() {},
    forgetEmptiedSession() { sb.forgot = true; },
    dz: { style: { set display(v) { view.dz = v; } } },
    viewer: { style: { set display(v) { view.viewer = v; } } },
    /* The real bru resets to the landing screen and starts a clean history. */
    g: id => id === 'bru' ? { click() { sb.clearPlaylistUndo(); sb.items = []; sb.sessionLoaded = false; view.dz = 'flex'; view.viewer = 'none'; } } : null
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(src + '\nObject.assign(globalThis, { playlistSnapshot, recordPlaylistEdit, clearPlaylistUndo, playlistUndoPending, emptyPlaylistKeepUndo, toastPlaylistEdit, undoPlaylistEdit, removeItem, removePlaylistFiles });', sb);
  const only = { id: 'only', name: 'only.jpg', type: 'image', path: 'C:\\p\\only.jpg', clr: { b: 120 } };
  sb.items = [only];
  vm.runInContext('removeItem(0, false)', sb);
  assert.equal(sb.getMediaItems().length, 0, 'list is empty, back on the landing screen');
  assert.equal(view.viewer, 'none');
  assert.match(toasts.at(-1), /Remove done\. <button[^>]*data-pl-undo[^>]*>Undo<\/button>/, 'the Undo toast appears');
  assert.equal(sb.plUndo.past.length, 1, 'history survives the landing reset');
  /* Ctrl+Z on the empty list is allowed while history is pending. */
  assert.match(html, /if \(undoAct && \(getMediaItems\(\)\.length \|\| playlistUndoPending\(\)\)\)/);
  assert.equal(vm.runInContext('undoPlaylistEdit(false)', sb), true);
  assert.equal(sb.getMediaItems().length, 1);
  assert.strictEqual(sb.items[0], only, 'the same item comes back, edits and all');
  assert.equal(sb.items[0].clr.b, 120);
  assert.equal(view.viewer, 'flex', 'the viewer is shown again');
  assert.equal(sb.sessionLoaded, true, 'the session saves again');
  assert.equal(toasts.at(-1), 'Undid: Remove.');
  /* Redo empties it again, and it can still be undone. */
  assert.equal(vm.runInContext('undoPlaylistEdit(true)', sb), true);
  assert.equal(sb.getMediaItems().length, 0);
  assert.equal(vm.runInContext('undoPlaylistEdit(false)', sb), true);
  assert.equal(sb.getMediaItems().length, 1);
  /* Remove-only on the last item: same. */
  vm.runInContext("removePlaylistFiles([{ path: 'C:\\\\p\\\\only.jpg', name: 'only.jpg' }], false, true)", sb);
  assert.equal(sb.getMediaItems().length, 0);
  assert.ok(sb.plUndo.past.length >= 1);
  assert.equal(vm.runInContext('undoPlaylistEdit(false)', sb), true);
  assert.equal(sb.getMediaItems().length, 1);
  /* A Recycle Bin move still clears the history. */
  vm.runInContext("removePlaylistFiles([{ path: 'C:\\\\p\\\\only.jpg', name: 'only.jpg' }], true, true)", sb);
  assert.equal(sb.getMediaItems().length, 0);
  assert.equal(sb.plUndo.past.length + sb.plUndo.future.length, 0, 'recycle leaves nothing to undo');
  assert.equal(vm.runInContext('undoPlaylistEdit(false)', sb), false);
  assert.equal(sb.getMediaItems().length, 0);
});

test('new order holds after Next/Prev and after save and reopen', () => {
  const shots = whatsappShots(8);
  const rows = C.stackMediaRows(shots.length);
  const moved = C.reorderByHandle({
    items: shots,
    rows,
    fromItemsIdx: 0,
    clientY: rows[2].top + rows[2].height * 0.75,
    selected: []
  });
  const cur = C.playbackIndexAfterReorder(shots, 0, moved.items);
  assert.equal(C.playbackMedia(moved.items)[cur].name, shots[0].name);
  const next = C.stepMediaIndex(C.playbackMedia(moved.items).length, cur, false);
  const prev = C.stepMediaIndex(C.playbackMedia(moved.items).length, next, true);
  assert.equal(C.playbackMedia(moved.items)[next].name, shots[3].name);
  assert.equal(prev, cur);
  assert.deepEqual(Array.from(shotNames(moved.items)), [
    shots[1].name, shots[2].name, shots[0].name,
    shots[3].name, shots[4].name, shots[5].name, shots[6].name, shots[7].name
  ]);
  assert.equal(pageHtml.includes('items = result.items'), true);
  assert.equal(pageHtml.includes('schedAutoSave()'), true);
  const doc = C.buildPlaylistDocument({ items: moved.items, savedAt: 1 });
  const opened = C.planSessionRestore(C.normalizePlaylist(JSON.parse(JSON.stringify(doc))).items, () => true);
  assert.deepEqual(Array.from(opened.items.map(it => it.path)), moved.items.map(it => it.path));
  assert.deepEqual(Array.from(opened.items.map(it => it.name)), Array.from(shotNames(moved.items)));
  assert.equal(opened.missing, 0);
});

test('playback follows the new order', () => {
  const shots = whatsappShots(8);
  const moved = C.reorderByStrip({
    items: shots,
    fromMediaIndex: 7,
    clientX: C.STRIP_PAD_X + C.STRIP_THUMB_W * 0.25,
    stripLeft: 0,
    scrollLeft: 0
  });
  const order = [
    shots[7].name, shots[0].name, shots[1].name, shots[2].name,
    shots[3].name, shots[4].name, shots[5].name, shots[6].name
  ];
  assert.deepEqual(Array.from(C.playbackNames(moved.items, 0, 8, false)), order);
  const len = C.playbackMedia(moved.items).length;
  assert.equal(C.playbackNames(moved.items, C.stepMediaIndex(len, 7, false), 1, false)[0], order[0]);
  assert.equal(C.playbackNames(moved.items, 0, 8, true)[1], order[7]);
});

test('dropping files from Explorer still works', () => {
  assert.equal(tauriConf.app.windows[0].dragDropEnabled, true);
  assert.equal(pageHtml.includes('tauri://drag-drop'), true);
  assert.equal(pageHtml.includes('planExplorerFileDrop'), true);
  assert.equal(pageHtml.includes('openMediaPaths(media'), true);
  const shots = whatsappShots(8).map(it => it.path);
  const dropped = shots.concat(['C:\\Users\\John\\Desktop\\notes.txt']);
  const ontoShow = C.planExplorerFileDrop(dropped, { viewerOpen: true, itemCount: 8 });
  assert.deepEqual(Array.from(ontoShow.media), shots);
  assert.deepEqual(Array.from(ontoShow.skipped), ['C:\\Users\\John\\Desktop\\notes.txt']);
  assert.equal(ontoShow.append, true);
  const ontoEmpty = C.planExplorerFileDrop(dropped, { viewerOpen: false, itemCount: 0 });
  assert.equal(ontoEmpty.append, false);
  assert.equal(ontoEmpty.media.length, 8);
  const empty = C.planExplorerFileDrop([], { viewerOpen: true, itemCount: 3 });
  assert.equal(empty.media.length, 0);
  assert.equal(empty.append, true);
});

test('user media is never permanently deleted and the confirm names files', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const demo = fs.readFileSync(new URL('./demo/SlideShowPro.html', import.meta.url), 'utf8');
  const core = fs.readFileSync(new URL('./slidex-core.js', import.meta.url), 'utf8');
  const trash = fs.readFileSync(new URL('./src-tauri/src/media_trash.rs', import.meta.url), 'utf8');
  const lib = fs.readFileSync(new URL('./src-tauri/src/lib.rs', import.meta.url), 'utf8');
  [html, demo, core].forEach((text) => {
    assert.doesNotMatch(text, /fileHandle\.remove\s*\(/);
    assert.doesNotMatch(text, /confirmDeleteFile/);
    assert.doesNotMatch(text, /\bunlink(?:Sync)?\s*\(/);
    assert.doesNotMatch(text, /\brm(?:Sync)?\s*\(/);
  });
  const trashImpl = trash.split('#[cfg(test)]')[0];
  assert.match(trashImpl, /FOF_ALLOWUNDO/);
  assert.match(trashImpl, /FOFX_RECYCLEONDELETE/);
  assert.match(trashImpl, /slidex-recycle/);
  assert.match(trashImpl, /TSF_DELETE_RECYCLE_IF_POSSIBLE/);
  assert.match(trashImpl, /DRIVE_FIXED/);
  assert.doesNotMatch(trashImpl, /trash::delete/);
  assert.doesNotMatch(trashImpl, /remove_file|remove_dir|std::fs::remove/);
  assert.doesNotMatch(trashImpl, /FOF_WANTNUKEWARNING/);
  const cmd = lib.slice(lib.indexOf('fn trash_media_files'), lib.indexOf('fn cast_set_playlist'));
  assert.match(lib.slice(lib.lastIndexOf('fn trash_media_files') - 80, lib.indexOf('fn trash_media_files')), /#\[tauri::command\(async\)\]/);
  assert.match(lib.slice(lib.indexOf('fn cast_connect') - 80, lib.indexOf('fn cast_connect')), /#\[tauri::command\(async\)\]/);
  assert.match(lib.slice(lib.indexOf('fn cast_cancel_connect') - 80, lib.indexOf('fn cast_cancel_connect')), /#\[tauri::command\(async\)\]/);
  assert.match(cmd, /media_trash::trash_user_media/);
  assert.doesNotMatch(cmd, /remove_file|remove_dir/);
  assert.match(html, /trash_media_files/);
  assert.match(html, /id="delConfirm"/);
  assert.match(html, /id="ctx-del-sep"/);
  assert.match(html, /Move file to Recycle Bin…/);
  assert.match(html, /Shift\+Del/);
  assert.match(html, /Remove from playlist only/);
  assert.match(html, /g\('delCancel'\)\.focus\(\)/);
  assert.match(html, /SlideXCore\.deleteConfirmKey/);
  assert.match(html, /SlideXCore\.deleteConfirmWarnLine/);
  const menu = html.slice(html.indexOf('id="ctxmenu"'), html.indexOf('id="delConfirm"'));
  assert.ok(menu.indexOf('id="ctx-remove"') < menu.indexOf('id="ctx-del-sep"'));
  assert.ok(menu.indexOf('id="ctx-del-sep"') < menu.indexOf('id="ctx-del"'));
  assert.match(menu, /class="ctxi danger"/);

  const files = [
    { name: 'desert_noon_03.jpg', path: 'C:\\Photos\\desert_noon_03.jpg' },
    { name: 'forest_ridge_04.jpg', path: 'C:\\Photos\\forest_ridge_04.jpg' },
    { name: 'abstract_glow_05.jpg', path: 'D:\\Clips\\abstract_glow_05.jpg' }
  ];
  const model = C.deleteConfirmModel(files, {
    inTauri: true,
    otherPlaylists: ['Beach', 'Weekend']
  });
  assert.equal(model.count, 3);
  assert.equal(model.focus, 'cancel');
  assert.deepEqual(model.names, files.map((f) => f.name));
  assert.equal(model.recycleOk, true);
  assert.deepEqual(Array.from(model.actions), ['remove-only', 'cancel', 'recycle']);
  const shown = C.deleteConfirmText(model);
  files.forEach((f) => assert.match(shown, new RegExp(f.name)));
  assert.match(shown, /Move 3 files/);
  assert.match(shown, /Beach/);
  assert.match(shown, /Weekend/);
  assert.equal(C.deleteConfirmKey(model, 'Escape'), 'cancel');
  assert.equal(C.deleteConfirmKey(model, 'Enter'), 'dialog');
  assert.equal(C.deleteConfirmKey(model, ' '), 'dialog');
  assert.equal(C.deleteConfirmKey(model, 'Tab'), 'dialog');
  assert.equal(C.deleteConfirmKey(model, 'Delete'), 'swallow');
  assert.match(C.deleteConfirmWarnLine(model), /Beach/);
  assert.doesNotMatch(C.deleteConfirmWarnLine(model), /Recycle Bin/);
  const kept = C.applyDeleteChoice(files, [0, 1, 2], 'cancel');
  assert.deepEqual(kept.map((f) => f.name), files.map((f) => f.name));
  const removed = C.applyDeleteChoice(files, [0, 1, 2], 'remove-only');
  assert.equal(removed.length, 0);

  const share = C.deleteConfirmModel(
    [{ name: 'clip.mp4', path: '\\\\nas\\media\\clip.mp4' }],
    { inTauri: true }
  );
  assert.equal(share.recycleOk, false);
  assert.deepEqual(Array.from(share.actions), ['remove-only', 'cancel']);
  assert.match(share.body, /clip\.mp4/);
  assert.match(share.body, /network share/);
  assert.match(share.body, /Nothing was deleted/);
  assert.equal(C.deleteConfirmWarnLine(share), '');
  assert.equal(C.deleteConfirmKey(share, 'Escape'), 'cancel');
  assert.equal(C.isNetworkSharePath('\\\\?\\UNC\\nas\\media\\still.jpg'), true);
  assert.equal(C.isNetworkSharePath('//nas/media/other.png'), true);
  assert.equal(C.isNetworkSharePath('C:\\Photos\\lake.jpg'), false);
  assert.equal(C.isNetworkSharePath('\\\\?\\D:\\Videos\\clip.mp4'), false);
  const extended = C.deleteConfirmModel(
    [{ name: 'still.jpg', path: '\\\\?\\UNC\\nas\\media\\still.jpg' }],
    { inTauri: true }
  );
  assert.equal(extended.recycleOk, false);
  assert.match(C.deleteConfirmText(extended), /still\.jpg/);
  const others = C.otherSavedPlaylists(
    files,
    [
      { name: 'Weekend', items: [{ path: 'C:\\Photos\\desert_noon_03.jpg' }] },
      { name: 'Current', items: [{ path: 'C:\\Photos\\desert_noon_03.jpg' }] },
      { name: 'Empty', items: [{ path: 'C:\\Other\\nope.jpg' }] }
    ],
    'Current'
  );
  assert.deepEqual(Array.from(others), ['Weekend']);

  const mapped = C.deleteConfirmModel(
    [{ name: 'clip.mp4', path: 'Z:\\Media\\clip.mp4', driveType: C.DRIVE_REMOTE }],
    { inTauri: true }
  );
  assert.equal(mapped.recycleOk, false);
  assert.match(mapped.body, /network drive/);
  assert.match(mapped.body, /Nothing was deleted/);
  const usb = C.deleteConfirmModel(
    [{ name: 'photo.jpg', path: 'E:\\DCIM\\photo.jpg', driveType: C.DRIVE_REMOVABLE }],
    { inTauri: true }
  );
  assert.equal(usb.recycleOk, false);
  assert.match(usb.body, /removable drive/);
  const subst = C.deleteConfirmModel(
    [{ name: 'clip.mp4', path: 'Z:\\Media\\clip.mp4', driveType: C.DRIVE_FIXED, deviceTarget: '\\\\?\\UNC\\nas\\media' }],
    { inTauri: true }
  );
  assert.equal(subst.recycleOk, false);
  assert.match(subst.body, /network share/);
  const netUse = C.deleteConfirmModel(
    [{ name: 'clip.mp4', path: 'Z:\\Media\\clip.mp4', driveType: C.DRIVE_REMOTE, deviceTarget: '\\Device\\LanmanRedirector\\;Z:0000000000012345\\localhost\\Users' }],
    { inTauri: true }
  );
  assert.equal(netUse.recycleOk, false);
  assert.match(netUse.body, /It's on a network drive/);
  assert.doesNotMatch(netUse.body, /substitute/);
  const substLocal = C.deleteConfirmModel(
    [{ name: 'photo.jpg', path: 'X:\\photo.jpg', driveType: 1, deviceTarget: '\\??\\C:\\Photos' }],
    { inTauri: true }
  );
  assert.equal(substLocal.recycleOk, false);
  assert.match(substLocal.body, /made with subst/);
  assert.doesNotMatch(substLocal.body, /not on a fixed drive/);
  assert.match(substLocal.body, /Nothing was deleted/);
  const partial = C.deleteConfirmRefused(
    [{ name: 'clip.mp4', path: 'Z:\\Media\\clip.mp4' }],
    "Moved lake.jpg to the Recycle Bin. Couldn't move clip.mp4 to the Recycle Bin. It's on a network drive, which has no Recycle Bin.",
    true
  );
  assert.match(partial.body, /lake\.jpg/);
  assert.match(partial.body, /clip\.mp4/);
  assert.doesNotMatch(partial.body, /Nothing was deleted/);
  const delHandler = html.slice(html.indexOf("if (e.key === 'Delete')"), html.indexOf("if (e.key === 'Backspace')"));
  assert.match(delHandler, /removeItem\(items\.indexOf\(item\), true\)/);
  assert.doesNotMatch(html, /deleteTargetIndexes/);
  assert.doesNotMatch(html, /pllist'\)\.addEventListener\('contextmenu'/);
});

test('copied recycle and remove-only update the playlist and the view', () => {
  const playlist = [
    { id: 'a', name: 'a.jpg', path: 'C:\\Photos\\a.jpg', type: 'image' },
    { id: 'b', name: 'b.jpg', path: 'C:\\Photos\\same.jpg', type: 'image' },
    { id: 'c', name: 'c.jpg', path: 'c:/photos/same.jpg', type: 'image' },
    { id: 'd', name: 'd.jpg', path: 'C:\\Photos\\d.jpg', type: 'image' }
  ];
  const copyB = Object.assign({}, playlist[1], { driveType: 3 });
  assert.notEqual(copyB, playlist[1]);
  const disk = [];
  const recycled = C.applyPlaylistRemoval(playlist, [copyB], 1, 'recycled', (p) => disk.push(p));
  assert.deepEqual(disk, ['C:\\Photos\\same.jpg']);
  assert.equal(recycled.touchedDisk, true);
  assert.deepEqual(Array.from(recycled.items).map((it) => it.id), ['a', 'd']);
  assert.equal(recycled.cur, 1);
  assert.equal(recycled.shown.id, 'd');
  assert.equal(recycled.shown, playlist[3]);
  const removeDisk = [];
  const removedOnly = C.applyPlaylistRemoval(playlist, [copyB], 1, 'remove-only', (p) => removeDisk.push(p));
  assert.deepEqual(removeDisk, []);
  assert.equal(removedOnly.touchedDisk, false);
  assert.equal(removedOnly.action, 'remove-only');
  assert.deepEqual(Array.from(removedOnly.items).map((it) => it.id), ['a', 'c', 'd']);
  assert.equal(removedOnly.cur, 1);
  assert.equal(removedOnly.shown.id, 'c');
  const multi = C.applyPlaylistRemoval(
    playlist,
    [Object.assign({}, playlist[1]), Object.assign({}, playlist[3])],
    2,
    'remove-only',
    (p) => removeDisk.push(p)
  );
  assert.deepEqual(removeDisk, []);
  assert.deepEqual(Array.from(multi.items).map((it) => it.id), ['a', 'c']);
  assert.equal(multi.cur, 1);
  assert.equal(multi.shown.id, 'c');
  const byPath = C.applyPlaylistRemoval(playlist, [{ name: 'a.jpg', path: 'c:/photos/a.jpg' }], 0, 'remove-only');
  assert.deepEqual(Array.from(byPath.items).map((it) => it.id), ['b', 'c', 'd']);
  assert.equal(byPath.cur, 0);
  assert.equal(byPath.shown.id, 'b');
  const last = C.applyPlaylistRemoval(playlist, [Object.assign({}, playlist[3])], 3, 'recycled', () => {});
  assert.deepEqual(Array.from(last.items).map((it) => it.id), ['a', 'b', 'c']);
  assert.equal(last.cur, 2);
  assert.equal(last.shown.id, 'c');
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const removal = html.slice(html.indexOf('function removePlaylistFiles'), html.indexOf('async function otherPlaylistNames'));
  assert.match(removal, /removePlaylistMatches\(items, files, cur, !!byPath\)/);
  assert.match(html, /removePlaylistFiles\(movedFiles, true, true\)/);
  assert.match(html, /removePlaylistFiles\(files, false\);/);
  assert.doesNotMatch(removal, /new Set\(\s*\(?files/);
  assert.doesNotMatch(removal, /drop\.has/);
});

test('a stale link-open does not stop the new attempt clock', () => {
  const connecting = C.beginCastConnect('Living Room TV');
  assert.equal(C.castLinkOpenApplies(4, 4, connecting), true);
  assert.equal(C.castLinkOpenApplies(3, 4, connecting), false);
  assert.equal(C.castLinkOpenApplies(null, 4, connecting), false);
  assert.equal(C.castLinkOpenApplies(4, 4, C.cancelCastConnect(connecting)), false);
  assert.equal(C.deviceTargetIsNetwork('\\??\\C:\\Func\\'), false);
  assert.equal(C.deviceTargetIsNetwork('\\??\\UNC\\nas\\media'), true);
});

test('recycling a file drops every row with that path, remove-only keeps duplicates', () => {
  const pl = [
    { id: 'x', name: 'x.jpg', path: 'C:\\P\\x.jpg', type: 'image' },
    { id: 'd1', name: 'dup.jpg', path: 'C:\\P\\dup.jpg', type: 'image' },
    { id: 'y', name: 'y.jpg', path: 'C:\\P\\y.jpg', type: 'image' },
    { id: 'd2', name: 'dup.jpg', path: 'C:\\P\\dup.jpg', type: 'image' },
    { id: 'd3', name: 'DUP.JPG', path: 'c:/p/DUP.jpg', type: 'image' },
    { id: 'z', name: 'z.jpg', path: 'C:\\P\\z.jpg', type: 'image' }
  ];
  // Different ids, same path: both removed after recycle; case/slash variant too.
  const r = C.applyPlaylistRemoval(pl, [Object.assign({}, pl[1])], 1, 'recycled', () => {});
  assert.deepEqual(Array.from(r.items).map((it) => it.id), ['x', 'y', 'z']);
  assert.equal(r.removed, 3);
  assert.equal(r.cur, 1);
  assert.equal(r.shown.id, 'y');
  // Current after the removed rows: index shifts back by the rows removed before it.
  const r2 = C.applyPlaylistRemoval(pl, [Object.assign({}, pl[3])], 5, 'recycled', () => {});
  assert.deepEqual(Array.from(r2.items).map((it) => it.id), ['x', 'y', 'z']);
  assert.equal(r2.cur, 2);
  assert.equal(r2.shown.id, 'z');
  // Current before: unchanged.
  const r3 = C.applyPlaylistRemoval(pl, [Object.assign({}, pl[4])], 0, 'recycled', () => {});
  assert.equal(r3.cur, 0);
  assert.equal(r3.shown.id, 'x');
  // Remove-only keeps the duplicates.
  const k = C.applyPlaylistRemoval(pl, [Object.assign({}, pl[1])], 1, 'remove-only', () => {});
  assert.deepEqual(Array.from(k.items).map((it) => it.id), ['x', 'y', 'd2', 'd3', 'z']);
  assert.equal(k.cur, 1);
  assert.equal(k.shown.id, 'y');
  // Only rows were duplicates: recycle empties the list.
  const only = C.applyPlaylistRemoval([pl[1], pl[3]], [Object.assign({}, pl[1])], 1, 'recycled', () => {});
  assert.equal(only.items.length, 0);
  assert.equal(only.shown, null);
  assert.equal(only.cur, 0);
});

test('cast connect shows the three steps, then timeout, cancel, and retry reset it', () => {
  const tv = 'Living Room TV';
  let state = C.beginCastConnect(tv);
  assert.equal(state.phase, 'connecting');
  assert.equal(state.connected, false);
  assert.deepEqual(Array.from(C.castConnectStepTexts(state)), [
    'Found Living Room TV',
    'Opening a secure link to the TV… 0 s',
    'Starting the stream'
  ]);
  state = C.tickCastConnect(state, 6000);
  assert.equal(state.phase, 'connecting');
  assert.match(C.castConnectStepTexts(state)[1], /6 s/);
  state = C.advanceCastConnect(state, 2);
  assert.equal(C.castConnectStepMarks(state)[2], 'current');
  const streaming = C.tickCastConnect(state, 20000);
  assert.equal(streaming.phase, 'connecting');
  assert.equal(streaming.step, 2);
  assert.equal(streaming.timedOut, false);
  state = C.tickCastConnect(C.beginCastConnect(tv), 14999);
  assert.equal(state.phase, 'connecting');
  state = C.tickCastConnect(state, 1);
  assert.equal(state.phase, 'failed');
  assert.equal(state.timedOut, true);
  assert.equal(state.connected, false);
  assert.equal(state.active, false);
  assert.equal(state.canRetry, true);
  assert.equal(state.detailsOpen, false);
  assert.equal(
    state.message,
    "Couldn't connect to Living Room TV. Make sure the TV is on and on the same Wi-Fi. If Windows asked about the firewall, allow SlideX on Private networks."
  );
  assert.match(state.details, /timed out \(15 s\)/);
  const opened = C.toggleCastDetails(state);
  assert.equal(opened.detailsOpen, true);
  assert.match(opened.details, /timed out \(15 s\)/);
  const logged = C.withCastLogPath(opened, 'C:\\Users\\me\\AppData\\Local\\SlideX\\logs\\cast.log');
  assert.match(logged.details, /cast\.log/);
  const again = C.retryCastConnect(logged, tv);
  assert.equal(again.phase, 'connecting');
  assert.equal(again.seconds, 0);
  assert.equal(again.connected, false);
  assert.equal(again.rawError, null);
  assert.equal(again.canRetry, false);

  const cancelled = C.cancelCastConnect(C.tickCastConnect(C.beginCastConnect(tv), 4000));
  assert.equal(cancelled.phase, 'idle');
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.connected, false);
  assert.equal(cancelled.active, false);
  assert.equal(cancelled.canRetry, true);
  assert.equal(cancelled.seconds, 0);
  const retried = C.retryCastConnect(cancelled);
  assert.equal(retried.phase, 'connecting');
  assert.equal(retried.tv, tv);
  assert.equal(retried.elapsedMs, 0);

  const failed = C.failCastConnect(
    C.beginCastConnect(tv),
    'TLS handshake to 192.0.2.10:8009 timed out',
    'C:\\Users\\me\\AppData\\Local\\SlideX\\logs\\cast.log',
    false
  );
  assert.equal(failed.detailsOpen, false);
  assert.match(failed.message, /Private networks/);
  assert.match(C.toggleCastDetails(failed).details, /TLS handshake/);
  assert.match(C.toggleCastDetails(failed).details, /cast\.log/);
  assert.equal(C.retryCastConnect(failed).phase, 'connecting');
  assert.equal(C.CAST_CONNECT_TIMEOUT_MS, 15000);
  const typedRetry = C.retryCastTarget('192.0.2.20', 8009, { host: '192.0.2.10', port: 8009, name: 'Old TV' });
  assert.equal(typedRetry.host, '192.0.2.20');
  assert.equal(typedRetry.port, 8009);
  assert.equal(typedRetry.name, 'TV');
  assert.equal(C.retryCastTarget('', null, { host: '192.0.2.10', name: 'Old TV' }).host, '192.0.2.10');
  assert.equal(C.retryCastTarget('   ', null, null), null);

  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /id="castSteps"/);
  assert.match(html, /id="castDetails"/);
  assert.match(html, /id="castCancel"/);
  assert.match(html, /id="castRetry"/);
  assert.match(html, /id="castEnterAddr"/);
  assert.match(html, /If the TV shows a prompt, accept it\./);
  assert.match(html, /SlideXCore\.beginCastConnect|Core\.beginCastConnect/);
  assert.match(html, /tickCastConnect/);
  assert.match(html, /cancelCastConnect/);
  assert.match(html, /failCastConnect/);
  assert.match(html, /retryCastConnect/);
  assert.match(html, /retryCastTarget/);
  assert.match(html, /cast:\/\/link-open/);
  assert.match(html, /castLinkOpenApplies/);
  assert.match(html, /gen: gen/);
  assert.match(html, /cast_cancel_connect/);
  const retry = html.slice(html.indexOf('getElementById("castRetry")'), html.indexOf('getElementById("castEnterAddr")'));
  assert.match(retry, /manualTarget\(\)/);
  assert.match(retry, /retryCastTarget/);
  const disconnect = html.slice(html.indexOf('getElementById("castDisconnect")'), html.indexOf('setInterval(watchNetwork'));
  assert.match(disconnect, /connectGen\+\+/);
  assert.match(disconnect, /renderConnect\(null\)/);
  assert.match(disconnect, /directCancelRust\(\)/);
  assert.match(html.slice(html.indexOf('function directCancelRust'), html.indexOf('function rememberCastLog')), /cast_cancel_connect/);
  const rust = fs.readFileSync(new URL('./src-tauri/src/cast.rs', import.meta.url), 'utf8');
  assert.match(rust, /fn cancel_during_connect_resets_so_cast_can_be_retried/);
  assert.match(rust, /CONNECT_READY_WAIT/);
  const beginUi = html.slice(html.indexOf('function beginUiConnect'), html.indexOf('document.getElementById("castStart")'));
  const openedLink = beginUi.indexOf('advanceCastConnect(connectState, 2)');
  const stoppedClock = beginUi.indexOf('clearInterval(connectTimer)', openedLink);
  assert.ok(openedLink !== -1 && stoppedClock !== -1 && stoppedClock - openedLink < 180);
  assert.doesNotMatch(html, /Connecting…/);
  assert.equal(C.castFailureMessage('Living Room TV'), failed.message);
});

const swIds = (list) => Array.from(list, it => it.id);

test('Undock is back in 0.2.0 as "Open in window", behind one flag on each side', () => {
  assert.equal(C.UNDOCK_MAIN_WINDOW, true);
  assert.equal(C.undockControlShown(false), false);
  assert.equal(C.undockControlShown(true), true);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /<button id="plundock" title="Open in window \(Ctrl\+Shift\+U\)">Open in window<\/button>/);
  assert.match(html, /const SSP_UNDOCK_ENABLED = true;/);
  assert.match(html, /if \(SSP_UNDOCK_ENABLED\) document\.body\.classList\.add\('ssp-undock-enabled'\)/);
  assert.match(html, /body\.ssp-tauri\.ssp-undock-enabled #plundock/);
  const undockFn = html.slice(html.indexOf('async function undockPlaylistWindow'), html.indexOf('function swRedockMain'));
  assert.match(undockFn, /if \(!SSP_UNDOCK_ENABLED\) return/);
  assert.match(undockFn, /open_playlist_window/);
  const lib = fs.readFileSync(new URL('./src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.match(lib, /const UNDOCK_MAIN_WINDOW: bool = true;/);
  const open = lib.slice(lib.indexOf('fn open_playlist_window') - 40, lib.indexOf('fn close_playlist_window'));
  assert.match(open, /undock_blocked_reason/);
});

test('second-window intents are allow-listed and keep only the fields each op needs', () => {
  const N = C.swNormalizeIntent;
  assert.equal(N(null), null);
  assert.equal(N({ op: 'setItems', items: [] }), null, 'no op can hand main a whole list');
  assert.equal(N({ op: 'eval', code: '1' }), null);
  assert.deepEqual({ ...N({ op: 'goTo', id: 'a', extra: 1 }) }, { op: 'goTo', id: 'a', clearSelection: false });
  assert.equal(N({ op: 'goTo', id: 3 }), null);
  assert.deepEqual({ ...N({ op: 'step', dir: -1 }) }, { op: 'step', dir: -1 });
  assert.equal(N({ op: 'step', dir: 5 }), null);
  assert.deepEqual(Array.from(N({ op: 'reorder', order: ['b', 'a'] }).order), ['b', 'a']);
  assert.equal(N({ op: 'reorder', order: ['a', 'a'] }), null, 'duplicate ids');
  assert.equal(N({ op: 'reorder', order: [] }), null);
  assert.equal(N({ op: 'remove', ids: [] }), null);
  assert.deepEqual(Array.from(N({ op: 'select', ids: [] }).ids), []);
  assert.equal(N({ op: 'select', ids: ['a'], lastId: 7 }), null);
  assert.equal(N({ op: 'renameFolder', id: 'f', name: '   ' }), null);
  assert.equal(N({ op: 'renameFolder', id: 'f', name: ' Day 1 ' }).name, 'Day 1');
  assert.equal(N({ op: 'setDuration', id: 'a', ms: 7000 }), null, 'only the durations the menu offers');
  assert.equal(N({ op: 'setDuration', id: 'a', ms: 6000 }).ms, 6000);
  assert.equal(N({ op: 'setKenBurns', id: 'a', preset: 'auto' }).preset, 'auto');
  assert.equal(N({ op: 'setKenBurns', id: 'a', preset: 2.5 }), null);
  assert.equal(N({ op: 'tool', id: 'plshuffle' }).id, 'plshuffle');
  assert.equal(N({ op: 'tool', id: 'bru' }), null, 'only Media Manager toolbar buttons');
  assert.equal(N({ op: 'tool', id: 'ctx-del' }), null, 'never the Recycle Bin');
  assert.deepEqual({ ...N({ op: 'dock', origin: 'x' }) }, { op: 'dock' });
});

test('the second window keeps a frozen copy and never sends state back', () => {
  const sent = [];
  let t = 1000;
  const child = C.createSwChild({ send: (ev, p) => sent.push([ev, p]), now: () => t });
  assert.equal(child.link, 'opening');
  assert.equal(child.intent('goTo', { id: 'a' }), false, 'no edits before the first snapshot');
  child.hello();
  assert.equal(child.onSnapshot({ v: 3, origin: 'main', state: { items: [{ id: 'a' }, { id: 'b' }], curId: 'a' } }), true);
  assert.equal(child.link, 'linked');
  const st = child.state;
  assert.ok(Object.isFrozen(st) && Object.isFrozen(st.items) && Object.isFrozen(st.items[0]));
  assert.throws(() => { st.items.push({ id: 'z' }); }, /not extensible/);
  assert.throws(() => { st.items[0].id = 'z'; }, /read only/);
  assert.throws(() => { st.curId = 'b'; }, /read only/);
  assert.equal(child.state.items.length, 2);
  // Older, equal or foreign snapshots never replace the copy.
  assert.equal(child.onSnapshot({ v: 2, origin: 'main', state: { items: [] } }), false);
  assert.equal(child.onSnapshot({ v: 9, origin: 'playlist', state: { items: [] } }), false);
  assert.equal(child.state.items.length, 2);
  assert.equal(child.intent('reorder', { order: ['b', 'a'] }), true);
  assert.equal(child.intent('setItems', { items: [] }), false);
  assert.equal(child.state.items[0].id, 'a', 'sending an intent does not touch the copy');
  const kinds = sent.map(([ev]) => ev);
  assert.ok(kinds.every(ev => ev === C.SW_EVENTS.hello || ev === C.SW_EVENTS.intent), kinds.join(','));
  const intent = sent.find(([ev]) => ev === C.SW_EVENTS.intent)[1];
  assert.equal(intent.origin, 'playlist');
  assert.equal(intent.baseV, 3);
  assert.deepEqual(Array.from(intent.order), ['b', 'a']);
});

test('main applies an intent on its own state and then broadcasts a new snapshot', () => {
  const sent = [];
  const model = { items: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], cur: 0 };
  const applied = [];
  const hub = C.createSwHub({
    send: (ev, p) => sent.push([ev, p]),
    snapshot: () => ({ items: model.items.map(it => ({ id: it.id })), curId: model.items[model.cur].id }),
    apply: (intent) => {
      applied.push(intent.op);
      if (intent.op === 'reorder') {
        const next = C.swApplyOrder(model.items, intent.order);
        if (!next) return false;
        model.items = next;
        return true;
      }
      if (intent.op === 'goTo') { model.cur = model.items.findIndex(it => it.id === intent.id); return true; }
      if (intent.op === 'togglePlay') throw new Error('boom');
      return false;
    }
  });
  assert.equal(hub.onIntent({ op: 'goTo', id: 'b', origin: 'playlist', from: 'playlist' }).reason, 'closed', 'nothing before open');
  assert.equal(sent.length, 0);
  const first = hub.open('playlist');
  assert.equal(first.v, 1);
  assert.equal(sent[0][0], C.SW_EVENTS.snapshot);
  const r = hub.onIntent({ op: 'reorder', order: ['c', 'a', 'b'], origin: 'playlist', from: 'playlist' });
  assert.equal(r.ok, true);
  assert.deepEqual(swIds(model.items), ['c', 'a', 'b']);
  const snap = sent[sent.length - 1];
  assert.equal(snap[0], C.SW_EVENTS.snapshot);
  assert.equal(snap[1].v, 2);
  assert.deepEqual(swIds(snap[1].state.items), ['c', 'a', 'b']);
  // A stale order (an item main no longer has) is refused, and main resends its truth.
  const before = sent.length;
  assert.equal(hub.onIntent({ op: 'reorder', order: ['a', 'b', 'x'], origin: 'playlist', from: 'playlist' }).ok, false);
  assert.deepEqual(swIds(model.items), ['c', 'a', 'b']);
  assert.equal(sent.length, before + 1);
  assert.equal(sent[sent.length - 1][1].v, 3);
  // Invalid ops never reach apply; intents from main itself are ignored.
  const nApplied = applied.length;
  assert.equal(hub.onIntent({ op: 'setItems', items: [], origin: 'playlist', from: 'playlist' }).reason, 'invalid');
  assert.equal(hub.onIntent({ op: 'goTo', id: 'a', origin: 'main' }).reason, 'origin');
  assert.equal(applied.length, nApplied);
  // An apply that throws changes nothing and still answers with a snapshot.
  const n2 = sent.length;
  assert.equal(hub.onIntent({ op: 'togglePlay', origin: 'playlist', from: 'playlist' }).ok, false);
  assert.equal(sent.length, n2 + 1);
  assert.equal(hub.beat().v, hub.version);
});

test('a reorder from the second window applies only as an exact permutation of main\'s items', () => {
  const a = { id: 'a' }, b = { id: 'b' }, c = { id: 'c' };
  const items = [a, b, c];
  const next = C.swApplyOrder(items, ['c', 'a', 'b']);
  assert.equal(next.length, 3);
  assert.ok(next[0] === c && next[1] === a && next[2] === b, 'same objects, so per-slide settings travel with them');
  assert.deepEqual(items, [a, b, c], 'input untouched');
  assert.equal(C.swApplyOrder(items, ['a', 'b', 'c']), null, 'no move');
  assert.equal(C.swApplyOrder(items, ['a', 'b']), null, 'missing item');
  assert.equal(C.swApplyOrder(items, ['a', 'b', 'c', 'd']), null, 'extra item');
  assert.equal(C.swApplyOrder(items, ['a', 'a', 'b']), null, 'duplicate');
  assert.equal(C.swApplyOrder([{ id: 'a' }, {}], ['a', 'x']), null, 'main item without id');
  assert.deepEqual(Array.from(C.swIdsToIndices(['a', 'b', 'c'], ['c', 'x', 'a'])), [2, 0]);
  assert.deepEqual(Array.from(C.swIndicesToIds(['a', 'b', 'c'], [2, 9, 0, 2])), ['c', 'a']);
});

test('the link drops after 6 s without word from main, and edits pause until it is back', () => {
  const sent = [];
  let t = 0;
  const child = C.createSwChild({ send: (ev, p) => sent.push([ev, p]), now: () => t });
  t = 7000;
  child.tick();
  assert.equal(child.link, 'unlinked', 'never stuck on Connecting');
  assert.equal(C.swLinkText('opening').chip, 'Connecting to main window…');
  child.onSnapshot({ v: 1, origin: 'main', state: { items: [{ id: 'a' }] } });
  assert.equal(child.link, 'linked');
  t += C.SW_BEAT_MS;
  child.onBeat({ v: 1, origin: 'main' });
  t += C.SW_LINK_TIMEOUT_MS - 1;
  assert.equal(child.tick(), false);
  assert.equal(child.link, 'linked');
  t += 2;
  assert.equal(child.tick(), true);
  assert.equal(child.link, 'unlinked');
  const text = C.swLinkText('unlinked', child.lastHeardAgo());
  assert.equal(text.chip, 'Not linked');
  assert.match(text.banner, /Editing is paused/);
  const n = sent.length;
  assert.equal(child.intent('remove', { ids: ['a'] }), false);
  assert.equal(child.intent('dock'), true, 'Dock back still works');
  assert.equal(sent.length, n + 1);
  // A beat with a newer version brings the link back and asks for the snapshot it missed.
  t += 1;
  assert.equal(child.onBeat({ v: 4, origin: 'main' }), true);
  assert.equal(child.link, 'linked');
  assert.equal(sent[sent.length - 1][0], C.SW_EVENTS.hello);
  assert.equal(child.intent('remove', { ids: ['a'] }), true);
});

test('closing and reopening the second window is safe and never loses main\'s order', () => {
  const toChild = [];
  const toMain = [];
  const model = { items: ['a', 'b', 'c'].map(id => ({ id })), cur: 0 };
  const hub = C.createSwHub({
    send: (ev, p) => toChild.push([ev, p]),
    snapshot: () => ({ items: model.items.map(it => ({ id: it.id })), curId: model.items[model.cur].id }),
    apply: (intent) => {
      if (intent.op === 'reorder') {
        const next = C.swApplyOrder(model.items, intent.order);
        if (!next) return false;
        model.items = next;
        return true;
      }
      if (intent.op === 'dock') { hub.close(); return true; }
      return false;
    }
  });
  const deliver = (child) => {
    while (toChild.length) {
      const [ev, p] = toChild.shift();
      if (ev === C.SW_EVENTS.snapshot) child.onSnapshot(p);
      if (ev === C.SW_EVENTS.beat) child.onBeat(p);
    }
  };
  const pump = () => {
    while (toMain.length) {
      const [ev, p] = toMain.shift();
      if (ev === C.SW_EVENTS.hello) hub.onHello(p);
      if (ev === C.SW_EVENTS.intent) hub.onIntent(p);
    }
  };
  // Open: main's first snapshot is lost because the window is not listening yet.
  hub.open('playlist');
  toChild.length = 0;
  const child1 = C.createSwChild({ send: (ev, p) => toMain.push([ev, p]), from: 'playlist' });
  child1.hello(); pump(); deliver(child1);
  assert.deepEqual(swIds(child1.state.items), ['a', 'b', 'c'], 'hello fixes the create race');
  child1.intent('reorder', { order: ['c', 'b', 'a'] }); pump(); deliver(child1);
  assert.deepEqual(swIds(model.items), ['c', 'b', 'a']);
  assert.deepEqual(swIds(child1.state.items), ['c', 'b', 'a']);
  // Dock back: main keeps its order; nothing has to be flushed from the window.
  child1.intent('dock'); pump();
  assert.equal(hub.isOpen, false);
  assert.deepEqual(swIds(model.items), ['c', 'b', 'a']);
  const vAtClose = hub.version;
  // Late messages from the closed window change nothing and get no answer.
  toChild.length = 0;
  assert.equal(hub.onIntent({ op: 'reorder', order: ['a', 'b', 'c'], origin: 'playlist', from: 'playlist' }).reason, 'closed');
  assert.equal(hub.onHello({ origin: 'playlist', from: 'playlist', v: 0 }), null);
  assert.equal(hub.beat(), null);
  assert.equal(toChild.length, 0);
  assert.deepEqual(swIds(model.items), ['c', 'b', 'a']);
  // Reopen: a fresh window gets main's current order, with a higher version.
  const again = hub.open('playlist');
  assert.ok(again.v > vAtClose);
  const child2 = C.createSwChild({ send: (ev, p) => toMain.push([ev, p]), from: 'playlist' });
  deliver(child2);
  assert.deepEqual(swIds(child2.state.items), ['c', 'b', 'a']);
  // Opening twice in a row only re-sends the snapshot.
  hub.open('playlist'); deliver(child2);
  assert.deepEqual(swIds(child2.state.items), ['c', 'b', 'a']);
});

test('page code in the second window asks main instead of writing items, selection or playback', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const fn = (start, end) => {
    const at = html.indexOf(start);
    assert.ok(at !== -1, start);
    return html.slice(at, html.indexOf(end, at));
  };
  const src = [
    fn('function removeItem(itemsIdx, clearLS)', '/* ── Context menu ── */'),
    fn('function shufflePlaylist()', '/* ── Slide DOM'),
    fn('function applyReorderResult(result)', '/** Map pointer Y inside #pllist'),
    fn('function goTo(i, source)', '  clearTimeout(tmr); clearInterval(ptmr);\n  if (kbId)') + '}',
    fn('function togglePlay()', '  playing = !playing; updPlayBtn();') + '}',
    fn('function swChildGoToIndex(i)', 'function swRenderBar()'),
    fn('function saveSessionBeforeExit(ack)', 'function autoSave()'),
  ].join('\n');
  const intents = [];
  const writes = [];
  const store = {
    getItem: () => null,
    setItem: (k) => writes.push(k),
    removeItem: (k) => writes.push(k)
  };
  const startItems = [{ id: 'a', type: 'image' }, { id: 'b', type: 'image' }, { id: 'c', type: 'image' }];
  const sandbox = {
    SSP_IS_PLAYLIST_WINDOW: true,
    sspIsMainWindow() { return !sandbox.SSP_IS_PLAYLIST_WINDOW; },
    items: startItems.slice(),
    cur: 1,
    playing: true,
    selectedItems: new Set([0]),
    autoSaveTimer: null,
    localStorage: store,
    clearTimeout() {},
    getMediaItems() { return sandbox.items.filter(it => it.type !== 'folder'); },
    swChildIntent(op, args) { intents.push([op, args]); return true; },
    getPlaylistSnapshot() { writes.push('snapshot'); return { items: [] }; },
    rebuildSlides() { writes.push('rebuild'); },
    updPlayBtn() { writes.push('playbtn'); },
    lsKey: (k) => k,
    g: () => null,
  };
  vm.runInNewContext(src + '\nthis.api = { removeItem, shufflePlaylist, applyReorderResult, goTo, togglePlay, saveSessionBeforeExit };', sandbox);
  const api = sandbox.api;
  api.removeItem(0, true);
  api.shufflePlaylist();
  api.applyReorderResult({ moved: true, items: [startItems[2], startItems[0], startItems[1]] });
  api.goTo(4);
  api.togglePlay();
  api.saveSessionBeforeExit(() => writes.push('ack'));
  assert.deepEqual(swIds(sandbox.items), ['a', 'b', 'c'], 'items untouched');
  assert.equal(sandbox.cur, 1);
  assert.equal(sandbox.playing, true);
  assert.deepEqual(Array.from(sandbox.selectedItems), [0]);
  assert.deepEqual(writes, [], 'no rebuild, no localStorage, no premature exit ack');
  assert.deepEqual(intents.map(([op]) => op), ['remove', 'tool', 'reorder', 'goTo', 'togglePlay']);
  assert.deepEqual(Array.from(intents[0][1].ids), ['a']);
  assert.equal(intents[1][1].id, 'plshuffle');
  assert.deepEqual(Array.from(intents[2][1].order), ['c', 'a', 'b']);
  assert.equal(intents[3][1].id, 'b', 'goTo(4) wraps to the 2nd item by id');
});

test('Ctrl+Shift+U opens the second window and docks it back', () => {
  assert.equal(C.isDockToggleKey({ ctrlKey: true, shiftKey: true, key: 'U', code: 'KeyU' }), true);
  assert.equal(C.isDockToggleKey({ ctrlKey: true, shiftKey: true, key: 'u' }), true);
  assert.equal(C.isDockToggleKey({ ctrlKey: true, shiftKey: false, key: 'u' }), false);
  assert.equal(C.isDockToggleKey({ ctrlKey: true, shiftKey: true, altKey: true, key: 'U' }), false);
  assert.equal(C.isDockToggleKey({ shiftKey: true, key: 'U' }), false);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const keydown = html.slice(html.indexOf('/* Ctrl+Shift+U: open the Media Manager'), html.indexOf('/* Escape: close shortcut editor'));
  assert.match(keydown, /SlideXCore\.isDockToggleKey\(e\)/);
  assert.match(keydown, /if \(SSP_IS_PLAYLIST_WINDOW \|\| playlistUndocked\) dockPlaylistWindow\(\);/);
  assert.match(keydown, /else if \(SSP_UNDOCK_ENABLED\) undockPlaylistWindow\(\);/);
});

test('in the page, the second window only sends intents and main owns every write', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const body = (name) => {
    const at = html.indexOf(name);
    assert.ok(at !== -1, name);
    return html.slice(at, at + 400);
  };
  // The old two-way sync is gone: no window pushes whole playlists at the other.
  assert.doesNotMatch(html, /ssp-pl-sync|ssp-pl-dock|ssp-pl-ack|ssp-playlist-sync|applyLiveSync/);
  assert.match(body('function notifyPlaylistSync()'), /if \(SSP_IS_PLAYLIST_WINDOW\) return;/);
  const save = html.slice(html.indexOf('function saveSessionBeforeExit(ack)'), html.indexOf('function autoSave()'));
  assert.ok(save.indexOf('if (!sspIsMainWindow()) return;') !== -1);
  assert.ok(save.indexOf('if (!sspIsMainWindow()) return;') < save.indexOf('getPlaylistSnapshot()'), 'returns before reading or writing the session');
  assert.match(body('function goTo(i, source)'), /^function goTo\(i, source\) \{\n  if \(SSP_IS_PLAYLIST_WINDOW\) \{ swChildGoToIndex\(i\); return; \}/);
  assert.match(body('function togglePlay()'), /^function togglePlay\(\) \{\n  if \(SSP_IS_PLAYLIST_WINDOW\) \{ swChildIntent\('togglePlay'\); return; \}/);
  assert.match(body('function shufflePlaylist()'), /if \(SSP_IS_PLAYLIST_WINDOW\) \{ swChildIntent\('tool', \{ id: 'plshuffle' \}\); return; \}/);
  const rmAt = html.indexOf('function removeItem(itemsIdx, clearLS)');
  const rm = html.slice(rmAt, rmAt + 700);
  assert.ok(rm.indexOf("swChildIntent('remove'") < rm.indexOf('items.splice'), 'remove asks main before any splice');
  const ro = body('function applyReorderResult(result)');
  assert.ok(ro.indexOf("swChildIntent('reorder'") < ro.indexOf('items = result.items'), 'reorder asks main before any write');
  // Folder rename, delete and open, plus per-slide duration and Ken Burns, go to main.
  for (const op of ['renameFolder', 'toggleFolder', 'setDuration', 'setKenBurns', 'select']) {
    assert.match(html, new RegExp("swChildIntent\\('" + op + "'"), op);
  }
  // Toolbar buttons are run by main, so pickers and prompts act on main's state.
  const shell = body('function enterPlaylistWindowShell()') + html.slice(html.indexOf('function enterPlaylistWindowShell()'), html.indexOf('function initPlaylistWindowSync()'));
  assert.match(shell, /SW_TOOL_IDS\.includes\(b\.id\)[\s\S]*stopImmediatePropagation\(\)[\s\S]*swChildIntent\('tool'/);
  assert.match(shell, /swChild\.hello\(\)/);
  // Keys in the second window become intents; stage keys never run there.
  assert.match(html, /if \(SSP_IS_PLAYLIST_WINDOW\) \{ swChildKey\(e\); return; \}/);
  // Wiring: main answers hello/intent and re-docks on sw://closed; the window listens to snapshot/beat.
  const init = html.slice(html.indexOf('function initPlaylistWindowSync()'), html.indexOf('/* ── Android TV SAF bridge'));
  assert.match(init, /listen\(E\.snapshot/);
  assert.match(init, /listen\(E\.beat/);
  assert.match(init, /listen\(E\.hello, \(event\) => \{ if \(swHub\) swHub\.onHello/);
  assert.match(init, /listen\(E\.intent, \(event\) => \{ if \(swHub\) swHub\.onIntent/);
  assert.match(init, /listen\(E\.closed, \(\) => swOnChildClosed\(\)\)/);
  // Black window: #media-dock sits inside #viewer, so the second window must not hide #viewer.
  const hideList = html.slice(html.indexOf('body.ssp-playlist-window #dz,'), html.indexOf('display: none !important;', html.indexOf('body.ssp-playlist-window #dz,')));
  assert.doesNotMatch(hideList, /#viewer/);
  assert.match(html, /body\.ssp-playlist-window #viewer > :not\(#media-dock\) \{\n  display: none !important;/);
  assert.doesNotMatch(shell, /viewer\.style\.display/);
  assert.match(html, /<div id="viewer"[\s\S]*<div id="media-dock"/);
  // Second-window chrome from the 0.2.0 design.
  for (const id of ['swBar', 'swStatus', 'swDock', 'swReconnect', 'swBanner', 'swSkeleton']) assert.match(html, new RegExp('id="' + id + '"'), id);
  assert.match(html, /Media Manager is back here\. Order and selection kept\./);
  // Rust: destroy (no half-closed window to refocus) and tell main when the window is gone.
  const lib = fs.readFileSync(new URL('./src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const host = lib.slice(lib.indexOf('impl second_window::WindowHost for TauriWindowHost'), lib.indexOf('fn build_playlist_window'));
  assert.match(host, /w\.destroy\(\)/);
  assert.doesNotMatch(host, /w\.close\(\)/);
  // The adapter's emit_closed is the one line Rust tests cannot reach.
  assert.match(host, /fn emit_closed\(&self\) \{\s*let _ = self\.0\.emit_to\(MAIN_WINDOW_LABEL, SECOND_WINDOW_CLOSED_EVENT, \(\)\);\s*\}/);
  assert.match(lib, /const SECOND_WINDOW_CLOSED_EVENT: &str = "sw:\/\/closed";/);
  assert.match(lib, /is_second_window_label\(window\.label\(\)\)[\s\S]{0,120}WindowEvent::Destroyed[\s\S]{0,1200}emit_to\("main", SECOND_WINDOW_CLOSED_EVENT/);
});

test('emptying the playlist forgets the saved session so Continue is not offered', () => {
  const store = new Map([['ssp_autosave', JSON.stringify({ items: [{ id: 'a', name: 'gone.jpg' }] })], ['ssp_default_dur', '5000']]);
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  assert.equal(C.forgetEmptiedSession(storage, 1), false);
  assert.ok(store.has('ssp_autosave'));
  assert.equal(C.forgetEmptiedSession(storage, 0), true);
  assert.equal(storage.getItem('ssp_autosave'), null);
  assert.equal(storage.getItem('ssp_default_dur'), '5000');
  // The close-time save that follows must not write the empty session back.
  C.saveBeforeExitThenAck(storage, 5000, { items: [] }, null, { loaded: false, dirty: false });
  assert.equal(storage.getItem('ssp_autosave'), null);
  const broken = { removeItem: () => { throw new Error('denied'); } };
  assert.equal(C.forgetEmptiedSession(broken, 0), false);
});

test('soundtrack queue takes local audio files once and skips other files', () => {
  assert.equal(C.audioMimeForPath('C:\\Music\\Song.MP3'), 'audio/mpeg');
  assert.equal(C.audioMimeForPath('D:/a/b.flac'), 'audio/flac');
  assert.equal(C.audioMimeForPath('x.m4a'), 'audio/mp4');
  assert.equal(C.audioMimeForPath('x.wav'), 'audio/wav');
  assert.equal(C.isAudioPath('photo.jpg'), false);
  const r = C.queueAddTracks(C.createAudioQueue(), [
    'C:\\Music\\Golden Hour.mp3', 'c:/music/golden hour.MP3', 'C:\\Music\\cover.jpg', 'D:\\Low Tide.flac'
  ]);
  assert.equal(r.added, 2);
  assert.deepEqual([...r.skipped], ['cover']);
  assert.deepEqual([...r.queue.tracks.map(t => t.name)], ['Golden Hour', 'Low Tide']);
  assert.equal(r.queue.index, 0);
  assert.equal(r.queue.volume, 0.8);
  assert.equal(r.queue.repeat, 'all');
});

test('soundtrack advances, loops and stops by repeat mode', () => {
  let q = C.queueAddTracks(C.createAudioQueue(), ['a.mp3', 'b.mp3', 'c.mp3']).queue;
  q.index = 2;
  assert.deepEqual({ ...C.queueStep(q, 1, true) }, { index: 0, stop: false });
  assert.deepEqual({ ...C.queueStep({ ...q, repeat: 'one' }, 1, true) }, { index: 2, stop: false });
  assert.deepEqual({ ...C.queueStep({ ...q, repeat: 'off' }, 1, true) }, { index: 0, stop: true });
  assert.deepEqual({ ...C.queueStep({ ...q, repeat: 'off' }, 1, false) }, { index: 0, stop: false });
  assert.deepEqual({ ...C.queueStep({ ...q, index: 0 }, -1, false) }, { index: 2, stop: false });
  assert.equal(C.nextRepeatMode('all'), 'one');
  assert.equal(C.nextRepeatMode('one'), 'off');
  assert.equal(C.nextRepeatMode('off'), 'all');
  assert.equal(C.queueStep(C.createAudioQueue(), 1, true).stop, true);
});

test('removing a song keeps the current song selected', () => {
  const q = { ...C.queueAddTracks(C.createAudioQueue(), ['a.mp3', 'b.mp3', 'c.mp3']).queue, index: 1 };
  assert.equal(C.queueRemoveAt(q, 0).index, 0);
  assert.equal(C.queueRemoveAt(q, 0).tracks[0].name, 'b');
  assert.equal(C.queueRemoveAt(q, 2).index, 1);
  assert.equal(C.queueRemoveAt({ ...q, index: 2 }, 2).index, 1);
  assert.equal(C.queueRemoveAt(C.queueRemoveAt(C.queueRemoveAt(q, 0), 0), 0).index, -1);
});

test('music plays only while the slideshow plays in the main window', () => {
  const on = { slideshowPlaying: true, on: true, hasTrack: true, mainWindow: true, sessionLoaded: true };
  assert.equal(C.soundtrackShouldPlay(on), true);
  for (const k of Object.keys(on)) assert.equal(C.soundtrackShouldPlay({ ...on, [k]: false }), false, k);
  assert.equal(C.clampVolume(3), 1);
  assert.equal(C.clampVolume(-1), 0);
  assert.equal(C.clampVolume('x'), 0.8);
  assert.equal(C.formatTrackTime(192.7), '3:12');
  assert.equal(C.formatTrackTime(NaN), '—');
});

test('the soundtrack saves file paths only, not browser picks', () => {
  let q = C.queueAddTracks(C.createAudioQueue({ repeat: 'off', volume: 0.5 }), [
    'C:\\Music\\a.mp3', { path: 'file:b.mp3:10', name: 'b.mp3', url: 'blob:x' }
  ]).queue;
  const back = C.parseAudioQueue(C.serializeAudioQueue(q));
  assert.deepEqual([...back.tracks.map(t => t.path)], ['C:\\Music\\a.mp3']);
  assert.equal(back.repeat, 'off');
  assert.equal(back.volume, 0.5);
  assert.equal(back.index, 0);
  assert.equal(C.parseAudioQueue('not json').tracks.length, 0);
  assert.equal(C.parseAudioQueue('{"v":99,"tracks":["a.mp3"]}').tracks.length, 0);
});

test('the soundtrack follows slideshow play and pause, local files only', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const upd = html.slice(html.indexOf('function updPlayBtn()'), html.indexOf('function togglePlay()'));
  assert.match(upd, /window\.sspSoundtrackSync\(\)/);
  const home = html.slice(html.indexOf("g('bru').onclick"), html.indexOf("g('bru').onclick") + 200);
  assert.match(home, /sessionLoaded = false;\s*\n\s*if \(typeof window\.sspSoundtrackSync/);
  for (const id of ['bmusic', 'musicTab', 'musicPane', 'musicList', 'musicNow', 'musicAudio', 'musicVol']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.equal((html.match(/<audio\b/g) || []).length, 1);
  assert.match(html, /convertFileSrc\(t\.path\)/);
  assert.doesNotMatch(html, /spotify/i);
  const conf = JSON.parse(fs.readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  assert.equal(conf.app.security.assetProtocol.enable, true);
  assert.ok(conf.app.security.assetProtocol.scope.includes('**'), 'asset scope must cover local music paths');
});

function pageKeyDefaults() {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const start = html.indexOf('const FNS = [');
  const end = html.indexOf('];', start);
  assert.ok(start !== -1 && end > start, 'FNS table found');
  return { html, fns: vm.runInNewContext('(' + html.slice(start + 'const FNS = '.length, end + 1) + ')') };
}

test('no two default shortcuts share a key, and k / q are the new defaults', () => {
  const { fns } = pageKeyDefaults();
  assert.deepEqual(Array.from(C.duplicateDefaultKeys(fns)), [], 'every default (and co-default) key is unique');
  const ids = Array.from(fns, f => f.id);
  assert.equal(new Set(ids).size, ids.length, 'command ids are unique');
  const byId = Object.fromEntries(Array.from(fns, f => [f.id, f.def]));
  assert.equal(byId.kenBurns, 'k');
  assert.equal(byId.colour, 'q');
  assert.equal(byId.hidectl, 'c', 'c stays Hide controls');
  assert.equal(byId.mirrorH, 'h', 'h stays Mirror H');
  // The guard itself catches a shared primary and a primary that equals another co-default.
  assert.deepEqual(Array.from(C.duplicateDefaultKeys([{ id: 'a', def: 'q' }, { id: 'b', def: 'q' }])), ['q']);
  assert.deepEqual(Array.from(C.duplicateDefaultKeys([{ id: 'a', def: 'x', coDefs: [','] }, { id: 'b', def: ',' }])), [',']);
  assert.deepEqual(Array.from(C.duplicateDefaultKeys([{ id: 'a', def: 'r' }, { id: 'b', def: 'R' }])), [], 'r and R are different keys');
});

test('k and q are free before this change: no default, overlay rule or other key handler uses them', () => {
  const { html, fns } = pageKeyDefaults();
  const others = fns.filter(f => f.id !== 'kenBurns' && f.id !== 'colour');
  for (const k of ['k', 'q', 'K', 'Q']) {
    assert.ok(!others.some(f => f.def === k || (f.coDefs || []).includes(k)), k + ' is not another default');
  }
  // No handler outside the keymap tests these keys directly.
  assert.doesNotMatch(html, /e2?\.key\s*===?\s*['"][kqKQ]['"]/);
  assert.doesNotMatch(html, /\.code\s*===?\s*['"]Key[KQ]['"]/);
  const core = fs.readFileSync(new URL('./slidex-core.js', import.meta.url), 'utf8');
  const resolve = core.slice(core.indexOf('function resolveKeyMapReport'), core.indexOf('function sessionItemCount'));
  assert.doesNotMatch(resolve, /['"][kqKQ]['"]/, 'the overlay logic has no hard-coded letters');
  // With nothing saved, both resolve to their defaults.
  const map = C.resolveKeyMap(fns, null);
  assert.equal(map.kenBurns, 'k');
  assert.equal(map.colour, 'q');
});

test('a saved key that collides with a new default keeps the user\'s command and leaves the new one unbound', () => {
  const { fns } = pageKeyDefaults();
  const oldDefaults = Object.fromEntries(fns.filter(f => f.id !== 'kenBurns' && f.id !== 'colour').map(f => [f.id, f.def]));
  // A full map saved before 0.2.0, where the user moved Themes to q and Mirror V to k.
  const saved = { ...oldDefaults, theme: 'q', mirrorV: 'k' };
  const report = C.resolveKeyMapReport(fns, saved);
  assert.equal(report.map.theme, 'q', 'the user keeps q');
  assert.equal(report.map.mirrorV, 'k', 'the user keeps k');
  assert.equal(report.map.colour, '', 'Colour is left unbound');
  assert.equal(report.map.kenBurns, '', 'Ken Burns is left unbound');
  assert.deepEqual(Array.from(report.unbound, u => [u.id, u.key, u.keptBy]).sort(), [['colour', 'q', 'theme'], ['kenBurns', 'k', 'mirrorV']]);
  // No key ends up on two commands, so the first match in the list can never win silently.
  const bound = Object.values(report.map).filter(Boolean);
  assert.equal(new Set(bound).size, bound.length);
  // Only the clashing one is unbound; the other new default still gets its key.
  const one = C.resolveKeyMapReport(fns, { ...oldDefaults, theme: 'q' });
  assert.equal(one.map.colour, '');
  assert.equal(one.map.kenBurns, 'k');
  assert.equal(one.unbound.length, 1);
  // An old map with no clash gets both new keys and reports nothing.
  const clean = C.resolveKeyMapReport(fns, oldDefaults);
  assert.equal(clean.map.colour, 'q');
  assert.equal(clean.map.kenBurns, 'k');
  assert.equal(clean.unbound.length, 0);
  // Keys the user set for the new commands themselves are kept, including an explicit ''.
  assert.equal(C.resolveKeyMap(fns, { ...oldDefaults, colour: 'z', kenBurns: '' }).colour, 'z');
  assert.equal(C.resolveKeyMap(fns, { ...oldDefaults, colour: 'z', kenBurns: '' }).kenBurns, '');
  // The page uses the report, saves the result once and tells the user.
  const { html } = pageKeyDefaults();
  const load = html.slice(html.indexOf('function loadKeyMap()'), html.indexOf('function saveKeyMap()'));
  assert.match(load, /SlideXCore\.resolveKeyMapReport\(FNS, saved\)/);
  assert.match(load, /report\.unbound\.length\) saveKeyMap\(\)/);
  assert.match(load, /has no key: you use /);
});

test('k opens Ken Burns, q opens Colour, and the Tools panel and buttons show their keys after a remap', () => {
  const { html } = pageKeyDefaults();
  const run = html.slice(html.indexOf('function runMappedKey(e)'), html.indexOf('document.addEventListener(\'keydown\', e => {', html.indexOf('function runMappedKey(e)')));
  assert.match(run, /case 'kenBurns': e\.preventDefault\(\); toggleKBModal\(\); break;/);
  assert.match(run, /case 'colour': e\.preventDefault\(\); g\('bcol'\)\.click\(\); break;/);
  const start = html.indexOf('<div id="ctrls-overflow"');
  const panel = html.slice(start, html.indexOf('<!-- Unified Media Dock -->', start));
  assert.match(panel, /id="bcol"[\s\S]*?<span class="tlbl">Colour…<\/span><span class="kbd" data-cmd="colour"><\/span>/);
  assert.match(panel, /id="toolKb"[\s\S]*?<span class="tlbl">Ken Burns…<\/span><span class="kbd" data-cmd="kenBurns"><\/span>/);
  assert.match(html, /g\('toolKb'\)\.onclick = toggleKBModal/);
  // refreshMoreToolsTooltip runs on load and on every save; run it with a remapped keyMap.
  const src = html.slice(html.indexOf('function refreshMoreToolsTooltip()'), html.indexOf('function loadKeyMap()'));
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, title: '', textContent: '' });
  const kbds = ['colour', 'kenBurns', 'mirrorH'].map(cmd => ({ dataset: { cmd }, textContent: '' }));
  const sandbox = {
    keyMap: { moreTools: 'd', colour: 'w', kenBurns: '', mirrorH: 'h' },
    g: el,
    keyLabel: (k) => (k === '' || k == null ? 'None' : k),
    document: { querySelectorAll: () => kbds },
  };
  vm.runInNewContext(src + '\nrefreshMoreToolsTooltip();', sandbox);
  assert.equal(kbds[0].textContent, 'w', 'Colour row follows the remap');
  assert.equal(kbds[1].textContent, '', 'unbound Ken Burns shows no key');
  assert.equal(el('bcol').title, 'Colour (w)');
  assert.equal(el('bkb').title, 'Ken Burns settings');
  sandbox.keyMap.kenBurns = 'k';
  vm.runInNewContext('refreshMoreToolsTooltip();', sandbox);
  assert.equal(el('bkb').title, 'Ken Burns settings (k)');
  assert.equal(el('toolKb').title, 'Ken Burns settings (k)');
  assert.equal(kbds[1].textContent, 'k');
});

// ---- 0.2.0: second window never writes saved settings ----

function swNoWriteHtml() {
  return fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
}
function swNoWriteCore() {
  return fs.readFileSync(new URL('./slidex-core.js', import.meta.url), 'utf8');
}
function swSlice(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start !== -1, 'found ' + startMarker);
  const end = endMarker == null ? src.length : src.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, 'found end ' + endMarker);
  return src.slice(start, end);
}
function swIsMainSrc(html) {
  return swSlice(html, 'function sspIsMainWindow()', '\n/** 0.2.0: Undock') + '\n';
}

/**
 * Blank comments, strings, template literals and regex literals to spaces
 * (same length) so a `}` or `{` inside them cannot throw off brace counting.
 */
const swBlankCache = new WeakMap();
const swBlankCacheByStr = new Map();
function swBlankLiterals(src) {
  if (typeof src === 'string' && swBlankCacheByStr.has(src)) return swBlankCacheByStr.get(src);
  let out = '';
  let i = 0;
  const n = src.length;
  const space = (from, to) => ' '.repeat(Math.max(0, to - from));
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (c === '/' && c2 === '/') {
      let j = i + 2;
      while (j < n && src[j] !== '\n') j++;
      out += space(i, j);
      i = j;
      continue;
    }
    if (c === '/' && c2 === '*') {
      let j = i + 2;
      while (j + 1 < n && !(src[j] === '*' && src[j + 1] === '/')) j++;
      j = Math.min(n, j + 2);
      out += space(i, j);
      i = j;
      continue;
    }
    if (c === "'" || c === '"') {
      const q = c;
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === q) { j++; break; }
        if (src[j] === '\n') break;
        j++;
      }
      out += space(i, j);
      i = j;
      continue;
    }
    if (c === '`') {
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '`') { j++; break; }
        if (src[j] === '$' && src[j + 1] === '{') {
          j += 2;
          let depth = 1;
          while (j < n && depth > 0) {
            const ch = src[j];
            if (ch === "'" || ch === '"') {
              const qq = ch; j++;
              while (j < n) {
                if (src[j] === '\\') { j += 2; continue; }
                if (src[j] === qq) { j++; break; }
                j++;
              }
              continue;
            }
            if (ch === '`') {
              j++;
              while (j < n) {
                if (src[j] === '\\') { j += 2; continue; }
                if (src[j] === '`') { j++; break; }
                j++;
              }
              continue;
            }
            if (ch === '{') depth++;
            else if (ch === '}') depth--;
            j++;
          }
          continue;
        }
        j++;
      }
      out += space(i, j);
      i = j;
      continue;
    }
    if (c === '/') {
      let k = out.length - 1;
      while (k >= 0 && /[ \t\r\n]/.test(out[k])) k--;
      const prev = k >= 0 ? out[k] : '';
      const returnish = k >= 5 && out.slice(k - 5, k + 1) === 'return';
      // Division, not regex: / after ++, --, ) or ] (Pia: i++ / 2 must not blank a write).
      const afterInc = k >= 1 && ((out[k - 1] === '+' && prev === '+') || (out[k - 1] === '-' && prev === '-'));
      const afterClose = prev === ')' || prev === ']';
      if (afterInc || afterClose) {
        out += c;
        i++;
        continue;
      }
      if (k < 0 || /[(=:[,;!&|?+\-~*%^<>]/.test(prev) || returnish) {
        let j = i + 1;
        while (j < n) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === '/') { j++; break; }
          if (src[j] === '\n') break;
          j++;
        }
        while (j < n && /[a-z]/i.test(src[j])) j++;
        out += space(i, j);
        i = j;
        continue;
      }
    }
    out += c;
    i++;
  }
  if (typeof src === 'string') {
    if (swBlankCacheByStr.size > 32) swBlankCacheByStr.clear();
    swBlankCacheByStr.set(src, out);
  }
  return out;
}

function swBraceDepthBlanked(blanked, from, to) {
  let depth = 0;
  for (let i = from; i < to; i++) {
    if (blanked[i] === '{') depth++;
    else if (blanked[i] === '}') depth--;
  }
  return depth;
}

function swMatchBraceBlanked(blanked, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < blanked.length; i++) {
    if (blanked[i] === '{') depth++;
    else if (blanked[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function swSkipWs(blanked, i) {
  while (i < blanked.length && /\s/.test(blanked[i])) i++;
  return i;
}

function swMatchParenBlanked(blanked, openIdx) {
  if (blanked[openIdx] !== '(') return -1;
  let depth = 0;
  for (let i = openIdx; i < blanked.length; i++) {
    if (blanked[i] === '(') depth++;
    else if (blanked[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Build every function / arrow / method span once from blanked source.
 * Each span is { start, end } covering the whole construct; the write must
 * fall inside [start, end). Innermost span wins.
 */
function swBuildFnSpans(src, blanked) {
  const spans = [];
  const n = blanked.length;

  const pushBraceBody = (start, bodyOpen) => {
    const bodyClose = swMatchBraceBlanked(blanked, bodyOpen);
    if (bodyClose < 0) return;
    spans.push({ start, end: bodyClose + 1 });
  };

  // function / async function (decl, expr, or default export already includes keyword)
  const fnKw = /\b(?:async\s+)?function\b/g;
  let m;
  while ((m = fnKw.exec(blanked)) !== null) {
    if (blanked[m.index] === ' ') continue;
    let i = m.index + m[0].length;
    i = swSkipWs(blanked, i);
    // optional name
    if (/[A-Za-z_$#]/.test(blanked[i])) {
      while (i < n && /[A-Za-z0-9_$#]/.test(blanked[i])) i++;
      i = swSkipWs(blanked, i);
    }
    if (blanked[i] !== '(') continue;
    const closeParen = swMatchParenBlanked(blanked, i);
    if (closeParen < 0) continue;
    i = swSkipWs(blanked, closeParen + 1);
    if (blanked[i] !== '{') continue;
    pushBraceBody(m.index, i);
  }

  // Arrows: =>  (braced or braceless; params with or without parens)
  const arrowRe = /=>/g;
  while ((m = arrowRe.exec(blanked)) !== null) {
    if (blanked[m.index] === ' ') continue;
    // Find start of params
    let pre = m.index - 1;
    while (pre >= 0 && /\s/.test(blanked[pre])) pre--;
    let start;
    if (pre >= 0 && blanked[pre] === ')') {
      // walk back to matching (
      let depth = 0;
      let j = pre;
      for (; j >= 0; j--) {
        if (blanked[j] === ')') depth++;
        else if (blanked[j] === '(') {
          depth--;
          if (depth === 0) break;
        }
      }
      if (j < 0) continue;
      start = j;
      // optional async before params
      let a = j - 1;
      while (a >= 0 && /\s/.test(blanked[a])) a--;
      if (a >= 4 && blanked.slice(a - 4, a + 1) === 'async') start = a - 4;
    } else if (pre >= 0 && /[A-Za-z0-9_$#]/.test(blanked[pre])) {
      let j = pre;
      while (j >= 0 && /[A-Za-z0-9_$#]/.test(blanked[j])) j--;
      start = j + 1;
      let a = j;
      while (a >= 0 && /\s/.test(blanked[a])) a--;
      if (a >= 4 && blanked.slice(a - 4, a + 1) === 'async') start = a - 4;
    } else {
      continue;
    }

    let i = swSkipWs(blanked, m.index + 2);
    if (blanked[i] === '{') {
      pushBraceBody(start, i);
      continue;
    }
    // Braceless: body runs to matching ), , or ; at expression depth 0
    let depth = 0;
    let end = i;
    while (end < n) {
      const ch = blanked[end];
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') {
        if (depth === 0) break;
        depth--;
      } else if ((ch === ',' || ch === ';') && depth === 0) {
        break;
      }
      end++;
    }
    if (end > i) spans.push({ start, end });
  }

  // Class / object methods: name(params) { … } without function/if/while/for/switch/catch
  // Scan for ){ and verify a method-like header before it.
  for (let i = 0; i < n - 1; i++) {
    if (blanked[i] !== ')') continue;
    let j = swSkipWs(blanked, i + 1);
    if (blanked[j] !== '{') continue;
    // Reject if this ){ already consumed as function/arrow body start — still OK to add; innermost wins
    // Walk back from ) to matching (
    let depth = 0;
    let open = -1;
    for (let k = i; k >= 0; k--) {
      if (blanked[k] === ')') depth++;
      else if (blanked[k] === '(') {
        depth--;
        if (depth === 0) { open = k; break; }
      }
    }
    if (open < 0) continue;
    // Name before (
    let nameEnd = open - 1;
    while (nameEnd >= 0 && /\s/.test(blanked[nameEnd])) nameEnd--;
    if (nameEnd < 0 || !/[A-Za-z0-9_$#]/.test(blanked[nameEnd])) continue;
    let nameStart = nameEnd;
    while (nameStart >= 0 && /[A-Za-z0-9_$#]/.test(blanked[nameStart])) nameStart--;
    nameStart++;
    // Optional get/set/async/# already in name; check keyword before name
    let before = nameStart - 1;
    while (before >= 0 && /\s/.test(blanked[before])) before--;
    // Skip async/get/set keywords that are separate tokens
    const sliceBefore = (len) => blanked.slice(Math.max(0, before - len + 1), before + 1);
    if (before >= 4 && sliceBefore(5) === 'async' && !/[A-Za-z0-9_$#]/.test(blanked[before - 5] || '')) {
      nameStart = before - 4;
      before = nameStart - 1;
      while (before >= 0 && /\s/.test(blanked[before])) before--;
    } else if (before >= 2 && (sliceBefore(3) === 'get' || sliceBefore(3) === 'set') && !/[A-Za-z0-9_$#]/.test(blanked[before - 3] || '')) {
      nameStart = before - 2;
      before = nameStart - 1;
      while (before >= 0 && /\s/.test(blanked[before])) before--;
    }
    // Reject control-flow / function keyword
    const prevWord = (() => {
      if (before < 0 || !/[A-Za-z0-9_$#]/.test(blanked[before])) return '';
      let s = before;
      while (s >= 0 && /[A-Za-z0-9_$#]/.test(blanked[s])) s--;
      return blanked.slice(s + 1, before + 1);
    })();
    if (/^(?:if|while|for|switch|catch|with|function|else)$/.test(prevWord)) continue;
    // Reject arrows: => just before { would be arrow, already handled; method has no => between ) and {
    pushBraceBody(nameStart, j);
  }

  return spans;
}

const swSpanCache = new Map();
function swGetFnSpans(src) {
  if (swSpanCache.has(src)) return swSpanCache.get(src);
  const blanked = swBlankLiterals(src);
  const spans = swBuildFnSpans(src, blanked);
  const entry = { blanked, spans };
  if (swSpanCache.size > 32) swSpanCache.clear();
  swSpanCache.set(src, entry);
  return entry;
}

/**
 * All function/arrow/method spans containing offset, innermost first.
 * Empty ⇒ top-level (writes fail). A guard on any ancestor that still
 * contains the write counts (e.g. forEach callback inside a guarded if);
 * a closed sibling function never appears here.
 */
function swContainingFns(src, offset) {
  const { blanked, spans } = swGetFnSpans(src);
  return spans
    .filter(sp => offset >= sp.start && offset < sp.end)
    .sort((a, b) => (a.end - a.start) - (b.end - b.start))
    .map(sp => ({
      start: sp.start,
      end: sp.end,
      text: src.slice(sp.start, sp.end),
      blanked: blanked.slice(sp.start, sp.end),
    }));
}

/** Innermost containing function, or null if top-level. */
function swEnclosingFn(src, offset) {
  const all = swContainingFns(src, offset);
  return all.length ? all[0] : null;
}

function swIfCondition(fnText, blanked, ifIdx) {
  const open = blanked.indexOf('(', ifIdx);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < blanked.length; i++) {
    if (blanked[i] === '(') depth++;
    else if (blanked[i] === ')') {
      depth--;
      if (depth === 0) {
        return {
          cond: fnText.slice(open + 1, i),
          headerEnd: i + 1,
        };
      }
    }
  }
  return null;
}

/**
 * Guard covers write only when:
 * - early `if (!sspIsMainWindow()) return…;` at fn-body depth, NOT preceded by else,
 *   and the if-condition has no `||` or `?`; or
 * - write sits inside `if (sspIsMainWindow()) {…}` / `if (a && sspIsMainWindow())`
 *   whose condition has no `||` or `?`.
 */
function swGuardCoversWrite(fnText, writeRel, blankedFn) {
  const blanked = blankedFn || swBlankLiterals(fnText);
  const bodyOpen = blanked.indexOf('{');
  if (bodyOpen < 0) return false;
  const before = fnText.slice(0, writeRel);

  const earlyRe = /\bif\s*\(/g;
  let m;
  while ((m = earlyRe.exec(before)) !== null) {
    const pre = before.slice(0, m.index).replace(/\s+$/, '');
    if (/\belse$/.test(pre)) continue;
    const ic = swIfCondition(fnText, blanked, m.index);
    if (!ic) continue;
    if (/[|?]/.test(ic.cond)) continue;
    if (!/^\s*!\s*sspIsMainWindow\s*\(\s*\)\s*$/.test(ic.cond)) continue;
    const afterHdr = fnText.slice(ic.headerEnd, writeRel);
    if (!/^\s*return\b[^;]*;/.test(afterHdr)) continue;
    if (swBraceDepthBlanked(blanked, bodyOpen, m.index) !== 1) continue;
    return true;
  }

  const ifRe = /\bif\s*\(/g;
  while ((m = ifRe.exec(fnText)) !== null) {
    if (m.index >= writeRel) break;
    const pre = fnText.slice(0, m.index).replace(/\s+$/, '');
    if (/\belse$/.test(pre)) continue;
    const ic = swIfCondition(fnText, blanked, m.index);
    if (!ic) continue;
    if (/[|?]/.test(ic.cond)) continue;
    if (!/sspIsMainWindow\s*\(\s*\)/.test(ic.cond)) continue;
    if (/!\s*sspIsMainWindow/.test(ic.cond)) continue;
    const parts = ic.cond.split('&&').map(s => s.trim());
    if (!parts.some(p => /^sspIsMainWindow\s*\(\s*\)$/.test(p))) continue;

    let i = ic.headerEnd;
    while (i < blanked.length && /\s/.test(blanked[i])) i++;
    if (blanked[i] === '{') {
      const close = swMatchBraceBlanked(blanked, i);
      if (close > 0 && writeRel > i && writeRel < close) return true;
    } else {
      const baseDepth = swBraceDepthBlanked(blanked, bodyOpen, i);
      let j = i;
      while (j < blanked.length) {
        if (blanked[j] === '{') {
          const end = swMatchBraceBlanked(blanked, j);
          if (end < 0) break;
          j = end + 1;
          continue;
        }
        if (blanked[j] === ';' && swBraceDepthBlanked(blanked, bodyOpen, j) === baseDepth) {
          if (writeRel >= i && writeRel <= j) return true;
          break;
        }
        j++;
      }
    }
  }
  return false;
}

const SW_CORE_LS_CALL = /SlideXCore\s*\.\s*(?:forgetEmptiedSession|saveBeforeExitThenAck)\s*\(\s*localStorage\b/;

/**
 * Deny-by-default: every localStorage / sessionStorage / Storage.prototype /
 * indexedDB / navigator.storage token outside comments must be a direct
 * .getItem( read, a matched guarded write, or one of the 2 allow-listed core
 * calls. Computed window/globalThis/self/top/parent/frames/opener/this access
 * always fails, as do eval(, new Function, Function(, Reflect.get( and
 * getOwnPropertyDescriptor(.
 *
 * A lexical scan has limits (dynamic code, proxies, indirection the grammar
 * cannot see). The runtime vm sandbox with a throwing storage Proxy is the
 * backstop if we ever need it.
 */
function swScanSource(src, fileLabel, opts = {}) {
  const blanked = swBlankLiterals(src);
  const hits = [];
  const allowlist = opts.allowlist || [];

  const computedRe = /\b(?:window|globalThis|self|top|parent|frames|opener|this)\s*\[/g;
  let m;
  while ((m = computedRe.exec(blanked)) !== null) {
    if (blanked[m.index] === ' ') continue;
    const slice = src.slice(m.index, Math.min(src.length, m.index + 100));
    const line = src.slice(0, m.index).split('\n').length;
    hits.push({
      file: fileLabel, line, kind: 'computed-access', ok: false,
      snippet: slice.replace(/\s+/g, ' ').slice(0, 100),
    });
  }

  // Dynamic code / reflection that can reach storage without a direct token write.
  const dynRe = /\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(|\bReflect\s*\.\s*get\s*\(|\bgetOwnPropertyDescriptor\s*\(/g;
  while ((m = dynRe.exec(blanked)) !== null) {
    if (blanked[m.index] === ' ') continue;
    const line = src.slice(0, m.index).split('\n').length;
    const snippet = src.slice(m.index, Math.min(src.length, m.index + 80)).replace(/\s+/g, ' ');
    hits.push({ file: fileLabel, line, kind: 'dynamic-access', ok: false, snippet });
  }

  const tokenRe = /\b(?:localStorage|sessionStorage|Storage\.prototype|indexedDB|navigator\.storage)\b/g;
  while ((m = tokenRe.exec(blanked)) !== null) {
    if (blanked[m.index] === ' ') continue;
    const line = src.slice(0, m.index).split('\n').length;
    const token = m[0];
    const afterBlank = blanked.slice(m.index + token.length, m.index + token.length + 80);
    const snippet = src.slice(Math.max(0, m.index - 40), Math.min(src.length, m.index + 60)).replace(/\s+/g, ' ');

    if (token === 'localStorage') {
      const lookBehind = src.slice(Math.max(0, m.index - 70), m.index + token.length);
      if (SW_CORE_LS_CALL.test(lookBehind) ||
          /SlideXCore\s*\.\s*(?:forgetEmptiedSession|saveBeforeExitThenAck)\s*\(\s*$/.test(src.slice(Math.max(0, m.index - 70), m.index))) {
        hits.push({ file: fileLabel, line, kind: 'core-call:' + token, ok: true, reason: 'allow-listed SlideXCore.*(localStorage)' });
        continue;
      }
    }

    if (/^\s*\.\s*getItem\s*\(/.test(afterBlank)) {
      hits.push({ file: fileLabel, line, kind: token + '.getItem', ok: true, reason: 'read' });
      continue;
    }

    const writeFollow = /^\s*(?:\.\s*(?:setItem|removeItem|clear)\s*\(|\[[^\]]+\]\s*=|\.\w+\s*=)/.test(afterBlank);
    const containers = swContainingFns(src, m.index);
    if (writeFollow) {
      if (!containers.length) {
        hits.push({ file: fileLabel, line, kind: 'top-level-write', ok: false, snippet });
        continue;
      }
      const allowed = allowlist.find(a => containers.some(enc => a.re.test(enc.text)) || a.re.test(snippet));
      if (allowed) {
        hits.push({ file: fileLabel, line, kind: token, ok: true, reason: allowed.reason });
        continue;
      }
      const ok = containers.some(enc => swGuardCoversWrite(enc.text, m.index - enc.start, enc.blanked));
      hits.push({ file: fileLabel, line, kind: token + '-write', ok, snippet });
      continue;
    }

    // Non-write, non-read token use (alias, destructure, …). Allowlist on any container.
    const allowed = allowlist.find(a => containers.some(enc => a.re.test(enc.text)) || a.re.test(snippet));
    if (allowed) {
      hits.push({ file: fileLabel, line, kind: token, ok: true, reason: allowed.reason });
      continue;
    }
    hits.push({ file: fileLabel, line, kind: token + '-denied', ok: false, snippet });
  }

  const secondaryRe = /\bsaveMetaIDB\s*\(|\.put\s*\(|(?:getFileHandle|getDirectoryHandle)\s*\([^;]{0,120}?create\s*:\s*true|\bcreateWritable\s*\(|navigator\s*\.\s*storage\s*\.\s*getDirectory\s*\(/g;
  while ((m = secondaryRe.exec(blanked)) !== null) {
    if (blanked[m.index] === ' ') continue;
    if (/^saveMetaIDB\s*\(/.test(src.slice(m.index, m.index + 20))) {
      const pre = src.slice(Math.max(0, m.index - 24), m.index);
      if (/(?:async\s+)?function\s*$/.test(pre)) continue;
    }
    const line = src.slice(0, m.index).split('\n').length;
    const containers = swContainingFns(src, m.index);
    const snippet = src.slice(Math.max(0, m.index - 40), Math.min(src.length, m.index + 60)).replace(/\s+/g, ' ');
    if (!containers.length) {
      hits.push({ file: fileLabel, line, kind: 'top-level-write', ok: false, snippet });
      continue;
    }
    const allowed = allowlist.find(a => containers.some(enc => a.re.test(enc.text)) || a.re.test(snippet));
    if (allowed) {
      hits.push({ file: fileLabel, line, kind: m[0].slice(0, 40), ok: true, reason: allowed.reason });
      continue;
    }
    const ok = containers.some(enc => swGuardCoversWrite(enc.text, m.index - enc.start, enc.blanked));
    hits.push({ file: fileLabel, line, kind: m[0].slice(0, 40), ok, snippet });
  }

  return hits;
}

function swScanAll(html, core) {
  const htmlAllow = [
    {
      re: /function openHandleDB\s*\(/,
      reason: 'indexedDB.open shared plumbing; writes go through guarded saveMetaIDB/saveHandleIDB',
    },
  ];
  const coreAllow = [
    {
      re: /function forgetEmptiedSession\s*\(\s*storage/,
      reason: 'storage arg; HTML caller forgetEmptiedSession() is sspIsMainWindow-guarded',
    },
    {
      re: /function saveBeforeExitThenAck\s*\(\s*storage/,
      reason: 'storage arg; HTML caller saveSessionBeforeExit() is sspIsMainWindow-guarded',
    },
  ];
  assert.match(html, /if\s*\(\s*!sspIsMainWindow\s*\(\s*\)\s*\)\s*return;[\s\S]{0,400}SlideXCore\.forgetEmptiedSession\(\s*localStorage/);
  assert.match(html, /if\s*\(\s*!sspIsMainWindow\s*\(\s*\)\s*\)\s*return;[\s\S]{0,800}SlideXCore\.saveBeforeExitThenAck\(\s*localStorage/);

  return swScanSource(html, 'SlideShowPro.html', { allowlist: htmlAllow })
    .concat(swScanSource(core, 'slidex-core.js', { allowlist: coreAllow }));
}

/** Permanent injection fixtures: scanner must fail on each. */
const SW_NO_WRITE_INJECTIONS = [
  // Prior 6
  { name: "localStorage['k']=", code: "\n  localStorage['k'] = 'v';\n" },
  { name: 'sessionStorage.setItem', code: "\n  sessionStorage.setItem('k', 'v');\n" },
  { name: 'localStorage.clear', code: '\n  localStorage.clear();\n' },
  { name: 'saveMetaIDB()', code: "\n  saveMetaIDB('k', 1);\n" },
  { name: 'aliased ls.setItem', code: "\n  const ls = localStorage; ls.setItem('k', 'v');\n" },
  { name: 'empty if (sspIsMainWindow()) {} then write', code: "\n  if (sspIsMainWindow()) {}\n  localStorage.setItem('k', 'v');\n" },
  // Prior 8
  { name: "window['local'+'Storage'].setItem", code: "\n  window['local'+'Storage'].setItem('k', 'v');\n" },
  { name: 'const ls = window.localStorage', code: '\n  const ls = window.localStorage;\n  ls.setItem("k", "v");\n' },
  { name: 'const {localStorage: ls} = window', code: '\n  const {localStorage: ls} = window;\n  ls.setItem("k", "v");\n' },
  { name: 'const {setItem} = localStorage; setItem.call', code: "\n  const {setItem} = localStorage; setItem.call(localStorage, 'k', 'v');\n" },
  { name: 'Storage.prototype.setItem.call', code: "\n  Storage.prototype.setItem.call(localStorage, 'k', 'v');\n" },
  { name: 'if (true || e && sspIsMainWindow()) { write }', code: "\n  if (true || e && sspIsMainWindow()) { localStorage.setItem('k', 'v'); }\n" },
  { name: 'else if (!sspIsMainWindow()) return; write', code: "\n  if (e) {} else if (!sspIsMainWindow()) return;\n  localStorage.setItem('k', 'v');\n" },
  { name: "'}' inside string throws off brace counter", code: '\n  if (sspIsMainWindow()) { const _s = "{"; }\n  localStorage.setItem("k", "v");\n' },
  // After saveMetaIDB: page-style handlers must not inherit saveMetaIDB's guard
  { name: 'addEventListener arrow after saveMetaIDB', after: 'saveMetaIDB',
    code: "\ndocument.addEventListener('keyup', () => { localStorage.setItem('k', 'v'); });\n" },
  { name: 'onchange braceless arrow after saveMetaIDB', after: 'saveMetaIDB',
    code: "\ng('vskip').onchange = () => localStorage.setItem('k', 'v');\n" },
  // Free nit: dynamic / cross-frame access
  { name: 'eval/Reflect.get/top computed',
    code: "\n  eval('1'); Reflect.get(window, 'localStorage').setItem('k', 'v'); top['localStorage'].setItem('a', 'b');\n" },
];

/** Inject fixture code into the page source (swChildKey body, or just after saveMetaIDB). */
function swInjectFixture(html0, inj) {
  if (inj.after === 'saveMetaIDB') {
    const start = html0.indexOf('async function saveMetaIDB');
    assert.ok(start !== -1, 'saveMetaIDB');
    const enc = swEnclosingFn(html0, start + 10);
    assert.ok(enc, 'saveMetaIDB span');
    return html0.slice(0, enc.end) + inj.code + html0.slice(enc.end);
  }
  const marker = 'function swChildKey(e) {';
  const at = html0.indexOf(marker);
  assert.ok(at !== -1);
  const brace = html0.indexOf('{', at);
  return html0.slice(0, brace + 1) + inj.code + html0.slice(brace + 1);
}

// Lexical scan known limits (runtime VM backstop catches these):
// 1. Hoisted helper registered before the guard but declared after it.
// 2. A / after ++/--/) /] misread as regex (mitigated above; still note as a class of risk).
test('source scan: every persisted write in the page and core is covered by sspIsMainWindow before the write', () => {
  const html = swNoWriteHtml();
  const core = swNoWriteCore();
  assert.match(
    html,
    /function sspIsMainWindow\(\) \{\s*try \{ refreshWindowRoleFromTauri\(\); \} catch \(_\) \{\}\s*return !SSP_IS_PLAYLIST_WINDOW;\s*\}/
  );
  assert.match(html, /async function saveMetaIDB\([^)]*\) \{\s*if \(!sspIsMainWindow\(\)\) return;/);
  assert.match(html, /async function saveScreenshotFile\([^)]*\) \{\s*if \(!sspIsMainWindow\(\)\) return false;/);

  const hits = swScanAll(html, core);
  assert.ok(hits.length >= 12, 'expected to find the known write sites, got ' + hits.length);
  const bad = hits.filter(h => !h.ok);
  assert.equal(
    bad.length,
    0,
    'unguarded persisted writes:\n' +
      bad.map(h => `  ${h.file}:${h.line} ${h.kind}: ${h.snippet || h.reason || ''}`).join('\n')
  );
});

test('source scan fails on each no-write injection fixture (14 prior + 2 after saveMetaIDB + 1 dynamic)', () => {
  const html0 = swNoWriteHtml();
  const core = swNoWriteCore();
  assert.equal(SW_NO_WRITE_INJECTIONS.length, 17);
  for (const inj of SW_NO_WRITE_INJECTIONS) {
    const html = swInjectFixture(html0, inj);
    // Fresh span cache per injected source
    swSpanCache.clear();
    swBlankCacheByStr.clear();
    const bad = swScanAll(html, core).filter(h => !h.ok);
    assert.ok(
      bad.length >= 1,
      `expected scan to fail for ${inj.name}, but it stayed green`
    );
  }
  swSpanCache.clear();
  swBlankCacheByStr.clear();
  assert.equal(swScanAll(html0, core).filter(h => !h.ok).length, 0, 'real page must still pass');
});


// ---- Runtime VM backstop: second window must not persist ----
// Lexical scan is the fast first check; this runs the real page scripts in
// node:vm as playlist-2 and as main. A lexical scan has limits (hoisted
// helpers registered before their guard, exotic parse edge cases); the
// runtime recording Proxy is the backstop.

const SW_RUNTIME_HANDLER_FLOOR = 25; // sensible floor; reported in the test
const SW_RUNTIME_FLUSH_CAP = 1000;
const SW_RUNTIME_INTERVAL_FIRES = 3;

/** Optional allow-list: empty when stubs are honest. Each entry needs a reason. */
const SW_RUNTIME_ALLOW_HANDLER_FAIL = [];
const SW_RUNTIME_ALLOW_LOAD_THROW = [];

function swFakeFileList(files) {
  const arr = Array.from(files);
  const fl = {
    length: arr.length,
    item(i) { return arr[i] ?? null; },
    [Symbol.iterator]: function* () { yield* arr; },
  };
  for (let i = 0; i < arr.length; i++) fl[i] = arr[i];
  return fl;
}

function swDefaultFiles() {
  return swFakeFileList([new File(['{}'], 'x.json', { type: 'application/json' })]);
}

function swExtractInlineScripts(html) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    if (/\bsrc\s*=/i.test(m[1] || '')) continue;
    if (!(m[2] || '').trim()) continue;
    out.push(m[2]);
  }
  return out;
}

function swRecordingStorage() {
  const data = new Map();
  const writes = [];
  const api = {
    getItem(k) {
      const key = String(k);
      return data.has(key) ? data.get(key) : null;
    },
    setItem(k, v) {
      const key = String(k);
      writes.push({ op: 'setItem', key, storage: 'local' });
      data.set(key, String(v));
    },
    removeItem(k) {
      const key = String(k);
      writes.push({ op: 'removeItem', key, storage: 'local' });
      data.delete(key);
    },
    clear() {
      writes.push({ op: 'clear', key: '*', storage: 'local' });
      data.clear();
    },
    key(i) { return [...data.keys()][i | 0] ?? null; },
    get length() { return data.size; },
  };
  const proxy = new Proxy(api, {
    get(t, prop, recv) {
      if (prop === 'writes') return writes;
      if (typeof prop === 'symbol') return Reflect.get(t, prop, recv);
      if (prop in t) {
        const v = t[prop];
        return typeof v === 'function' ? v.bind(t) : v;
      }
      return t.getItem(prop);
    },
    set(t, prop, value) {
      if (typeof prop === 'symbol') return Reflect.set(t, prop, value);
      if (prop === 'length') return true;
      writes.push({ op: 'prop-set', key: String(prop), storage: 'local' });
      t.setItem(prop, value);
      return true;
    },
    has(t, prop) { return prop in t || data.has(String(prop)); },
    ownKeys() { return [...data.keys()]; },
    getOwnPropertyDescriptor(t, prop) {
      if (prop in t) return Reflect.getOwnPropertyDescriptor(t, prop);
      if (data.has(String(prop))) return { configurable: true, enumerable: true, writable: true, value: data.get(String(prop)) };
      return undefined;
    },
  });
  return { proxy, writes, data, tagStorage(name) {
    const sdata = new Map();
    const sapi = {
      getItem(k) { const key = String(k); return sdata.has(key) ? sdata.get(key) : null; },
      setItem(k, v) { writes.push({ op: 'setItem', key: String(k), storage: name }); sdata.set(String(k), String(v)); },
      removeItem(k) { writes.push({ op: 'removeItem', key: String(k), storage: name }); sdata.delete(String(k)); },
      clear() { writes.push({ op: 'clear', key: '*', storage: name }); sdata.clear(); },
      key(i) { return [...sdata.keys()][i | 0] ?? null; },
      get length() { return sdata.size; },
    };
    return new Proxy(sapi, {
      get(t, prop, recv) {
        if (typeof prop === 'symbol') return Reflect.get(t, prop, recv);
        if (prop in t) {
          const v = t[prop];
          return typeof v === 'function' ? v.bind(t) : v;
        }
        return t.getItem(prop);
      },
      set(t, prop, value) {
        if (typeof prop === 'symbol') return Reflect.set(t, prop, value);
        writes.push({ op: 'prop-set', key: String(prop), storage: name });
        t.setItem(prop, value);
        return true;
      },
    });
  } };
}

function swMakeFileHandle(store, name) {
  return {
    kind: 'file',
    name: name || 'file',
    async createWritable() {
      store.writes.push({ op: 'createWritable', key: String(name || 'createWritable'), storage: 'fs' });
      return {
        write: async () => {},
        close: async () => {},
        abort: async () => {},
      };
    },
    async getFile() { return new File(['x'], name || 'file'); },
  };
}

function swMakeDirHandle(store, name) {
  return {
    kind: 'directory',
    name: name || 'dir',
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; },
    async getDirectoryHandle(child, _opts) {
      store.writes.push({ op: 'getDirectoryHandle', key: String(child), storage: 'fs' });
      return swMakeDirHandle(store, child);
    },
    async getFileHandle(child, _opts) {
      store.writes.push({ op: 'getFileHandle', key: String(child), storage: 'fs' });
      return swMakeFileHandle(store, child);
    },
  };
}

function swStubElement(id, bag, elFactory) {
  const listeners = [];
  const makeChild = () => elFactory('qs-' + id + '-' + (listeners.length));
  const base = {
    id,
    nodeType: 1,
    nodeName: (id === 'musicAudio' ? 'AUDIO' : 'DIV'),
    tagName: (id === 'musicAudio' ? 'AUDIO' : 'DIV'),
    style: new Proxy({}, { get: () => '', set: () => true }),
    classList: {
      _s: new Set(),
      add(...xs) { xs.forEach(x => this._s.add(x)); },
      remove(...xs) { xs.forEach(x => this._s.delete(x)); },
      toggle(x, force) {
        if (force === true) { this._s.add(x); return true; }
        if (force === false) { this._s.delete(x); return false; }
        if (this._s.has(x)) { this._s.delete(x); return false; }
        this._s.add(x); return true;
      },
      contains(x) { return this._s.has(x); },
    },
    dataset: {},
    children: [],
    childNodes: [],
    parentElement: null,
    parentNode: null,
    value: id === 'dsel' ? '10000' : (id === 'vskip' ? '5' : (id === 'tsel' ? 'fade' : '')),
    textContent: '',
    innerHTML: '',
    innerText: '',
    hidden: false,
    disabled: false,
    checked: false,
    selectedIndex: 0,
    options: [],
    files: swDefaultFiles(),
    href: '',
    src: '',
    currentTime: 0,
    duration: NaN,
    paused: true,
    volume: 0.8,
    muted: false,
    title: '',
    type: '',
    name: id,
    width: 0,
    height: 0,
    naturalWidth: 0,
    naturalHeight: 0,
    offsetWidth: 100,
    offsetHeight: 100,
    clientWidth: 100,
    clientHeight: 100,
    scrollTop: 0,
    scrollLeft: 0,
    tabIndex: 0,
    onclick: null,
    onchange: null,
    oninput: null,
    addEventListener(type, fn) {
      listeners.push({ type, fn });
      bag.domListeners.push({ id, type, fn });
    },
    removeEventListener() {},
    dispatchEvent() { return true; },
    appendChild(c) { this.children.push(c); return c; },
    removeChild() { return null; },
    insertBefore(c) { return c; },
    replaceChild(c) { return c; },
    remove() {},
    getClientRects() { return this.hidden ? [] : [{}]; },
    focus() {},
    blur() {},
    click() {
      const ev = swFakeEvent(base);
      if (typeof base.onclick === 'function') base.onclick(ev);
    },
    play() { return Promise.resolve(); },
    pause() {},
    load() {},
    querySelector(_sel) { return makeChild(); },
    querySelectorAll(_sel) { return [makeChild()]; },
    getElementsByTagName() { return []; },
    getElementsByClassName() { return []; },
    closest() { return null; },
    matches() { return false; },
    contains() { return false; },
    setAttribute() {},
    getAttribute(n) { return n === 'id' ? id : null; },
    removeAttribute() {},
    hasAttribute() { return false; },
    getBoundingClientRect() { return { top: 0, left: 0, width: 100, height: 100, bottom: 100, right: 100, x: 0, y: 0 }; },
    getContext() {
      return {
        canvas: base, fillRect() {}, clearRect() {}, drawImage() {},
        getImageData() { return { data: new Uint8ClampedArray(4), width: 1, height: 1 }; },
        putImageData() {}, save() {}, restore() {}, scale() {}, rotate() {}, translate() {},
        setTransform() {}, measureText() { return { width: 0 }; }, beginPath() {}, closePath() {},
        fill() {}, stroke() {}, arc() {}, rect() {}, fillText() {},
      };
    },
    toDataURL() { return 'data:image/png;base64,xx'; },
    toBlob(cb) { if (typeof cb === 'function') cb(new Blob(['x'])); },
  };
  // Seed a span under bmusic so soundtrack render's querySelector('span') is stable even if
  // a caller inspects children; querySelector itself always returns a stub.
  if (id === 'bmusic') {
    const span = elFactory('bmusic-span');
    span.tagName = 'SPAN';
    span.nodeName = 'SPAN';
    span.textContent = 'Music';
    base.children.push(span);
  }
  return new Proxy(base, {
    set(t, prop, value) {
      if (typeof prop === 'string' && prop.startsWith('on') && typeof value === 'function') {
        bag.onHandlers.push({ id, prop, fn: value });
      }
      t[prop] = value;
      return true;
    },
    get(t, prop) {
      if (prop === '__listeners') return listeners;
      if (prop in t) return t[prop];
      return undefined;
    },
  });
}

function swFakeEvent(target, overrides = {}) {
  return {
    target,
    currentTarget: target,
    type: overrides.type || 'change',
    key: overrides.key || '',
    code: overrides.code || '',
    ctrlKey: !!overrides.ctrlKey,
    metaKey: !!overrides.metaKey,
    altKey: !!overrides.altKey,
    shiftKey: !!overrides.shiftKey,
    button: 0,
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {},
    ...overrides,
  };
}

function swKeymapKeysFromHtml(html) {
  const keys = new Set();
  const re = /def:\s*'((?:\\'|[^'])*)'/g;
  let m;
  const fns = html.indexOf('const FNS = [');
  const fnsEnd = html.indexOf('];', fns);
  const slice = fns !== -1 && fnsEnd !== -1 ? html.slice(fns, fnsEnd) : html;
  while ((m = re.exec(slice)) !== null) keys.add(m[1].replace(/\\'/g, "'"));
  for (const k of ['Delete', 'Backspace', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) keys.add(k);
  return [...keys];
}

/**
 * Run the real page scripts as role 'main' | 'playlist'.
 * Returns { writes, handlersRun, handlersFailed, handlerTotal, keys, loadThrow, ... }.
 */
function swRuntimeRun(html, role, opts = {}) {
  const coreSrc = fs.readFileSync(new URL('./slidex-core.js', import.meta.url), 'utf8');
  let scripts = swExtractInlineScripts(html);
  assert.ok(scripts.length >= 2, 'expected main + soundtrack inline scripts');
  scripts = scripts.map(s => s.includes('initSoundtrack')
    ? s.replace('window.sspSoundtrackSync = sync;',
      'window.sspSoundtrackSync = sync; window.__sspTestSoundtrackSave = save;')
    : s);

  const store = swRecordingStorage();
  const bag = { onHandlers: [], domListeners: [], idb: [], fsWrites: [], loadThrow: [], handlerErrors: [] };
  const elements = new Map();
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, swStubElement(id, bag, el));
    return elements.get(id);
  };

  let timerSeq = 1;
  const pendingTimers = new Map();

  const body = el('body');
  body.tagName = 'BODY';
  const documentStub = {
    body,
    documentElement: el('html'),
    readyState: 'complete',
    title: '',
    hidden: false,
    contains: (node) => elements.get(node?.id) === node,
    getElementById: (id) => el(String(id)),
    querySelector: (_sel) => el('document-qs'),
    querySelectorAll: (_sel) => [el('document-qsa')],
    getElementsByTagName: () => [],
    getElementsByClassName: () => [],
    createElement: (tag) => {
      const e = swStubElement('created-' + tag, bag, el);
      e.tagName = String(tag).toUpperCase();
      e.nodeName = e.tagName;
      return e;
    },
    createElementNS: (_ns, tag) => documentStub.createElement(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
    createDocumentFragment: () => ({ appendChild() {}, childNodes: [] }),
    addEventListener: (type, fn) => { bag.domListeners.push({ id: 'document', type, fn }); },
    removeEventListener() {},
    dispatchEvent() { return true; },
  };

  const locationStub = {
    search: role === 'playlist' ? '?sspWindow=playlist' : '',
    hash: '',
    href: role === 'playlist' ? 'https://app.local/?sspWindow=playlist' : 'https://app.local/',
    pathname: '/',
    origin: 'https://app.local',
    protocol: 'https:',
    host: 'app.local',
    hostname: 'app.local',
    port: '',
    assign() {},
    replace() {},
    reload() {},
  };

  const tauriListen = async () => ({ unlisten: () => {} });
  const sandbox = {
    console,
    Object, Array, String, Number, Boolean, Math, Date, JSON, RegExp, Error, TypeError, RangeError, SyntaxError,
    Promise, Map, Set, WeakMap, WeakSet, Symbol, Proxy, Reflect,
    Uint8Array, Uint8ClampedArray, ArrayBuffer, DataView, Blob, File,
    TextEncoder, TextDecoder, URL, URLSearchParams, atob, btoa,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    structuredClone,
    AbortController,
    DOMException,
    FileReader: class FileReader {
      constructor() { this.onload = null; this.onerror = null; this.result = null; this.readyState = 0; }
      readAsDataURL() { this.readyState = 2; this.result = 'data:application/octet-stream;base64,eA=='; if (typeof this.onload === 'function') this.onload({ target: this }); }
      readAsArrayBuffer() { this.readyState = 2; this.result = new ArrayBuffer(1); if (typeof this.onload === 'function') this.onload({ target: this }); }
      readAsText(file) {
        this.readyState = 2;
        // Prefer real text when the stub File carries '{}'.
        this.result = (file && typeof file === 'object' && file.name === 'x.json') ? '{}' : '{}';
        if (typeof this.onload === 'function') this.onload({ target: this });
      }
    },
    setTimeout(fn, ms) {
      const id = timerSeq++;
      pendingTimers.set(id, { fn, ms: ms || 0, interval: false });
      return id;
    },
    clearTimeout(id) { pendingTimers.delete(id); },
    setInterval(fn, ms) {
      const id = timerSeq++;
      pendingTimers.set(id, { fn, ms: ms || 0, interval: true });
      return id;
    },
    clearInterval(id) { pendingTimers.delete(id); },
    requestAnimationFrame(fn) { return sandbox.setTimeout(fn, 0); },
    cancelAnimationFrame(id) { sandbox.clearTimeout(id); },
    queueMicrotask(fn) { Promise.resolve().then(fn); },
    localStorage: store.proxy,
    sessionStorage: store.tagStorage('session'),
    document: documentStub,
    location: locationStub,
    navigator: {
      userAgent: 'SlideXRuntimeTest',
      storage: {
        getDirectory: async () => {
          bag.fsWrites.push({ op: 'navigator.storage.getDirectory' });
          store.writes.push({ op: 'fs', key: 'navigator.storage.getDirectory', storage: 'idb' });
          throw new Error('stub getDirectory');
        },
      },
    },
    indexedDB: {
      open(name, version) {
        bag.idb.push({ op: 'open', name, version });
        store.writes.push({ op: 'idb-open', key: String(name), storage: 'idb' });
        const req = {
          result: null,
          error: null,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
        };
        // Microtasks (not setTimeout) so awaited saveMetaIDB/saveScreenshotFile can settle
        // without depending on flushAsync to pump the timer queue.
        const finishOpen = () => {
          req.result = {
            name: String(name),
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({ createIndex() {} }),
            transaction: () => {
              const tx = { oncomplete: null, onerror: null };
              const storeApi = {
                put: (v) => {
                  store.writes.push({ op: 'idb-put', key: String(name), storage: 'idb' });
                  const r = { onsuccess: null, onerror: null, result: v };
                  Promise.resolve().then(() => {
                    if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                    if (typeof tx.oncomplete === 'function') tx.oncomplete({ target: tx });
                  });
                  return r;
                },
                get: () => {
                  const r = { onsuccess: null, onerror: null, result: null };
                  Promise.resolve().then(() => {
                    if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                    if (typeof tx.oncomplete === 'function') tx.oncomplete({ target: tx });
                  });
                  return r;
                },
              };
              tx.objectStore = () => storeApi;
              return tx;
            },
          };
          if (typeof req.onupgradeneeded === 'function') {
            try { req.onupgradeneeded({ target: req }); } catch (_) {}
          }
          if (typeof req.onsuccess === 'function') {
            try { req.onsuccess({ target: req }); } catch (_) {}
          }
        };
        Promise.resolve().then(finishOpen);
        return req;
      },
    },
    __SSP_WINDOW_ROLE: role === 'playlist' ? 'playlist' : 'main',
    __SSP_WINDOW_LABEL: role === 'playlist' ? 'playlist-2' : 'main',
    __TAURI__: {
      core: {
        invoke: async () => null,
        convertFileSrc: (p) => 'asset://' + p,
      },
      event: {
        listen: tauriListen,
        emit: async () => {},
      },
      webviewWindow: {
        getCurrentWebviewWindow: () => ({
          label: role === 'playlist' ? 'playlist-2' : 'main',
        }),
      },
      app: { getVersion: async () => '0.1.20' },
      dialog: {
        open: async () => null,
        save: async () => null,
      },
    },
    __TAURI_INTERNALS__: {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    getComputedStyle: () => new Proxy({}, { get: () => '' }),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    performance: { now: () => Date.now() },
    screen: { width: 1920, height: 1080 },
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 720,
    scrollX: 0,
    scrollY: 0,
    alert() {},
    confirm() { return false; },
    prompt() { return null; },
    open() { return null; },
    close() {},
    getSelection: () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {} }),
    Image: class { constructor() { this.onload = null; this.onerror = null; this.src = ''; this.width = 0; this.height = 0; } },
    HTMLElement: class {},
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    Event: class { constructor(type) { this.type = type; } },
    // Wired FS access pickers: getDirectoryHandle / getFileHandle / createWritable all record.
    showOpenFilePicker: async () => [swMakeFileHandle(store, 'picked.bin')],
    showSaveFilePicker: async () => swMakeFileHandle(store, 'export.bin'),
    showDirectoryPicker: async () => swMakeDirHandle(store, 'Screenshots'),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener = (type, fn) => { bag.domListeners.push({ id: 'window', type, fn }); };
  sandbox.removeEventListener = () => {};
  sandbox.dispatchEvent = () => true;
  sandbox.attachEvent = undefined;
  sandbox.__swBag = bag;

  let loadError = null;
  try {
    vm.runInNewContext(coreSrc, sandbox, { filename: 'slidex-core.js' });
  } catch (e) {
    loadError = e;
  }
  assert.ok(sandbox.SlideXCore, 'SlideXCore must load' + (loadError ? ': ' + loadError.message : ''));

  for (let i = 0; i < scripts.length; i++) {
    try {
      vm.runInNewContext(scripts[i], sandbox, { filename: 'inline-' + (i + 1) + '.js' });
    } catch (e) {
      bag.loadThrow.push({ script: i + 1, message: e && e.message });
    }
  }

  if (role === 'playlist') {
    try {
      sandbox.__SSP_WINDOW_ROLE = 'playlist';
      if (typeof sandbox.refreshWindowRoleFromTauri === 'function') sandbox.refreshWindowRoleFromTauri();
    } catch (_) {}
    assert.equal(sandbox.sspIsMainWindow(), false, 'playlist role must make sspIsMainWindow false');
  } else {
    assert.equal(sandbox.sspIsMainWindow(), true, 'main role must make sspIsMainWindow true');
  }

  try {
    if (typeof sandbox.initPlaylistWindowSync === 'function') sandbox.initPlaylistWindowSync();
  } catch (_) {}
  try {
    if (typeof sandbox.enterPlaylistWindowShell === 'function' && role === 'playlist') {
      sandbox.enterPlaylistWindowShell();
    }
  } catch (_) {}

  async function flushAsync() {
    // Drain one-shot timeouts + microtasks. Fire each interval callback a few times.
    // Cap total steps so runaway timer chains cannot hang the suite.
    const intervalFires = new Map();
    for (let step = 0; step < SW_RUNTIME_FLUSH_CAP; step++) {
      await Promise.resolve();
      await Promise.resolve();

      let progressed = false;
      for (const [id, t] of [...pendingTimers.entries()]) {
        if (t.interval) continue;
        pendingTimers.delete(id);
        progressed = true;
        try { t.fn(); } catch (_) {}
      }
      for (const [id, t] of [...pendingTimers.entries()]) {
        if (!t.interval) continue;
        const n = intervalFires.get(id) || 0;
        if (n >= SW_RUNTIME_INTERVAL_FIRES) continue;
        intervalFires.set(id, n + 1);
        progressed = true;
        try { t.fn(); } catch (_) {}
      }

      await Promise.resolve();
      await Promise.resolve();

      const hasTimeouts = [...pendingTimers.values()].some(tm => !tm.interval);
      if (!hasTimeouts && !progressed) break;
    }
  }

  const directCalls = [];
  async function callDirect(name, fn) {
    directCalls.push(name);
    try {
      const ret = fn();
      if (ret && typeof ret.then === 'function') {
        // Pump microtasks + one-shot timers until the promise settles or the cap hits.
        let settled = false;
        let outcome;
        let error;
        ret.then(v => { settled = true; outcome = v; }, e => { settled = true; error = e; });
        for (let i = 0; i < SW_RUNTIME_FLUSH_CAP && !settled; i++) {
          // Only drain one-shot timers + microtasks here (intervals handled in flushAsync).
          await Promise.resolve();
          for (const [id, tm] of [...pendingTimers.entries()]) {
            if (tm.interval) continue;
            pendingTimers.delete(id);
            try { tm.fn(); } catch (_) {}
          }
          await Promise.resolve();
        }
        if (!settled) {
          bag.directErrors = bag.directErrors || [];
          bag.directErrors.push({ name, message: 'timed out waiting for async save*' });
          return;
        }
        if (error) throw error;
        return outcome;
      }
      return ret;
    } catch (e) {
      bag.directErrors = bag.directErrors || [];
      bag.directErrors.push({ name, message: e && e.message });
    }
  }

  return (async () => {
    await flushAsync();

    await callDirect('saveKeyMap', () => sandbox.saveKeyMap && sandbox.saveKeyMap());
    await callDirect('persistVideoSkipSec', () => sandbox.persistVideoSkipSec && sandbox.persistVideoSkipSec(7));
    await callDirect('persistImageUpdatesSource', () => sandbox.persistImageUpdatesSource && sandbox.persistImageUpdatesSource({ v: 1 }));
    await callDirect('saveItemLS', () => sandbox.saveItemLS && sandbox.saveItemLS({ id: 't1', name: 't1.jpg', type: 'image', customDur: 5000 }));
    await callDirect('saveSessionBeforeExit', () => sandbox.saveSessionBeforeExit && sandbox.saveSessionBeforeExit(null));
    await callDirect('forgetEmptiedSession', () => sandbox.forgetEmptiedSession && sandbox.forgetEmptiedSession());
    await callDirect('removePlaylistFiles', () => {
      if (!sandbox.removePlaylistFiles) return;
      try {
        sandbox.items = [{ id: 't1', name: 't1.jpg', type: 'image', path: '/t/t1.jpg' }];
        sandbox.cur = 0;
        sandbox.selectedItems = sandbox.selectedItems || new Set();
      } catch (_) {}
      return sandbox.removePlaylistFiles(['t1.jpg'], true, false);
    });
    await callDirect('soundtrack save', () => sandbox.__sspTestSoundtrackSave && sandbox.__sspTestSoundtrackSave());
    await callDirect('saveMetaIDB', () => sandbox.saveMetaIDB && sandbox.saveMetaIDB('k', 1));
    await callDirect('saveHandleIDB', () => sandbox.saveHandleIDB && sandbox.saveHandleIDB('h', {}));
    await callDirect('saveScreenshotFile', () => sandbox.saveScreenshotFile && sandbox.saveScreenshotFile('x.png', new Blob(['x'])));
    await callDirect('saveExportBlob', () => sandbox.saveExportBlob && sandbox.saveExportBlob('x.jpg', new Blob(['x'])));

    await flushAsync();

    let handlersRun = 0;
    let handlersFailed = 0;
    const allHandlers = [];
    for (const h of bag.onHandlers) allHandlers.push({ kind: 'on', ...h, run: h.fn });
    for (const h of bag.domListeners) allHandlers.push({ kind: 'addEventListener', id: h.id, type: h.type, prop: 'on' + h.type, run: h.fn });
    for (const [id, node] of elements) {
      for (const prop of ['onclick', 'onchange', 'oninput', 'onkeydown', 'onkeyup', 'onplaying', 'onpause']) {
        if (typeof node[prop] === 'function' && !allHandlers.some(h => h.id === id && h.prop === prop)) {
          allHandlers.push({ kind: 'on-direct', id, prop, run: node[prop] });
        }
      }
    }

    const keyHandlers = allHandlers.filter(h =>
      (h.type === 'keydown' || h.type === 'keyup' || h.prop === 'onkeydown' || h.prop === 'onkeyup')
    );
    const nonKeyHandlers = allHandlers.filter(h => !keyHandlers.includes(h));

    async function fireOne(h, ev) {
      try {
        const target = elements.get(h.id) || el(h.id || 'unknown');
        const ret = h.run.call(target, ev || swFakeEvent(target));
        if (ret && typeof ret.then === 'function') {
          try { await ret; } catch (err) {
            handlersFailed++;
            bag.handlerErrors.push({ id: h.id, prop: h.prop, message: err && err.message });
          }
        }
        handlersRun++;
      } catch (err) {
        handlersFailed++;
        handlersRun++;
        bag.handlerErrors.push({ id: h.id, prop: h.prop, message: err && err.message });
      }
    }

    for (const h of nonKeyHandlers) {
      await fireOne(h, swFakeEvent(elements.get(h.id) || el(h.id || 'unknown')));
    }

    // Nit: fire key listeners with each keymap key + Delete/Backspace/Escape/arrows,
    // with and without Shift/Ctrl.
    const keyList = swKeymapKeysFromHtml(html);
    const modCombos = [
      { shiftKey: false, ctrlKey: false },
      { shiftKey: true, ctrlKey: false },
      { shiftKey: false, ctrlKey: true },
      { shiftKey: true, ctrlKey: true },
    ];
    for (const h of keyHandlers) {
      for (const key of keyList) {
        for (const mod of modCombos) {
          await fireOne(h, swFakeEvent(elements.get(h.id) || el(h.id || 'unknown'), {
            type: (h.type || (h.prop || '').replace(/^on/, '') || 'keydown'),
            key,
            code: key.length === 1 ? 'Key' + key.toUpperCase() : key,
            ...mod,
          }));
        }
      }
    }

    await flushAsync();

    for (const [id] of pendingTimers) pendingTimers.delete(id);

    const keys = store.writes.filter(w =>
      w.op === 'setItem' || w.op === 'removeItem' || w.op === 'prop-set' || w.op === 'clear'
      || w.op === 'idb-open' || w.op === 'idb-put' || w.op === 'createWritable'
      || w.op === 'getDirectoryHandle' || w.op === 'getFileHandle' || w.op === 'fs'
    ).map(w => w.key);

    return {
      writes: store.writes.slice(),
      keys,
      handlersRun,
      handlersFailed,
      handlerTotal: allHandlers.length,
      handlerErrors: bag.handlerErrors.slice(),
      directCalls,
      loadThrow: bag.loadThrow.slice(),
      directErrors: bag.directErrors || [],
      sspIsMain: typeof sandbox.sspIsMainWindow === 'function' ? sandbox.sspIsMainWindow() : null,
      hasSaveKeyMap: typeof sandbox.saveKeyMap === 'function',
      hasSaveItemLS: typeof sandbox.saveItemLS === 'function',
    };
  })();
}

function swAssertCleanHandlers(label, result) {
  const failAllow = new Set(SW_RUNTIME_ALLOW_HANDLER_FAIL.map(x => x.id + '|' + x.prop));
  const unexpectedFails = (result.handlerErrors || []).filter(e => !failAllow.has(e.id + '|' + e.prop));
  const loadAllow = new Set(SW_RUNTIME_ALLOW_LOAD_THROW.map(x => x.script + '|' + x.message));
  const unexpectedLoad = (result.loadThrow || []).filter(t => !loadAllow.has(t.script + '|' + t.message));

  if (SW_RUNTIME_ALLOW_HANDLER_FAIL.length === 0) {
    assert.equal(result.handlersFailed, 0,
      label + ' handlersFailed must be 0; errors=' + JSON.stringify(result.handlerErrors));
  } else {
    assert.equal(unexpectedFails.length, 0,
      label + ' unexpected handler failures: ' + JSON.stringify(unexpectedFails));
  }
  if (SW_RUNTIME_ALLOW_LOAD_THROW.length === 0) {
    assert.deepEqual(result.loadThrow, [],
      label + ' loadThrow must be empty; got ' + JSON.stringify(result.loadThrow));
  } else {
    assert.equal(unexpectedLoad.length, 0,
      label + ' unexpected loadThrow: ' + JSON.stringify(unexpectedLoad));
  }
}

function swInjectRuntimeFixture(html, code) {
  const tag = '<script>\n' + code + '\n</script>';
  const body = html.lastIndexOf('</body>');
  if (body !== -1) return html.slice(0, body) + tag + html.slice(body);
  return html + tag;
}

function swInjectAfterSaveMetaIDB(html, code) {
  const start = html.indexOf('async function saveMetaIDB');
  assert.ok(start !== -1);
  const enc = swEnclosingFn(html, start + 10);
  assert.ok(enc);
  return html.slice(0, enc.end) + code + html.slice(enc.end);
}

function swUnguardScreenshotFns(html0) {
  let html = html0;
  html = html.replace(
    /async function getScreenshotDirHandle\(\) \{\s*if \(!sspIsMainWindow\(\)\) return null;/,
    'async function getScreenshotDirHandle() {'
  );
  html = html.replace(
    /async function saveScreenshotFile\(name, blob\) \{\s*if \(!sspIsMainWindow\(\)\) return false;/,
    'async function saveScreenshotFile(name, blob) {'
  );
  assert.doesNotMatch(
    html.slice(html.indexOf('async function getScreenshotDirHandle'), html.indexOf('async function getScreenshotDirHandle') + 120),
    /sspIsMainWindow/
  );
  assert.doesNotMatch(
    html.slice(html.indexOf('async function saveScreenshotFile'), html.indexOf('async function saveScreenshotFile') + 120),
    /sspIsMainWindow/
  );
  return html;
}

function swInjectFiupdLateWrite(html0) {
  const needle = "g('fiupd').onchange = function() {\n  if (!this.files[0]) return;\n";
  assert.ok(html0.includes(needle), 'fiupd onchange shape not found');
  return html0.replace(
    needle,
    needle + "  localStorage.setItem('fixture_fiupd_late', 'v');\n"
  );
}

test('runtime: second window records no persisted writes; main records expected keys', async () => {
  const html = swNoWriteHtml();
  swSpanCache.clear();
  swBlankCacheByStr.clear();

  const child = await swRuntimeRun(html, 'playlist');
  console.log('SW_RUNTIME playlist handlersRun=%d handlersFailed=%d loadThrow=%s',
    child.handlersRun, child.handlersFailed, JSON.stringify(child.loadThrow));
  assert.ok(child.hasSaveKeyMap, 'saveKeyMap must exist after script load');
  assert.ok(child.hasSaveItemLS, 'saveItemLS must exist after script load');
  assert.equal(child.sspIsMain, false);
  assert.ok(child.handlersRun >= SW_RUNTIME_HANDLER_FLOOR,
    `too few handlers ran as playlist (${child.handlersRun} < ${SW_RUNTIME_HANDLER_FLOOR}); stub gaps may be hiding writes`);
  swAssertCleanHandlers('playlist', child);
  assert.deepEqual(
    child.writes,
    [],
    'second window wrote: ' + JSON.stringify(child.writes.slice(0, 20))
  );

  const main = await swRuntimeRun(html, 'main');
  console.log('SW_RUNTIME main handlersRun=%d handlersFailed=%d loadThrow=%s',
    main.handlersRun, main.handlersFailed, JSON.stringify(main.loadThrow));
  assert.equal(main.sspIsMain, true);
  assert.ok(main.handlersRun >= SW_RUNTIME_HANDLER_FLOOR,
    `too few handlers ran as main (${main.handlersRun} < ${SW_RUNTIME_HANDLER_FLOOR})`);
  swAssertCleanHandlers('main', main);
  const mainKeys = [...new Set(main.writes.filter(w => w.op === 'setItem' || w.op === 'removeItem').map(w => w.key))].sort();
  for (const key of ['ssp_keymap', 'ssp_video_skip_sec', 'ssp_image_updates', 'sspSoundtrackV1']) {
    assert.ok(mainKeys.includes(key) || main.writes.some(w => w.key === key), 'main should record ' + key + '; got ' + mainKeys.join(','));
  }
  assert.ok(
    main.writes.some(w => w.key === 'ssp_autosave' || w.key === 'ssp_default_dur' || String(w.key).startsWith('ssp|')),
    'main should record session/default-dur/item keys'
  );
  assert.ok(
    main.writes.some(w => w.op === 'idb-open' && w.key === 'SSP_v1'),
    'main control must record IDB SSP_v1 open; writes=' + JSON.stringify(main.writes.filter(w => String(w.op).startsWith('idb')).slice(0, 10))
  );
  assert.ok(
    main.writes.some(w => w.op === 'idb-put' && w.key === 'SSP_v1'),
    'main control must record IDB SSP_v1 put; writes=' + JSON.stringify(main.writes.filter(w => String(w.op).startsWith('idb')).slice(0, 10))
  );
  // createWritable path exercised on main via saveScreenshotFile + wired pickers
  assert.ok(
    main.writes.some(w => w.op === 'createWritable'),
    'main should record createWritable via saveScreenshotFile; ops=' + main.writes.map(w => w.op).filter((v, i, a) => a.indexOf(v) === i).join(',')
  );

  globalThis.__swRuntimeReport = {
    childHandlersRun: child.handlersRun,
    childHandlersFailed: child.handlersFailed,
    childLoadThrow: child.loadThrow,
    mainHandlersRun: main.handlersRun,
    mainHandlersFailed: main.handlersFailed,
    mainLoadThrow: main.loadThrow,
    mainKeys,
    childWrites: child.writes.length,
    handlerFloor: SW_RUNTIME_HANDLER_FLOOR,
    allowHandlerFail: SW_RUNTIME_ALLOW_HANDLER_FAIL,
    allowLoadThrow: SW_RUNTIME_ALLOW_LOAD_THROW,
  };
});

test('runtime fixtures: hoisted helper, i++ / 2, fiupd late-write, key write, unguarded screenshot', async () => {
  const html0 = swNoWriteHtml();

  const hoistedSafe = swInjectRuntimeFixture(html0, `
document.addEventListener('change', onSkip);
if (!sspIsMainWindow()) { /* register already happened */ }
function onSkip(){ localStorage.setItem('fixture_hoisted', 'v'); }
`);
  const r1 = await swRuntimeRun(hoistedSafe, 'playlist');
  assert.ok(
    r1.writes.some(w => w.key === 'fixture_hoisted'),
    'hoisted helper fixture must be caught at runtime; writes=' + JSON.stringify(r1.writes)
  );

  const divslash = swInjectRuntimeFixture(html0, `
document.addEventListener('change', () => { let i = 0; i++ / 2; localStorage.setItem('fixture_divslash', 'v'); });
`);
  const r2 = await swRuntimeRun(divslash, 'playlist');
  assert.ok(
    r2.writes.some(w => w.key === 'fixture_divslash'),
    'i++ / 2 fixture must be caught at runtime; writes=' + JSON.stringify(r2.writes)
  );

  // fiupd late-write: a write after this.files[0] must be seen when onchange fires.
  const fiupdHtml = swInjectFiupdLateWrite(html0);
  const r3 = await swRuntimeRun(fiupdHtml, 'playlist');
  assert.ok(
    r3.writes.some(w => w.key === 'fixture_fiupd_late'),
    'fiupd late-write fixture must be caught; writes=' + JSON.stringify(r3.writes.slice(0, 20))
  );

  // Key-specific write: keydown listener must fire for keymap keys.
  const keyHtml = swInjectRuntimeFixture(html0, `
document.addEventListener('keydown', function onFixtureKey(e) {
  if (e.key === 'ArrowRight') localStorage.setItem('fixture_key_arrowright', 'v');
});
`);
  const r4 = await swRuntimeRun(keyHtml, 'playlist');
  assert.ok(
    r4.writes.some(w => w.key === 'fixture_key_arrowright'),
    'key-specific fixture must be caught; writes=' + JSON.stringify(r4.writes.slice(0, 20))
  );

  // Unguarded saveScreenshotFile + getScreenshotDirHandle must record FS writes as playlist.
  const shotHtml = swUnguardScreenshotFns(html0);
  const r5 = await swRuntimeRun(shotHtml, 'playlist');
  assert.ok(
    r5.writes.some(w => w.op === 'createWritable' || w.op === 'getFileHandle' || w.op === 'getDirectoryHandle'),
    'unguarded screenshot fixture must record FS writes; writes=' + JSON.stringify(r5.writes.slice(0, 20))
  );
});

test('runtime mutation: removing a guard makes the second window record a write; main still writes', async () => {
  const html0 = swNoWriteHtml();
  const start = html0.indexOf('function saveKeyMap()');
  assert.ok(start !== -1);
  const guardedSnippet = html0.slice(start, start + 320);
  assert.match(guardedSnippet, /if \(sspIsMainWindow\(\)\)/);
  const html = html0.slice(0, start) + html0.slice(start).replace(
    /function saveKeyMap\(\) \{\s*\/\/[^\n]*\n\s*if \(sspIsMainWindow\(\)\) \{\s*try \{ localStorage\.setItem\(KEYMAP_LS, JSON\.stringify\(keyMap\)\); \} catch \(_\) \{\}\s*\}\s*if \(typeof refreshMoreToolsTooltip === 'function'\) refreshMoreToolsTooltip\(\);\s*\}/,
    `function saveKeyMap() {
  try { localStorage.setItem(KEYMAP_LS, JSON.stringify(keyMap)); } catch (_) {}
  if (typeof refreshMoreToolsTooltip === 'function') refreshMoreToolsTooltip();
}`,
    1
  );
  assert.doesNotMatch(html.slice(start, start + 220), /if \(sspIsMainWindow\(\)\)/);

  const child = await swRuntimeRun(html, 'playlist');
  assert.ok(
    child.writes.some(w => w.key === 'ssp_keymap'),
    'unguarded saveKeyMap must write as playlist; writes=' + JSON.stringify(child.writes.slice(0, 15))
  );

  const main = await swRuntimeRun(html0, 'main');
  assert.ok(main.writes.some(w => w.key === 'ssp_keymap'), 'main control must still record ssp_keymap');
  assert.ok(main.handlersRun >= SW_RUNTIME_HANDLER_FLOOR, 'main control handler floor');
  swAssertCleanHandlers('main-mutation-control', main);
});



test('main writes saved settings; the second window does not (KEYMAP, default dur, transition, video skip, image updates, autosave, item keys)', () => {
  const html = swNoWriteHtml();
  const isMainSrc = swIsMainSrc(html);

  const run = (isChild, src, invoke) => {
    const writes = [];
    const sb = {
      SSP_IS_PLAYLIST_WINDOW: isChild,
      refreshWindowRoleFromTauri() {},
      videoSkipSec: 5,
      clampVideoSkipSec: (s) => Number(s) || 5,
      VIDEO_SKIP_LS: 'ssp_video_skip_sec',
      sharedImageUpdates: null,
      normalizeImageUpdatesSource: (d) => d,
      keyMap: { next: 'ArrowRight' },
      KEYMAP_LS: 'ssp_keymap',
      refreshMoreToolsTooltip() {},
      sessionLoaded: true,
      sessionDirty: true,
      autoSaveTimer: null,
      ensureItemId: (it) => { it.id = it.id || 'id1'; },
      lsKey: (it) => 'ssp|' + (typeof it === 'string' ? it : it.id),
      g: (id) => {
        if (id === 'dsel') return { value: '8000' };
        if (id === 'vskip') return { value: '5' };
        return null;
      },
      transitionType: 'fade',
      tmr: null,
      ptmr: null,
      cur: 0,
      playing: false,
      isV: () => false,
      startKB() {},
      startProg() {},
      schedNext() {},
      clearInterval() {},
      localStorage: {
        setItem: (k, v) => writes.push(['set', k]),
        removeItem: (k) => writes.push(['rm', k]),
        getItem: () => null,
      },
      clearTimeout() {},
      getPlaylistSnapshot: () => ({ items: [{ id: 'a' }], cur: 0 }),
      notifyPlaylistSync() {},
      getMediaItems: () => [],
      window: { __sspCastActive: false },
      SlideXCore: null,
    };
    sb.window = sb;
    // Use the real sspIsMainWindow from the page (refreshes role first).
    vm.runInNewContext(isMainSrc + src + '\n' + invoke, sb);
    return writes;
  };

  // saveKeyMap / KEYMAP_LS
  {
    const src = swSlice(html, 'function saveKeyMap() {', '\nloadKeyMap();');
    assert.match(src, /sspIsMainWindow\(\)/);
    assert.deepEqual(run(false, src, 'saveKeyMap();'), [['set', 'ssp_keymap']]);
    assert.deepEqual(run(true, src, 'saveKeyMap();'), []);
  }

  // persistVideoSkipSec / VIDEO_SKIP_LS
  {
    const src = swSlice(html, 'function persistVideoSkipSec(sec) {', '\nlet videoNavLast');
    assert.match(src, /sspIsMainWindow\(\)/);
    assert.deepEqual(run(false, src, 'persistVideoSkipSec(7);').filter(w => w[0] === 'set'), [['set', 'ssp_video_skip_sec']]);
    assert.deepEqual(run(true, src, 'persistVideoSkipSec(7);').filter(w => w[0] === 'set'), []);
  }

  // persistImageUpdatesSource / ssp_image_updates
  {
    const src = swSlice(html, 'function persistImageUpdatesSource(data) {', '\nfunction applySharedImageUpdates');
    assert.match(src, /sspIsMainWindow\(\)/);
    assert.deepEqual(run(false, src, 'persistImageUpdatesSource({v:1});'), [['set', 'ssp_image_updates']]);
    assert.deepEqual(run(true, src, 'persistImageUpdatesSource({v:1});'), []);
  }

  // forgetEmptiedSession / ssp_autosave remove
  {
    const src = swSlice(html, 'function forgetEmptiedSession() {', '\n/* ── Playlist undo');
    assert.match(src, /sspIsMainWindow\(\)/);
    assert.deepEqual(run(false, src, 'forgetEmptiedSession();'), [['rm', 'ssp_autosave']]);
    assert.deepEqual(run(true, src, 'forgetEmptiedSession();'), []);
  }

  // saveSessionBeforeExit / ssp_default_dur + ssp_autosave set
  {
    const src = swSlice(html, 'function saveSessionBeforeExit(ack) {', '\nfunction autoSave()');
    assert.match(src, /if \(!sspIsMainWindow\(\)\) return;/);
    const main = run(false, src, 'saveSessionBeforeExit(null);');
    assert.ok(main.some(w => w[0] === 'set' && w[1] === 'ssp_default_dur'), 'main sets default dur');
    assert.ok(main.some(w => w[0] === 'set' && w[1] === 'ssp_autosave'), 'main sets autosave');
    assert.deepEqual(run(true, src, 'saveSessionBeforeExit(null);'), []);
  }

  // dsel.onchange / ssp_default_dur (second place)
  {
    const src = swSlice(html, "g('dsel').onchange = () => {", '\n(function initDefaultImageDuration');
    assert.match(src, /sspIsMainWindow\(\)/);
    const body = src.replace(/^g\('dsel'\)\.onchange = /, 'const __dsel = ').replace(/;\s*$/, '');
    assert.deepEqual(
      run(false, body + '\n', '__dsel();').filter(w => w[1] === 'ssp_default_dur'),
      [['set', 'ssp_default_dur']]
    );
    assert.deepEqual(
      run(true, body + '\n', '__dsel();').filter(w => w[1] === 'ssp_default_dur'),
      []
    );
  }

  // tsel.onchange / ssp_transition
  {
    const src = swSlice(html, "g('tsel').onchange = function() {", '\n(function initVideoSkipControl');
    assert.match(src, /sspIsMainWindow\(\)/);
    const body = src.replace(/^g\('tsel'\)\.onchange = /, 'const __tsel = ').replace(/;\s*$/, '');
    assert.deepEqual(
      run(false, body + '\n', '__tsel.call({ value: "cut" });').filter(w => w[1] === 'ssp_transition'),
      [['set', 'ssp_transition']]
    );
    assert.deepEqual(
      run(true, body + '\n', '__tsel.call({ value: "cut" });').filter(w => w[1] === 'ssp_transition'),
      []
    );
  }

  // removePlaylistFiles item-key removals
  {
    const src = swSlice(html, 'function removePlaylistFiles(files, clearLS, byPath) {', '\nasync function otherPlaylistNames');
    assert.match(src, /clearLS && sspIsMainWindow\(\)/);
    const harness = `
      ${src}
      window.SlideXCore = {
        removePlaylistMatches: () => ({
          removed: true,
          matched: [{ id: 'a', name: 'a.jpg' }],
          items: [],
          cur: 0
        })
      };
      items = [{ id: 'a', name: 'a.jpg', type: 'image' }];
      cur = 0;
      selectedItems = { clear() {} };
      getMediaItems = () => [];
      forgetEmptiedSession = () => {};
      clearPlaylistUndo = () => {};
      recordPlaylistEdit = () => {};
      emptyPlaylistKeepUndo = () => {};
      rebuildSlides = () => {};
      autoSave = () => {};
      g = () => ({ click() {} });
    `;
    const main = run(false, harness, 'removePlaylistFiles(["a.jpg"], true, false);');
    assert.ok(main.some(w => w[0] === 'rm' && w[1] === 'ssp|a'), 'main removes item key by id');
    assert.ok(main.some(w => w[0] === 'rm' && w[1] === 'ssp|a.jpg'), 'main removes item key by name');
    assert.deepEqual(run(true, harness, 'removePlaylistFiles(["a.jpg"], true, false);'), []);
  }

  // saveItemLS
  {
    const src = swSlice(html, 'function saveItemLS(item) {', '\nfunction applyImageUpdates');
    assert.match(src, /^function saveItemLS\(item\) \{\n\s*\/\/[^\n]*\n\s*if \(!sspIsMainWindow\(\)\) return;/);
    assert.deepEqual(run(false, src, 'saveItemLS({ id: "x", customDur: 1 });'), [['set', 'ssp|x']]);
    assert.deepEqual(run(true, src, 'saveItemLS({ id: "x", customDur: 1 });'), []);
  }

  // saveMetaIDB / saveScreenshotFile guards
  {
    assert.match(html, /async function saveMetaIDB\([^)]*\) \{\n\s*if \(!sspIsMainWindow\(\)\) return;/);
    assert.match(html, /async function saveScreenshotFile\([^)]*\) \{\n\s*if \(!sspIsMainWindow\(\)\) return false;/);
  }
});

test('removing the sspIsMainWindow guard from a saved-settings write makes the behaviour test fail', () => {
  const html = swNoWriteHtml();
  const isMainSrc = swIsMainSrc(html);
  let src = swSlice(html, 'function saveKeyMap() {', '\nloadKeyMap();');
  src = src.replace(/\n\s*\/\/[^\n]*\n\s*if \(sspIsMainWindow\(\)\) \{\n\s*try \{ localStorage\.setItem\(KEYMAP_LS, JSON\.stringify\(keyMap\)\); \} catch \(_\) \{\}\n\s*\}/,
    '\n  try { localStorage.setItem(KEYMAP_LS, JSON.stringify(keyMap)); } catch (_) {}');
  assert.doesNotMatch(src, /sspIsMainWindow/);
  const writes = [];
  const sb = {
    SSP_IS_PLAYLIST_WINDOW: true,
    refreshWindowRoleFromTauri() {},
    keyMap: { next: 'ArrowRight' },
    KEYMAP_LS: 'ssp_keymap',
    refreshMoreToolsTooltip() {},
    localStorage: { setItem: (k) => writes.push(k) },
  };
  vm.runInNewContext(isMainSrc + src + '\nsaveKeyMap();', sb);
  assert.deepEqual(writes, ['ssp_keymap'], 'without the guard the second window would write');
});

// ---- 0.2.0 undock hardening (#55 follow-ups) ----

function undockHtml() {
  return fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
}
function sliceFrom(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start !== -1, 'found ' + startMarker);
  const end = src.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, 'found end ' + endMarker);
  return src.slice(start, end);
}

test('saveItemLS never writes localStorage in the second window, including after the role late-binds', () => {
  const html = undockHtml();
  const isMainSrc = sliceFrom(html, 'function sspIsMainWindow()', '\n}\n') + '\n}\n';
  const saveSrc = sliceFrom(html, 'function saveItemLS(item) {', '\nfunction applyImageUpdates');
  assert.match(saveSrc, /^function saveItemLS\(item\) \{\n\s*\/\/[^\n]*\n\s*if \(!sspIsMainWindow\(\)\) return;/, 'the guard is the first statement');
  assert.match(isMainSrc, /^function sspIsMainWindow\(\) \{\n\s*try \{ refreshWindowRoleFromTauri\(\); \} catch \(_\) \{\}\n\s*return !SSP_IS_PLAYLIST_WINDOW;/, 'role is refreshed first');
  // tauriLabel: what refreshWindowRoleFromTauri would find (null = not bound yet).
  const run = (isChild, tauriLabel, flipLater) => {
    const writes = [];
    const sb = {
      SSP_IS_PLAYLIST_WINDOW: isChild,
      refreshWindowRoleFromTauri() {
        if (sb.tauriLabel === 'playlist' || /^playlist-[2-9]$/.test(sb.tauriLabel || '')) sb.SSP_IS_PLAYLIST_WINDOW = true;
        return sb.SSP_IS_PLAYLIST_WINDOW;
      },
      tauriLabel,
      ensureItemId: (it) => { it.id = it.id || 'id1'; },
      lsKey: (it) => 'ssp_item_' + it.id,
      localStorage: { setItem: (k, v) => writes.push(k), removeItem: () => {} },
    };
    vm.runInNewContext(isMainSrc + saveSrc, sb);
    if (flipLater) sb.SSP_IS_PLAYLIST_WINDOW = true;
    vm.runInNewContext('saveItemLS({ id: "a", customDur: 6000 });', sb);
    return writes;
  };
  assert.deepEqual(run(false, 'main', false), ['ssp_item_a'], 'main still saves');
  assert.deepEqual(run(true, null, false), [], 'second window writes nothing');
  assert.deepEqual(run(false, null, true), [], 'the guard reads the role live');
  assert.deepEqual(run(false, 'playlist-2', false), [], 'the role late-binds from the Tauri label before the first write');
});

test('the soundtrack save() is guarded to the main window, not only hidden by CSS', () => {
  const html = undockHtml();
  const isMainSrc = sliceFrom(html, 'function sspIsMainWindow()', '\n}\n') + '\n}\n';
  const block = html.slice(html.indexOf("var LS_KEY = 'sspSoundtrackV1';"));
  const saveSrc = sliceFrom(block, '  function save() {', '\n  function toast(');
  assert.match(saveSrc, /sspIsMainWindow\(\)/);
  const run = (isChild) => {
    const writes = [];
    const sb = {
      SSP_IS_PLAYLIST_WINDOW: isChild,
      refreshWindowRoleFromTauri: () => {},
      isMain: !isChild,
      LS_KEY: 'sspSoundtrackV1',
      q: { tracks: [] },
      C: { serializeAudioQueue: () => '{}' },
      sspIsTauri: () => true,
      localStorage: { setItem: (k) => writes.push(k) },
    };
    vm.runInNewContext(isMainSrc + saveSrc + '\nsave();', sb);
    return writes;
  };
  assert.deepEqual(run(false), ['sspSoundtrackV1']);
  assert.deepEqual(run(true), [], 'the second window never writes the soundtrack');
});

test('a reopen after a slow destroy rebuilds the Media Manager instead of focusing the dying window', () => {
  const lib = fs.readFileSync(new URL('./src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const sw = fs.readFileSync(new URL('./src-tauri/src/second_window.rs', import.meta.url), 'utf8');
  assert.match(lib, /^mod second_window;$/m);
  assert.match(lib, /\.manage\(SecondWindowState::default\(\)\)/);
  // No command looks the window up by the fixed label any more: the slot decides.
  assert.doesNotMatch(lib, /get_webview_window\("playlist"\)/);
  const open = sliceFrom(lib, 'async fn open_playlist_window', 'fn close_playlist_window');
  assert.match(open, /slot\.on_open\(/);
  assert.match(open, /OpenAction::Build\(label\)[\s\S]*build_playlist_window\(&handle, &built\)/);
  assert.match(open, /async fn open_playlist_window\(app: AppHandle, window: tauri::WebviewWindow\) -> Result<String, String>/);
  assert.match(open, /second_window::require_main\(window\.label\(\), "open"\)\?/, 'main only (logic unit-tested in second_window.rs)');
  assert.match(open, /Ok\(label\)[\s\S]*Ok\(label\)/, 'returns the label it focused or built');
  const close = sliceFrom(lib, 'fn close_playlist_window', 'fn focus_playlist_window');
  // The close flow (caller check, emit, destroy) is second_window::handle_close, tested in Rust with a fake host.
  assert.match(close, /window: tauri::WebviewWindow/);
  assert.match(close, /second_window::handle_close\(&state, window\.label\(\), &TauriWindowHost\(&app\)\)/);
  assert.match(sw, /fn close_flow_emits_and_destroys_from_the_right_callers/);
  const focus = sliceFrom(lib, 'fn focus_playlist_window', '\n}\n');
  assert.match(focus, /second_window::require_main\(window\.label\(\), "focus"\)\?/, 'main only');
  assert.match(focus, /slot\.focus_target\(/);
  assert.match(focus, /FocusTarget::Pending => Ok\(\(\)\)/, 'a pending build is open: main does not re-dock');
  assert.match(sw, /fn a_pending_build_counts_as_open_for_focus_and_reopen/);
  assert.match(sw, /fn callers_are_main_a_media_manager_label_or_refused/);
  assert.doesNotMatch(lib, /fn require_main_caller/, 'one caller check, in the pure module');
  const build = sliceFrom(lib, 'fn build_playlist_window', '\n}\n');
  assert.match(build, /slot\.on_built\(label, true\)[\s\S]{0,200}if !keep \{\s*let _ = w\.destroy\(\);/, 'a stray window from a dock race is destroyed');
  assert.match(build, /Err\(e\) => \{[\s\S]{0,200}slot\.on_built\(label, false\)/, 'a failed build is no longer pending');
  assert.match(lib, /slot\.on_destroyed\(window\.label\(\)\)[\s\S]{0,300}if report/);
  assert.match(lib, /poisoned lock[\s\S]{0,700}\.map\(\|mut slot\| slot\.on_destroyed\(window\.label\(\)\)\)\s*\.unwrap_or\(true\)/, 'the poisoned-lock fallback is explained');
  assert.match(sw, /fn a_late_close_from_the_closing_window_leaves_playlist_2_open/);
  assert.match(sw, /fn labels_are_capped_at_playlist_9/);
  assert.match(sw, /fn failed_builds_leave_no_phantom_closing_labels/);
  assert.doesNotMatch(sw, /^use tauri|tauri::/m, 'the slot stays pure so it can be tested without a Tauri build');
  // Capabilities list the exact labels, no wildcard, and they match second_window::LABELS.
  const caps = JSON.parse(fs.readFileSync(new URL('./src-tauri/capabilities/default.json', import.meta.url), 'utf8'));
  const labels = [...sw.match(/pub const LABELS: \[&str; 9\] = \[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(labels, ['playlist', ...[2, 3, 4, 5, 6, 7, 8, 9].map(n => 'playlist-' + n)]);
  assert.deepEqual(caps.windows, ['main', ...labels]);
  assert.ok(!caps.windows.some(w => w.includes('*')), 'no wildcard window rule');
  // The Media Manager windows cannot create windows outside the Rust bookkeeping.
  assert.ok(!caps.permissions.includes('core:webview:allow-create-webview-window'));
  assert.ok(!caps.permissions.some(p => typeof p === 'string' && /create-webview/.test(p)));
  // ...and no page code needs it: nothing constructs a WebviewWindow or calls a create command.
  for (const f of ['./SlideShowPro.html', './slidex-core.js', './index.html']) {
    const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /new\s+(WW\.)?WebviewWindow\b|plugin:webview\|create|create_webview/, f);
  }
  const html = undockHtml();
  assert.match(html, /\/\^playlist\(-\[2-9\]\)\?\$\/\.test\(cur\.label/);
  // Main keeps the label Rust returned and gives it to the hub; the child sends its own.
  const undock = sliceFrom(html, 'async function undockPlaylistWindow', 'function swRedockMain');
  assert.match(undock, /label = await tauriInvoke\('open_playlist_window'\);/);
  assert.match(undock, /swHub\.open\(label\)/);
  assert.match(html, /SlideXCore\.createSwChild\(\{ send: swEmit, from: swOwnLabel\(\) \}\)/);
  // Main still waits up to 2 s for sw://closed before it reopens.
  assert.match(undock, /await swWaitChildClosed\(2000\)/);
});

test('second_window.rs unit tests pass (rustc --test; fails in CI, skips locally, when rustc is missing)', async (t) => {
  const { spawnSync } = await import('node:child_process');
  const os = await import('node:os');
  const path = await import('node:path');
  if (spawnSync('rustc', ['--version']).status !== 0) {
    // In CI these tests must run, so a missing rustc is a failure, not a skip.
    if (process.env.CI === 'true') assert.fail('rustc is required in CI to run second_window.rs tests');
    t.skip('rustc not installed');
    return;
  }
  const src = new URL('./src-tauri/src/second_window.rs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sw-')), process.platform === 'win32' ? 'sw.exe' : 'sw');
  const build = spawnSync('rustc', ['--edition', '2021', '--test', src, '-o', out], { encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const run = spawnSync(out, [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /test result: ok\. 12 passed; 0 failed/);
});

test('swApplyIntent: per-op table for every allowed intent, plus unknown ops and bad payloads', () => {
  const html = undockHtml();
  const helpers = sliceFrom(html, 'function swMediaIds()', '\n\n/** Main: the state the second window renders. */');
  const applySrc = sliceFrom(html, 'function swApplyIntent(intent) {', '\nfunction swEnsureHub()');
  const core = fs.readFileSync(new URL('./slidex-core.js', import.meta.url), 'utf8');
  const normSrc = sliceFrom(core, 'function swNormalizeIntent(msg) {', '\n  /*');
  const opsIn = (src) => new Set([...src.matchAll(/case '([A-Za-z]+)':/g)].map(m => m[1]));
  const allowed = opsIn(normSrc);
  assert.deepEqual([...opsIn(applySrc)].sort(), [...allowed].sort(), 'main handles exactly the allowed ops');

  function makeMain(over = {}) {
    const calls = [];
    const spy = (name) => (...a) => { calls.push([name, ...a]); };
    const buttons = {
      plshuffle: { hidden: false, disabled: false, click: () => calls.push(['click', 'plshuffle']) },
      plsave: { hidden: true, disabled: false, click: () => calls.push(['click', 'plsave']) },
    };
    const sb = {
      SlideXCore: C,
      items: [
        { id: 'a', type: 'image', name: 'a.jpg' },
        { id: 'b', type: 'image', name: 'b.jpg' },
        { id: 'f', type: 'folder', name: 'Trip', open: true },
        { id: 'v', type: 'video', name: 'v.mp4' },
        { id: 'c', type: 'image', name: 'c.jpg' },
      ],
      selectedItems: new Set([1]),
      lastClickedMI: 1,
      cur: 1,
      g: (id) => buttons[id] || null,
      goTo: spy('goTo'),
      togglePlay: spy('togglePlay'),
      updSelBadge: spy('updSelBadge'),
      renderPlaylist: spy('renderPlaylist'),
      buildPlRows: spy('buildPlRows'),
      playlistChromeOpen: () => false,
      autoSave: spy('autoSave'),
      schedAutoSave: spy('schedAutoSave'),
      saveItemLS: (it) => calls.push(['saveItemLS', it.id]),
      applyKBNow: spy('applyKBNow'),
      dockPlaylistWindow: spy('dockPlaylistWindow'),
      removeItem: (idx, clearLS, batch) => { calls.push(['removeItem', sb.items[idx].id]); if (batch === true) calls.push(['removeItemBatch']); sb.items.splice(idx, 1); },
      applyReorderResult: (r) => { calls.push(['applyReorderResult']); sb.items = r.items; },
      getMediaItems: () => sb.items.filter(it => it.type !== 'folder'),
      recordPlaylistEdit: spy('recordPlaylistEdit'),
      toastPlaylistEdit: spy('toastPlaylistEdit'),
      rebuildSlides: spy('rebuildSlides'),
      emptyPlaylistKeepUndo: spy('emptyPlaylistKeepUndo'),
      playlistUndoPending: () => true,
      undoPlaylistEdit: (redo) => { calls.push(['undoPlaylistEdit', redo]); return true; },
      ...over,
    };
    vm.runInNewContext(helpers + '\n' + applySrc, sb);
    const sent = [];
    const hub = C.createSwHub({ send: (ev, p) => sent.push(ev), snapshot: () => ({ n: sb.items.length }), apply: (i) => sb.swApplyIntent(i) });
    hub.open('playlist');
    return { sb, calls, hub, sent };
  }
  const ids = (sb) => Array.from(sb.items, it => it.id);
  const named = (calls, name) => calls.filter(c => c[0] === name).map(c => c.slice(1));

  // [label, message, expected { ok, reason }, check(state)]
  const rows = [
    ['goTo', { op: 'goTo', id: 'c' }, true, ({ sb, calls }) => {
      assert.deepEqual(named(calls, 'goTo'), [[3, 'user']]);
      assert.equal(sb.selectedItems.size, 1, 'selection kept without clearSelection');
    }],
    ['goTo clearSelection', { op: 'goTo', id: 'b', clearSelection: true }, true, ({ sb, calls }) => {
      assert.equal(sb.selectedItems.size, 0);
      assert.equal(sb.lastClickedMI, 1);
      assert.deepEqual(named(calls, 'goTo'), [[1, 'user']]);
    }],
    ['goTo folder id', { op: 'goTo', id: 'f' }, 'refused', ({ calls }) => assert.equal(named(calls, 'goTo').length, 0)],
    ['goTo unknown id', { op: 'goTo', id: 'zz' }, 'refused'],
    ['goTo numeric id', { op: 'goTo', id: 3 }, 'invalid'],
    ['select', { op: 'select', ids: ['a', 'c'], lastId: 'c' }, true, ({ sb }) => {
      assert.deepEqual([...sb.selectedItems].sort(), [0, 3]);
      assert.equal(sb.lastClickedMI, 3);
    }],
    ['select none', { op: 'select', ids: [], lastId: null }, true, ({ sb }) => {
      assert.equal(sb.selectedItems.size, 0);
      assert.equal(sb.lastClickedMI, -1);
    }],
    ['select ids not a list', { op: 'select', ids: 'a' }, 'invalid'],
    ['select bad lastId', { op: 'select', ids: ['a'], lastId: 7 }, 'invalid'],
    ['step +1', { op: 'step', dir: 1 }, true, ({ calls }) => assert.deepEqual(named(calls, 'goTo'), [[2, 'user']])],
    ['step -1', { op: 'step', dir: -1 }, true, ({ calls }) => assert.deepEqual(named(calls, 'goTo'), [[0, 'user']])],
    ['step 5', { op: 'step', dir: 5 }, 'invalid'],
    ['step "1"', { op: 'step', dir: '1' }, 'invalid'],
    ['togglePlay', { op: 'togglePlay' }, true, ({ calls }) => assert.equal(named(calls, 'togglePlay').length, 1)],
    ['reorder', { op: 'reorder', order: ['c', 'f', 'v', 'b', 'a'] }, true, ({ sb }) => {
      assert.deepEqual(ids(sb), ['c', 'f', 'v', 'b', 'a']);
      assert.deepEqual([...sb.selectedItems], [2], 'selection follows the item (b)');
    }],
    ['reorder partial', { op: 'reorder', order: ['a', 'b'] }, 'refused', ({ sb }) => assert.deepEqual(ids(sb), ['a', 'b', 'f', 'v', 'c'])],
    ['reorder duplicates', { op: 'reorder', order: ['a', 'a', 'f', 'v', 'c'] }, 'invalid'],
    ['reorder not a list', { op: 'reorder', order: 'abc' }, 'invalid'],
    ['remove', { op: 'remove', ids: ['b', 'f'] }, true, ({ sb, calls }) => {
      assert.deepEqual(ids(sb), ['a', 'v', 'c']);
      assert.deepEqual(named(calls, 'removeItem'), [['b']], 'folders are spliced, media go through removeItem');
      assert.equal(named(calls, 'autoSave').length, 1);
      // 0.1.20 (b, c): one undo step and one toast for the whole remove, folder row included.
      assert.deepEqual(named(calls, 'recordPlaylistEdit'), [['Remove']]);
      assert.deepEqual(named(calls, 'toastPlaylistEdit'), [['Remove']]);
      assert.equal(named(calls, 'removeItemBatch').length, 1, 'removeItem is told not to record or toast again');
      assert.ok(calls.findIndex(c => c[0] === 'recordPlaylistEdit') < calls.findIndex(c => c[0] === 'removeItem'), 'the step is recorded before anything is removed');
    }],
    ['remove several (b)', { op: 'remove', ids: ['a', 'b', 'v', 'c'] }, true, ({ sb, calls }) => {
      assert.deepEqual(ids(sb), ['f']);
      assert.equal(named(calls, 'removeItem').length, 4);
      assert.equal(named(calls, 'removeItemBatch').length, 4);
      assert.deepEqual(named(calls, 'recordPlaylistEdit'), [['Remove']], 'one undo step');
      assert.deepEqual(named(calls, 'toastPlaylistEdit'), [['Remove']], 'one toast');
      assert.equal(named(calls, 'emptyPlaylistKeepUndo').length, 1, 'the last media item gone: landing screen, history kept');
      assert.equal(named(calls, 'autoSave').length, 1);
    }],
    ['remove a folder row only (c)', { op: 'remove', ids: ['f'] }, true, ({ sb, calls }) => {
      assert.deepEqual(ids(sb), ['a', 'b', 'v', 'c']);
      assert.deepEqual(named(calls, 'recordPlaylistEdit'), [['Remove']], 'a folder-row remove records an undo step');
      assert.deepEqual(named(calls, 'toastPlaylistEdit'), [['Remove']]);
      assert.equal(named(calls, 'removeItem').length, 0);
      assert.equal(named(calls, 'emptyPlaylistKeepUndo').length, 0);
    }],
    ['remove unknown', { op: 'remove', ids: ['zz'] }, 'refused', ({ sb }) => assert.equal(sb.items.length, 5)],
    ['remove not a list', { op: 'remove', ids: 'b' }, 'invalid'],
    ['toggleFolder', { op: 'toggleFolder', id: 'f' }, true, ({ sb }) => assert.equal(sb.items[2].open, false)],
    ['toggleFolder on an image', { op: 'toggleFolder', id: 'a' }, 'refused'],
    ['renameFolder', { op: 'renameFolder', id: 'f', name: '  Beach  ' }, true, ({ sb }) => assert.equal(sb.items[2].name, 'Beach')],
    ['renameFolder on an image', { op: 'renameFolder', id: 'a', name: 'x' }, 'refused', ({ sb }) => assert.equal(sb.items[0].name, 'a.jpg')],
    ['renameFolder blank', { op: 'renameFolder', id: 'f', name: '   ' }, 'invalid'],
    ['renameFolder too long', { op: 'renameFolder', id: 'f', name: 'x'.repeat(201) }, 'invalid'],
    ['setDuration', { op: 'setDuration', id: 'a', ms: 6000 }, true, ({ sb, calls }) => {
      assert.equal(sb.items[0].customDur, 6000);
      assert.deepEqual(named(calls, 'saveItemLS'), [['a']]);
    }],
    ['setDuration on a video', { op: 'setDuration', id: 'v', ms: 6000 }, 'refused', ({ calls }) => assert.equal(named(calls, 'saveItemLS').length, 0)],
    ['setDuration odd ms', { op: 'setDuration', id: 'a', ms: 1234 }, 'invalid'],
    ['setKenBurns on current', { op: 'setKenBurns', id: 'b', preset: 3 }, true, ({ sb, calls }) => {
      assert.equal(sb.items[1].kbPreset, 3);
      assert.equal(named(calls, 'applyKBNow').length, 1, 'current slide updates now');
    }],
    ['setKenBurns auto', { op: 'setKenBurns', id: 'a', preset: 'auto' }, true, ({ sb, calls }) => {
      assert.equal(sb.items[0].kbPreset, undefined);
      assert.equal(named(calls, 'applyKBNow').length, 0, 'not the current slide');
    }],
    ['setKenBurns on a folder', { op: 'setKenBurns', id: 'f', preset: 2 }, 'refused'],
    ['setKenBurns 64', { op: 'setKenBurns', id: 'a', preset: 64 }, 'invalid'],
    ['setKenBurns 1.5', { op: 'setKenBurns', id: 'a', preset: 1.5 }, 'invalid'],
    ['tool', { op: 'tool', id: 'plshuffle' }, true, ({ calls }) => assert.deepEqual(named(calls, 'click'), [['plshuffle']])],
    ['tool hidden', { op: 'tool', id: 'plsave' }, 'refused', ({ calls }) => assert.equal(named(calls, 'click').length, 0)],
    ['tool missing button', { op: 'tool', id: 'pllocate' }, 'refused'],
    ['tool not allowed', { op: 'tool', id: 'bdel' }, 'invalid'],
    ['dock', { op: 'dock' }, true, ({ calls }) => assert.equal(named(calls, 'dockPlaylistWindow').length, 1)],
    // 0.1.20 (a): Ctrl+Z / Ctrl+Y from the second window run main's own history.
    ['undo', { op: 'undo' }, true, ({ calls }) => assert.deepEqual(named(calls, 'undoPlaylistEdit'), [[false]])],
    ['redo', { op: 'undo', redo: true }, true, ({ calls }) => assert.deepEqual(named(calls, 'undoPlaylistEdit'), [[true]])],
    ['undo redo not a strict boolean', { op: 'undo', redo: 'yes' }, true, ({ calls }) => assert.deepEqual(named(calls, 'undoPlaylistEdit'), [[false]])],
    // Unknown ops and non-intents never reach swApplyIntent.
    ['unknown op eval', { op: 'eval', code: 'x' }, 'invalid'],
    ['unknown op setItems', { op: 'setItems', items: [] }, 'invalid'],
    ['unknown op __proto__', { op: '__proto__' }, 'invalid'],
    ['unknown op constructor', { op: 'constructor' }, 'invalid'],
    ['no op', {}, 'invalid'],
    ['op not a string', { op: 1 }, 'invalid'],
  ];
  const covered = new Set();
  for (const [label, msg, expect, check] of rows) {
    const m = makeMain();
    const applied = [];
    const realApply = m.sb.swApplyIntent;
    m.sb.swApplyIntent = (i) => { applied.push(i.op); return realApply(i); };
    const res = m.hub.onIntent({ ...msg, origin: 'playlist', from: 'playlist' });
    if (expect === true) {
      assert.equal(res.ok, true, label);
      covered.add(msg.op);
    } else {
      assert.equal(res.ok, false, label);
      assert.equal(res.reason, expect, label);
    }
    if (expect === 'invalid') assert.deepEqual(applied, [], label + ': main state is never touched');
    assert.ok(m.sent.length >= 1, label + ': main answers with a snapshot');
    if (check) check(m);
  }
  assert.deepEqual([...covered].sort(), [...allowed].sort(), 'every allowed op has a passing row');

  // Nothing to undo: refused, and main's history is not touched.
  {
    const m = makeMain({ playlistUndoPending: () => false });
    assert.equal(m.hub.onIntent({ op: 'undo', origin: 'playlist', from: 'playlist' }).reason, 'refused');
    assert.equal(named(m.calls, 'undoPlaylistEdit').length, 0);
  }
  // Empty playlist: step and togglePlay are refused.
  for (const op of [{ op: 'step', dir: 1 }, { op: 'togglePlay' }]) {
    const m = makeMain({ items: [] });
    assert.deepEqual({ ...m.hub.onIntent({ ...op, origin: 'playlist', from: 'playlist' }) }, { ok: false, reason: 'refused', op: op.op });
    assert.equal(m.calls.length, 0);
  }
  // Non-objects and wrong origin.
  const m = makeMain();
  for (const bad of [null, undefined, 'goTo', 42, []]) assert.equal(m.hub.onIntent(bad).ok, false);
  assert.equal(m.hub.onIntent({ op: 'dock', from: 'playlist' }).reason, 'origin');
  assert.equal(m.hub.onIntent({ op: 'dock', origin: 'main' }).reason, 'origin');
  assert.equal(m.calls.length, 0);
  // Called directly, swApplyIntent still refuses an op it does not know.
  assert.equal(m.sb.swApplyIntent({ op: 'eval' }), false);
  // A throwing handler is reported as refused, not a crash.
  const t = makeMain({ goTo: () => { throw new Error('boom'); } });
  assert.equal(t.hub.onIntent({ op: 'goTo', id: 'a', origin: 'playlist', from: 'playlist' }).reason, 'refused');
});

test('the hub only listens to the window Rust built: other labels are refused as stale', () => {
  const sent = [];
  let applied = 0;
  const hub = C.createSwHub({ send: (ev, p) => sent.push([ev, p]), snapshot: () => ({ n: 1 }), apply: () => { applied += 1; return true; } });
  hub.open('playlist-2');
  assert.equal(hub.label, 'playlist-2');
  const before = sent.length;
  // The old window (still closing) and an unlabeled sender get nothing.
  for (const from of ['playlist', undefined, '', 'main', 'playlist-3']) {
    const res = hub.onIntent({ op: 'dock', origin: 'playlist', from });
    assert.deepEqual({ ...res }, { ok: false, reason: 'stale' }, String(from));
    assert.equal(hub.onHello({ origin: 'playlist', v: 0, from }), null, 'no snapshot for a stale hello');
  }
  assert.equal(applied, 0, 'main state untouched');
  assert.equal(sent.length, before, 'stale windows get no reply');
  // The live window works.
  assert.equal(hub.onIntent({ op: 'togglePlay', origin: 'playlist', from: 'playlist-2' }).ok, true);
  assert.ok(hub.onHello({ origin: 'playlist', v: 0, from: 'playlist-2' }));
  assert.equal(applied, 1);
  // Reopening under another label moves the hub with it.
  hub.close();
  hub.open('playlist-3');
  assert.equal(hub.onIntent({ op: 'togglePlay', origin: 'playlist', from: 'playlist-2' }).reason, 'stale');
  assert.equal(hub.onIntent({ op: 'togglePlay', origin: 'playlist', from: 'playlist-3' }).ok, true);
  // The child stamps its own label on hello and every intent.
  const out = [];
  const child = C.createSwChild({ send: (ev, p) => out.push(p), from: 'playlist-3', now: () => 1000 });
  assert.equal(child.hello().from, 'playlist-3');
  child.onSnapshot({ origin: 'main', v: 1, state: { items: [] } });
  assert.equal(child.intent('togglePlay'), true);
  assert.equal(out.at(-1).from, 'playlist-3');
  assert.equal(child.intent('dock', { from: 'playlist-2' }), true);
  assert.equal(out.at(-1).from, 'playlist-3', 'args cannot override the label');
  assert.equal(hub.onIntent(out.at(-1)).ok, true, 'round trip through the hub');
});

test('the hub fails closed: opened without a label it accepts no window', () => {
  let applied = 0;
  const sent = [];
  const hub = C.createSwHub({ send: (ev, p) => sent.push(ev), snapshot: () => ({}), apply: () => { applied += 1; return true; } });
  for (const label of [undefined, null, '', 42]) {
    hub.open(label);
    assert.equal(hub.label, null);
    const before = sent.length;
    for (const from of [undefined, null, '', 'playlist', 'playlist-2']) {
      assert.equal(hub.onIntent({ op: 'togglePlay', origin: 'playlist', from }).reason, 'stale', String(label) + '/' + String(from));
      assert.equal(hub.onHello({ origin: 'playlist', v: 0, from }), null);
    }
    assert.equal(sent.length, before, 'no reply');
  }
  assert.equal(applied, 0);
  hub.open('playlist');
  assert.equal(hub.onIntent({ op: 'togglePlay', origin: 'playlist', from: 'playlist' }).ok, true);
});

test('undocked window: Ctrl+Z and Ctrl+Y do not throw, do not change state, block the WebView\'s own undo, and forward to main', () => {
  const html = swNoWriteHtml();
  /* The page routes every non-text-field key in the second window to swChildKey, before main's undo block. */
  const editingAt = html.indexOf('  if (editing) return;\n\n  /* Second window: keys become intents for main');
  const undoAt = html.indexOf('  /* Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z) undo and redo playlist edits.');
  assert.ok(editingAt > 0 && undoAt > editingAt, 'second-window key guard runs before the undo block');
  const src = swSlice(html, 'function swChildKey(e) {', '\nfunction enterPlaylistWindowShell');
  const calls = [];
  const items = [{ id: 'a', type: 'image' }, { id: 'b', type: 'image' }];
  const sb = {
    SlideXCore: C,
    SSP_IS_PLAYLIST_WINDOW: true,
    cur: 1,
    items,
    selectedItems: new Set([0]),
    getMediaItems: () => sb.items,
    findMappedId: () => null,
    swChildIntent: (op, args) => calls.push(['intent', op, args]),
    togglePL: () => calls.push(['togglePL']),
    undoPlaylistEdit: () => { throw new Error('the second window must not run undo'); },
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(src + '\nglobalThis.swChildKey = swChildKey;', sb);
  const before = JSON.stringify({ items: sb.items, cur: sb.cur, sel: [...sb.selectedItems] });
  const chords = [
    { key: 'z', ctrlKey: true }, { key: 'y', ctrlKey: true }, { key: 'Z', ctrlKey: true, shiftKey: true },
    { key: 'z', metaKey: true }, { key: 'y', metaKey: true }, { key: 'Z', metaKey: true, shiftKey: true },
  ];
  for (const chord of chords) {
    assert.ok(C.undoKeyAction(chord), 'test chord is an undo key: ' + JSON.stringify(chord));
    let prevented = 0;
    const ev = { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...chord, target: {}, preventDefault() { prevented++; } };
    assert.doesNotThrow(() => sb.swChildKey(ev), JSON.stringify(chord));
    assert.ok(prevented >= 1, 'preventDefault for ' + JSON.stringify(chord));
  }
  /* 0.1.20 (a): each chord becomes exactly one 'undo' intent for main; nothing else is sent or toggled. */
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['intent', 'undo', { redo: false }], ['intent', 'undo', { redo: true }], ['intent', 'undo', { redo: true }],
    ['intent', 'undo', { redo: false }], ['intent', 'undo', { redo: true }], ['intent', 'undo', { redo: true }],
  ], 'one undo intent per chord, no panel toggles');
  assert.strictEqual(sb.items, items);
  assert.equal(JSON.stringify({ items: sb.items, cur: sb.cur, sel: [...sb.selectedItems] }), before, 'state unchanged');
});

// ---- 0.1.20 batch: k / q follow-ups, undo from the undocked window, version ----

function batchHtml() {
  return fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
}
function batchSlice(html, start, end) {
  const at = html.indexOf(start);
  assert.ok(at !== -1, start);
  const to = html.indexOf(end, at + start.length);
  assert.ok(to !== -1, end);
  return html.slice(at, to);
}

/* Runs the real page keydown handler, runMappedKey, findMappedId, keysEqual, toggleKBModal and swChildKey. */
function pageKeyHarness(over = {}) {
  const html = batchHtml();
  const { fns } = pageKeyDefaults();
  const runStart = html.indexOf('function mainWindowHasFocus()');
  const kdStart = html.indexOf("document.addEventListener('keydown', e => {", runStart);
  const src = [
    batchSlice(html, 'function keysEqual(bound, pressed) {', '\nconst RESERVED_KEYS'),
    batchSlice(html, 'function findMappedId(k) {', '\n/* Video seek'),
    html.slice(runStart, kdStart),
    batchSlice(html, 'function toggleKBModal() {', '\n'),
    batchSlice(html, 'function swChildKey(e) {', '\nfunction enterPlaylistWindowShell'),
    html.slice(kdStart, html.indexOf('\nupdLandingInfo();', kdStart)),
  ].join('\n');
  const calls = [];
  const spy = (name) => (...a) => { calls.push([name, ...a]); };
  const els = {};
  const el = (id) => (els[id] = els[id] || {
    id, title: '', hidden: false, disabled: false,
    classList: { contains: () => false, toggle() {}, add() {}, remove() {} },
    click: () => calls.push(['click', id]),
  });
  const keyMap = {};
  fns.forEach(f => { keyMap[f.id] = f.def; });
  let handler = null;
  const sb = {
    SlideXCore: C, console, Math, Array, Set,
    FNS: fns, keyMap,
    SSP_IS_PLAYLIST_WINDOW: false, SSP_UNDOCK_ENABLED: true, playlistUndocked: false,
    focused: true,
    document: {
      addEventListener: (type, fn) => { if (type === 'keydown') handler = fn; },
      hasFocus: () => sb.focused,
    },
    settings: { open: false, pane: 'kb' },
    settingsOpen: () => sb.settings.open,
    get settingsPane() { return sb.settings.pane; },
    openSettings: (pane) => { calls.push(['openSettings', pane]); sb.settings.open = true; if (pane) sb.settings.pane = pane; },
    closeSettings: () => { calls.push(['closeSettings']); sb.settings.open = false; },
    delConfirmIsOpen: () => false,
    listeningEl: null, listeningId: null,
    watchMode: false,
    selectedItems: new Set(),
    items: [{ id: 'a', type: 'image' }, { id: 'b', type: 'image' }],
    cur: 0,
    getMediaItems: () => sb.items.filter(it => it.type !== 'folder'),
    playlistUndoPending: () => false,
    undoPlaylistEdit: spy('undoPlaylistEdit'),
    g: el,
    goTo: spy('goTo'), togglePlay: spy('togglePlay'), togglePL: spy('togglePL'),
    seekCurVideo: () => false,
    swChildIntent: (op, args) => { calls.push(['intent', op, args]); return true; },
    dockPlaylistWindow: spy('dockPlaylistWindow'), undockPlaylistWindow: spy('undockPlaylistWindow'),
    setOverflowOpen: spy('setOverflowOpen'),
    applyThemeToCurrent: spy('theme'), applyThemeToAll: spy('themeAll'),
    toggleControls: spy('toggleControls'), toggleMirrorH: spy('mirrorH'), toggleMirrorV: spy('mirrorV'),
    openRecycleConfirm: spy('openRecycleConfirm'), removeItem: spy('removeItem'),
    resetPan: spy('resetPan'), doPan: spy('doPan'),
    ...over,
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(src, sb);
  assert.equal(typeof handler, 'function', 'keydown handler bound');
  const press = (key, mods = {}) => {
    let prevented = 0;
    const ev = { key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, repeat: false, target: { tagName: 'BODY' }, ...mods, preventDefault() { prevented++; } };
    handler(ev);
    return prevented;
  };
  const named = (name) => calls.filter(c => c[0] === name).map(c => c.slice(1));
  return { sb, calls, press, named, html };
}

test('0.1.20 n5: k runs openSettings(\'kb\') at runtime, k again closes it, and q clicks Colour', () => {
  const h = pageKeyHarness();
  assert.ok(h.press('k') >= 1, 'k calls preventDefault');
  assert.deepEqual(h.named('openSettings'), [['kb']]);
  h.press('k');
  assert.equal(h.named('closeSettings').length, 1, 'k again closes Settings > Ken Burns');
  h.press('q');
  assert.deepEqual(h.named('click'), [['bcol']]);
});

test('0.1.20 n5: the key-collision toast fires once and not on the next load, and it offers Rebind', () => {
  const html = batchHtml();
  const { fns } = pageKeyDefaults();
  const src = [
    batchSlice(html, 'function loadKeyMap() {', '\nloadKeyMap();'),
    batchSlice(html, 'function keyLabel(k) {', '\n/** Default badge text'),
  ].join('\n');
  const store = { ssp_keymap: JSON.stringify({ theme: 'q' }) };
  const toasts = [];
  const sb = {
    SlideXCore: C, FNS: fns, KEYMAP_LS: 'ssp_keymap', keyMap: {}, JSON, String,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    sspIsMainWindow: () => true,
    refreshMoreToolsTooltip() {},
    showToast: (html) => toasts.push(html),
    setTimeout: (fn) => fn(),
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(src, sb);
  vm.runInContext('loadKeyMap();', sb);
  assert.equal(toasts.length, 1, 'one toast on the first load');
  assert.match(toasts[0], /^Colour has no key: you use q for Themes\. Set one in Keyboard shortcuts\./);
  assert.match(toasts[0], /<button type="button" class="toast-undo" data-rebind="colour"[^>]*>Rebind<\/button>$/, 'q2: Rebind action for the Colour row');
  assert.equal(sb.keyMap.theme, 'q', 'the saved key keeps its command');
  assert.equal(sb.keyMap.colour, '', 'Colour is left unbound');
  assert.equal(JSON.parse(store.ssp_keymap).colour, '', 'the resolved map is saved once');
  vm.runInContext('loadKeyMap();', sb);
  assert.equal(toasts.length, 1, 'no toast on the next load');
  /* The second window never saves the map, so it must not toast either once main has saved it. */
  sb.sspIsMainWindow = () => false;
  vm.runInContext('loadKeyMap();', sb);
  assert.equal(toasts.length, 1);
});

test('0.1.20 q2: Rebind opens Settings > Keyboard shortcuts at that key row and focuses its key', () => {
  const html = batchHtml();
  const { fns } = pageKeyDefaults();
  const src = batchSlice(html, '/* Rebind (key-collision toast)', '\nfunction removeItem(itemsIdx, clearLS)');
  const calls = [];
  let click = null;
  const toast = { classList: { remove: (c) => calls.push(['toastHide', c]) } };
  const search = { value: 'mirror' };
  const keyBtn = { focus: () => calls.push(['focus', 'colour']) };
  const row = { scrollIntoView: () => calls.push(['scroll']), querySelector: (q) => (q === '.kekey' ? keyBtn : null) };
  const sb = {
    FNS: fns, kedFilter: 'mirror',
    g: (id) => (id === 'kedsearch' ? search : id === 'toast' ? toast : null),
    openSettings: (pane) => calls.push(['openSettings', pane, search.value, sb.kedFilter]),
    setTimeout: (fn) => fn(),
    document: {
      addEventListener: (type, fn) => { if (type === 'click') click = fn; },
      querySelector: (q) => (q === '#kedlist .kerow[data-id="colour"]' ? row : null),
    },
  };
  vm.createContext(sb);
  vm.runInContext(src, sb);
  const btn = { dataset: { rebind: 'colour' } };
  click({ target: { closest: (sel) => (sel === '[data-rebind]' ? btn : null) } });
  assert.deepEqual(calls, [['toastHide', 'show'], ['openSettings', 'keys', '', ''], ['scroll'], ['focus', 'colour']],
    'filter cleared, keys pane opened, the Colour row scrolled into view and its key focused');
  calls.length = 0;
  assert.equal(vm.runInContext("openShortcutRow('nope')", sb), false, 'unknown ids open nothing');
  click({ target: { closest: () => null } });
  assert.deepEqual(calls, [], 'other clicks are ignored');
});

test('0.1.20 n2: with an empty playlist k opens Settings > Ken Burns; q, Shift+K and other keys do nothing', () => {
  const h = pageKeyHarness({ items: [] });
  h.press('q');
  h.press('K', { shiftKey: true });
  h.press('ArrowRight');
  assert.deepEqual(h.calls, [], 'q waits for media; Shift+K is not k');
  h.press('k');
  assert.deepEqual(h.named('openSettings'), [['kb']]);
  h.press('k');
  assert.equal(h.named('closeSettings').length, 1);
  /* Ctrl+K is not Ken Burns. */
  const h2 = pageKeyHarness({ items: [] });
  h2.press('k', { ctrlKey: true });
  assert.deepEqual(h2.named('openSettings'), []);
});

test('0.1.20 n3: single keys do not act behind an open Settings; k switches to or closes its own pane', () => {
  const h = pageKeyHarness();
  h.sb.settings.open = true;
  h.sb.settings.pane = 'keys';
  for (const key of ['q', 'ArrowRight', 'ArrowLeft', ' ', 't', 'h', 'c', 'Delete', 'Backspace']) h.press(key);
  assert.deepEqual(h.calls, [], 'nothing runs behind the modal');
  h.press('k');
  assert.deepEqual(h.named('openSettings'), [['kb']], 'k switches to the Ken Burns pane');
  h.press('k');
  assert.equal(h.named('closeSettings').length, 1, 'k on its own pane closes Settings');
  /* Esc and Ctrl+, still work. */
  h.sb.settings.open = true;
  h.press('Escape');
  assert.equal(h.named('closeSettings').length, 2);
  h.press(',', { ctrlKey: true });
  assert.equal(h.named('openSettings').length, 2);
  h.press(',', { ctrlKey: true });
  assert.equal(h.named('closeSettings').length, 3);
  /* With Settings closed, the same keys act again. */
  h.press('q');
  assert.deepEqual(h.named('click'), [['bcol']]);
});

test('0.1.20 q1: Shift+K and Shift+Q do not fire, and the key map text says so', () => {
  const h = pageKeyHarness();
  h.press('K', { shiftKey: true });
  h.press('Q', { shiftKey: true });
  assert.deepEqual(h.calls, []);
  assert.equal(vm.runInContext("findMappedId('K')", h.sb), null);
  assert.equal(vm.runInContext("findMappedId('Q')", h.sb), null);
  const editor = batchSlice(h.html, 'function renderKeyEditor() {', '\n  updateConflictBanner();');
  assert.match(editor, /Letter keys match exactly: Shift\+K and Shift\+Q do nothing \(k is Ken Burns, q is Colour\)\./);
});

test('0.1.20 q3: main runs k and q only while it has focus, also while the playlist is undocked', () => {
  const h = pageKeyHarness({ playlistUndocked: true });
  h.press('k');
  h.sb.settings.open = false; // close Settings again so q is not behind it (n3)
  h.press('q');
  assert.deepEqual(h.named('openSettings'), [['kb']], 'main has focus: k works while undocked');
  assert.deepEqual(h.named('click'), [['bcol']], 'main has focus: q works while undocked');
  h.calls.length = 0;
  h.sb.settings.open = false;
  h.sb.focused = false;
  assert.equal(h.press('k'), 0, 'no preventDefault without focus');
  h.press('q');
  assert.deepEqual(h.calls, [], 'main without focus: k and q do nothing');
  /* The second window: k and q are not mapped there and never reach main. */
  const c = pageKeyHarness({ SSP_IS_PLAYLIST_WINDOW: true });
  c.press('k');
  c.press('q');
  assert.deepEqual(c.calls, [], 'the undocked window sends nothing for k or q');
  assert.equal(vm.runInContext('mainWindowHasFocus()', c.sb), false);
});

test('0.1.20 a: Ctrl+Z in the undocked window reaches main as one intent and main undoes; the child never runs undo', () => {
  const c = pageKeyHarness({ SSP_IS_PLAYLIST_WINDOW: true, undoPlaylistEdit: () => { throw new Error('the child must not undo'); } });
  assert.ok(c.press('z', { ctrlKey: true }) >= 1);
  assert.ok(c.press('y', { ctrlKey: true }) >= 1);
  assert.deepEqual(JSON.parse(JSON.stringify(c.calls)), [['intent', 'undo', { redo: false }], ['intent', 'undo', { redo: true }]]);
  /* The intent passes main's validator; anything but redo === true is an undo. */
  assert.deepEqual({ ...C.swNormalizeIntent({ op: 'undo', redo: true, extra: 1 }) }, { op: 'undo', redo: true });
  assert.deepEqual({ ...C.swNormalizeIntent({ op: 'undo' }) }, { op: 'undo', redo: false });
  /* A text field in the child keeps its own Ctrl+Z (the editing guard runs first). */
  const t = pageKeyHarness({ SSP_IS_PLAYLIST_WINDOW: true });
  t.press('z', { ctrlKey: true, target: { tagName: 'INPUT' } });
  assert.deepEqual(t.calls, []);
});

test('0.1.20 c and n1: a docked folder-row remove records a step; removePlaylistFiles does nothing in the second window', () => {
  const html = batchHtml();
  const del = batchSlice(html, "const del = document.createElement('button'); del.className = 'pf-del';", '\n  div.onclick');
  assert.match(del, /if \(SSP_IS_PLAYLIST_WINDOW\) \{ swChildIntent\('remove', \{ ids: \[item\.id\] \}\); return; \}\n    \/\*[^\n]*\*\/\n    recordPlaylistEdit\('Remove'\);\n    items\.splice\(itemsIdx, 1\); renderPlaylist\(\); autoSave\(\);\n    toastPlaylistEdit\('Remove'\);/);
  const rp = batchSlice(html, 'function removePlaylistFiles(files, clearLS, byPath) {', '\nasync function otherPlaylistNames');
  const startItems = [{ id: 'a', type: 'image', name: 'a.jpg', path: 'C:\\p\\a.jpg' }];
  const sb = {
    SSP_IS_PLAYLIST_WINDOW: true, SlideXCore: C, items: startItems.slice(), cur: 0,
    sspIsMainWindow: () => false,
    recordPlaylistEdit() { throw new Error('no child history'); },
    clearPlaylistUndo() { throw new Error('no child history'); },
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(rp, sb);
  assert.doesNotThrow(() => vm.runInContext("removePlaylistFiles([{ path: 'C:\\\\p\\\\a.jpg', name: 'a.jpg' }], false, true)", sb));
  assert.doesNotThrow(() => vm.runInContext("removePlaylistFiles([{ path: 'C:\\\\p\\\\a.jpg', name: 'a.jpg' }], true, true)", sb));
  assert.equal(sb.items.length, 1, 'items untouched in the second window');
  assert.ok(rp.indexOf('if (SSP_IS_PLAYLIST_WINDOW) return;') < rp.indexOf('removePlaylistMatches'), 'the second-window guard runs first');
  const orc = batchSlice(html, 'async function openRecycleConfirm(contextMi) {', '\nasync function commitRecycle');
  assert.ok(orc.indexOf('if (SSP_IS_PLAYLIST_WINDOW) return;') !== -1 && orc.indexOf('if (SSP_IS_PLAYLIST_WINDOW) return;') < orc.indexOf('await'), 'Recycle confirm returns first in the second window');
});

test('0.1.24 version: every version file says 0.1.24, none says 0.1.23, and the installer name follows', () => {
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const lock = JSON.parse(read('./package-lock.json'));
  assert.equal(lock.version, '0.1.24');
  assert.equal(lock.packages[''].version, '0.1.24');
  const tauri = JSON.parse(read('./src-tauri/tauri.conf.json'));
  assert.equal('SlideX_' + tauri.version + '_x64-setup.exe', 'SlideX_0.1.24_x64-setup.exe', 'the installer name comes from productName and version');
  assert.equal(tauri.productName, 'SlideX');
  for (const p of ['./package.json', './package-lock.json', './src-tauri/tauri.conf.json', './src-tauri/Cargo.toml']) {
    assert.doesNotMatch(read(p), /0\.1\.23/, p);
  }
  assert.doesNotMatch(read('./src-tauri/Cargo.lock'), /name = "slideshowpro"\nversion = "0\.1\.23"/);
});

test('0.1.22 music pane: transport row wraps, labels stay on one line, volume slider can shrink', () => {
  const html = batchHtml();
  assert.match(html, /#musicCtlRow\{[^}]*flex-wrap:wrap;[^}]*row-gap:6px;/);
  assert.match(html, /#musicPane button\{[^}]*white-space:nowrap;/);
  assert.match(html, /#musicVol\{[^}]*flex:1 1 120px;[^}]*min-width:0;/);
  assert.match(html, /#musicOffset\{[^}]*min-width:0;/);
  assert.match(html, /<div class="mrow" id="musicCtlRow">\s*<button[^>]*id="musicPrev"[^]*?<input[^>]*id="musicVol"[^>]*>\s*<\/div>/);
});

test('0.1.22 cast panel uses the bundled font', () => {
  const html = batchHtml();
  assert.match(html, /#castPanel\{[^}]*font:13px\/1\.4 var\(--font-main\),system-ui,sans-serif;/);
  assert.match(html, /#castPanel select,#castPanel input\{[^}]*font:12px var\(--font-main\),system-ui,sans-serif;/);
  assert.match(html, /#castPanel button\{[^}]*font-family:inherit;/);
  assert.match(html, /#castDetails\{[^}]*font-family:var\(--font-mono\),ui-monospace,Consolas,monospace;/);
  assert.doesNotMatch(html, /#castPanel[^{}\n]*\{[^}]*font(?:-family)?:\s*(?:\d+px(?:\/[\d.]+)?\s+)?system-ui,sans-serif/);
});

test('0.1.23 Esc closes the Cast panel between Settings and watch mode', () => {
  const html = batchHtml();
  assert.match(html, /if \(e\.key === 'Escape'\) \{\s*if \(settingsOpen\(\)\) \{ closeSettings\(\); return; \}\s*const castPanel = g\('castPanel'\);\s*if \(castPanel\?\.classList\.contains\('open'\)\) \{\s*(?:\/\*[^]*?\*\/\s*)?if \(typeof window\.sspCloseCastPanel === 'function'\) window\.sspCloseCastPanel\(\);\s*else castPanel\.classList\.remove\('open'\);\s*return;\s*\}\s*if \(watchMode\) \{ toggleWatchMode\(\); return; \}/);
});

test('0.1.23 Cast close stops the scan and Esc uses the same close function', () => {
  const html = batchHtml();
  const cast = batchSlice(html, '(function initCast() {', '</script>');
  const close = batchSlice(cast, 'function closePanel()', 'function bindTvEncoder()');
  assert.match(close, /if \(!panel\.classList\.contains\("open"\)\) return;\s*panel\.classList\.remove\("open"\);\s*\+\+scanGen;\s*scanning = false;/);
  assert.match(close, /window\.sspCloseCastPanel = closePanel;/);
  assert.match(cast, /getElementById\("castClose"\)\.addEventListener\("click", closePanel\);/);
  const escape = batchSlice(html, "if (e.key === 'Escape') {\n    if (settingsOpen())", "if (g('ctrls-overflow')");
  assert.match(escape, /window\.sspCloseCastPanel\(\);\s*else castPanel\.classList\.remove\('open'\);\s*return;\s*\}\s*if \(watchMode\)/);
});

test('0.1.23 Cast close returns focus to the opener', () => {
  const html = batchHtml();
  const open = batchSlice(html, 'function openPanel(ev)', 'function closePanel()');
  assert.match(open, /var trigger = ev && ev\.currentTarget;\s*var active = document\.activeElement;/);
  assert.match(open, /if \(trigger && \(trigger\.id === "bcast" \|\| trigger\.id === "lbcast"\)\) \{\s*panelOpener = trigger;\s*\} else if \(active && !panel\.contains\(active\)\) \{\s*panelOpener = active;/);
  const close = batchSlice(html, 'function closePanel()', 'function bindTvEncoder()');
  assert.match(close, /var opener = panelOpener;/);
  assert.match(close, /var mainButton = document\.getElementById\("bcast"\);\s*var listButton = document\.getElementById\("lbcast"\);/);
  assert.match(close, /if \(opener && document\.contains\(opener\) && opener\.getClientRects\(\)\.length > 0\) \{\s*opener\.focus\(\);\s*\} else if \(mainButton && mainButton\.getClientRects\(\)\.length > 0\) \{\s*mainButton\.focus\(\);\s*\} else if \(listButton && listButton\.getClientRects\(\)\.length > 0\) \{\s*listButton\.focus\(\);\s*\} else \{\s*(?:\/\*[^]*?\*\/\s*)?var focused = document\.activeElement;\s*if \(focused && focused !== document\.body && typeof focused\.blur === "function"\) focused\.blur\(\);\s*\}/);
  assert.doesNotMatch(close, /document\.body\.focus\(\)/);
});

// Run the real Cast panel script (initCast) against small DOM stubs. Each cast_* command waits on a
// promise the test settles, so a result can land after the panel was closed.
function castPanelRuntime() {
  const html = batchHtml();
  const script = batchSlice(html, '(function initCast() {', '</script>');
  const pending = [];
  const calls = [];
  const els = new Map();
  let activeElement = null;
  const makeEl = (id) => {
    const open = new Set();
    const el = {
      id,
      textContent: '',
      set innerHTML(_html) { this.children.length = 0; },
      get innerHTML() { return ''; },
      value: '',
      selectedIndex: -1,
      hidden: false,
      children: [],
      classList: {
        add: (c) => open.add(c),
        remove: (c) => open.delete(c),
        contains: (c) => open.has(c),
        toggle: (c, on) => { if (on) open.add(c); else open.delete(c); },
      },
      focusCount: 0,
      focus() { this.focusCount++; activeElement = this; },
      blur() { if (activeElement === this) activeElement = null; },
      getClientRects() { return this.hidden ? [] : [{}]; },
      contains: () => false,
      appendChild(child) { this.children.push(child); return child; },
      querySelector: () => null,
      setAttribute() {},
      getAttribute: () => null,
      addEventListener(type, fn) { (this.handlers ||= {})[type] = fn; },
    };
    return el;
  };
  const getEl = (id) => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); };
  const sandbox = {
    console, Promise, Date, Math, String, Number, Object, Array, JSON, parseInt,
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    document: {
      getElementById: getEl,
      createElement: () => makeEl('created'),
      contains: (node) => els.get(node && node.id) === node,
      get activeElement() { return activeElement; },
      body: makeEl('body'),
    },
    sspIsTauri: () => true,
    tauriInvoke(cmd, args) {
      calls.push(cmd);
      return new Promise((resolve, reject) => pending.push({ cmd, args, resolve, reject }));
    },
  };
  sandbox.window = sandbox;
  sandbox.window.SlideXCore = undefined;
  vm.runInNewContext(script, sandbox, { filename: 'initCast.js' });
  return {
    sandbox, calls, getEl,
    pendingFor: (cmd) => pending.filter((p) => p.cmd === cmd),
    async tick() { for (let i = 0; i < 5; i++) await Promise.resolve(); },
  };
}

test('0.1.24 rv1: a cast_discover result that lands after Close is dropped, and reopening rescans', async () => {
  const rt = castPanelRuntime();
  const panel = rt.getEl('castPanel');
  const select = rt.getEl('castDevice');
  const status = rt.getEl('castStatus');
  const opener = rt.getEl('bcast');
  const open = () => opener.handlers.click({ currentTarget: opener });

  open();
  assert.ok(panel.classList.contains('open'));
  assert.equal(rt.pendingFor('cast_discover').length, 1, 'opening starts one scan');
  const lookingText = status.textContent;
  assert.match(lookingText, /Looking for a TV/);

  rt.getEl('castClose').handlers.click();
  assert.ok(!panel.classList.contains('open'));
  assert.equal(opener.focusCount, 1, 'focus goes back to the opener');

  // The scan finishes after Close: a TV is found, but nothing may be written.
  assert.equal(select.children[0].textContent, '(scanning…)');
  const before = { options: select.children.length, status: status.textContent };
  rt.pendingFor('cast_discover')[0].resolve({ devices: [{ name: 'Test TV', host: '192.0.2.10', port: 8009 }], diagnostic: 'Found 1 TV(s).' });
  await rt.tick();
  assert.equal(select.children.length, before.options, 'late result must not fill the device list');
  assert.equal(select.children[0].textContent, '(scanning…)', 'late result must not replace the list');
  assert.equal(status.textContent, before.status, 'late result must not change the status text');

  // Reopen: a new scan starts (the late one did not leave the panel "scanning").
  open();
  assert.equal(rt.pendingFor('cast_discover').length, 2, 'reopening starts a second scan');
  assert.match(status.textContent, /Looking for a TV/);
  rt.pendingFor('cast_discover')[1].resolve({ devices: [{ name: 'Test TV', host: '192.0.2.10', port: 8009 }], diagnostic: 'Found 1 TV(s).' });
  await rt.tick();
  assert.equal(status.textContent, 'Found 1 TV(s).', 'the scan of the reopened panel is applied');
  assert.equal(select.children.length, 1);
  assert.match(select.children[0].textContent, /Test TV/);
});

test('0.1.24 N6: Close stops the Rust scan, and only when a scan is running', async () => {
  const rt = castPanelRuntime();
  const opener = rt.getEl('bcast');
  const cancels = () => rt.calls.filter((c) => c === 'cast_discover_cancel').length;

  opener.handlers.click({ currentTarget: opener });
  assert.equal(cancels(), 0, 'opening does not cancel');
  rt.getEl('castClose').handlers.click();
  assert.equal(cancels(), 1, 'Close while scanning cancels the backend scan');
  rt.getEl('castClose').handlers.click();
  assert.equal(cancels(), 1, 'a second Close on a closed panel does nothing');

  // The scan finishes first, then Close: nothing left to cancel.
  opener.handlers.click({ currentTarget: opener });
  rt.pendingFor('cast_discover')[1].resolve({ devices: [], error: 'No TV found', diagnostic: 'No TV found' });
  await rt.tick();
  rt.getEl('castClose').handlers.click();
  assert.equal(cancels(), 1, 'Close after the scan ended does not cancel');

  // A failing cancel call never breaks Close.
  opener.handlers.click({ currentTarget: opener });
  rt.getEl('castClose').handlers.click();
  assert.equal(cancels(), 2);
  rt.pendingFor('cast_discover_cancel')[1].reject(new Error('no such command'));
  await rt.tick();
  assert.ok(!rt.getEl('castPanel').classList.contains('open'));
});

test('0.1.24 rv2: late firewall and encoder results after Close change nothing', async () => {
  const rt = castPanelRuntime();
  const panel = rt.getEl('castPanel');
  const firewall = rt.getEl('castFirewall');
  const encoder = rt.getEl('castEncoder');
  encoder.querySelector = (selector) => (selector.includes('h264_nvenc') ? {} : null);
  encoder.value = 'libx264';
  firewall.textContent = 'No Private inbound rule for slideshowpro.exe.';
  const opener = rt.getEl('bcast');

  opener.handlers.click({ currentTarget: opener });
  // Opening starts a new check, so the line shows "Checking firewall…" (batch 6 FW1).
  assert.equal(firewall.textContent, 'Checking firewall…');
  rt.getEl('castClose').handlers.click();
  assert.ok(!panel.classList.contains('open'));

  rt.pendingFor('cast_firewall_status')[0].resolve({ state: 'added', detail: 'Rules are installed.' });
  rt.pendingFor('cast_get_tv_encoder')[0].resolve('h264_nvenc');
  await rt.tick();
  assert.equal(firewall.textContent, 'Checking firewall…', 'a late firewall result must not rewrite the text');
  assert.equal(encoder.value, 'libx264', 'a late encoder result must not change the select');

  // While the panel is open, the same results still apply.
  opener.handlers.click({ currentTarget: opener });
  rt.pendingFor('cast_firewall_status')[1].resolve({ state: 'added', detail: 'Rules are installed.' });
  rt.pendingFor('cast_get_tv_encoder')[1].resolve('h264_nvenc');
  await rt.tick();
  assert.equal(firewall.textContent, 'Rules are installed.');
  assert.equal(encoder.value, 'h264_nvenc');
});

test('batch 6 FW1: a missing firewall result shows the missing-rules sentence after "Checking firewall…"', async () => {
  const rt = castPanelRuntime();
  const firewall = rt.getEl('castFirewall');
  const missing = 'No Private inbound rule for slideshowpro.exe. Cast needs TCP 30200-30215 and UDP 5353 on private networks. Re-run the installer and accept the Windows prompt.';
  rt.getEl('bcast').handlers.click({ currentTarget: rt.getEl('bcast') });
  assert.equal(firewall.textContent, 'Checking firewall…');
  rt.pendingFor('cast_firewall_status')[0].resolve({ state: 'missing', detail: missing });
  await rt.tick();
  assert.equal(firewall.textContent, missing);
  // Open again: back to "Checking firewall…" until the new result.
  rt.getEl('castClose').handlers.click();
  rt.getEl('bcast').handlers.click({ currentTarget: rt.getEl('bcast') });
  assert.equal(firewall.textContent, 'Checking firewall…');
  rt.pendingFor('cast_firewall_status')[1].resolve({ state: 'added', detail: 'status=match' });
  await rt.tick();
  assert.equal(firewall.textContent, '');
});

test('0.1.24 N4: with no visible opener, Close drops focus instead of calling body.focus()', () => {
  const rt = castPanelRuntime();
  const panel = rt.getEl('castPanel');
  const opener = rt.getEl('bcast');
  const list = rt.getEl('lbcast');
  opener.handlers.click({ currentTarget: opener });
  opener.hidden = true;
  list.hidden = true;
  const inside = rt.getEl('castHost');
  inside.focus();
  rt.getEl('castClose').handlers.click();
  assert.ok(!panel.classList.contains('open'));
  assert.equal(opener.focusCount, 0);
  assert.equal(list.focusCount, 0);
  assert.equal(rt.sandbox.document.activeElement, null, 'focus left the hidden panel');
});

test('0.1.24 N5: Esc closes an open Cast panel even when the Cast script left no close function', () => {
  const html = batchHtml();
  const escape = batchSlice(html, "if (e.key === 'Escape') {\n    if (settingsOpen())", "if (g('ctrls-overflow')");
  const classes = new Set(['open']);
  let watchToggles = 0;
  const run = (closeFn) => {
    classes.add('open');
    const sandbox = {
      e: { key: 'Escape' },
      settingsOpen: () => false,
      g: () => ({ classList: { contains: (c) => classes.has(c), remove: (c) => classes.delete(c) } }),
      window: { sspCloseCastPanel: closeFn },
      watchMode: true,
      toggleWatchMode: () => { watchToggles++; },
    };
    vm.runInNewContext('(function () {' + escape + '}})()', sandbox);
  };
  run(undefined);
  assert.ok(!classes.has('open'), 'the panel closed');
  assert.equal(watchToggles, 0, 'Esc did not fall through to watch mode');
  let closed = 0;
  run(() => { closed++; classes.delete('open'); });
  assert.equal(closed, 1, 'the normal close function still runs first');
  assert.equal(watchToggles, 0);
});

test('0.1.24 M-pane: the Music pane sits above the control bar', () => {
  const html = batchHtml();
  const place = batchSlice(html, 'function placePane()', 'function openPane(open)');
  assert.match(html, /if \(want\) \{ placePane\(\); render\(\); \}/);
  assert.match(place, /window\.addEventListener\('resize', placePaneIfOpen\);/);
  const run = (bar, innerHeight) => {
    const pane = { style: { bottom: '64px' }, classList: { contains: () => true } };
    const sandbox = { pane, el: () => bar, window: { innerHeight, addEventListener() {} } };
    vm.runInNewContext(place.replace(/window\.addEventListener[^\n]*\n/, '') .replace(/if \(typeof ResizeObserver[^]*$/, '') + '\nplacePane();', sandbox);
    return pane.style.bottom;
  };
  // 1024x640 with the Media Manager closed: the bar spans 527-576, so the pane bottom is 8 px above it.
  assert.equal(run({ getBoundingClientRect: () => ({ top: 527, height: 49 }) }, 640), '121px');
  // Media Manager open: the bar moves up and the pane follows.
  assert.equal(run({ getBoundingClientRect: () => ({ top: 271, height: 49 }) }, 640), '377px');
  // Controls hidden (welcome screen, watch mode): the CSS default is used.
  assert.equal(run({ getBoundingClientRect: () => ({ top: 0, height: 0 }) }, 640), '');
  assert.equal(run(null, 640), '');
});

test('0.1.24 S1: the silent installer treats status=partial like nomatch', () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./scripts/cast-firewall-commands.mjs', import.meta.url)), '--check'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.match(run.stdout, /CAST_FIREWALL_SILENT_PARTIAL=skipped_silent/);
  const nsi = fs.readFileSync(new URL('./src-tauri/windows/installer.nsi', import.meta.url), 'utf8');
  const silent = nsi.slice(nsi.indexOf('cast_fw_need_add:'), nsi.indexOf('cast_fw_elevate:'));
  assert.match(silent, /status=nomatch[^]*status=partial[^]*status=check_failed/);
});

test('0.1.23 watchNetwork skips a scan while the Cast panel is closed', () => {
  const html = batchHtml();
  const watch = batchSlice(html, 'function watchNetwork()', 'function currentSkipped()');
  assert.match(watch, /if \(fp !== netFp\) \{\s*netFp = fp;\s*if \(panel\.classList\.contains\("open"\)\) startScan\("network"\);/);
});

test('0.1.23 music pane background is opaque', () => {
  const rule = batchSlice(batchHtml(), '#musicPane{', '}');
  assert.match(rule, /background:#0a0a0a;/);
  assert.doesNotMatch(rule, /background:\s*rgba\(/);
});

test('0.1.20 n4 and n6: the Colour tooltip matches its label, and no #kbclose CSS is left', () => {
  const html = batchHtml();
  assert.match(html, /<button class="cb tool" id="bcol" title="Colour">/);
  assert.doesNotMatch(html, /Color controls/);
  assert.doesNotMatch(html, /#kbclose/);
});

test('0.1.20 t1: .gitattributes keeps text files LF', () => {
  const ga = fs.readFileSync(new URL('./.gitattributes', import.meta.url), 'utf8');
  assert.match(ga, /^\* text=auto eol=lf$/m);
  assert.match(ga, /^\*\.png binary$/m);
  assert.match(ga, /^\*\.exe binary$/m);
});

test('bundled fonts are offline: no Google Fonts refs, woff2 + OFL.txt present', () => {
  const rootDir = fileURLToPath(new URL('./', import.meta.url));
  const syncUi = spawnSync(process.execPath, [join(rootDir, 'scripts', 'sync-ui.mjs')], { encoding: 'utf8' });
  assert.equal(syncUi.status, 0, syncUi.stderr || syncUi.stdout);
  const syncAndroid = spawnSync(process.execPath, [join(rootDir, 'scripts', 'sync-android-ui.mjs')], { encoding: 'utf8' });
  assert.equal(syncAndroid.status, 0, syncAndroid.stderr || syncAndroid.stdout);

  const required = [
    'PlusJakartaSans-Variable.woff2',
    'JetBrainsMono-Regular.woff2',
    'OFL.txt',
  ];
  const htmlPaths = [
    join(rootDir, 'SlideShowPro.html'),
    join(rootDir, 'android', 'app', 'src', 'main', 'assets', 'SlideShowPro.html'),
    join(rootDir, 'ui', 'index.html'),
  ];
  for (const htmlPath of htmlPaths) {
    const html = fs.readFileSync(htmlPath, 'utf8');
    const label = htmlPath.slice(rootDir.length);
    assert.doesNotMatch(html, /fonts\.googleapis/i, label);
    assert.doesNotMatch(html, /fonts\.gstatic/i, label);
    assert.match(html, /@font-face/, label);
    assert.match(html, /fonts\/PlusJakartaSans-Variable\.woff2/, label);
    assert.match(html, /fonts\/JetBrainsMono-Regular\.woff2/, label);
    assert.match(html, /font-display:\s*swap/, label);
  }
  assert.match(fs.readFileSync(join(rootDir, 'SlideShowPro.html'), 'utf8'), /#musicNow\{[^}]*font-family:\s*var\(--font-mono\)/);

  for (const dir of [
    join(rootDir, 'fonts'),
    join(rootDir, 'ui', 'fonts'),
    join(rootDir, 'android', 'app', 'src', 'main', 'assets', 'fonts'),
  ]) {
    for (const name of required) {
      const path = join(dir, name);
      assert.ok(fs.existsSync(path), path);
      assert.ok(fs.statSync(path).size > 0, `${path} non-empty`);
    }
  }
  const ofl = fs.readFileSync(join(rootDir, 'fonts', 'OFL.txt'), 'utf8');
  assert.match(ofl, /SIL OPEN FONT LICENSE/i);
  assert.match(ofl, /Plus Jakarta Sans/i);
  assert.match(ofl, /JetBrains Mono/i);
});

test('removing a song above the playing one keeps it playing', () => {
  assert.equal(C.loadedIndexAfterRemove(0, 2), 1);
  assert.equal(C.loadedIndexAfterRemove(2, 2), -1);
  assert.equal(C.loadedIndexAfterRemove(3, 2), 2);
  assert.equal(C.loadedIndexAfterRemove(0, -1), -1);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const rm = html.slice(html.indexOf('function removeAt(i)'), html.indexOf('function addEntries('));
  assert.match(rm, /loadedIdx = C\.loadedIndexAfterRemove\(i, loadedIdx\)/);
  assert.doesNotMatch(rm, /i < loadedIdx\) \{ audio\.pause/);
});

function clickTrack(bpm, offset, secs, { sr = 22050, noise = 0.05, accentBeat = 0 } = {}) {
  const x = new Float32Array(Math.round(secs * sr));
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let i = 0; i < x.length; i++) x[i] = noise * rnd();
  const p = 60 / bpm;
  for (let k = 0; offset + k * p < secs; k++) {
    const a = k % 4 === accentBeat ? 1 : 0.55;
    const s0 = Math.round((offset + k * p) * sr);
    for (let j = 0; j < 400 && s0 + j < x.length; j++) x[s0 + j] += a * Math.exp(-j / 80) * Math.sin(j * 0.3);
  }
  return x;
}

test('beat analysis finds tempo, first beat and downbeat of a click track', () => {
  for (const [bpm, off] of [[120, 0.25], [90, 0.1], [128, 0.4], [174, 0.05]]) {
    const r = C.analyzeBeats(clickTrack(bpm, off, 40), 22050);
    assert.equal(r.ok, true, `${bpm}`);
    const m = C.tempoMatch(r.grid.bpm, bpm, 0.5);
    assert.ok(m > 0, `${bpm} got ${r.grid.bpm}`);
    // The first beat lands on a true beat (half tempo keeps every other beat).
    const truePeriod = 60 / bpm * (m === 2 ? 0.5 : 1);
    const phase = ((r.grid.offset - off) % truePeriod + truePeriod) % truePeriod;
    assert.ok(Math.min(phase, truePeriod - phase) < 0.03, `${bpm} offset ${r.grid.offset}`);
    assert.equal(r.grid.beatsPerBar, 4);
  }
  const shifted = C.analyzeBeats(clickTrack(120, 0.25, 40, { accentBeat: 2 }), 22050);
  assert.equal(shifted.grid.barPhase, 2);
});

test('beat analysis gives up cleanly on noise, silence and short clips', () => {
  let seed = 7;
  const noise = new Float32Array(30 * 22050).map(() => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5));
  assert.equal(C.analyzeBeats(noise, 22050).reason, 'tempo-unclear');
  assert.equal(C.analyzeBeats(new Float32Array(30 * 22050), 22050).ok, false);
  assert.equal(C.analyzeBeats(clickTrack(120, 0, 5), 22050).reason, 'too-short');
  assert.equal(C.analyzeBeats(null, 22050).reason, 'no-audio');
  const mono = C.mixToMono([Float32Array.from([1, 0]), Float32Array.from([0, 1])]);
  assert.deepEqual([...mono], [0.5, 0.5]);
});

test('beat grid lists and snaps to beats and bars', () => {
  const grid = C.buildBeatGrid({ bpm: 120, offset: 0.25, beatsPerBar: 4, barPhase: 1, duration: 60 });
  assert.equal(grid.period, 0.5);
  assert.deepEqual([...C.gridTimes(grid, 0, 1.5, 'beat')], [0.25, 0.75, 1.25]);
  assert.deepEqual([...C.gridTimes(grid, 0, 5, 'bar')], [0.75, 2.75, 4.75]);
  assert.equal(C.snapToGrid(grid, 1.1, 'beat'), 1.25);
  assert.equal(C.snapToGrid(grid, 3.9, 'bar'), 4.75);
  assert.equal(C.snapToGrid(grid, 3.7, 'bar'), 2.75);
  assert.equal(C.buildBeatGrid({ bpm: 0 }), null);
  assert.equal(C.buildBeatGrid({ bpm: 120, offset: 1.3 }).offset.toFixed(2), '0.30');
});

test('beat sync keeps slide times near the setting and falls back off the grid', () => {
  const grid = C.buildBeatGrid({ bpm: 120, offset: 0.25, beatsPerBar: 4, barPhase: 0, duration: 60 });
  // 5 s slide from 10.1 s: target 15.1 → nearest beat 15.25.
  assert.equal(C.beatSyncDelayMs({ grid, now: 10.1, targetMs: 5000, unit: 'beat' }), 5150);
  // nearest bar to 15.1 is 14.25 (bars at 0.25 + 2k).
  assert.equal(C.beatSyncDelayMs({ grid, now: 10.1, targetMs: 5000, unit: 'bar' }), 4150);
  // Never under half the setting: 600 ms slide can't snap to a beat 50 ms away.
  const short = C.beatSyncDelayMs({ grid, now: 0.2, targetMs: 600, unit: 'beat' });
  assert.ok(short >= 300 && short <= 1100, `${short}`);
  // Bars far longer than a short slide fall back to beats.
  assert.equal(C.beatSyncDelayMs({ grid, now: 10.1, targetMs: 1000, unit: 'bar' }),
    C.beatSyncDelayMs({ grid, now: 10.1, targetMs: 1000, unit: 'beat' }));
  // Past the end of the song, or no grid: the user's time unchanged.
  assert.equal(C.beatSyncDelayMs({ grid, now: 58, targetMs: 5000, unit: 'beat' }), 5000);
  assert.equal(C.beatSyncDelayMs({ grid: null, now: 10, targetMs: 5000, unit: 'beat' }), 5000);
  assert.equal(C.beatSyncDelayMs({ grid, now: NaN, targetMs: 5000, unit: 'beat' }), 5000);
  assert.equal(C.nextBeatSyncMode('off'), 'beat');
  assert.equal(C.nextBeatSyncMode('beat'), 'bar');
  assert.equal(C.nextBeatSyncMode('bar'), 'off');
});

test('beat sync is wired into the slide timer, off by default, PC only', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const sched = html.slice(html.indexOf('function schedNext()'), html.indexOf('function goTo('));
  assert.match(sched, /const ms = slideMs\(cur\);/);
  assert.match(html, /var beatMode = 'off';/);
  assert.match(html, /id="musicBeat"/);
  const snap = html.slice(html.indexOf('window.sspBeatSnapMs = function'), html.indexOf('window.sspBeatSnapMs = function') + 400);
  assert.match(snap, /return C\.beatSnapDelay\(\{\s*mode: beatMode, audioPaused: audio\.paused, casting: !!window\.__sspCastActive,\s*grid: currentGrid\(\), now: audio\.currentTime, targetMs: ms, offsetMs: syncOffsetMs\s*\}\)/);
  assert.match(html, /new Offline\(1, 1, 22050\)/);
});

test('progress bar and Ken Burns use the same beat-snapped slide length as the timer', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const fn = html.slice(html.indexOf('function slideMs(i)'), html.indexOf('/* ── Zoom / Pan ── */'));
  assert.match(fn, /if \(idx !== cur \|\| typeof window\.sspBeatSnapMs !== 'function'\) return base;/);
  assert.match(fn, /const ms = window\.sspBeatSnapMs\(base\);/);
  assert.match(fn, /Promise\.resolve\(\)\.then\(\(\) => \{ slideMsMemo = null; \}\)/);
  const prog = html.slice(html.indexOf('function startProg()'), html.indexOf('function startVProg('));
  assert.match(prog, /const dur = slideMs\(cur\);/);
  assert.doesNotMatch(prog, /getEDur/);
  const kb = html.slice(html.indexOf('function startKB(i)'), html.indexOf('function startProg()'));
  assert.ok((kb.match(/const dur = slideMs\(i\);/g) || []).length >= 2);
  assert.doesNotMatch(kb, /getEDur/);
  const comp = html.slice(html.indexOf('function startCompKB(i)'), html.indexOf('function startCompKB(i)') + 600);
  assert.match(comp, /const dur = slideMs\(i\);/);
  const sched = html.slice(html.indexOf('function schedNext()'), html.indexOf('function goTo('));
  assert.doesNotMatch(sched, /getEDur|sspBeatSnapMs/);
  // Only the timer, Ken Burns and the progress bar ask for the slide length; cast keeps getEDur.
  assert.equal((html.match(/window\.sspBeatSnapMs\(/g) || []).length, 1);
});

test('tempo half or double counts as a match', () => {
  assert.equal(C.tempoMatch(120.2, 120, 0.5), 1);
  assert.equal(C.tempoMatch(60.1, 120, 0.5), 0.5);
  assert.equal(C.tempoMatch(240.5, 120, 0.5), 2);
  assert.equal(C.tempoMatch(100, 120, 0.5), 0);
  assert.equal(C.tempoMatch(0, 120), 0);
});

test('5-minute synced song: no drift, every change within 50 ms of a beat', () => {
  const bpm = 123.4, off = 0.37, secs = 300;
  const r = C.analyzeBeats(clickTrack(bpm, off, secs), 22050);
  assert.equal(r.ok, true);
  const m = C.tempoMatch(r.grid.bpm, bpm, 0.5);
  assert.ok(m > 0, `tempo ${r.grid.bpm}`);
  const truePeriod = 60 / bpm * (m === 2 ? 0.5 : 1);
  const errToBeat = (t) => { const ph = ((t - off) % truePeriod + truePeriod) % truePeriod; return Math.min(ph, truePeriod - ph); };
  for (const unit of ['beat', 'bar']) {
    for (const slide of [2000, 4000, 7000]) {
      let now = 0.6, seed = 3, changes = 0, worst = 0;
      while (true) {
        const ms = C.beatSnapDelay({ mode: unit, audioPaused: false, casting: false, grid: r.grid, now, targetMs: slide });
        if (now + ms / 1000 > secs - 1) break;
        assert.ok(ms >= slide * 0.5 && ms <= slide * 1.5 + r.grid.period * 4000, `${unit} ${slide}: ${ms}`);
        seed = (seed * 16807) % 2147483647;
        const late = (seed % 16) / 1000; // setTimeout fires 0–15 ms late
        now += ms / 1000 + late;
        worst = Math.max(worst, errToBeat(now));
        changes++;
      }
      assert.ok(changes > secs * 1000 / (slide * 1.6), `${unit} ${slide}: ${changes} changes`);
      assert.ok(worst < 0.05, `${unit} ${slide}: worst ${Math.round(worst * 1000)} ms`);
    }
  }
});

test('beat sync off gives exactly the #46 slide times, and fallbacks never skip or double a slide', async () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const memo = html.slice(html.indexOf('let slideMsMemo = null;'), html.indexOf('/* ── Zoom / Pan ── */'));
  const sched = html.slice(html.indexOf('function schedNext()'), html.indexOf('function goTo('));
  const grid = C.buildBeatGrid({ bpm: 120, offset: 0.1, duration: 300 });
  const state = { mode: 'off', audioPaused: false, casting: false, grid, now: 10 };
  const timers = [], visits = [];
  const sandbox = {
    SlideXCore: C, cur: 0, playing: true, tmr: null, reversePlay: false,
    items: Array.from({ length: 6 }, (_, i) => ({ name: `p${i}.jpg` })),
    getMediaItems() { return sandbox.items; },
    isV() { return false; },
    nextMI() { return (sandbox.cur + 1) % sandbox.items.length; },
    getEDur(i) { return 3000 + 500 * ((i ?? sandbox.cur) % 3); },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {},
    goTo(i, source) { visits.push(i); sandbox.cur = i; },
    Promise,
    window: {},
  };
  sandbox.window.SlideXCore = C;
  vm.runInNewContext(memo + '\n' + sched, sandbox);
  // #46 had no snap hook at all; "off" with the hook must match it.
  sandbox.schedNext();
  const noHook = timers[0].ms;
  sandbox.window.sspBeatSnapMs = (ms) => C.beatSnapDelay({ ...state, targetMs: ms });
  timers.length = 0;
  sandbox.schedNext();
  assert.equal(timers[0].ms, noHook);
  assert.equal(timers[0].ms, sandbox.getEDur(0));
  // Walk a show through on → paused → on → casting → unclear (no grid) → on.
  const plan = [
    ['beat', {}], ['off', {}], ['bar', {}], ['beat', { audioPaused: true }], ['beat', {}],
    ['bar', { casting: true }], ['beat', { grid: null }], ['bar', {}], ['off', {}], ['beat', {}],
  ];
  timers.length = 0; visits.length = 0;
  sandbox.cur = 0;
  let expected = 0;
  for (const [mode, extra] of plan) {
    await new Promise((r) => setImmediate(r)); // each slide starts in its own timer task
    Object.assign(state, { mode, audioPaused: false, casting: false, grid }, extra);
    timers.length = 0;
    sandbox.schedNext();
    assert.equal(timers.length, 1, 'exactly one timer per slide');
    const base = sandbox.getEDur(sandbox.cur);
    const fallback = mode === 'off' || state.audioPaused || state.casting || !state.grid;
    if (fallback) assert.equal(timers[0].ms, base, `${mode} ${JSON.stringify(extra)}`);
    else assert.ok(timers[0].ms >= base * 0.5 && timers[0].ms <= base * 1.5 + 2000);
    state.now += timers[0].ms / 1000;
    const before = visits.length;
    const fn = timers[0].fn;
    timers.length = 0;
    fn();
    assert.equal(visits.length, before + 1, 'one slide change per timer');
    expected = (expected + 1) % sandbox.items.length;
    assert.equal(visits[visits.length - 1], expected, 'no skipped slide');
    assert.equal(timers.length, 1, 'the next slide arms one timer');
  }
  // Songs over 12 minutes never get a grid, so they fall back like "tempo unclear".
  assert.equal(C.BEAT_MAX_SECONDS, 720);
  assert.equal(C.analyzeBeats(new Float32Array(1), 1 / 721).reason, 'too-long');
  assert.match(html, /if \(ab\.duration > C\.BEAT_MAX_SECONDS\) \{\s*writeBeatCache\(cacheKey, \{ ok: false, reason: 'too-long' \}\);\s*finish\(\{ state: 'unclear', reason: 'too-long' \}\);\s*return;\s*\}/);
});

test('beat analysis never starts from the slide path and runs one song ahead', () => {
  // Window: free when paused; while playing only after the transition with time to spare.
  assert.equal(C.analysisWindowOk({ slideshowPlaying: false }), true);
  assert.equal(C.analysisWindowOk({ slideshowPlaying: true, sinceSlideStartMs: 300, remainingMs: 4000, workMs: 500 }), false);
  assert.equal(C.analysisWindowOk({ slideshowPlaying: true, sinceSlideStartMs: 1000, remainingMs: 4000, workMs: 500 }), true);
  assert.equal(C.analysisWindowOk({ slideshowPlaying: true, sinceSlideStartMs: 1000, remainingMs: 700, workMs: 500 }), false);
  assert.equal(C.analysisWindowOk({ slideshowPlaying: true, sinceSlideStartMs: NaN, remainingMs: 4000, workMs: 1 }), false);
  assert.equal(C.analysisWorkMs(300), 950);
  // Targets: current, then the next song; done songs are skipped.
  const q = { ...C.queueAddTracks(C.createAudioQueue(), ['a.mp3', 'b.mp3', 'c.mp3']).queue, index: 2 };
  assert.deepEqual([...C.beatAnalysisTargets(q, () => false)], ['c.mp3', 'a.mp3']);
  assert.deepEqual([...C.beatAnalysisTargets({ ...q, repeat: 'off' }, () => false)], ['c.mp3', 'a.mp3']);
  assert.deepEqual([...C.beatAnalysisTargets({ ...q, index: 0 }, (p) => p === 'a.mp3')], ['b.mp3']);
  assert.deepEqual([...C.beatAnalysisTargets({ ...q, repeat: 'one', index: 1 }, () => false)], ['b.mp3', 'c.mp3']);
  assert.equal(C.beatAnalysisTargets(C.createAudioQueue(), () => false).length, 0);
  // Wiring.
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const between = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
  for (const [name, body] of [
    ['schedNext', between('function schedNext()', 'function goTo(')],
    ['goTo', between('function goTo(', 'function updPlayBtn()')],
    ['showSlide', between('function showSlide(', 'function startKB(i)')],
    ['startKB/startProg', between('function startKB(i)', 'function startVProg(')],
    ['updPlayBtn', between('function updPlayBtn()', 'function togglePlay()')],
    ['soundtrack sync', between('  function sync() {', 'window.sspSoundtrackSync = sync;')],
    ['snap hook', between('window.sspBeatSnapMs = function', '  };')],
  ]) assert.doesNotMatch(body, /pumpAnalysis|analyzeBeats|decodeTrack/, name);
  assert.equal((html.match(/C\.analyzeBeats\(/g) || []).length, 1);
  const pump = between('function pumpAnalysis()', 'function currentGrid()');
  assert.match(pump, /C\.beatAnalysisTargets\(q,/);
  assert.match(pump, /whenSafe\(C\.analysisWorkMs\(ab\.duration\), function \(\) \{[\s\S]*C\.analyzeBeats\(/);
  assert.match(between('function whenSafe(', 'function decodeTrack('), /if \(analysisWindow\(workMs\)\) \{ fn\(\); return; \}/);
  assert.match(between('function addEntries(', 'async function addSongs('), /setQueue\(r\.queue\);\s*pumpAnalysis\(\);/);
  assert.match(between("audio.addEventListener('playing'", "audio.addEventListener('pause'"), /pumpAnalysis\(\);/);
  assert.match(between("el('musicBeat').onclick", "el('musicRepeat').onclick"), /pumpAnalysis\(\);/);
});

test('below the 2.2 confidence bar slides keep the unsynced time', () => {
  assert.equal(C.BEAT_MIN_CONFIDENCE, 2.2);
  const mk = (confidence) => C.buildBeatGrid({ bpm: 120, offset: 0.1, duration: 300, confidence });
  const s = { mode: 'beat', audioPaused: false, casting: false, now: 10.03, targetMs: 3000 };
  const snapped = C.beatSnapDelay({ ...s, grid: mk(2.2) });
  assert.notEqual(snapped, 3000, 'at the bar it snaps');
  assert.equal(C.beatSnapDelay({ ...s, grid: mk(2.19) }), 3000);
  assert.equal(C.beatSnapDelay({ ...s, mode: 'bar', grid: mk(1.4) }), 3000);
  assert.equal(C.beatSnapDelay({ ...s, grid: mk(0) }), 3000);
  // A hand-set grid (no measured confidence) is trusted.
  assert.equal(C.buildBeatGrid({ bpm: 120 }).confidence, null);
  assert.equal(C.beatSnapDelay({ ...s, grid: mk(undefined) }), snapped);
  assert.equal(C.beatGridUsable(mk(2.5)), true);
  assert.equal(C.beatGridUsable(mk(2.0)), false);
  assert.equal(C.beatGridUsable(null), false);
  // The analyzer itself applies the same bar.
  const noisy = C.analyzeBeats(clickTrack(120, 0.25, 40), 22050, { minConfidence: 1e9 });
  assert.equal(noisy.ok, false);
  assert.equal(noisy.reason, 'tempo-unclear');
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /b\.state === 'ok' && C\.beatGridUsable\(b\.grid\) \? b\.grid : null/);
});

test('beat cache key v2: path + size + mtime + analyzer version', () => {
  const st = { size: 4096, mtimeMs: 1762700000123 };
  const k = C.beatCacheKey('C:/Music/Song.mp3', st);
  assert.equal(C.BEAT_CACHE_KEY_VERSION, 2);
  assert.equal(k, 'k2|c:\\music\\song.mp3|4096|m1762700000123|a' + C.BEAT_ANALYZER_VERSION);
  assert.equal(C.beatCacheKey('c:\\music\\SONG.mp3', st), k, 'same file, same key');
  assert.notEqual(C.beatCacheKey('C:/Music/Song.mp3', { ...st, size: 4097 }), k, 'size change misses');
  assert.notEqual(C.beatCacheKey('C:/Music/Song.mp3', { ...st, mtimeMs: st.mtimeMs + 1 }), k, 'same-size edit (new mtime) misses');
  assert.notEqual(C.beatCacheKey('C:/Music/Song.mp3', st, C.BEAT_ANALYZER_VERSION + 1), k, 'new analyzer misses');
  // mtime wins over a fingerprint; the fingerprint is only the no-stat fallback.
  assert.equal(C.beatCacheKey('C:/Music/Song.mp3', { ...st, fingerprint: 'deadbeef' }), k);
  assert.equal(C.beatCacheKey('a.mp3', { size: 10, fingerprint: 'deadbeef' }), 'k2|a.mp3|10|fdeadbeef|a' + C.BEAT_ANALYZER_VERSION);
  // Nothing to key on: no cache (never a size-only key).
  assert.equal(C.beatCacheKey('a.mp3', { size: 10 }), null);
  assert.equal(C.beatCacheKey('a.mp3', { size: 10, fingerprint: 'nothex!' }), null);
  assert.equal(C.beatCacheKey('a.mp3', 4096), null);
  assert.equal(C.beatCacheKey('a.mp3', null), null);
  assert.equal(C.beatCacheKey('', st), null);
  assert.equal(C.beatCacheKey('a.mp3', { size: 0, mtimeMs: 5 }), null);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /var BEAT_CACHE_KEY = 'sspBeatCacheV2';/);
});

test('track stat: File metadata first, then the Rust audio_file_stat reply', () => {
  assert.deepEqual({ ...C.trackStatFrom({ size: 10, mtimeMs: 20 }, { size: 1, mtime_ms: 2 }) }, { size: 10, mtimeMs: 20 });
  assert.deepEqual({ ...C.trackStatFrom({ path: 'C:/a.mp3' }, { size: 1234, mtime_ms: 1762700000000 }) }, { size: 1234, mtimeMs: 1762700000000 });
  assert.equal(C.trackStatFrom({ path: 'C:/a.mp3' }, null), null);
  assert.equal(C.trackStatFrom({ path: 'C:/a.mp3' }, { size: 1234, mtime_ms: 0 }), null);
  // Browser picks carry File.size / lastModified through the queue.
  const q = C.queueAddTracks(C.createAudioQueue(), [{ path: 'file:a.mp3:9', name: 'a.mp3', url: 'blob:x', size: 9, mtimeMs: 77 }]).queue;
  assert.equal(q.tracks[0].size, 9);
  assert.equal(q.tracks[0].mtimeMs, 77);
  // Fallback fingerprint: stable, and changes with head, tail or size.
  const head = new Uint8Array([1, 2, 3]), tail = new Uint8Array([9, 8]);
  const fp = C.beatFingerprint(head, tail, 100);
  assert.match(fp, /^[0-9a-f]{8}$/);
  assert.equal(C.beatFingerprint(new Uint8Array([1, 2, 3]), new Uint8Array([9, 8]), 100), fp);
  assert.notEqual(C.beatFingerprint(new Uint8Array([1, 2, 4]), tail, 100), fp);
  assert.notEqual(C.beatFingerprint(head, new Uint8Array([9, 7]), 100), fp);
  assert.notEqual(C.beatFingerprint(head, tail, 101), fp);
  assert.notEqual(C.beatFingerprint(tail, head, 100), C.beatFingerprint(head, tail, 100));
  assert.equal(C.BEAT_FINGERPRINT_BYTES, 65536);
  // Rust side: the command exists, is limited to registered audio files, and is permitted.
  const lib = fs.readFileSync(new URL('./src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.match(lib, /fn audio_file_stat\(path: String, allowed: State<'_, AllowedMedia>\)/);
  assert.match(lib, /audio_stat::stat_audio_path\(Path::new\(&path\), \|p\| is_path_allowed\(p, &allowed\)\)/);
  // The stat route returns fixed strings only: no canonicalize_path (its error names the path)
  // and no OS error text (which can carry the path).
  const rs = fs.readFileSync(new URL('./src-tauri/src/audio_stat.rs', import.meta.url), 'utf8');
  const route = lib.slice(lib.indexOf('fn audio_file_stat('), lib.indexOf('fn read_media_file('));
  assert.doesNotMatch(route, /canonicalize_path|to_string\(\)|format!/);
  assert.doesNotMatch(rs, /map_err\(\|e\|/);
  assert.match(rs, /map_err\(\|_\| ERR_NOT_RESOLVABLE\.to_string\(\)\)/);
  assert.match(rs, /map_err\(\|_\| ERR_STAT_FAILED\.to_string\(\)\)/);
  assert.match(lib, /generate_handler!\[[\s\S]*audio_file_stat,/);
  assert.match(rs, /pub mtime_ms: u64/);
  assert.match(rs, /if !allowed\(canonical\) \{\s*return Err/);
  assert.doesNotMatch(rs, /fs::read\(|File::open\(canonical/);
  const cap = JSON.parse(fs.readFileSync(new URL('./src-tauri/capabilities/default.json', import.meta.url), 'utf8'));
  assert.ok(cap.permissions.includes('allow-audio-file-stat'));
  const perm = fs.readFileSync(new URL('./src-tauri/permissions/launch.toml', import.meta.url), 'utf8');
  assert.match(perm, /identifier = "allow-audio-file-stat"[\s\S]*?commands\.allow = \["audio_file_stat"\]/);
});

test('beat results round-trip through the cache', () => {
  const k = C.beatCacheKey('C:/Music/Song.mp3', { size: 4096, mtimeMs: 1 });
  const r = C.analyzeBeats(clickTrack(120, 0.25, 40), 22050);
  assert.equal(r.ok, true);
  let store = C.beatCacheWrite({}, k, C.beatCacheEntry(r));
  store = C.parseBeatCache(JSON.stringify(store)); // survives localStorage
  const hit = C.beatCacheRead(store, k);
  assert.equal(hit.state, 'ok');
  for (const f of ['bpm', 'period', 'offset', 'beatsPerBar', 'barPhase', 'duration', 'confidence']) {
    assert.ok(Math.abs(hit.grid[f] - r.grid[f]) < 1e-9, f);
  }
  const s = { mode: 'beat', audioPaused: false, casting: false, now: 12.3, targetMs: 4000 };
  assert.equal(C.beatSnapDelay({ ...s, grid: hit.grid }), C.beatSnapDelay({ ...s, grid: r.grid }));
  // Unclear songs are cached too, so they aren't re-analysed either.
  const k2 = C.beatCacheKey('b.mp3', { size: 99, mtimeMs: 5 });
  store = C.beatCacheWrite(store, k2, C.beatCacheEntry({ ok: false, reason: 'tempo-unclear' }));
  assert.deepEqual({ ...C.beatCacheRead(store, k2) }, { state: 'unclear', reason: 'tempo-unclear' });
  // A stored grid under the bar reads back as unclear.
  store = C.beatCacheWrite(store, 'low', { ok: 1, bpm: 120, offset: 0, beatsPerBar: 4, barPhase: 0, duration: 60, confidence: 1.5 });
  assert.equal(C.beatCacheRead(store, 'low').state, 'unclear');
  assert.equal(C.beatCacheRead(store, 'missing'), null);
  assert.equal(C.beatCacheRead(store, '__proto__'), null);
  assert.deepEqual({ ...C.parseBeatCache('not json') }, {});
  assert.deepEqual({ ...C.parseBeatCache('[1]') }, {});
  // Bounded: oldest entries drop, a rewrite moves the key to newest.
  let big = {};
  for (let i = 0; i < 5; i++) big = C.beatCacheWrite(big, 'k' + i, { ok: 0 }, 3);
  assert.deepEqual(Object.keys(big), ['k2', 'k3', 'k4']);
  big = C.beatCacheWrite(big, 'k2', { ok: 0 }, 3);
  assert.deepEqual(Object.keys(big), ['k3', 'k4', 'k2']);
});

function loadAnalysisPump({ tauri, stat, cache = {}, statFails = false, fetchBytes = 300000 }) {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const src = html.slice(html.indexOf('  var analysisBusy = false;'), html.indexOf('  function currentGrid() {'));
  const log = [];
  const store = { ...cache };
  const bytes = new Uint8Array(fetchBytes).map((_, i) => i & 255);
  const sandbox = {
    C, console: { warn() {} }, Promise, setTimeout, log, store,
    q: C.queueAddTracks(C.createAudioQueue(), [tauri ? 'C:/Music/Song.mp3' : { path: 'file:s.mp3:1', name: 's.mp3', url: 'blob:s', ...(stat || {}) }]).queue,
    beats: Object.create(null), beatMode: 'beat',
    render() {},
    readBeatCache() { return { ...store }; },
    writeBeatCache(key, res) { log.push('write:' + key); store[key] = C.beatCacheEntry(res); },
    sspIsTauri() { return tauri; },
    tauriInvoke(cmd, args) {
      log.push('invoke:' + cmd);
      if (cmd === 'audio_file_stat') return statFails ? Promise.reject(new Error('path not in allowed set')) : Promise.resolve({ size: 4096, mtime_ms: 1762700000123 });
      return Promise.resolve([]);
    },
    srcFor(t) { return t.url || 'asset://' + t.path; },
    fetch(url) {
      log.push('fetch:' + url);
      return Promise.resolve({
        ok: true,
        blob() {
          return Promise.resolve({
            size: bytes.length,
            slice(a, b) { log.push('slice:' + a + '-' + b); return { arrayBuffer: () => Promise.resolve(bytes.slice(a, b).buffer) }; },
            arrayBuffer() { log.push('read-body'); return Promise.resolve(bytes.buffer); },
          });
        },
        arrayBuffer() { log.push('read-body'); return Promise.resolve(bytes.buffer); },
      });
    },
    window: { OfflineAudioContext: function () { this.decodeAudioData = () => { log.push('decode'); return Promise.reject(new Error('stub')); }; } },
  };
  vm.runInNewContext(src + '\nthis.pumpAnalysis = pumpAnalysis;', sandbox);
  return sandbox;
}
const settle = () => new Promise((r) => setTimeout(r, 20));
const okEntry = (r) => C.beatCacheEntry(r);

test('a cache hit reads no file bytes: the cache is checked before the fetch', async () => {
  const r = C.analyzeBeats(clickTrack(120, 0.25, 40), 22050);
  // Tauri: stat via audio_file_stat (size + mtime), hit → no fetch, no read, no decode.
  const key = C.beatCacheKey('C:/Music/Song.mp3', { size: 4096, mtimeMs: 1762700000123 });
  let sb = loadAnalysisPump({ tauri: true, cache: { [key]: okEntry(r) } });
  sb.pumpAnalysis();
  await settle();
  assert.deepEqual(sb.log, ['invoke:register_allowed_paths', 'invoke:audio_file_stat']);
  assert.equal(sb.beats['C:/Music/Song.mp3'].state, 'ok');
  // Browser: File.size + lastModified on the track, hit → nothing at all.
  const bkey = C.beatCacheKey('file:s.mp3:1', { size: 5000, mtimeMs: 42 });
  sb = loadAnalysisPump({ tauri: false, stat: { size: 5000, mtimeMs: 42 }, cache: { [bkey]: okEntry(r) } });
  sb.pumpAnalysis();
  await settle();
  assert.deepEqual(sb.log, []);
  assert.equal(sb.beats['file:s.mp3:1'].state, 'ok');
  // Miss with a stat: fetch, read, decode (stub fails) — one fetch, no fingerprint slices.
  sb = loadAnalysisPump({ tauri: true });
  sb.pumpAnalysis();
  await settle();
  assert.deepEqual(sb.log, ['invoke:register_allowed_paths', 'invoke:audio_file_stat', 'fetch:asset://C:/Music/Song.mp3', 'read-body', 'decode']);
  // No stat (refused): last-resort head + tail fingerprint; a hit then skips the body read.
  const fp = C.beatFingerprint(new Uint8Array(65536).map((_, i) => i & 255),
    new Uint8Array(300000).map((_, i) => i & 255).slice(300000 - 65536), 300000);
  const fkey = C.beatCacheKey('C:/Music/Song.mp3', { size: 300000, fingerprint: fp });
  sb = loadAnalysisPump({ tauri: true, statFails: true, cache: { [fkey]: okEntry(r) } });
  sb.pumpAnalysis();
  await settle();
  assert.deepEqual(sb.log, ['invoke:register_allowed_paths', 'invoke:audio_file_stat', 'fetch:asset://C:/Music/Song.mp3', 'slice:0-65536', 'slice:234464-300000']);
  assert.equal(sb.beats['C:/Music/Song.mp3'].state, 'ok');
  // Source order: stat and cache lookup come before the fetch.
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const pump = html.slice(html.indexOf('function pumpAnalysis()'), html.indexOf('function currentGrid()'));
  const statAt = pump.indexOf('statTrack(t).then');
  const hitAt = pump.indexOf('C.beatCacheRead(readBeatCache(), cacheKey)');
  const fetchAt = pump.indexOf('return fetchTrackBlob(t)');
  assert.ok(statAt > 0 && hitAt > statAt && fetchAt > hitAt, 'stat → cache lookup → fetch');
  assert.match(pump, /if \(hit\) \{ finish\(hit\); return; \}/);
  assert.match(pump, /writeBeatCache\(cacheKey, res\);/);
  assert.match(pump, /writeBeatCache\(cacheKey, \{ ok: false, reason: 'too-long' \}\);/);
  assert.doesNotMatch(html, /buf\.byteLength/);
  // Songs are registered with Rust when added and when restored, so the stat can answer.
  assert.match(html, /registerSongs\(q\.tracks\.map\(function \(t\) \{ return t\.path; \}\)\);/);
  assert.match(html, /registerSongs\(r\.queue\.tracks\.slice\(q\.tracks\.length\)/);
  assert.match(html, /size: f\.size, mtimeMs: f\.lastModified/);
});

test('sync offset shifts slide changes later by the speaker lag, clamped and saved', () => {
  assert.equal(C.clampSyncOffsetMs('120'), 120);
  assert.equal(C.clampSyncOffsetMs(123), 120);
  assert.equal(C.clampSyncOffsetMs(9999), C.SYNC_OFFSET_MAX_MS);
  assert.equal(C.clampSyncOffsetMs(-9999), C.SYNC_OFFSET_MIN_MS);
  assert.equal(C.clampSyncOffsetMs(null), 0);
  assert.equal(C.clampSyncOffsetMs('junk'), 0);
  assert.equal(C.clampSyncOffsetMs(undefined), 0);
  const grid = C.buildBeatGrid({ bpm: 120, offset: 0, duration: 300, confidence: 5 });
  const base = { mode: 'beat', audioPaused: false, casting: false, grid, targetMs: 3000 };
  for (const off of [0, 80, 150, -100]) {
    for (const now of [10, 10.13, 47.71]) {
      const ms = C.beatSnapDelay({ ...base, now, offsetMs: off });
      // The change lands where a beat is heard: (now + delay) - lag is on the grid.
      const heard = now + ms / 1000 - off / 1000;
      const ph = ((heard % 0.5) + 0.5) % 0.5;
      assert.ok(Math.min(ph, 0.5 - ph) < 0.002, `off ${off} now ${now}: ${ms}`);
      assert.ok(ms >= 1500 && ms <= 4500);
    }
  }
  // No offset means exactly the old behaviour.
  assert.equal(C.beatSnapDelay({ ...base, now: 10.13 }), C.beatSnapDelay({ ...base, now: 10.13, offsetMs: 0 }));
  // Off, casting and paused ignore the offset.
  assert.equal(C.beatSnapDelay({ ...base, mode: 'off', now: 10, offsetMs: 200 }), 3000);
  assert.equal(C.beatSnapDelay({ ...base, casting: true, now: 10, offsetMs: 200 }), 3000);
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /<input type="range" id="musicOffset" min="-200" max="400" step="10"/);
  assert.match(html, /var OFFSET_KEY = 'sspBeatOffsetV1';/);
  assert.match(html, /localStorage\.setItem\(OFFSET_KEY, String\(syncOffsetMs\)\)/);
  assert.match(html, /el\('musicOffsetRow'\)\.hidden = beatMode === 'off';/);
  // "Saved" stays on the label across re-renders while the value matches what was stored.
  assert.match(html, /\(savedOffsetMs === syncOffsetMs \? ' \\u00b7 Saved' : ''\)/);
  assert.equal((html.match(/el\('musicOffsetLbl'\)\.textContent = offsetLabel\(\);/g) || []).length, 3);
});

/* ==========================================================================
   Phase 2 PR A: 3D music-reactive particles unit tests
   ========================================================================== */

test('particles: computeHeuristicDepth returns normalized [0, 1] depth, deterministic, center subject > dark corner', () => {
  const w = 32, h = 24;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x - w * 0.5) / (w * 0.25);
      const dy = (y - h * 0.58) / (h * 0.25);
      const inSubject = (dx * dx + dy * dy) < 1;
      const v = inSubject ? 235 : 20;
      const p = (y * w + x) * 4;
      rgba[p] = v; rgba[p + 1] = v; rgba[p + 2] = v; rgba[p + 3] = 255;
    }
  }
  const d1 = C.computeHeuristicDepth(rgba, w, h);
  const d2 = C.computeHeuristicDepth(rgba, w, h);
  assert.equal(d1.width, w);
  assert.equal(d1.height, h);
  assert.equal(d1.source, 'heuristic');
  assert.equal(d1.data.length, w * h);
  let minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < d1.data.length; i++) {
    assert.ok(Number.isFinite(d1.data[i]), 'depth must be finite');
    assert.ok(d1.data[i] >= 0 && d1.data[i] <= 1, 'depth in [0, 1]');
    assert.equal(d1.data[i], d2.data[i], 'deterministic output');
    if (d1.data[i] < minV) minV = d1.data[i];
    if (d1.data[i] > maxV) maxV = d1.data[i];
  }
  assert.ok(minV <= 0.01 && maxV >= 0.99, 'spans [0, 1]');
  const centerIdx = Math.floor(h * 0.58) * w + Math.floor(w * 0.5);
  assert.ok(d1.data[centerIdx] > d1.data[0] + 0.3, 'bright center subject sits closer than dark corner');
});

test('particles: computeHeuristicDepth handles 0x0, 1x1, extreme aspect ratios, and flat images', () => {
  const empty = C.computeHeuristicDepth(new Uint8ClampedArray(0), 0, 0);
  assert.equal(empty.data.length, 0);

  const one = C.computeHeuristicDepth(new Uint8ClampedArray([100, 120, 140, 255]), 1, 1);
  assert.equal(one.width, 1);
  assert.equal(one.height, 1);
  assert.equal(one.data[0], 0.5);

  const wide = new Uint8ClampedArray(120 * 1 * 4);
  for (let i = 0; i < 120; i++) { wide[i * 4] = i * 2; wide[i * 4 + 3] = 255; }
  const dWide = C.computeHeuristicDepth(wide, 120, 1);
  assert.equal(dWide.data.length, 120);
  assert.ok(dWide.data.every((v) => Number.isFinite(v) && v >= 0 && v <= 1));

  const tall = new Uint8ClampedArray(1 * 120 * 4);
  for (let i = 0; i < 120; i++) { tall[i * 4 + 1] = i * 2; tall[i * 4 + 3] = 255; }
  const dTall = C.computeHeuristicDepth(tall, 1, 120);
  assert.equal(dTall.data.length, 120);
  assert.ok(dTall.data.every((v) => Number.isFinite(v) && v >= 0 && v <= 1));

  // Uniform flat image with zero prior weight -> constant 0.5 without NaN
  const flat = new Uint8ClampedArray(8 * 8 * 4).fill(128);
  const dFlat = C.computeHeuristicDepth(flat, 8, 8, { priorWeight: 0 });
  assert.ok(dFlat.data.every((v) => Math.abs(v - 0.5) < 1e-6));
});

test('particles: flatDepthMap, depthCacheKey, and bounded LRU cache', () => {
  const f = C.flatDepthMap(4, 3, 0.4);
  assert.equal(f.source, 'flat');
  assert.equal(f.data.length, 12);
  assert.ok(f.data.every((v) => Math.abs(v - 0.4) < 1e-6));

  const k1 = C.depthCacheKey({ id: 'a.jpg', size: 1024, lastModified: 99, width: 256, height: 144 });
  const k2 = C.depthCacheKey({ id: 'a.jpg', size: 1024, lastModified: 99, width: 256, height: 144 });
  const k3 = C.depthCacheKey({ id: 'b.jpg', size: 1024, lastModified: 99, width: 256, height: 144 });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);

  const cache = C.createDepthCache(2);
  cache.set('k1', { id: 1 });
  cache.set('k2', { id: 2 });
  assert.equal(cache.size(), 2);
  // Touch k1 so k2 becomes least-recently-used
  assert.deepEqual(cache.get('k1'), { id: 1 });
  cache.set('k3', { id: 3 });
  assert.equal(cache.size(), 2);
  assert.equal(cache.has('k2'), false);
  assert.equal(cache.has('k1'), true);
  assert.equal(cache.has('k3'), true);
});

test('particles: extractAudioBands separates synthetic bass (60 Hz), mid (700 Hz), and treble (5000 Hz)', () => {
  const sr = 22050;
  const dur = 1.0;
  const n = Math.floor(sr * dur);
  function makeSine(freq) {
    const buf = new Float32Array(n);
    for (let i = 0; i < n; i++) buf[i] = Math.sin(2 * Math.PI * freq * i / sr);
    return buf;
  }
  function meanMid(arr) {
    let s = 0, c = 0;
    for (let i = Math.floor(arr.length * 0.3); i < arr.length; i++) { s += arr[i]; c++; }
    return s / Math.max(1, c);
  }
  // Mixed signal where bass is active in first third, mid in second third, treble in last third
  const mix = new Float32Array(n * 3);
  const sBass = makeSine(60), sMid = makeSine(700), sTreble = makeSine(5000);
  mix.set(sBass, 0);
  mix.set(sMid, n);
  mix.set(sTreble, n * 2);

  const bands = C.extractAudioBands(mix, sr, { fps: 50 });
  assert.equal(bands.fps, 50);
  assert.ok(bands.frames >= 145);

  const fBass = bands.bass.slice(15, 45);
  const fMidInBass = bands.mid.slice(15, 45);
  const fTrebInBass = bands.treble.slice(15, 45);
  assert.ok(meanMid(fBass) > meanMid(fMidInBass) * 1.5, '60 Hz drives bass more than mid');
  assert.ok(meanMid(fBass) > meanMid(fTrebInBass) * 3.0, '60 Hz drives bass much more than treble');

  const fMid = bands.mid.slice(65, 95);
  const fBassInMid = bands.bass.slice(65, 95);
  assert.ok(meanMid(fMid) > meanMid(fBassInMid) * 1.5, '700 Hz drives mid more than bass');

  const fTreb = bands.treble.slice(115, 145);
  const fBassInTreb = bands.bass.slice(115, 145);
  assert.ok(meanMid(fTreb) > meanMid(fBassInTreb) * 4.0, '5000 Hz drives treble much more than bass');
});

test('particles: extractAudioBands handles silence and empty input safely', () => {
  const empty = C.extractAudioBands(new Float32Array(0), 22050);
  assert.equal(empty.frames, 0);
  assert.equal(empty.bass.length, 0);

  const silence = C.extractAudioBands(new Float32Array(22050), 22050, { fps: 50 });
  assert.equal(silence.frames, 50);
  assert.ok(silence.bass.every((v) => v === 0));
  assert.ok(silence.mid.every((v) => v === 0));
  assert.ok(silence.treble.every((v) => v === 0));
});

test('particles: sampleAudioFeatures uses #49 beat grid, respects syncOffsetMs, and provides safe fallbacks', () => {
  const grid = C.buildBeatGrid({ bpm: 120, offset: 0.0, duration: 60, confidence: 5 });
  const track = {
    fps: 10,
    duration: 1,
    frames: 10,
    bass: new Float32Array([0.1, 0.2, 0.4, 0.8, 0.6, 0.3, 0.2, 0.1, 0.5, 0.9]),
    mid: new Float32Array(10).fill(0.5),
    treble: new Float32Array(10).fill(0.25),
    onset: new Float32Array([0, 0, 0.7, 0.9, 0.2, 0, 0, 0, 0.6, 0.8])
  };

  // Exactly on beat (t = 0.5s for 120 BPM): beatPulse ≈ 1.0
  const onBeat = C.sampleAudioFeatures({ track, grid, now: 0.5, offsetMs: 0, playing: true });
  assert.equal(onBeat.ambient, false);
  assert.ok(onBeat.beatPulse > 0.95, 'beatPulse peaks on beat');
  assert.ok(Math.abs(onBeat.mid - 0.5) < 1e-5);

  // Between beats (t = 0.8s, 300ms after 0.5s beat): decayed
  const offBeat = C.sampleAudioFeatures({ track, grid, now: 0.8, offsetMs: 0, playing: true });
  assert.ok(offBeat.beatPulse < 0.15, 'beatPulse decays between beats');

  // With +100ms speaker lag offset: now = 0.6s corresponds to heard t = 0.5s (on beat)
  const shifted = C.sampleAudioFeatures({ track, grid, now: 0.6, offsetMs: 100, playing: true });
  assert.ok(shifted.beatPulse > 0.95, 'syncOffsetMs shifts heard beat time');

  // Without usable grid: falls back to track.onset
  const noGrid = C.sampleAudioFeatures({ track, grid: null, now: 0.3, playing: true });
  assert.ok(Math.abs(noGrid.beatPulse - 0.9) < 0.05);

  // Paused or no track: safe zero/ambient fallback
  const paused = C.sampleAudioFeatures({ track, grid, now: 0.5, playing: false });
  assert.equal(paused.ambient, true);
  assert.equal(paused.bass, 0);
  assert.equal(paused.beatPulse, 0);

  const noMusic = C.sampleAudioFeatures({ track: null, grid: null, now: 1.0, playing: true });
  assert.equal(noMusic.ambient, true);
  assert.equal(noMusic.bass, 0);
});

test('particles: quality tier stepping and auto-FPS downgrade guard', () => {
  assert.equal(C.stepParticleQuality('high', -1), 'medium');
  assert.equal(C.stepParticleQuality('medium', -1), 'low');
  assert.equal(C.stepParticleQuality('low', -1), 'low');
  assert.equal(C.stepParticleQuality('low', 1), 'medium');
  assert.equal(C.stepParticleQuality('high', 1), 'high');

  const guard = C.createFpsGuard({ initialTier: 'high', auto: true, thresholdMs: 20, windowMs: 2000 });
  // Fast frames (~14 ms) over 2.5 s should NOT downgrade
  let t = 0;
  for (let i = 0; i < 180; i++) {
    t += 14;
    const r = guard.recordFrame(14, t);
    assert.equal(r.downgraded, false);
  }
  assert.equal(guard.getState().tier, 'high');

  // Slow frames (28 ms) over 2.1 s SHOULD downgrade high -> medium
  let downgradedToMed = false;
  for (let i = 0; i < 90; i++) {
    t += 28;
    const r = guard.recordFrame(28, t);
    if (r.downgraded) downgradedToMed = true;
  }
  assert.equal(downgradedToMed, true);
  assert.equal(guard.getState().tier, 'medium');

  // Continued slow frames (30 ms) over another 2.1 s SHOULD downgrade medium -> low
  let downgradedToLow = false;
  for (let i = 0; i < 80; i++) {
    t += 30;
    const r = guard.recordFrame(30, t);
    if (r.downgraded) downgradedToLow = true;
  }
  assert.equal(downgradedToLow, true);
  assert.equal(guard.getState().tier, 'low');

  // Manual override disables auto-downgrade
  guard.setTier('high', true);
  assert.equal(guard.getState().auto, false);
  for (let i = 0; i < 90; i++) {
    t += 35;
    const r = guard.recordFrame(35, t);
    assert.equal(r.downgraded, false);
  }
  assert.equal(guard.getState().tier, 'high');
});

test('particles: computeMorphProgress, planBeatMorphStart, and clampParticleOrbit', () => {
  const start = C.computeMorphProgress({ elapsedMs: 0, durationMs: 600, beatAligned: true, beatPeakFrac: 0.4 });
  assert.equal(start.mix, 0);
  assert.equal(start.scatter, 0);

  const end = C.computeMorphProgress({ elapsedMs: 600, durationMs: 600, beatAligned: true, beatPeakFrac: 0.4 });
  assert.equal(end.mix, 1);
  assert.equal(end.scatter, 0);

  // Peak scatter lands near beatPeakFrac (0.4 * 600 = 240 ms)
  const atPeak = C.computeMorphProgress({ elapsedMs: 240, durationMs: 600, beatAligned: true, beatPeakFrac: 0.4 });
  const offPeak = C.computeMorphProgress({ elapsedMs: 480, durationMs: 600, beatAligned: true, beatPeakFrac: 0.4 });
  assert.ok(atPeak.scatter > 0.9, 'scatter peaks at beatPeakFrac');
  assert.ok(atPeak.scatter > offPeak.scatter * 2, 'beat-aligned scatter concentrates around beat');

  // Unaligned fallback peaks smoothly at 0.5
  const mid = C.computeMorphProgress({ elapsedMs: 300, durationMs: 600, beatAligned: false });
  assert.ok(Math.abs(mid.scatter - 1) < 1e-6);

  // planBeatMorphStart aligns beatPeakFrac to upcoming beat within transition window
  const grid = C.buildBeatGrid({ bpm: 120, offset: 0, duration: 60, confidence: 5 });
  const plan = C.planBeatMorphStart({ nowSec: 1.25, offsetMs: 0, grid, durationMs: 600 });
  assert.equal(plan.beatAligned, true);
  // Next beat is at 1.5s -> 250ms away -> 250/600 ≈ 0.4167
  assert.ok(Math.abs(plan.beatPeakFrac - 250 / 600) < 0.02);

  // Orbit clamp
  const clamped = C.clampParticleOrbit({ yawDeg: 90, pitchDeg: -80, zoom: 10 });
  assert.equal(clamped.yawDeg, C.PARTICLE_ORBIT_LIMITS.maxYawDeg);
  assert.equal(clamped.pitchDeg, -C.PARTICLE_ORBIT_LIMITS.maxPitchDeg);
  assert.equal(clamped.zoom, C.PARTICLE_ORBIT_LIMITS.maxZoom);
});

test('particles: SlideShowPro.html wires mode off by default, avoids live AnalyserNode, and handles fallbacks', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /<canvas id="particleCanvas"/);
  assert.match(html, /id="bparticles"[^>]*aria-pressed="false"/);
  assert.match(html, /var enabled = false;/);
  assert.doesNotMatch(html, /createMediaElementSource/);
  assert.match(html, /webglcontextlost/);
  assert.match(html, /C\.flatDepthMap/);
  assert.match(html, /window\.sspParticlesHook\('slide'/);
});

test('particles: stage keep lists keep particleCanvas, particleHud, particleDebug (QA #67 blocker)', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const ids = ['particleCanvas', 'particleHud', 'particleDebug'];

  // STAGE_KEEP_IDS used by clearStageSlides() on every normal open / build()
  const keepMatch = html.match(/const STAGE_KEEP_IDS = new Set\(\[([^\]]*)\]\);/);
  assert.ok(keepMatch, 'STAGE_KEEP_IDS present');
  const keepIds = keepMatch[1].split(',').map(s => s.trim().replace(/^'|'$/g, '')).filter(Boolean);
  for (const id of ids) assert.ok(keepIds.includes(id), 'STAGE_KEEP_IDS keeps ' + id);
  for (const id of ['fnov', 'watchbadge', 'maxcomp', 'maxcomp2', 'cropbar', 'cropbox', 'cropnotice']) {
    assert.ok(keepIds.includes(id), 'STAGE_KEEP_IDS still keeps ' + id);
  }
  assert.match(html, /\[\.\.\.stage\.children\]\.forEach\(c => \{ if \(!STAGE_KEEP_IDS\.has\(c\.id\)\) c\.remove\(\); \}\);/);

  // "Load new files" (bru) handler #stage keep list
  const bruStart = html.indexOf("g('bru').onclick = function()");
  assert.ok(bruStart > 0, 'bru handler present');
  const bruBody = html.slice(bruStart, html.indexOf('\n};', bruStart));
  const bruClear = bruBody.split('\n').find(l => l.includes('[...stage.children]'));
  assert.ok(bruClear, 'bru clears #stage children');
  for (const id of ids) assert.ok(bruClear.includes("c.id !== '" + id + "'"), 'bru keep list keeps ' + id);
  assert.match(bruBody, /resetForNewFiles\(\)/, 'bru turns Particle Mode off');

  // No other #stage child-clearing path strips the particle elements
  const stageClears = html.split('\n').filter(l => /stage\.children/.test(l) && /\.remove\(\)/.test(l));
  assert.equal(stageClears.length, 2, 'exactly two #stage child-clearing paths');

  // Particle elements are declared inside #stage
  const stageOpen = html.indexOf('<div id="stage"');
  assert.ok(stageOpen > 0);
  for (const id of ids) assert.ok(html.indexOf('id="' + id + '"') > stageOpen, id + ' declared after #stage opens');
});

test('particles: 3D-mode keys are consumed in capture phase; detached canvas guard; energyTracks bounded', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /e\.stopImmediatePropagation\(\);\s*\}, true\);/, 'particle keydown uses capture + stopImmediatePropagation');
  assert.match(html, /function canvasDetached\(\) \{\s*return !canvas \|\| !canvas\.isConnected;/);
  assert.match(html, /ENERGY_TRACKS_MAX = 24/);
  assert.doesNotMatch(html, /energyTracks\[(p|path)\] = C\.extractAudioBands/, 'all energy writes go through the bounded helper');
  assert.match(html, /window\.sspMusicClearEnergyTracks/);
});

/* ============================================================================
   Phase 2 (PR B) unit tests
   ============================================================================ */

test('particles PR B: createEnergyTrackCache implements true LRU eviction', () => {
  const cache = C.createEnergyTrackCache(3);
  cache.set('a', { id: 'a' });
  cache.set('b', { id: 'b' });
  cache.set('c', { id: 'c' });
  // Touch 'a' via get() so 'b' becomes least-recently-used
  assert.deepEqual(cache.get('a'), { id: 'a' });
  cache.set('d', { id: 'd' });
  assert.equal(cache.size(), 3);
  assert.equal(cache.has('b'), false, 'least-recently-used entry evicted');
  assert.equal(cache.has('a'), true, 'recently read entry kept');
  assert.deepEqual(cache.keys(), ['c', 'a', 'd']);
  // Re-setting existing key refreshes recency without growing size
  cache.set('c', { id: 'c2' });
  assert.deepEqual(cache.keys(), ['a', 'd', 'c']);
  cache.clear();
  assert.equal(cache.size(), 0);
});

test('particles PR B: isQaModeEnabled gates setTestAudioOverride', () => {
  assert.equal(C.isQaModeEnabled({}), false);
  assert.equal(C.isQaModeEnabled({ qaGlobal: false, search: '' }), false);
  assert.equal(C.isQaModeEnabled({ qaGlobal: false, search: '?qa=0' }), false);
  assert.equal(C.isQaModeEnabled({ qaGlobal: true, search: '' }), true);
  assert.equal(C.isQaModeEnabled({ qaGlobal: false, search: '?foo=bar&qa=1' }), true);
  assert.equal(C.isQaModeEnabled({ qaGlobal: false, search: '?qa=true' }), true);
});

test('particles PR B: shouldInterceptParticleKey skips when shortcut editor is listening or open', () => {
  const base = {
    enabled: true,
    detached: false,
    targetTag: 'BODY',
    isContentEditable: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shortcutEditorListening: false,
    shortcutEditorOpen: false
  };
  for (const k of ['r', 'R', '[', ']']) {
    assert.equal(C.shouldInterceptParticleKey({ ...base, key: k }), true, 'intercepts ' + k);
    assert.equal(C.shouldInterceptParticleKey({ ...base, key: k, shortcutEditorListening: true }), false, 'skips while listening for ' + k);
    assert.equal(C.shouldInterceptParticleKey({ ...base, key: k, shortcutEditorOpen: true }), false, 'skips while shortcut editor open for ' + k);
    assert.equal(C.shouldInterceptParticleKey({ ...base, key: k, enabled: false }), false, 'skips when 3D OFF');
    assert.equal(C.shouldInterceptParticleKey({ ...base, key: k, targetTag: 'INPUT' }), false, 'skips in INPUT');
  }
  assert.equal(C.shouldInterceptParticleKey({ ...base, key: 'ArrowRight' }), false, 'never blocks slide navigation');
  assert.equal(C.shouldInterceptParticleKey({ ...base, key: 'ArrowLeft' }), false, 'never blocks slide navigation');
});

test('particles PR B: depth model dims, preprocessing, and postprocessing', () => {
  const d1 = C.computeDepthInputDims(1920, 1080, 252, 14);
  assert.equal(d1.width % 14, 0);
  assert.equal(d1.height % 14, 0);
  assert.ok(d1.width <= 252 && d1.height <= 252);
  assert.equal(d1.width, 252);
  assert.equal(d1.height, 140);

  const rgba = new Uint8ClampedArray([
    255, 0, 0, 255,
    0, 255, 0, 255,
    0, 0, 255, 255,
    128, 128, 128, 255
  ]);
  const nchw = C.preprocessDepthImage(rgba, 2, 2);
  assert.equal(nchw.length, 12);
  // Pixel 0 R=1.0 -> (1 - 0.485) / 0.229 ≈ 2.2489
  assert.ok(Math.abs(nchw[0] - (1 - 0.485) / 0.229) < 1e-4);
  // Pixel 1 G=1.0 -> channel 1 offset 4 + 1 = 5
  assert.ok(Math.abs(nchw[5] - (1 - 0.456) / 0.224) < 1e-4);

  const raw = new Float32Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  const dm = C.postprocessDepthOutput(raw, 5, 2, { clipPercentile: 0 });
  assert.equal(dm.source, 'ai-depth-v2-small');
  assert.equal(dm.data.length, 10);
  assert.ok(Math.abs(dm.data[0] - 0) < 1e-5);
  assert.ok(Math.abs(dm.data[9] - 1) < 1e-5);

  // Flat / NaN guard
  const flat = C.postprocessDepthOutput(new Float32Array([NaN, NaN, NaN, NaN]), 2, 2);
  assert.equal(flat.span, 0);
  assert.ok(Array.from(flat.data).every(v => v === 0.5));
});

test('particles PR B: scripts/depth-model.pin.json passes manifest & SHA-256 validation', () => {
  const pin = JSON.parse(fs.readFileSync(new URL('./scripts/depth-model.pin.json', import.meta.url), 'utf8'));
  const res = C.validateDepthPinManifest(pin);
  assert.equal(res.ok, true, 'manifest errors: ' + res.errors.join('; '));
  assert.equal(pin.model.license, 'Apache-2.0');
  assert.equal(pin.runtime.license, 'MIT');

  const bad = C.validateDepthPinManifest({ model: { license: 'CC-BY-NC-4.0', url: 'http://bad', sha256: 'short', bytes: 0 }, runtime: {} });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length >= 4);
});

test('particles PR B: deterministic offline MP4 render timeline math', () => {
  const plan = C.computeParticleRenderPlan({
    preset: '720p30',
    slideCount: 3,
    slideDurationMs: 2000,
    transitionMs: 500
  });
  assert.equal(plan.width, 1280);
  assert.equal(plan.height, 720);
  assert.equal(plan.fps, 30);
  assert.equal(plan.durationSec, 6);
  assert.equal(plan.totalFrames, 180);

  const f0 = C.frameToTimelineState(0, plan);
  assert.equal(f0.tSec, 0);
  assert.equal(f0.slideIndex, 0);
  assert.equal(f0.inTransition, false);

  // At t = 1.75s (frame 52.5 -> frame 53 = 1.7667s), inside transition 1.5s..2.0s of slide 0 -> 1
  const fTrans = C.frameToTimelineState(53, plan);
  assert.equal(fTrans.slideIndex, 0);
  assert.equal(fTrans.nextSlideIndex, 1);
  assert.equal(fTrans.inTransition, true);
  assert.ok(fTrans.morphMix > 0 && fTrans.morphMix < 1);
  assert.ok(fTrans.morphScatter > 0);

  // Last frame stays on final slide without transition
  const fLast = C.frameToTimelineState(179, plan);
  assert.equal(fLast.slideIndex, 2);
  assert.equal(fLast.inTransition, false);
});

test('particles PR B: SlideShowPro.html & Tauri permissions wiring checks', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.match(html, /id="particleDepthMode"/);
  assert.match(html, /id="particleRenderBtn"/);
  assert.match(html, /id="cast3dRender"/);
  assert.ok(html.includes("DEPTH_ASSET_BASE = './vendor/depth/'"));
  assert.ok(html.includes('C.createEnergyTrackCache(ENERGY_TRACKS_MAX)'));
  assert.ok(html.includes('C.shouldInterceptParticleKey('));
  assert.ok(html.includes('if (!qaModeActive()) return false;'));
  assert.match(html, /renderAtTime: renderAtTime/);
  assert.match(html, /renderMp4: renderMp4/);

  // Ensure zero external URLs or innerHTML/eval in the particle module
  const pStart = html.indexOf('/* Phase 2 PR A');
  const pSection = html.slice(html.indexOf("var canvas = document.getElementById('particleCanvas');"));
  assert.doesNotMatch(pSection, /https?:\/\//i, 'no external URLs in particle runtime');
  assert.doesNotMatch(pSection, /\.innerHTML\s*=/, 'no innerHTML in particle runtime');
  assert.doesNotMatch(pSection, /\beval\s*\(/, 'no eval in particle runtime');

  // Verify Tauri command permissions match lib.rs
  const lib = fs.readFileSync(new URL('./src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const perms = fs.readFileSync(new URL('./src-tauri/permissions/launch.toml', import.meta.url), 'utf8');
  const caps = fs.readFileSync(new URL('./src-tauri/capabilities/default.json', import.meta.url), 'utf8');
  for (const [cmd, perm] of [
    ['particle_render_start', 'allow-particle-render-start'],
    ['particle_render_frame', 'allow-particle-render-frame'],
    ['particle_render_finish', 'allow-particle-render-finish'],
    ['particle_render_cancel', 'allow-particle-render-cancel'],
  ]) {
    assert.ok(lib.includes('fn ' + cmd + '('), 'lib.rs defines ' + cmd);
    assert.ok(perms.includes('identifier = "' + perm + '"'), 'launch.toml has ' + perm);
    assert.ok(caps.includes('"' + perm + '"'), 'default.json has ' + perm);
  }
});

// ---- Phase 2 PR B.1: pre-release polish wiring ----
test('particles PR B.1: page unload cancels an active particle render session (beforeunload/pagehide)', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  const m = html.match(/function cancelRenderOnPageUnload\(\) \{[\s\S]*?\n  \}/);
  assert.ok(m, 'cancelRenderOnPageUnload defined');
  assert.ok(m[0].includes("invokeTauri('particle_render_cancel', { sessionId: sid })"));
  assert.ok(m[0].includes('if (!sid) return false;'), 'no-op when no render is active');
  assert.ok(html.includes("window.addEventListener('beforeunload', cancelRenderOnPageUnload);"));
  assert.ok(html.includes("window.addEventListener('pagehide', cancelRenderOnPageUnload);"));
  assert.ok(html.includes('cancelRenderOnPageUnload: cancelRenderOnPageUnload'));
});

test('particles PR B.1: Cast render uses a relative name that Rust resolves into the app temp cast dir', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.ok(html.includes("outputPath = 'SlideX-3D-Particles-Cast-' + Date.now() + '.mp4';"));
  assert.ok(html.includes('if (res && !res.output_path && res.outputPath) res.output_path = res.outputPath;'));
  assert.ok(html.includes('window.sspCastLoadRenderedMp4(res.output_path)'));
  const rs = fs.readFileSync(new URL('./src-tauri/src/particle_render.rs', import.meta.url), 'utf8');
  assert.ok(rs.includes('pub const CAST_DIR_NAME: &str = "slidex-particle-cast";'));
  assert.ok(rs.includes('std::env::temp_dir().join(CAST_DIR_NAME)'));
  assert.ok(rs.includes('let out = resolve_output_path(&output_path)?.path;'));
  assert.ok(rs.includes('Self::reap_stale_locked(&mut guard, DEFAULT_STALE_SESSION_TTL);'));
  assert.ok(!rs.includes('fs::create_dir_all(parent)'), 'no arbitrary parent dir creation');
});

test('particles PR B.1: missing offline depth bundle falls back quietly (no ort script injection)', () => {
  const html = fs.readFileSync(new URL('./SlideShowPro.html', import.meta.url), 'utf8');
  assert.ok(html.includes('<script src="vendor/depth-bundle.js"></script>'));
  const loader = html.match(/function loadLocalOrtScript\(\) \{[\s\S]*?\n  \}/);
  assert.ok(loader, 'loadLocalOrtScript defined');
  const guardIdx = loader[0].indexOf('if (depthBundleFlag() !== true)');
  const injectIdx = loader[0].indexOf("document.createElement('script')");
  assert.ok(guardIdx > 0 && injectIdx > guardIdx, 'bundle flag is checked before injecting ort script');
  const sync = fs.readFileSync(new URL('./scripts/sync-ui.mjs', import.meta.url), 'utf8');
  assert.ok(sync.includes('window.__SLIDEX_DEPTH_BUNDLE__ = ${depthBundlePresent'));
  assert.ok(sync.includes("writeFileSync(join(destDir, 'vendor', 'depth-bundle.js'), depthFlagJs);"));
  const ignore = fs.readFileSync(new URL('./.gitignore', import.meta.url), 'utf8');
  assert.ok(ignore.includes('vendor/depth-bundle.js'));
});
