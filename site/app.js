// One script for every page. Each page carries only the containers it needs;
// the renderers below fill whichever of them are present.
import {
  RELEASE_API_URL,
  RELEASES_URL,
  SYSTEMS,
  detectSystem,
  formatSize,
  getInstallers,
  sha256,
} from "./downloads.mjs";

const $ = (id) => document.getElementById(id);
const THEME_KEY = "dbe2.theme";
const RELEASE_CACHE_KEY = "dbe2.latestRelease";
const RELEASE_CACHE_TTL_MS = 10 * 60 * 1000;
// Resolved against this script, so pages in subfolders (install/) find it too.
const SITE_ROOT = new URL("./", import.meta.url);
const STATIC_RELEASE_URL = new URL("release.json", SITE_ROOT);
const detected = detectSystem(navigator);
const preferredSystem = SYSTEMS.some((item) => item.id === detected.id)
  ? detected.id
  : "windows";
const state = { installers: [] };

const siteUrl = (path) => new URL(path, SITE_ROOT).href;
const systemName = (id) => SYSTEMS.find((item) => item.id === id)?.name || id;

function readStoredTheme() {
  try {
    const value = window.localStorage?.getItem(THEME_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function getSystemTheme() {
  try {
    return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}

function resolveTheme() {
  return readStoredTheme() ?? getSystemTheme();
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme === "dark" ? "#09090b" : "#fafafa");
  }
  const toggle = $("theme-toggle");
  if (!toggle) return;
  const isDark = theme === "dark";
  const next = isDark ? "light" : "dark";
  toggle.setAttribute("aria-pressed", String(isDark));
  toggle.setAttribute("aria-label", `Switch to ${next} mode`);
  toggle.setAttribute("title", `Switch to ${next} mode`);
  const label = toggle.querySelector(".theme-toggle-label");
  if (label) label.textContent = isDark ? "Light" : "Dark";
}

function initTheme() {
  applyTheme(resolveTheme());
  const toggle = $("theme-toggle");
  if (toggle) {
    toggle.addEventListener("click", () => {
      const current =
        document.documentElement.dataset.theme === "dark" ? "dark" : "light";
      const next = current === "dark" ? "light" : "dark";
      try {
        window.localStorage?.setItem(THEME_KEY, next);
      } catch {
        /* session-only fallback */
      }
      applyTheme(next);
    });
  }
  try {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    mq?.addEventListener?.("change", () => {
      if (readStoredTheme() === null) {
        applyTheme(getSystemTheme());
      }
    });
  } catch {
    /* ignore */
  }
}

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content != null) element.textContent = content;
  return element;
}

function systemLogo(systemId) {
  const img = document.createElement("img");
  img.className = "system-logo";
  img.src = siteUrl(`assets/os/${systemId}.png`);
  img.width = 16;
  img.height = 16;
  img.alt = "";
  img.setAttribute("aria-hidden", "true");
  return img;
}

const DOWNLOAD_ICON =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="m6 11 6 6 6-6"/><path d="M5 20h14"/></svg>';

function installerRow(installer, primary) {
  const card = node("article", `installer-card${primary ? " is-primary" : ""}`);
  const info = node("div", "installer-info");
  if (primary) info.append(node("span", "installer-pick", "Recommended"));
  const headingRow = node("div", "installer-heading");
  headingRow.append(node("h3", "", installer.kind));
  const ext = installer.name.match(
    /\.(pkg\.tar\.zst|AppImage|deb|rpm|exe|msi|dmg|apk)$/i,
  );
  if (ext) headingRow.append(node("span", "installer-ext", ext[0]));
  info.append(headingRow, node("p", "installer-meta", installer.detail));
  const specs = node("span", "installer-specs");
  specs.append(
    node("span", "", installer.arch === "arm64" ? "arm64" : "x64"),
    node("span", "", formatSize(installer.bytes)),
  );
  const action = node("a", `download-button${primary ? "" : " secondary"}`);
  action.href = installer.url;
  action.setAttribute(
    "aria-label",
    `Download ${installer.kind} for ${systemName(installer.system)}`,
  );
  action.innerHTML = DOWNLOAD_ICON;
  if (primary) action.append(node("span", "", "Download"));
  card.append(info, specs, action);
  return card;
}

