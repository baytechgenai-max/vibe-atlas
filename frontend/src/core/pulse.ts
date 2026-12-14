/**
 * The look of a highlight on the map over time, as numbers: how strong the mark is, how much of
 * the arrival flash is left, and where the ripple rings are. Pure, so the timing is unit-tested
 * and every view draws the same rules. Colors are not here: the hue is `KIND_COLOR`, the
 * theme inks (halo, flash) are the `--pulse-*` tokens in `style.css`.
 *
 * Why it looks like this (key_decisions/2026-12-15-visible-pulse.md): a changed file must read at
 * a glance on a 6,000-file map shown at 960 px, on any tile color, in either theme. A thin
 * outline in one hue does not; a white flash, a dark-edged ring, a beacon on tiles too small to
 * ring, the enclosing folder outlined, and a ripple that spreads past the tile do.
 */

/** A live pulse (`changed`) fades out over this long after the view first saw it, in ms. */
export const PULSE_FADE_MS = 6000;
/** The white-hot arrival flash decays into the kind color over this long, in ms. */
export const FLASH_MS = 900;
/** One ripple ring takes this long to spread and vanish, in ms. */
export const RIPPLE_MS = 1100;
/**
 * The ripple rings after a highlight arrives: when each starts (ms) and how strong it is. Two
 * close rings are the arrival; the softer echoes keep a live pulse findable in any frame of a
 * screen recording or a quick glance, until it fades.
 */
export const RIPPLE_WAVES: readonly { start: number; strength: number; echo?: true }[] = [
  { start: 0, strength: 1 },
  { start: 420, strength: 1 },
  { start: 2200, strength: 0.6, echo: true },
  { start: 4200, strength: 0.45, echo: true },
];
/** How far a ripple spreads past the tile's edge (or from a beacon's center), in CSS px. */
export const RIPPLE_REACH = 54;
/** Tiles with a shorter side than this (CSS px) get a beacon: a dot too big to miss. */
export const BEACON_SIDE = 14;
/** Beacon dot radius in CSS px (the halo and outer ring sit around it). */
export const BEACON_RADIUS = 6;
/** The outlined folder around a small tile must have a shorter side of at least this (CSS px). */
export const FOLDER_MIN_SIDE = 40;
/** A folder taking more than this share of the map is not outlined: it would say nothing. */
export const FOLDER_GLOW_MAX_SHARE = 0.4;

/**
 * Strength of a live pulse `age` ms after it arrived: full at first, easing to nothing at
 * {@link PULSE_FADE_MS}. Without motion it stays drawn, static, until the server drops it.
 */
export function pulseFade(age: number, motion: boolean): number {
  if (!motion) return 1;
  if (age >= PULSE_FADE_MS) return 0;
  const t = Math.max(0, age) / PULSE_FADE_MS;
  return 1 - t * t; // ease-in: stays bright, then goes quickly
}

/** What is left of the arrival flash `age` ms in: 1 at arrival, 0 from {@link FLASH_MS} on (and without motion). */
export function flashLeft(age: number, motion: boolean): number {
  if (!motion || age < 0 || age >= FLASH_MS) return 0;
  const t = 1 - age / FLASH_MS;
  return t * t; // quick at first, so the flash reads as a flash and not a fill
}

/** One ripple ring: how far it has spread past the tile (CSS px) and how opaque it still is. */
export interface Ripple {
  spread: number;
  alpha: number;
}

/**
 * The ripple rings `age` ms after arrival; none without motion, before arrival or once spent.
 * Echoes are for live pulses only: an agent's highlights stay on screen, a ring on arrival is enough.
 */
export function ripples(age: number, motion: boolean, echoes = true): Ripple[] {
  const rings: Ripple[] = [];
  if (!motion || age < 0) return rings;
  for (const wave of RIPPLE_WAVES) {
    if (wave.echo && !echoes) continue;
    const t = (age - wave.start) / RIPPLE_MS;
    if (t < 0 || t >= 1) continue;
    const eased = 1 - (1 - t) ** 3; // fast out, slow settle
    rings.push({ spread: 2 + (RIPPLE_REACH - 2) * eased, alpha: wave.strength * (1 - t) ** 2 });
  }
  return rings;
}

/** Last moment (ms after arrival) the arrival itself is still moving: flash or first ripples. */
export const ARRIVAL_MS = Math.max(FLASH_MS, ...RIPPLE_WAVES.filter((wave) => !wave.echo).map((wave) => wave.start + RIPPLE_MS));
/** Last moment a live pulse's echo ripples move (they end before the pulse has faded). */
export const ECHOES_END_MS = Math.max(...RIPPLE_WAVES.map((wave) => wave.start + RIPPLE_MS));

/** Whether a tile is too small for a ring to be seen, so it gets a beacon instead. */
export function needsBeacon(w: number, h: number): boolean {
  return Math.min(w, h) < BEACON_SIDE;
}

/** A laid-out folder: a rectangle with its parent folder. */
export interface FolderBox {
  w: number;
  h: number;
  parent?: FolderBox;
}

/**
 * The folder to outline around a highlighted tile, or null. Only small tiles get one (a big tile
 * is its own landmark). It is the nearest folder big enough to see at a glance (a shorter side of
 * {@link FOLDER_MIN_SIDE} px), never the displayed folder itself nor one that fills most of the map.
 */
export function folderToOutline<T extends FolderBox>(
  tile: { w: number; h: number; parent?: T },
  displayed: FolderBox,
  mapArea: number,
): T | null {
  if (!needsBeacon(tile.w, tile.h)) return null;
  let folder = tile.parent;
  while (folder && folder !== displayed && Math.min(folder.w, folder.h) < FOLDER_MIN_SIDE) folder = folder.parent as T | undefined;
  if (!folder || folder === displayed) return null;
  return folder.w * folder.h <= FOLDER_GLOW_MAX_SHARE * mapArea ? folder : null;
}

/** Theme inks for marks, read from the `--pulse-halo` / `--pulse-flash` tokens. */
export interface PulseInk {
  /** Dark edge around rings and beacons: makes the kind color read on any tile color. */
  halo: string;
  /** The arrival flash; white-hot, then the kind color. */
  flash: string;
}

export const DEFAULT_INK: PulseInk = { halo: "#000000", flash: "#ffffff" };
