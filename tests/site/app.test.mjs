import { test, vi } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout } from "node:timers";
import { URL } from "node:url";
import { JSDOM } from "jsdom";

const read = (page) =>
  readFileSync(new URL(`../../site/${page}`, import.meta.url), "utf8");
const url = (name) =>
  `https://github.com/monks-lab/dbe2/releases/download/v6.0.0/${name}`;
const release = {
  tag_name: "v6.0.0",
  html_url: "https://github.com/monks-lab/dbe2/releases/tag/v6.0.0",
  published_at: "2026-11-14T12:00:00Z",
  assets: [
    "DBE2_6.0.0_x64-setup.exe",
    "DBE2_6.0.0_aarch64.dmg",
    "DBE2_6.0.0_x64.dmg",
    "DBE2_6.0.0_amd64.AppImage",
    "DBE2_6.0.0_amd64.deb",
  ].map((name) => ({
    name,
    browser_download_url: url(name),
    size: 200_000_000,
    digest: `sha256:${"a".repeat(64)}`,
  })),
};

async function mount(page, platform, responder) {
  const dom = new JSDOM(read(page), { url: `https://example.test/${page}` });
  Object.defineProperty(dom.window.navigator, "platform", {
    configurable: true,
    value: platform,
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: dom.window.navigator,
  });
  globalThis.document = dom.window.document;
  globalThis.window = dom.window;
  globalThis.location = dom.window.location;
  globalThis.fetch =
    typeof responder === "function" ? responder : async () => responder;
  vi.resetModules();
  await import("../../site/app.js");
  await new Promise((resolve) => setTimeout(resolve, 10));
  return dom;
}

const ok = { ok: true, json: async () => release };

test("home recommends the installer for the visitor's system", async () => {
  const dom = await mount("index.html", "Win32", ok);
  const document = dom.window.document;
  assert.equal(document.querySelector("#release-version").textContent, "6.0.0");
  const rows = document.querySelectorAll("#quick-download .installer-card");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].querySelector("a").href, url("DBE2_6.0.0_x64-setup.exe"));
  assert.match(document.querySelector("#quick-download").textContent, /For Windows/);
  const links = [...document.querySelectorAll("#quick-download a")].map((a) => a.href);
  assert.ok(links.some((href) => href.endsWith("download.html#windows")));
  assert.ok(links.some((href) => href.endsWith("install/windows.html")));
  dom.window.close();
});

test("download page groups every system, the visitor's first, and lists all files", async () => {
  const dom = await mount("download.html", "MacIntel", ok);
  const document = dom.window.document;
  const groups = [...document.querySelectorAll("#download-groups .os-group")];
  assert.deepEqual(
    groups.map((group) => group.id),
    ["macos", "windows", "linux", "android"],
  );
  assert.equal(groups[0].querySelectorAll(".installer-card").length, 2);
  assert.equal(groups[0].querySelectorAll(".is-primary").length, 1);
  assert.equal(groups[1].querySelectorAll(".is-primary").length, 0);
  assert.match(groups[3].textContent, /No installer for this system/);
  assert.equal(document.querySelectorAll("#all-files tr").length, 5);
  // Each cell names its column, for the stacked (phone) layout.
  assert.deepEqual(
    [...document.querySelector("#all-files tr").children].map((td) => td.dataset.label),
    ["System", "Format", "File", "Size", "SHA-256"],
  );
  dom.window.close();
});

test("an install guide lists that system's installers whatever the visitor runs", async () => {
  const dom = await mount("install/linux.html", "Win32", ok);
  const document = dom.window.document;
  const target = document.querySelector("#os-installers");
  assert.equal(target.dataset.system, "linux");
  assert.deepEqual(
    [...target.querySelectorAll(".installer-card a")].map((a) => a.href),
    [url("DBE2_6.0.0_amd64.AppImage"), url("DBE2_6.0.0_amd64.deb")],
  );
  assert.equal(document.querySelectorAll(".install-cmd .cmd-copy").length, 4);
  assert.equal(
    document.querySelector('.topbar-nav [aria-current="page"]').textContent,
    "Install",
  );
  dom.window.close();
});

test("provides the GitHub fallback on API failure", async () => {
  const dom = await mount("download.html", "Win32", { ok: false, status: 403 });
  const document = dom.window.document;
  assert.match(
    document.querySelector("#loading-state").textContent,
    /limiting release lookups/,
  );
  assert.equal(
    document.querySelector("#release-link").href,
    "https://github.com/monks-lab/dbe2/releases/latest",
  );
  assert.match(
    document.querySelector("#all-files").textContent,
    /Could not load release files/,
  );
  dom.window.close();
});

test("toggles between light and dark themes and persists the choice", async () => {
  const dom = await mount("index.html", "Win32", ok);
  const document = dom.window.document;
  const toggle = document.querySelector("#theme-toggle");
  const meta = document.querySelector('meta[name="theme-color"]');

  assert.equal(document.documentElement.dataset.theme, "light");
  assert.equal(toggle.getAttribute("aria-pressed"), "false");
  assert.equal(meta.getAttribute("content"), "#fafafa");

  toggle.click();
  assert.equal(document.documentElement.dataset.theme, "dark");
  assert.equal(toggle.getAttribute("aria-pressed"), "true");
  assert.equal(meta.getAttribute("content"), "#09090b");
  assert.equal(dom.window.localStorage.getItem("dbe2.theme"), "dark");

  toggle.click();
  assert.equal(document.documentElement.dataset.theme, "light");
  assert.equal(dom.window.localStorage.getItem("dbe2.theme"), "light");
  dom.window.close();
});

test("falls back to static release.json on GitHub 403 and renders PNG OS logos", async () => {
  const dom = await mount("download.html", "Linux x86_64", async (reqUrl) => {
    if (String(reqUrl).includes("api.github.com")) return { ok: false, status: 403 };
    if (String(reqUrl).includes("release.json")) return ok;
    return { ok: false, status: 404 };
  });
  const document = dom.window.document;
  assert.equal(document.querySelector("#release-version").textContent, "6.0.0");
  const logos = [...document.querySelectorAll(".os-group-head img.system-logo")].map(
    (img) => img.getAttribute("src").replace(/^.*\/site\//, ""),
  );
  assert.deepEqual(logos, [
    "assets/os/linux.png",
    "assets/os/windows.png",
    "assets/os/macos.png",
    "assets/os/android.png",
  ]);
  dom.window.close();
});

test("every page links to the others with the same nav", () => {
  for (const page of [
    "index.html",
    "download.html",
    "install/index.html",
    "install/windows.html",
    "install/macos.html",
    "install/linux.html",
    "install/android.html",
  ]) {
    const document = new JSDOM(read(page)).window.document;
    const nav = [...document.querySelectorAll(".topbar-nav a")].map((a) =>
      a.textContent.trim(),
    );
    assert.deepEqual(nav, ["Home", "Download", "Install"], page);
    assert.equal(document.querySelectorAll('.topbar-nav [aria-current="page"]').length, 1, page);
  }
});
