import { test } from "vitest";
import assert from "node:assert/strict";
import {
  classifyAsset,
  detectSystem,
  formatSize,
  getInstallers,
  sha256,
} from "../../site/downloads.mjs";

const releaseUrl = (name) =>
  `https://github.com/monks-lab/dbe2/releases/download/v6.0.0/${name}`;
const asset = (name, extra = {}) => ({
  name,
  browser_download_url: releaseUrl(name),
  size: 200_000_000,
  ...extra,
});

const fixture = {
  assets: [
    asset("DBE2_6.0.0_x64-setup.exe"),
    asset("DBE2_6.0.0_x64_en-US.msi"),
    asset("DBE2_6.0.0_aarch64.dmg"),
    asset("DBE2_6.0.0_x64.dmg"),
    asset("DBE2_6.0.0_amd64.AppImage"),
    asset("DBE2_6.0.0_amd64.deb"),
    asset("DBE₂-6.0.0-1.x86_64.rpm"),
    asset("dbe2-6.0.0-1-x86_64.pkg.tar.zst"),
    asset("DBE2_6.0.0_android_arm64.apk"),
    asset("DBE2_aarch64.app.tar.gz"),
    asset("DBE2_6.0.0_x64-setup.exe", {
      browser_download_url: "https://example.com/bad.exe",
    }),
  ],
};

test("lists only the nine installable, trusted release assets in useful order", () => {
  const files = getInstallers(fixture);
  assert.equal(files.length, 9);
  assert.deepEqual(
    files.map((file) => file.kind),
    [
      "EXE installer",
      "MSI installer",
      "Apple Silicon",
      "Intel Mac",
      "AppImage",
      "DEB package",
      "RPM package",
      "Arch package",
      "APK",
    ],
  );
  assert.ok(
    files.every((file) =>
      file.url.startsWith(
        "https://github.com/monks-lab/dbe2/releases/download/",
      ),
    ),
  );
});

test("labels architecture correctly when ARM builds are released", () => {
  assert.equal(classifyAsset(asset("DBE2_7.0.0_arm64.deb")).arch, "arm64");
  assert.equal(
    classifyAsset(asset("DBE2_7.0.0_aarch64.dmg")).kind,
    "Apple Silicon",
  );
  assert.equal(classifyAsset(asset("DBE2_7.0.0_x64.dmg")).kind, "Intel Mac");
});

test("detects common desktop, mobile, and ARM platforms", () => {
  assert.deepEqual(
    detectSystem({ platform: "Win32", userAgent: "Windows NT 10.0" }),
    { id: "windows", arch: "x64" },
  );
  assert.deepEqual(
    detectSystem({ platform: "Linux aarch64", userAgent: "Linux" }),
    { id: "linux", arch: "arm64" },
  );
  assert.deepEqual(
    detectSystem({
      platform: "MacIntel",
      userAgent: "Macintosh",
      maxTouchPoints: 5,
    }),
    { id: "mobile", arch: null },
  );
  assert.equal(
    detectSystem({ platform: "MacIntel", userAgent: "Macintosh" }).id,
    "macos",
  );
  assert.deepEqual(
    detectSystem({ platform: "Linux armv81", userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7)" }),
    { id: "android", arch: null },
  );
  assert.equal(classifyAsset(asset("DBE2_7.0.0_android_arm64.apk")).system, "android");
});

test("formats size and accepts only GitHub SHA-256 digests", () => {
  assert.equal(formatSize(273_555_280), "274 MB");
  assert.equal(formatSize(null), "Size unavailable");
  assert.equal(sha256("sha256:" + "a".repeat(64)), "a".repeat(64));
  assert.equal(sha256("sha256:bad"), null);
});
