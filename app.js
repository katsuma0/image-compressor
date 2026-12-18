(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const els = {
    drop: $('drop'), file: $('file'), picked: $('picked'), pasteBtn: $('pasteBtn'),
    target: $('target'), unit: $('unit'), presets: $('presets'), allowResize: $('allowResize'),
    go: $('go'), status: $('status'), result: $('result'),
    origSize: $('origSize'), origDim: $('origDim'), origFmt: $('origFmt'),
    outSize: $('outSize'), outDim: $('outDim'), outFmt: $('outFmt'),
    note: $('note'), download: $('download'), shareBtn: $('shareBtn'),
    origImg: $('origImg'), outImg: $('outImg'),
  };

  // iOS Safari refuses canvases larger than about 16.7 million pixels.
  const MAX_PIXELS = 16_000_000;
  const LABELS = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/avif': 'AVIF', 'image/gif': 'GIF', 'image/heic': 'HEIC', 'image/heif': 'HEIF', 'image/bmp': 'BMP' };
  const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };

  let source = null;    // { file, bitmap, width, height }
  let outUrl = null, origUrl = null, outFile = null;
  let runId = 0;

  // ---------- helpers ----------
  const fmtBytes = (n) => {
    if (n < 1000) return `${n} B`;
    if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)} KB`;
    return `${(n / 1_000_000).toFixed(2)} MB`;
  };
  const label = (type) => LABELS[type] || (type ? type.replace('image/', '').toUpperCase() : 'Unknown');
  const setStatus = (text) => { els.status.textContent = text; };
  const targetBytes = () => Math.floor(parseFloat(els.target.value) * parseInt(els.unit.value, 10));
  const tick = () => new Promise((r) => setTimeout(r, 0));

  const encode = (canvas, type, quality) =>
    new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));

  const support = {};
  async function canEncode(type) {
    if (type in support) return support[type];
    const c = document.createElement('canvas');
    c.width = c.height = 2;
    const b = await encode(c, type, 0.8);
    return (support[type] = !!b && b.type === type);
  }

  async function decode(file) {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { img: bmp, width: bmp.width, height: bmp.height };
    } catch (_) {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        await img.decode();
        return { img, width: img.naturalWidth, height: img.naturalHeight };
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }
  }

  function draw(scale, opaque) {
    const w = Math.max(1, Math.round(source.width * scale));
    const h = Math.max(1, Math.round(source.height * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (opaque) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); } // JPEG has no transparency
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source.bitmap, 0, 0, w, h);
    return c;
  }

  // ---------- loading ----------
  async function load(file) {
    if (!file || !file.type.startsWith('image/') && !/\.(heic|heif|avif)$/i.test(file.name || '')) {
      setStatus('That file is not an image.');
      return;
    }
    runId++;
    setStatus('Reading the image…');
    els.result.hidden = true;
    try {
      const d = await decode(file);
      source = { file, bitmap: d.img, width: d.width, height: d.height };
    } catch (_) {
      source = null;
      els.go.disabled = true;
      setStatus("This browser can't open that image. Try a JPEG, PNG or WebP.");
      return;
    }
    els.picked.textContent = `${file.name || 'Pasted image'} · ${fmtBytes(file.size)} · ${source.width} × ${source.height}`;
    els.go.disabled = false;
    compress();
  }

  function fromFileList(list) {
    const f = [...(list || [])].find((x) => x.type.startsWith('image/') || /\.(heic|heif)$/i.test(x.name));
    if (f) load(f); else setStatus('No image found in that.');
  }

  // ---------- compression ----------
  async function compress() {
    if (!source) return;
    const target = targetBytes();
    if (!(target > 0)) { setStatus('Enter a target size above zero.'); return; }
    const id = ++runId;
    const stale = () => id !== runId;
    els.go.disabled = true;

    const inType = source.file.type || '';
    let outType = inType;
    let note = '';
    if (!(await canEncode(outType))) {
      outType = 'image/jpeg';
      note = `This browser can't save ${label(inType)}, so the result is JPEG. `;
    }
    const allowResize = els.allowResize.checked;

    try {
      // Already small enough and no conversion needed.
      if (source.file.size <= target && outType === inType) {
        finish(source.file, source.width, source.height, outType, 'The image is already under the target, so it is unchanged.');
        return;
      }

      // Start within the canvas pixel limit.
      let scale = Math.min(1, Math.sqrt(MAX_PIXELS / (source.width * source.height)));
      if (scale < 1) note += 'The image was larger than a browser can safely handle, so it was scaled down first. ';

      let result;
      if (outType === 'image/png') {
        result = await compressByScale(target, scale, stale);
      } else {
        result = await compressLossy(outType, target, scale, allowResize, stale);
      }
      if (stale()) return;

      if (!result.ok) {
        const why = allowResize
          ? "Couldn't reach the target even at a very small size."
          : "Couldn't reach the target by quality alone. Allow shrinking the dimensions, or pick a larger target.";
        finish(result.blob, result.w, result.h, outType, note + why + ' This is the smallest I could make it.', true);
        return;
      }
      if (result.w < source.width || result.h < source.height) {
        note += `Resized to ${Math.round((result.w / source.width) * 100)}% of the original dimensions. `;
      }
      if (result.q != null) note += `Quality ${Math.round(result.q * 100)}%.`;
      finish(result.blob, result.w, result.h, outType, note.trim());
    } catch (e) {
      if (!stale()) setStatus('Something went wrong while compressing: ' + (e && e.message ? e.message : e));
    } finally {
      if (!stale()) els.go.disabled = false;
    }
  }

  // Lossy formats: find the highest quality that fits; shrink only if needed.
  async function compressLossy(type, target, startScale, allowResize, stale) {
    const opaque = type === 'image/jpeg';
    const minQ = allowResize ? 0.45 : 0.02;
    const maxQ = 0.95;
    let scale = startScale;
    let smallest = null;

    for (let round = 0; round < 14; round++) {
      setStatus(`Trying ${Math.round(scale * 100)}% size…`);
      await tick();
      if (stale()) return { ok: false };
      const canvas = draw(scale, opaque);
      const w = canvas.width, h = canvas.height;

      const low = await encode(canvas, type, minQ);
      if (!smallest || low.size < smallest.blob.size) smallest = { blob: low, w, h };

      if (low.size <= target) {
        // Search for the best quality between minQ and maxQ.
        let best = { blob: low, q: minQ };
        const high = await encode(canvas, type, maxQ);
        if (high.size <= target) return { ok: true, blob: high, w, h, q: maxQ };
        let lo = minQ, hi = maxQ;
        for (let i = 0; i < 7; i++) {
          if (stale()) return { ok: false };
          const mid = (lo + hi) / 2;
          const b = await encode(canvas, type, mid);
          if (b.size <= target) { best = { blob: b, q: mid }; lo = mid; } else { hi = mid; }
        }
        return { ok: true, blob: best.blob, w, h, q: best.q };
      }

      if (!allowResize || w * h <= 64) break;
      // Shrink by the ratio we are over, with a margin.
      const factor = Math.sqrt(target / low.size) * 0.95;
      scale *= Math.min(0.92, Math.max(0.3, factor));
    }
    return { ok: false, ...smallest };
  }

  // PNG is lossless: binary search the largest scale that fits.
  async function compressByScale(target, startScale, stale) {
    const tryScale = async (s) => {
      const c = draw(s, false);
      const b = await encode(c, 'image/png');
      return { blob: b, w: c.width, h: c.height, s };
    };
    setStatus('Trying full size…');
    await tick();
    const full = await tryScale(startScale);
    if (full.blob.size <= target) return { ok: true, ...full };
    if (!els.allowResize.checked) return { ok: false, ...full };

    let lo = 0, hi = startScale;
    let best = null, smallest = full;
    // Start near the expected answer to save rounds.
    let guess = startScale * Math.sqrt(target / full.blob.size);
    for (let i = 0; i < 12 && hi - lo > 0.004; i++) {
      if (stale()) return { ok: false };
      const s = i === 0 ? guess : (lo + hi) / 2;
      setStatus(`Trying ${Math.round(s * 100)}% size…`);
      await tick();
      const r = await tryScale(s);
      if (r.blob.size < smallest.blob.size) smallest = r;
      if (r.blob.size <= target) { best = r; lo = s; } else { hi = s; }
      if (r.w * r.h <= 64) break;
    }
    return best ? { ok: true, ...best } : { ok: false, ...smallest };
  }

  // ---------- output ----------
  function finish(blob, w, h, type, note, failed) {
    if (outUrl) URL.revokeObjectURL(outUrl);
    if (origUrl) URL.revokeObjectURL(origUrl);
    outUrl = URL.createObjectURL(blob);
    origUrl = URL.createObjectURL(source.file);

    const base = (source.file.name || 'pasted-image').replace(/\.[^.]+$/, '');
    const name = `${base}-${fmtBytes(blob.size).replace(/\s/g, '').toLowerCase()}.${EXT[type] || 'jpg'}`;
    outFile = new File([blob], name, { type });

    els.origSize.textContent = fmtBytes(source.file.size);
    els.origDim.textContent = `${source.width} × ${source.height}`;
    els.origFmt.textContent = label(source.file.type);
    els.outSize.textContent = fmtBytes(blob.size);
    els.outDim.textContent = `${w} × ${h}`;
    els.outFmt.textContent = label(type);
    els.note.textContent = note || '';
    els.download.href = outUrl;
    els.download.download = name;
    els.origImg.src = origUrl;
    els.outImg.src = outUrl;
    els.shareBtn.hidden = !(navigator.canShare && navigator.canShare({ files: [outFile] }));
    els.result.hidden = false;

    const saved = source.file.size - blob.size;
    setStatus(failed
      ? `Smallest result: ${fmtBytes(blob.size)}, still over the target.`
      : saved > 0
        ? `Done. ${fmtBytes(blob.size)}, ${Math.round((saved / source.file.size) * 100)}% smaller.`
        : `Done. ${fmtBytes(blob.size)}.`);
  }

  // ---------- events ----------
  els.file.addEventListener('change', () => { fromFileList(els.file.files); els.file.value = ''; });

  ['dragenter', 'dragover'].forEach((t) => els.drop.addEventListener(t, (e) => { e.preventDefault(); els.drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => els.drop.addEventListener(t, () => els.drop.classList.remove('over')));
  els.drop.addEventListener('drop', (e) => { e.preventDefault(); fromFileList(e.dataTransfer.files); });
  // Don't let a missed drop open the image in the tab.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); if (e.target !== els.drop) fromFileList(e.dataTransfer.files); });

  document.addEventListener('paste', (e) => {
    const items = [...(e.clipboardData ? e.clipboardData.items : [])];
    const item = items.find((i) => i.kind === 'file' && i.type.startsWith('image/'));
    if (item) { e.preventDefault(); load(item.getAsFile()); }
  });

  if (navigator.clipboard && navigator.clipboard.read) {
    els.pasteBtn.addEventListener('click', async () => {
      try {
        const items = await navigator.clipboard.read();
        for (const it of items) {
          const type = it.types.find((t) => t.startsWith('image/'));
          if (type) {
            const blob = await it.getType(type);
            load(new File([blob], 'pasted-image', { type }));
            return;
          }
        }
        setStatus('There is no image on the clipboard.');
      } catch (_) {
        setStatus("Couldn't read the clipboard. Allow access, or press Ctrl/⌘ + V instead.");
      }
    });
  } else {
    els.pasteBtn.hidden = true;
  }

  els.presets.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-bytes]');
    if (!b) return;
    const bytes = parseInt(b.dataset.bytes, 10);
    if (bytes >= 1_000_000) { els.unit.value = '1000000'; els.target.value = bytes / 1_000_000; }
    else { els.unit.value = '1000'; els.target.value = bytes / 1000; }
    compress();
  });

  els.go.addEventListener('click', compress);
  els.target.addEventListener('keydown', (e) => { if (e.key === 'Enter') compress(); });
  els.allowResize.addEventListener('change', () => { if (!els.result.hidden) compress(); });

  els.shareBtn.addEventListener('click', async () => {
    try { await navigator.share({ files: [outFile] }); } catch (_) { /* cancelled */ }
  });
})();
