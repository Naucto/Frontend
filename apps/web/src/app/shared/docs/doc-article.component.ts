import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { TranslocoService } from '@jsverse/transloco';

import { MiniEditorComponent } from '../mini-editor/mini-editor.component';
import {
  MiniNetEditorComponent,
  type MiniNetExample,
} from '../mini-editor/mini-net-editor.component';
import { NET_BOTS } from '../mini-editor/net-bots';
import { ApiCardComponent } from './api-card.component';
import { copyCodeOnClick } from './copy-code';
import { type ApiEntry, type DocExample, type DocPage, DocsService } from './docs.service';

type Segment =
  | { kind: 'html'; html: SafeHtml }
  | { kind: 'api'; entry: ApiEntry }
  | { kind: 'example'; example: DocExample; listing: SafeHtml }
  | { kind: 'net'; example: MiniNetExample; autoplay: boolean; listing: SafeHtml };

/**
 * Renders a built page: HTML chunks interleaved with live API cards and the examples it runs, where
 * the page asked for them.
 */
@Component({
  selector: 'nc-doc-article',
  imports: [ApiCardComponent, MiniEditorComponent, MiniNetEditorComponent],
  templateUrl: './doc-article.component.html',
  host: { class: 'block', '(click)': 'onClick($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocArticleComponent {
  readonly page = input.required<DocPage>();
  readonly insertable = input(false);
  readonly insert = output<ApiEntry>();
  /**
   * Run each example in a mini editor, or show its code where a second game must not run: the
   * editor's DOC pane, beside the game being made.
   */
  readonly runExamples = input(true, { transform: booleanAttribute });
  /** A link to /learn/… or an api ref was clicked. */
  readonly navigate = output<string>();
  private readonly docs = inject(DocsService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly i18n = inject(TranslocoService);

  protected readonly segments = computed<Segment[]>(() => {
    const out: Segment[] = [];
    // Any name the build wrote; `lookup` drops one the index does not hold. Lua's base functions
    // carry no namespace and `utf8` has a digit, so the name is not narrowed to `ns.fn`.
    const re =
      /<div class="api-card" data-api="([\w.]+)"><\/div>|<div class="mini-editor" data-example="(\d+)"><\/div>/g;
    const { html, examples } = this.page();
    let last = 0;
    for (const match of html.matchAll(re)) {
      if (match.index > last) {
        out.push({
          kind: 'html',
          html: this.sanitizer.bypassSecurityTrustHtml(html.slice(last, match.index)),
        });
      }
      const [, api, example] = match;
      const entry = api === undefined ? null : this.docs.lookup(api);
      const tried = example === undefined ? undefined : examples[Number(example)];
      if (entry) {
        out.push({ kind: 'api', entry });
      } else if (tried?.net) {
        out.push({
          kind: 'net',
          example: {
            lua: tried.lua,
            assets: tried.assets,
            ...(tried.bot && NET_BOTS[tried.bot] ? { bot: NET_BOTS[tried.bot] } : {}),
          },
          autoplay: tried.autoplay,
          listing: this.sanitizer.bypassSecurityTrustHtml(tried.listingHtml),
        });
      } else if (tried) {
        out.push({
          kind: 'example',
          example: tried,
          listing: this.sanitizer.bypassSecurityTrustHtml(tried.listingHtml),
        });
      }
      last = match.index + match[0].length;
    }
    if (last < html.length) {
      out.push({ kind: 'html', html: this.sanitizer.bypassSecurityTrustHtml(html.slice(last)) });
    }
    return out;
  });

  protected onClick(event: MouseEvent): void {
    if (copyCodeOnClick(event, this.i18n.translate('docs.codeCopied'))) {
      return;
    }
    const anchor = (event.target as HTMLElement).closest('a');
    // A link that asks for a tab of its own gets one: an example's way, from the DOC pane, to the
    // page where it runs.
    if (!anchor || anchor.target === '_blank') {
      return;
    }
    const api = anchor.dataset.api;
    const href = anchor.getAttribute('href') ?? '';
    if (api) {
      event.preventDefault();
      this.navigate.emit(api);
    } else if (href.startsWith('/')) {
      event.preventDefault();
      this.navigate.emit(href);
    }
  }
}
