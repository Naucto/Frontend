import type { PixelMark } from '@naucto/ui';

import type { BrandName } from '../../shared/brand-logo/brand-logos';

/**
 * A mark drawn as rows of cells, `#` inked in the surrounding colour. Eight rows, so at 24px a
 * cell is the kit's pixel.
 */
function drawn(rows: readonly string[]): PixelMark {
  return {
    grid: [rows[0]?.length ?? 0, rows.length],
    rects: rows.flatMap((row, y) =>
      Array.from({ length: row.length }, (_, x) => x)
        .filter((x) => row.charAt(x) === '#')
        .map((x) => [x, y, 1, 1, 'currentColor'] as const),
    ),
  };
}

/** The logo as the brand publishes it, or a drawing of it where that is not to be had yet. */
type SocialMark = { logo: BrandName; drawing?: never } | { logo?: never; drawing: PixelMark };

type SocialLink = SocialMark & {
  /** The brand's own name, which is not translated. */
  name: string;
  href: string;
};

/**
 * Where Naucto is found besides its own site and GitHub, which the page names in full.
 *
 * What the drawings wait for: YouTube publishes no SVG and asks for a height of 100px at least;
 * TikTok asks for its written permission; Instagram gives its files once someone has accepted its
 * terms; Reddit's brand page has not been read yet.
 */
export const SOCIAL_LINKS: readonly SocialLink[] = [
  {
    name: 'YouTube',
    href: 'https://www.youtube.com/@Naucto',
    drawing: drawn([
      '.########.',
      '##########',
      '####.#####',
      '####..####',
      '####..####',
      '####.#####',
      '##########',
      '.########.',
    ]),
  },
  {
    name: 'TikTok',
    href: 'https://www.tiktok.com/@naucto',
    drawing: drawn([
      '....##..',
      '....#.##',
      '....#...',
      '....#...',
      '.####...',
      '#...#...',
      '#...#...',
      '.###....',
    ]),
  },
  {
    name: 'Instagram',
    href: 'https://www.instagram.com/nauctogames/',
    drawing: drawn([
      '.######.',
      '#.....##',
      '#..##..#',
      '#.#..#.#',
      '#.#..#.#',
      '#..##..#',
      '#......#',
      '.######.',
    ]),
  },
  {
    name: 'X',
    href: 'https://x.com/NauctoGames',
    logo: 'x',
  },
  {
    name: 'Reddit',
    href: 'https://www.reddit.com/r/naucto/',
    drawing: drawn([
      '......#.',
      '....##..',
      '..####..',
      '.######.',
      '##.##.##',
      '########',
      '.##..##.',
      '..####..',
    ]),
  },
];
