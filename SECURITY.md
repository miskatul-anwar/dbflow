# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| latest release | ✅ |
| older releases | ❌ (please update) |

## Reporting a vulnerability

We take security seriously. If you discover a vulnerability in DBE<sub>2</sub>, please
**do not open a public GitHub issue**.

Instead, report it privately via
[GitHub private vulnerability reporting](https://github.com/monks-lab/dbe2/security/advisories/new)
or email **miskatul.anwar.csecu@gmail.com** with:

1. A description of the vulnerability and its impact
2. Step-by-step reproduction instructions or a PoC
3. Affected version(s) and platform(s)
4. Any suggested mitigation

You will receive an acknowledgment within **72 hours**. We aim to triage within a
week and will keep you informed throughout the fix and disclosure process.
Credit is given to reporters unless anonymity is requested.

## Scope notes

DBE<sub>2</sub> processes files entirely locally. Areas of particular interest:

- The Tauri IPC surface (`src-tauri/src/*.rs` commands) — input validation on file contents passed from the WebView
- Workflow state import/export (`*.json` files loaded into the app)
- CSP and capability configuration in `src-tauri/tauri.conf.json`

## Known design boundaries

- The app makes no network requests; all analysis runs on the local machine.
- CSV parsing is bound-checked, but extremely large/malformed files can exhaust memory; the app is designed for typical tabular datasets rather than adversarial inputs.