// Rows for one system. The first is recommended, unless this visitor's device
// is ARM and the system only has x64 builds.
function installerList(system, { recommend = true } = {}) {
  const fragment = document.createDocumentFragment();
  const current = state.installers.filter((item) => item.system === system);
  if (!current.length) {
    fragment.append(
      node(
        "p",
        "empty-state",
        "No installer for this system is available in this release. Check the GitHub release for updates.",
      ),
    );
    return fragment;
  }
  const armMismatch =
    detected.id === system &&
    detected.arch === "arm64" &&
    !current.some((item) => item.arch === "arm64");
  if (armMismatch) {
    fragment.append(
      node(
        "p",
        "compatibility-note",
        "Your device appears to use ARM. The available installers for this system are x64 and may not run on it.",
      ),
    );
  }
  const list = node("div", "installer-grid");
  current.forEach((installer, index) => {
    list.append(installerRow(installer, recommend && index === 0 && !armMismatch));
  });
  fragment.append(list);
  return fragment;
}

function link(className, text, href) {
  const anchor = node("a", className, text);
  anchor.href = href;
  return anchor;
}

// Home: the recommended installer for this visitor, with ways onward.
function renderQuick(target) {
  const header = node("div", "quick-system");
  header.append(
    systemLogo(preferredSystem),
    node("span", "", `For ${systemName(preferredSystem)}`),
  );
  const first = state.installers.find((item) => item.system === preferredSystem);
  const body = node("div", "quick-body");
  if (first) {
    const list = node("div", "installer-grid");
    list.append(installerRow(first, true));
    body.append(list);
  } else {
    body.append(installerList(preferredSystem));
  }
  const onward = node("div", "quick-links");
  onward.append(
    link("arrow-link", `All ${systemName(preferredSystem)} installers`, siteUrl(`download.html#${preferredSystem}`)),
    link("arrow-link", "Install guide", siteUrl(`install/${preferredSystem}.html`)),
  );
  const others = node("p", "quick-others");
  others.append("Other systems: ");
  SYSTEMS.filter((item) => item.id !== preferredSystem).forEach((item, i, rest) => {
    others.append(link("", item.name, siteUrl(`download.html#${item.id}`)));
    if (i < rest.length - 1) others.append(" · ");
  });
  target.replaceChildren(header, body, onward, others);
}

// Download page: every system, the visitor's first.
function renderGroups(target) {
  target.replaceChildren();
  const order = [
    ...SYSTEMS.filter((item) => item.id === preferredSystem),
    ...SYSTEMS.filter((item) => item.id !== preferredSystem),
  ];
  for (const system of order) {
    const group = node("section", "os-group");
    group.id = system.id;
    const head = node("header", "os-group-head");
    const title = node("h2", "");
    title.append(systemLogo(system.id), node("span", "", system.name));
    head.append(title);
    if (system.id === preferredSystem) head.append(node("span", "os-mine", "your system"));
    head.append(link("arrow-link", "Install guide", siteUrl(`install/${system.id}.html`)));
    group.append(head, installerList(system.id, { recommend: system.id === preferredSystem }));
    target.append(group);
  }
}

const FILE_COLUMNS = ["System", "Format", "File", "Size", "SHA-256"];

function renderAllFiles() {
  const target = $("all-files");
  target.replaceChildren();
  for (const installer of state.installers) {
    const row = node("tr");
    const platform =
      SYSTEMS.find((item) => item.id === installer.system)?.name ||
      installer.system;
    const systemCell = node("td");
    const systemWrap = node("span", "table-system");
    systemWrap.append(systemLogo(installer.system), node("span", "", platform));
    systemCell.append(systemWrap);
    row.append(
      systemCell,
      node(
        "td",
        "",
        `${installer.kind} · ${installer.arch === "arm64" ? "ARM64" : "x64"}`,
      ),
    );
    const fileCell = node("td");
    const fileLink = node("a", "", installer.name);
    fileLink.href = installer.url;
    fileCell.append(fileLink);
    row.append(fileCell, node("td", "", formatSize(installer.bytes)));
    const hashCell = node("td", "hash-cell");
    const hash = sha256(installer.digest);
    if (hash) {
      hashCell.append(node("code", "", hash));
      const copy = node("button", "copy-button", "Copy");
      copy.type = "button";
      copy.setAttribute("aria-label", `Copy SHA-256 for ${installer.name}`);
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(hash);
          copy.textContent = "Copied";
          window.setTimeout(() => {
            copy.textContent = "Copy";
          }, 1800);
        } catch {
          copy.textContent = "Unavailable";
        }
      });
      hashCell.append(copy);
    } else hashCell.textContent = "Not provided";
    row.append(hashCell);
    // Column names for the stacked (phone) layout, where the table header is hidden.
    [...row.children].forEach((cell, i) => {
      cell.dataset.label = FILE_COLUMNS[i];
    });
    target.append(row);
  }
}

