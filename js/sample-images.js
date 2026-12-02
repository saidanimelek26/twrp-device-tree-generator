(function (global) {
  'use strict';

  const B = global.TWRPForge.Binary;
  const encoder = new TextEncoder();

  function writeAscii(target, offset, str, maxLen) {
    const encoded = encoder.encode(str || '');
    const len = Math.min(encoded.length, maxLen);
    target.set(encoded.subarray(0, len), offset);
  }

  function writeUint64LE(view, offset, value) {
    const big = BigInt(value);
    view.setUint32(offset, Number(big & 0xFFFFFFFFn), true);
    view.setUint32(offset + 4, Number((big >> 32n) & 0xFFFFFFFFn), true);
  }

  function writeUint64BE(view, offset, value) {
    const big = BigInt(value);
    view.setUint32(offset, Number((big >> 32n) & 0xFFFFFFFFn), false);
    view.setUint32(offset + 4, Number(big & 0xFFFFFFFFn), false);
  }

  function packOsVersion(major, minor, patch, year, month) {
    const osPart = ((major & 0x7F) << 14) | ((minor & 0x7F) << 7) | (patch & 0x7F);
    const patchPart = (((year - 2000) & 0x7F) << 4) | (month & 0x0F);
    return ((osPart << 11) | patchPart) >>> 0;
  }

  async function gzipCompress(bytes) {
    if (typeof global.CompressionStream !== 'function') return bytes;
    try {
      const cs = new global.CompressionStream('gzip');
      const writer = cs.writable.getWriter();
      const reader = cs.readable.getReader();
      const job = (async function () {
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
      await job;
      const out = new Uint8Array(total);
      let pos = 0;
      for (let i = 0; i < chunks.length; i += 1) {
        out.set(chunks[i], pos);
        pos += chunks[i].byteLength;
      }
      return out;
    } catch (err) {
      return bytes;
    }
  }

  function buildFdtBlob(modelStr, compatibleList) {
    const strModel = encoder.encode('model\0');
    const strCompat = encoder.encode('compatible\0');
    const stringsBlock = new Uint8Array(strModel.length + strCompat.length);
    stringsBlock.set(strModel, 0);
    stringsBlock.set(strCompat, strModel.length);

    const modelVal = encoder.encode(modelStr + '\0');
    const compatVal = encoder.encode(compatibleList.join('\0') + '\0');

    const structChunks = [];
    function pushU32(val) {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setUint32(0, val >>> 0, false);
      structChunks.push(b);
    }
    function pushPadded(arr) {
      structChunks.push(arr);
      const pad = (4 - (arr.length % 4)) % 4;
      if (pad > 0) structChunks.push(new Uint8Array(pad));
    }

    pushU32(1);
    pushPadded(new Uint8Array([0]));
    pushU32(3);
    pushU32(modelVal.length);
    pushU32(0);
    pushPadded(modelVal);
    pushU32(3);
    pushU32(compatVal.length);
    pushU32(strModel.length);
    pushPadded(compatVal);
    pushU32(2);
    pushU32(9);

    let structLen = 0;
    for (let i = 0; i < structChunks.length; i += 1) structLen += structChunks[i].length;

    const headerSize = 40;
    const rsvMapSize = 16;
    const offStruct = headerSize + rsvMapSize;
    const offStrings = offStruct + structLen;
    const totalSize = B.alignUp(offStrings + stringsBlock.length, 8);

    const out = new Uint8Array(totalSize);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0xD00DFEED, false);
    view.setUint32(4, totalSize, false);
    view.setUint32(8, offStruct, false);
    view.setUint32(12, offStrings, false);
    view.setUint32(16, headerSize, false);
    view.setUint32(20, 17, false);
    view.setUint32(24, 16, false);
    view.setUint32(28, 0, false);
    view.setUint32(32, stringsBlock.length, false);
    view.setUint32(36, structLen, false);

    let pos = offStruct;
    for (let i = 0; i < structChunks.length; i += 1) {
      out.set(structChunks[i], pos);
      pos += structChunks[i].length;
    }
    out.set(stringsBlock, offStrings);
    return out;
  }

  function buildCpioArchive(files) {
    const parts = [];
    const all = files.concat([{ name: 'TRAILER!!!', data: new Uint8Array(0), mode: 0 }]);

    for (let i = 0; i < all.length; i += 1) {
      const f = all[i];
      const nameBytes = encoder.encode(f.name + '\0');
      const dataBytes = f.data instanceof Uint8Array ? f.data : encoder.encode(String(f.data || ''));
      const modeHex = (f.mode !== undefined ? f.mode : 0o100644).toString(16).padStart(8, '0');
      const sizeHex = dataBytes.length.toString(16).padStart(8, '0');
      const nameHex = nameBytes.length.toString(16).padStart(8, '0');
      const inoHex = (i + 1).toString(16).padStart(8, '0');

      const hdr =
        '070701' +
        inoHex +
        modeHex +
        '00000000' +
        '00000000' +
        '00000001' +
        '00000000' +
        sizeHex +
        '00000000' +
        '00000000' +
        '00000000' +
        '00000000' +
        nameHex +
        '00000000';

      parts.push(encoder.encode(hdr));
      parts.push(nameBytes);
      const namePad = (4 - ((110 + nameBytes.length) % 4)) % 4;
      if (namePad > 0) parts.push(new Uint8Array(namePad));

      if (dataBytes.length > 0) {
        parts.push(dataBytes);
        const dataPad = (4 - (dataBytes.length % 4)) % 4;
        if (dataPad > 0) parts.push(new Uint8Array(dataPad));
      }
    }

    let total = 0;
    for (let i = 0; i < parts.length; i += 1) total += parts[i].length;
    const out = new Uint8Array(B.alignUp(total, 512));
    let pos = 0;
    for (let i = 0; i < parts.length; i += 1) {
      out.set(parts[i], pos);
      pos += parts[i].length;
    }
    return out;
  }

  function buildArm64KernelBytes(bannerText) {
    const raw = new Uint8Array(4096);
    const view = new DataView(raw.buffer);
    view.setUint32(0, 0x14000000, true);
    view.setUint32(8, 0x00080000, true);
    view.setUint32(16, 0x01800000, true);
    raw[56] = 0x41;
    raw[57] = 0x52;
    raw[58] = 0x4D;
    raw[59] = 0x64;
    writeAscii(raw, 256, bannerText, 240);
    return raw;
  }

  function buildAvbFooter(originalSize) {
    const footer = new Uint8Array(64);
    const view = new DataView(footer.buffer);
    writeAscii(footer, 0, 'AVBf', 4);
    view.setUint32(4, 1, false);
    view.setUint32(8, 0, false);
    writeUint64BE(view, 12, originalSize);
    writeUint64BE(view, 20, B.alignUp(originalSize, 4096));
    writeUint64BE(view, 28, 2048);
    return footer;
  }

  function assembleStandardBootImage(cfg) {
    const pageSize = cfg.pageSize;
    const hdrSize = cfg.headerVersion === 0 ? 1632 : (cfg.headerVersion === 1 ? 1648 : 1660);
    const hdrAligned = B.alignUp(hdrSize, pageSize);
    const kernelAligned = B.alignUp(cfg.kernel.length, pageSize);
    const ramdiskAligned = B.alignUp(cfg.ramdisk.length, pageSize);
    const dtboBytes = cfg.dtbo || new Uint8Array(0);
    const dtboAligned = B.alignUp(dtboBytes.length, pageSize);
    const dtbBytes = cfg.dtb || new Uint8Array(0);
    const dtbAligned = B.alignUp(dtbBytes.length, pageSize);

    const dtboOffset = hdrAligned + kernelAligned + ramdiskAligned;
    const dtbOffset = dtboOffset + dtboAligned;
    const bodySize = dtbOffset + dtbAligned;
    const totalSize = cfg.withAvb ? (bodySize + 4096) : bodySize;

    const out = new Uint8Array(totalSize);
    const view = new DataView(out.buffer);
    writeAscii(out, 0, 'ANDROID!', 8);
    view.setUint32(0x08, cfg.kernel.length, true);
    view.setUint32(0x0C, cfg.kernelAddr >>> 0, true);
    view.setUint32(0x10, cfg.ramdisk.length, true);
    view.setUint32(0x14, cfg.ramdiskAddr >>> 0, true);
    view.setUint32(0x18, 0, true);
    view.setUint32(0x1C, cfg.secondAddr >>> 0, true);
    view.setUint32(0x20, cfg.tagsAddr >>> 0, true);
    view.setUint32(0x24, pageSize, true);
    view.setUint32(0x28, cfg.headerVersion, true);
    view.setUint32(0x2C, cfg.osVersion, true);
    writeAscii(out, 0x30, cfg.boardName || '', 16);
    writeAscii(out, 0x40, cfg.cmdline.slice(0, 511), 512);
    if (cfg.cmdline.length > 511) {
      writeAscii(out, 0x260, cfg.cmdline.slice(511), 1024);
    }

    if (cfg.headerVersion >= 1) {
      view.setUint32(0x660, dtboBytes.length, true);
      writeUint64LE(view, 0x664, dtboBytes.length > 0 ? dtboOffset : 0);
      view.setUint32(0x66C, hdrSize, true);
    }
    if (cfg.headerVersion >= 2) {
      view.setUint32(0x670, dtbBytes.length, true);
      writeUint64LE(view, 0x674, cfg.dtbAddr || 0);
    }

    out.set(cfg.kernel, hdrAligned);
    out.set(cfg.ramdisk, hdrAligned + kernelAligned);
    if (dtboBytes.length > 0) out.set(dtboBytes, dtboOffset);
    if (dtbBytes.length > 0) out.set(dtbBytes, dtbOffset);
    if (cfg.withAvb) {
      out.set(buildAvbFooter(bodySize), totalSize - 64);
    }
    return out.buffer;
  }

  function assembleVendorBootV4(cfg) {
    const pageSize = cfg.pageSize;
    const hdrSize = 2128;
    const hdrAligned = B.alignUp(hdrSize, pageSize);

    let ramdiskTotal = 0;
    const tableEntries = [];
    for (let i = 0; i < cfg.ramdisks.length; i += 1) {
      const r = cfg.ramdisks[i];
      tableEntries.push({
        size: r.bytes.length,
        offset: ramdiskTotal,
        type: r.type,
        name: r.name,
        boardId: r.boardId || []
      });
      ramdiskTotal += r.bytes.length;
    }

    const ramdiskBlob = new Uint8Array(ramdiskTotal);
    for (let i = 0; i < cfg.ramdisks.length; i += 1) {
      ramdiskBlob.set(cfg.ramdisks[i].bytes, tableEntries[i].offset);
    }

    const entrySize = 108;
    const tableSize = tableEntries.length * entrySize;
    const tableBlob = new Uint8Array(tableSize);
    const tView = new DataView(tableBlob.buffer);
    for (let i = 0; i < tableEntries.length; i += 1) {
      const e = tableEntries[i];
      const p = i * entrySize;
      tView.setUint32(p, e.size, true);
      tView.setUint32(p + 4, e.offset, true);
      tView.setUint32(p + 8, e.type, true);
      writeAscii(tableBlob, p + 12, e.name, 32);
      for (let b = 0; b < Math.min(16, e.boardId.length); b += 1) {
        tView.setUint32(p + 44 + b * 4, e.boardId[b] >>> 0, true);
      }
    }

    const bcBytes = encoder.encode(cfg.bootconfig + '\n');
    const ramdiskAligned = B.alignUp(ramdiskBlob.length, pageSize);
    const dtbAligned = B.alignUp(cfg.dtb.length, pageSize);
    const tableAligned = B.alignUp(tableBlob.length, pageSize);
    const bcAligned = B.alignUp(bcBytes.length, pageSize);

    const ramdiskOff = hdrAligned;
    const dtbOff = ramdiskOff + ramdiskAligned;
    const tableOff = dtbOff + dtbAligned;
    const bcOff = tableOff + tableAligned;
    const bodySize = bcOff + bcAligned;
    const totalSize = bodySize + 4096;

    const out = new Uint8Array(totalSize);
    const view = new DataView(out.buffer);
    writeAscii(out, 0, 'VNDRBOOT', 8);
    view.setUint32(0x08, 4, true);
    view.setUint32(0x0C, pageSize, true);
    view.setUint32(0x10, cfg.kernelAddr >>> 0, true);
    view.setUint32(0x14, cfg.ramdiskAddr >>> 0, true);
    view.setUint32(0x18, ramdiskBlob.length, true);
    writeAscii(out, 0x1C, cfg.cmdline, 2048);
    view.setUint32(0x81C, cfg.tagsAddr >>> 0, true);
    writeAscii(out, 0x820, cfg.boardName || '', 16);
    view.setUint32(0x830, hdrSize, true);
    view.setUint32(0x834, cfg.dtb.length, true);
    writeUint64LE(view, 0x838, cfg.dtbAddr);
    view.setUint32(0x840, tableSize, true);
    view.setUint32(0x844, tableEntries.length, true);
    view.setUint32(0x848, entrySize, true);
    view.setUint32(0x84C, bcBytes.length, true);

    out.set(ramdiskBlob, ramdiskOff);
    out.set(cfg.dtb, dtbOff);
    out.set(tableBlob, tableOff);
    out.set(bcBytes, bcOff);
    out.set(buildAvbFooter(bodySize), totalSize - 64);

    return out.buffer;
  }

  async function buildSampleImage(sampleId) {
    if (sampleId === 'legacy_v0') {
      const dtb = buildFdtBlob('Xiaomi POCOPHONE F1 (SDM845)', ['qcom,sdm845-mtp', 'qcom,sdm845']);
      const rawKernel = buildArm64KernelBytes('Linux version 4.9.112-perf-g8a19c20 (builder@miui-build) #1 SMP PREEMPT aarch64');
      const gzKernel = await gzipCompress(rawKernel);
      const kernelWithDtb = new Uint8Array(gzKernel.length + dtb.length);
      kernelWithDtb.set(gzKernel, 0);
      kernelWithDtb.set(dtb, gzKernel.length);

      const cpio = buildCpioArchive([
        {
          name: 'default.prop',
          data: [
            'ro.product.device=beryllium',
            'ro.product.manufacturer=Xiaomi',
            'ro.product.model=POCO F1',
            'ro.board.platform=sdm845',
            'ro.product.cpu.abi=arm64-v8a',
            'ro.build.version.release=8.1.0',
            'ro.build.version.sdk=27',
            'ro.build.version.security_patch=2018-10-01'
          ].join('\n')
        },
        {
          name: 'etc/recovery.fstab',
          data: [
            '/dev/block/bootdevice/by-name/system /system ext4 ro,barrier=1 wait',
            '/dev/block/bootdevice/by-name/vendor /vendor ext4 ro,barrier=1 wait',
            '/dev/block/bootdevice/by-name/userdata /data ext4 noatime,nosuid,nodev wait,check,fileencryption=ice'
          ].join('\n')
        },
        {
          name: 'sbin/recovery',
          data: new Uint8Array([0x7F, 0x45, 0x4C, 0x46, 0x02, 0x01, 0x01, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0x02, 0x00, 0xB7, 0x00, 0, 0, 0, 0])
        }
      ]);
      const gzRamdisk = await gzipCompress(cpio);

      return {
        fileName: 'recovery_beryllium_v0.img',
        buffer: assembleStandardBootImage({
          headerVersion: 0,
          pageSize: 4096,
          kernelAddr: 0x00008000,
          ramdiskAddr: 0x01000000,
          secondAddr: 0x00F00000,
          tagsAddr: 0x00000100,
          osVersion: packOsVersion(8, 1, 0, 2018, 10),
          boardName: 'beryllium',
          cmdline: 'console=ttyMSM0,115200n8 earlycon=msm_geni_serial,0xA84000 androidboot.hardware=qcom androidboot.console=ttyMSM0 ehci-hcd.park=3 lpm_levels.sleep_disabled=1 service_locator.enable=1 swiotlb=2048 androidboot.selinux=permissive',
          kernel: kernelWithDtb,
          ramdisk: gzRamdisk,
          withAvb: false
        })
      };
    }

    if (sampleId === 'legacy_v1') {
      const dtbo = buildFdtBlob('Redmi Note 8 Pro (MT6785)', ['mediatek,mt6785', 'mediatek,begonia']);
      const rawKernel = buildArm64KernelBytes('Linux version 4.14.94-perf+ (gcc version 4.9.x) #1 SMP PREEMPT aarch64');
      const gzKernel = await gzipCompress(rawKernel);
      const cpio = buildCpioArchive([
        {
          name: 'prop.default',
          data: [
            'ro.product.device=begonia',
            'ro.product.manufacturer=Xiaomi',
            'ro.product.model=Redmi Note 8 Pro',
            'ro.board.platform=mt6785',
            'ro.product.cpu.abi=arm64-v8a',
            'ro.build.version.release=9',
            'ro.build.version.sdk=28',
            'ro.build.system_root_image=true',
            'ro.build.version.security_patch=2019-08-05'
          ].join('\n')
        },
        {
          name: 'etc/recovery.fstab',
          data: [
            '/dev/block/by-name/system /system_root ext4 ro wait',
            '/dev/block/by-name/vendor /vendor ext4 ro wait',
            '/dev/block/by-name/userdata /data ext4 noatime,nosuid,nodev wait,check,fileencryption=aes-256-cts'
          ].join('\n')
        },
        {
          name: 'sbin/recovery',
          data: new Uint8Array([0x7F, 0x45, 0x4C, 0x46, 0x02, 0x01, 0x01, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0x02, 0x00, 0xB7, 0x00, 0, 0, 0, 0])
        }
      ]);
      const gzRamdisk = await gzipCompress(cpio);

      return {
        fileName: 'recovery_begonia_v1.img',
        buffer: assembleStandardBootImage({
          headerVersion: 1,
          pageSize: 2048,
          kernelAddr: 0x40080000,
          ramdiskAddr: 0x51B00000,
          secondAddr: 0x40F00000,
          tagsAddr: 0x4BC00000,
          osVersion: packOsVersion(9, 0, 0, 2019, 8),
          boardName: 'begonia',
          cmdline: 'bootopt=64S3,32N2,64N2 buildvariant=user androidboot.hardware=mt6785 skip_initramfs rootwait ro init=/init',
          kernel: gzKernel,
          ramdisk: gzRamdisk,
          dtbo: dtbo,
          withAvb: true
        })
      };
    }

    if (sampleId === 'modern_v2') {
      const dtb = buildFdtBlob('POCO F3 / Redmi K40 (SM8250)', ['qcom,kona-mtp', 'qcom,sm8250', 'qcom,kona']);
      const rawKernel = buildArm64KernelBytes('Linux version 4.19.157-perf-g4c1d9e (clang version 12.0.5) #1 SMP PREEMPT aarch64');
      const gzKernel = await gzipCompress(rawKernel);
      const cpio = buildCpioArchive([
        {
          name: 'system/etc/prop.default',
          data: [
            'ro.product.device=alioth',
            'ro.product.manufacturer=Xiaomi',
            'ro.product.model=POCO F3',
            'ro.board.platform=kona',
            'ro.product.cpu.abi=arm64-v8a',
            'ro.build.version.release=11',
            'ro.build.version.sdk=30',
            'ro.boot.dynamic_partitions=true',
            'ro.build.ab_update=true',
            'ro.build.version.security_patch=2021-06-01'
          ].join('\n')
        },
        {
          name: 'first_stage_ramdisk/fstab.qcom',
          data: [
            'system /system ext4 ro,barrier=1 wait,slotselect,avb=vbmeta_system,logical,first_stage_mount',
            'vendor /vendor ext4 ro,barrier=1 wait,slotselect,avb=vbmeta_vendor,logical,first_stage_mount',
            '/dev/block/bootdevice/by-name/userdata /data f2fs noatime,nosuid,nodev wait,check,quota,fileencryption=aes-256-xts:aes-256-cts:v2'
          ].join('\n')
        },
        {
          name: 'system/bin/recovery',
          data: new Uint8Array([0x7F, 0x45, 0x4C, 0x46, 0x02, 0x01, 0x01, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0x02, 0x00, 0xB7, 0x00, 0, 0, 0, 0])
        }
      ]);
      const gzRamdisk = await gzipCompress(cpio);

      return {
        fileName: 'recovery_alioth_v2.img',
        buffer: assembleStandardBootImage({
          headerVersion: 2,
          pageSize: 4096,
          kernelAddr: 0x00008000,
          ramdiskAddr: 0x01000000,
          secondAddr: 0x00000000,
          tagsAddr: 0x00000100,
          dtbAddr: 0x01F00000,
          osVersion: packOsVersion(11, 0, 0, 2021, 6),
          boardName: 'alioth',
          cmdline: 'console=ttyMSM0,115200n8 androidboot.hardware=qcom androidboot.console=ttyMSM0 androidboot.memcg=1 lpm_levels.sleep_disabled=1 msm_rtb.filter=0x237 service_locator.enable=1 androidboot.usbcontroller=a600000.dwc3 swiotlb=2048 loop.max_part=7',
          kernel: gzKernel,
          ramdisk: gzRamdisk,
          dtb: dtb,
          withAvb: true
        })
      };
    }

    const dtbV4 = buildFdtBlob('Google Pixel 7 Pro (GS201)', ['google,cheetah', 'google,gs201']);
    const platformCpio = await gzipCompress(buildCpioArchive([
      {
        name: 'first_stage_ramdisk/fstab.gs201',
        data: [
          'system /system erofs ro wait,slotselect,avb=vbmeta_system,logical,first_stage_mount',
          'vendor /vendor erofs ro wait,slotselect,avb=vbmeta_vendor,logical,first_stage_mount',
          '/dev/block/by-name/metadata /metadata ext4 noatime,nosuid,nodev wait,check,formattable,first_stage_mount',
          '/dev/block/by-name/userdata /data f2fs noatime,nosuid,nodev,inlinecrypt wait,check,formattable,quota,fileencryption=aes-256-xts:aes-256-cts:v2'
        ].join('\n')
      }
    ]));
    const recoveryCpio = await gzipCompress(buildCpioArchive([
      {
        name: 'system/etc/prop.default',
        data: [
          'ro.product.device=cheetah',
          'ro.product.manufacturer=Google',
          'ro.product.model=Pixel 7 Pro',
          'ro.board.platform=gs201',
          'ro.product.cpu.abi=arm64-v8a',
          'ro.build.version.release=14',
          'ro.build.version.sdk=34',
          'ro.boot.dynamic_partitions=true',
          'ro.build.ab_update=true',
          'ro.build.version.security_patch=2024-09-05'
        ].join('\n')
      },
      {
        name: 'system/bin/recovery',
        data: new Uint8Array([0x7F, 0x45, 0x4C, 0x46, 0x02, 0x01, 0x01, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0x02, 0x00, 0xB7, 0x00, 0, 0, 0, 0])
      }
    ]));
    const dlkmCpio = await gzipCompress(buildCpioArchive([
      { name: 'lib/modules/exynos_drm.ko', data: new Uint8Array(64) },
      { name: 'lib/modules/goog_touch_interface.ko', data: new Uint8Array(64) }
    ]));

    return {
      fileName: 'vendor_boot_cheetah_v4.img',
      buffer: assembleVendorBootV4({
        pageSize: 4096,
        kernelAddr: 0x80008000,
        ramdiskAddr: 0x84000000,
        tagsAddr: 0x80000100,
        dtbAddr: 0x81F00000,
        boardName: 'cheetah',
        cmdline: 'earlycon=exynos4210,0x10A00000 console=ttySAC0,115200n8 no_console_suspend cma_sysfs.experimental=Y swiotlb=1024',
        dtb: dtbV4,
        ramdisks: [
          { type: 1, name: 'platform_ramdisk', bytes: platformCpio, boardId: [0x00020301] },
          { type: 2, name: 'recovery_ramdisk', bytes: recoveryCpio, boardId: [0x00020301] },
          { type: 3, name: 'dlkm_modules', bytes: dlkmCpio, boardId: [0x00020301] }
        ],
        bootconfig: [
          'androidboot.hardware = "cheetah"',
          'androidboot.hardware.platform = "gs201"',
          'androidboot.boot_devices = "14700000.ufs"',
          'androidboot.slot_suffix = "_a"',
          'androidboot.force_normal_boot = "1"'
        ].join('\n')
      })
    };
  }

  global.TWRPForge = global.TWRPForge || {};
  global.TWRPForge.Samples = {
    buildSampleImage: buildSampleImage
  };
})(window);
