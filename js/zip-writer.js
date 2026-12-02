(function (global) {
  'use strict';

  const encoder = new TextEncoder();
  const crcTable = (function () {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i += 1) {
      crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function dosDateTime(date) {
    const d = date || new Date();
    const year = Math.max(1980, d.getFullYear()) - 1980;
    const month = d.getMonth() + 1;
    const day = d.getDate();
    const hours = d.getHours();
    const minutes = d.getMinutes();
    const seconds = Math.floor(d.getSeconds() / 2);
    return {
      dosDate: ((year & 0x7F) << 9) | ((month & 0x0F) << 5) | (day & 0x1F),
      dosTime: ((hours & 0x1F) << 11) | ((minutes & 0x3F) << 5) | (seconds & 0x1F)
    };
  }

  async function deflateRaw(bytes) {
    if (typeof global.CompressionStream !== 'function') return null;
    try {
      const cs = new global.CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      const reader = cs.readable.getReader();
      const writeJob = (async function () {
        await writer.write(bytes);
        await writer.close();
      })();
      const chunks = [];
      let total = 0;
      while (true) {
        const res = await reader.read();
        if (res.done) break;
        chunks.push(res.value);
        total += res.value.byteLength;
      }
      await writeJob;
      const out = new Uint8Array(total);
      let pos = 0;
      for (let i = 0; i < chunks.length; i += 1) {
        out.set(chunks[i], pos);
        pos += chunks[i].byteLength;
      }
      return out;
    } catch (err) {
      return null;
    }
  }

  async function buildZipBlob(entries) {
    const now = dosDateTime(new Date());
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const nameBytes = encoder.encode(entry.path.replace(/^\/+/, ''));
      const rawBytes = entry.bytes instanceof Uint8Array
        ? entry.bytes
        : encoder.encode(String(entry.content || ''));
      const checksum = crc32(rawBytes);

      let method = 0;
      let payload = rawBytes;
      if (entry.compress !== false && rawBytes.length > 64 && rawBytes.length < 4 * 1024 * 1024) {
        const deflated = await deflateRaw(rawBytes);
        if (deflated && deflated.length < rawBytes.length) {
          method = 8;
          payload = deflated;
        }
      }

      const localHeader = new ArrayBuffer(30);
      const lv = new DataView(localHeader);
      lv.setUint32(0, 0x04034B50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, method, true);
      lv.setUint16(10, now.dosTime, true);
      lv.setUint16(12, now.dosDate, true);
      lv.setUint32(14, checksum, true);
      lv.setUint32(18, payload.length, true);
      lv.setUint32(22, rawBytes.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);

      localParts.push(new Uint8Array(localHeader), nameBytes, payload);

      const centralHeader = new ArrayBuffer(46);
      const cv = new DataView(centralHeader);
      cv.setUint32(0, 0x02014B50, true);
      cv.setUint16(4, 0x0314, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, method, true);
      cv.setUint16(12, now.dosTime, true);
      cv.setUint16(14, now.dosDate, true);
      cv.setUint32(16, checksum, true);
      cv.setUint32(20, payload.length, true);
      cv.setUint32(24, rawBytes.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, (0o100644 << 16) >>> 0, true);
      cv.setUint32(42, offset, true);

      centralParts.push(new Uint8Array(centralHeader), nameBytes);
      offset += 30 + nameBytes.length + payload.length;
    }

    let centralSize = 0;
    for (let i = 0; i < centralParts.length; i += 1) {
      centralSize += centralParts[i].byteLength;
    }

    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const allParts = localParts.concat(centralParts, [new Uint8Array(eocd)]);
    return new Blob(allParts, { type: 'application/zip' });
  }

  global.TWRPForge = global.TWRPForge || {};
  global.TWRPForge.ZipWriter = {
    buildZipBlob: buildZipBlob,
    crc32: crc32
  };
})(window);
