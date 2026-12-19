import type { PixelMark } from '@naucto/ui';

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

interface SocialLink {
  /** The brand's own name, which is not translated. */
  name: string;
  href: string;
  mark: PixelMark;
}

/** Where Naucto is found besides its own site and GitHub, which the page names in full. */
export const SOCIAL_LINKS: readonly SocialLink[] = [
  {
    name: 'YouTube',
    href: 'https://www.youtube.com/@Naucto',
    mark: drawn([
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
    mark: drawn([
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
    mark: drawn([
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
    mark: drawn([
      '##.....#',
      '.##...#.',
      '..##.#..',
      '...##...',
      '...##...',
      '..#.##..',
      '.#...##.',
      '#.....##',
    ]),
  },
  {
    name: 'Reddit',
    href: 'https://www.reddit.com/r/naucto/',
    mark: drawn([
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
