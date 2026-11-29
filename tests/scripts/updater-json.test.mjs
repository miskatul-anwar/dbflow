import { describe, expect, it } from 'vitest';
import { buildManifest, PLATFORMS } from '../../.github/scripts/updater-json.mjs';

// The asset names a release carries (as in v7.0.0, renamed), with the updater signatures beside them.
const names = [
  'DB2E-7.1.0-1.x86_64.rpm',
  'DB2E_7.1.0_aarch64.dmg',
  'DB2E_7.1.0_amd64.AppImage',
  'DB2E_7.1.0_amd64.AppImage.sig',
  'DB2E_7.1.0_amd64.deb',
  'DB2E_7.1.0_android_arm64.apk',
  'DB2E_7.1.0_x64-setup.exe',
  'DB2E_7.1.0_x64-setup.exe.sig',
  'DB2E_7.1.0_x64.dmg',
  'DB2E_7.1.0_x64_en-US.msi',
  'DB2E_7.1.0_x64_en-US.msi.sig',
  'DB2E_aarch64.app.tar.gz',
  'DB2E_aarch64.app.tar.gz.sig',
  'DB2E_x64.app.tar.gz',
  'DB2E_x64.app.tar.gz.sig',
];
const signatures = Object.fromEntries(names.filter(n => n.endsWith('.sig')).map(n => [n, `sig-of-${n}\n`]));
const date = new Date('2026-12-01T10:00:00Z');

describe('updater manifest (latest.json)', () => {
  it('points each platform at its signed updater file', () => {
    const m = buildManifest({ tag: 'v7.1.0', repo: 'monks-lab/db2e', names, signatures, date });
    expect(m.version).toBe('7.1.0');
    expect(m.pub_date).toBe('2026-12-01T10:00:00.000Z');
    expect(Object.keys(m.platforms).sort()).toEqual(Object.keys(PLATFORMS).sort());
    expect(m.platforms['windows-x86_64']).toEqual({
      signature: 'sig-of-DB2E_7.1.0_x64-setup.exe.sig',
      url: 'https://github.com/monks-lab/db2e/releases/download/v7.1.0/DB2E_7.1.0_x64-setup.exe',
    });
    expect(m.platforms['darwin-aarch64'].url).toMatch(/\/DB2E_aarch64\.app\.tar\.gz$/);
    expect(m.platforms['darwin-x86_64'].url).toMatch(/\/DB2E_x64\.app\.tar\.gz$/);
    expect(m.platforms['linux-x86_64'].url).toMatch(/\/DB2E_7\.1\.0_amd64\.AppImage$/);
  });

  it('refuses to build a partial manifest when a signature is missing', () => {
    const rest = Object.fromEntries(Object.entries(signatures).filter(([name]) => name !== 'DB2E_x64.app.tar.gz.sig'));
    expect(() => buildManifest({ tag: 'v7.1.0', repo: 'monks-lab/db2e', names, signatures: rest, date })).toThrow(/darwin-x86_64/);
  });

  it('refuses when a platform has no updater file at all', () => {
    const noLinux = names.filter(n => !n.includes('AppImage'));
    expect(() => buildManifest({ tag: 'v7.1.0', repo: 'monks-lab/db2e', names: noLinux, signatures, date })).toThrow(/linux-x86_64/);
  });
});
