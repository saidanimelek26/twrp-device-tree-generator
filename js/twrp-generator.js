(function (global) {
  'use strict';

  const B = global.TWRPForge.Binary;

  function sanitizeToken(value, fallback) {
    const cleaned = String(value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');
    return cleaned || fallback;
  }

  function detectBlockPrefix(parsed) {
    const fstabs = parsed.ramdisk && parsed.ramdisk.fstabs ? parsed.ramdisk.fstabs : [];
    const byNameRe = new RegExp('(/dev/block/[^\\s]+/by-name)/');
    for (let i = 0; i < fstabs.length; i += 1) {
      const m = fstabs[i].content.match(byNameRe);
      if (m) return m[1];
    }
    const vendor = parsed.soc ? parsed.soc.vendor : 'generic';
    if (vendor === 'qcom') return '/dev/block/bootdevice/by-name';
    if (vendor === 'mediatek') return '/dev/block/by-name';
    if (vendor === 'exynos') return '/dev/block/by-name';
    if (vendor === 'tensor') return '/dev/block/by-name';
    return '/dev/block/bootdevice/by-name';
  }

  function buildAndroidMk(codename) {
    return [
      'LOCAL_PATH := $(call my-dir)',
      '',
      'ifeq ($(TARGET_DEVICE),' + codename + ')',
      'include $(call all-subdir-makefiles,$(LOCAL_PATH))',
      'endif',
      ''
    ].join('\n');
  }

  function buildAndroidProductsMk(productName) {
    return [
      'PRODUCT_MAKEFILES := \\',
      '    $(LOCAL_DIR)/' + productName + '.mk',
      '',
      'COMMON_LUNCH_CHOICES := \\',
      '    ' + productName + '-user \\',
      '    ' + productName + '-userdebug \\',
      '    ' + productName + '-eng',
      ''
    ].join('\n');
  }

  function buildProductMk(productName, codename, manufacturer, model, arch, cls) {
    const lines = [];
    if (arch === 'arm64') {
      lines.push('$(call inherit-product, $(SRC_TARGET_DIR)/product/core_64_bit.mk)');
    }
    if (cls.era === 'MODERN') {
      lines.push('$(call inherit-product, $(SRC_TARGET_DIR)/product/base.mk)');
      if (cls.isGki || cls.effectiveOsMajor >= 12) {
        lines.push('$(call inherit-product, $(SRC_TARGET_DIR)/product/gsi_keys.mk)');
      }
      lines.push('$(call inherit-product, vendor/twrp/config/common.mk)');
    } else {
      lines.push('$(call inherit-product, $(SRC_TARGET_DIR)/product/full_base_telephony.mk)');
      lines.push('$(call inherit-product, vendor/omni/config/common.mk)');
    }
    lines.push('');
    lines.push('$(call inherit-product, device/' + manufacturer + '/' + codename + '/device.mk)');
    lines.push('');
    lines.push('PRODUCT_DEVICE := ' + codename);
    lines.push('PRODUCT_NAME := ' + productName);
    lines.push('PRODUCT_BRAND := ' + manufacturer);
    lines.push('PRODUCT_MODEL := ' + model);
    lines.push('PRODUCT_MANUFACTURER := ' + manufacturer);
    lines.push('');
    lines.push('PRODUCT_GMS_CLIENTID_BASE := android-' + manufacturer);
    lines.push('');
    return lines.join('\n');
  }

  function buildDeviceMk(codename, manufacturer, cls) {
    const lines = [];
    lines.push('LOCAL_PATH := device/' + manufacturer + '/' + codename);
    lines.push('');
    if (cls.isDynamic) {
      lines.push('PRODUCT_USE_DYNAMIC_PARTITIONS := true');
      lines.push('');
    }
    if (cls.isAB) {
      lines.push('AB_OTA_UPDATER := true');
      lines.push('');
      if (cls.isGki) {
        lines.push('AB_OTA_PARTITIONS += \\');
        lines.push('    boot \\');
        lines.push('    dtbo \\');
        lines.push('    init_boot \\');
        lines.push('    odm \\');
        lines.push('    product \\');
        lines.push('    system \\');
        lines.push('    system_dlkm \\');
        lines.push('    system_ext \\');
        lines.push('    vbmeta \\');
        lines.push('    vbmeta_system \\');
        lines.push('    vendor \\');
        lines.push('    vendor_boot \\');
        lines.push('    vendor_dlkm');
      } else {
        lines.push('AB_OTA_PARTITIONS += \\');
        lines.push('    boot \\');
        lines.push('    dtbo \\');
        lines.push('    product \\');
        lines.push('    system \\');
        lines.push('    vbmeta \\');
        lines.push('    vendor');
      }
      lines.push('');
      lines.push('PRODUCT_PACKAGES += \\');
      lines.push('    otapreopt_script \\');
      lines.push('    update_engine \\');
      lines.push('    update_engine_sideload \\');
      lines.push('    update_verifier');
      lines.push('');
    }
    if (cls.era === 'MODERN') {
      lines.push('PRODUCT_PACKAGES += \\');
      lines.push('    fastbootd \\');
      lines.push('    android.hardware.boot@1.2-impl \\');
      lines.push('    android.hardware.boot@1.2-impl.recovery');
      lines.push('');
      lines.push('PRODUCT_SOONG_NAMESPACES += \\');
      lines.push('    $(LOCAL_PATH)');
      lines.push('');
    }
    if (cls.isVendorBootRecovery) {
      lines.push('PRODUCT_PROPERTY_OVERRIDES += \\');
      lines.push('    ro.vendor_boot.recovery=true');
      lines.push('');
    }
    lines.push('TARGET_RECOVERY_FSTAB := $(LOCAL_PATH)/' + (cls.era === 'MODERN' ? 'recovery/root/system/etc/recovery.fstab' : 'recovery/root/etc/recovery.fstab'));
    lines.push('');
    return lines.join('\n');
  }

  function buildBoardConfigMk(parsed, cfg) {
    const h = parsed.header;
    const o = parsed.offsets;
    const cls = parsed.classification;
    const os = parsed.osVersion;
    const soc = parsed.soc;
    const props = parsed.ramdisk.props || {};
    const lines = [];

    lines.push('DEVICE_PATH := device/' + cfg.manufacturer + '/' + cfg.codename);
    lines.push('');
    lines.push('BUILD_BROKEN_DUP_RULES := true');
    lines.push('BUILD_BROKEN_ELF_PREBUILT_PRODUCT_COPY_FILES := true');
    lines.push('');

    if (cfg.arch === 'arm64') {
      lines.push('TARGET_ARCH := arm64');
      lines.push('TARGET_ARCH_VARIANT := armv8-a');
      lines.push('TARGET_CPU_ABI := arm64-v8a');
      lines.push('TARGET_CPU_ABI2 :=');
      lines.push('TARGET_CPU_VARIANT := generic');
      lines.push('TARGET_CPU_VARIANT_RUNTIME := cortex-a55');
      lines.push('');
      lines.push('TARGET_2ND_ARCH := arm');
      lines.push('TARGET_2ND_ARCH_VARIANT := armv7-a-neon');
      lines.push('TARGET_2ND_CPU_ABI := armeabi-v7a');
      lines.push('TARGET_2ND_CPU_ABI2 := armeabi');
      lines.push('TARGET_2ND_CPU_VARIANT := generic');
      lines.push('TARGET_2ND_CPU_VARIANT_RUNTIME := cortex-a55');
    } else if (cfg.arch === 'arm') {
      lines.push('TARGET_ARCH := arm');
      lines.push('TARGET_ARCH_VARIANT := armv7-a-neon');
      lines.push('TARGET_CPU_ABI := armeabi-v7a');
      lines.push('TARGET_CPU_ABI2 := armeabi');
      lines.push('TARGET_CPU_VARIANT := generic');
    } else if (cfg.arch === 'x86_64') {
      lines.push('TARGET_ARCH := x86_64');
      lines.push('TARGET_ARCH_VARIANT := x86_64');
      lines.push('TARGET_CPU_ABI := x86_64');
      lines.push('TARGET_2ND_ARCH := x86');
      lines.push('TARGET_2ND_CPU_ABI := x86');
    } else {
      lines.push('TARGET_ARCH := x86');
      lines.push('TARGET_ARCH_VARIANT := x86');
      lines.push('TARGET_CPU_ABI := x86');
    }

    lines.push('');
    lines.push('TARGET_BOARD_PLATFORM := ' + (soc.platform || 'generic'));
    lines.push('TARGET_BOOTLOADER_BOARD_NAME := ' + (h.boardName || cfg.codename));
    lines.push('TARGET_NO_BOOTLOADER := true');
    if (cfg.arch === 'arm64' || cfg.arch === 'x86_64') {
      lines.push('TARGET_USES_64_BIT_BINDER := true');
    }
    lines.push('');

    lines.push('BOARD_BOOT_HEADER_VERSION := ' + h.headerVersion);
    lines.push('BOARD_KERNEL_PAGESIZE := ' + h.pageSize);
    if (!o.delegated) {
      lines.push('BOARD_KERNEL_BASE := ' + B.hex32(o.base));
      lines.push('BOARD_KERNEL_OFFSET := ' + B.hex32(o.kernelOffset));
      lines.push('BOARD_RAMDISK_OFFSET := ' + B.hex32(o.ramdiskOffset));
      if (h.secondSize > 0 || h.secondAddr > 0) {
        lines.push('BOARD_SECOND_OFFSET := ' + B.hex32(o.secondOffset));
      }
      lines.push('BOARD_KERNEL_TAGS_OFFSET := ' + B.hex32(o.tagsOffset));
      if (h.dtbSize > 0 || o.dtbOffset > 0n) {
        lines.push('BOARD_DTB_OFFSET := ' + B.hex64(o.dtbOffset));
      }
    }

    if (h.cmdline) {
      lines.push('BOARD_KERNEL_CMDLINE := ' + h.cmdline);
    }
    if (h.bootconfigText) {
      const bcInline = h.bootconfigText
        .split(/\r?\n/)
        .map(function (s) { return s.trim(); })
        .filter(function (s) { return s && s.charAt(0) !== '#'; })
        .join(' ');
      if (bcInline) {
        lines.push('BOARD_BOOTCONFIG := ' + bcInline);
      }
    }

    lines.push('BOARD_KERNEL_IMAGE_NAME := ' + (parsed.kernel.present ? parsed.kernel.imageName : 'Image'));
    if (parsed.artifacts.kernelBytes) {
      lines.push('TARGET_PREBUILT_KERNEL := $(DEVICE_PATH)/prebuilt/kernel');
    }
    if (parsed.artifacts.dtbBytes) {
      lines.push('TARGET_PREBUILT_DTB := $(DEVICE_PATH)/prebuilt/dtb.img');
      lines.push('BOARD_PREBUILT_DTBIMAGE_DIR := $(DEVICE_PATH)/prebuilt');
      if (h.headerVersion >= 2 || h.magic.indexOf('VNDRBOOT') !== -1) {
        lines.push('BOARD_INCLUDE_DTB_IN_BOOTIMG := true');
      }
    }
    if (parsed.artifacts.dtboBytes) {
      lines.push('BOARD_PREBUILT_DTBOIMAGE := $(DEVICE_PATH)/prebuilt/dtbo.img');
      lines.push('BOARD_INCLUDE_RECOVERY_DTBO := true');
    }

    const mkArgs = ['--header_version $(BOARD_BOOT_HEADER_VERSION)'];
    if (!o.delegated) {
      mkArgs.push('--base $(BOARD_KERNEL_BASE)');
      mkArgs.push('--pagesize $(BOARD_KERNEL_PAGESIZE)');
      mkArgs.push('--kernel_offset $(BOARD_KERNEL_OFFSET)');
      mkArgs.push('--ramdisk_offset $(BOARD_RAMDISK_OFFSET)');
      mkArgs.push('--tags_offset $(BOARD_KERNEL_TAGS_OFFSET)');
      if (h.dtbSize > 0 || o.dtbOffset > 0n) {
        mkArgs.push('--dtb_offset $(BOARD_DTB_OFFSET)');
      }
    }
    if (parsed.artifacts.dtbBytes && (h.headerVersion >= 2 || h.magic.indexOf('VNDRBOOT') !== -1)) {
      mkArgs.push('--dtb $(TARGET_PREBUILT_DTB)');
    }
    if (parsed.artifacts.dtboBytes && h.headerVersion >= 1 && h.headerVersion <= 2) {
      mkArgs.push('--recovery_dtbo $(BOARD_PREBUILT_DTBOIMAGE)');
    }
    lines.push('BOARD_MKBOOTIMG_ARGS += ' + mkArgs.join(' '));
    lines.push('');

    if (cls.isGki) {
      lines.push('BOARD_USES_GENERIC_KERNEL_IMAGE := true');
      lines.push('BOARD_RAMDISK_USE_LZ4 := true');
    }
    if (cls.isVendorBootRecovery) {
      lines.push('BOARD_MOVE_RECOVERY_RESOURCES_TO_VENDOR_BOOT := true');
      lines.push('BOARD_INCLUDE_RECOVERY_RAMDISK_IN_VENDOR_BOOT := true');
      lines.push('BOARD_MOVE_GSI_AVB_KEYS_TO_VENDOR_BOOT := true');
      lines.push('BOARD_VENDOR_BOOTIMAGE_PARTITION_SIZE := ' + parsed.fileSize);
    } else if (cls.isRecoveryAsBoot) {
      lines.push('BOARD_USES_RECOVERY_AS_BOOT := true');
      lines.push('TARGET_NO_RECOVERY := true');
      lines.push('BOARD_BOOTIMAGE_PARTITION_SIZE := ' + parsed.fileSize);
    } else {
      lines.push('BOARD_RECOVERYIMAGE_PARTITION_SIZE := ' + parsed.fileSize);
    }

    if (cls.tier === 'LEGACY_SAR' || (cls.isSystemAsRoot && !cls.isDynamic)) {
      lines.push('BOARD_BUILD_SYSTEM_ROOT_IMAGE := true');
    }
    if (cls.era === 'LEGACY') {
      lines.push('BOARD_HAS_LARGE_FILESYSTEM := true');
      lines.push('BOARD_SUPPRESS_SECURE_ERASE := true');
    }
    lines.push('BOARD_FLASH_BLOCK_SIZE := ' + (h.pageSize * 64));
    lines.push('TARGET_USERIMAGES_USE_EXT4 := true');
    lines.push('TARGET_USERIMAGES_USE_F2FS := true');
    lines.push('');

    if (cls.isDynamic) {
      const groupName = sanitizeToken(cfg.manufacturer, 'oem') + '_dynamic_partitions';
      const groupUpper = groupName.toUpperCase();
      lines.push('BOARD_SUPER_PARTITION_SIZE := 9126805504');
      lines.push('BOARD_SUPER_PARTITION_GROUPS := ' + groupName);
      lines.push('BOARD_' + groupUpper + '_SIZE := 9122611200');
      lines.push('BOARD_' + groupUpper + '_PARTITION_LIST := system system_ext product vendor odm');
      lines.push('BOARD_USES_METADATA_PARTITION := true');
      lines.push('BOARD_ROOT_EXTRA_FOLDERS += metadata');
      lines.push('');
    }

    if (cls.isAB) {
      lines.push('AB_OTA_UPDATER := true');
      lines.push('');
    }

    if (parsed.avb || cls.era === 'MODERN') {
      lines.push('BOARD_AVB_ENABLE := true');
      lines.push('BOARD_AVB_MAKE_VBMETA_IMAGE_ARGS += --flags 3');
      if (!cls.isRecoveryAsBoot && !cls.isVendorBootRecovery) {
        lines.push('BOARD_AVB_RECOVERY_KEY_PATH := external/avb/test/data/testkey_rsa4096.pem');
        lines.push('BOARD_AVB_RECOVERY_ALGORITHM := SHA256_RSA4096');
        lines.push('BOARD_AVB_RECOVERY_ROLLBACK_INDEX := 1');
        lines.push('BOARD_AVB_RECOVERY_ROLLBACK_INDEX_LOCATION := 1');
      }
      lines.push('');
    }

    const platformVer = os.osString || props['ro.build.version.release'] || (cls.era === 'MODERN' ? '16.1.0' : '9.0.0');
    const securityPatch = os.patchLevel
      ? (os.patchLevel + '-01')
      : (props['ro.build.version.security_patch'] || '2099-12-31');

    lines.push('PLATFORM_VERSION := ' + platformVer);
    lines.push('PLATFORM_VERSION_LAST_STABLE := $(PLATFORM_VERSION)');
    lines.push('PLATFORM_SECURITY_PATCH := ' + securityPatch);
    lines.push('VENDOR_SECURITY_PATCH := $(PLATFORM_SECURITY_PATCH)');
    lines.push('BOOT_SECURITY_PATCH := $(PLATFORM_SECURITY_PATCH)');
    lines.push('');

    lines.push('TW_THEME := portrait_hdpi');
    lines.push('TW_EXTRA_LANGUAGES := true');
    lines.push('TW_SCREEN_BLANK_ON_BOOT := true');
    lines.push('TW_INPUT_BLACKLIST := "hbtp_vm"');
    lines.push('TW_USE_TOOLBOX := true');
    lines.push('TARGET_RECOVERY_PIXEL_FORMAT := RGBX_8888');
    lines.push('TW_INCLUDE_NTFS_3G := true');
    lines.push('TW_INCLUDE_CRYPTO := true');
    if (cls.era === 'MODERN' || cls.effectiveOsMajor >= 8) {
      lines.push('TW_INCLUDE_CRYPTO_FBE := true');
    }
    if (cls.era === 'MODERN') {
      lines.push('TW_INCLUDE_FBE_METADATA_DECRYPT := true');
      lines.push('TW_USE_FSCRYPT_POLICY := 2');
      lines.push('TW_INCLUDE_FASTBOOTD := true');
      lines.push('TW_INCLUDE_REPACKTOOLS := true');
      lines.push('TW_INCLUDE_RESETPROP := true');
      lines.push('TW_INCLUDE_LIBRESETPROP := true');
    }
    if (cls.isVendorBootRecovery || (parsed.ramdisk.kernelModules && parsed.ramdisk.kernelModules.length > 0)) {
      lines.push('TW_LOAD_VENDOR_BOOT_MODULES := true');
    }
    lines.push('TWRP_INCLUDE_LOGCAT := true');
    lines.push('TARGET_USES_LOGD := true');
    lines.push('');

    return lines.join('\n');
  }

  function buildRecoveryFstab(parsed, cls) {
    const prefix = detectBlockPrefix(parsed);
    const slotFlag = cls.isAB ? ',slotselect' : '';
    const lines = [];

    if (cls.isDynamic) {
      lines.push('system          /system         ext4    ro,barrier=1,discard                    wait' + slotFlag + ',avb=vbmeta_system,logical,first_stage_mount');
      lines.push('system          /system         erofs   ro                                      wait' + slotFlag + ',avb=vbmeta_system,logical,first_stage_mount');
      lines.push('system_ext      /system_ext     ext4    ro,barrier=1,discard                    wait' + slotFlag + ',avb=vbmeta_system,logical,first_stage_mount');
      lines.push('system_ext      /system_ext     erofs   ro                                      wait' + slotFlag + ',avb=vbmeta_system,logical,first_stage_mount');
      lines.push('product         /product        ext4    ro,barrier=1,discard                    wait' + slotFlag + ',avb=vbmeta_system,logical,first_stage_mount');
      lines.push('product         /product        erofs   ro                                      wait' + slotFlag + ',avb=vbmeta_system,logical,first_stage_mount');
      lines.push('vendor          /vendor         ext4    ro,barrier=1,discard                    wait' + slotFlag + ',avb=vbmeta_vendor,logical,first_stage_mount');
      lines.push('vendor          /vendor         erofs   ro                                      wait' + slotFlag + ',avb=vbmeta_vendor,logical,first_stage_mount');
      lines.push('odm             /odm            ext4    ro,barrier=1,discard                    wait' + slotFlag + ',avb=vbmeta_vendor,logical,first_stage_mount');
      lines.push(prefix + '/metadata   /metadata   ext4    noatime,nosuid,nodev,discard            wait,check,formattable,first_stage_mount');
      lines.push(prefix + '/userdata   /data       f2fs    noatime,nosuid,nodev,discard,inlinecrypt wait,check,formattable,quota,fileencryption=aes-256-xts:aes-256-cts:v2+inlinecrypt_optimized,metadata_encryption=aes-256-xts,keydirectory=/metadata/vold/metadata_encryption');
      lines.push(prefix + '/userdata   /data       ext4    noatime,nosuid,nodev,barrier=1          wait,check,formattable,quota,fileencryption=aes-256-xts:aes-256-cts:v2,metadata_encryption=aes-256-xts,keydirectory=/metadata/vold/metadata_encryption');
      lines.push(prefix + '/misc       /misc       emmc    defaults                                defaults');
    } else if (cls.tier === 'LEGACY_SAR') {
      lines.push(prefix + '/system     /system_root ext4   ro                                      wait' + slotFlag);
      lines.push(prefix + '/vendor     /vendor     ext4    ro                                      wait' + slotFlag);
      lines.push(prefix + '/userdata   /data       ext4    noatime,nosuid,nodev,barrier=1          wait,check,formattable,fileencryption=ice,quota');
      lines.push(prefix + '/cache      /cache      ext4    noatime,nosuid,nodev,barrier=1          wait,check,formattable');
      lines.push(prefix + '/boot       /boot       emmc    defaults                                defaults' + slotFlag);
      lines.push(prefix + '/recovery   /recovery   emmc    defaults                                defaults');
      lines.push(prefix + '/misc       /misc       emmc    defaults                                defaults');
    } else {
      lines.push(prefix + '/system     /system     ext4    ro,barrier=1                            wait');
      lines.push(prefix + '/vendor     /vendor     ext4    ro,barrier=1                            wait');
      lines.push(prefix + '/userdata   /data       ext4    noatime,nosuid,nodev,barrier=1          wait,check,encryptable=footer');
      lines.push(prefix + '/cache      /cache      ext4    noatime,nosuid,nodev,barrier=1          wait,check');
      lines.push(prefix + '/boot       /boot       emmc    defaults                                defaults');
      lines.push(prefix + '/recovery   /recovery   emmc    defaults                                defaults');
      lines.push(prefix + '/misc       /misc       emmc    defaults                                defaults');
    }

    if (parsed.ramdisk && parsed.ramdisk.fstabs && parsed.ramdisk.fstabs.length > 0) {
      const extracted = parsed.ramdisk.fstabs[0];
      const extractedLines = extracted.content
        .split(/\r?\n/)
        .map(function (l) { return l.trim(); })
        .filter(function (l) { return l && l.charAt(0) !== '#'; });
      if (extractedLines.length > 0) {
        lines.push('');
        lines.push('# Extracted ramdisk fstab entries (' + extracted.path + ')');
        for (let i = 0; i < extractedLines.length; i += 1) {
          lines.push('# ' + extractedLines[i]);
        }
      }
    }

    lines.push('');
    return lines.join('\n');
  }

  function buildTwrpFlags(parsed, cls) {
    const prefix = detectBlockPrefix(parsed);
    const slotSuffix = cls.isAB ? ';slotselect' : '';
    const vendor = parsed.soc ? parsed.soc.vendor : 'generic';
    const lines = [];

    lines.push('/boot               emmc    ' + prefix + '/boot               flags=display="Boot";backup=1;flashimg=1' + slotSuffix);
    if (cls.isGki || cls.isVendorBoot) {
      lines.push('/vendor_boot        emmc    ' + prefix + '/vendor_boot        flags=display="Vendor Boot";backup=1;flashimg=1' + slotSuffix);
      lines.push('/init_boot          emmc    ' + prefix + '/init_boot          flags=display="Init Boot";backup=1;flashimg=1' + slotSuffix);
    }
    if (!cls.isRecoveryAsBoot && !cls.isVendorBootRecovery) {
      lines.push('/recovery           emmc    ' + prefix + '/recovery           flags=display="Recovery";backup=1;flashimg=1' + slotSuffix);
    }
    if (cls.hasRecoveryDtbo || cls.era === 'MODERN') {
      lines.push('/dtbo               emmc    ' + prefix + '/dtbo               flags=display="DTBO";backup=1;flashimg=1' + slotSuffix);
    }
    if (cls.era === 'MODERN' || parsed.avb) {
      lines.push('/vbmeta             emmc    ' + prefix + '/vbmeta             flags=display="VBMeta";backup=1;flashimg=1' + slotSuffix);
      lines.push('/vbmeta_system      emmc    ' + prefix + '/vbmeta_system      flags=display="VBMeta System";backup=1;flashimg=1' + slotSuffix);
    }

    if (cls.era === 'LEGACY') {
      lines.push('/system_image       emmc    ' + prefix + '/system             flags=display="System Image";backup=1;flashimg=1');
      lines.push('/vendor_image       emmc    ' + prefix + '/vendor             flags=display="Vendor Image";backup=1;flashimg=1');
    } else if (cls.isDynamic) {
      lines.push('/super              emmc    ' + prefix + '/super              flags=display="Super";backup=0;flashimg=1');
    }

    lines.push('/persist            ext4    ' + prefix + '/persist            flags=display="Persist";backup=1');
    if (vendor === 'mediatek') {
      lines.push('/nvram              emmc    ' + prefix + '/nvram              flags=display="NVRAM";backup=1');
      lines.push('/nvdata             ext4    ' + prefix + '/nvdata             flags=display="NVDATA";backup=1');
      lines.push('/nvcfg              ext4    ' + prefix + '/nvcfg              flags=display="NVCFG";backup=1');
      lines.push('/protect_f          ext4    ' + prefix + '/protect1           flags=display="Protect F";backup=1');
      lines.push('/protect_s          ext4    ' + prefix + '/protect2           flags=display="Protect S";backup=1');
    } else if (vendor === 'exynos') {
      lines.push('/efs                ext4    ' + prefix + '/efs                flags=display="EFS";backup=1');
      lines.push('/sec_efs            ext4    ' + prefix + '/sec_efs            flags=display="Sec EFS";backup=1');
    } else {
      lines.push('/efs1               emmc    ' + prefix + '/modemst1           flags=display="EFS";backup=1');
      lines.push('/efs2               emmc    ' + prefix + '/modemst2           flags=display="EFS2";backup=1;subpartitionof=/efs1');
      lines.push('/efsc               emmc    ' + prefix + '/fsc                flags=display="EFSC";backup=1;subpartitionof=/efs1');
      lines.push('/efsg               emmc    ' + prefix + '/fsg                flags=display="EFSG";backup=1;subpartitionof=/efs1');
    }

    lines.push('');
    lines.push('/external_sd        vfat    /dev/block/mmcblk1p1    /dev/block/mmcblk1  flags=display="MicroSD Card";storage;wipeingui;removable');
    lines.push('/usb_otg            auto    /dev/block/sdg1         /dev/block/sdg      flags=display="USB OTG";storage;wipeingui;removable');
    lines.push('');
    return lines.join('\n');
  }

  function buildVendorSetupSh(productName) {
    return [
      'add_lunch_combo ' + productName + '-user',
      'add_lunch_combo ' + productName + '-userdebug',
      'add_lunch_combo ' + productName + '-eng',
      ''
    ].join('\n');
  }

  function generateTwrpTree(parsed, overrides) {
    const cls = parsed.classification;
    const codename = sanitizeToken(overrides && overrides.codename, parsed.identity.codename || 'device');
    const manufacturer = sanitizeToken(overrides && overrides.manufacturer, parsed.identity.manufacturer || 'oem');
    const model = String((overrides && overrides.model) || parsed.identity.model || (manufacturer.toUpperCase() + ' ' + codename.toUpperCase())).trim();
    const arch = (overrides && overrides.arch) || parsed.architecture.arch || 'arm64';

    const productPrefix = cls.era === 'MODERN' ? 'twrp' : 'omni';
    const productName = productPrefix + '_' + codename;
    const fstabDir = cls.era === 'MODERN' ? 'recovery/root/system/etc' : 'recovery/root/etc';

    const cfg = {
      codename: codename,
      manufacturer: manufacturer,
      model: model,
      arch: arch,
      productName: productName,
      treeRoot: 'device/' + manufacturer + '/' + codename
    };

    const files = [
      {
        path: 'Android.mk',
        tabLabel: 'Android.mk',
        kind: 'text',
        language: 'makefile',
        content: buildAndroidMk(codename)
      },
      {
        path: 'AndroidProducts.mk',
        tabLabel: 'AndroidProducts.mk',
        kind: 'text',
        language: 'makefile',
        content: buildAndroidProductsMk(productName)
      },
      {
        path: 'BoardConfig.mk',
        tabLabel: 'BoardConfig.mk',
        kind: 'text',
        language: 'makefile',
        content: buildBoardConfigMk(parsed, cfg)
      },
      {
        path: productName + '.mk',
        tabLabel: productName + '.mk',
        kind: 'text',
        language: 'makefile',
        content: buildProductMk(productName, codename, manufacturer, model, arch, cls)
      },
      {
        path: 'device.mk',
        tabLabel: 'device.mk',
        kind: 'text',
        language: 'makefile',
        content: buildDeviceMk(codename, manufacturer, cls)
      },
      {
        path: fstabDir + '/recovery.fstab',
        tabLabel: 'recovery.fstab',
        kind: 'text',
        language: 'fstab',
        content: buildRecoveryFstab(parsed, cls)
      },
      {
        path: fstabDir + '/twrp.flags',
        tabLabel: 'twrp.flags',
        kind: 'text',
        language: 'fstab',
        content: buildTwrpFlags(parsed, cls)
      },
      {
        path: 'vendorsetup.sh',
        tabLabel: 'vendorsetup.sh',
        kind: 'text',
        language: 'shell',
        content: buildVendorSetupSh(productName)
      }
    ];

    if (parsed.artifacts.kernelBytes && parsed.artifacts.kernelBytes.length > 0) {
      files.push({
        path: 'prebuilt/kernel',
        tabLabel: 'prebuilt/kernel',
        kind: 'binary',
        size: parsed.artifacts.kernelBytes.length,
        bytes: parsed.artifacts.kernelBytes,
        summary: 'Extracted binary kernel image (' + parsed.kernel.imageName + ' / ' + parsed.kernel.compression + ' / ' + B.formatBytes(parsed.artifacts.kernelBytes.length) + ')',
        content: B.formatHexDump(parsed.artifacts.kernelBytes, 512)
      });
    }

    if (parsed.artifacts.dtbBytes && parsed.artifacts.dtbBytes.length > 0) {
      files.push({
        path: 'prebuilt/dtb.img',
        tabLabel: 'prebuilt/dtb.img',
        kind: 'binary',
        size: parsed.artifacts.dtbBytes.length,
        bytes: parsed.artifacts.dtbBytes,
        summary: 'Extracted Flattened Device Tree blob (' + parsed.dtbs.length + ' FDT node(s) / ' + B.formatBytes(parsed.artifacts.dtbBytes.length) + ')',
        content: B.formatHexDump(parsed.artifacts.dtbBytes, 512)
      });
    }

    if (parsed.artifacts.dtboBytes && parsed.artifacts.dtboBytes.length > 0) {
      files.push({
        path: 'prebuilt/dtbo.img',
        tabLabel: 'prebuilt/dtbo.img',
        kind: 'binary',
        size: parsed.artifacts.dtboBytes.length,
        bytes: parsed.artifacts.dtboBytes,
        summary: 'Extracted Recovery DTBO image (' + B.formatBytes(parsed.artifacts.dtboBytes.length) + ')',
        content: B.formatHexDump(parsed.artifacts.dtboBytes, 512)
      });
    }

    if (parsed.artifacts.bootconfigBytes && parsed.artifacts.bootconfigBytes.length > 0) {
      files.push({
        path: 'prebuilt/bootconfig',
        tabLabel: 'prebuilt/bootconfig',
        kind: 'text',
        language: 'bootconfig',
        content: parsed.header.bootconfigText + '\n'
      });
    }

    return {
      config: cfg,
      zipFileName: 'twrp_device_' + manufacturer + '_' + codename + '.zip',
      files: files
    };
  }

  global.TWRPForge = global.TWRPForge || {};
  global.TWRPForge.Generator = {
    generateTwrpTree: generateTwrpTree,
    sanitizeToken: sanitizeToken
  };
})(window);