function renderRelease(release) {
  state.installers = getInstallers(release);
  if (!state.installers.length)
    throw new Error("No installers in latest release");
  const version = String(release.tag_name || "latest").replace(/^v/, "");
  const versionEl = $("release-version");
  if (versionEl) {
    versionEl.textContent = version;
    versionEl.classList.add("is-version");
  }
  if ($("release-tag")) $("release-tag").hidden = false;
  const date = release.published_at ? new Date(release.published_at) : null;
  if ($("release-date"))
    $("release-date").textContent =
      date && !Number.isNaN(date.valueOf())
        ? `Published ${new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(date)}`
        : "Published on GitHub";
  if ($("release-link"))
    $("release-link").href = release.html_url?.startsWith(`${RELEASES_URL}/tag/`)
      ? release.html_url
      : `${RELEASES_URL}/latest`;
  if ($("release-content")) $("release-content").hidden = false;
  if ($("loading-state")) $("loading-state").hidden = true;

  if ($("quick-download")) renderQuick($("quick-download"));
  if ($("download-groups")) {
    renderGroups($("download-groups"));
    // The groups did not exist when the browser first tried the #fragment.
    const target = location.hash && document.getElementById(location.hash.slice(1));
    target?.scrollIntoView?.();
  }
  const osTarget = $("os-installers");
  if (osTarget) osTarget.replaceChildren(installerList(osTarget.dataset.system));
  if ($("all-files")) renderAllFiles();
}

function renderFailure(error) {
  const versionEl = $("release-version");
  if (versionEl) {
    versionEl.textContent = "Download on GitHub";
    versionEl.classList.remove("is-version");
  }
  if ($("release-tag")) $("release-tag").hidden = true;
  if ($("release-date")) $("release-date").textContent = "";
  const files = $("all-files");
  if (files) {
    files.replaceChildren(node("tr"));
    const cell = node(
      "td",
      "",
      "Could not load release files. Use the GitHub release link above.",
    );
    cell.colSpan = 5;
    files.firstChild.append(cell);
  }
  if ($("release-content")) $("release-content").hidden = true;
  const loading = $("loading-state");
  if (loading) {
    loading.hidden = false;
    loading.textContent =
      error?.message === "403"
        ? "GitHub is limiting release lookups right now. Open the latest release on GitHub to download."
        : "The latest release could not be loaded. Open it on GitHub to download.";
  }
}

function readCachedRelease() {
  try {
    const raw = window.localStorage?.getItem(RELEASE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.data) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedRelease(data) {
  try {
    window.localStorage?.setItem(
      RELEASE_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), data }),
    );
  } catch {
    /* ignore quota/storage errors */
  }
}

async function fetchJson(url, headers, signal) {
  const response = await fetch(url, { headers, signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

async function loadRelease(forceRefresh = false) {
  const cached = readCachedRelease();
  if (!forceRefresh && cached && Date.now() - cached.savedAt < RELEASE_CACHE_TTL_MS) {
    try {
      renderRelease(cached.data);
      return;
    } catch {
      /* fall through to network fetch */
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10000);
  let primaryError = null;
  try {
    const live = await fetchJson(
      RELEASE_API_URL,
      { Accept: "application/vnd.github+json" },
      controller.signal,
    );
    writeCachedRelease(live);
    renderRelease(live);
    return;
  } catch (error) {
    primaryError = error;
  }

  // Fallback to same-origin static snapshot generated by pages.yml (immune to GitHub IP rate limits).
  try {
    const snapshot = await fetchJson(STATIC_RELEASE_URL.href, {}, controller.signal);
    writeCachedRelease(snapshot);
    renderRelease(snapshot);
    return;
  } catch {
    /* try stale cache next */
  } finally {
    window.clearTimeout(timeout);
  }

  if (cached?.data) {
    try {
      renderRelease(cached.data);
      return;
    } catch {
      /* fall through */
    }
  }
  renderFailure(primaryError);
}

function initCommandCopy() {
  document.querySelectorAll(".install-cmd").forEach((block) => {
    const code = block.querySelector("code");
    if (!code) return;
    const copy = node("button", "cmd-copy", "copy");
    copy.type = "button";
    copy.setAttribute("aria-label", `Copy command: ${code.textContent}`);
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code.textContent);
        copy.textContent = "copied";
        copy.classList.add("is-done");
        window.setTimeout(() => {
          copy.textContent = "copy";
          copy.classList.remove("is-done");
        }, 1600);
      } catch {
        copy.textContent = "n/a";
      }
    });
    block.append(copy);
  });
}

initTheme();
initCommandCopy();
$("refresh-release")?.addEventListener("click", async () => {
  const button = $("refresh-release");
  button.classList.add("is-loading");
  button.disabled = true;
  try {
    await loadRelease(true);
  } finally {
    button.classList.remove("is-loading");
    button.disabled = false;
  }
});
if ($("loading-state")) loadRelease();
