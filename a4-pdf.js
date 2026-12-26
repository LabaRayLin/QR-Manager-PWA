(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.A4Pdf = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const A4_WIDTH_MM = 210;
  const A4_HEIGHT_MM = 297;
  const MM_TO_PT = 72 / 25.4;
  const A4_WIDTH_PT = Number((A4_WIDTH_MM * MM_TO_PT).toFixed(2)); // 595.28
  const A4_HEIGHT_PT = Number((A4_HEIGHT_MM * MM_TO_PT).toFixed(2)); // 841.89

  function mmToPt(mm) {
    return mm * MM_TO_PT;
  }

  function fmt(n) {
    const rounded = Math.round(Number(n) * 1000) / 1000;
    if (Object.is(rounded, -0)) return '0';
    return String(rounded);
  }

  function encodeAscii(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      out[i] = str.charCodeAt(i) & 0xff;
    }
    return out;
  }

  function concatBytes(chunks) {
    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  function dataUrlToUint8Array(dataUrl) {
    if (typeof dataUrl !== 'string') throw new TypeError('dataUrl must be a string');
    const comma = dataUrl.indexOf(',');
    if (comma === -1) throw new Error('Invalid data URL');
    const base64 = dataUrl.slice(comma + 1);
    if (typeof atob === 'function') {
      const bin = atob(base64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(base64, 'base64'));
    }
    throw new Error('Base64 decoder unavailable');
  }

  function buildQrVectorRects(qrCode, xMm, yMm, sizeMm, quietModules = 4) {
    if (!qrCode || typeof qrCode.size !== 'number' || typeof qrCode.getModule !== 'function') {
      throw new TypeError('Invalid qrCode object');
    }
    const quiet = Math.max(0, Math.floor(Number(quietModules) || 0));
    const totalModules = qrCode.size + quiet * 2;
    const moduleMm = sizeMm / totalModules;
    const rects = [
      {
        xMm,
        yMm,
        widthMm: sizeMm,
        heightMm: sizeMm,
        fillRgb: [1, 1, 1]
      }
    ];

    for (let row = 0; row < qrCode.size; row++) {
      let col = 0;
      while (col < qrCode.size) {
        if (!qrCode.getModule(col, row)) {
          col++;
          continue;
        }
        const start = col;
        while (col < qrCode.size && qrCode.getModule(col, row)) col++;
        const runLen = col - start;
        rects.push({
          xMm: xMm + (start + quiet) * moduleMm,
          yMm: yMm + (row + quiet) * moduleMm,
          widthMm: runLen * moduleMm,
          heightMm: moduleMm,
          fillRgb: [0, 0, 0]
        });
      }
    }
    return rects;
  }

  function buildSinglePageA4Pdf(options = {}) {
    const images = Array.isArray(options.images) ? options.images : [];
    const rects = Array.isArray(options.rects) ? options.rects : [];
    const lines = Array.isArray(options.lines) ? options.lines : [];

    const pageW = A4_WIDTH_PT;
    const pageH = A4_HEIGHT_PT;

    const commands = [];
    const xObjectEntries = [];
    const imageObjects = [];

    for (let i = 0; i < images.length; i++) {
      const img = images[i];
      if (!img || !(img.jpegBytes instanceof Uint8Array) || img.jpegBytes.length === 0) {
        throw new TypeError(`Image #${i} requires non-empty Uint8Array jpegBytes`);
      }
      if (!(img.widthPx > 0) || !(img.heightPx > 0)) {
        throw new RangeError(`Image #${i} requires positive widthPx and heightPx`);
      }
      const name = `Im${i + 1}`;
      const objId = 5 + i;
      xObjectEntries.push(`/${name} ${objId} 0 R`);
      imageObjects.push({
        id: objId,
        widthPx: Math.round(img.widthPx),
        heightPx: Math.round(img.heightPx),
        jpegBytes: img.jpegBytes
      });

      const xPt = mmToPt(img.xMm);
      const wPt = mmToPt(img.widthMm);
      const hPt = mmToPt(img.heightMm);
      const yPt = pageH - mmToPt(img.yMm + img.heightMm);
      commands.push(`q ${fmt(wPt)} 0 0 ${fmt(hPt)} ${fmt(xPt)} ${fmt(yPt)} cm /${name} Do Q`);
    }

    if (rects.length > 0) {
      let lastFill = '';
      for (const r of rects) {
        const rgb = Array.isArray(r.fillRgb) && r.fillRgb.length === 3 ? r.fillRgb : [0, 0, 0];
        const fillCmd = `${fmt(rgb[0])} ${fmt(rgb[1])} ${fmt(rgb[2])} rg`;
        if (fillCmd !== lastFill) {
          commands.push(fillCmd);
          lastFill = fillCmd;
        }
        const xPt = mmToPt(r.xMm);
        const wPt = mmToPt(r.widthMm);
        const hPt = mmToPt(r.heightMm);
        const yPt = pageH - mmToPt(r.yMm + r.heightMm);
        commands.push(`${fmt(xPt)} ${fmt(yPt)} ${fmt(wPt)} ${fmt(hPt)} re f`);
      }
    }

    if (lines.length > 0) {
      commands.push('q');
      let lastStroke = '';
      let lastWidth = '';
      for (const ln of lines) {
        const rgb = Array.isArray(ln.strokeRgb) && ln.strokeRgb.length === 3
          ? ln.strokeRgb
          : [0.776, 0.776, 0.776];
        const strokeCmd = `${fmt(rgb[0])} ${fmt(rgb[1])} ${fmt(rgb[2])} RG`;
        if (strokeCmd !== lastStroke) {
          commands.push(strokeCmd);
          lastStroke = strokeCmd;
        }
        const lwPt = mmToPt(typeof ln.lineWidthMm === 'number' && ln.lineWidthMm > 0 ? ln.lineWidthMm : 0.2);
        const widthCmd = `${fmt(lwPt)} w`;
        if (widthCmd !== lastWidth) {
          commands.push(widthCmd);
          lastWidth = widthCmd;
        }
        const x1Pt = mmToPt(ln.x1Mm);
        const y1Pt = pageH - mmToPt(ln.y1Mm);
        const x2Pt = mmToPt(ln.x2Mm);
        const y2Pt = pageH - mmToPt(ln.y2Mm);
        commands.push(`${fmt(x1Pt)} ${fmt(y1Pt)} m ${fmt(x2Pt)} ${fmt(y2Pt)} l S`);
      }
      commands.push('Q');
    }

    const contentStream = encodeAscii(commands.join('\n') + '\n');
    const resourcesDict = xObjectEntries.length > 0
      ? `<< /XObject << ${xObjectEntries.join(' ')} >> >>`
      : '<< >>';

    const chunks = [];
    const offsets = [0]; // object 0
    let bytePos = 0;

    function pushBytes(bytes) {
      chunks.push(bytes);
      bytePos += bytes.length;
    }
    function pushAscii(str) {
      pushBytes(encodeAscii(str));
    }

    // PDF 1.4 header + binary marker comment
    pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    // 1: Catalog
    offsets.push(bytePos);
    pushAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    // 2: Pages (single page)
    offsets.push(bytePos);
    pushAscii('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

    // 3: Page (A4 210x297mm = 595.28x841.89pt)
    offsets.push(bytePos);
    pushAscii(
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(pageW)} ${fmt(pageH)}] /Resources ${resourcesDict} /Contents 4 0 R >>\nendobj\n`
    );

    // 4: Content stream
    offsets.push(bytePos);
    pushAscii(`4 0 obj\n<< /Length ${contentStream.length} >>\nstream\n`);
    pushBytes(contentStream);
    pushAscii('endstream\nendobj\n');

    // 5..N: JPEG Image XObjects
    for (const imgObj of imageObjects) {
      offsets.push(bytePos);
      pushAscii(
        `${imgObj.id} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgObj.widthPx} /Height ${imgObj.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgObj.jpegBytes.length} >>\nstream\n`
      );
      pushBytes(imgObj.jpegBytes);
      pushAscii('\nendstream\nendobj\n');
    }

    // xref table
    const xrefOffset = bytePos;
    const totalObjects = offsets.length;
    pushAscii(`xref\n0 ${totalObjects}\n`);
    pushAscii('0000000000 65535 f \n');
    for (let i = 1; i < totalObjects; i++) {
      pushAscii(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
    }

    pushAscii(`trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
    return concatBytes(chunks);
  }

  return {
    A4_WIDTH_MM,
    A4_HEIGHT_MM,
    MM_TO_PT,
    A4_WIDTH_PT,
    A4_HEIGHT_PT,
    mmToPt,
    dataUrlToUint8Array,
    buildQrVectorRects,
    buildSinglePageA4Pdf
  };
});
