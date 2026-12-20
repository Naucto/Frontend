import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { DeferBlockState, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { render, screen } from '@testing-library/angular';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { testProviders } from '../../testing/providers';
import {
  MiniNetEditorComponent,
  type MiniNetExample,
} from '../mini-editor/mini-net-editor.component';
import { NET_BOTS } from '../mini-editor/net-bots';
import { DocArticleComponent } from './doc-article.component';
import { type ApiEntry, type DocPage, type DocsIndex, DocsService } from './docs.service';

/** The two-screen widget, standing in for the real one, which would mount two engines. */
@Component({
  selector: 'nc-mini-net-editor',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class MiniNetEditorStub {
  readonly example = input.required<MiniNetExample>();
  readonly autoplay = input(true);
}

const fn = (name: string): ApiEntry => ({
  name,
  kind: 'function',
  signature: `${name}()`,
  summary: `What ${name} does.`,
  descriptionHtml: '',
  pictureHtml: '',
  params: [],
  returns: null,
  returnType: null,
  examples: [],
  notes: [],
  since: '',
  seeAlso: [],
});

const card = (name: string): string => `<div class="api-card" data-api="${name}"></div>`;

const article: DocPage = {
  slug: 'api/lua',
  title: 'Lua',
  section: 'api',
  order: 0,
  description: '',
  namespace: 'base',
  lua: null,
  assets: null,
  apis: [],
  examples: [],
  headings: [],
  sections: [],
  html: `<p>Walk a table.</p>${card('pairs')}${card('utf8.len')}${card('gfx.clear')}`,
  text: '',
};

const index: DocsIndex = {
  pages: [article],
  manifest: {
    namespaces: [],
    index: { pairs: fn('pairs'), 'utf8.len': fn('utf8.len'), 'gfx.clear': fn('gfx.clear') },
  },
};

describe('DocArticleComponent', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('draws a card for every name the index holds, bare or with a digit in it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(index)))),
    );
    const { fixture } = await render(DocArticleComponent, {
      providers: testProviders(),
      inputs: { page: article },
      detectChangesOnRender: false,
    });
    await TestBed.inject(DocsService).load();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(screen.getByText('What pairs does.')).toBeTruthy();
    expect(screen.getByText('What utf8.len does.')).toBeTruthy();
    expect(screen.getByText('What gfx.clear does.')).toBeTruthy();
  });

  it('copies a block of code as it was written, and says so on the button', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const code =
      '<div class="doc-code"><pre class="lua"><code>' +
      '<span class="doc-line"><span class="tok-kw">local</span> x = 1</span>\n' +
      '<span class="doc-line">x = x + 1</span></code></pre>' +
      '<button type="button" class="doc-copy" aria-label="Copy code"></button></div>';
    await render(DocArticleComponent, {
      providers: testProviders(),
      inputs: { page: { ...article, html: code } },
    });

    const button = screen.getByRole('button', { name: 'Copy code' });
    button.click();
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith('local x = 1\nx = x + 1');
    expect(button.hasAttribute('data-copied')).toBe(true);
  });

  describe('with an example', () => {
    const listing =
      '<div class="doc-code"><pre class="lua"><code>' +
      '<span class="doc-line">gfx.clear(1)</span></code></pre></div>';
    const tried: DocPage = {
      ...article,
      html: '<p>Before.</p><div class="mini-editor" data-example="0"></div><p>After.</p>',
      examples: [
        {
          lua: 'gfx.clear(1)',
          assets: null,
          tabs: ['code'],
          open: null,
          autoplay: true,
          net: false,
          bot: null,
          listingHtml: listing,
        },
      ],
    };

    it('holds its place for the mini editor until it is scrolled to', async () => {
      const { container } = await render(DocArticleComponent, {
        providers: testProviders(),
        inputs: { page: tried },
      });
      expect(screen.getByText('Before.')).toBeTruthy();
      expect(screen.getByText('After.')).toBeTruthy();
      expect(screen.queryByText('gfx.clear(1)')).toBeNull();
      expect(container.querySelector('.flat-lg')).not.toBeNull();
    });

    it('shows its code instead where no example may run', async () => {
      const { container } = await render(DocArticleComponent, {
        providers: testProviders(),
        inputs: { page: tried, runExamples: false },
      });
      expect(screen.getByText('gfx.clear(1)')).toBeTruthy();
      expect(container.querySelector('nc-mini-editor')).toBeNull();
    });
  });

  describe('with a two-player example', () => {
    const played: DocPage = {
      ...article,
      html: '<p>Before.</p><div class="mini-editor" data-example="0"></div><p>After.</p>',
      examples: [
        {
          lua: 'gfx.clear(1)',
          assets: null,
          tabs: [],
          open: null,
          autoplay: true,
          net: true,
          bot: 'pong',
          listingHtml: '<p>On its page.</p>',
        },
      ],
    };

    it('holds the place of the two-screen widget until it is scrolled to', async () => {
      const { container } = await render(DocArticleComponent, {
        providers: testProviders(),
        inputs: { page: played },
      });
      expect(container.querySelector('nc-mini-editor')).toBeNull();
      expect(container.querySelector('.flat-lg')).not.toBeNull();
    });

    it('runs in the two-screen widget once scrolled to, with the bot its page names', async () => {
      const { fixture } = await render(DocArticleComponent, {
        providers: testProviders(),
        inputs: { page: played },
        deferBlockStates: DeferBlockState.Complete,
        importOverrides: [{ replace: MiniNetEditorComponent, with: MiniNetEditorStub }],
      });
      const widget = fixture.debugElement.query(By.directive(MiniNetEditorStub))
        .componentInstance as MiniNetEditorStub;
      expect(widget.example().lua).toBe('gfx.clear(1)');
      expect(widget.example().bot).toBe(NET_BOTS.pong);
      expect(widget.autoplay()).toBe(true);
      expect(fixture.nativeElement.querySelector('nc-mini-editor')).toBeNull();
    });

    it('shows its code instead where no example may run', async () => {
      const { container } = await render(DocArticleComponent, {
        providers: testProviders(),
        inputs: { page: played, runExamples: false },
      });
      expect(screen.getByText('On its page.')).toBeTruthy();
      expect(container.querySelector('nc-mini-net-editor')).toBeNull();
    });
  });
});
