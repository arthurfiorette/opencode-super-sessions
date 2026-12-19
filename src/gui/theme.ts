import { THEME_TRANSPARENT } from '../host/gui.js';
import type { Win } from './kit/window.js';

// Gruvbox Glass, the color theme the plugin adds to Settings > Appearance: Gruvbox as a terminal
// theme with translucent surfaces shows it over a dark slate background, #21252b. The app paints
// opaque surfaces, so each translucent color below is already composited over that background.
// `THEME_TRANSPARENT` in src/host/gui.ts says how the app reads a theme and which token names it
// knows. The app lists this one as `opencode-super-sessions:gruvbox-glass`.

/** The slate the dark scheme's translucent surfaces are composited over. */
const SLATE = '#21252b';
/** Gruvbox's hard dark background at 80% over {@link SLATE}: the sidebar, composer and cards. */
const RAISED = '#1e2123';

const GRUVBOX_GLASS: ThemeSpec = {
  id: 'gruvbox-glass',
  name: 'Gruvbox Glass',
  light: {
    palette: {
      neutral: '#fbf1c7',
      ink: '#3c3836',
      primary: '#427b58',
      interactive: '#076678',
      accent: '#9d0006',
      success: '#79740e',
      warning: '#b57614',
      error: '#9d0006',
      info: '#8f3f71',
      diffAdd: '#79740e',
      diffDelete: '#9d0006'
    },
    overrides: {
      'syntax-comment': '#7c6f64',
      'syntax-keyword': '#9d0006',
      'syntax-primitive': '#427b58',
      'syntax-variable': '#076678',
      'syntax-property': '#076678',
      'syntax-string': '#79740e',
      'syntax-regexp': '#79740e',
      'syntax-constant': '#8f3f71',
      'syntax-type': '#b57614',
      'syntax-operator': '#427b58',
      'syntax-punctuation': '#504945',
      'syntax-info': '#076678'
    }
  },
  dark: {
    palette: {
      neutral: SLATE,
      ink: '#ebdbb2',
      primary: '#8ec07c',
      interactive: '#83a598',
      accent: '#fb4934',
      success: '#b8bb26',
      warning: '#fabd2f',
      error: '#fb4934',
      info: '#d3869b',
      diffAdd: '#b8bb26',
      diffDelete: '#fb4934'
    },
    overrides: {
      'syntax-comment': '#928374',
      'syntax-keyword': '#fb4934',
      'syntax-primitive': '#8ec07c',
      'syntax-variable': '#83a598',
      'syntax-property': '#83a598',
      'syntax-string': '#b8bb26',
      'syntax-regexp': '#b8bb26',
      'syntax-constant': '#d3869b',
      'syntax-type': '#fabd2f',
      'syntax-operator': '#8ec07c',
      'syntax-punctuation': '#a89984',
      'syntax-info': '#83a598',
      // Code blocks.
      'background-stronger': RAISED,
      // Only the terminal pane reads this, for its text and cursor (`term_fg` in the app's
      // palette.rs:506 at v2.6.4): the foreground of a terminal on the slate.
      'text-stronger': '#abb2bf'
    },
    v2Overrides: {
      // Gruvbox's grays, lightest first, ending on the theme's own surfaces.
      'grey-50': '#fbf1c7',
      'grey-100': '#ebdbb2',
      'grey-200': '#d5c4a1',
      'grey-300': '#d5c4a1',
      'grey-400': '#a89984',
      'grey-500': '#928374',
      'grey-600': '#665c54',
      'grey-700': '#504945',
      'grey-800': '#3c3836',
      'grey-900': '#1d2021',
      'grey-1000': RAISED,
      'grey-1100': SLATE,
      'grey-1200': RAISED,

      // The page, which the terminal pane paints on too.
      'background-bg-base': SLATE,
      'background-bg-deep': RAISED,
      'background-bg-layer-01': RAISED,
      // Tool output and dialogs.
      'background-bg-layer-02': '#1d2021',
      // Menus and popovers.
      'background-bg-layer-03': '#32302f',
      'background-bg-layer-04': '#3c3836',
      // Hover and selection keep their translucency over whatever they lie on.
      'overlay-simple-overlay-hover': '#3c383680',
      'overlay-simple-overlay-pressed': '#3c383680',
      // Inputs.
      'background-bg-button-neutral': '#ebdbb205',
      'background-bg-accent': '#458588',

      'text-text-base': '#ebdbb2',
      'text-text-muted': '#a89984',
      // Comments and a diff's context lines read at this level too.
      'text-text-faint': '#928374',
      // Links, and a lighter blue under the pointer.
      'text-text-accent': '#83a598',
      'text-text-accent-hover': '#aac5ba',
      'text-text-code-accent': '#83a598',
      // Inline code and paths.
      'text-text-code-path': '#b8bb26',
      'icon-icon-accent': '#83a598',
      'icon-icon-accent-hover': '#aac5ba',

      'border-border-muted': '#3c383660',
      'border-border-base': '#3c383660',
      'border-border-strong': '#3c3836',
      'border-border-focus': '#83a598',

      // A notice keeps the surface it lies on and says its kind with its text color alone.
      'state-fg-success': '#b8bb26',
      'state-fg-warning': '#fabd2f',
      'state-fg-danger': '#fb4934',
      'state-fg-info': '#83a598',
      'state-bg-success': THEME_TRANSPARENT,
      'state-bg-warning': THEME_TRANSPARENT,
      'state-bg-danger': THEME_TRANSPARENT,
      'state-bg-info': THEME_TRANSPARENT
    }
  }
};

/** Adds the Gruvbox Glass color theme, which the user picks in Settings > Appearance. */
export function addTheme(win: Win): void {
  win.ctx.AddTheme(GRUVBOX_GLASS);
}
