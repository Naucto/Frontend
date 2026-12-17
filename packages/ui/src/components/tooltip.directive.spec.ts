import { Component } from '@angular/core';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { TooltipDirective, tooltipParagraphs } from './tooltip.directive';

@Component({
  selector: 'nc-tooltip-host',
  imports: [TooltipDirective],
  template: `
    <button type="button" ncTooltip="Kick this player" [tooltipDelay]="10">Kick</button>
  `,
})
class HostComponent {}

/** The overlay lives outside the fixture, so ask the document rather than the container. */
const panelCount = (): number => document.querySelectorAll('.cdk-overlay-pane').length;

/** Long enough for a 10 ms tooltip to have opened, short enough to keep the suite quick. */
const pastTheDelay = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 40));

describe('TooltipDirective', () => {
  it('opens after the delay and closes on mouseleave', async () => {
    await render(HostComponent);
    const trigger = screen.getByRole('button', { name: 'Kick' });

    await userEvent.hover(trigger);
    expect(panelCount()).toBe(0);

    await pastTheDelay();
    expect(panelCount()).toBe(1);

    await userEvent.unhover(trigger);
    expect(panelCount()).toBe(0);
  });

  /**
   * A pointer landing on the host fires mouseenter and then focus; a second timer armed there would
   * outlive the teardown and attach a panel with no anchor.
   */
  it('leaves nothing behind when the host is destroyed between hover and open', async () => {
    const { fixture } = await render(HostComponent);
    const trigger = screen.getByRole('button', { name: 'Kick' });

    await userEvent.hover(trigger);
    trigger.focus();

    fixture.destroy();
    await pastTheDelay();

    expect(panelCount()).toBe(0);
  });

  it('opens once when hover and focus land together', async () => {
    await render(HostComponent);
    const trigger = screen.getByRole('button', { name: 'Kick' });

    await userEvent.hover(trigger);
    trigger.focus();
    await pastTheDelay();

    expect(panelCount()).toBe(1);
  });

  /** A popover moves focus into its panel and back to its trigger: that is not a keyboard asking. */
  it('opens on keyboard focus and not on focus a script moved', async () => {
    const matches = vi.spyOn(Element.prototype, 'matches');
    await render(HostComponent);
    const trigger = screen.getByRole('button', { name: 'Kick' });

    matches.mockImplementation(() => false);
    trigger.focus();
    await pastTheDelay();
    expect(panelCount()).toBe(0);

    trigger.blur();
    matches.mockImplementation((selector) => selector === ':focus-visible');
    trigger.focus();
    await pastTheDelay();
    expect(panelCount()).toBe(1);

    matches.mockRestore();
  });
});

@Component({
  selector: 'nc-help-tooltip-host',
  imports: [TooltipDirective],
  template: `
    <button
      type="button"
      ncTooltip="Slots your game plays with \`sound.play_sfx(slot)\`.

Click one to fill it."
      tooltipTitle="SFX slots"
      [tooltipDelay]="10">
      Help
    </button>
  `,
})
class HelpHostComponent {}

describe('TooltipDirective after a press', () => {
  it('stays away until the pointer has left and come back', async () => {
    await render(HostComponent);
    const trigger = screen.getByRole('button', { name: 'Kick' });

    await userEvent.hover(trigger);
    await pastTheDelay();
    await userEvent.click(trigger);
    await pastTheDelay();
    expect(panelCount()).toBe(0);

    await userEvent.unhover(trigger);
    await userEvent.hover(trigger);
    await pastTheDelay();
    expect(panelCount()).toBe(1);
  });
});

describe('TooltipPanelComponent', () => {
  it('sets a titled text as paragraphs with its identifiers in code', async () => {
    await render(HelpHostComponent);
    await userEvent.hover(screen.getByRole('button', { name: 'Help' }));
    await pastTheDelay();

    const panel = screen.getByRole('tooltip');
    expect(panel).toHaveTextContent('SFX slots');
    expect(panel.querySelectorAll('p')).toHaveLength(2);
    expect(panel.querySelector('code')).toHaveTextContent('sound.play_sfx(slot)');
    // The heading is the frame's first child: beside the paragraphs, not one of them.
    const heading = panel.firstElementChild?.firstElementChild;
    expect(heading).toHaveTextContent('SFX slots');
    expect(heading?.querySelector('p')).toBeNull();
  });
});

describe('tooltipParagraphs', () => {
  it('keeps a plain line as one paragraph of one run', () => {
    expect(tooltipParagraphs('Kick this player')).toEqual([
      [{ code: false, text: 'Kick this player' }],
    ]);
  });

  it('splits on blank lines and on backticks', () => {
    expect(tooltipParagraphs('Read `a.b`.\n\n\nThen `c`')).toEqual([
      [
        { code: false, text: 'Read ' },
        { code: true, text: 'a.b' },
        { code: false, text: '.' },
      ],
      [
        { code: false, text: 'Then ' },
        { code: true, text: 'c' },
      ],
    ]);
  });
});
