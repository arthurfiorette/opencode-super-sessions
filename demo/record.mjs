// Records the README's Desktop video: the real app on the demo data, drawn without a window,
// replaying demo/desktop-tour.json. Writes demo/.recording/desktop.mp4 and desktop.gif.
//
// Usage: node demo/record.mjs      (after `pnpm build`, with ffmpeg on PATH)
// OPENCODE_BIN and OPENCODE_DESKTOP_BIN name the binaries, as for demo/start.mjs.

import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const demo = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(demo, '.recording');
const take = path.join(out, 'take.mp4');

/** The window in points, the room around it, and the pixels per point of the recording. */
const WINDOW = { width: 1280, height: 800, radius: 12 };
const MARGIN = 32;
const SCALE = 2;
/** Lighter than the window, whose edge would vanish while a dialog dims it. */
const BACKDROP = [0x3a, 0x41, 0x4b];
/**
 * The traffic lights, which macOS draws and a run without a window lacks: the place and size the
 * app's `--chrome` flag prints, and the pitch between them (`windowControls` in src/host/gui.ts).
 */
const LIGHTS = { x: 14, y: 15, size: 14, pitch: 23 };
const LIGHT_COLORS = [
  [0xff, 0x5f, 0x57],
  [0xfe, 0xbc, 0x2e],
  [0x28, 0xc8, 0x40]
];

/** Runs a command, handing it `input`, and stops the recording when it fails. */
function run(command, args, input) {
  const result = spawnSync(command, args, {
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'inherit', 'inherit']
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
}

/**
 * The picture laid over the take, as RGBA: the backdrop with a rounded hole for the window, and
 * the traffic lights over its corner.
 */
function frame(width, height) {
  const pixels = Buffer.alloc(width * height * 4);
  const lights = LIGHT_COLORS.map((color, index) => ({
    color,
    x: MARGIN + LIGHTS.x + LIGHTS.size / 2 + index * LIGHTS.pitch,
    y: MARGIN + LIGHTS.y + LIGHTS.size / 2
  }));
  /** How much of a pixel lies outside an edge `distance` points away, for smooth edges. */
  const outside = (distance) => Math.min(1, Math.max(0, distance * SCALE + 0.5));
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const x = (column + 0.5) / SCALE;
      const y = (row + 0.5) / SCALE;
      const dx = Math.abs(x - MARGIN - WINDOW.width / 2) - WINDOW.width / 2 + WINDOW.radius;
      const dy = Math.abs(y - MARGIN - WINDOW.height / 2) - WINDOW.height / 2 + WINDOW.radius;
      const edge =
        Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) +
        Math.min(Math.max(dx, dy), 0) -
        WINDOW.radius;
      let color = BACKDROP;
      let alpha = outside(edge);
      for (const light of lights) {
        const cover = 1 - outside(Math.hypot(x - light.x, y - light.y) - LIGHTS.size / 2);
        if (cover > 0) {
          color = light.color;
          alpha = cover;
        }
      }
      pixels.set([...color, Math.round(alpha * 255)], (row * width + column) * 4);
    }
  }
  return pixels;
}

mkdirSync(out, { recursive: true });

// `--realtime` paces the frames to the clock: without it the app draws them as fast as it can and
// the server's answers, such as a message search, arrive after the tour moved on.
run(process.execPath, [
  path.join(demo, 'start.mjs'),
  '--desktop',
  '--session',
  'ses_demo_checkout_summary',
  '--size',
  `${WINDOW.width}x${WINDOW.height}`,
  '--scale',
  String(SCALE),
  '--theme',
  'dark',
  '--color-theme',
  'opencode-super-sessions:gruvbox-glass',
  '--script',
  path.join(demo, 'desktop-tour.json'),
  '--realtime',
  '--keys',
  'bottom-right',
  '--start',
  'mark:begin',
  '--duration',
  'auto',
  '--fps',
  '30',
  '--crf',
  '12',
  '--video',
  take
]);

const width = (WINDOW.width + 2 * MARGIN) * SCALE;
const height = (WINDOW.height + 2 * MARGIN) * SCALE;
const inset = MARGIN * SCALE;
const video = path.join(out, 'desktop.mp4');
run(
  'ffmpeg',
  [
    ...['-y', '-v', 'error', '-i', take],
    ...['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', 'pipe:0'],
    '-filter_complex',
    `[0]pad=${width}:${height}:${inset}:${inset}[window];[window][1]overlay=eof_action=repeat,scale=1920:-2:flags=lanczos,format=yuv420p`,
    ...['-c:v', 'libx264', '-crf', '18', '-preset', 'slow', '-movflags', '+faststart', video]
  ],
  frame(width, height)
);
run('ffmpeg', [
  ...['-y', '-v', 'error', '-i', video],
  '-filter_complex',
  'fps=12,scale=1200:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
  ...['-loop', '0', path.join(out, 'desktop.gif')]
]);
console.error(`Recorded ${video} and desktop.gif`);
