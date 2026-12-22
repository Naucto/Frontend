import { uuidOf } from '@naucto/api-client/testing';
import { render, type RenderResult, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { testProviders } from '../../../testing/providers';
import { ShareGameComponent } from './share-game.component';

const GAME = { id: uuidOf(1), name: 'Neon & Co: 100% fun?' };
const LINK = `${location.origin}/play/${GAME.id}`;
const MESSAGE = `${GAME.name} on Naucto`;

const openPanel = async (): Promise<RenderResult<ShareGameComponent>> => {
  const result = await render(ShareGameComponent, {
    providers: testProviders(),
    inputs: { game: GAME },
  });
  await userEvent.click(screen.getByRole('button', { name: 'Share' }));
  return result;
};

const target = (name: string): URL => {
  const link = screen.getByRole<HTMLAnchorElement>('link', { name });
  return new URL(link.href);
};

it('hands each app the link and the name of the game, whole', async () => {
  await openPanel();
  const both = `${MESSAGE}\n${LINK}`;

  expect(target('Share on Bluesky').searchParams.get('text')).toBe(both);
  expect(target('Share on Mastodon').searchParams.get('text')).toBe(both);
  expect(target('Share on X').searchParams.get('text')).toBe(MESSAGE);
  expect(target('Share on X').searchParams.get('url')).toBe(LINK);
  expect(target('Share on Telegram').searchParams.get('url')).toBe(LINK);
  expect(target('Share on Telegram').searchParams.get('text')).toBe(MESSAGE);
  expect(target('Send by email').searchParams.get('subject')).toBe(MESSAGE);
  expect(target('Send by email').searchParams.get('body')).toBe(LINK);
});

it('loads nothing from an app, and tells it nothing when followed', async () => {
  await openPanel();
  const panel = within(screen.getByRole('dialog', { name: 'Share' }));

  for (const link of panel.getAllByRole('link')) {
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveTextContent('');
    expect(link.querySelector('img, iframe, script')).toBeNull();
  }
});

it('puts the QR code in place of the apps, and the apps back', async () => {
  await openPanel();
  await userEvent.click(screen.getByRole('button', { name: 'QR code' }));

  expect(
    await screen.findByRole('img', { name: `QR code that opens ${GAME.name} on Naucto` }),
  ).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();

  await userEvent.click(screen.getByRole('button', { name: 'Apps and networks' }));
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getAllByRole('link')).toHaveLength(5);
});

it('does not keep the QR code of one game for the next', async () => {
  const { fixture } = await openPanel();
  await userEvent.click(screen.getByRole('button', { name: 'QR code' }));
  await screen.findByRole('img');

  fixture.componentRef.setInput('game', { id: uuidOf(2), name: 'Another' });
  await fixture.whenStable();
  expect(screen.queryByRole('img')).toBeNull();
});
