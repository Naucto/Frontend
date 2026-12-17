import { InteractivityChecker } from '@angular/cdk/a11y';
import { Component, Injectable, signal } from '@angular/core';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { PopoverDirective } from './popover.directive';

@Component({
  selector: 'nc-popover-host',
  imports: [PopoverDirective],
  template: `
    <button type="button" [ncPopover]="menu" [(popoverOpen)]="open">Account</button>
    <ng-template #menu>
      <div>
        <a href="#settings" (click)="open.set(false)">Settings</a>
        <button type="button">Sign out</button>
      </div>
    </ng-template>
  `,
})
class HostComponent {
  readonly open = signal(false);
}

/** jsdom lays nothing out, so the checker would find every item hidden and none to focus. */
@Injectable()
class LaidOutChecker extends InteractivityChecker {
  override isVisible(): boolean {
    return true;
  }
}

/** The overlay lives outside the fixture, so ask the document rather than the container. */
const panelCount = (): number => document.querySelectorAll('.cdk-overlay-pane').length;

describe('PopoverDirective', () => {
  it('opens and closes from the trigger', async () => {
    await render(HostComponent);
    const trigger = screen.getByRole('button', { name: 'Account' });

    await userEvent.click(trigger);
    expect(panelCount()).toBe(1);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(trigger);
    expect(panelCount()).toBe(0);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  /**
   * A parent's write to the model must detach the overlay, not only move the signal: an attached
   * overlay keeps its backdrop over the page.
   */
  it('detaches the overlay when the parent closes it', async () => {
    const { fixture } = await render(HostComponent);
    await userEvent.click(screen.getByRole('button', { name: 'Account' }));
    expect(panelCount()).toBe(1);

    fixture.componentInstance.open.set(false);
    await fixture.whenStable();

    expect(panelCount()).toBe(0);
    expect(screen.getByRole('button', { name: 'Account' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('attaches the overlay when the parent opens it', async () => {
    const { fixture } = await render(HostComponent);
    expect(panelCount()).toBe(0);

    fixture.componentInstance.open.set(true);
    await fixture.whenStable();

    expect(panelCount()).toBe(1);
  });

  /** Picking an item is the real path: it navigates *and* asks the panel to go away. */
  it('closes when an item inside the panel writes the model', async () => {
    await render(HostComponent);
    await userEvent.click(screen.getByRole('button', { name: 'Account' }));

    await userEvent.click(screen.getByRole('link', { name: 'Settings' }));

    expect(panelCount()).toBe(0);
  });

  /** A panel left out of the tab order puts its items after the whole page for a keyboard. */
  it('moves the focus to the first item, keeps Tab inside and gives it back on Escape', async () => {
    const { fixture } = await render(HostComponent, {
      providers: [{ provide: InteractivityChecker, useClass: LaidOutChecker }],
    });
    const trigger = screen.getByRole('button', { name: 'Account' });
    trigger.focus();

    await userEvent.keyboard('{Enter}');
    await fixture.whenStable();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveFocus();

    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Sign out' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    expect(panelCount()).toBe(0);
    expect(trigger).toHaveFocus();
  });
});
