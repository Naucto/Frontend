import { TestBed } from '@angular/core/testing';
import { DialogService } from '@naucto/ui';
import { of } from 'rxjs';

import { ApiError } from '../../core/api/api-errors';
import { holdLimits } from '../../testing/limits';
import { testProviders } from '../../testing/providers';
import { ConfirmYou } from './confirm-you.service';

const tooOld = new ApiError(403, 'no', 'REAUTHENTICATION_REQUIRED', { methods: ['google'] });

describe('ConfirmYou', () => {
  const open = vi.fn();
  const answers = (proven: boolean | undefined): void => {
    open.mockReset().mockReturnValue({ closed: of(proven) });
    TestBed.configureTestingModule({
      providers: [...testProviders(), { provide: DialogService, useValue: { open } }],
    });
  };
  const confirmYou = (): ConfirmYou => TestBed.inject(ConfirmYou);

  it('asks nothing when the server takes the change', async () => {
    answers(true);
    const change = vi.fn(() => Promise.resolve());

    await expect(confirmYou().send(change)).resolves.toBe(true);
    expect(change).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
  });

  it('asks with what the server named, then sends the change again', async () => {
    answers(true);
    const change = vi.fn(() => Promise.resolve()).mockRejectedValueOnce(tooOld);

    await expect(confirmYou().send(change)).resolves.toBe(true);
    expect(change).toHaveBeenCalledTimes(2);
    expect(open.mock.calls[0]?.[1]).toMatchObject({ data: { methods: ['google'] } });
  });

  it('sends nothing more when the person backs out', async () => {
    answers(undefined);
    const change = vi.fn(() => Promise.reject(tooOld));

    await expect(confirmYou().send(change)).resolves.toBe(false);
    expect(change).toHaveBeenCalledOnce();
  });

  it('leaves any other failure to the caller', async () => {
    answers(true);
    const failure = new ApiError(500, 'boom');

    await expect(confirmYou().send(() => Promise.reject(failure))).rejects.toBe(failure);
    expect(open).not.toHaveBeenCalled();
  });

  it('gives up on the second try as on the first, once the question was answered', async () => {
    const runOut = holdLimits();
    answers(true);
    let limit: AbortSignal | undefined;
    const change = vi
      .fn((signal: AbortSignal) => {
        limit = signal;
        return new Promise<void>(() => undefined);
      })
      .mockRejectedValueOnce(tooOld);
    const sent = expect(confirmYou().send(change)).rejects.toThrow('waited too long');
    await vi.waitFor(() => {
      expect(change).toHaveBeenCalledTimes(2);
    });
    expect(limit?.aborted).toBe(false);

    runOut();
    await sent;
    expect(limit?.aborted).toBe(true);
    vi.restoreAllMocks();
  });
});
