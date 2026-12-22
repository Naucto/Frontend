import { DOCUMENT } from '@angular/common';
import type { ElementRef } from '@angular/core';
import {
  afterNextRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  Optional,
  output,
  signal,
  SkipSelf,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  type ApiRegistry,
  type Game,
  type NetUi,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
  type TouchControl,
  touchControlsOf,
} from '@naucto/engine';
import { netPermissionsOf } from '@naucto/engine';
import {
  ButtonDirective,
  ChipComponent,
  DialogService,
  ErrorStateComponent,
  IconComponent,
  JoinedDirective,
  ToastService,
} from '@naucto/ui';

import { ApiError } from '../../core/api/api-errors';
import {
  type NetRequest,
  NetUiBridgeService,
  type SessionInvite,
} from '../../core/net/net-bridge.service';
import { ThemeService } from '../../core/theme/theme.service';
import { coarsePointer } from '../input/coarse-pointer';
import { GoodStandingAction } from '../moderation/good-standing-action';
import { HostDialogComponent, type HostDialogData } from '../netplay/host.dialog';
import { JoinDialogComponent } from '../netplay/join.dialog';
import { PlayMarkComponent } from './play-mark.component';
import { RuntimeHostService } from './runtime-host.service';
import { VirtualPadComponent } from './virtual-pad.component';
import { WebglMissingComponent } from './webgl-missing.component';

let nextId = 0;

/** Out of sight unless the screen is pointed at, focused, idle, or has no hover to point with. */
const AUTO_HIDE =
  'opacity-0 transition-opacity duration-200 group-hover/screen:opacity-100 ' +
  'group-data-idle/screen:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100';

/** How long the pointer rests over a game running in fullscreen before the transport fades. */
const POINTER_REST_MS = 2500;

/** Laid over the picture, on the design's scrim. */
const OVER_PICTURE =
  'flex h-(--nc-h-lg) items-center gap-[3px] px-0.75 bg-[image:var(--nc-scrim-video)]';

/**
 * The 320×180 screen with its transport, as wide as its column (see `fit`). In fullscreen the
 * picture is as large as the display lets it be at 16:9, black where the display has another
 * shape, and the transport lies over it, out of sight while the game runs and the pointer rests.
 */
