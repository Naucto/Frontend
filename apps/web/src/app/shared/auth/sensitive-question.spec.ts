import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DialogService, DialogShellComponent } from '@naucto/ui';
import { fireEvent, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { AuthStore } from '../../core/auth/auth.store';
import { testProviders } from '../../testing/providers';
import { SensitiveQuestion } from './sensitive-question';

interface Steps {
  proof: Promise<void>;
  change: () => Promise<void>;
}

/** Any dialog that makes a sensitive change: it checks a proof, then acts. */
@Component({
  imports: [DialogShellComponent],
  providers: [SensitiveQuestion],
  template: `
    <nc-dialog-shell title="Remove it?" [held]="question.acting()">
      <button type="button" [disabled]="question.acting()" (click)="ref.close(false)">
        Cancel
      </button>
      <button type="button" (click)="submit()">Remove</button>
    </nc-dialog-shell>
  `,
})
class RemoveDialog {
  protected readonly question = inject(SensitiveQuestion);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly steps = inject<Steps>(DIALOG_DATA);

  protected async submit(): Promise<void> {
    await this.steps.proof;
    await this.question
      .act(async () => {
        await this.steps.change();
        this.ref.close(true);
      })
      .catch(() => undefined);
  }
}

const ways: [string, () => Promise<void>][] = [
  ['Cancel', () => userEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
  [
    'Escape',
    // The dialog reads the key's old number, which `userEvent` does not write.
    () => {
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', keyCode: 27 });
      return Promise.resolve();
    },
  ],
  ['the cross', () => userEvent.click(screen.getByRole('button', { name: 'Close' }))],
];

describe('SensitiveQuestion', () => {
  const refresh = vi.fn(() => Promise.resolve(null));
  let settle: () => void;
  let change: ReturnType<typeof vi.fn<() => Promise<void>>>;
  const later = (): Promise<void> =>
    new Promise((resolve) => {
      settle = resolve;
    });

  const open = async (proof: Promise<void>): Promise<ReturnType<typeof vi.fn>> => {
    TestBed.configureTestingModule({
      providers: [...testProviders(), { provide: AuthStore, useValue: { refresh } }],
    });
    const closed = vi.fn();
    TestBed.inject(DialogService)
      .open<RemoveDialog, Steps, boolean>(RemoveDialog, { data: { proof, change } })
      .closed.subscribe(closed);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    return closed;
  };

  it.each(ways)(
    'starts nothing once left by %s while the proof was checked',
    async (_way, leave) => {
      change = vi.fn(() => Promise.resolve());
      const closed = await open(later());
      await leave();
      expect(closed).toHaveBeenCalledOnce();

      settle();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(change).not.toHaveBeenCalled();
    },
  );

  it.each(ways)('is not left by %s once the change is on its way', async (_way, leave) => {
    change = vi.fn(later);
    const closed = await open(Promise.resolve());
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    });
    await leave();
    expect(closed).not.toHaveBeenCalled();

    settle();
    await waitFor(() => {
      expect(closed).toHaveBeenCalledWith(true);
    });
  });

  it('lets go of whoever waited long enough, once it knows whether the session survived', async () => {
    const patience = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(patience.signal);
    change = vi.fn(() => new Promise<void>(() => undefined));
    const closed = await open(Promise.resolve());
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    await waitFor(() => {
      expect(cancel).toBeDisabled();
    });
    refresh.mockClear();

    patience.abort(new DOMException('too long', 'TimeoutError'));
    await waitFor(() => {
      expect(cancel).toBeEnabled();
    });
    expect(refresh).toHaveBeenCalledOnce();
    await userEvent.click(cancel);
    expect(closed).toHaveBeenCalledWith(false);
    vi.restoreAllMocks();
  });
});
