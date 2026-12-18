import type { ProjectLook } from '../../host/gui.js';
import { ui } from '../kit/host.js';

// A project's avatar as the app's project lists draw one (`keycap::tile` in
// packages/desktop/crates/project-icon/src/keycap.rs:67-131 at v2.6.4): a tile with 25% corners,
// the project's image filling it, else its first letter at 11/16 of the tile's size and weight
// 560, on the chosen avatar color or the neutral face, inside a hairline ring. The app's glaze over
// the tile has no plugin equivalent.

/** A project's avatar, `size` points square, named by the project for screen readers. */
export function projectAvatar(key: string, look: ProjectLook, size = 16): UiNode {
  const radius = size / 4;
  const tile = ui.row(
    {
      key: look.image === undefined ? key : `${key}:letter`,
      role: 'img',
      label: look.name,
      w: size,
      h: size,
      center: true,
      radius,
      fill: look.color === undefined ? 'surface-3' : `avatar-${look.color}`,
      border: 'avatar-ring',
      borderWidth: 0.5,
      shrink: false
    },
    [
      ui.text(look.initial, {
        size: (size * 11) / 16,
        weight: 560,
        lineHeight: size,
        color: look.color === undefined ? 'text-base' : 'avatar-text'
      })
    ]
  );
  if (look.image === undefined) return tile;
  // The letter takes the image's place when the image does not load.
  return ui.image(
    {
      key,
      role: 'img',
      label: look.name,
      src: look.image,
      w: size,
      h: size,
      radius,
      fit: 'cover',
      placeholder: 'surface-2'
    },
    tile
  );
}
