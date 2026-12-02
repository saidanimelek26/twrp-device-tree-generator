(function (global) {
  'use strict';

  const textDecoderAscii = new TextDecoder('ascii');
  const textDecoderUtf8 = new TextDecoder('utf-8', { fatal: false });
  const textEncoderUtf8 = new TextEncoder();

  function alignUp(value, pageSize) {
    if (!pageSize || pageSize <= 0) return value;
    const rem = value % pageSize;
    return rem === 0 ? value : value + (pageSize - rem);
  }

  function hex32(value) {
    const unsigned = (Number(value) >>> 0);
    return '0x' + unsigned.toString(16).padStart(8, '0');
  }

  function hex64(value) {
    if (typeof value === 'bigint') {
      const masked = value & 0xFFFFFFFFFFFFFFFFn;
      const str = masked.toString(16);
      return '0x' + str.padStart(str.length > 8 ? 16 : 8, '0');
    }
    return hex32(value);
  }

  function hexOffset(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return '0x00000000';
    return '0x' + Math.floor(num).toString(16).padStart(8, '0');
  }

  function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const units = ['B', 'KiB', 'MiB', 'GiB'];
    let idx = 0;
    let val = bytes;
    while (val >= 1024 && idx < units.length - 1) {
      val /= 1024;
      idx += 1;
    }
    const fixed = idx === 0 ? String(val) : val.toFixed(2);
    return fixed + ' ' + units[idx];
  }

  function readAscii(bytes, offset, length) {
    const endLimit = Math.min(bytes.length, offset + length);
    let end = offset;
    while (end < endLimit && bytes[end] !== 0) {
      end += 1;
    }
    if (end <= offset) return '';
    return textDecoderAscii.decode(bytes.subarray(offset, end));
  }

  function readUtf8(bytes, offset, length) {
    const endLimit = Math.min(bytes.length, offset + length);
    let end = offset;
    while (end < endLimit && bytes[end] !== 0) {
      end += 1;
    }
    if (end <= offset) return '';
    return textDecoderUtf8.decode(bytes.subarray(offset, end));
  }

  function readUint64LE(view, offset) {
    const lo = BigInt(view.getUint32(offset, true));
    const hi = BigInt(view.getUint32(offset + 4, true));
    return (hi << 32n) | lo;
  }

  function formatHexDump(bytes, maxBytes) {
    const limit = Math.min(bytes.length, maxBytes || 512);
    const lines = [];
    for (let i = 0; i < limit; i += 16) {
      const addr = i.toString(16).padStart(8, '0');
      const hexParts = [];
      let ascii = '';
      for (let j = 0; j < 16; j += 1) {
        if (i + j < limit) {
          const b = bytes[i + j];
          hexParts.push(b.toString(16).padStart(2, '0'));
          ascii += (b >= 32 && b <= 126) ? String.fromCharCode(b) : '.';
        } else {
          hexParts.push('  ');
          ascii += ' ';
        }
        if (j === 7) hexParts.push('');
      }
      lines.push(addr + '  ' + hexParts.join(' ') + '  |' + ascii + '|');
    }
    if (bytes.length > limit) {
      lines.push('... ' + (bytes.length - limit) + ' bytes omitted (' + formatBytes(bytes.length) + ' total)');
    }
    return lines.join('\n');
  }

  function sha256Fallback(data) {
    const K = new Uint32Array([
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ]);
    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;

    const bitLen = data.length * 8;
    const padLen = ((data.length + 9 + 63) & ~63);
    const padded = new Uint8Array(padLen);
    padded.set(data);
    padded[data.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(padLen - 4, bitLen >>> 0, false);

    const w = new Uint32Array(64);
    for (let offset = 0; offset < padLen; offset += 64) {
      for (let i = 0; i < 16; i += 1) {
        w[i] = view.getUint32(offset + i * 4, false);
      }
      for (let i = 16; i < 64; i += 1) {
        const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
        const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i += 1) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    return [h0, h1, h2, h3, h4, h5, h6, h7]
      .map(function (v) { return v.toString(16).padStart(8, '0'); })
      .join('');
  }

  async function computeSha256(arrayBuffer) {
    if (global.crypto && global.crypto.subtle && typeof global.crypto.subtle.digest === 'function') {
      try {
        const digest = await global.crypto.subtle.digest('SHA-256', arrayBuffer);
        const bytes = new Uint8Array(digest);
        let hex = '';
        for (let i = 0; i < bytes.length; i += 1) {
          hex += bytes[i].toString(16).padStart(2, '0');
        }
        return hex;
      } catch (err) {
        return sha256Fallback(new Uint8Array(arrayBuffer));
      }
    }
    return sha256Fallback(new Uint8Array(arrayBuffer));
  }

  function detectCompression(bytes) {
    if (!bytes || bytes.length < 4) return 'UNKNOWN';
    if (bytes[0] === 0x1F && bytes[1] === 0x8B) return 'GZIP';
    if (bytes[0] === 0x04 && bytes[1] === 0x22 && bytes[2] === 0x4D && bytes[3] === 0x18) return 'LZ4';
    if (bytes[0] === 0x02 && bytes[1] === 0x21 && bytes[2] === 0x4C && bytes[3] === 0x18) return 'LZ4_LEGACY';
    if (bytes[0] === 0x28 && bytes[1] === 0xB5 && bytes[2] === 0x2F && bytes[3] === 0xFD) return 'ZSTD';
    if (bytes.length >= 6 && bytes[0] === 0xFD && bytes[1] === 0x37 && bytes[2] === 0x7A && bytes[3] === 0x58 && bytes[4] === 0x5A && bytes[5] === 0x00) return 'XZ';
    if (bytes[0] === 0x42 && bytes[1] === 0x5A && bytes[2] === 0x68) return 'BZIP2';
    if (bytes[0] === 0x5D && bytes[1] === 0x00 && bytes[2] === 0x00) return 'LZMA';
    if (bytes[0] === 0x89 && bytes[1] === 0x4C && bytes[2] === 0x5A && bytes[3] === 0x4F) return 'LZO';
    if (bytes.length >= 6 && readAscii(bytes, 0, 6) === '070701') return 'RAW_CPIO';
    if (bytes.length >= 60 && bytes[56] === 0x41 && bytes[57] === 0x52 && bytes[58] === 0x4D && bytes[59] === 0x64) return 'RAW_IMAGE_ARM64';
    if (bytes.length >= 40 && bytes[36] === 0x18 && bytes[37] === 0x28 && bytes[38] === 0x6F && bytes[39] === 0x01) return 'ZIMAGE_ARM';
    if (bytes.length >= 518 && bytes[514] === 0x48 && bytes[515] === 0x64 && bytes[516] === 0x72 && bytes[517] === 0x53) return 'BZIMAGE_X86';
    return 'RAW';
  }

  function lz4DecompressBlock(src, srcOffset, srcLen, maxOut) {
    const out = [];
    let pos = srcOffset;
    const end = srcOffset + srcLen;
    const limit = maxOut || (64 * 1024 * 1024);

    while (pos < end && out.length < limit) {
      const token = src[pos++];
      let literalLen = token >>> 4;
      if (literalLen === 15) {
        let extra = 255;
        while (extra === 255 && pos < end) {
          extra = src[pos++];
          literalLen += extra;
        }
      }
      if (pos + literalLen > end) {
        literalLen = Math.max(0, end - pos);
      }
      for (let i = 0; i < literalLen; i += 1) {
        out.push(src[pos++]);
      }
      if (pos >= end) break;
      if (pos + 2 > end) break;
      const offset = src[pos] | (src[pos + 1] << 8);
      pos += 2;
      if (offset === 0 || offset > out.length) break;
      let matchLen = (token & 0x0F) + 4;
      if ((token & 0x0F) === 15) {
        let extra = 255;
        while (extra === 255 && pos < end) {
          extra = src[pos++];
          matchLen += extra;
        }
      }
      let matchPos = out.length - offset;
      for (let i = 0; i < matchLen && out.length < limit; i += 1) {
        out.push(out[matchPos++]);
      }
    }
    return new Uint8Array(out);
  }

  function decompressLz4Legacy(bytes, maxOut) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 4;
    const chunks = [];
    let total = 0;
    const limit = maxOut || (48 * 1024 * 1024);

    while (pos + 4 <= bytes.length && total < limit) {
      const blockSize = view.getUint32(pos, true);
      pos += 4;
      if (blockSize === 0 || blockSize === 0x184C2102) {
        if (blockSize === 0x184C2102) continue;
        break;
      }
      if (pos + blockSize > bytes.length) break;
      const decoded = lz4DecompressBlock(bytes, pos, blockSize, limit - total);
      chunks.push(decoded);
      total += decoded.length;
      pos += blockSize;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i += 1) {
      merged.set(chunks[i], offset);
      offset += chunks[i].length;
    }
    return merged;
  }

  function decompressLz4Frame(bytes, maxOut) {
    if (bytes.length < 7) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const flg = bytes[4];
    const hasBlockChecksum = (flg & 0x10) !== 0;
    const hasContentSize = (flg & 0x08) !== 0;
    const hasDictId = (flg & 0x01) !== 0;
    let pos = 6;
    if (hasContentSize) pos += 8;
    if (hasDictId) pos += 4;
    pos += 1;

    const chunks = [];
    let total = 0;
    const limit = maxOut || (48 * 1024 * 1024);

    while (pos + 4 <= bytes.length && total < limit) {
      const rawSize = view.getUint32(pos, true);
      pos += 4;
      if (rawSize === 0) break;
      const isUncompressed = (rawSize & 0x80000000) !== 0;
      const blockSize = rawSize & 0x7FFFFFFF;
      if (pos + blockSize > bytes.length) break;
      let decoded;
      if (isUncompressed) {
        decoded = bytes.subarray(pos, pos + blockSize);
      } else {
        decoded = lz4DecompressBlock(bytes, pos, blockSize, limit - total);
      }
      chunks.push(decoded);
      total += decoded.length;
      pos += blockSize;
      if (hasBlockChecksum) pos += 4;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i += 1) {
      merged.set(chunks[i], offset);
      offset += chunks[i].length;
    }
    return merged;
  }

  async function decompressGzip(bytes, maxBytes) {
    if (typeof global.DecompressionStream !== 'function') return null;
    const limit = maxBytes || (64 * 1024 * 1024);
    try {
      const ds = new global.DecompressionStream('gzip');
      const writer = ds.writable.getWriter();
      const reader = ds.readable.getReader();

      const writePromise = (async function () {
        try {
          await writer.write(bytes);
          await writer.close();
        } catch (err) {
          return;
        }
      })();

      const chunks = [];
      let total = 0;
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        const chunk = result.value;
        if (total + chunk.byteLength > limit) {
          const remaining = limit - total;
          if (remaining > 0) {
            chunks.push(chunk.subarray(0, remaining));
            total += remaining;
          }
          try { await reader.cancel(); } catch (e) { break; }
          break;
        }
        chunks.push(chunk);
        total += chunk.byteLength;
      }
      await writePromise;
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

  async function decompressPayload(bytes, maxBytes) {
    const codec = detectCompression(bytes);
    if (codec === 'RAW_CPIO' || codec === 'RAW_IMAGE_ARM64' || codec === 'RAW') {
      return { codec: codec, data: bytes };
    }
    if (codec === 'GZIP') {
      const data = await decompressGzip(bytes, maxBytes);
      return { codec: codec, data: data };
    }
    if (codec === 'LZ4') {
      const data = decompressLz4Frame(bytes, maxBytes);
      return { codec: codec, data: data };
    }
    if (codec === 'LZ4_LEGACY') {
      const data = decompressLz4Legacy(bytes, maxBytes);
      return { codec: codec, data: data };
    }
    return { codec: codec, data: null };
  }

  function parseCpioArchive(bytes) {
    const entries = [];
    if (!bytes || bytes.length < 110) return entries;
    let offset = 0;
    const maxEntries = 4096;

    while (offset + 110 <= bytes.length && entries.length < maxEntries) {
      const magic = readAscii(bytes, offset, 6);
      if (magic !== '070701' && magic !== '070702') {
        let nextOffset = -1;
        const scanEnd = Math.min(bytes.length - 6, offset + 4096);
        for (let p = offset + 1; p <= scanEnd; p += 1) {
          if (
            bytes[p] === 0x30 && bytes[p + 1] === 0x37 && bytes[p + 2] === 0x30 &&
            bytes[p + 3] === 0x37 && bytes[p + 4] === 0x30 && (bytes[p + 5] === 0x31 || bytes[p + 5] === 0x32)
          ) {
            nextOffset = p;
            break;
          }
        }
        if (nextOffset < 0) break;
        offset = nextOffset;
        continue;
      }

      const mode = parseInt(readAscii(bytes, offset + 14, 8), 16) || 0;
      const fileSize = parseInt(readAscii(bytes, offset + 54, 8), 16) || 0;
      const nameSize = parseInt(readAscii(bytes, offset + 94, 8), 16) || 0;
      if (nameSize <= 0 || nameSize > 4096) break;

      const nameStart = offset + 110;
      if (nameStart + nameSize > bytes.length) break;
      const rawName = readUtf8(bytes, nameStart, nameSize);
      const name = rawName.replace(/^\/+/, '');
      const dataStart = alignUp(nameStart + nameSize, 4);
      const dataEnd = Math.min(bytes.length, dataStart + fileSize);

      if (name === 'TRAILER!!!') {
        offset = alignUp(dataEnd, 4);
        continue;
      }

      entries.push({
        name: name,
        mode: mode,
        size: fileSize,
        data: bytes.subarray(dataStart, dataEnd)
      });

      offset = alignUp(dataEnd, 4);
    }

    return entries;
  }

  function parseFdtBlob(bytes, baseOffset) {
    const start = baseOffset || 0;
    if (start + 40 > bytes.length) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset + start, bytes.length - start);
    if (view.getUint32(0, false) !== 0xD00DFEED) return null;

    const totalSize = view.getUint32(4, false);
    const offDtStruct = view.getUint32(8, false);
    const offDtStrings = view.getUint32(12, false);
    const version = view.getUint32(20, false);
    const sizeDtStrings = view.getUint32(32, false);
    const sizeDtStruct = view.getUint32(36, false);

    if (totalSize < 40 || totalSize > bytes.length - start || totalSize > 32 * 1024 * 1024) {
      return null;
    }
    if (offDtStruct + sizeDtStruct > totalSize || offDtStrings > totalSize) {
      return null;
    }

    const blob = bytes.subarray(start, start + totalSize);
    const bView = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    let pos = offDtStruct;
    const structEnd = offDtStruct + sizeDtStruct;
    let depth = 0;
    const rootProps = {};
    const nodeNames = [];
    const compatibles = [];
    let guard = 0;

    while (pos + 4 <= structEnd && guard < 20000) {
      guard += 1;
      const token = bView.getUint32(pos, false);
      pos += 4;
      if (token === 1) {
        let nameEnd = pos;
        while (nameEnd < structEnd && blob[nameEnd] !== 0) nameEnd += 1;
        const nodeName = readAscii(blob, pos, nameEnd - pos);
        if (depth <= 2 && nodeName) nodeNames.push(nodeName);
        pos = alignUp(nameEnd + 1, 4);
        depth += 1;
      } else if (token === 2) {
        depth = Math.max(0, depth - 1);
      } else if (token === 3) {
        if (pos + 8 > structEnd) break;
        const propLen = bView.getUint32(pos, false);
        const nameOff = bView.getUint32(pos + 4, false);
        pos += 8;
        if (pos + propLen > structEnd) break;
        const strPos = offDtStrings + nameOff;
        const propName = strPos < totalSize ? readAscii(blob, strPos, Math.min(128, totalSize - strPos)) : '';
        if (depth === 1 && (propName === 'model' || propName === 'compatible' || propName === 'board-id' || propName === 'qcom,msm-id' || propName === 'qcom,board-id')) {
          if (propName === 'model') {
            rootProps.model = readUtf8(blob, pos, propLen).trim();
          } else if (propName === 'compatible') {
            const parts = [];
            let s = pos;
            const e = pos + propLen;
            while (s < e) {
              let z = s;
              while (z < e && blob[z] !== 0) z += 1;
              if (z > s) {
                const str = readUtf8(blob, s, z - s).trim();
                if (str) parts.push(str);
              }
              s = z + 1;
            }
            rootProps.compatible = parts;
            for (let i = 0; i < parts.length; i += 1) {
              if (compatibles.indexOf(parts[i]) === -1) compatibles.push(parts[i]);
            }
          }
        } else if (propName === 'compatible' && depth === 2 && compatibles.length < 24) {
          const str = readUtf8(blob, pos, Math.min(propLen, 96)).trim();
          if (str && compatibles.indexOf(str) === -1) compatibles.push(str);
        }
        pos = alignUp(pos + propLen, 4);
      } else if (token === 4) {
        continue;
      } else if (token === 9) {
        break;
      } else {
        break;
      }
    }

    return {
      offset: start,
      totalSize: totalSize,
      version: version,
      model: rootProps.model || '',
      compatible: rootProps.compatible || [],
      allCompatibles: compatibles,
      nodeCount: nodeNames.length,
      data: blob
    };
  }

  function scanEmbeddedDtbs(bytes, searchStart, searchEnd, maxCount) {
    const start = Math.max(0, searchStart || 0);
    const end = Math.min(bytes.length - 40, searchEnd || bytes.length);
    const limit = maxCount || 16;
    const found = [];
    let pos = start;

    while (pos <= end && found.length < limit) {
      if (bytes[pos] === 0xD0 && bytes[pos + 1] === 0x0D && bytes[pos + 2] === 0xFE && bytes[pos + 3] === 0xED) {
        const parsed = parseFdtBlob(bytes, pos);
        if (parsed && parsed.totalSize >= 64) {
          found.push(parsed);
          pos += parsed.totalSize;
          continue;
        }
      }
      pos += 1;
    }

    return found;
  }

  function parseAvbFooter(bytes) {
    if (!bytes || bytes.length < 64) return null;
    const base = bytes.length - 64;
    if (readAscii(bytes, base, 4) !== 'AVBf') return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset + base, 64);
    const versionMajor = view.getUint32(4, false);
    const versionMinor = view.getUint32(8, false);
    const originalImageSize = Number(readUint64BE(view, 12));
    const vbmetaOffset = Number(readUint64BE(view, 20));
    const vbmetaSize = Number(readUint64BE(view, 28));
    return {
      version: versionMajor + '.' + versionMinor,
      originalImageSize: originalImageSize,
      vbmetaOffset: vbmetaOffset,
      vbmetaSize: vbmetaSize
    };
  }

  function readUint64BE(view, offset) {
    const hi = BigInt(view.getUint32(offset, false));
    const lo = BigInt(view.getUint32(offset + 4, false));
    return (hi << 32n) | lo;
  }

  function parsePropText(text) {
    const props = {};
    if (!text) return props;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim();
      if (key && !(key in props)) {
        props[key] = val;
      }
    }
    return props;
  }

  function parseElfArch(bytes) {
    if (!bytes || bytes.length < 24) return null;
    if (bytes[0] !== 0x7F || bytes[1] !== 0x45 || bytes[2] !== 0x4C || bytes[3] !== 0x46) return null;
    const eiClass = bytes[4];
    const isLE = bytes[5] === 1;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eMachine = view.getUint16(18, isLE);
    if (eMachine === 0xB7) return { arch: 'arm64', abi: 'arm64-v8a', bits: 64 };
    if (eMachine === 0x28) return { arch: 'arm', abi: 'armeabi-v7a', bits: 32 };
    if (eMachine === 0x3E) return { arch: 'x86_64', abi: 'x86_64', bits: 64 };
    if (eMachine === 0x03) return { arch: 'x86', abi: 'x86', bits: 32 };
    return eiClass === 2 ? { arch: 'arm64', abi: 'arm64-v8a', bits: 64 } : { arch: 'arm', abi: 'armeabi-v7a', bits: 32 };
  }

  global.TWRPForge = global.TWRPForge || {};
  global.TWRPForge.Binary = {
    alignUp: alignUp,
    hex32: hex32,
    hex64: hex64,
    hexOffset: hexOffset,
    formatBytes: formatBytes,
    readAscii: readAscii,
    readUtf8: readUtf8,
    readUint64LE: readUint64LE,
    formatHexDump: formatHexDump,
    computeSha256: computeSha256,
    detectCompression: detectCompression,
    decompressPayload: decompressPayload,
    parseCpioArchive: parseCpioArchive,
    parseFdtBlob: parseFdtBlob,
    scanEmbeddedDtbs: scanEmbeddedDtbs,
    parseAvbFooter: parseAvbFooter,
    parsePropText: parsePropText,
    parseElfArch: parseElfArch,
    textEncoderUtf8: textEncoderUtf8,
    textDecoderUtf8: textDecoderUtf8
  };
})(window);
