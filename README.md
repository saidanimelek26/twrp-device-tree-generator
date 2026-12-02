# BOOTIMG.TWRP

Client-side Android `boot.img`, `recovery.img`, and `vendor_boot.img` binary analyzer and TWRP device tree generator built for static GitHub Pages deployment.

## Capabilities

- Parses `ANDROID!` boot/recovery headers (v0, v1, v2, v3, v4) and `VNDRBOOT` vendor boot headers (v3, v4) directly in browser memory via `FileReader`, `ArrayBuffer`, and `DataView`.
- Computes SHA-256 checksums via Web Crypto API and detects AVB v2 footers (`AVBf`).
- Bit-unpacks `os_version` into Android OS release (`A.B.C`) and security patch level (`YYYY-MM`).
- Scans dedicated DTB sections, recovery DTBOs, and kernel-appended payloads for Flattened Device Tree blobs (`0xD00DFEED`), extracting `model` and `compatible` strings.
- Decompresses GZIP, LZ4 Frame, and LZ4 Legacy payloads to inspect kernel banners, ELF architecture headers, ramdisk properties (`default.prop`, `prop.default`), and `recovery.fstab` files.
- Classifies Legacy Android (Android 7-9, Header v0-v1, Non-SAR / Legacy SAR) versus Modern Android (Android 10-15+, Header v2-v4, Dynamic Partitions `super`, GKI 2.0, `vendor_boot` split ramdisk, A/B slots) and generates tailored TWRP device trees with extracted prebuilt artifacts (`prebuilt/kernel`, `prebuilt/dtb.img`, `prebuilt/dtbo.img`).
- Exports complete `twrp_device_<manufacturer>_<codename>.zip` archives completely offline.

## GitHub Pages Deployment

1. Push this directory to a GitHub repository on the `main` branch.
2. Open **Settings -> Pages** and set **Source** to **GitHub Actions** (uses `.github/workflows/pages.yml`) or **Deploy from a branch (`main` / `/root`)**.
