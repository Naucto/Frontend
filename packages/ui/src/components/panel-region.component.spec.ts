import { Component, signal } from '@angular/core';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { PanelRegionComponent } from './panel-region.component';

@Component({
  imports: [PanelRegionComponent],
  template: `
    <nc-panel-region
      [secondaryOpen]="open()"
      [viewportWidth]="viewport()"
      [splitAt]="1602"
      [primaryWidth]="421"
      [secondaryWidth]="401"
      [switchLabel]="label()"
      switchIcon="book-open"
      (switched)="open.set(!open())">
      <p primary>the game</p>
      <p secondary>the reference</p>
    </nc-panel-region>
  `,
})
class Host {
  readonly open = signal(false);
  readonly viewport = signal(1280);
  readonly label = signal('Help (F1)');
}

/** Track widths, in the order the region lays them out: the secondary's, then the primary's. */
function tracks(): number[] {
  return [...document.querySelectorAll('nc-panel-region > div')].map((div) =>
    Number.parseInt((div as HTMLElement).style.width, 10),
  );
}

describe('nc-panel-region', () => {
  it('gives the primary its track and keeps the secondary out of the layout', async () => {
    await render(Host);

    expect(tracks()).toEqual([0, 421]);
    expect(document.querySelector('nc-panel-region > div')).toHaveClass('hidden');
  });

  it('unfolds the secondary beside the primary where there is room for two', async () => {
    const { fixture } = await render(Host);
    fixture.componentInstance.open.set(true);
    fixture.componentInstance.viewport.set(1602);
    fixture.detectChanges();

    expect(tracks()).toEqual([401, 421]);
  });

  it('lends the primary track to the secondary where there is not', async () => {
    const { fixture } = await render(Host);
    fixture.componentInstance.open.set(true);
    fixture.componentInstance.viewport.set(1601);
    fixture.detectChanges();

    // The borrowed track is the primary's width, not the width the secondary would have had.
    expect(tracks()).toEqual([421, 0]);
  });

  /**
   * The primary may hold a running game, a live connection, or a window floating outside the flow,
   * and none of the three survives being rebuilt or having an ancestor set to `display: none`. This
   * is the one thing here whose regression would be silent: a game that restarts raises nothing.
   */
  it('never takes the primary out of the document, whatever the mode', async () => {
    const { fixture } = await render(Host);

    for (const [open, viewport] of [
      [false, 1280],
      [true, 1602],
      [true, 1601],
    ] as const) {
      fixture.componentInstance.open.set(open);
      fixture.componentInstance.viewport.set(viewport);
      fixture.detectChanges();

      expect(screen.getByText('the game')).toBeInTheDocument();
      expect(document.querySelectorAll('nc-panel-region > div')[1]).not.toHaveClass('hidden');
    }
  });

  describe('the tab on its edge', () => {
    const tab = (): HTMLElement => screen.getByRole('button', { name: 'Help (F1)' });

    it('opens the secondary, says so, and closes it on a second press', async () => {
      await render(Host);
      expect(tab()).toHaveAttribute('aria-pressed', 'false');

      await userEvent.click(tab());
      expect(tab()).toHaveAttribute('aria-pressed', 'true');
      expect(tracks()).toEqual([421, 0]);

      await userEvent.click(tab());
      expect(tab()).toHaveAttribute('aria-pressed', 'false');
      expect(tracks()).toEqual([0, 421]);
    });

    it('draws a swap where the secondary takes the place of the primary, an arrow where it comes beside', async () => {
      const { fixture } = await render(Host);
      const arrow = (): string | null | undefined =>
        tab().querySelector('nc-mark path')?.getAttribute('d');
      expect(arrow()).toBeUndefined();

      fixture.componentInstance.viewport.set(1602);
      fixture.detectChanges();
      const towards = arrow();
      expect(towards).toBeTruthy();

      await userEvent.click(tab());
      expect(arrow()).toBeTruthy();
      expect(arrow()).not.toBe(towards);
    });

    it('is left out where there is nothing to switch to', async () => {
      const { fixture } = await render(Host);
      fixture.componentInstance.label.set('');
      fixture.detectChanges();
      expect(screen.queryByRole('button')).toBeNull();
    });
  });
});
