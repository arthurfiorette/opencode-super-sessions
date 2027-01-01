import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

export { refUrl } from './refs/look.js';

/**
 * The normalized `href` of an http(s) URL without its user name and password, or undefined for
 * anything else. Normalizing percent-encodes control characters, so the result is safe to hand
 * to a terminal.
 */
export function webUrl(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
  parsed.username = '';
  parsed.password = '';
  return parsed.href;
}

/**
 * Whether links go to the OS opener rather than the clipboard. In a remote session (`remote`)
 * the opener runs on the remote machine, so it is tried only with a display (`DISPLAY` or
 * `WAYLAND_DISPLAY`) or, where the opener is xdg-open, a `BROWSER` helper it would run, such as
 * one that forwards the URL to the machine the terminal is on. xdg-open skips a `BROWSER` entry
 * naming itself, so only an entry with another command counts, judged by its first word.
 */
export function canOpenBrowser(
  remote: boolean,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!remote || env.DISPLAY || env.WAYLAND_DISPLAY) return true;
  if (opener(platform) !== 'xdg-open') return false;
  return (env.BROWSER ?? '').split(':').some((entry) => {
    const command = entry.trim().split(/\s+/)[0] ?? '';
    return command !== '' && path.posix.basename(command) !== 'xdg-open';
  });
}

/**
 * Opens a web URL with the OS opener. No shell is involved, and only http(s) URLs are passed,
 * so a crafted ref URL cannot run a command.
 */
export function openUrl(url: string): boolean {
  const href = webUrl(url);
  if (href === undefined) return false;
  try {
    // The home directory, never the TUI's project directory: Windows looks a command up in the
    // working directory first, where the agent can write.
    const child = spawn(opener(), [href], {
      cwd: homedir(),
      detached: true,
      stdio: 'ignore'
    });
    child.on('error', () => {});
    child.unref();
    return child.pid !== undefined;
  } catch {
    return false;
  }
}

/**
 * The OS URL opener. On Windows, `start` is a cmd.exe builtin and would need a shell, so
 * explorer.exe opens the URL, by absolute path so no other `explorer.exe` on PATH can stand in.
 */
function opener(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'darwin') return 'open';
  if (platform !== 'win32') return 'xdg-open';
  return path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe');
}
