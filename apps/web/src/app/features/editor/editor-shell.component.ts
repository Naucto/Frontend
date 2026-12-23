import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  linkedSignal,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { translateSignal, TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { computeSizeReport, GAME_SIZE_CEILING, KEYS } from '@naucto/engine';
import {
  ButtonDirective,
  DialogService,
  DisabledScopeDirective,
  ErrorStateComponent,
  IconComponent,
  LcdComponent,
  LogoComponent,
  NoticeComponent,
  PanelRegionComponent,
  RailComponent,
  type RailItem,
  SkipLinkComponent,
  ToastService,
  ToggleComponent,
} from '@naucto/ui';
import { filter } from 'rxjs';

import { ActivityService } from '../../core/analytics/activity.service';
import { AuthStore } from '../../core/auth/auth.store';
import { PresenceStore } from '../../core/presence/presence.store';
import { injectPageTitle } from '../../core/seo/page-title';
import { DocsService } from '../../shared/docs/docs.service';
import { EditorModeService } from '../../shared/editing/editor-mode.service';
import { FeedbackStore } from '../../shared/feedback/feedback.store';
import { ReportProblemButtonComponent } from '../../shared/feedback/report-problem-button.component';
import { RuntimeHostService } from '../../shared/game-screen/runtime-host.service';
import { SuspensionBandComponent } from '../../shared/moderation/suspension-band.component';
import { UserAvatarComponent } from '../../shared/user-avatar.component';
import { yTextField } from '../../shared/yjs/y-signal';
import { AccountMenuComponent } from '../shell/account-menu.component';
import { CommandPaletteShortcutDirective } from '../shell/command-palette-shortcut.directive';
import { NotificationsBellComponent } from '../shell/notifications-bell.component';
import { ThemeSwitchComponent } from '../shell/theme-switch.component';
import { ArtStore } from './art/art.store';
import { ConsoleColumnComponent } from './console/console-column.component';
import { DiffStore } from './diff/diff.store';
import { DiffReviewComponent } from './diff/diff-review.component';
import { DocPaneComponent } from './docs/doc-pane.component';
import { DocRequestService } from './docs/doc-request.service';
import { PublishDialogComponent } from './game/publish.dialog';
import { ShareDialogComponent } from './game/share.dialog';
import { VersionsPopoverComponent } from './game/versions-popover.component';
import { MapStore } from './map/map.store';
import { OpenOnDesktopComponent } from './open-on-desktop.component';
import { ReadOnlyBandComponent } from './read-only-band.component';
import { SoundStore } from './sound/sound.store';
import { ClipboardStore } from './state/clipboard.store';
import { EditorRuntimeService } from './state/editor-runtime.service';
import {
  CONSOLE_WIDTH,
  type EditorTab,
  EditorUiStore,
  REFERENCE_SPLIT_BREAKPOINT,
  REFERENCE_WIDTH,
} from './state/editor-ui.store';
import { HostElectionService } from './work-session/host-election.service';
import { SessionPresenceService } from './work-session/session-presence.service';
import { SessionSaveService } from './work-session/session-save.service';
import { WorkSessionService } from './work-session/work-session.service';

const TABS: readonly EditorTab[] = ['game', 'code', 'art', 'map', 'sound', 'net'];
const isTab = (segment: string | undefined): segment is EditorTab =>
  TABS.includes(segment as EditorTab);

const RAIL: Omit<RailItem<EditorTab>, 'label'>[] = [
  { value: 'game', icon: 'save' },
  { value: 'code', icon: 'code' },
  { value: 'art', icon: 'image' },
  { value: 'map', icon: 'map' },
  { value: 'sound', icon: 'music' },
  { value: 'net', icon: 'users' },
];

/**
 * The editor: top bar, left tool rail, routed workspace, right console column.
 * The screen is always on — the runtime lives here, not in a tab.
 */
@Component({
  selector: 'nc-editor-shell',
  imports: [
    SkipLinkComponent,
    RouterLink,
    RouterOutlet,
    TranslocoDirective,
    UserAvatarComponent,
    ButtonDirective,
    DisabledScopeDirective,
    ErrorStateComponent,
    IconComponent,
    LcdComponent,
    NoticeComponent,
    PanelRegionComponent,
    RailComponent,
    AccountMenuComponent,
    NotificationsBellComponent,
    ConsoleColumnComponent,
    OpenOnDesktopComponent,
    DiffReviewComponent,
    DocPaneComponent,
    VersionsPopoverComponent,
    LogoComponent,
    ReadOnlyBandComponent,
    ReportProblemButtonComponent,
    SuspensionBandComponent,
    ThemeSwitchComponent,
    ToggleComponent,
  ],
  providers: [
    EditorModeService,
    WorkSessionService,
    SessionSaveService,
    HostElectionService,
    SessionPresenceService,
    EditorUiStore,
    RuntimeHostService,
    EditorRuntimeService,
    ArtStore,
    ClipboardStore,
    DiffStore,
    DocRequestService,
    MapStore,
    SoundStore,
  ],
  templateUrl: './editor-shell.component.html',
  hostDirectives: [CommandPaletteShortcutDirective],
  // `block` is load-bearing: a ResizeObserver reports a 0-wide content box for an inline element,
  // so an inline host measures 0 into the store whatever the window is.
  host: {
    class: 'block',
    '(document:keydown)': 'onShortcut($event)',
    '(window:beforeunload)': 'session.onBeforeUnload($event)',
    '(window:pagehide)': 'session.onPageHide($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class EditorShellComponent implements OnInit {
  readonly id = input.required<string>();
  private readonly presence = inject(PresenceStore);
  private readonly activity = inject(ActivityService);
  private readonly feedback = inject(FeedbackStore);
  private readonly docs = inject(DocsService);
  private readonly docRequests = inject(DocRequestService);
  private readonly editorRuntime = inject(EditorRuntimeService);
  protected readonly session = inject(WorkSessionService);
  protected readonly mode = inject(EditorModeService);
  private readonly saves = inject(SessionSaveService);
  private readonly sessionPresence = inject(SessionPresenceService);
  protected readonly ui = inject(EditorUiStore);
  protected readonly diff = inject(DiffStore);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStore);
  private readonly dialogs = inject(DialogService);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Built once the session is ready, and the skip link with it. */
  protected readonly workspace = viewChild<ElementRef<HTMLElement>>('workspace');
  protected readonly rail = computed<RailItem<EditorTab>[]>(() =>
    RAIL.map((item) => ({
      ...item,
      label: this.transloco.translate(`editor.rail.${item.value}`),
      peers: this.sessionPresence
        .peersIn(item.value)
        .map((peer) => ({ id: peer.clientId, name: peer.name, colour: peer.colour })),
      count: this.diff.counts()[item.value],
    })),
  );
  /**
   * The name and the summary as the GAME tab edits them.
   *
   * They live in the document long before they reach the server, so a gate reading the server's
   * copy called a summary missing while its author was looking at the one they had just typed.
   */
  private readonly draftName = yTextField(
    this.session.game,
    this.session.doc.getText(KEYS.projectName),
  );
  private readonly draftSummary = yTextField(
    this.session.game,
    this.session.doc.getText(KEYS.shortDescription),
  );
  // Trimmed after the fallback, as the publish check reads it: a name of spaces is no name.
  protected readonly gameName = computed(() =>
    (this.draftName() || (this.session.project()?.name ?? '')).trim(),
  );
  /**
   * The active tab's label. A signal, because a deep link can open the game before the catalogue
   * has loaded, and a translation asked for then is its key.
   */
  private readonly tabName = translateSignal(computed(() => `editor.rail.${this.ui.activeTab()}`));
  /** Moves, debounced, with any change to the document, which no signal reports by itself. */
  private readonly docTick = signal(0);
  /**
   * Latched once the workspace has been built wide enough: from then on a narrow window hides it,
   * because tearing it down would cold-start the game the console runs.
   */
  protected readonly workspaceBuilt = linkedSignal<boolean, boolean>({
    source: () => this.session.status() === 'ready' && !this.ui.tooNarrow(),
    computation: (now, prev) => (prev?.value ?? false) || now,
  });
  protected readonly consoleWidth = computed(() =>
    this.ui.activeTab() === 'code' ? CONSOLE_WIDTH : 0,
  );

  /**
   * Not the same question as whether the track has a width. Where the reference has borrowed it the
   * track is as wide as ever, and the console is not the thing standing in it.
   */
  protected readonly consoleShown = computed(
    () => this.ui.activeTab() === 'code' && this.ui.columnMode() !== 'swap',
  );

  protected readonly REFERENCE_WIDTH = REFERENCE_WIDTH;
  protected readonly REFERENCE_SPLIT_BREAKPOINT = REFERENCE_SPLIT_BREAKPOINT;

  /**
   * F1 opens the docs, on the symbol under the caret, and closes them; Ctrl/⌘-K focuses the doc
   * search. Bound on the document, so on a tab with no reference the keystroke goes on to the
   * window, where the command palette answers it.
   */
  protected onShortcut(event: KeyboardEvent): void {
    // A keydown the browser makes up itself, as autofill does, carries no `key`.
    if (event.key === undefined) {
      return;
    }
    if (this.ui.activeTab() !== 'code') {
      return;
    }
    const meta = event.ctrlKey || event.metaKey;
    if (event.key === 'F1') {
      // The game's canvas claims every key it hears, and keeps this one only while it plays.
      if (event.defaultPrevented && this.editorRuntime.host()?.state() === 'running') {
        return;
      }
      event.preventDefault();
      if (event.repeat) {
        return;
      }
      const from = event.target as Node;
      const workspace = this.workspace()?.nativeElement;
      const symbol = this.editorRuntime.symbolAtCursor?.() ?? null;
      // Pressed in the code on another function than the last one asked for, it moves the open pane.
      const moves =
        symbol !== null &&
        symbol !== this.docRequests.requested().name &&
        this.docs.lookup(symbol) !== null &&
        !!workspace?.contains(from);
      if (this.ui.referenceOpen() && !moves) {
        this.ui.setReferenceOpen(false);
        // A pane that goes with the focus inside it would leave the keyboard nowhere.
        if (from instanceof Element && from.closest('nc-doc-pane')) {
          workspace?.focus();
        }
        return;
      }
      this.ui.setReferenceOpen(true);
      if (symbol) {
        this.docRequests.show(symbol);
      }
      return;
    }
    if (meta && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.ui.setReferenceOpen(true);
      this.docRequests.focusSearch();
    }
  }

  ngOnInit(): void {
    void this.session.open(this.id());
  }

  constructor() {
    // The game's name is text a collaborator wrote: joined here, never given to the catalogue as a
    // parameter, so nothing in it is read as a placeholder.
    injectPageTitle(() => (this.gameName() ? `${this.gameName()}, ${this.tabName()}` : null));
    const openedAt = Date.now();
    inject(DestroyRef).onDestroy(() => {
      // Looking at a game is not a session of making one, so it earns no rating prompt.
      if (!this.session.preview()) {
        this.feedback.noteEditorLeft(Date.now() - openedAt);
      }
    });
    // BUILDING presence, so a friend sees "building Ferry Click" while the editor is open.
    effect((onCleanup) => {
      const projectId = this.id();
      // Only a live session builds: until it is open it may still turn out to be a game looked
      // at, which tells no friend and claims no activity.
      if (!this.live()) {
        return;
      }
      this.presence.announce({ kind: 'BUILDING', projectId });
      const release = this.activity.claim({ state: 'BUILDING' });
      onCleanup(() => {
        this.presence.announce({ kind: 'IDLE' });
        release();
      });
    });
    // Signed out from elsewhere and in again over the game: what waited is saved, and only for
    // whoever was making it.
    const opener = this.auth.userId();
    effect(() => {
      const reader = this.auth.userId();
      if (reader === null) {
        return;
      }
      if (reader !== opener) {
        void this.router.navigateByUrl('/hub');
      } else if (untracked(this.saves.dirty)) {
        void this.saves.save().catch(() => undefined);
      }
    });
    // The room is told which player this editor's game is at the table, for as long as it is.
    effect(() => {
      this.sessionPresence.setPlayer(this.editorRuntime.bridge()?.session()?.selfPlayer ?? null);
    });
    effect(() => {
      const tab = this.ui.activeTab();
      if (tab !== 'sound') {
        this.sessionPresence.setView({ tab });
      }
    });
    this.ui.setViewportWidth(window.innerWidth);
    this.ui.setViewportHeight(window.innerHeight);
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box?.width) {
        this.ui.setViewportWidth(box.width);
      }
      if (box?.height) {
        this.ui.setViewportHeight(box.height);
      }
    });
    ro.observe(this.host.nativeElement);
    let tickTimer: ReturnType<typeof setTimeout> | null = null;
    const onDocUpdate = (): void => {
      if (tickTimer) {
        return;
      }
      tickTimer = setTimeout(() => {
        tickTimer = null;
        this.docTick.update((count) => count + 1);
      }, 1000);
    };
    this.session.doc.on('update', onDocUpdate);
    inject(DestroyRef).onDestroy(() => {
      void this.session.close();
      ro.disconnect();
      this.session.doc.off('update', onDocUpdate);
      if (tickTimer) {
        clearTimeout(tickTimer);
      }
    });
    // The active tab follows the URL so deep links and back/forward stay in sync.
    const syncTab = (): void => {
      const seg = this.router.url.split('?')[0]?.split('/').pop();
      if (isTab(seg)) {
        this.ui.setTab(seg);
      }
    };
    syncTab();
    this.router.events
      .pipe(
        filter((routerEvent) => routerEvent instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(syncTab);
  }

  protected go(tab: EditorTab | undefined): void {
    if (!tab) {
      return;
    }
    void this.router.navigate(['/edit', this.id(), tab]);
  }

  protected share(): void {
    this.dialogs.open(ShareDialogComponent, {
      data: { session: this.session, saves: this.saves, presence: this.sessionPresence },
      ariaLabel: this.transloco.translate('share.title'),
    });
  }

  /** Whether moderation withholds the game: it still opens and saves, and cannot be published. */
  protected readonly hidden = computed(() => !!this.session.project()?.hiddenAt);

  /**
   * The name and the summary as the GAME tab edits them: they live in the document long before they
   * reach the server.
   */
  protected readonly publishBlockedBy = computed<string | null>(() => {
    this.docTick();
    if (this.hidden()) {
      return 'editor.publishBlockedHidden';
    }
    // The server's cap on the stored document is left to the dialog, which can say what it means.
    if (computeSizeReport(this.session.game).total > GAME_SIZE_CEILING) {
      return 'editor.publishBlockedSize';
    }
    const summary = this.draftSummary() || (this.session.project()?.shortDesc ?? '');
    return this.gameName() && summary.trim() ? null : 'editor.publishBlockedFields';
  });

  /** Whether the session opened at all: the header offers SHARE and PUBLISH only then. */
  protected readonly live = computed(
    () => this.session.status() === 'ready' && !this.session.preview(),
  );

  /** Collaborators other than us, for the presence stack. */
  protected readonly others = computed(() =>
    this.sessionPresence.collaborators().filter((collaborator) => !collaborator.isSelf),
  );

  protected publish(): void {
    this.dialogs
      .open(PublishDialogComponent, {
        data: { session: this.session, saves: this.saves },
        ariaLabel: this.transloco.translate('editor.publishDialog.title'),
      })
      .closed.subscribe((ok) => {
        if (ok) {
          this.toasts.show(this.transloco.translate('editor.game.published'), 'success');
        }
      });
  }
}
