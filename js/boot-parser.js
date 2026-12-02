(function (global) {
  'use strict';

  const B = global.TWRPForge.Binary;
  const Fstab = global.TWRPForge.Fstab;

  const VENDOR_RAMDISK_TYPES = {
    0: 'NONE',
    1: 'PLATFORM',
    2: 'RECOVERY',
    3: 'DLKM'
  };

  function unpackOsVersion(raw) {
    if (!raw || raw === 0) {
      return {
        raw: 0,
        major: 0,
        minor: 0,
        patch: 0,
        osString: '',
        patchLevel: '',
        valid: false
      };
    }
    const osPart = (raw >>> 11) & 0x1FFFFF;
    const patchPart = raw & 0x7FF;
    const major = (osPart >>> 14) & 0x7F;
    const minor = (osPart >>> 7) & 0x7F;
    const patch = osPart & 0x7F;

    const patchYear = ((patchPart >>> 4) & 0x7F) + 2000;
    const patchMonth = patchPart & 0x0F;

    let osString = '';
    if (major > 0) {
      if (patch > 0) {
        osString = major + '.' + minor + '.' + patch;
      } else if (minor > 0) {
        osString = major + '.' + minor;
      } else {
        osString = String(major);
      }
    }

    let patchLevel = '';
    if (patchMonth >= 1 && patchMonth <= 12 && patchYear >= 2015 && patchYear <= 2099) {
      patchLevel = String(patchYear) + '-' + String(patchMonth).padStart(2, '0');
    }

    return {
      raw: raw >>> 0,
      major: major,
      minor: minor,
      patch: patch,
      osString: osString,
      patchLevel: patchLevel,
      valid: major > 0 || patchLevel !== ''
    };
  }

  function computeBaseAndOffsets(header) {
    if (header.addressesDelegated) {
      return {
        delegated: true,
        base: 0,
        kernelOffset: 0,
        ramdiskOffset: 0,
        secondOffset: 0,
        tagsOffset: 0,
        dtbOffset: 0n
      };
    }

    const kAddr = header.kernelAddr >>> 0;
    let base = 0;
    if ((kAddr & 0x000FFFFF) === 0x00080000) {
      base = (kAddr - 0x00080000) >>> 0;
    } else if ((kAddr & 0x0000FFFF) === 0x00008000) {
      base = (kAddr - 0x00008000) >>> 0;
    } else {
      base = (kAddr & 0xFF000000) >>> 0;
    }

    const kernelOffset = (kAddr - base) >>> 0;
    const ramdiskOffset = header.ramdiskAddr ? ((header.ramdiskAddr - base) >>> 0) : 0;
    const secondOffset = header.secondAddr ? ((header.secondAddr - base) >>> 0) : 0;
    const tagsOffset = header.tagsAddr ? ((header.tagsAddr - base) >>> 0) : 0;
    let dtbOffset = 0n;
    if (header.dtbAddr && header.dtbAddr > 0n) {
      const baseBig = BigInt(base);
      dtbOffset = header.dtbAddr >= baseBig ? (header.dtbAddr - baseBig) : header.dtbAddr;
    }

    return {
      delegated: false,
      base: base >>> 0,
      kernelOffset: kernelOffset >>> 0,
      ramdiskOffset: ramdiskOffset >>> 0,
      secondOffset: secondOffset >>> 0,
      tagsOffset: tagsOffset >>> 0,
      dtbOffset: dtbOffset
    };
  }

  function parseCmdlineParams(cmdline) {
    const map = {};
    if (!cmdline) return map;
    const tokens = cmdline.split(/\s+/);
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (!tok) continue;
      const eq = tok.indexOf('=');
      if (eq > 0) {
        map[tok.slice(0, eq)] = tok.slice(eq + 1);
      } else {
        map[tok] = '1';
      }
    }
    return map;
  }

  function parseBootconfigText(text) {
    const map = {};
    if (!text) return map;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (key) map[key] = val;
    }
    return map;
  }

  function extractKernelBanner(bytes) {
    if (!bytes || bytes.length < 32) return '';
    const needle = [0x4C, 0x69, 0x6E, 0x75, 0x78, 0x20, 0x76, 0x65, 0x72, 0x73, 0x69, 0x6F, 0x6E, 0x20];
    const limit = Math.min(bytes.length - needle.length, 48 * 1024 * 1024);
    for (let i = 0; i < limit; i += 1) {
      if (bytes[i] !== 0x4C) continue;
      let match = true;
      for (let j = 1; j < needle.length; j += 1) {
        if (bytes[i + j] !== needle[j]) {
          match = false;
          break;
        }
      }
      if (match) {
        let end = i + needle.length;
        const maxEnd = Math.min(bytes.length, i + 200);
        while (end < maxEnd && bytes[end] >= 32 && bytes[end] <= 126) {
          end += 1;
        }
        const candidate = B.readAscii(bytes, i, end - i).trim();
        if (candidate.length >= 18 && /\d+\.\d+/.test(candidate)) {
          return candidate;
        }
      }
    }
    return '';
  }

  function detectSocPlatform(dtbs, cmdlineMap, bootconfigMap, props) {
    const sources = [];
    if (props['ro.board.platform']) sources.push(props['ro.board.platform']);
    if (props['ro.soc.model']) sources.push(props['ro.soc.model']);
    if (props['ro.hardware']) sources.push(props['ro.hardware']);
    if (cmdlineMap['androidboot.hardware']) sources.push(cmdlineMap['androidboot.hardware']);
    if (cmdlineMap['androidboot.platform']) sources.push(cmdlineMap['androidboot.platform']);
    if (bootconfigMap['androidboot.hardware']) sources.push(bootconfigMap['androidboot.hardware']);

    for (let i = 0; i < dtbs.length; i += 1) {
      const comps = dtbs[i].allCompatibles || [];
      for (let j = 0; j < comps.length; j += 1) {
        sources.push(comps[j]);
      }
      if (dtbs[i].model) sources.push(dtbs[i].model);
    }

    const combined = sources.join(' ').toLowerCase();
    let vendor = 'generic';
    let platform = props['ro.board.platform'] || cmdlineMap['androidboot.hardware'] || bootconfigMap['androidboot.hardware'] || '';

    const qcomMatch = combined.match(/\b(sm\d{4}|sdm\d{3}|msm\d{4}|apq\d{4}|kona|lahaina|taro|kalama|pineapple|sun|waipio|bengal|holi|blair|crow|monaco|lito|atoll|trinket|sdm845|sm8150|sm8250|sm8350|sm8450|sm8550|sm8650|sm8750)\b/);
    const mtkMatch = combined.match(/\b(mt\d{4}[a-z]?)\b/);
    const exynosMatch = combined.match(/\b(exynos\d{4}|s5e\d{4}|universal\d{4})\b/);
    const tensorMatch = combined.match(/\b(gs101|gs201|zuma|zumapro|laguna|tensor)\b/);
    const unisocMatch = combined.match(/\b(ums\d{4}|sc\d{4}[a-z]?|sp\d{4}|ud\d{3}|unisoc|sprd)\b/);
    const kirinMatch = combined.match(/\b(kirin\d{3,4}|hi\d{4})\b/);

    if (qcomMatch || combined.indexOf('qcom') !== -1 || combined.indexOf('qualcomm') !== -1) {
      vendor = 'qcom';
      if (!platform && qcomMatch) platform = qcomMatch[1];
    } else if (mtkMatch || combined.indexOf('mediatek') !== -1) {
      vendor = 'mediatek';
      if (!platform && mtkMatch) platform = mtkMatch[1];
    } else if (exynosMatch || combined.indexOf('samsung,exynos') !== -1 || combined.indexOf('exynos') !== -1) {
      vendor = 'exynos';
      if (!platform && exynosMatch) platform = exynosMatch[1];
    } else if (tensorMatch || combined.indexOf('google,gs') !== -1) {
      vendor = 'tensor';
      if (!platform && tensorMatch) platform = tensorMatch[1];
    } else if (unisocMatch) {
      vendor = 'unisoc';
      if (!platform && unisocMatch) platform = unisocMatch[1];
    } else if (kirinMatch) {
      vendor = 'kirin';
      if (!platform && kirinMatch) platform = kirinMatch[1];
    }

    if (!platform) {
      platform = vendor !== 'generic' ? vendor : 'generic';
    }

    const vendorLabels = {
      qcom: 'Qualcomm Snapdragon',
      mediatek: 'MediaTek Dimensity / Helio',
      exynos: 'Samsung Exynos',
      tensor: 'Google Tensor',
      unisoc: 'UNISOC / Spreadtrum',
      kirin: 'HiSilicon Kirin',
      generic: 'Generic ARM Platform'
    };

    return {
      vendor: vendor,
      vendorLabel: vendorLabels[vendor] || 'Generic',
      platform: platform.replace(/[^a-zA-Z0-9_-]/g, ''),
      matchedSignals: sources.slice(0, 8)
    };
  }

  function detectArchitecture(kernelInfo, ramdiskInfo, dtbs, props) {
    const abiProp = (props['ro.product.cpu.abi'] || props['ro.product.cpu.abilist'] || '').toLowerCase();
    if (abiProp.indexOf('arm64') !== -1) {
      return { arch: 'arm64', abi: 'arm64-v8a', source: 'ramdisk prop (ro.product.cpu.abi)' };
    }
    if (abiProp.indexOf('armeabi') !== -1) {
      return { arch: 'arm', abi: 'armeabi-v7a', source: 'ramdisk prop (ro.product.cpu.abi)' };
    }
    if (abiProp.indexOf('x86_64') !== -1) {
      return { arch: 'x86_64', abi: 'x86_64', source: 'ramdisk prop (ro.product.cpu.abi)' };
    }
    if (abiProp.indexOf('x86') !== -1) {
      return { arch: 'x86', abi: 'x86', source: 'ramdisk prop (ro.product.cpu.abi)' };
    }

    if (ramdiskInfo.elfArch) {
      return {
        arch: ramdiskInfo.elfArch.arch,
        abi: ramdiskInfo.elfArch.abi,
        source: 'ramdisk ELF (' + ramdiskInfo.elfArch.file + ')'
      };
    }

    if (kernelInfo.archHint) {
      return {
        arch: kernelInfo.archHint.arch,
        abi: kernelInfo.archHint.abi,
        source: kernelInfo.archHint.source
      };
    }

    const dtbText = dtbs.map(function (d) {
      return (d.model || '') + ' ' + (d.allCompatibles || []).join(' ');
    }).join(' ').toLowerCase();

    if (/cortex-a(53|55|57|72|73|75|76|77|78|510|520|710|715|720)|cortex-x|aarch64|armv8|sm\d{4}|mt6[789]\d{2}|exynos(9|2)\d{3}|gs[12]01|zuma/.test(dtbText)) {
      return { arch: 'arm64', abi: 'arm64-v8a', source: 'DTB compatible string' };
    }
    if (/cortex-a(7|8|9|15|17|32)|armv7|mt65\d{2}|msm8909|msm8226/.test(dtbText)) {
      return { arch: 'arm', abi: 'armeabi-v7a', source: 'DTB compatible string' };
    }

    return { arch: 'arm64', abi: 'arm64-v8a', source: 'default 64-bit assumption' };
  }

  async function inspectKernelPayload(kernelBytes) {
    const info = {
      present: false,
      size: 0,
      hasMtkHeader: false,
      compression: 'NONE',
      imageName: 'Image',
      banner: '',
      archHint: null,
      appendedDtbs: [],
      rawBytes: null,
      dtbBytes: null
    };

    if (!kernelBytes || kernelBytes.length === 0) return info;
    info.present = true;
    info.size = kernelBytes.length;
    info.rawBytes = kernelBytes;

    let payload = kernelBytes;
    if (payload.length > 512) {
      const kView = new DataView(payload.buffer, payload.byteOffset, 16);
      if (kView.getUint32(0, true) === 0x58881688) {
        info.hasMtkHeader = true;
        payload = payload.subarray(512);
      }
    }

    const appended = B.scanEmbeddedDtbs(payload, 64, payload.length, 8);
    if (appended.length > 0) {
      info.appendedDtbs = appended;
      const firstOff = appended[0].offset;
      const last = appended[appended.length - 1];
      info.dtbBytes = payload.subarray(firstOff, last.offset + last.totalSize);
    }

    const codec = B.detectCompression(payload);
    info.compression = codec;

    const compressedKernelOnly = (appended.length > 0 && appended[0].offset > 64)
      ? payload.subarray(0, appended[0].offset)
      : payload;

    let probeBytes = compressedKernelOnly;
    if (codec === 'GZIP' || codec === 'LZ4' || codec === 'LZ4_LEGACY') {
      const dec = await B.decompressPayload(compressedKernelOnly, 48 * 1024 * 1024);
      if (dec.data && dec.data.length > 64) {
        probeBytes = dec.data;
      }
    }

    if (probeBytes.length >= 64) {
      if (probeBytes[56] === 0x41 && probeBytes[57] === 0x52 && probeBytes[58] === 0x4D && probeBytes[59] === 0x64) {
        info.archHint = { arch: 'arm64', abi: 'arm64-v8a', source: 'ARM64 Image magic (0x644d5241)' };
      } else if (probeBytes[36] === 0x18 && probeBytes[37] === 0x28 && probeBytes[38] === 0x6F && probeBytes[39] === 0x01) {
        info.archHint = { arch: 'arm', abi: 'armeabi-v7a', source: 'ARM32 zImage magic (0x016f2818)' };
      } else if (probeBytes.length >= 518 && probeBytes[514] === 0x48 && probeBytes[515] === 0x64 && probeBytes[516] === 0x72 && probeBytes[517] === 0x53) {
        info.archHint = { arch: 'x86_64', abi: 'x86_64', source: 'x86 bzImage header (HdrS)' };
      }
    }

    info.banner = extractKernelBanner(probeBytes);
    if (!info.banner && probeBytes !== payload) {
      info.banner = extractKernelBanner(payload);
    }

    if (info.banner) {
      if (/aarch64|arm64/i.test(info.banner) && !info.archHint) {
        info.archHint = { arch: 'arm64', abi: 'arm64-v8a', source: 'kernel banner' };
      }
    }

    const hasAppended = appended.length > 0;
    if (codec === 'GZIP') {
      info.imageName = hasAppended ? 'Image.gz-dtb' : 'Image.gz';
    } else if (codec === 'LZ4' || codec === 'LZ4_LEGACY') {
      info.imageName = hasAppended ? 'Image.lz4-dtb' : 'Image.lz4';
    } else if (codec === 'ZIMAGE_ARM') {
      info.imageName = hasAppended ? 'zImage-dtb' : 'zImage';
    } else if (codec === 'RAW_IMAGE_ARM64') {
      info.imageName = hasAppended ? 'Image-dtb' : 'Image';
    } else if (codec === 'ZSTD') {
      info.imageName = 'Image.zst';
    } else {
      info.imageName = hasAppended ? 'Image-dtb' : 'Image';
    }

    return info;
  }

  async function inspectRamdiskSegment(segmentBytes) {
    const result = {
      compression: 'NONE',
      decompressedSize: 0,
      entryCount: 0,
      props: {},
      fstabs: [],
      hasFirstStage: false,
      hasRecoveryBinary: false,
      hasSbinRecovery: false,
      hasSystemBinRecovery: false,
      kernelModules: [],
      elfArch: null,
      fileList: []
    };

    if (!segmentBytes || segmentBytes.length === 0) return result;
    let payload = segmentBytes;
    if (payload.length > 512) {
      const rView = new DataView(payload.buffer, payload.byteOffset, 16);
      if (rView.getUint32(0, true) === 0x58881688) {
        payload = payload.subarray(512);
      }
    }

    const dec = await B.decompressPayload(payload, 64 * 1024 * 1024);
    result.compression = dec.codec;
    if (!dec.data || dec.data.length === 0) return result;
    result.decompressedSize = dec.data.length;

    const entries = B.parseCpioArchive(dec.data);
    result.entryCount = entries.length;

    for (let i = 0; i < entries.length; i += 1) {
      const ent = entries[i];
      const p = ent.name;
      if (result.fileList.length < 250) {
        result.fileList.push(p);
      }

      if (p.indexOf('first_stage_ramdisk') !== -1) {
        result.hasFirstStage = true;
      }
      if (p === 'sbin/recovery' || p.endsWith('/sbin/recovery')) {
        result.hasRecoveryBinary = true;
        result.hasSbinRecovery = true;
      }
      if (p === 'system/bin/recovery' || p.endsWith('/system/bin/recovery')) {
        result.hasRecoveryBinary = true;
        result.hasSystemBinRecovery = true;
      }
      if (p.endsWith('.ko')) {
        result.kernelModules.push(p);
      }

      if (
        !result.elfArch &&
        ent.size >= 64 &&
        (p === 'init' || p === 'sbin/recovery' || p === 'system/bin/recovery' || p === 'system/bin/init' || p.endsWith('/init'))
      ) {
        const elf = B.parseElfArch(ent.data);
        if (elf) {
          result.elfArch = { arch: elf.arch, abi: elf.abi, bits: elf.bits, file: p };
        }
      }

      if (
        ent.size > 0 && ent.size < 256 * 1024 &&
        (
          p === 'default.prop' ||
          p === 'prop.default' ||
          p.endsWith('/default.prop') ||
          p.endsWith('/prop.default') ||
          p.endsWith('build.prop')
        )
      ) {
        const txt = B.textDecoderUtf8.decode(ent.data);
        const parsedProps = B.parsePropText(txt);
        const keys = Object.keys(parsedProps);
        for (let k = 0; k < keys.length; k += 1) {
          if (!(keys[k] in result.props)) {
            result.props[keys[k]] = parsedProps[keys[k]];
          }
        }
      }

      if (
        ent.size > 0 && ent.size < 256 * 1024 &&
        (/(^|\/)(recovery|twrp)\.(fstab|flags)$/i.test(p) || /(^|\/)fstab\.[a-zA-Z0-9._-]+$/i.test(p))
      ) {
        result.fstabs.push({
          path: p,
          content: B.textDecoderUtf8.decode(ent.data)
        });
      }
    }

    return result;
  }

  function mergeRamdiskResults(list) {
    const merged = {
      compression: 'NONE',
      decompressedSize: 0,
      entryCount: 0,
      props: {},
      fstabs: [],
      hasFirstStage: false,
      hasRecoveryBinary: false,
      hasSbinRecovery: false,
      hasSystemBinRecovery: false,
      kernelModules: [],
      elfArch: null,
      fileList: []
    };
    const codecs = [];
    for (let i = 0; i < list.length; i += 1) {
      const r = list[i];
      if (!r) continue;
      if (r.compression && r.compression !== 'NONE' && codecs.indexOf(r.compression) === -1) {
        codecs.push(r.compression);
      }
      merged.decompressedSize += r.decompressedSize;
      merged.entryCount += r.entryCount;
      merged.hasFirstStage = merged.hasFirstStage || r.hasFirstStage;
      merged.hasRecoveryBinary = merged.hasRecoveryBinary || r.hasRecoveryBinary;
      merged.hasSbinRecovery = merged.hasSbinRecovery || r.hasSbinRecovery;
      merged.hasSystemBinRecovery = merged.hasSystemBinRecovery || r.hasSystemBinRecovery;
      if (!merged.elfArch && r.elfArch) merged.elfArch = r.elfArch;

      const keys = Object.keys(r.props);
      for (let k = 0; k < keys.length; k += 1) {
        if (!(keys[k] in merged.props)) merged.props[keys[k]] = r.props[keys[k]];
      }
      for (let f = 0; f < r.fstabs.length; f += 1) merged.fstabs.push(r.fstabs[f]);
      for (let m = 0; m < r.kernelModules.length; m += 1) merged.kernelModules.push(r.kernelModules[m]);
      for (let l = 0; l < r.fileList.length && merged.fileList.length < 300; l += 1) {
        merged.fileList.push(r.fileList[l]);
      }
    }
    merged.compression = codecs.length > 0 ? codecs.join(' + ') : 'NONE';
    return merged;
  }

  function classifyAndroidGeneration(parsed) {
    const header = parsed.header;
    const os = parsed.osVersion;
    const props = parsed.ramdisk.props || {};
    const cmdMap = parsed.cmdlineParams || {};
    const bcMap = parsed.bootconfigParams || {};
    const signals = [];

    const propRelease = parseInt(
      props['ro.build.version.release'] ||
      props['ro.bootimage.build.version.release'] ||
      props['ro.vendor.build.version.release'] ||
      '0',
      10
    ) || 0;
    const propSdk = parseInt(
      props['ro.build.version.sdk'] ||
      props['ro.bootimage.build.version.sdk'] ||
      props['ro.vendor.build.version.sdk'] ||
      '0',
      10
    ) || 0;
    let effectiveOsMajor = os.major || propRelease || 0;
    if (!effectiveOsMajor && propSdk >= 21) {
      const sdkMap = {
        21: 5, 22: 5, 23: 6, 24: 7, 25: 7, 26: 8, 27: 8,
        28: 9, 29: 10, 30: 11, 31: 12, 32: 12, 33: 13, 34: 14, 35: 15, 36: 16
      };
      effectiveOsMajor = sdkMap[propSdk] || (propSdk >= 35 ? 15 : 0);
    }

    const fstab = parsed.fstab || { origin: 'SYNTHESIZED', hasLogical: false, hasSlotSelect: false, hasRecoveryPartition: false, entries: [], sourceFiles: [] };
    const isVendorBoot = header.magic === 'VNDRBOOT';
    const hasRecoveryFragment = (header.vendorRamdiskTable || []).some(function (e) {
      return e.type === 2;
    });
    const hasDlkmFragment = (header.vendorRamdiskTable || []).some(function (e) {
      return e.type === 3;
    });
    const gkiBannerMatch = (parsed.kernel.banner || '').match(/android(1[2-9]|[2-9]\d)-(\d+\.\d+)/i);
    if (!effectiveOsMajor && gkiBannerMatch) {
      effectiveOsMajor = parseInt(gkiBannerMatch[1], 10);
    }

    const propDynamic = props['ro.boot.dynamic_partitions'] === 'true' || props['ro.boot.dynamic_partitions_retrofit'] === 'true';
    const propAb = props['ro.build.ab_update'] === 'true';
    const propSar = props['ro.build.system_root_image'] === 'true';
    const cmdSlot = Boolean(cmdMap['androidboot.slot_suffix'] || bcMap['androidboot.slot_suffix']);
    const fstabHasLogical = Boolean(fstab.hasLogical);
    const fstabHasSlotSelect = Boolean(fstab.hasSlotSelect);
    const fstabProvesAOnly = fstab.origin === 'RAMDISK' && fstab.hasRecoveryPartition && !fstabHasSlotSelect && !propAb;

    const isGki = isVendorBoot || header.headerVersion >= 3 || Boolean(gkiBannerMatch);
    const isDynamic = isGki || header.headerVersion >= 2 || effectiveOsMajor >= 10 || propDynamic || fstabHasLogical || parsed.ramdisk.hasFirstStage;
    const isSystemAsRoot = isDynamic || effectiveOsMajor >= 9 || propSar || Boolean(cmdMap['skip_initramfs']) || header.headerVersion === 1;
    const isAB = !fstabProvesAOnly && (
      propAb ||
      cmdSlot ||
      fstabHasSlotSelect ||
      (isVendorBoot && header.headerVersion >= 4) ||
      (header.headerVersion >= 3 && !parsed.imageRole.startsWith('recovery'))
    );
    const hasRecoveryDtbo = header.recoveryDtboSize > 0;

    let era = 'LEGACY';
    let tier = 'LEGACY_NON_SAR';
    let badgeLabel = 'LEGACY A7-8 / NON-SAR';
    let androidRange = 'Android 7.0 - 8.1 (API 24-27)';
    let twrpBranch = 'twrp-9.0';
    let productPrefix = 'omni';

    if (isGki) {
      era = 'MODERN';
      tier = 'MODERN_GKI';
      badgeLabel = isVendorBoot ? 'MODERN GKI / VENDOR_BOOT' : 'MODERN GKI / BOOT v' + header.headerVersion;
      const apiByMajor = { 12: 31, 13: 33, 14: 34, 15: 35, 16: 36 };
      const resolvedApi = propSdk >= 31 ? propSdk : (apiByMajor[effectiveOsMajor] || (effectiveOsMajor + 20));
      androidRange = effectiveOsMajor >= 12
        ? 'Android ' + effectiveOsMajor + ' (GKI 2.0 / API ' + resolvedApi + ')'
        : 'Android 12 - 15+ (GKI 2.0)';
      twrpBranch = 'twrp-12.1';
      productPrefix = 'twrp';
    } else if (isDynamic) {
      era = 'MODERN';
      tier = 'MODERN_DYNAMIC';
      badgeLabel = effectiveOsMajor >= 12
        ? ('MODERN A' + effectiveOsMajor + ' / DYNAMIC SUPER')
        : 'MODERN A10-11 / DYNAMIC SUPER';
      androidRange = effectiveOsMajor >= 10
        ? 'Android ' + effectiveOsMajor + ' (Dynamic Partitions / Header v' + header.headerVersion + ')'
        : 'Android 10 - 11 (Dynamic Partitions)';
      twrpBranch = effectiveOsMajor >= 12 ? 'twrp-12.1' : (effectiveOsMajor >= 11 ? 'twrp-11' : 'twrp-10.0');
      productPrefix = 'twrp';
    } else if (isSystemAsRoot) {
      era = 'LEGACY';
      tier = 'LEGACY_SAR';
      badgeLabel = 'LEGACY A9 PIE / SAR';
      androidRange = 'Android 9.0 Pie (Legacy SAR / API 28)';
      twrpBranch = 'twrp-9.0';
      productPrefix = 'omni';
    }

    const isRecoveryAsBoot = Boolean(
      isAB &&
      !isVendorBoot &&
      parsed.imageRole === 'boot' &&
      !hasRecoveryFragment
    );
    const isVendorBootRecovery = Boolean(
      isVendorBoot && (hasRecoveryFragment || header.headerVersion >= 3)
    );

    signals.push({
      key: 'HEADER_MAGIC_VERSION',
      value: header.magic + ' v' + header.headerVersion,
      impact: header.headerVersion >= 2 || isVendorBoot ? 'MODERN' : 'LEGACY'
    });
    if (effectiveOsMajor > 0) {
      signals.push({
        key: 'ANDROID_OS_VERSION',
        value: 'Android ' + (os.osString || String(effectiveOsMajor)) + (os.patchLevel ? ' (' + os.patchLevel + ')' : ''),
        impact: effectiveOsMajor >= 10 ? 'MODERN' : 'LEGACY'
      });
    }
    if (isVendorBoot) {
      signals.push({
        key: 'VENDOR_BOOT_SPLIT',
        value: 'Split vendor ramdisk' + (hasRecoveryFragment ? ' + RECOVERY table entry' : '') + (hasDlkmFragment ? ' + DLKM' : ''),
        impact: 'MODERN'
      });
    }
    if (gkiBannerMatch) {
      signals.push({
        key: 'GKI_KERNEL_BANNER',
        value: gkiBannerMatch[0],
        impact: 'MODERN'
      });
    }
    signals.push({
      key: 'PARTITION_SCHEME',
      value: isDynamic ? 'Dynamic Partitions (super)' : (isSystemAsRoot ? 'Legacy System-as-Root (SAR)' : 'Standalone Physical Partitions (Non-SAR)'),
      impact: isDynamic ? 'MODERN' : 'LEGACY'
    });
    signals.push({
      key: 'SLOT_TOPOLOGY',
      value: isAB ? 'A/B Seamless Updates' + (isRecoveryAsBoot ? ' (recovery_as_boot)' : (isVendorBootRecovery ? ' (vendor_boot recovery)' : '')) : 'A-Only Standalone Recovery',
      impact: isAB ? 'MODERN' : 'LEGACY'
    });
    if (hasRecoveryDtbo) {
      signals.push({
        key: 'RECOVERY_DTBO',
        value: B.formatBytes(header.recoveryDtboSize) + ' embedded DTBO',
        impact: 'SAR'
      });
    }
    if (parsed.avb) {
      signals.push({
        key: 'AVB_FOOTER',
        value: 'AVB v' + parsed.avb.version + ' verified image',
        impact: 'MODERN'
      });
    }
    signals.push({
      key: 'FSTAB_PROVENANCE',
      value: fstab.origin === 'SYNTHESIZED'
        ? 'Synthesized (no ramdisk or DTB fstab)'
        : (fstab.origin + ': ' + fstab.sourceFiles.join(', ') + ' (' + fstab.entries.length + ' entries)'),
      impact: fstab.origin === 'SYNTHESIZED' ? 'LEGACY' : 'MODERN'
    });

    return {
      era: era,
      tier: tier,
      badgeLabel: badgeLabel,
      androidRange: androidRange,
      effectiveOsMajor: effectiveOsMajor,
      twrpBranch: twrpBranch,
      productPrefix: productPrefix,
      isAB: isAB,
      isDynamic: isDynamic,
      isSystemAsRoot: isSystemAsRoot,
      isGki: isGki,
      isVendorBoot: isVendorBoot,
      isRecoveryAsBoot: isRecoveryAsBoot,
      isVendorBootRecovery: isVendorBootRecovery,
      hasRecoveryDtbo: hasRecoveryDtbo,
      hasRecoveryFragment: hasRecoveryFragment,
      hasDlkmFragment: hasDlkmFragment,
      signals: signals
    };
  }

  function inferDeviceIdentity(parsed, fileName) {
    const props = parsed.ramdisk.props || {};
    const dtb0 = parsed.dtbs[0] || null;

    let codename = props['ro.product.device'] ||
      props['ro.product.bootimage.device'] ||
      props['ro.product.vendor.device'] ||
      props['ro.product.system.device'] ||
      props['ro.product.odm.device'] ||
      props['ro.build.product'] ||
      parsed.header.boardName ||
      '';

    let manufacturer = props['ro.product.manufacturer'] ||
      props['ro.product.bootimage.manufacturer'] ||
      props['ro.product.vendor.manufacturer'] ||
      props['ro.product.bootimage.brand'] ||
      props['ro.product.brand'] ||
      '';

    let model = props['ro.product.model'] ||
      props['ro.product.bootimage.model'] ||
      props['ro.product.vendor.model'] ||
      (dtb0 && dtb0.model) ||
      '';

    if (!manufacturer && dtb0 && dtb0.compatible && dtb0.compatible.length > 0) {
      const firstComp = dtb0.compatible[0];
      const comma = firstComp.indexOf(',');
      if (comma > 0) {
        const prefix = firstComp.slice(0, comma).toLowerCase();
        const vendorMap = {
          qcom: 'qualcomm',
          mediatek: 'mediatek',
          samsung: 'samsung',
          google: 'google',
          xiaomi: 'xiaomi',
          oneplus: 'oneplus',
          motorola: 'motorola',
          sony: 'sony',
          asus: 'asus',
          nothing: 'nothing'
        };
        manufacturer = vendorMap[prefix] || prefix;
        if (!codename) {
          codename = firstComp.slice(comma + 1).replace(/[^a-zA-Z0-9_-]/g, '_');
        }
      }
    }

    if (!codename && fileName) {
      const cleaned = fileName
        .replace(/\.img$/i, '')
        .replace(/^(vendor_boot|recovery|boot)[_-]?/i, '')
        .replace(/[^a-zA-Z0-9_-]/g, '');
      if (cleaned && cleaned.length >= 2) {
        codename = cleaned.toLowerCase();
      }
    }

    codename = (codename || 'generic_device').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    manufacturer = (manufacturer || parsed.soc.vendor || 'oem').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    model = model || (manufacturer.toUpperCase() + ' ' + codename.toUpperCase());

    return {
      codename: codename,
      manufacturer: manufacturer,
      model: model
    };
  }

  function detectImageRole(magic, fileName, header, ramdisk) {
    if (magic === 'VNDRBOOT') return 'vendor_boot';
    const lower = (fileName || '').toLowerCase();
    if (lower.indexOf('vendor_boot') !== -1) return 'vendor_boot';
    if (lower.indexOf('recovery') !== -1) return 'recovery';
    if (lower.indexOf('init_boot') !== -1) return 'init_boot';
    if (header.recoveryDtboSize > 0) return 'recovery';
    if (ramdisk && ramdisk.hasRecoveryBinary) return 'recovery';
    return 'boot';
  }

  async function parseBootImage(arrayBuffer, fileName) {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length < 64) {
      throw new Error('Image buffer too small (' + bytes.length + ' bytes). Expected ANDROID! or VNDRBOOT header.');
    }

    const view = new DataView(arrayBuffer);
    const magic = B.readAscii(bytes, 0, 8);

    if (magic !== 'ANDROID!' && magic !== 'VNDRBOOT') {
      throw new Error('Unsupported binary magic "' + magic.replace(/[^\x20-\x7E]/g, '.') + '". Expected ANDROID! (boot/recovery) or VNDRBOOT (vendor_boot).');
    }

    const sha256 = await B.computeSha256(arrayBuffer);
    const avb = B.parseAvbFooter(bytes);

    const header = {
      magic: magic,
      headerVersion: 0,
      headerSize: 0,
      pageSize: 4096,
      kernelSize: 0,
      kernelAddr: 0,
      ramdiskSize: 0,
      ramdiskAddr: 0,
      secondSize: 0,
      secondAddr: 0,
      tagsAddr: 0,
      dtbSize: 0,
      dtbAddr: 0n,
      recoveryDtboSize: 0,
      recoveryDtboOffset: 0n,
      signatureSize: 0,
      osVersionRaw: 0,
      boardName: '',
      cmdline: '',
      idHex: '',
      legacyDtSize: 0,
      addressesDelegated: false,
      vendorRamdiskTableSize: 0,
      vendorRamdiskTableEntryNum: 0,
      vendorRamdiskTableEntrySize: 0,
      vendorRamdiskTable: [],
      bootconfigSize: 0,
      bootconfigText: ''
    };

    const layout = {
      kernelOffset: 0,
      ramdiskOffset: 0,
      secondOffset: 0,
      recoveryDtboOffset: 0,
      dtbOffset: 0,
      vendorRamdiskTableOffset: 0,
      bootconfigOffset: 0,
      signatureOffset: 0
    };

    if (magic === 'ANDROID!') {
      const rawVer = view.getUint32(0x28, true);
      if (rawVer > 10) {
        header.headerVersion = 0;
        header.legacyDtSize = rawVer;
      } else {
        header.headerVersion = rawVer;
      }

      if (header.headerVersion >= 3) {
        header.pageSize = 4096;
        header.kernelSize = view.getUint32(0x08, true);
        header.ramdiskSize = view.getUint32(0x0C, true);
        header.osVersionRaw = view.getUint32(0x10, true);
        header.headerSize = view.getUint32(0x14, true) || (header.headerVersion === 4 ? 1584 : 1580);
        header.cmdline = B.readAscii(bytes, 0x2C, Math.min(1536, bytes.length - 0x2C)).trim();
        if (header.headerVersion >= 4 && bytes.length >= 0x630) {
          header.signatureSize = view.getUint32(0x62C, true);
        }
        header.addressesDelegated = true;

        layout.kernelOffset = 4096;
        layout.ramdiskOffset = layout.kernelOffset + B.alignUp(header.kernelSize, 4096);
        layout.signatureOffset = layout.ramdiskOffset + B.alignUp(header.ramdiskSize, 4096);
      } else {
        header.kernelSize = view.getUint32(0x08, true);
        header.kernelAddr = view.getUint32(0x0C, true);
        header.ramdiskSize = view.getUint32(0x10, true);
        header.ramdiskAddr = view.getUint32(0x14, true);
        header.secondSize = view.getUint32(0x18, true);
        header.secondAddr = view.getUint32(0x1C, true);
        header.tagsAddr = view.getUint32(0x20, true);
        const rawPage = view.getUint32(0x24, true);
        header.pageSize = (rawPage >= 512 && rawPage <= 65536 && (rawPage & (rawPage - 1)) === 0) ? rawPage : 2048;
        header.osVersionRaw = view.getUint32(0x2C, true);
        header.boardName = B.readAscii(bytes, 0x30, 16).trim();
        const cmd1 = B.readAscii(bytes, 0x40, Math.min(512, Math.max(0, bytes.length - 0x40))).trim();
        const idBytes = bytes.subarray(0x240, Math.min(bytes.length, 0x260));
        let idStr = '';
        for (let i = 0; i < idBytes.length; i += 1) {
          idStr += idBytes[i].toString(16).padStart(2, '0');
        }
        header.idHex = idStr;
        const cmd2 = bytes.length > 0x260 ? B.readAscii(bytes, 0x260, Math.min(1024, bytes.length - 0x260)).trim() : '';
        header.cmdline = [cmd1, cmd2].filter(Boolean).join(' ').trim();
        header.headerSize = 1632;

        if (header.headerVersion >= 1 && bytes.length >= 0x670) {
          header.recoveryDtboSize = view.getUint32(0x660, true);
          header.recoveryDtboOffset = B.readUint64LE(view, 0x664);
          header.headerSize = view.getUint32(0x66C, true) || 1648;
        }
        if (header.headerVersion >= 2 && bytes.length >= 0x67C) {
          header.dtbSize = view.getUint32(0x670, true);
          header.dtbAddr = B.readUint64LE(view, 0x674);
          header.headerSize = view.getUint32(0x66C, true) || 1660;
        }

        layout.kernelOffset = B.alignUp(header.headerSize, header.pageSize);
        layout.ramdiskOffset = layout.kernelOffset + B.alignUp(header.kernelSize, header.pageSize);
        layout.secondOffset = layout.ramdiskOffset + B.alignUp(header.ramdiskSize, header.pageSize);
        const computedDtboOff = layout.secondOffset + B.alignUp(header.secondSize, header.pageSize);
        const hdrDtboOff = Number(header.recoveryDtboOffset);
        layout.recoveryDtboOffset = (hdrDtboOff > 0 && hdrDtboOff + header.recoveryDtboSize <= bytes.length) ? hdrDtboOff : computedDtboOff;
        if (header.headerVersion >= 2) {
          layout.dtbOffset = layout.recoveryDtboOffset + B.alignUp(header.recoveryDtboSize, header.pageSize);
        } else if (header.legacyDtSize > 0) {
          header.dtbSize = header.legacyDtSize;
          layout.dtbOffset = layout.secondOffset + B.alignUp(header.secondSize, header.pageSize);
        }
      }
    } else {
      if (bytes.length < 0x840) {
        throw new Error('VNDRBOOT image truncated before minimum v3 header size (2112 bytes).');
      }
      header.headerVersion = view.getUint32(0x08, true);
      const rawPage = view.getUint32(0x0C, true);
      header.pageSize = (rawPage >= 512 && rawPage <= 65536 && (rawPage & (rawPage - 1)) === 0) ? rawPage : 4096;
      header.kernelAddr = view.getUint32(0x10, true);
      header.ramdiskAddr = view.getUint32(0x14, true);
      header.ramdiskSize = view.getUint32(0x18, true);
      header.cmdline = B.readAscii(bytes, 0x1C, 2048).trim();
      header.tagsAddr = view.getUint32(0x81C, true);
      header.boardName = B.readAscii(bytes, 0x820, 16).trim();
      header.headerSize = view.getUint32(0x830, true) || (header.headerVersion >= 4 ? 2128 : 2112);
      header.dtbSize = view.getUint32(0x834, true);
      header.dtbAddr = B.readUint64LE(view, 0x838);

      layout.ramdiskOffset = B.alignUp(header.headerSize, header.pageSize);
      layout.dtbOffset = layout.ramdiskOffset + B.alignUp(header.ramdiskSize, header.pageSize);

      if (header.headerVersion >= 4 && bytes.length >= 0x850) {
        header.vendorRamdiskTableSize = view.getUint32(0x840, true);
        header.vendorRamdiskTableEntryNum = view.getUint32(0x844, true);
        header.vendorRamdiskTableEntrySize = view.getUint32(0x848, true) || 108;
        header.bootconfigSize = view.getUint32(0x84C, true);

        layout.vendorRamdiskTableOffset = layout.dtbOffset + B.alignUp(header.dtbSize, header.pageSize);
        layout.bootconfigOffset = layout.vendorRamdiskTableOffset + B.alignUp(header.vendorRamdiskTableSize, header.pageSize);

        const entrySize = Math.max(108, header.vendorRamdiskTableEntrySize);
        const count = Math.min(header.vendorRamdiskTableEntryNum, 64);
        for (let i = 0; i < count; i += 1) {
          const pos = layout.vendorRamdiskTableOffset + i * entrySize;
          if (pos + 108 > bytes.length) break;
          const eSize = view.getUint32(pos, true);
          const eOff = view.getUint32(pos + 4, true);
          const eType = view.getUint32(pos + 8, true);
          const eName = B.readAscii(bytes, pos + 12, 32).trim();
          const boardIds = [];
          for (let b = 0; b < 16; b += 1) {
            const val = view.getUint32(pos + 44 + b * 4, true);
            if (val !== 0) boardIds.push(B.hex32(val));
          }
          header.vendorRamdiskTable.push({
            index: i,
            size: eSize,
            offset: eOff,
            type: eType,
            typeName: VENDOR_RAMDISK_TYPES[eType] || ('TYPE_' + eType),
            name: eName || ('ramdisk_' + i),
            boardIds: boardIds
          });
        }

        if (header.bootconfigSize > 0 && layout.bootconfigOffset + header.bootconfigSize <= bytes.length) {
          const bcSlice = bytes.subarray(layout.bootconfigOffset, layout.bootconfigOffset + header.bootconfigSize);
          header.bootconfigText = B.textDecoderUtf8.decode(bcSlice).replace(/\0+$/, '').trim();
        }
      }
    }

    const osVersion = unpackOsVersion(header.osVersionRaw);
    const offsets = computeBaseAndOffsets(header);

    let kernelSlice = null;
    if (header.kernelSize > 0 && layout.kernelOffset + header.kernelSize <= bytes.length) {
      kernelSlice = bytes.subarray(layout.kernelOffset, layout.kernelOffset + header.kernelSize);
    }
    const kernel = await inspectKernelPayload(kernelSlice);

    const ramdiskResults = [];
    if (header.magic === 'VNDRBOOT' && header.vendorRamdiskTable.length > 0) {
      for (let i = 0; i < header.vendorRamdiskTable.length; i += 1) {
        const entry = header.vendorRamdiskTable[i];
        const segStart = layout.ramdiskOffset + entry.offset;
        const segEnd = Math.min(bytes.length, segStart + entry.size);
        if (entry.size > 0 && segStart < bytes.length) {
          const segRes = await inspectRamdiskSegment(bytes.subarray(segStart, segEnd));
          entry.compression = segRes.compression;
          entry.entryCount = segRes.entryCount;
          ramdiskResults.push(segRes);
        }
      }
    } else if (header.ramdiskSize > 0 && layout.ramdiskOffset < bytes.length) {
      const rEnd = Math.min(bytes.length, layout.ramdiskOffset + header.ramdiskSize);
      ramdiskResults.push(await inspectRamdiskSegment(bytes.subarray(layout.ramdiskOffset, rEnd)));
    }
    const ramdisk = mergeRamdiskResults(ramdiskResults);

    let dtbs = [];
    let dtbBytes = null;
    if (header.dtbSize > 0 && layout.dtbOffset + header.dtbSize <= bytes.length) {
      dtbBytes = bytes.subarray(layout.dtbOffset, layout.dtbOffset + header.dtbSize);
      dtbs = B.scanEmbeddedDtbs(dtbBytes, 0, dtbBytes.length, 16);
    } else if (kernel.appendedDtbs.length > 0) {
      dtbs = kernel.appendedDtbs;
      dtbBytes = kernel.dtbBytes;
    }

    let dtboBytes = null;
    if (header.recoveryDtboSize > 0 && layout.recoveryDtboOffset + header.recoveryDtboSize <= bytes.length) {
      dtboBytes = bytes.subarray(layout.recoveryDtboOffset, layout.recoveryDtboOffset + header.recoveryDtboSize);
      if (dtbs.length === 0) {
        dtbs = B.scanEmbeddedDtbs(dtboBytes, 0, dtboBytes.length, 8);
      }
    }

    const cmdlineParams = parseCmdlineParams(header.cmdline);
    const bootconfigParams = parseBootconfigText(header.bootconfigText);
    const soc = detectSocPlatform(dtbs, cmdlineParams, bootconfigParams, ramdisk.props);
    const architecture = detectArchitecture(kernel, ramdisk, dtbs, ramdisk.props);
    const imageRole = detectImageRole(header.magic, fileName, header, ramdisk);

    const parsed = {
      fileName: fileName || 'image.img',
      fileSize: bytes.length,
      sha256: sha256,
      imageRole: imageRole,
      header: header,
      layout: layout,
      osVersion: osVersion,
      offsets: offsets,
      kernel: kernel,
      ramdisk: ramdisk,
      dtbs: dtbs,
      avb: avb,
      cmdlineParams: cmdlineParams,
      bootconfigParams: bootconfigParams,
      soc: soc,
      architecture: architecture,
      artifacts: {
        kernelBytes: kernel.rawBytes,
        dtbBytes: dtbBytes,
        dtboBytes: dtboBytes,
        bootconfigBytes: header.bootconfigText ? B.textEncoderUtf8.encode(header.bootconfigText + '\n') : null
      },
      companion: null
    };

    parsed.fstab = Fstab.analyzeFstabs(parsed);
    parsed.classification = classifyAndroidGeneration(parsed);
    parsed.identity = inferDeviceIdentity(parsed, fileName);

    return parsed;
  }

  function mergeCompanionImages(primary, secondary) {
    let bootImg = null;
    let vendorImg = null;
    if (primary.header.magic === 'VNDRBOOT' && secondary.header.magic === 'ANDROID!') {
      vendorImg = primary;
      bootImg = secondary;
    } else if (primary.header.magic === 'ANDROID!' && secondary.header.magic === 'VNDRBOOT') {
      bootImg = primary;
      vendorImg = secondary;
    } else {
      return primary;
    }

    const mergedHeader = Object.assign({}, vendorImg.header, {
      magic: 'ANDROID! + VNDRBOOT',
      headerVersion: Math.max(bootImg.header.headerVersion, vendorImg.header.headerVersion),
      kernelSize: bootImg.header.kernelSize,
      osVersionRaw: bootImg.header.osVersionRaw || vendorImg.header.osVersionRaw,
      signatureSize: bootImg.header.signatureSize,
      cmdline: [vendorImg.header.cmdline, bootImg.header.cmdline].filter(Boolean).join(' ').trim(),
      addressesDelegated: false
    });

    const mergedRamdisk = mergeRamdiskResults([vendorImg.ramdisk, bootImg.ramdisk]);
    const mergedDtbs = vendorImg.dtbs.length > 0 ? vendorImg.dtbs : bootImg.dtbs;
    const mergedCmdParams = Object.assign({}, bootImg.cmdlineParams, vendorImg.cmdlineParams);
    const mergedBcParams = Object.assign({}, bootImg.bootconfigParams, vendorImg.bootconfigParams);
    const mergedSoc = detectSocPlatform(mergedDtbs, mergedCmdParams, mergedBcParams, mergedRamdisk.props);
    const mergedArch = detectArchitecture(bootImg.kernel, mergedRamdisk, mergedDtbs, mergedRamdisk.props);

    const merged = {
      fileName: bootImg.fileName + ' + ' + vendorImg.fileName,
      fileSize: bootImg.fileSize + vendorImg.fileSize,
      sha256: bootImg.sha256,
      companionSha256: vendorImg.sha256,
      imageRole: 'boot+vendor_boot',
      header: mergedHeader,
      layout: vendorImg.layout,
      osVersion: bootImg.osVersion.valid ? bootImg.osVersion : vendorImg.osVersion,
      offsets: computeBaseAndOffsets(mergedHeader),
      kernel: bootImg.kernel,
      ramdisk: mergedRamdisk,
      dtbs: mergedDtbs,
      avb: bootImg.avb || vendorImg.avb,
      cmdlineParams: mergedCmdParams,
      bootconfigParams: mergedBcParams,
      soc: mergedSoc,
      architecture: mergedArch,
      artifacts: {
        kernelBytes: bootImg.artifacts.kernelBytes,
        dtbBytes: vendorImg.artifacts.dtbBytes || bootImg.artifacts.dtbBytes,
        dtboBytes: vendorImg.artifacts.dtboBytes || bootImg.artifacts.dtboBytes,
        bootconfigBytes: vendorImg.artifacts.bootconfigBytes
      },
      companion: {
        bootFileName: bootImg.fileName,
        bootSize: bootImg.fileSize,
        vendorFileName: vendorImg.fileName,
        vendorSize: vendorImg.fileSize
      }
    };

    merged.fstab = Fstab.analyzeFstabs(merged);
    const classSource = Object.assign({}, merged, {
      header: Object.assign({}, mergedHeader, { magic: 'VNDRBOOT' })
    });
    merged.classification = classifyAndroidGeneration(classSource);
    merged.classification.badgeLabel = 'MODERN GKI / BOOT + VENDOR_BOOT';
    merged.identity = inferDeviceIdentity(merged, vendorImg.fileName);

    return merged;
  }

  global.TWRPForge = global.TWRPForge || {};
  global.TWRPForge.Parser = {
    parseBootImage: parseBootImage,
    mergeCompanionImages: mergeCompanionImages,
    unpackOsVersion: unpackOsVersion
  };
})(window);
