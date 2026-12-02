(function (global) {
  'use strict';

  const B = global.TWRPForge.Binary;
  const MAX_DECOMPRESS_BYTES = 256 * 1024 * 1024;
  const MAX_DEPTH = 3;

  function toExactArrayBuffer(bytes) {
    if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
      return bytes.buffer;
    }
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }

  function stripCompressionExt(name) {
    return String(name || 'image.img').replace(/\.(lz4|gz|gzip)$/i, '') || 'image.img';
  }

  function getBaseName(path) {
    const clean = String(path || '').replace(/\\/g, '/');
    const idx = clean.lastIndexOf('/');
    return idx >= 0 ? clean.slice(idx + 1) : clean;
  }

  function detectBootMagic(bytes) {
    if (!bytes || bytes.length < 64) return null;
    const magic = B.readAscii(bytes, 0, 8);
    if (magic === 'ANDROID!') {
      const view = new DataView(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 64));
      const rawVer = view.getUint32(0x28, true);
      return {
        magic: 'ANDROID!',
        headerVersion: rawVer > 10 ? 0 : rawVer
      };
    }
    if (magic === 'VNDRBOOT') {
      const view = new DataView(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 64));
      return {
        magic: 'VNDRBOOT',
        headerVersion: view.getUint32(0x08, true)
      };
    }
    return null;
  }

  function scoreArchiveEntry(entryName, uncompressedSize) {
    const base = getBaseName(entryName).toLowerCase();
    if (!base || base.endsWith('/')) return -1;
    if (base.startsWith('._') || entryName.indexOf('__MACOSX') !== -1) return -1;
    if (uncompressedSize > MAX_DECOMPRESS_BYTES) return -1;
    if (uncompressedSize > 0 && uncompressedSize < 64) return -1;

    if (/^(system|super|userdata|vendor|product|odm|system_ext|prism|optics|cache|modem|non-hlos|dsp|bluetooth|splash|logo|metadata|persist|efs)\.(img|bin|raw)(\.lz4|\.gz)?$/.test(base)) {
      return -1;
    }

    if (/^recovery([_-].*)?\.(img|bin)(\.lz4|\.gz)?$/.test(base)) return 100;
    if (/^vendor_boot([_-].*)?\.(img|bin)(\.lz4|\.gz)?$/.test(base)) return 95;
    if (/^boot([_-].*)?\.(img|bin)(\.lz4|\.gz)?$/.test(base)) return 90;
    if (/^init_boot([_-].*)?\.(img|bin)(\.lz4|\.gz)?$/.test(base)) return 85;
    if (/^(twrp|orangefox|shrp|pbrp|recovery|boot|vendor_boot).*\.(img|bin)(\.lz4|\.gz)?$/.test(base)) return 80;
    if (/\.(img\.lz4|img\.gz|img|lz4)$/.test(base)) return 65;
    if (/\.bin$/.test(base) && uncompressedSize >= 512 * 1024 && uncompressedSize <= 192 * 1024 * 1024) return 45;
    if (/\.(tar|tar\.md5|zip)$/.test(base) && uncompressedSize <= MAX_DECOMPRESS_BYTES) return 30;
    return -1;
  }

  function classifyCandidateRole(name, magicInfo) {
    if (magicInfo.magic === 'VNDRBOOT') return 'vendor_boot';
    const lower = getBaseName(name).toLowerCase();
    if (lower.indexOf('vendor_boot') !== -1) return 'vendor_boot';
    if (lower.indexOf('recovery') !== -1) return 'recovery';
    if (lower.indexOf('init_boot') !== -1) return 'init_boot';
    return 'boot';
  }

  function rankCandidate(role, magicInfo, baseScore) {
    let score = baseScore || 50;
    if (role === 'recovery') score += 30;
    else if (role === 'vendor_boot') score += 25;
    else if (role === 'boot') score += 20;
    if (magicInfo.magic === 'VNDRBOOT') score += 5;
    return score;
  }

  async function scanBytesRecursive(bytes, sourceName, chain, depth, stats, candidates, onStatus) {
    if (!bytes || bytes.length < 16 || depth > MAX_DEPTH) return;

    const bootMagic = detectBootMagic(bytes);
    if (bootMagic) {
      const displayName = getBaseName(stripCompressionExt(sourceName));
      const role = classifyCandidateRole(displayName, bootMagic);
      candidates.push({
        name: displayName,
        sourcePath: sourceName,
        compressionChain: chain.slice(),
        buffer: toExactArrayBuffer(bytes),
        size: bytes.length,
        magic: bootMagic.magic,
        headerVersion: bootMagic.headerVersion,
        role: role,
        rank: rankCandidate(role, bootMagic, 50)
      });
      return;
    }

    const format = B.detectCompression(bytes);

    if (format === 'LZ4' || format === 'LZ4_LEGACY') {
      if (onStatus) onStatus('Decompressing ' + format + ' stream (' + getBaseName(sourceName) + ')...');
      const decoded = format === 'LZ4'
        ? B.decompressLz4Frame(bytes, MAX_DECOMPRESS_BYTES)
        : B.decompressLz4Legacy(bytes, MAX_DECOMPRESS_BYTES);
      if (decoded && decoded.length >= 64) {
        stats.unpackedSteps.push(format);
        const nextName = stripCompressionExt(sourceName);
        await scanBytesRecursive(decoded, nextName, chain.concat([format]), depth + 1, stats, candidates, onStatus);
      }
      return;
    }

    if (format === 'GZIP') {
      if (onStatus) onStatus('Decompressing GZIP stream (' + getBaseName(sourceName) + ')...');
      const decoded = await B.decompressGzip(bytes, MAX_DECOMPRESS_BYTES);
      if (decoded && decoded.length >= 64) {
        stats.unpackedSteps.push('GZIP');
        const nextName = stripCompressionExt(sourceName);
        await scanBytesRecursive(decoded, nextName, chain.concat(['GZIP']), depth + 1, stats, candidates, onStatus);
      }
      return;
    }

    if (format === 'ZIP') {
      if (onStatus) onStatus('Indexing ZIP archive (' + getBaseName(sourceName) + ')...');
      const entries = B.parseZipEntries(bytes);
      stats.scannedArchives.push({ kind: 'ZIP', name: getBaseName(sourceName), entries: entries.length });
      stats.totalEntriesScanned += entries.length;

      const scored = [];
      for (let i = 0; i < entries.length; i += 1) {
        const ent = entries[i];
        if (ent.isDir) continue;
        const s = scoreArchiveEntry(ent.name, ent.uncompressedSize);
        if (s > 0) {
          scored.push({ entry: ent, score: s });
        }
      }
      scored.sort(function (a, b) { return b.score - a.score; });

      const directLimit = Math.min(scored.length, 24);
      for (let i = 0; i < directLimit; i += 1) {
        const item = scored[i];
        const isNestedArchive = /\.(zip|tar|tar\.md5)$/i.test(item.entry.name);
        if (isNestedArchive && candidates.length > 0) continue;
        if (onStatus) onStatus('Extracting ZIP entry ' + getBaseName(item.entry.name) + '...');
        const extracted = await B.extractZipEntry(bytes, item.entry, MAX_DECOMPRESS_BYTES);
        if (extracted && extracted.length >= 64) {
          await scanBytesRecursive(
            extracted,
            item.entry.name,
            chain.concat(['ZIP']),
            depth + 1,
            stats,
            candidates,
            onStatus
          );
        }
      }
      return;
    }

    if (format === 'TAR') {
      if (onStatus) onStatus('Scanning TAR container (' + getBaseName(sourceName) + ')...');
      const entries = B.parseTarEntries(bytes);
      stats.scannedArchives.push({ kind: 'TAR', name: getBaseName(sourceName), entries: entries.length });
      stats.totalEntriesScanned += entries.length;

      const scored = [];
      for (let i = 0; i < entries.length; i += 1) {
        const ent = entries[i];
        const s = scoreArchiveEntry(ent.name, ent.size);
        if (s > 0) {
          scored.push({ entry: ent, score: s });
        }
      }
      scored.sort(function (a, b) { return b.score - a.score; });

      const directLimit = Math.min(scored.length, 24);
      for (let i = 0; i < directLimit; i += 1) {
        const item = scored[i];
        if (onStatus) onStatus('Inspecting TAR entry ' + getBaseName(item.entry.name) + '...');
        await scanBytesRecursive(
          item.entry.data,
          item.entry.name,
          chain.concat(['TAR']),
          depth + 1,
          stats,
          candidates,
          onStatus
        );
      }
    }
  }

  async function unpackInputContainer(arrayBuffer, fileName, onStatus) {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length < 16) {
      throw new Error('Input file too small (' + bytes.length + ' bytes).');
    }

    const inputFormat = detectBootMagic(bytes) ? 'RAW_IMAGE' : B.detectCompression(bytes);
    const stats = {
      inputName: fileName || 'image.img',
      inputSize: bytes.length,
      inputFormat: inputFormat,
      scannedArchives: [],
      unpackedSteps: [],
      totalEntriesScanned: 0
    };
    const candidates = [];

    await scanBytesRecursive(bytes, fileName || 'image.img', [], 0, stats, candidates, onStatus);

    if (candidates.length === 0) {
      if (inputFormat === 'ZIP' || inputFormat === 'TAR') {
        throw new Error(
          'Unpacked ' + inputFormat + ' archive (' + stats.totalEntriesScanned + ' entries scanned): no ANDROID! or VNDRBOOT boot, recovery, or vendor_boot images found.'
        );
      }
      if (inputFormat === 'LZ4' || inputFormat === 'LZ4_LEGACY' || inputFormat === 'GZIP') {
        throw new Error(
          'Decompressed ' + inputFormat + ' stream (' + fileName + '), but payload does not contain a valid ANDROID! or VNDRBOOT header.'
        );
      }
      const magicPreview = B.readAscii(bytes, 0, 8).replace(/[^\x20-\x7E]/g, '.');
      throw new Error(
        'Unsupported binary magic "' + magicPreview + '". Expected ANDROID!, VNDRBOOT, LZ4 (.lz4), ZIP (.zip), GZIP (.gz), or TAR (.tar/.tar.md5).'
      );
    }

    candidates.sort(function (a, b) {
      if (b.rank !== a.rank) return b.rank - a.rank;
      return b.headerVersion - a.headerVersion;
    });

    return {
      stats: stats,
      candidates: candidates
    };
  }

  global.TWRPForge = global.TWRPForge || {};
  global.TWRPForge.Unpacker = {
    unpackInputContainer: unpackInputContainer
  };
})(window);
