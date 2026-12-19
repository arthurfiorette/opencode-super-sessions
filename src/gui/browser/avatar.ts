import type { ProjectLook } from '../../host/gui.js';
import { ui } from '../kit/host.js';

// A project's avatar as the app's project lists draw one (`keycap::tile` in
// packages/desktop/crates/project-icon/src/keycap.rs:67-131 at v2.6.4): a tile with 25% corners,
// the project's image filling it, else its first letter at 11/16 of the tile's size and weight
// 560, on the chosen avatar color or the app's gray, inside a hairline ring. The app's glaze over
// a colored tile has no plugin equivalent.

/**
 * The tile of a project without a color: the app's `avatar-bg-gray` (#5c5c5c in both themes,
 * packages/desktop/apps/desktop/assets/theme.json:164 and :248 at v2.6.4), which no token names,
 * lit from the top as the app's glaze lights it.
 */
const GRAY = ['#737373', '#5c5c5c'] as const;

/**
 * A project's avatar, `size` points square, named by the project for screen readers. `images`
 * false draws the letter of a project that has an image, for where the app takes none
 * (`ROW_IMAGES` in src/host/gui.ts).
 */
export function projectAvatar(key: string, look: ProjectLook, size = 16, images = true): UiNode {
  const radius = size / 4;
  const image = images ? look.image : undefined;
  const tile = ui.row(
    {
      key: image === undefined ? key : `${key}:letter`,
      role: 'img',
      label: look.name,
      w: size,
      h: size,
      center: true,
      radius,
      ...(look.color === undefined
        ? { gradient: GRAY.map((color) => ui.hex(color)), angle: 180 }
        : { fill: `avatar-${look.color}` as const }),
      border: 'avatar-ring',
      borderWidth: 0.5,
      shrink: false
    },
    [
      ui.text(look.initial, {
        size: (size * 11) / 16,
        weight: 560,
        lineHeight: size,
        color: 'avatar-text'
      })
    ]
  );
  if (image === undefined) return tile;
  // The letter takes the image's place when the image does not load.
  return ui.image(
    {
      key,
      role: 'img',
      label: look.name,
      src: image,
      w: size,
      h: size,
      radius,
      fit: 'cover',
      placeholder: 'surface-2'
    },
    tile
  );
}
