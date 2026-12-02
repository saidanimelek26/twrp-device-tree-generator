(function (global) {
  'use strict';

  const KNOWN_FS_TYPES = {
    ext4: true,
    ext3: true,
    ext2: true,
    f2fs: true,
    erofs: true,
    emmc: true,
    vfat: true,
    exfat: true,
    ntfs: true,
    auto: true,
    mtd: true,
    bml: true,
    squashfs: true,
    ubifs: true,
    yaffs2: true,
    swap: true,
    raw: true
  };

  const SKIP_FS_TYPES = {
    swap: true,
    tmpfs: true,
    overlay: true,
    debugfs: true,
    pstore: true,
    none: true
  };

  const SKIP_MOUNT_POINTS = {
    none: true,
    swap: true
  };

  const CORE_RECOVERY_MOUNTS = {
    '/system': true,
    '/system_root': true,
    '/system_ext': true,
    '/product': true,
    '/vendor': true,
    '/odm': true,
    '/vendor_dlkm': true,
    '/system_dlkm': true,
    '/odm_dlkm': true,
    '/metadata': true,
    '/data': true,
    '/cache': true,
    '/misc': true,
    '/prism': true,
    '/optics': true
  };

  const DISPLAY_NAMES = {
    boot: { label: 'Boot', backup: 1, flashimg: 1, category: 'boot' },
    recovery: { label: 'Recovery', backup: 1, flashimg: 1, category: 'boot' },
    vendor_boot: { label: 'Vendor Boot', backup: 1, flashimg: 1, category: 'boot' },
    init_boot: { label: 'Init Boot', backup: 1, flashimg: 1, category: 'boot' },
    dtbo: { label: 'DTBO', backup: 1, flashimg: 1, category: 'boot' },
    odmdtbo: { label: 'ODM DTBO', backup: 1, flashimg: 1, category: 'boot' },
    vbmeta: { label: 'VBMeta', backup: 1, flashimg: 1, category: 'avb' },
    vbmeta_system: { label: 'VBMeta System', backup: 1, flashimg: 1, category: 'avb' },
    vbmeta_vendor: { label: 'VBMeta Vendor', backup: 1, flashimg: 1, category: 'avb' },
    vbmeta_samsung: { label: 'VBMeta Samsung', backup: 1, flashimg: 1, category: 'avb' },
    super: { label: 'Super', backup: 0, flashimg: 1, category: 'dynamic' },
    persist: { label: 'Persist', backup: 1, flashimg: 1, category: 'oem' },
    efs: { label: 'EFS', backup: 1, flashimg: 0, category: 'oem' },
    sec_efs: { label: 'Sec EFS', backup: 1, flashimg: 0, category: 'oem' },
    nvram: { label: 'NVRAM', backup: 1, flashimg: 1, category: 'oem' },
    nvdata: { label: 'NVDATA', backup: 1, flashimg: 0, category: 'oem' },
    nvcfg: { label: 'NVCFG', backup: 1, flashimg: 0, category: 'oem' },
    protect_f: { label: 'Protect F', backup: 1, flashimg: 0, category: 'oem' },
    protect_s: { label: 'Protect S', backup: 1, flashimg: 0, category: 'oem' },
    protect1: { label: 'Protect F', backup: 1, flashimg: 0, category: 'oem' },
    protect2: { label: 'Protect S', backup: 1, flashimg: 0, category: 'oem' },
    proinfo: { label: 'Proinfo', backup: 1, flashimg: 0, category: 'oem' },
    modem: { label: 'Modem', backup: 1, flashimg: 0, category: 'firmware' },
    firmware: { label: 'Firmware', backup: 1, flashimg: 0, category: 'firmware' },
    md1img: { label: 'Modem (md1img)', backup: 1, flashimg: 1, category: 'firmware' },
    md1dsp: { label: 'Modem DSP', backup: 1, flashimg: 0, category: 'firmware' },
    dsp: { label: 'DSP', backup: 1, flashimg: 0, category: 'firmware' },
    bt_firmware: { label: 'Bluetooth', backup: 1, flashimg: 0, category: 'firmware' },
    modemst1: { label: 'EFS1', backup: 1, flashimg: 0, category: 'oem' },
    modemst2: { label: 'EFS2', backup: 1, flashimg: 0, category: 'oem' },
    fsc: { label: 'EFSC', backup: 1, flashimg: 0, category: 'oem' },
    fsg: { label: 'EFSG', backup: 1, flashimg: 0, category: 'oem' },
    lk: { label: 'Bootloader (LK)', backup: 1, flashimg: 1, category: 'firmware' },
    bootloader: { label: 'Bootloader', backup: 1, flashimg: 1, category: 'firmware' },
    tee1: { label: 'TEE1', backup: 1, flashimg: 0, category: 'firmware' },
    tee2: { label: 'TEE2', backup: 1, flashimg: 0, category: 'firmware' },
    logo: { label: 'Logo', backup: 1, flashimg: 1, category: 'firmware' },
    splash: { label: 'Splash', backup: 1, flashimg: 1, category: 'firmware' },
    prism: { label: 'Prism', backup: 1, flashimg: 1, category: 'oem' },
    optics: { label: 'Optics', backup: 1, flashimg: 1, category: 'oem' },
    frp: { label: 'FRP / Persistent', backup: 0, flashimg: 0, category: 'other' },
    persistent: { label: 'Persistent', backup: 0, flashimg: 0, category: 'other' }
  };

  const SECONDARY_MTK_PARTITIONS = {
    uh: true,
    lk2: true,
    para: true,
    expdb: true,
    seccfg: true,
    tzar: true,
    scp1: true,
    scp2: true,
    sspm_1: true,
    sspm_2: true,
    dpm_1: true,
    dpm_2: true,
    mcupm_1: true,
    mcupm_2: true,
    md1arm7: true,
    md3img: true,
    gz1: true,
    gz2: true,
    spmfw: true,
    pi_img: true,
    boot_para: true,
    otp: true
  };

  function cleanCommaList(raw) {
    if (!raw) return 'defaults';
    const cleaned = String(raw)
      .split(',')
      .map(function (t) { return t.trim(); })
      .filter(function (t) { return t.length > 0; });
    if (cleaned.length === 0) return 'defaults';
    const seen = {};
    const unique = [];
    for (let i = 0; i < cleaned.length; i += 1) {
      if (!seen[cleaned[i]]) {
        seen[cleaned[i]] = true;
        unique.push(cleaned[i]);
      }
    }
    return unique.join(',');
  }

  function extractPartitionName(src, mountPoint) {
    if (src) {
      const m = src.match(/by-name\/([^\/\s]+)/);
      if (m) return m[1];
      if (src.charAt(0) !== '/') return src;
    }
    if (mountPoint && mountPoint.charAt(0) === '/') {
      const parts = mountPoint.split('/').filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
    return '';
  }

  function parseFstabLine(rawLine, sourcePath) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.charAt(0) === '#') return null;
    const cols = trimmed.split(/\s+/);
    if (cols.length < 3) return null;

    let src = '';
    let mountPoint = '';
    let fsType = '';
    let mntFlags = 'defaults';
    let fsMgrFlags = 'defaults';
    let twrpFlags = '';
    let format = 'aosp';

    const col0 = cols[0];
    const col1 = cols[1].toLowerCase();
    const col2 = cols[2].toLowerCase();

    if (col0.charAt(0) === '/' && KNOWN_FS_TYPES[col1] && !KNOWN_FS_TYPES[col2]) {
      format = 'twrp';
      mountPoint = col0;
      fsType = col1;
      src = cols[2];
      for (let i = 3; i < cols.length; i += 1) {
        if (cols[i].indexOf('flags=') === 0) {
          twrpFlags = cols[i];
        }
      }
    } else if (cols.length >= 4 && KNOWN_FS_TYPES[col2]) {
      format = 'aosp';
      src = col0;
      mountPoint = cols[1];
      fsType = col2;
      mntFlags = cleanCommaList(cols[3]);
      fsMgrFlags = cols.length >= 5 ? cleanCommaList(cols.slice(4).join(',')) : 'defaults';
    } else {
      return null;
    }

    if (SKIP_FS_TYPES[fsType] || SKIP_MOUNT_POINTS[mountPoint.toLowerCase()]) {
      return null;
    }
    if (src.indexOf('zram') !== -1) return null;

    const combinedFlags = (fsMgrFlags + ',' + twrpFlags).toLowerCase();
    const isLogical = /\blogical\b/.test(combinedFlags) || (src.charAt(0) !== '/' && mountPoint.charAt(0) === '/');
    const isSlotSelect = /\bslotselect\b/.test(combinedFlags);
    const isVoldManaged = /\bvoldmanaged=/.test(combinedFlags) || src.indexOf('/devices/') === 0;
    const isRawEmcc = fsType === 'emmc' || fsType === 'mtd' || fsType === 'bml' || fsType === 'raw';

    return {
      src: src,
      mountPoint: mountPoint,
      fsType: fsType,
      mntFlags: mntFlags,
      fsMgrFlags: fsMgrFlags,
      twrpFlags: twrpFlags,
      format: format,
      partName: extractPartitionName(src, mountPoint),
      isLogical: isLogical,
      isSlotSelect: isSlotSelect,
      isVoldManaged: isVoldManaged,
      isRawEmcc: isRawEmcc,
      sourcePath: sourcePath
    };
  }

  function parseFstabText(content, sourcePath) {
    const entries = [];
    if (!content) return entries;
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const parsed = parseFstabLine(lines[i], sourcePath);
      if (parsed) entries.push(parsed);
    }
    return entries;
  }

  function scoreFstabFile(path, platform) {
    const lower = String(path || '').toLowerCase();
    const base = lower.split('/').pop() || lower;
    if (base === 'recovery.fstab') return 100;
    if (base === 'twrp.fstab') return 98;
    if (platform && base === 'fstab.' + platform.toLowerCase()) return 95;
    if (lower.indexOf('first_stage_ramdisk/fstab.') !== -1) return 90;
    if (base.indexOf('fstab.') === 0 && base !== 'fstab.emmc' && base !== 'fstab.default' && base !== 'fstab.postinstall' && base !== 'fstab.zram') return 85;
    if (base === 'fstab.emmc' || base === 'fstab.default') return 65;
    if (base === 'twrp.flags') return 50;
    return 40;
  }

  function detectBlockPrefixFromContext(entries, parsed) {
    const byNameRe = new RegExp('(/dev/block/[^\\s]+/by-name)/');
    for (let i = 0; i < entries.length; i += 1) {
      const m = entries[i].src.match(byNameRe);
      if (m) return m[1];
    }

    const props = (parsed.ramdisk && parsed.ramdisk.props) || {};
    if (props['ro.frp.pst']) {
      const frpMatch = props['ro.frp.pst'].match(byNameRe);
      if (frpMatch) return frpMatch[1];
    }

    const bc = parsed.bootconfigParams || {};
    const cmd = parsed.cmdlineParams || {};
    const bootDev = bc['androidboot.boot_devices'] || cmd['androidboot.boot_devices'] || '';
    if (bootDev) {
      const firstDev = bootDev.split(',')[0].trim();
      if (firstDev) {
        return '/dev/block/platform/' + firstDev + '/by-name';
      }
    }

    const vendor = parsed.soc ? parsed.soc.vendor : 'generic';
    if (vendor === 'qcom') return '/dev/block/bootdevice/by-name';
    if (vendor === 'mediatek' || vendor === 'exynos' || vendor === 'tensor') return '/dev/block/by-name';
    return '/dev/block/bootdevice/by-name';
  }

  function detectEncryptionInfo(entries, props) {
    const info = {
      mode: 'NONE',
      hasMetadataEncryption: false,
      hasInlineCrypt: false,
      hasWrappedKey: false,
      keyDirectory: '',
      rawFlag: ''
    };

    for (let i = 0; i < entries.length; i += 1) {
      const e = entries[i];
      if (e.mountPoint !== '/data') continue;
      const flags = e.fsMgrFlags || '';
      const mnt = e.mntFlags || '';
      if (/\binlinecrypt\b/i.test(mnt) || /\binlinecrypt\b/i.test(flags)) {
        info.hasInlineCrypt = true;
      }
      if (/\bwrappedkey\b/i.test(flags)) {
        info.hasWrappedKey = true;
      }
      const fbeMatch = flags.match(/fileencryption=([^,\s]+)/i);
      if (fbeMatch) {
        info.rawFlag = 'fileencryption=' + fbeMatch[1];
        info.mode = /:v2\b/i.test(fbeMatch[1]) ? 'FBE_V2' : 'FBE_V1';
      } else if (/forcefdeorfbe=|encryptable=|forceencrypt=/i.test(flags)) {
        const fdeMatch = flags.match(/(forcefdeorfbe|encryptable|forceencrypt)=([^,\s]+)/i);
        info.rawFlag = fdeMatch ? fdeMatch[0] : '';
        info.mode = 'FDE';
      }
      if (/metadata_encryption=/i.test(flags)) {
        info.hasMetadataEncryption = true;
      }
      const kdMatch = flags.match(/keydirectory=([^,\s]+)/i);
      if (kdMatch) {
        info.keyDirectory = kdMatch[1];
        if (info.keyDirectory.indexOf('/metadata') !== -1) {
          info.hasMetadataEncryption = true;
        }
      }
    }

    if (info.mode === 'NONE' && props) {
      const cryptoType = (props['ro.crypto.type'] || '').toLowerCase();
      if (cryptoType === 'file') info.mode = 'FBE_V2';
      else if (cryptoType === 'block') info.mode = 'FDE';
    }

    return info;
  }

  function deduplicateEntries(entries) {
    const seen = {};
    const out = [];
    for (let i = 0; i < entries.length; i += 1) {
      const e = entries[i];
      const key = e.src + '|' + e.mountPoint + '|' + e.fsType;
      if (seen[key]) continue;
      seen[key] = true;
      out.push(e);
    }
    return out;
  }

  function analyzeFstabs(parsed) {
    const platform = parsed.soc ? parsed.soc.platform : '';
    const ramdiskFstabs = (parsed.ramdisk && parsed.ramdisk.fstabs) || [];
    const props = (parsed.ramdisk && parsed.ramdisk.props) || {};
    let origin = 'SYNTHESIZED';
    const sourceFiles = [];
    let collected = [];

    if (ramdiskFstabs.length > 0) {
      const ranked = ramdiskFstabs.slice().sort(function (a, b) {
        return scoreFstabFile(b.path, platform) - scoreFstabFile(a.path, platform);
      });

      const primary = ranked[0];
      const primaryEntries = parseFstabText(primary.content, primary.path);
      if (primaryEntries.length > 0) {
        origin = 'RAMDISK';
        sourceFiles.push(primary.path);
        collected = primaryEntries.slice();

        for (let i = 1; i < ranked.length; i += 1) {
          const base = ranked[i].path.toLowerCase().split('/').pop();
          if (base === 'twrp.flags' || base === 'recovery.fstab') {
            const extra = parseFstabText(ranked[i].content, ranked[i].path);
            if (extra.length > 0) {
              sourceFiles.push(ranked[i].path);
              collected = collected.concat(extra);
            }
          }
        }
      }
    }

    if (collected.length === 0 && parsed.dtbs && parsed.dtbs.length > 0) {
      for (let i = 0; i < parsed.dtbs.length; i += 1) {
        const dtbFstabs = parsed.dtbs[i].fstabEntries || [];
        for (let j = 0; j < dtbFstabs.length; j += 1) {
          const node = dtbFstabs[j];
          const fsType = (node.type || 'ext4').toLowerCase();
          const mntPoint = '/' + node.name.replace(/^\/+/, '');
          const fsmgr = cleanCommaList(node.fsmgrFlags || 'wait');
          collected.push({
            src: node.dev || node.name,
            mountPoint: mntPoint,
            fsType: fsType,
            mntFlags: cleanCommaList(node.mntFlags || 'ro'),
            fsMgrFlags: fsmgr,
            twrpFlags: '',
            format: 'dtb',
            partName: extractPartitionName(node.dev, mntPoint),
            isLogical: /\blogical\b/i.test(fsmgr),
            isSlotSelect: /\bslotselect\b/i.test(fsmgr),
            isVoldManaged: false,
            isRawEmcc: fsType === 'emmc',
            sourcePath: 'dtb:/firmware/android/fstab/' + node.name
          });
        }
      }
      if (collected.length > 0) {
        origin = 'DTB';
        sourceFiles.push('dtb:/firmware/android/fstab');
      }
    }

    const entries = deduplicateEntries(collected);
    const blockPrefix = detectBlockPrefixFromContext(entries, parsed);

    const logicalPartitions = [];
    const extraRootFolders = [];
    let hasSlotSelect = false;
    let hasRecoveryPartition = false;
    let hasMetadata = false;
    let hasCache = false;
    let hasVendorBoot = false;
    let hasInitBoot = false;
    let hasDtbo = false;
    let hasVbmeta = false;
    let hasVbmetaSystem = false;
    let hasVbmetaVendor = false;
    let usesErofs = false;
    let usesF2fs = false;
    let dataFsType = '';

    for (let i = 0; i < entries.length; i += 1) {
      const e = entries[i];
      if (e.isLogical) {
        const lp = e.src.charAt(0) === '/' ? e.partName : e.src;
        if (lp && logicalPartitions.indexOf(lp) === -1) {
          logicalPartitions.push(lp);
        }
      }
      if (e.isSlotSelect) hasSlotSelect = true;
      if (e.fsType === 'erofs') usesErofs = true;
      if (e.fsType === 'f2fs') usesF2fs = true;
      if (e.mountPoint === '/data') dataFsType = e.fsType;
      if (e.mountPoint === '/metadata' || e.partName === 'metadata') hasMetadata = true;
      if (e.mountPoint === '/cache' || e.partName === 'cache') hasCache = true;
      if (e.mountPoint === '/recovery' || e.partName === 'recovery') hasRecoveryPartition = true;
      if (e.partName === 'vendor_boot') hasVendorBoot = true;
      if (e.partName === 'init_boot') hasInitBoot = true;
      if (e.partName === 'dtbo' || e.partName === 'odmdtbo') hasDtbo = true;
      if (e.partName === 'vbmeta') hasVbmeta = true;
      if (e.partName === 'vbmeta_system') hasVbmetaSystem = true;
      if (e.partName === 'vbmeta_vendor') hasVbmetaVendor = true;

      if (e.mountPoint === '/metadata' || e.mountPoint === '/prism' || e.mountPoint === '/optics' || e.mountPoint === '/efs' || e.mountPoint === '/firmware') {
        const folder = e.mountPoint.slice(1);
        if (extraRootFolders.indexOf(folder) === -1) {
          extraRootFolders.push(folder);
        }
      }
    }

    const encryption = detectEncryptionInfo(entries, props);

    return {
      origin: origin,
      sourceFiles: sourceFiles,
      blockPrefix: blockPrefix,
      entries: entries,
      logicalPartitions: logicalPartitions,
      hasLogical: logicalPartitions.length > 0,
      hasSlotSelect: hasSlotSelect,
      hasRecoveryPartition: hasRecoveryPartition,
      hasMetadata: hasMetadata,
      hasCache: hasCache,
      hasVendorBoot: hasVendorBoot,
      hasInitBoot: hasInitBoot,
      hasDtbo: hasDtbo,
      hasVbmeta: hasVbmeta,
      hasVbmetaSystem: hasVbmetaSystem,
      hasVbmetaVendor: hasVbmetaVendor,
      extraRootFolders: extraRootFolders,
      usesErofs: usesErofs,
      usesF2fs: usesF2fs,
      dataFsType: dataFsType,
      encryption: encryption
    };
  }

  function formatAlignedTable(rows) {
    if (!rows || rows.length === 0) return [];
    const widths = [];
    for (let r = 0; r < rows.length; r += 1) {
      if (typeof rows[r] === 'string') continue;
      for (let c = 0; c < rows[r].length - 1; c += 1) {
        const len = String(rows[r][c]).length;
        if (!widths[c] || len > widths[c]) widths[c] = len;
      }
    }

    return rows.map(function (row) {
      if (typeof row === 'string') return row;
      const parts = [];
      for (let c = 0; c < row.length; c += 1) {
        const cell = String(row[c]);
        if (c < row.length - 1) {
          const padTo = Math.min((widths[c] || 8) + 2, 48);
          const spaces = Math.max(2, padTo - cell.length);
          parts.push(cell + ' '.repeat(spaces));
        } else {
          parts.push(cell);
        }
      }
      return parts.join('');
    });
  }

  function sanitizeRecoveryFsMgrFlags(entry) {
    const tokens = cleanCommaList(entry.fsMgrFlags).split(',');
    const out = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (!tok) continue;
      if (entry.mountPoint === '/data' && tok === 'latemount') continue;
      out.push(tok);
    }
    if (out.length === 0) return 'defaults';
    return out.join(',');
  }

  function generateRecoveryFstab(parsed, analysis, cls) {
    const rows = [];
    const prefix = analysis.blockPrefix;
    const slotFlag = cls.isAB ? ',slotselect' : '';

    if (analysis.origin === 'RAMDISK' || analysis.origin === 'DTB') {
      rows.push('# Derived from extracted ' + analysis.origin.toLowerCase() + ' fstab: ' + analysis.sourceFiles.join(', '));
      rows.push('# <src>  <mnt_point>  <type>  <mnt_flags and options>  <fs_mgr_flags>');
      rows.push('');

      const logicalRows = [];
      const physicalFsRows = [];
      let hasMisc = false;
      const seenCore = {};

      for (let i = 0; i < analysis.entries.length; i += 1) {
        const e = analysis.entries[i];
        if (e.isVoldManaged) continue;
        if (e.mountPoint === '/misc' || e.partName === 'misc') {
          hasMisc = true;
          const miscKey = '/misc|' + e.fsType;
          if (!seenCore[miscKey]) {
            seenCore[miscKey] = true;
            physicalFsRows.push([e.src, '/misc', e.fsType, e.mntFlags || 'defaults', 'defaults']);
          }
          continue;
        }

        if (e.isLogical) {
          const mntFlags = e.mntFlags || 'ro';
          const fsMgr = sanitizeRecoveryFsMgrFlags(e);
          logicalRows.push([e.src, e.mountPoint, e.fsType, mntFlags, fsMgr]);
          continue;
        }

        if (!e.isRawEmcc && CORE_RECOVERY_MOUNTS[e.mountPoint]) {
          const coreKey = e.mountPoint + '|' + e.fsType;
          if (seenCore[coreKey]) continue;
          seenCore[coreKey] = true;
          physicalFsRows.push([e.src, e.mountPoint, e.fsType, e.mntFlags || 'defaults', sanitizeRecoveryFsMgrFlags(e)]);
        }
      }

      if (logicalRows.length > 0) {
        rows.push('# Dynamic logical partitions');
        for (let i = 0; i < logicalRows.length; i += 1) rows.push(logicalRows[i]);
        rows.push('');
      }

      if (physicalFsRows.length > 0) {
        rows.push('# Physical partitions');
        for (let i = 0; i < physicalFsRows.length; i += 1) rows.push(physicalFsRows[i]);
      }

      if (!hasMisc) {
        rows.push([prefix + '/misc', '/misc', 'emmc', 'defaults', 'defaults']);
      }

      return formatAlignedTable(rows).join('\n') + '\n';
    }

    rows.push('# Synthesized from boot header, SoC platform (' + (parsed.soc.platform || 'generic') + '), and Android generation');
    rows.push('# <src>  <mnt_point>  <type>  <mnt_flags and options>  <fs_mgr_flags>');
    rows.push('');

    if (cls.isDynamic) {
      rows.push(['system', '/system', 'ext4', 'ro,barrier=1,discard', 'wait' + slotFlag + ',avb=vbmeta_system,logical,first_stage_mount']);
      rows.push(['system', '/system', 'erofs', 'ro', 'wait' + slotFlag + ',avb=vbmeta_system,logical,first_stage_mount']);
      rows.push(['system_ext', '/system_ext', 'ext4', 'ro,barrier=1,discard', 'wait' + slotFlag + ',avb=vbmeta_system,logical,first_stage_mount']);
      rows.push(['product', '/product', 'ext4', 'ro,barrier=1,discard', 'wait' + slotFlag + ',avb=vbmeta_system,logical,first_stage_mount']);
      rows.push(['vendor', '/vendor', 'ext4', 'ro,barrier=1,discard', 'wait' + slotFlag + ',avb=vbmeta_vendor,logical,first_stage_mount']);
      rows.push(['odm', '/odm', 'ext4', 'ro,barrier=1,discard', 'wait' + slotFlag + ',avb=vbmeta_vendor,logical,first_stage_mount']);
      rows.push([prefix + '/metadata', '/metadata', 'ext4', 'noatime,nosuid,nodev,discard', 'wait,check,formattable,first_stage_mount']);
      rows.push([prefix + '/userdata', '/data', 'f2fs', 'noatime,nosuid,nodev,discard,inlinecrypt', 'wait,check,formattable,quota,fileencryption=aes-256-xts:aes-256-cts:v2+inlinecrypt_optimized,metadata_encryption=aes-256-xts,keydirectory=/metadata/vold/metadata_encryption']);
      rows.push([prefix + '/userdata', '/data', 'ext4', 'noatime,nosuid,nodev,barrier=1', 'wait,check,formattable,quota,fileencryption=aes-256-xts:aes-256-cts:v2,metadata_encryption=aes-256-xts,keydirectory=/metadata/vold/metadata_encryption']);
      if (!cls.isAB) {
        rows.push([prefix + '/cache', '/cache', 'ext4', 'noatime,nosuid,nodev,barrier=1', 'wait,check,formattable']);
      }
      rows.push([prefix + '/misc', '/misc', 'emmc', 'defaults', 'defaults']);
    } else if (cls.tier === 'LEGACY_SAR') {
      rows.push([prefix + '/system', '/system_root', 'ext4', 'ro', 'wait' + slotFlag]);
      rows.push([prefix + '/vendor', '/vendor', 'ext4', 'ro', 'wait' + slotFlag]);
      rows.push([prefix + '/userdata', '/data', 'ext4', 'noatime,nosuid,nodev,barrier=1', 'wait,check,formattable,fileencryption=ice,quota']);
      rows.push([prefix + '/cache', '/cache', 'ext4', 'noatime,nosuid,nodev,barrier=1', 'wait,check,formattable']);
      rows.push([prefix + '/misc', '/misc', 'emmc', 'defaults', 'defaults']);
    } else {
      rows.push([prefix + '/system', '/system', 'ext4', 'ro,barrier=1', 'wait']);
      rows.push([prefix + '/vendor', '/vendor', 'ext4', 'ro,barrier=1', 'wait']);
      rows.push([prefix + '/userdata', '/data', 'ext4', 'noatime,nosuid,nodev,barrier=1', 'wait,check,encryptable=footer']);
      rows.push([prefix + '/cache', '/cache', 'ext4', 'noatime,nosuid,nodev,barrier=1', 'wait,check']);
      rows.push([prefix + '/misc', '/misc', 'emmc', 'defaults', 'defaults']);
    }

    return formatAlignedTable(rows).join('\n') + '\n';
  }

  function makeTwrpFlagString(meta, isSlotSelect, extraFlags) {
    const parts = ['display="' + meta.label + '"'];
    if (meta.backup) parts.push('backup=1');
    else parts.push('backup=0');
    if (meta.flashimg) parts.push('flashimg=1');
    if (isSlotSelect) parts.push('slotselect');
    if (extraFlags) parts.push(extraFlags);
    return 'flags=' + parts.join(';');
  }

  function generateTwrpFlags(parsed, analysis, cls) {
    const prefix = analysis.blockPrefix;
    const slotSuffix = cls.isAB ? ';slotselect' : '';
    const vendor = parsed.soc ? parsed.soc.vendor : 'generic';
    const rows = [];

    if (analysis.origin === 'RAMDISK' || analysis.origin === 'DTB') {
      rows.push('# Derived from extracted ' + analysis.origin.toLowerCase() + ' fstab: ' + analysis.sourceFiles.join(', '));
      rows.push('# <mount_point>  <fstype>  <device>  [flags]');
      rows.push('');

      const bootGroup = [];
      const avbGroup = [];
      const oemGroup = [];
      const fwGroup = [];
      const addedMounts = {};

      function addFlagRow(group, mnt, fsType, dev, flagStr) {
        if (addedMounts[mnt]) return;
        addedMounts[mnt] = true;
        group.push([mnt, fsType, dev, flagStr]);
      }

      for (let i = 0; i < analysis.entries.length; i += 1) {
        const e = analysis.entries[i];
        if (e.isVoldManaged || e.isLogical) continue;
        const pName = (e.partName || '').toLowerCase();
        if (!pName || pName === 'userdata' || pName === 'metadata' || pName === 'cache' || pName === 'misc') continue;
        if (SECONDARY_MTK_PARTITIONS[pName]) continue;

        const meta = DISPLAY_NAMES[pName];
        const useSlot = e.isSlotSelect || (cls.isAB && (pName === 'boot' || pName === 'vendor_boot' || pName === 'init_boot' || pName === 'dtbo' || pName.indexOf('vbmeta') === 0));

        if (e.isRawEmcc) {
          const targetMeta = meta || {
            label: pName.toUpperCase(),
            backup: 1,
            flashimg: 0,
            category: 'firmware'
          };
          const mnt = '/' + pName;
          const rowFlags = makeTwrpFlagString(targetMeta, useSlot, '');
          if (targetMeta.category === 'boot') addFlagRow(bootGroup, mnt, 'emmc', e.src, rowFlags);
          else if (targetMeta.category === 'avb') addFlagRow(avbGroup, mnt, 'emmc', e.src, rowFlags);
          else if (targetMeta.category === 'oem') addFlagRow(oemGroup, mnt, 'emmc', e.src, rowFlags);
          else if (targetMeta.category === 'firmware') addFlagRow(fwGroup, mnt, 'emmc', e.src, rowFlags);
        } else if (pName === 'prism' || pName === 'optics') {
          addFlagRow(oemGroup, '/' + pName + '_image', 'emmc', e.src, makeTwrpFlagString(meta, false, ''));
        } else if (!CORE_RECOVERY_MOUNTS[e.mountPoint]) {
          const mntName = pName === 'protect1' ? '/protect_f' : (pName === 'protect2' ? '/protect_s' : ('/' + pName));
          const targetMeta = meta || { label: pName.toUpperCase(), backup: 1, flashimg: 0, category: 'oem' };
          addFlagRow(oemGroup, mntName, e.fsType, e.src, makeTwrpFlagString(targetMeta, false, ''));
        }
      }

      if (!addedMounts['/boot']) {
        addFlagRow(bootGroup, '/boot', 'emmc', prefix + '/boot', 'flags=display="Boot";backup=1;flashimg=1' + slotSuffix);
      }
      if ((cls.isGki || cls.isVendorBoot || analysis.hasVendorBoot) && !addedMounts['/vendor_boot']) {
        addFlagRow(bootGroup, '/vendor_boot', 'emmc', prefix + '/vendor_boot', 'flags=display="Vendor Boot";backup=1;flashimg=1' + slotSuffix);
      }
      if (cls.isGki && !addedMounts['/init_boot']) {
        addFlagRow(bootGroup, '/init_boot', 'emmc', prefix + '/init_boot', 'flags=display="Init Boot";backup=1;flashimg=1' + slotSuffix);
      }
      if (!cls.isRecoveryAsBoot && !cls.isVendorBootRecovery && !addedMounts['/recovery']) {
        addFlagRow(bootGroup, '/recovery', 'emmc', prefix + '/recovery', 'flags=display="Recovery";backup=1;flashimg=1' + slotSuffix);
      }

      if (analysis.hasLogical) {
        addFlagRow(bootGroup, '/super', 'emmc', prefix + '/super', 'flags=display="Super";backup=0;flashimg=1');
      } else {
        addFlagRow(bootGroup, '/system_image', 'emmc', prefix + '/system', 'flags=display="System Image";backup=1;flashimg=1' + slotSuffix);
        addFlagRow(bootGroup, '/vendor_image', 'emmc', prefix + '/vendor', 'flags=display="Vendor Image";backup=1;flashimg=1' + slotSuffix);
      }

      if (bootGroup.length > 0) {
        rows.push('# Boot, Recovery & Image Partitions');
        for (let i = 0; i < bootGroup.length; i += 1) rows.push(bootGroup[i]);
        rows.push('');
      }
      if (avbGroup.length > 0) {
        rows.push('# Verified Boot');
        for (let i = 0; i < avbGroup.length; i += 1) rows.push(avbGroup[i]);
        rows.push('');
      }
      if (oemGroup.length > 0) {
        rows.push('# OEM / EFS / NVRAM / Persist');
        for (let i = 0; i < oemGroup.length; i += 1) rows.push(oemGroup[i]);
        rows.push('');
      }
      if (fwGroup.length > 0) {
        rows.push('# Firmware & Baseband');
        for (let i = 0; i < fwGroup.length; i += 1) rows.push(fwGroup[i]);
        rows.push('');
      }

      rows.push('# Removable Storage');
      rows.push(['/external_sd', 'vfat', '/dev/block/mmcblk1p1', '/dev/block/mmcblk1', 'flags=display="MicroSD Card";storage;wipeingui;removable']);
      rows.push(['/usb_otg', 'auto', '/dev/block/sdg1', '/dev/block/sdg', 'flags=display="USB OTG";storage;wipeingui;removable']);
      return formatAlignedTable(rows).join('\n') + '\n';
    }

    rows.push('# Synthesized TWRP flags for ' + (parsed.soc.platform || 'generic') + ' (' + cls.badgeLabel + ')');
    rows.push('# <mount_point>  <fstype>  <device>  [flags]');
    rows.push('');
    rows.push(['/boot', 'emmc', prefix + '/boot', 'flags=display="Boot";backup=1;flashimg=1' + slotSuffix]);
    if (cls.isGki || cls.isVendorBoot) {
      rows.push(['/vendor_boot', 'emmc', prefix + '/vendor_boot', 'flags=display="Vendor Boot";backup=1;flashimg=1' + slotSuffix]);
      rows.push(['/init_boot', 'emmc', prefix + '/init_boot', 'flags=display="Init Boot";backup=1;flashimg=1' + slotSuffix]);
    }
    if (!cls.isRecoveryAsBoot && !cls.isVendorBootRecovery) {
      rows.push(['/recovery', 'emmc', prefix + '/recovery', 'flags=display="Recovery";backup=1;flashimg=1' + slotSuffix]);
    }
    if (cls.hasRecoveryDtbo || cls.era === 'MODERN') {
      rows.push(['/dtbo', 'emmc', prefix + '/dtbo', 'flags=display="DTBO";backup=1;flashimg=1' + slotSuffix]);
    }
    if (cls.era === 'MODERN' || parsed.avb) {
      rows.push(['/vbmeta', 'emmc', prefix + '/vbmeta', 'flags=display="VBMeta";backup=1;flashimg=1' + slotSuffix]);
      rows.push(['/vbmeta_system', 'emmc', prefix + '/vbmeta_system', 'flags=display="VBMeta System";backup=1;flashimg=1' + slotSuffix]);
    }
    if (cls.isDynamic) {
      rows.push(['/super', 'emmc', prefix + '/super', 'flags=display="Super";backup=0;flashimg=1']);
    } else {
      rows.push(['/system_image', 'emmc', prefix + '/system', 'flags=display="System Image";backup=1;flashimg=1' + slotSuffix]);
      rows.push(['/vendor_image', 'emmc', prefix + '/vendor', 'flags=display="Vendor Image";backup=1;flashimg=1' + slotSuffix]);
    }
    rows.push('');
    rows.push(['/persist', 'ext4', prefix + '/persist', 'flags=display="Persist";backup=1']);
    if (vendor === 'mediatek') {
      rows.push(['/nvram', 'emmc', prefix + '/nvram', 'flags=display="NVRAM";backup=1;flashimg=1']);
      rows.push(['/nvdata', 'ext4', prefix + '/nvdata', 'flags=display="NVDATA";backup=1']);
      rows.push(['/nvcfg', 'ext4', prefix + '/nvcfg', 'flags=display="NVCFG";backup=1']);
      rows.push(['/protect_f', 'ext4', prefix + '/protect1', 'flags=display="Protect F";backup=1']);
      rows.push(['/protect_s', 'ext4', prefix + '/protect2', 'flags=display="Protect S";backup=1']);
    } else if (vendor === 'exynos') {
      rows.push(['/efs', 'ext4', prefix + '/efs', 'flags=display="EFS";backup=1']);
      rows.push(['/sec_efs', 'ext4', prefix + '/sec_efs', 'flags=display="Sec EFS";backup=1']);
    } else {
      rows.push(['/efs1', 'emmc', prefix + '/modemst1', 'flags=display="EFS";backup=1']);
      rows.push(['/efs2', 'emmc', prefix + '/modemst2', 'flags=display="EFS2";backup=1;subpartitionof=/efs1']);
      rows.push(['/efsc', 'emmc', prefix + '/fsc', 'flags=display="EFSC";backup=1;subpartitionof=/efs1']);
      rows.push(['/efsg', 'emmc', prefix + '/fsg', 'flags=display="EFSG";backup=1;subpartitionof=/efs1']);
    }
    rows.push('');
    rows.push(['/external_sd', 'vfat', '/dev/block/mmcblk1p1', '/dev/block/mmcblk1', 'flags=display="MicroSD Card";storage;wipeingui;removable']);
    rows.push(['/usb_otg', 'auto', '/dev/block/sdg1', '/dev/block/sdg', 'flags=display="USB OTG";storage;wipeingui;removable']);
    return formatAlignedTable(rows).join('\n') + '\n';
  }

  global.TWRPForge = global.TWRPForge || {};
  global.TWRPForge.Fstab = {
    parseFstabText: parseFstabText,
    analyzeFstabs: analyzeFstabs,
    generateRecoveryFstab: generateRecoveryFstab,
    generateTwrpFlags: generateTwrpFlags
  };
})(window);
