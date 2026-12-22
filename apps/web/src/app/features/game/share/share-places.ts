import type { BrandName } from '../../../shared/brand-logo/brand-logos';

/** An app that takes a shared link through an address of its own, opened on a post to finish there. */
interface SharePlace {
  /** The brand's own name, which is not translated. */
  name: string;
  logo: BrandName;
  href: (link: string, message: string) => string;
}

const part = encodeURIComponent;

export const SHARE_PLACES: readonly SharePlace[] = [
  {
    name: 'Bluesky',
    logo: 'bluesky',
    href: (link, message) => `https://bsky.app/intent/compose?text=${part(`${message}\n${link}`)}`,
  },
  {
    name: 'X',
    logo: 'x',
    href: (link, message) => `https://x.com/intent/tweet?text=${part(message)}&url=${part(link)}`,
  },
  {
    // Mastodon's own page, which asks for the person's server before it hands the post over.
    name: 'Mastodon',
    logo: 'mastodon',
    href: (link, message) => `https://share.joinmastodon.org/?text=${part(`${message}\n${link}`)}`,
  },
  {
    name: 'Telegram',
    logo: 'telegram',
    href: (link, message) => `https://t.me/share/url?url=${part(link)}&text=${part(message)}`,
  },
];

export const mailHref = (link: string, message: string): string =>
  `mailto:?subject=${part(message)}&body=${part(link)}`;
