import { useCallback, useEffect, useRef, useState } from 'react';
import { inTauri } from '../utils/platform';

/** Write plain text using `tauri-plugin-clipboard-manager` inside Tauri, or the Web Clipboard API in browsers. */
async function writeClipboardText(text: string): Promise<void> {
  if (inTauri()) {
    try {
      const { writeText } = await import('@tauri-apps/plugin-clipboard-manager');
      await writeText(text);
      return;
    } catch {
      /* fall back to navigator.clipboard (e.g. mocked tests without plugin IPC) */
    }
  }
  await navigator.clipboard.writeText(text);
}

/** Write RGBA/PNG image bytes to the native clipboard (desktop Tauri only). */
async function writeClipboardImage(bytes: Uint8Array): Promise<void> {
  if (inTauri()) {
    const { writeImage } = await import('@tauri-apps/plugin-clipboard-manager');
    await writeImage(bytes);
    return;
  }
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([copy], { type: 'image/png' }) })]);
    return;
  }
  throw new Error('Image clipboard is unavailable');
}

/** Copy text (or image bytes) to the clipboard and report `copied` for a moment, so buttons can confirm it. Never throws. */
export function useCopy(resetMs = 1600) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const flash = useCallback(() => {
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), resetMs);
  }, [resetMs]);

  const copy = useCallback(
    async (text: string) => {
      try {
        await writeClipboardText(text);
        flash();
      } catch {
        setCopied(false); // clipboard blocked: nothing to confirm
      }
    },
    [flash],
  );

  const copyImage = useCallback(
    async (bytes: Uint8Array) => {
      try {
        await writeClipboardImage(bytes);
        flash();
      } catch {
        setCopied(false);
      }
    },
    [flash],
  );

  return { copied, copy, copyImage };
}
