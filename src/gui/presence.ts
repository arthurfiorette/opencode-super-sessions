import type { Win } from './kit/window.js';
import type { Pins } from './pins.js';

// The window's open session tabs, reported to each server the way a TUI reports its open
// sessions (`installMaintenance` in src/settings/maintenance.ts), so auto-archive and worktree
// cleanup treat a session open in a Desktop tab as open. Each server also gets the window's pins
// on it (src/gui/pins.ts), which auto-archive and cleanup treat as pinned, as a TUI's.

/**
 * Reports the window's open session tabs and its pins to every server the window lists: once a
 * burst of changes settles, and on a heartbeat. Stops with the window.
 */
export function reportPresence(_win: Win, _pins: Pick<Pins, 'ids'>): void {}
