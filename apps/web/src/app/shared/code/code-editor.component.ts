import {
  ChangeDetectionStrategy,
  Component,
  effect,
  type ElementRef,
  inject,
  input,
  output,
  untracked,
  viewChild,
} from '@angular/core';
import { closeBrackets } from '@codemirror/autocomplete';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { type Diagnostic, linter, lintGutter } from '@codemirror/lint';
import {
  findNext,
  findPrevious,
  getSearchQuery,
  highlightSelectionMatches,
  replaceAll,
  replaceNext,
  search,
  SearchQuery,
  selectMatches,
  setSearchQuery,
} from '@codemirror/search';
import {
  Compartment,
  EditorState,
  type Extension,
  RangeSet,
  RangeSetBuilder,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  gutterLineClass,
  GutterMarker,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  tooltips,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import { TranslocoDirective } from '@jsverse/transloco';
import type { EngineError, MigrationWarning } from '@naucto/engine';
import type { PresenceColour } from '@naucto/ui';
import { yCollab, ySyncAnnotation, yUndoManagerKeymap } from 'y-codemirror.next';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';

import { DocsService } from '../docs/docs.service';
import { EditorModeService } from '../editing/editor-mode.service';
import { luaHover } from './lua-docs';
import { luaAutocomplete, luaLanguage } from './lua-language';
import { type LocalSignature, luaSignatureHelp } from './signature-help';
import { naucto_highlight, nauctoTheme } from './theme';

export interface CursorInfo {
  line: number;
  col: number;
}

export interface SearchTerms {
  search: string;
  replace: string;
  caseSensitive: boolean;
  regexp: boolean;
  wholeWord: boolean;
}

/**
 * What the editor is given to write with, by whether the mode writes. Closed, it still selects,
 * finds and follows what collaborators type, since a change Yjs brings is not one made here; and
 * it has no undo keys, which write the text themselves without going through the editor.
 */
function writability(canWrite: boolean): Extension {
  return canWrite
    ? keymap.of(yUndoManagerKeymap)
    : [
        EditorState.readOnly.of(true),
        EditorState.changeFilter.of(
          (transaction) => transaction.annotation(ySyncAnnotation) !== undefined,
        ),
      ];
}

/**
 * On a few thousand lines the browser's own thumb is some 18 px long. A thumb is given a least
 * length by the WebKit pseudo-elements alone, and styling one part of the bar is styling them all.
 */
const longThumb = EditorView.theme({
  '.cm-scroller::-webkit-scrollbar': { width: '15px', height: '15px' },
  '.cm-scroller::-webkit-scrollbar-track, .cm-scroller::-webkit-scrollbar-corner': {
    background: 'var(--nc-line)',
  },
  '.cm-scroller::-webkit-scrollbar-thumb': {
    minWidth: '96px',
    minHeight: '96px',
    border: '3px solid transparent',
    background: 'var(--nc-ink-3) padding-box',
  },
});

function contentLabel(label: string): Extension {
  return EditorView.contentAttributes.of({ 'aria-label': label });
}

let nextId = 0;

/** CodeMirror 6 bound to a Y.Text through y-codemirror.next (collaborator carets included). */
@Component({
  selector: 'nc-code-editor',
  imports: [TranslocoDirective],
  template: `
    <div #host class="h-full"></div>
    <span *transloco="let t" [id]="leaveHintId" class="sr-only">
      {{ t('editor.code.leaveHint') }}
    </span>
  `,
  host: { class: 'block h-full min-h-0' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CodeEditorComponent {
  private readonly docs = inject(DocsService);
  private readonly mode = inject(EditorModeService);

  readonly text = input.required<Y.Text>();
  /** What a screen reader calls the text area: which file it holds. */
  readonly label = input.required<string>();
  readonly awareness = input<Awareness | null>(null);
  readonly colour = input<PresenceColour>('sky');
  readonly userName = input('you');
  readonly error = input<EngineError | null>(null);
  /** What the upgrade could not rewrite in this file, shown on the line it was left on. */
  readonly warnings = input<readonly MigrationWarning[]>([]);
  /** What the project declares, for calls the documentation has never heard of. */
  readonly locals = input<readonly LocalSignature[]>([]);
  /**
   * How much of the right edge the caret keeps clear of, where something stands over the code. It
   * then stands over the scrollbar too, whose thumb is kept long enough not to be lost under it.
   * Read once, when the editor is mounted: a later value is not followed.
   */
  readonly clearRight = input(0);
  readonly cursor = output<CursorInfo>();
  /** Mod-f was pressed in the editor. */
  readonly findRequested = output();
  readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  protected readonly leaveHintId = `nc-code-editor-leave-${String(nextId++)}`;

  private view: EditorView | null = null;
  /** What Mod-z walks back: yCollab's own, held so a write made for the reader can leave it. */
  private undo: Y.UndoManager | null = null;
  /**
   * The last query handed to the library, kept because its commands answer an unset or
   * unparseable one by opening CodeMirror's own search panel — a second find bar under ours.
   */
  private query: SearchQuery | null = null;

  /** Replaces the selection with `text`; false where there is no editor or it may not write. */
  insert(text: string): boolean {
    const view = this.view;
    if (!view || !this.mode.canWrite()) {
      return false;
    }
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
    });
    view.focus();
    return true;
  }

  /**
   * Selects `from` to `to`, or writes `text` there with the caret after it, without taking the
   * focus or scrolling: for a page that types in the editor itself while the reader only looks.
   * The write is not the reader's to undo, so the undo history starts after it. False where there
   * is no editor or it may not write.
   */
  typeAt(from: number, to: number, text?: string): boolean {
    const view = this.view;
    if (!view || !this.mode.canWrite()) {
      return false;
    }
    view.dispatch(
      text === undefined
        ? { selection: { anchor: from, head: to } }
        : { changes: { from, to, insert: text }, selection: { anchor: from + text.length } },
    );
    this.undo?.clear();
    return true;
  }

  /**
   * What to look for. The searching itself stays the library's — cursors over a document several
   * people are editing at once is not a thing to write twice.
   */
  setSearch(terms: SearchTerms): void {
    this.query = new SearchQuery(terms);
    this.view?.dispatch({ effects: setSearchQuery.of(this.query) });
  }

  findNext(): void {
    this.run(findNext);
  }

  findPrevious(): void {
    this.run(findPrevious);
  }

  selectAllMatches(): void {
    this.run(selectMatches);
  }

  replaceOne(): void {
    this.run(replaceNext);
  }

  replaceEvery(): void {
    this.run(replaceAll);
  }

  /**
   * Without taking the focus: the caret stays in the find bar, so the next arrow, or the next
   * letter, goes where the reader is looking. drawSelection() paints the match it lands on
   * whether the editor is focused or not.
   */
  private run(command: (view: EditorView) => boolean): void {
    const view = this.view;
    if (!view || !this.query?.valid) {
      return;
    }
    command(view);
  }

  /** The whole dotted name the caret is in or beside ( */
  symbolAtCursor(): string | null {
    const view = this.view;
    if (!view) {
      return null;
    }
    const pos = view.state.selection.main.head;
    const line = view.state.doc.lineAt(pos);
    const text = line.text;
    const isWord = (char: string): boolean => /[A-Za-z0-9_.]/.test(char);
    let start = pos - line.from;
    let end = start;
    while (start > 0 && isWord(text[start - 1] ?? '')) {
      start--;
    }
    while (end < text.length && isWord(text[end] ?? '')) {
      end++;
    }
    const word = text.slice(start, end).replace(/^\.+|\.+$/g, '');
    return word || null;
  }
  private readonly lintCompartment = new Compartment();
  private readonly errorLineCompartment = new Compartment();
  private readonly writeCompartment = new Compartment();
  private readonly labelCompartment = new Compartment();

  constructor() {
    effect((cleanup) => {
      const text = this.text();
      const awareness = this.awareness();
      untracked(() => {
        this.mount(text, awareness);
      });
      cleanup(() => {
        this.view?.destroy();
        this.view = null;
        this.undo?.destroy();
        this.undo = null;
      });
    });
    // Presence is a tint on a caret, not an edit: it is republished without touching the view, so
    // a collaborator joining cannot cost the reader their caret, selection, scroll or undo.
    effect(() => {
      const awareness = this.awareness();
      const hex = presenceHex(this.colour());
      const name = this.userName();
      untracked(() => {
        awareness?.setLocalStateField('user', { name, color: hex, colorLight: `${hex}33` });
      });
    });
    // The manifest may land after the reader has stopped typing, and nothing else would ask the
    // signature help to look again — hence a transaction that changes nothing.
    effect(() => {
      if (this.docs.ready()) {
        this.view?.dispatch({});
      }
    });
    effect(() => {
      const label = this.label();
      this.view?.dispatch({ effects: this.labelCompartment.reconfigure(contentLabel(label)) });
    });
    effect(() => {
      const canWrite = this.mode.canWrite();
      this.view?.dispatch({ effects: this.writeCompartment.reconfigure(writability(canWrite)) });
    });
    effect(() => {
      const err = this.error();
      const warnings = this.warnings();
      const view = this.view;
      if (!view) {
        return;
      }
      view.dispatch({
        effects: [
          this.lintCompartment.reconfigure(this.lintSource(err, warnings)),
          this.errorLineCompartment.reconfigure(errorLineHighlight(err?.line ?? null)),
        ],
      });
    });
  }

  private lintSource(
    err: EngineError | null,
    warnings: readonly MigrationWarning[],
  ): ReturnType<typeof linter> {
    return linter(
      (view): Diagnostic[] => {
        const doc = view.state.doc;
        const lineAt = (at: number): { from: number; to: number } =>
          doc.line(Math.min(Math.max(1, at), doc.lines));
        const diagnostics: Diagnostic[] = warnings
          .filter((warning) => warning.line !== undefined)
          .map((warning) => ({
            ...lineAt(warning.line ?? 1),
            severity: 'warning',
            message: warning.message,
          }));
        if (err?.line) {
          const { from, to } = lineAt(err.line);
          diagnostics.push({
            from,
            to,
            severity: 'error',
            message: err.message.replace(/^Runtime error: /, ''),
          });
        }
        return diagnostics;
      },
      { delay: 0 },
    );
  }

  private mount(text: Y.Text, awareness: Awareness | null): void {
    this.view?.destroy();
    this.undo?.destroy();
    this.undo = new Y.UndoManager(text);
    const clearRight = untracked(this.clearRight);
    const extensions = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      highlightSelectionMatches(),
      // The library's search *state*, without its search *bar*: every find and replace command is
      // wrapped in a guard that opens the panel when that state is absent, so the panel is always
      // built and never shown. A query that reaches a command is already valid, so the node handed
      // to createPanel is a throwaway.
      search({
        createPanel: () => ({ dom: document.createElement('div') }),
        scrollToMatch: (range) =>
          EditorView.scrollIntoView(range, clearRight ? { xMargin: clearRight } : {}),
      }),
      searchMatchHighlight,
      lintGutter(),
      this.lintCompartment.of(this.lintSource(this.error(), this.warnings())),
      this.errorLineCompartment.of(errorLineHighlight(this.error()?.line ?? null)),
      // Up and down, a tooltip has the part of the scroller the window shows: on the last line in
      // view the window has room below that the editor does not, and a short completion list
      // would open over the status bar rather than above the line. Sideways it has the window, so
      // the completion's doc panel and the hover card can spread over the console.
      tooltips({
        tooltipSpace: (view) => {
          const { clientWidth, clientHeight } = view.dom.ownerDocument.documentElement;
          const { top, bottom } = view.scrollDOM.getBoundingClientRect();
          return {
            top: Math.max(top, 0),
            bottom: Math.min(bottom, clientHeight),
            left: 0,
            right: clientWidth,
          };
        },
      }),
      luaLanguage,
      luaAutocomplete(() => this.docs.namespaces()),
      luaHover(
        (name) => this.docs.lookup(name),
        (ns) => this.docs.peers(ns),
      ),
      luaSignatureHelp(
        (name) => this.docs.lookup(name),
        (ns) => this.docs.peers(ns),
        () => this.locals(),
      ),
      syntaxHighlighting(naucto_highlight),
      nauctoTheme,
      // The margin of the caret and not `scrollMargins`, which also widens the edge where a
      // selection being dragged starts to scroll the code, all the way down it.
      // The room is on the lines rather than on the text as a whole, so that the active line's
      // ground still runs from end to end.
      ...(clearRight
        ? [
            EditorView.cursorScrollMargin.of({ x: clearRight, y: 5 }),
            EditorView.theme({ '.cm-line': { paddingRight: `${String(clearRight)}px` } }),
            longThumb,
          ]
        : []),
      // Ours first: the array is tried in order, so Mod-f is claimed before the browser's own
      // find bar.
      keymap.of([
        {
          key: 'Mod-f',
          preventDefault: true,
          run: () => {
            this.findRequested.emit();
            return true;
          },
        },
        { key: 'Mod-g', preventDefault: true, run: findNext },
        { key: 'Shift-Mod-g', preventDefault: true, run: findPrevious },
        ...defaultKeymap,
        indentWithTab,
      ]),
      // Tab indents, so Escape is the way out: the next Tab or Shift+Tab moves focus on instead.
      // The way stays open, however long a screen reader takes to say so, until another key is
      // typed or the field is left. Observed rather than bound, so it holds even when Escape also
      // closes a completion or drops a selection.
      EditorView.domEventObservers({
        keydown: (event, view) => {
          if (event.key === 'Escape') {
            view.setTabFocusMode(true);
          } else if (!['Tab', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
            view.setTabFocusMode(false);
          }
        },
        blur: (_event, view) => {
          view.setTabFocusMode(false);
        },
      }),
      EditorView.contentAttributes.of({ 'aria-describedby': this.leaveHintId }),
      EditorState.tabSize.of(2),
      EditorView.updateListener.of((update) => {
        if (update.selectionSet || update.docChanged) {
          const pos = update.state.selection.main.head;
          const line = update.state.doc.lineAt(pos);
          this.cursor.emit({ line: line.number, col: pos - line.from + 1 });
        }
      }),
    ];
    extensions.push(
      yCollab(text, awareness, { undoManager: this.undo }),
      this.writeCompartment.of(writability(untracked(this.mode.canWrite))),
      this.labelCompartment.of(contentLabel(untracked(this.label))),
    );
    void this.docs.load();
    this.view = new EditorView({
      state: EditorState.create({ doc: text.toString(), extensions }),
      parent: this.host().nativeElement,
    });
    // A remount starts from a state that knows no query, so the last one is handed over again.
    if (this.query) {
      this.view.dispatch({ effects: setSearchQuery.of(this.query) });
    }
  }
}

/**
 * The library draws its matches only while its own panel is open, and that panel is the one thing
 * this editor never shows. The same query is read back from the state and marked here instead,
 * over what is on screen, with the match the caret sits on told apart from the others.
 */
const searchMatchHighlight: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(private readonly view: EditorView) {
      this.decorations = this.highlight();
    }

    update(viewUpdate: ViewUpdate): void {
      if (
        viewUpdate.docChanged ||
        viewUpdate.selectionSet ||
        viewUpdate.viewportChanged ||
        getSearchQuery(viewUpdate.state) !== getSearchQuery(viewUpdate.startState)
      ) {
        this.decorations = this.highlight();
      }
    }

    private highlight(): DecorationSet {
      const { state } = this.view;
      const query = getSearchQuery(state);
      if (!query.valid) {
        return Decoration.none;
      }
      const { from: selFrom, to: selTo } = state.selection.main;
      const builder = new RangeSetBuilder<Decoration>();
      for (const { from, to } of this.view.visibleRanges) {
        const matches = query.getCursor(state, from, to);
        for (let match = matches.next(); !match.done; match = matches.next()) {
          const selected = match.value.from === selFrom && match.value.to === selTo;
          builder.add(match.value.from, match.value.to, selected ? selectedMatchMark : matchMark);
        }
      }
      return builder.finish();
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/**
 * The caret colour as y-codemirror.next needs it: it writes it into an inline style, so the value
 * has to be a literal — read from the token rather than copied in here, where a copy would go stale
 * in silence.
 */
function presenceHex(colour: PresenceColour): string {
  return getComputedStyle(document.documentElement)
    .getPropertyValue(`--color-presence-${colour}`)
    .trim();
}

const matchMark = Decoration.mark({ class: 'cm-searchMatch' });
const selectedMatchMark = Decoration.mark({ class: 'cm-searchMatch cm-searchMatch-selected' });

/**
 * Tints the failing line and its gutter number, which is what makes an error legible at a glance;
 * the dotted underline alone is easy to miss.
 */
function errorLineHighlight(line: number | null): Extension {
  if (line === null) {
    return [];
  }
  const mark = Decoration.line({ class: 'cm-error-line' });
  return [
    EditorView.decorations.compute([], (state) => {
      if (line < 1 || line > state.doc.lines) {
        return Decoration.none;
      }
      return Decoration.set([mark.range(state.doc.line(line).from)]);
    }),
    gutterLineClass.compute([], (state) => {
      if (line < 1 || line > state.doc.lines) {
        return RangeSet.empty as RangeSet<GutterMarker>;
      }
      return RangeSet.of<GutterMarker>([errorGutterMarker.range(state.doc.line(line).from)]);
    }),
  ];
}

const errorGutterMarker = new (class extends GutterMarker {
  override elementClass = 'cm-error-line';
})();
