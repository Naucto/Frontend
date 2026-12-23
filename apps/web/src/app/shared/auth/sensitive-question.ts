import {
  afterNextRender,
  DOCUMENT,
  type ElementRef,
  inject,
  Injectable,
  Injector,
  type Signal,
  signal,
} from '@angular/core';
import { type SignInMethod } from '@naucto/api-client';

import { AuthStore } from '../../core/auth/auth.store';
import { methodsAsked } from '../../core/auth/reauthentication';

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

  readonly asksPassword = signal(false);
  /** The outside accounts to prove it with; none while there is a password, or nothing to prove. */
  readonly outside = signal<readonly SignInMethod[]>([]);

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
