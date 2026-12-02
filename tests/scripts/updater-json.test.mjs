import { describe, expect, it } from 'vitest';
import { buildManifest, PLATFORMS } from '../../.github/scripts/updater-json.mjs';

// The asset names a release carries (as in v7.0.0, renamed), with the updater signatures beside them.
const names = [
  'DBE₂-7.1.0-1.x86_64.rpm',
  'DBE2_7.1.0_aarch64.dmg',
  'DBE2_7.1.0_amd64.AppImage',
  'DBE2_7.1.0_amd64.AppImage.sig',
  'DBE2_7.1.0_amd64.deb',
  'DBE2_7.1.0_android_arm64.apk',
  'DBE2_7.1.0_x64-setup.exe',
  'DBE2_7.1.0_x64-setup.exe.sig',
  'DBE2_7.1.0_x64.dmg',
  'DBE2_7.1.0_x64_en-US.msi',
  'DBE2_7.1.0_x64_en-US.msi.sig',
  'DBE2_aarch64.app.tar.gz',
  'DBE2_aarch64.app.tar.gz.sig',
  'DBE2_x64.app.tar.gz',
  'DBE2_x64.app.tar.gz.sig',
];
const signatures = Object.fromEntries(names.filter(n => n.endsWith('.sig')).map(n => [n, `sig-of-${n}\n`]));
const date = new Date('2026-12-01T10:00:00Z');

describe('updater manifest (latest.json)', () => {
  it('points each platform at its signed updater file', () => {
    const m = buildManifest({ tag: 'v7.1.0', repo: 'monks-lab/dbe2', names, signatures, date });
    expect(m.version).toBe('7.1.0');
    expect(m.pub_date).toBe('2026-12-01T10:00:00.000Z');
    expect(Object.keys(m.platforms).sort()).toEqual(Object.keys(PLATFORMS).sort());
    expect(m.platforms['windows-x86_64']).toEqual({
      signature: 'sig-of-DBE2_7.1.0_x64-setup.exe.sig',
      url: 'https://github.com/monks-lab/dbe2/releases/download/v7.1.0/DBE2_7.1.0_x64-setup.exe',
    });
    expect(m.platforms['darwin-aarch64'].url).toMatch(/\/DBE2_aarch64\.app\.tar\.gz$/);
    expect(m.platforms['darwin-x86_64'].url).toMatch(/\/DBE2_x64\.app\.tar\.gz$/);
    expect(m.platforms['linux-x86_64'].url).toMatch(/\/DBE2_7\.1\.0_amd64\.AppImage$/);
  });

  it('refuses to build a partial manifest when a signature is missing', () => {
    const rest = Object.fromEntries(Object.entries(signatures).filter(([name]) => name !== 'DBE2_x64.app.tar.gz.sig'));
    expect(() => buildManifest({ tag: 'v7.1.0', repo: 'monks-lab/dbe2', names, signatures: rest, date })).toThrow(/darwin-x86_64/);
  });

  it('refuses when a platform has no updater file at all', () => {
    const noLinux = names.filter(n => !n.includes('AppImage'));
    expect(() => buildManifest({ tag: 'v7.1.0', repo: 'monks-lab/dbe2', names: noLinux, signatures, date })).toThrow(/linux-x86_64/);
  });
});
