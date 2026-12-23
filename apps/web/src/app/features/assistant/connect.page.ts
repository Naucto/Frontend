import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  aiGrantsControllerApprove,
  aiGrantsControllerDeny,
  aiGrantsControllerDescribe,
} from '@naucto/api-client';
import { ButtonDirective, FieldComponent, InputDirective, NoticeComponent } from '@naucto/ui';
import { injectMutation, injectQuery } from '@tanstack/angular-query-experimental';

import { ANSWER_MS, answeredWithin } from '../../core/api/answered-within';
import { ApiError, unwrap } from '../../core/api/api-errors';
import { ConfirmYou } from '../../shared/auth/confirm-you.service';
import { qk } from '../../shared/queries/query-keys';

type Step = 'enter' | 'confirm' | 'connected' | 'refused' | 'returning';

/**
 * What a failure says: only a 404 means the code is unknown, expired or answered. Anything else
 * (no network, a 502) leaves the code as good as it was, to try again.
 */
type Failure = 'unknown' | 'failed';
const failureOf = (error: unknown): Failure | null =>
  error ? (error instanceof ApiError && error.status === 404 ? 'unknown' : 'failed') : null;

/** Eight letters in two groups, as an assistant shows them; typed in any case, with or without the dash. */
const normalise = (raw: string): string => {
  const letters = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  return letters.length > 4 ? `${letters.slice(0, 4)}-${letters.slice(4)}` : letters;
};

const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost']);

/**
 * The page an assistant's server asked to come back to once answered. The server names it when it
 * creates the code, so only HTTPS, or HTTP on this machine, is followed; anything else stays here.
 */
const returnOf = (raw: string | null | undefined): URL | null => {
  if (!raw) {
    return null;
  }
  try {
    const url = new URL(raw);
    const secure =
      url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
    return secure && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
};

/**
 * Where an assistant is connected to the account: the code it shows is typed here (or arrives in
 * the address it gave), the page says what asks, and the owner connects it or refuses. The
 * assistant, waiting on its side, gets its tokens on its next poll. A code that arrives in the
 * address goes straight to the question, and when the assistant's server named a page to return
 * to, the browser goes back there with the answer, in the same tab.
 */
@Component({
  selector: 'nc-assistant-connect-page',
  imports: [
    RouterLink,
    TranslocoDirective,
    ButtonDirective,
    FieldComponent,
    InputDirective,
    NoticeComponent,
  ],
  templateUrl: './connect.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class AssistantConnectPage implements OnInit {
  private readonly window = inject(DOCUMENT).defaultView;
  private readonly confirmYou = inject(ConfirmYou);
  private readonly injector = inject(Injector);
  private readonly connectButton = viewChild<unknown, ElementRef<HTMLElement>>('connectButton', {
    read: ElementRef,
  });
  /** The code from the address an assistant gave, `?code=ACDE-FGHJ`. */
  readonly code = input<string>();
  protected readonly typed = linkedSignal(() => normalise(this.code() ?? ''));
  protected readonly complete = computed(() => /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(this.typed()));
  /** The code that was looked up, which the question is about. */
  private readonly looked = signal<string | null>(null);
  private readonly returning = signal(false);

  protected readonly describe = injectQuery(() => ({
    queryKey: qk.aiDevice(this.looked() ?? ''),
    queryFn: async () =>
      unwrap(await aiGrantsControllerDescribe({ path: { code: this.looked() ?? '' } })),
    enabled: this.looked() !== null,
    // Said once: a retry is the person's to ask for, and a 404 would only say it again.
    retry: false,
  }));
  /** Resolves with what was answered, or null when the person backed out: the code still waits. */
  protected readonly answer = injectMutation(() => ({
    mutationFn: async (approve: boolean) => {
      const path = { code: this.looked() ?? '' };
      if (!approve) {
        await answeredWithin(ANSWER_MS, async (signal) => {
          unwrap(await aiGrantsControllerDeny({ path, signal }));
        });
        return false;
      }
      const connected = await this.confirmYou.send(async (signal) => {
        unwrap(await aiGrantsControllerApprove({ path, signal }));
      });
      return connected ? true : null;
    },
    onSuccess: (answered) => {
      if (answered === null) {
        return;
      }
      const back = returnOf(this.describe.data()?.returnUrl);
      if (back && this.window) {
        this.returning.set(true);
        this.window.location.assign(back.href);
      }
    },
  }));

  protected readonly step = computed<Step>(() => {
    if (this.returning()) {
      return 'returning';
    }
    const answered = this.answer.data() ?? null;
    if (answered !== null) {
      return answered ? 'connected' : 'refused';
    }
    return this.looked() !== null && this.describe.isSuccess() ? 'confirm' : 'enter';
  });
  protected readonly busy = computed(() => this.describe.isFetching() || this.answer.isPending());
  protected readonly lookFailure = computed(() => failureOf(this.describe.error()));
  protected readonly answerFailure = computed(() => failureOf(this.answer.error()));
  protected readonly asking = computed(() => this.describe.data() ?? null);
  /** The host the browser goes back to after the answer, when the assistant named one. */
  protected readonly returnHost = computed(() => returnOf(this.asking()?.returnUrl)?.host ?? null);

  constructor() {
    // Down while the question was open, the button could not take the focus back by itself.
    effect(() => {
      if (this.answer.isSuccess() && this.answer.data() === null) {
        afterNextRender(() => this.connectButton()?.nativeElement.focus(), {
          injector: this.injector,
        });
      }
    });
  }

  ngOnInit(): void {
    if (this.complete()) {
      this.look();
    }
  }

  protected type(value: string): void {
    this.typed.set(normalise(value));
    this.looked.set(null);
  }

  protected look(): void {
    if (this.looked() === this.typed()) {
      void this.describe.refetch();
      return;
    }
    this.looked.set(this.typed());
  }
}
