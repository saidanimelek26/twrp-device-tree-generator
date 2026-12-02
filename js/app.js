(function (global) {
  'use strict';

  const B = global.TWRPForge.Binary;
  const Unpacker = global.TWRPForge.Unpacker;
  const Parser = global.TWRPForge.Parser;
  const Generator = global.TWRPForge.Generator;
  const ZipWriter = global.TWRPForge.ZipWriter;
  const Samples = global.TWRPForge.Samples;

  const state = {
    parsed: null,
    tree: null,
    activeFilePath: 'BoardConfig.mk',
    archiveCandidates: [],
    archiveStats: null,
    activeCandidateIndex: 0,
    overrides: {
      codename: '',
      manufacturer: '',
      model: '',
      arch: 'arm64'
    }
  };

  function el(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showError(message) {
    el('errorMessage').textContent = message;
    el('errorBanner').hidden = false;
  }

  function clearError() {
    el('errorBanner').hidden = true;
    el('errorMessage').textContent = '';
  }

  function setUnpackStatus(message) {
    const bar = el('unpackStatusBar');
    if (!message) {
      bar.hidden = true;
      el('unpackStatusText').textContent = '';
    } else {
      el('unpackStatusText').textContent = message;
      bar.hidden = false;
    }
  }

  function readFileAsArrayBuffer(file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function (ev) {
        resolve(ev.target.result);
      };
      reader.onerror = function () {
        reject(new Error('Failed to read binary file from disk.'));
      };
      reader.readAsArrayBuffer(file);
    });
  }

  function toggleSampleDrawer(forceState) {
    const drawer = el('sampleDrawer');
    const btn = el('sampleToggleBtn');
    const shouldOpen = typeof forceState === 'boolean' ? forceState : drawer.hidden;
    drawer.hidden = !shouldOpen;
    btn.setAttribute('aria-expanded', String(shouldOpen));
    btn.classList.toggle('is-active', shouldOpen);
  }

  function renderKvRows(container, rows) {
    const html = rows.map(function (row) {
      const valCls = row.accent ? 'kv-val kv-val-accent' : 'kv-val';
      const subHtml = row.sub ? '<span class="kv-sub">' + escapeHtml(row.sub) + '</span>' : '';
      return (
        '<div class="kv-row">' +
          '<div class="kv-key">' + escapeHtml(row.key) + '</div>' +
          '<div class="' + valCls + '"><span>' + escapeHtml(row.value) + '</span>' + subHtml + '</div>' +
        '</div>'
      );
    }).join('');
    container.innerHTML = html;
  }

  function renderPayloadBar(parsed) {
    const h = parsed.header;
    const total = Math.max(parsed.fileSize, 1);
    const segments = [];
    segments.push({ label: 'HEADER', bytes: B.alignUp(h.headerSize || h.pageSize, h.pageSize), cls: 'seg-hdr' });
    if (h.kernelSize > 0) segments.push({ label: 'KERNEL', bytes: h.kernelSize, cls: 'seg-kernel' });
    if (h.ramdiskSize > 0) segments.push({ label: 'RAMDISK', bytes: h.ramdiskSize, cls: 'seg-ramdisk' });
    if (h.dtbSize > 0) segments.push({ label: 'DTB', bytes: h.dtbSize, cls: 'seg-dtb' });
    if (h.recoveryDtboSize > 0) segments.push({ label: 'DTBO', bytes: h.recoveryDtboSize, cls: 'seg-dtbo' });
    if (h.vendorRamdiskTableSize > 0 || h.bootconfigSize > 0) {
      segments.push({ label: 'V4 META', bytes: h.vendorRamdiskTableSize + h.bootconfigSize, cls: 'seg-meta' });
    }

    const barHtml = segments.map(function (s) {
      const pct = Math.max(2, Math.round((s.bytes / total) * 1000) / 10);
      return '<div class="payload-seg ' + s.cls + '" style="width:' + pct + '%" title="' + escapeHtml(s.label + ': ' + B.formatBytes(s.bytes)) + '"></div>';
    }).join('');

    const legendHtml = segments.map(function (s) {
      return (
        '<span class="legend-item">' +
          '<span class="legend-swatch ' + s.cls + '"></span>' +
          '<span>' + escapeHtml(s.label) + ' ' + escapeHtml(B.formatBytes(s.bytes)) + '</span>' +
        '</span>'
      );
    }).join('');

    el('payloadBar').innerHTML = barHtml;
    el('payloadLegend').innerHTML = legendHtml;
    el('layoutSummaryMeta').textContent = B.formatBytes(parsed.fileSize) + ' (' + parsed.fileSize + ' B)';
  }

  function renderParsedTelemetry(parsed) {
    const h = parsed.header;
    const o = parsed.offsets;
    const cls = parsed.classification;
    const os = parsed.osVersion;

    el('dropzone').classList.add('is-loaded');
    el('dropEmptyState').hidden = true;
    el('dropLoadedState').hidden = false;
    el('workspaceSections').hidden = false;

    el('metaMagicBadge').textContent = h.magic + ' v' + h.headerVersion;
    el('metaMagicBadge').className = 'badge ' + (h.magic.indexOf('VNDRBOOT') !== -1 ? 'badge-emerald' : 'badge-cobalt');
    el('metaRoleBadge').textContent = parsed.imageRole.toUpperCase();
    el('metaAvbBadge').hidden = !parsed.avb;
    if (parsed.avb) {
      el('metaAvbBadge').textContent = 'AVB v' + parsed.avb.version;
    }

    el('metaFileName').textContent = parsed.fileName;
    el('metaFileSize').textContent = B.formatBytes(parsed.fileSize) + ' (' + parsed.fileSize + ' B)';
    el('metaPageSize').textContent = h.pageSize + ' B (' + B.hex32(h.pageSize) + ')';
    el('metaHeaderSize').textContent = h.headerSize + ' B';
    el('metaSha256').textContent = parsed.sha256;

    const companionBtn = el('companionBtn');
    const canPair = !parsed.companion && (h.magic === 'VNDRBOOT' || (h.magic === 'ANDROID!' && h.headerVersion >= 3));
    companionBtn.hidden = !canPair;
    if (canPair) {
      companionBtn.textContent = h.magic === 'VNDRBOOT' ? 'PAIR BOOT.IMG' : 'PAIR VENDOR_BOOT.IMG';
    }

    const eraBanner = el('eraBanner');
    eraBanner.className = 'era-banner';
    const eraBadge = el('eraBadge');
    if (cls.tier === 'LEGACY_NON_SAR') {
      eraBanner.classList.add('era-legacy');
      eraBadge.className = 'badge badge-coral';
    } else if (cls.tier === 'LEGACY_SAR') {
      eraBanner.classList.add('era-sar');
      eraBadge.className = 'badge badge-amber';
    } else if (cls.tier === 'MODERN_DYNAMIC') {
      eraBanner.classList.add('era-dynamic');
      eraBadge.className = 'badge badge-cobalt';
    } else {
      eraBanner.classList.add('era-modern');
      eraBadge.className = 'badge badge-emerald';
    }
    eraBadge.textContent = cls.badgeLabel;
    el('eraRangeText').textContent = cls.androidRange;
    el('eraBranchPill').textContent = 'BRANCH: ' + cls.twrpBranch;
    el('eraSlotPill').textContent = 'SLOTS: ' + (cls.isAB ? 'A/B SEAMLESS' : 'A-ONLY');
    el('eraPartitionPill').textContent = 'PARTITIONS: ' + (cls.isDynamic ? 'DYNAMIC SUPER' : (cls.isSystemAsRoot ? 'LEGACY SAR' : 'PHYSICAL NON-SAR'));

    el('eraSignalsGrid').innerHTML = cls.signals.map(function (sig) {
      return (
        '<div class="signal-item">' +
          '<span class="signal-key">' + escapeHtml(sig.key) + '</span>' +
          '<span class="signal-val">' + escapeHtml(sig.value) + '</span>' +
        '</div>'
      );
    }).join('');

    const specStruct = h.magic.indexOf('VNDRBOOT') !== -1
      ? ('vendor_boot_img_hdr_v' + h.headerVersion)
      : ('boot_img_hdr_v' + h.headerVersion);
    el('headerSpecTag').textContent = specStruct;

    const headerRows = [
      { key: 'magic', value: h.magic, accent: true },
      { key: 'header_version', value: String(h.headerVersion), sub: specStruct, accent: true },
      { key: 'page_size', value: B.hex32(h.pageSize), sub: h.pageSize + ' B' },
      { key: 'kernel_size', value: B.hex32(h.kernelSize), sub: B.formatBytes(h.kernelSize) },
      { key: 'ramdisk_size', value: B.hex32(h.ramdiskSize), sub: B.formatBytes(h.ramdiskSize) },
      { key: 'second_size', value: B.hex32(h.secondSize), sub: B.formatBytes(h.secondSize) },
      { key: 'dtb_size', value: B.hex32(h.dtbSize), sub: h.dtbSize > 0 ? B.formatBytes(h.dtbSize) : (parsed.kernel.appendedDtbs.length > 0 ? 'APPENDED IN KERNEL' : '0 B') },
      { key: 'recovery_dtbo_size', value: B.hex32(h.recoveryDtboSize), sub: B.formatBytes(h.recoveryDtboSize) },
      {
        key: 'os_version (raw)',
        value: B.hex32(h.osVersionRaw),
        sub: os.valid ? ('Android ' + (os.osString || 'N/A')) : 'NOT SET IN HEADER'
      },
      {
        key: 'security_patch',
        value: os.patchLevel || (parsed.ramdisk.props['ro.build.version.security_patch'] || 'UNSPECIFIED'),
        sub: os.valid ? 'BIT-UNPACKED YYYY-MM' : 'PROP FALLBACK',
        accent: Boolean(os.patchLevel)
      }
    ];
    if (h.boardName) {
      headerRows.push({ key: 'board_name', value: h.boardName });
    }
    if (h.signatureSize > 0) {
      headerRows.push({ key: 'signature_size', value: B.hex32(h.signatureSize), sub: B.formatBytes(h.signatureSize) });
    }
    if (h.bootconfigSize > 0) {
      headerRows.push({ key: 'bootconfig_size', value: B.hex32(h.bootconfigSize), sub: B.formatBytes(h.bootconfigSize) });
    }
    renderKvRows(el('headerFieldsTable'), headerRows);

    el('baseAddrTag').textContent = o.delegated ? 'ADDRESSES DELEGATED TO VNDRBOOT' : ('BASE ' + B.hex32(o.base));
    const offsetRows = o.delegated
      ? [
          { key: 'BOARD_KERNEL_BASE', value: 'DELEGATED', sub: 'Defined in vendor_boot.img' },
          { key: 'kernel_addr', value: 'DELEGATED', sub: 'Header v3/v4 GKI boot' },
          { key: 'ramdisk_addr', value: 'DELEGATED', sub: 'Header v3/v4 GKI boot' },
          { key: 'tags_addr', value: 'DELEGATED', sub: 'Header v3/v4 GKI boot' },
          { key: 'dtb_addr', value: 'DELEGATED', sub: 'Header v3/v4 GKI boot' },
          { key: 'file.kernel_offset', value: B.hexOffset(parsed.layout.kernelOffset), sub: 'Image byte offset' },
          { key: 'file.ramdisk_offset', value: B.hexOffset(parsed.layout.ramdiskOffset), sub: 'Image byte offset' }
        ]
      : [
          { key: 'BOARD_KERNEL_BASE', value: B.hex32(o.base), sub: 'Computed base', accent: true },
          { key: 'kernel_addr', value: B.hex32(h.kernelAddr), sub: 'offset ' + B.hex32(o.kernelOffset) },
          { key: 'ramdisk_addr', value: B.hex32(h.ramdiskAddr), sub: 'offset ' + B.hex32(o.ramdiskOffset) },
          { key: 'second_addr', value: B.hex32(h.secondAddr), sub: 'offset ' + B.hex32(o.secondOffset) },
          { key: 'tags_addr', value: B.hex32(h.tagsAddr), sub: 'offset ' + B.hex32(o.tagsOffset) },
          { key: 'dtb_addr', value: B.hex64(h.dtbAddr), sub: h.dtbAddr > 0n ? ('offset ' + B.hex64(o.dtbOffset)) : 'N/A' },
          { key: 'file.ramdisk_offset', value: B.hexOffset(parsed.layout.ramdiskOffset), sub: 'Binary byte offset' }
        ];
    renderKvRows(el('offsetMatrixTable'), offsetRows);
    renderPayloadBar(parsed);

    el('hwArch').textContent = parsed.architecture.abi;
    el('hwArchSource').textContent = parsed.architecture.source;
    el('hwSoc').textContent = parsed.soc.platform || 'generic';
    el('hwSocVendor').textContent = parsed.soc.vendorLabel;
    el('hwKernelCodec').textContent = parsed.kernel.present ? parsed.kernel.compression : 'ABSENT';
    el('hwKernelImage').textContent = parsed.kernel.present
      ? (parsed.kernel.imageName + (parsed.kernel.hasMtkHeader ? ' (+MTK 512B)' : ''))
      : 'Kernel resides in boot.img';
    el('hwRamdiskCodec').textContent = parsed.ramdisk.compression || 'NONE';
    el('hwRamdiskEntries').textContent = parsed.ramdisk.entryCount + ' CPIO entries (' + Object.keys(parsed.ramdisk.props).length + ' props)';

    if (parsed.kernel.banner) {
      el('kernelBannerBlock').hidden = false;
      el('kernelBannerValue').textContent = parsed.kernel.banner;
    } else {
      el('kernelBannerBlock').hidden = true;
    }

    el('cmdlineLabel').textContent = h.magic === 'VNDRBOOT' ? 'VENDOR CMDLINE' : 'KERNEL CMDLINE';
    el('cmdlineValue').textContent = h.cmdline || '(empty)';

    if (h.bootconfigText) {
      el('bootconfigBlock').hidden = false;
      el('bootconfigValue').textContent = h.bootconfigText;
    } else {
      el('bootconfigBlock').hidden = true;
    }

    el('dtbCountTag').textContent = parsed.dtbs.length + ' DTB BLOB' + (parsed.dtbs.length === 1 ? '' : 'S');
    if (parsed.dtbs.length > 0) {
      el('dtbListBlock').hidden = false;
      el('dtbTableBody').innerHTML = parsed.dtbs.map(function (dtb, idx) {
        return (
          '<tr>' +
            '<td>#' + idx + '</td>' +
            '<td>' + escapeHtml(B.hexOffset(dtb.offset)) + '</td>' +
            '<td>' + escapeHtml(B.formatBytes(dtb.totalSize)) + '</td>' +
            '<td>v' + escapeHtml(String(dtb.version)) + '</td>' +
            '<td>' + escapeHtml(dtb.model || '-') + '</td>' +
            '<td>' + escapeHtml((dtb.compatible || []).join(', ') || '-') + '</td>' +
          '</tr>'
        );
      }).join('');
    } else {
      el('dtbListBlock').hidden = true;
    }

    const fstab = parsed.fstab;
    if (fstab && fstab.entries && fstab.entries.length > 0) {
      el('fstabListBlock').hidden = false;
      el('fstabSourceLabel').textContent = 'EXTRACTED ' + fstab.origin + ' FSTAB (' + fstab.sourceFiles.join(', ') + ' - ' + fstab.entries.length + ' PARTITIONS)';
      const enc = fstab.encryption || {};
      const encParts = [];
      if (enc.mode && enc.mode !== 'NONE') encParts.push('CRYPTO: ' + enc.mode);
      if (enc.hasMetadataEncryption) encParts.push('METADATA_ENC');
      if (enc.hasInlineCrypt) encParts.push('INLINECRYPT');
      if (fstab.logicalPartitions && fstab.logicalPartitions.length > 0) {
        encParts.push('LOGICAL: ' + fstab.logicalPartitions.join(', '));
      }
      el('fstabEncMeta').textContent = encParts.join(' | ');

      const previewEntries = fstab.entries.slice(0, 24);
      el('fstabTableBody').innerHTML = previewEntries.map(function (ent) {
        return (
          '<tr>' +
            '<td>' + escapeHtml(ent.mountPoint) + '</td>' +
            '<td><span class="spec-chip">' + escapeHtml(ent.fsType) + '</span></td>' +
            '<td>' + escapeHtml(ent.src) + '</td>' +
            '<td>' + escapeHtml(ent.fsMgrFlags || ent.twrpFlags || 'defaults') + '</td>' +
          '</tr>'
        );
      }).join('');
    } else {
      el('fstabListBlock').hidden = true;
    }

    if (h.vendorRamdiskTable && h.vendorRamdiskTable.length > 0) {
      el('vendorTableBlock').hidden = false;
      el('vendorTableBody').innerHTML = h.vendorRamdiskTable.map(function (entry) {
        const badgeCls = entry.type === 2 ? 'badge-emerald' : (entry.type === 3 ? 'badge-amber' : 'badge-cobalt');
        return (
          '<tr>' +
            '<td>' + entry.index + '</td>' +
            '<td><span class="badge ' + badgeCls + '">' + escapeHtml(entry.typeName) + '</span></td>' +
            '<td>' + escapeHtml(entry.name) + '</td>' +
            '<td>' + escapeHtml(B.hexOffset(entry.offset)) + '</td>' +
            '<td>' + escapeHtml(B.formatBytes(entry.size)) + '</td>' +
            '<td>' + escapeHtml(entry.compression || '-') + '</td>' +
            '<td>' + escapeHtml(String(entry.entryCount || 0)) + '</td>' +
            '<td>' + escapeHtml(entry.boardIds.length > 0 ? entry.boardIds.join(' ') : '0x00000000') + '</td>' +
          '</tr>'
        );
      }).join('');
    } else {
      el('vendorTableBlock').hidden = true;
    }
  }

  function highlightLine(line, lang) {
    const trimmed = line.trim();
    if (!trimmed) return '';
    if (trimmed.charAt(0) === '#') {
      return '<span class="tok-comment">' + escapeHtml(line) + '</span>';
    }
    if (lang === 'makefile') {
      const assign = line.match(/^([A-Z0-9_]+)(\s*(?::=|\+=|=)\s*)(.*)$/);
      if (assign) {
        return (
          '<span class="tok-var">' + escapeHtml(assign[1]) + '</span>' +
          '<span class="tok-op">' + escapeHtml(assign[2]) + '</span>' +
          '<span class="tok-val">' + escapeHtml(assign[3]) + '</span>'
        );
      }
      if (/^(ifeq|endif|else|include|\$\(call)\b/.test(trimmed)) {
        return '<span class="tok-kw">' + escapeHtml(line) + '</span>';
      }
    }
    if (lang === 'fstab') {
      const parts = line.match(/^(\S+)(\s+\S+)(\s+\S+)(.*)$/);
      if (parts) {
        return (
          '<span class="tok-var">' + escapeHtml(parts[1]) + '</span>' +
          '<span class="tok-kw">' + escapeHtml(parts[2]) + '</span>' +
          '<span class="tok-op">' + escapeHtml(parts[3]) + '</span>' +
          '<span class="tok-val">' + escapeHtml(parts[4]) + '</span>'
        );
      }
    }
    if (lang === 'shell') {
      const sh = line.match(/^(add_lunch_combo)(\s+)(.*)$/);
      if (sh) {
        return (
          '<span class="tok-kw">' + escapeHtml(sh[1]) + '</span>' +
          escapeHtml(sh[2]) +
          '<span class="tok-val">' + escapeHtml(sh[3]) + '</span>'
        );
      }
    }
    return escapeHtml(line);
  }

  function renderActiveFile() {
    if (!state.tree) return;
    let active = state.tree.files.find(function (f) { return f.path === state.activeFilePath; });
    if (!active) {
      active = state.tree.files[0];
      state.activeFilePath = active.path;
    }

    const tabs = el('fileTabs').querySelectorAll('.file-tab');
    for (let i = 0; i < tabs.length; i += 1) {
      const isMatch = tabs[i].getAttribute('data-path') === active.path;
      tabs[i].classList.toggle('is-active', isMatch);
      tabs[i].setAttribute('aria-selected', String(isMatch));
    }

    el('activeFilePath').textContent = state.tree.config.treeRoot + '/' + active.path;

    const lines = active.content.split('\n');
    const lineNums = [];
    for (let i = 1; i <= lines.length; i += 1) {
      lineNums.push(String(i));
    }
    el('codeLineNumbers').textContent = lineNums.join('\n');

    if (active.kind === 'binary') {
      el('activeFileType').textContent = 'BINARY HEX PREVIEW';
      el('activeFileType').className = 'badge badge-emerald';
      el('activeFileStats').textContent = B.formatBytes(active.size) + ' (' + active.size + ' B)';
      el('binaryNoticeBar').hidden = false;
      el('binaryNoticeText').textContent = active.summary;
      el('codeContent').textContent = active.content;
      el('copyFileBtn').textContent = 'COPY HEX DUMP';
    } else {
      el('activeFileType').textContent = (active.language || 'TEXT').toUpperCase();
      el('activeFileType').className = 'badge badge-ink';
      const byteLen = B.textEncoderUtf8.encode(active.content).length;
      el('activeFileStats').textContent = lines.length + ' lines / ' + B.formatBytes(byteLen);
      el('binaryNoticeBar').hidden = true;
      el('codeContent').innerHTML = lines.map(function (line) {
        return highlightLine(line, active.language);
      }).join('\n');
      el('copyFileBtn').textContent = 'COPY ACTIVE FILE';
    }
  }

  function regenerateTree() {
    if (!state.parsed) return;
    state.tree = Generator.generateTwrpTree(state.parsed, state.overrides);
    el('treePathPreview').textContent = state.tree.config.treeRoot;
    el('downloadZipBtn').textContent = 'DOWNLOAD ' + state.tree.zipFileName;

    const tabContainer = el('fileTabs');
    tabContainer.innerHTML = state.tree.files.map(function (file) {
      const cls = 'file-tab' + (file.kind === 'binary' ? ' is-binary' : '');
      return (
        '<button type="button" role="tab" class="' + cls + '" data-path="' + escapeHtml(file.path) + '">' +
          escapeHtml(file.tabLabel) +
        '</button>'
      );
    }).join('');

    const exists = state.tree.files.some(function (f) { return f.path === state.activeFilePath; });
    if (!exists) {
      state.activeFilePath = 'BoardConfig.mk';
    }
    renderActiveFile();
  }

  function syncOverridesFromParsed(parsed) {
    state.overrides.codename = parsed.identity.codename;
    state.overrides.manufacturer = parsed.identity.manufacturer;
    state.overrides.model = parsed.identity.model;
    state.overrides.arch = parsed.architecture.arch;

    el('inputCodename').value = state.overrides.codename;
    el('inputManufacturer').value = state.overrides.manufacturer;
    el('inputModel').value = state.overrides.model;
    el('inputArch').value = state.overrides.arch;
  }

  function renderArchiveCandidates() {
    const bar = el('archiveCandidatesBar');
    const list = el('candidatesList');
    const mergeBtn = el('mergeArchivePairBtn');
    const cands = state.archiveCandidates || [];

    if (cands.length <= 1) {
      bar.hidden = true;
      list.innerHTML = '';
      mergeBtn.hidden = true;
      return;
    }

    bar.hidden = false;
    const stats = state.archiveStats;
    const sourceLabel = stats ? (stats.inputName + ' (' + cands.length + ' BOOT IMAGES FOUND)') : (cands.length + ' IMAGES FOUND');
    el('candidatesSummary').textContent = 'EXTRACTED FROM ' + sourceLabel.toUpperCase();

    const hasBootGki = cands.some(function (c) { return c.magic === 'ANDROID!' && c.headerVersion >= 3; });
    const hasVendorBoot = cands.some(function (c) { return c.magic === 'VNDRBOOT'; });
    mergeBtn.hidden = !(hasBootGki && hasVendorBoot);

    list.innerHTML = cands.map(function (cand, idx) {
      const sel = idx === state.activeCandidateIndex ? ' is-selected' : '';
      const chainText = cand.compressionChain.length > 0 ? (' [' + cand.compressionChain.join(' -> ') + ']') : '';
      return (
        '<button type="button" class="candidate-chip' + sel + '" data-cand-index="' + idx + '">' +
          '<span>' + escapeHtml(cand.name) + '</span>' +
          '<span class="candidate-chip-meta">' + escapeHtml(cand.magic + ' v' + cand.headerVersion + ' / ' + B.formatBytes(cand.size) + chainText) + '</span>' +
        '</button>'
      );
    }).join('');
  }

  function updateContainerBadge(candidate) {
    const badge = el('metaContainerBadge');
    if (candidate && candidate.compressionChain && candidate.compressionChain.length > 0) {
      badge.textContent = 'UNPACKED: ' + candidate.compressionChain.join(' -> ');
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  async function selectArchiveCandidate(index) {
    const cands = state.archiveCandidates || [];
    if (index < 0 || index >= cands.length) return;
    clearError();
    try {
      state.activeCandidateIndex = index;
      const cand = cands[index];
      const parsed = await Parser.parseBootImage(cand.buffer, cand.name);
      state.parsed = parsed;
      renderParsedTelemetry(state.parsed);
      updateContainerBadge(cand);
      renderArchiveCandidates();
      syncOverridesFromParsed(state.parsed);
      regenerateTree();
    } catch (err) {
      showError(err && err.message ? err.message : 'Unable to parse selected archive image.');
    }
  }

  async function mergeArchiveBootAndVendor() {
    const cands = state.archiveCandidates || [];
    const bootCand = cands.find(function (c) { return c.magic === 'ANDROID!' && c.headerVersion >= 3; });
    const vendorCand = cands.find(function (c) { return c.magic === 'VNDRBOOT'; });
    if (!bootCand || !vendorCand) return;
    clearError();
    try {
      setUnpackStatus('Parsing and merging boot + vendor_boot from archive...');
      const parsedBoot = await Parser.parseBootImage(bootCand.buffer, bootCand.name);
      const parsedVendor = await Parser.parseBootImage(vendorCand.buffer, vendorCand.name);
      state.parsed = Parser.mergeCompanionImages(parsedBoot, parsedVendor);
      state.activeCandidateIndex = -1;
      renderParsedTelemetry(state.parsed);
      updateContainerBadge(vendorCand);
      renderArchiveCandidates();
      syncOverridesFromParsed(state.parsed);
      regenerateTree();
    } catch (err) {
      showError(err && err.message ? err.message : 'Unable to merge boot and vendor_boot images.');
    } finally {
      setUnpackStatus('');
    }
  }

  async function ingestBuffer(arrayBuffer, fileName, isCompanion) {
    clearError();
    try {
      const unpacked = await Unpacker.unpackInputContainer(arrayBuffer, fileName, function (msg) {
        setUnpackStatus(msg);
      });
      const primaryCand = unpacked.candidates[0];
      setUnpackStatus('Parsing ' + primaryCand.name + ' (' + primaryCand.magic + ' v' + primaryCand.headerVersion + ')...');
      const parsed = await Parser.parseBootImage(primaryCand.buffer, primaryCand.name);

      if (isCompanion && state.parsed) {
        state.parsed = Parser.mergeCompanionImages(state.parsed, parsed);
      } else {
        state.parsed = parsed;
        state.archiveCandidates = unpacked.candidates;
        state.archiveStats = unpacked.stats;
        state.activeCandidateIndex = 0;
      }

      renderParsedTelemetry(state.parsed);
      updateContainerBadge(primaryCand);
      renderArchiveCandidates();
      syncOverridesFromParsed(state.parsed);
      regenerateTree();
    } catch (err) {
      showError(err && err.message ? err.message : 'Unable to parse Android boot image.');
    } finally {
      setUnpackStatus('');
    }
  }

  async function handleFileSelection(file, isCompanion) {
    if (!file) return;
    clearError();
    try {
      const buffer = await readFileAsArrayBuffer(file);
      await ingestBuffer(buffer, file.name, isCompanion);
    } catch (err) {
      showError(err && err.message ? err.message : 'Disk read failed.');
    }
  }

  async function loadSample(sampleId) {
    clearError();
    try {
      const sample = await Samples.buildSampleImage(sampleId);
      await ingestBuffer(sample.buffer, sample.fileName, false);
      toggleSampleDrawer(false);
    } catch (err) {
      showError(err && err.message ? err.message : 'Failed to build sample fixture.');
    }
  }

  async function copyTextWithFeedback(text, button, doneLabel) {
    const original = button.textContent;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = doneLabel || 'COPIED';
    } catch (err) {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
      button.textContent = doneLabel || 'COPIED';
    }
    setTimeout(function () {
      button.textContent = original;
    }, 1500);
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 4000);
  }

  async function exportZip() {
    if (!state.tree) return;
    const btn = el('downloadZipBtn');
    const original = btn.textContent;
    btn.textContent = 'BUILDING ARCHIVE...';
    btn.disabled = true;
    try {
      const entries = state.tree.files.map(function (file) {
        return {
          path: file.path,
          content: file.kind === 'text' ? file.content : undefined,
          bytes: file.kind === 'binary' ? file.bytes : undefined,
          compress: file.kind === 'text'
        };
      });
      const blob = await ZipWriter.buildZipBlob(entries);
      triggerBlobDownload(blob, state.tree.zipFileName);
    } catch (err) {
      showError('ZIP archive build failed: ' + (err && err.message ? err.message : 'unknown error'));
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  }

  function downloadActiveBinaryArtifact() {
    if (!state.tree) return;
    const active = state.tree.files.find(function (f) { return f.path === state.activeFilePath; });
    if (!active || active.kind !== 'binary' || !active.bytes) return;
    const name = active.path.split('/').pop() || 'artifact.bin';
    const blob = new Blob([active.bytes], { type: 'application/octet-stream' });
    triggerBlobDownload(blob, name);
  }

  function bindEvents() {
    const dropzone = el('dropzone');
    const fileInput = el('fileInput');
    const companionInput = el('companionInput');

    el('sampleToggleBtn').addEventListener('click', function () {
      toggleSampleDrawer();
    });
    el('sampleCloseBtn').addEventListener('click', function () {
      toggleSampleDrawer(false);
    });
    el('openSamplesInlineBtn').addEventListener('click', function (ev) {
      ev.stopPropagation();
      toggleSampleDrawer(true);
    });

    const sampleCards = document.querySelectorAll('[data-sample]');
    for (let i = 0; i < sampleCards.length; i += 1) {
      sampleCards[i].addEventListener('click', function () {
        loadSample(this.getAttribute('data-sample'));
      });
    }

    el('browseBtn').addEventListener('click', function (ev) {
      ev.stopPropagation();
      fileInput.value = '';
      fileInput.click();
    });

    el('replaceBtn').addEventListener('click', function (ev) {
      ev.stopPropagation();
      fileInput.value = '';
      fileInput.click();
    });

    el('companionBtn').addEventListener('click', function (ev) {
      ev.stopPropagation();
      companionInput.value = '';
      companionInput.click();
    });

    dropzone.addEventListener('click', function () {
      if (!state.parsed) {
        fileInput.value = '';
        fileInput.click();
      }
    });

    dropzone.addEventListener('keydown', function (ev) {
      if ((ev.key === 'Enter' || ev.key === ' ') && !state.parsed) {
        ev.preventDefault();
        fileInput.value = '';
        fileInput.click();
      }
    });

    ['dragenter', 'dragover'].forEach(function (evt) {
      dropzone.addEventListener(evt, function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        dropzone.classList.add('is-dragover');
      });
    });

    ['dragleave', 'drop'].forEach(function (evt) {
      dropzone.addEventListener(evt, function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        dropzone.classList.remove('is-dragover');
      });
    });

    dropzone.addEventListener('drop', function (ev) {
      const files = ev.dataTransfer && ev.dataTransfer.files;
      if (files && files.length > 0) {
        handleFileSelection(files[0], false);
      }
    });

    fileInput.addEventListener('change', function () {
      if (fileInput.files && fileInput.files[0]) {
        handleFileSelection(fileInput.files[0], false);
      }
    });

    companionInput.addEventListener('change', function () {
      if (companionInput.files && companionInput.files[0]) {
        handleFileSelection(companionInput.files[0], true);
      }
    });

    el('copyHashBtn').addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (state.parsed) {
        copyTextWithFeedback(state.parsed.sha256, this, 'COPIED');
      }
    });

    el('inputCodename').addEventListener('input', function () {
      state.overrides.codename = this.value;
      regenerateTree();
    });
    el('inputManufacturer').addEventListener('input', function () {
      state.overrides.manufacturer = this.value;
      regenerateTree();
    });
    el('inputModel').addEventListener('input', function () {
      state.overrides.model = this.value;
      regenerateTree();
    });
    el('inputArch').addEventListener('change', function () {
      state.overrides.arch = this.value;
      regenerateTree();
    });

    el('resetOverridesBtn').addEventListener('click', function () {
      if (!state.parsed) return;
      syncOverridesFromParsed(state.parsed);
      regenerateTree();
    });

    el('fileTabs').addEventListener('click', function (ev) {
      const tab = ev.target.closest('.file-tab');
      if (!tab) return;
      state.activeFilePath = tab.getAttribute('data-path');
      renderActiveFile();
    });

    el('copyFileBtn').addEventListener('click', function () {
      if (!state.tree) return;
      const active = state.tree.files.find(function (f) { return f.path === state.activeFilePath; });
      if (active) {
        copyTextWithFeedback(active.content, this, 'COPIED');
      }
    });

    el('candidatesList').addEventListener('click', function (ev) {
      const chip = ev.target.closest('[data-cand-index]');
      if (!chip) return;
      ev.stopPropagation();
      selectArchiveCandidate(parseInt(chip.getAttribute('data-cand-index'), 10));
    });

    el('mergeArchivePairBtn').addEventListener('click', function (ev) {
      ev.stopPropagation();
      mergeArchiveBootAndVendor();
    });

    el('downloadArtifactBtn').addEventListener('click', downloadActiveBinaryArtifact);
    el('downloadZipBtn').addEventListener('click', exportZip);
  }

  document.addEventListener('DOMContentLoaded', bindEvents);
})(window);
