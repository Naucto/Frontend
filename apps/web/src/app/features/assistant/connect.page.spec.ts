import { client } from '@naucto/api-client';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { holdLimits, neverAnswer } from '../../testing/limits';
import { testProviders } from '../../testing/providers';
import AssistantConnectPage from './connect.page';

const realFetch = globalThis.fetch;
const CODE = 'ACDE-FGHJ';

describe('AssistantConnectPage', () => {
  /** What each `METHOD /path` answers next, as a status; 200 when nothing is said. */
  let answers: Map<string, number[]>;
  let asked: string[];

  beforeEach(() => {
    answers = new Map();
    asked = [];
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const request = input instanceof Request ? input : new Request(input, init);
      const call = `${request.method} ${new URL(request.url).pathname}`;
      asked.push(call);
      const status = answers.get(call)?.shift() ?? 200;
      const body =
        status === 200 && request.method === 'GET'
          ? { clientName: 'Claude Code', expiresAt: new Date().toISOString(), returnUrl: null }
          : { message: 'nope' };
      return Promise.resolve(
        new Response(status === 204 ? null : JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const open = (): Promise<unknown> =>
    render(AssistantConnectPage, { providers: testProviders(), inputs: { code: CODE } });

  it('says a code is unknown only when the server does not know it', async () => {
    answers.set(`GET /ai/device/${CODE}`, [404]);
    await open();

    expect(await screen.findByText(/No such code/)).toBeTruthy();
    expect(screen.queryByText(/Could not reach Naucto/)).toBeNull();
  });

  it('keeps the code when the server cannot be reached, and asks again on Continue', async () => {
    answers.set(`GET /ai/device/${CODE}`, [502]);
    await open();

    expect(await screen.findByText(/Could not reach Naucto/)).toBeTruthy();
    expect(screen.queryByText(/No such code/)).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/Claude Code asks to work on your games/)).toBeTruthy();
    expect(asked.filter((call) => call === `GET /ai/device/${CODE}`)).toHaveLength(2);
  });

  it('stays on the question when an answer fails, to try again', async () => {
    answers.set(`POST /ai/device/${CODE}/approve`, [502, 204]);
    await open();
    await screen.findByText(/asks to work on your games/);

    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText(/Could not reach Naucto/)).toBeTruthy();
    expect(screen.getByText(/asks to work on your games/)).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText(/Connected: you can go back/)).toBeTruthy();
  });

  it.each(['Connect', 'Refuse'])('gives up on %s in time, and keeps the question', async (name) => {
    const runOut = holdLimits();
    await open();
    const button = await screen.findByRole('button', { name });
    const taken = neverAnswer();
    await userEvent.click(button);
    await vi.waitFor(() => {
      expect(taken).toHaveLength(1);
    });
    await vi.waitFor(() => {
      expect(button).toBeDisabled();
    });

    runOut();
    expect(taken[0]?.signal.aborted).toBe(true);
    expect(await screen.findByText(/Could not reach Naucto/)).toBeTruthy();
    expect(screen.getByRole('button', { name })).toBeEnabled();
    vi.restoreAllMocks();
  });
});
