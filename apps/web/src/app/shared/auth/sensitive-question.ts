import { DialogRef } from '@angular/cdk/dialog';
import {
  afterNextRender,
  DestroyRef,
  DOCUMENT,
  type ElementRef,
  inject,
  Injectable,
  Injector,
  type Signal,
  signal,
} from '@angular/core';
import { type SignInMethod } from '@naucto/api-client';

import { answeredWithin } from '../../core/api/answered-within';
import { ApiError } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { methodsAsked } from '../../core/auth/reauthentication';

/** How long a change may go unanswered, which is how long its dialog holds whoever asked for it. */
const ANSWER_MS = 30_000;

/** Nothing came back, in time or at all: the server may have made the change or not. */
const isUnanswered = (error: unknown): boolean =>
  error instanceof ApiError
    ? error.status === 0
    : error instanceof DOMException && error.name === 'TimeoutError';

type Focusable = Signal<ElementRef<HTMLElement> | undefined>;

/**
 * Who this is, as a dialog that makes a sensitive change asks it inside itself: the password, or
 * the outside accounts that stand for one. Each such dialog provides its own.
 */
@Injectable()
export class SensitiveQuestion {
  private readonly auth = inject(AuthStore);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private readonly ref = inject<DialogRef>(DialogRef);
  private closed = false;

  readonly asksPassword = signal(false);
  /** The outside accounts to prove it with; none while there is a password, or nothing to prove. */
  readonly outside = signal<readonly SignInMethod[]>([]);

  /** The change is on its way: nothing leaves the dialog until its answer. */
  readonly acting = signal(false);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.closed = true;
    });
  }

  /**
   * Makes the change. Closed meanwhile, while a proof was being checked, the dialog starts nothing
   * any more; and once the change has left, closing would only hide that it goes through, so no way
   * out works until it is answered, or until it has waited long enough.
   *
   * A change of password and the deletion of the account end the session as they go through. With
   * their answer lost, the session is asked for before anything is said: over, the change was most
   * likely made, and the dialog has only to step aside for the prompt to sign in again.
   */
  async act(change: (limit: AbortSignal) => Promise<void>): Promise<void> {
    if (this.closed) {
      return;
    }
    this.acting.set(true);
    this.ref.disableClose = true;
    try {
      await answeredWithin(ANSWER_MS, change).finally(() => {
        this.acting.set(false);
        this.ref.disableClose = false;
      });
    } catch (error) {
      if (isUnanswered(error)) {
        await this.auth.refresh();
      }
      throw error;
    }
  }

  /** What to ask from the start: the server, on the change itself, may still ask otherwise. */
  begin(hasPassword: boolean): void {
    this.asksPassword.set(hasPassword && !this.auth.isRecent());
  }

  /** Puts the question on screen when that is why the change was refused; false for another reason. */
  raisedBy(error: unknown, passwordField: Focusable): boolean {
    const methods = methodsAsked(error);
    if (!methods) {
      return false;
    }
    this.asksPassword.set(methods.includes('password'));
    this.outside.set(this.asksPassword() ? [] : methods);
    // The field was not there when the button was pressed, and nothing else says it is now.
    afterNextRender(() => passwordField()?.nativeElement.focus(), { injector: this.injector });
    return true;
  }

  /** Answered: a change that then fails is tried again without proving anything twice. */
  answered(): void {
    this.asksPassword.set(false);
    this.outside.set([]);
  }

  /** Gives the focus to what the dialog goes on with, when what held it has gone from the screen. */
  keepFocus(on: Focusable): void {
    afterNextRender(
      () => {
        if (this.document.activeElement === this.document.body) {
          on()?.nativeElement.focus();
        }
      },
      { injector: this.injector },
    );
  }
}
