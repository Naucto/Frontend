export interface EmbedChoice {
  /** The page to frame, at the origin the site is served from. */
  src: string;
  /** The game's name, which tells a screen reader what the frame holds. */
  name: string;
  /** In CSS pixels; null fills the width of whatever holds the frame. */
  width: number | null;
  showTitle: boolean;
  autoplay: boolean;
}

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escape = (text: string): string => text.replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char);

/** How tall a frame is at `width`, for the console's 16:9 screen to fill it. */
export const embedHeight = (width: number): number => (width * 9) / 16;

/**
 * The tag another site pastes to show a game. The query is what the embed page reads
 * (`embed.page.ts`), and the attributes are those of the frame the backend's oEmbed answers.
 */
export function embedCode({ src, name, width, showTitle, autoplay }: EmbedChoice): string {
  const query = [showTitle ? 'title=1' : '', autoplay ? 'autoplay=1' : '']
    .filter(Boolean)
    .join('&');
  const size =
    width === null
      ? 'style="width: 100%; aspect-ratio: 16 / 9"'
      : `width="${String(width)}" height="${String(embedHeight(width))}"`;
  return `<iframe src="${escape(query ? `${src}?${query}` : src)}" title="${escape(name)}" ${size} frameborder="0" allow="fullscreen; gamepad; autoplay" allowfullscreen></iframe>`;
}
