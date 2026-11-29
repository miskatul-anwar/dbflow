#!/usr/bin/env node
/**
 * Builds the in-app updater's manifest (latest.json) once, from the signed files already on the draft release, and
 * prints it. The four desktop jobs run in parallel, so letting each of them edit one shared latest.json would race;
 * the publish job runs this after all of them instead.
 *
 *   node updater-json.mjs > latest.json       (needs GH_TOKEN, GITHUB_REPOSITORY, TAG, RELEASE_ID)
 *
 * Which file each platform updates from (Tauri 2 updater artifacts, each with a `.sig` beside it):
 *   windows-x86_64  the NSIS installer (`…_x64-setup.exe`)
 *   darwin-aarch64  `…_aarch64.app.tar.gz`
 *   darwin-x86_64   `…_x64.app.tar.gz`
 *   linux-x86_64    the AppImage (`…_amd64.AppImage`); .deb/.rpm installs update through the download page
 */
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const PLATFORMS = {
  'windows-x86_64': /_x64-setup\.exe$/,
  'darwin-aarch64': /_aarch64\.app\.tar\.gz$/,
  'darwin-x86_64': /_x64\.app\.tar\.gz$/,
  'linux-x86_64': /_amd64\.AppImage$/,
};

/**
 * The manifest for `tag` from the release's asset names and the signatures read for them.
 * Throws when a platform's file or its signature is missing, so a release never ships a partial manifest.
 */
export function buildManifest({ tag, repo, names, signatures, notes = '', date = new Date() }) {
  const platforms = {};
  const missing = [];
  for (const [platform, pattern] of Object.entries(PLATFORMS)) {
    const file = names.find(n => pattern.test(n));
    const signature = file ? signatures[`${file}.sig`] : undefined;
    if (!file || !signature) {
      missing.push(`${platform} (${file ? `${file}.sig` : pattern})`);
      continue;
    }
    platforms[platform] = {
      signature: signature.trim(),
      url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(file)}`,
    };
  }
  if (missing.length) throw new Error(`No signed updater file for: ${missing.join(', ')}`);
  return { version: tag.replace(/^v/, ''), notes, pub_date: date.toISOString(), platforms };
}

function gh(args, options = {}) {
  return execFileSync('gh', ['api', ...args], { encoding: 'utf8', ...options });
}

function main() {
  const { GITHUB_REPOSITORY: repo, TAG: tag, RELEASE_ID: id } = process.env;
  if (!repo || !tag || !id) throw new Error('GITHUB_REPOSITORY, TAG and RELEASE_ID are required');
  const assets = gh([`repos/${repo}/releases/${id}/assets`, '--paginate', '--jq', '.[] | {id, name}'])
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line));
  const signatures = {};
  for (const a of assets.filter(a => a.name.endsWith('.sig'))) {
    // By asset id: a draft release has no tag yet, so its download URLs do not work.
    signatures[a.name] = gh([`repos/${repo}/releases/assets/${a.id}`, '-H', 'Accept: application/octet-stream']);
  }
  const manifest = buildManifest({
    tag,
    repo,
    names: assets.map(a => a.name),
    signatures,
    notes: `See https://github.com/${repo}/releases/tag/${tag}`,
  });
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
}