@Component({
  selector: 'nc-game-screen',
  imports: [
    ChipComponent,
    ButtonDirective,
    IconComponent,
    JoinedDirective,
    PlayMarkComponent,
    VirtualPadComponent,
    ErrorStateComponent,
    TranslocoDirective,
    WebglMissingComponent,
  ],
  providers: [
    {
      // Reuse the runtime an ancestor provides, so everything reading that runtime sees the engine
      // this screen mounts; with no ancestor the screen owns its own.
      provide: RuntimeHostService,
      useFactory: (parent: RuntimeHostService | null): RuntimeHostService =>
        parent ?? new RuntimeHostService(),
      deps: [[new Optional(), new SkipSelf(), RuntimeHostService]],
    },
    // Each screen keeps its own netplay bridge: the editor's test rig is a second, separate client.
    NetUiBridgeService,
  ],
  templateUrl: './game-screen.component.html',
  host: {
    class: 'block',
    '(keydown)': 'tabbedIn.set(false)',
    '(pointerdown)': 'tabbedIn.set(false)',
  },
  styles: `
    /* The frame carries the controls, so it is what goes fullscreen. The box of the picture and the
       transport share the first cell, so the transport takes no room from the picture; an upright
       phone's pad has the second to itself, clear of both. The canvas fills the box and shows the
       picture under object-fit: contain, which is what the pointer is read through. Its scale may
       be a fraction (4.5 at 1440×900), where some pixels of the game are drawn one device pixel
       larger than their neighbours: a whole scale would leave a border all round. */
    .game-frame:fullscreen {
      display: grid;
      grid-template: minmax(0, 1fr) auto / minmax(0, 1fr);
      max-width: none;
      width: 100vw;
      height: 100vh;
      background: #000;
    }
    .game-frame:fullscreen > div:first-child {
      grid-area: 1 / 1;
      width: 100%;
      max-width: none;
      aspect-ratio: auto;
      border-width: 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GameScreenComponent {
  readonly game = input.required<Game | null>();
  /**
   * `width` fills the column's width. `window` does too, but no further than lets the screen and
   * its transport end within the window, from where the screen starts on the page: for a page
   * the screen heads, on a window wider than the column is tall.
   */
  readonly fit = input<'width' | 'window'>('width');
  readonly transport = input(true);
  /**
   * The tighter transport for a narrow column: a shorter band, no frame around the buttons, no
   * resolution caption.
   */
  readonly compact = input(false, { transform: booleanAttribute });
  /**
   * Lay the transport over the bottom of the picture instead of below it, on the design's scrim.
   * This is the floating viewer's treatment: a card has no room for a band, and the artboard puts
   * the controls on the game.
   */
  readonly overlay = input(false, { transform: booleanAttribute });
  /**
   * With `overlay`, keep the transport out of sight while the game runs and nobody points at the
   * screen, as a video player does: it shows on hover, on focus, before the game starts and on a
   * screen with no hover at all. What is laid over the picture can follow it with
   * `group-hover/screen:` and `group-data-idle/screen:`. In fullscreen, where the pointer is always
   * over the screen, every transport fades on `resting` instead, which the frame carries as
   * `data-resting`.
   */
  readonly autoHide = input(false, { transform: booleanAttribute });
  readonly showFps = input(true);
  /** CPU beside the FPS badge, and the frame-step button: editor affordances, not player ones. */
  readonly debug = input(false, { transform: booleanAttribute });
  /**
   * Start the game once it is mounted, as Play would, and hand it the keyboard if nothing else holds
   * it. A game opened on a session waits until the session is known, and one in a hidden tab until
   * the tab is shown.
   */
  readonly autoPlay = input(false);
  /**
   * Keep the game paused while something else on the page has the person's attention; let go, a
   * game that was running goes on and has the keyboard back. Not in a session, whose other
   * players would be left waiting: what a game does for them, above all its host's, it does in
   * the steps a pause stops.
   */
  readonly hold = input(false);
  /**
   * What the game's Lua is given, read when a game is mounted; every API a game is written against
   * when left out. A screen that leaves out `net` runs the game with no network.
   */
  readonly apis = input<ApiRegistry>();
  /**
   * What the game's `net.host()` and `net.join()` go through, read when a game is mounted: the
   * screen's netplay dialogs when left out, which a screen given one never opens.
   */
  readonly netUi = input<NetUi>();
  /** Backend project id, needed to host or join netplay sessions. */
  readonly projectId = input<string | null>(null);
  /**
   * The session this screen was opened on. The mounted game reads it with `net.invite()`, and its
   * `net.join()` enters it straight away instead of asking the player which one.
   */
  readonly invite = input<SessionInvite | null>(null);
  /**
   * Rooms hosted from this screen are the editor testing its own game, not the game being played.
   * Without WebGL2, its dialog says what can still be edited.
   */
  readonly editorTest = input(false, { transform: booleanAttribute });
  /** The game's title and description, which a screen reader is told as the canvas's description. */
  readonly gameTitle = input('');
  readonly gameDescription = input('');
  /** A picture of the game shown under the Play button until it starts, such as its cover. */
  readonly poster = input<string | null>(null);
  /**
   * The rank of the title of a state drawn over the picture (no WebGL, a game that stopped): 2
   * right under the page's h1, as on the game page, 3 under the heading of a section, as in the
   * editor.
   */
  readonly headingLevel = input<2 | 3>(3);
  /** Say in a dialog, once a visit, that this browser has no WebGL2: what the page is opened for. */
  readonly announceWebgl = input(false, { transform: booleanAttribute });
  /** Without WebGL2, leave the text to a Help button: for a page that is read, as the docs are. */
  readonly webglBrief = input(false, { transform: booleanAttribute });
  /**
   * The address of the game on Naucto, for a screen framed by another site: a dialog has no room
   * there, so what it would say is read on that page.
   */
  readonly gamePage = input<string | null>(null);
  readonly mounted = output();
  readonly inviteJoined = output();
  /** The invite leads nowhere any more: its session was left, ended, or would not let the player in. */
  readonly inviteClosed = output();
  /** True while this screen — not some other one on the page — owns the fullscreen element. */
  protected readonly isFullscreen = signal(false);
  /**
   * The game runs in fullscreen and the pointer has not moved for `POINTER_REST_MS`. Never true on a
   * screen with no hover, where only a tap the game also reads would bring the transport back.
   */
  protected readonly resting = signal(false);
  /** How wide the screen may be under `fit="window"`; null when nothing caps it. */
  readonly fitWidth = signal<number | null>(null);
  protected readonly frameClass = computed(() =>
    this.overlay()
      ? 'game-frame group/screen relative mx-auto'
      : 'game-frame group/screen relative mx-auto max-w-[1600px]',
  );
  /**
   * The band under the screen, or the scrim across it. In fullscreen a press or a movement between
   * its controls is the game's, and so is one anywhere on it while it is out of sight. Its controls
   * keep their place in the tab order then, and it shows for the keyboard's focus only: a switch
   * pressed with the mouse keeps the focus and must not pin it. They take the ink the scrim is
   * made for, since the light theme's is as dark as the scrim, but for a kit button pointed at,
   * which brings a ground of its own.
   */
  protected readonly transportClass = computed(() => {
    if (this.isFullscreen()) {
      const shape =
        `${OVER_PICTURE} pointer-events-none relative self-end [grid-area:1/1] ` +
        'transition-opacity duration-200 [&_button:enabled:not([data-variant]:hover)]:text-on-accent-dark';
      return this.resting()
        ? `${shape} opacity-0 has-focus-visible:opacity-100`
        : `${shape} [&>:not(:empty)]:pointer-events-auto`;
    }
    if (this.overlay()) {
      const shape = `${OVER_PICTURE} absolute inset-x-0 bottom-0`;
      return this.autoHide() ? `${shape} ${AUTO_HIDE}` : shape;
    }
    const shape = this.compact()
      ? 'h-(--nc-h-lg) gap-0.75 border-y-3 border-line px-0.75'
      : 'h-(--nc-h-xl) gap-1 border-3 border-t-0 border-line px-1';
    return `mx-auto -mt-[3px] flex max-w-[1600px] items-center bg-panel ${shape}`;
  });
  protected readonly host = inject(RuntimeHostService);
  protected readonly bridge = inject(NetUiBridgeService);
  private readonly dialogs = inject(DialogService);
  private readonly standing = inject(GoodStandingAction);
  private readonly theme = inject(ThemeService);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  protected readonly canvasLabel = this.transloco.translate('game.screen.canvas');
  protected readonly aboutId = `nc-game-screen-about-${String(nextId)}`;
  protected readonly keysId = `nc-game-screen-keys-${String(nextId++)}`;
  /**
   * The invite while its session may still be entered. It ends here, before whoever gave it hears,
   * the moment the session is left, ended or refuses the player: the game may ask again within the
   * same step.
   */
  private readonly open = linkedSignal(() => this.invite());
  /**
   * The game is to start as soon as nothing holds it back: the session this screen was opened on
   * still unknown, or the tab hidden. `pressed` by Play, which hands the game the keyboard;
   * `arrived` by `autoPlay`, which takes it only from nobody.
   */
  private readonly starting = signal<'pressed' | 'arrived' | null>(null);
  private readonly doc = inject(DOCUMENT);
  /** A game started in a hidden tab would run, and count as played, with nobody watching. */
  private readonly hidden = signal(this.doc.hidden);
  /** Whether the last key pressed on the page was Tab, read when the canvas takes focus. */
  protected lastKeyWasTab = false;
  /**
   * Lights the frame of the canvas's keyboard focus: only when Tab brought focus here, and only
   * until the first key or press inside the screen, so the frame never sits over a game being
   * played. `:focus-visible` cannot say it: it stays true through every key, and Chrome sets it
   * on a canvas the page focuses after a key (autostart, Play pressed with Enter).
   */
  protected readonly tabbedIn = signal(false);
  protected readonly showCpu = computed(() => this.debug());
  /**
   * Hidden while idle: there is nothing to count until the game runs, and the play overlay already
   * says it is waiting.
   */
  protected readonly fpsVisible = computed(
    () => this.showFps() && this.theme.showFps() && this.host.state() !== 'idle',
  );
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly frame = viewChild.required<ElementRef<HTMLElement>>('frame');
  /** The box the picture is drawn in: the picture itself, but in fullscreen the whole display. */
  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
  private readonly padZone = viewChild<VirtualPadComponent>('padZone');
  private readonly padOverlay = viewChild<VirtualPadComponent>('padOverlay');
  /**
   * The controls of the on-screen pad: those the mounted game uses, followed as its actions
   * change, and none on a device with a fine pointer, where the pad is not drawn.
   */
  protected readonly padControls = signal<readonly TouchControl[]>([]);

  constructor() {
    // Also fires when the viewer leaves fullscreen by Escape or the browser's own control, which
    // no click handler would see.
    const onFullscreenChange = (): void => {
      const mine = document.fullscreenElement === this.frame().nativeElement;
      this.isFullscreen.set(mine);
      // The click that asked for fullscreen left focus on its button; the canvas is what listens to
      // the keyboard.
      if (mine) {
        this.focus();
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    });

    const view = this.doc.defaultView;
    const measure = (): void => {
      const frame = this.frame().nativeElement;
      const box = this.box().nativeElement;
      if (!view) {
        return;
      }
      if (this.fit() !== 'window' || this.isFullscreen()) {
        this.fitWidth.set(null);
        return;
      }
      // What the frame holds besides the picture (the transport, a pad under it) ends within the
      // window too.
      // A transport laid over the picture takes none of the room.
      const others = [...frame.children]
        .filter((child) => child !== box && view.getComputedStyle(child).position !== 'absolute')
        .reduce((sum, child) => sum + (child as HTMLElement).offsetHeight, 0);
      const top = frame.getBoundingClientRect().top + view.scrollY;
      const height = view.innerHeight - top - others;
      // Never wider than the frame's own max-w-[1600px], which this replaces.
      this.fitWidth.set(
        Math.min(1600, Math.max(SCREEN_WIDTH, Math.floor((height * SCREEN_WIDTH) / SCREEN_HEIGHT))),
      );
    };
    // The body is watched because what sits above the screen moves it without resizing it.
    const observer = new ResizeObserver(measure);
    afterNextRender(() => {
      observer.observe(this.frame().nativeElement);
      observer.observe(this.doc.body);
      view?.addEventListener('resize', measure);
    });
    effect(() => {
      this.isFullscreen();
      this.fit();
      untracked(measure);
    });
    inject(DestroyRef).onDestroy(() => {
      observer.disconnect();
      view?.removeEventListener('resize', measure);
    });

    // Anything that ends the run or the fullscreen brings the transport back, and the pointer's rest
    // is counted anew from the next one.
    effect((onCleanup) => {
      if (!view || !this.isFullscreen() || this.host.state() !== 'running') {
        return;
      }
      const frame = this.frame().nativeElement;
      let timer: number | undefined;
      const wake = (): void => {
        this.resting.set(false);
        view.clearTimeout(timer);
        timer = view.setTimeout(() => {
          this.resting.set(!view.matchMedia('(hover: none)').matches);
        }, POINTER_REST_MS);
      };
      const onMove = (event: PointerEvent): void => {
        // A finger or a pen moving on the screen is in the middle of a press, which is onClick's. A
        // pointer the game captured has no cursor to reach a control with, and moves all the time.
        const pressing = event.pointerType !== 'mouse' && event.buttons !== 0;
        if (!pressing && !this.doc.pointerLockElement) {
          wake();
        }
      };
      // A control that faded under a press would lose its click to the game.
      const onPress = (event: PointerEvent): void => {
        if (event.target !== this.canvas().nativeElement) {
          wake();
        }
      };
      // A finger, on a screen that also has a mouse, brings it back once its tap is over: any sooner,
      // the browser gives the click of that tap to the control that came back under it. A mouse
      // button is the game's to read, and says nothing about the transport.
      const onClick = (event: PointerEvent): void => {
        if (event.pointerType !== 'mouse') {
          wake();
        }
      };
      wake();
      frame.addEventListener('pointermove', onMove);
      frame.addEventListener('pointerdown', onPress);
      frame.addEventListener('click', onClick);
      onCleanup(() => {
        frame.removeEventListener('pointermove', onMove);
        frame.removeEventListener('pointerdown', onPress);
        frame.removeEventListener('click', onClick);
        view.clearTimeout(timer);
        this.resting.set(false);
      });
    });

    effect(() => {
      const game = this.game();
      const canvas = this.canvas().nativeElement;
      if (!game) {
        return;
      }
      // A game boots synchronously in here, so whatever it reads or writes must not remount it.
      untracked(() => {
        this.bridge.permissions.set(netPermissionsOf(game));
        const engine = this.host.mount(canvas, game, {
          apis: this.apis(),
          netUi: this.netUi() ?? this.bridge,
          netPermissions: netPermissionsOf(game),
          // Nothing while in a session: what the game reads says whether its next `net.join()`
          // goes straight in.
          netInvite: () => (this.bridge.session() ? null : (this.open()?.session ?? null)),
        });
        if (!engine) {
          return;
        }
        this.mounted.emit();
        // Started as Play starts it, except that nobody is asked to sign in on arrival: a game
        // opened on a session not known yet waits for it, and the page offers the sign-in.
        if (this.autoPlay()) {
          this.starting.set('arrived');
        }
      });
    });
    effect((onCleanup) => {
      const game = this.game();
      if (!game || !coarsePointer()) {
        return;
      }
      const read = (): void => {
        this.padControls.set(touchControlsOf(game.actions));
      };
      read();
      onCleanup(game.onActionsChange(read));
    });
    // Both layouts are in the DOM at once (CSS picks one), so both are attached: TouchSource
    // hit-tests, and the hidden one can never be hit.
    effect((onCleanup) => {
      if (!this.game()) {
        return;
      }
      const roots = [this.padZone()?.element, this.padOverlay()?.element].filter(
        (element): element is HTMLElement => !!element,
      );
      const detach = roots.map((root) => this.host.attachPad(root));
      onCleanup(() => {
        for (const detachFn of detach) {
          detachFn();
        }
      });
    });
    let holding = false;
    let paused = false;
    effect(() => {
      const hold = this.hold();
      const still = hold && !this.bridge.session();
      const state = this.host.state();
      untracked(() => {
        if (still && state === 'running') {
          paused = true;
          this.host.pause();
        } else if (!still && paused) {
          paused = false;
          this.host.resume();
        }
        if (holding && !hold && this.host.state() === 'running') {
          this.focus();
        }
        holding = hold;
      });
    });
    // net.host() / net.join() from the game open the matching dialog.
    effect(() => {
      const req = this.bridge.request();
      if (!req) {
        return;
      }
      untracked(() => {
        const projectId = this.projectId();
        if (projectId === null) {
          this.bridge.cancel();
          return;
        }
        // Hosting and joining need an account. A declined sign-in has to cancel the request, or the
        // game that made it waits on it forever.
        this.standing.run(
          () => {
            const invite = this.open();
            if (invite && req.kind === 'join') {
              this.enter(invite, req, projectId);
            } else {
              this.ask(req, projectId);
            }
          },
          () => {
            this.bridge.cancel();
          },
        );
      });
    });
    // The editor's second client has only its host's room to go to, so its invite never ends.
    this.bridge.onDeparted((uuid) => {
      if (uuid === this.open()?.uuid && !this.editorTest()) {
        this.close();
      }
    });
    const onVisibility = (): void => {
      this.hidden.set(this.doc.hidden);
    };
    this.doc.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() => {
      this.doc.removeEventListener('visibilitychange', onVisibility);
    });
    // Captured, so a handler that stops the event on its way cannot hide it.
    const onKey = (event: KeyboardEvent): void => {
      this.lastKeyWasTab = event.key === 'Tab';
    };
    const onPointer = (): void => {
      this.lastKeyWasTab = false;
    };
    this.doc.addEventListener('keydown', onKey, true);
    this.doc.addEventListener('pointerdown', onPointer, true);
    inject(DestroyRef).onDestroy(() => {
      this.doc.removeEventListener('keydown', onKey, true);
      this.doc.removeEventListener('pointerdown', onPointer, true);
    });
    effect(() => {
      const why = this.starting();
      const invite = this.open();
      if (why && (!invite || invite.session !== undefined) && !this.hidden()) {
        untracked(() => {
          // A keyboard user already on the page (the skip link, the menu) stays where they are.
          const active = this.doc.activeElement;
          this.start(why === 'pressed' || !active || active === this.doc.body);
        });
      }
    });
  }

  private close(): void {
    this.open.set(null);
    this.inviteClosed.emit();
  }

  private ask(req: NetRequest, projectId: string): void {
    const ref =
      req.kind === 'host'
        ? this.dialogs.open(HostDialogComponent, {
            width: '400px',
            data: {
              bridge: this.bridge,
              projectId,
              options: req.hostOptions ?? { maxPlayers: 2 },
              editorTest: this.editorTest(),
            } satisfies HostDialogData,
          })
        : this.dialogs.open(JoinDialogComponent, {
            width: '400px',
            data: { bridge: this.bridge, projectId },
          });
    ref.closed.subscribe((ok) => {
      if (!ok) {
        this.bridge.cancel();
      }
    });
  }

  /**
   * Joins the session the screen was opened on. One that will not have the player says why and
   * gives way to the dialog, where another can be picked; for the editor's second client the
   * request ends there.
   */
  private enter(invite: SessionInvite, req: NetRequest, projectId: string): void {
    this.bridge.joinSession(invite.uuid, invite.code ?? undefined, this.editorTest()).then(
      () => {
        this.inviteJoined.emit();
      },
      (error: unknown) => {
        this.toasts.show(
          error instanceof ApiError && error.status === 404
            ? this.transloco.translate('net.invite.ended')
            : error instanceof Error
              ? error.message
              : this.transloco.translate('net.join.failed'),
          'error',
        );
        if (this.editorTest()) {
          this.bridge.cancel();
        } else {
          this.close();
          this.ask(req, projectId);
        }
      },
    );
  }

  get runtime(): RuntimeHostService {
    return this.host;
  }

  get netBridge(): NetUiBridgeService {
    return this.bridge;
  }

  /**
   * Closing hands the keyboard back to the game: the dialog returns focus to the gear, and the
   * canvas is what listens.
   */
  protected openControls(): void {
    void import('../controls/controls.dialog').then((loaded) => {
      this.dialogs.open(loaded.ControlsDialogComponent, { width: '860px' }).closed.subscribe(() => {
        this.focus();
      });
    });
  }

  focus(): void {
    this.canvas().nativeElement.focus({ preventScroll: true });
  }

  /**
   * Starting the game hands it the keyboard unless told not to: the canvas is what listens, and
   * the click left focus on the button. Whatever start was waiting is now done, so a session
   * that turns up later starts nothing a second time.
   */
  private start(takeFocus = true): void {
    this.starting.set(null);
    this.host.play();
    if (takeFocus) {
      this.focus();
    }
  }

  /**
   * A game opened on a session reads that session in `_init`, so it starts once the session is
   * known, which takes an account in good standing. Without one the game starts without it.
   */
  play(): void {
    const invite = this.open();
    if (invite && invite.session === undefined) {
      this.standing.run(
        () => {
          this.starting.set('pressed');
        },
        () => {
          this.start();
        },
      );
      return;
    }
    this.start();
  }

  /** Starts the game without the session the screen was opened on. */
  playAlone(): void {
    this.close();
    this.start();
  }

  resume(): void {
    this.host.resume();
    this.focus();
  }

  restart(): void {
    this.host.restart();
    this.focus();
  }

  /**
   * Fullscreens the frame, not the canvas, so the transport comes with the picture. Compared
   * against this screen's own frame: a page may hold several, and the document's fullscreen element
   * may belong to another.
   */
  protected fullscreen(): void {
    const frame = this.frame().nativeElement;
    if (document.fullscreenElement === frame) {
      void document.exitFullscreen();
    } else {
      void frame.requestFullscreen();
    }
  }
}
