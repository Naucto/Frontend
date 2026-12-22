import { expect, it } from 'vitest';

import { type EmbedChoice, embedCode } from './embed-code';

const choice = (over: Partial<EmbedChoice> = {}): EmbedChoice => ({
  src: 'https://naucto.net/embed/1',
  name: 'Night Drive',
  width: 640,
  showTitle: false,
  autoplay: false,
  ...over,
});

it('is the frame the oEmbed of the backend answers, at its width', () => {
  // `ShareService.oembed` in the Backend writes this tag for a consumer that asks for no width.
  expect(embedCode(choice())).toBe(
    '<iframe src="https://naucto.net/embed/1" title="Night Drive" width="640" height="360" frameborder="0" allow="fullscreen; gamepad; autoplay" allowfullscreen></iframe>',
  );
});

it('fills what holds it when no width is asked for', () => {
  const code = embedCode(choice({ width: null }));
  expect(code).toContain('style="width: 100%; aspect-ratio: 16 / 9"');
  expect(code).not.toMatch(/ width="| height="/);
});

it('asks the embed page for what was chosen', () => {
  expect(embedCode(choice({ showTitle: true }))).toContain('/embed/1?title=1"');
  expect(embedCode(choice({ autoplay: true }))).toContain('/embed/1?autoplay=1"');
  expect(embedCode(choice({ showTitle: true, autoplay: true }))).toContain(
    '/embed/1?title=1&amp;autoplay=1"',
  );
});

it('keeps the name of a game inside its attribute', () => {
  const name = `"><script>alert('x')</script> & co`;
  const frame = new DOMParser()
    .parseFromString(embedCode(choice({ name })), 'text/html')
    .body.querySelectorAll('*');
  expect(frame).toHaveLength(1);
  expect(frame[0]?.getAttribute('title')).toBe(name);
});
