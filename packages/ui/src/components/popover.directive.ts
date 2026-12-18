import { type FocusTrap, FocusTrapFactory } from '@angular/cdk/a11y';
import { Overlay, type OverlayRef } from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import type { TemplateRef } from '@angular/core';
import {
  DestroyRef,
  Directive,
  effect,
  ElementRef,
  inject,
  input,
  model,
  ViewContainerRef,
} from '@angular/core';

export type PopoverAlign = 'start' | 'center' | 'end';

/**
 * Anchored floating panel (versions, account, notifications, doc hover cards).
 * Usage: <button [ncPopover]="tpl" [(popoverOpen)]="open">…</button> <ng-template #tpl>…</ng-template>
 * Opening moves the focus into the panel and keeps Tab inside it; closing (backdrop click, Escape,
 * the model) gives it back to the trigger.
 */
@Directive({
  selector: '[ncPopover]',
  host: {
    '(click)': 'toggle()',
    '[attr.aria-expanded]': 'popoverOpen()',
    'aria-haspopup': 'dialog',
  },
})
export class PopoverDirective {
  readonly ncPopover = input.required<TemplateRef<unknown>>();
  readonly popoverAlign = input<PopoverAlign>('start');
  readonly popoverOpen = model(false);
  /**
   * Off for a trigger that keeps the focus while its panel is open, as a combobox does: it points
   * at an option with `aria-activedescendant` and the keys go to the trigger.
   */
  readonly popoverTakesFocus = input(true);

  private readonly overlay = inject(Overlay);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly vcr = inject(ViewContainerRef);
  private readonly focusTraps = inject(FocusTrapFactory);
  private ref: OverlayRef | null = null;
  private trap: FocusTrap | null = null;

  constructor() {
    // `popoverOpen` is two-way, so a parent may write it; the overlay has to follow that write, or
    // it stays attached with its backdrop over the page.
    effect(() => {
      const wanted = this.popoverOpen();
      // Also the guard against re-entry: open()/close() write the model themselves.
      if (wanted === (this.ref !== null)) {
        return;
      }
      if (wanted) {
        this.open();
      } else {
        this.close();
      }
    });

    inject(DestroyRef).onDestroy(() => {
      this.close();
    });
  }

  toggle(): void {
    if (this.ref) {
      this.close();
    } else {
      this.open();
    }
  }

  open(): void {
    if (this.ref) {
      return;
    }
    const x = this.popoverAlign();
    const position = this.overlay
      .position()
      .flexibleConnectedTo(this.host)
      .withPositions([
        { originX: x, originY: 'bottom', overlayX: x, overlayY: 'top', offsetY: 6 },
        { originX: x, originY: 'top', overlayX: x, overlayY: 'bottom', offsetY: -6 },
      ]);
    this.ref = this.overlay.create({
      positionStrategy: position,
      hasBackdrop: true,
      backdropClass: 'cdk-overlay-transparent-backdrop',
      scrollStrategy: this.overlay.scrollStrategies.reposition(),
    });
    this.ref.backdropClick().subscribe(() => {
      this.close();
    });
    this.ref.keydownEvents().subscribe((event) => {
      if (event.key === 'Escape') {
        this.close();
      }
    });
    this.ref.attach(new TemplatePortal(this.ncPopover(), this.vcr));
    this.popoverOpen.set(true);
    if (this.popoverTakesFocus()) {
      const pane = this.ref.overlayElement;
      this.trap = this.focusTraps.create(pane);
      // A panel with nothing to tab to (an empty list) still takes the focus, or Tab from the
      // trigger walks the page behind it.
      pane.tabIndex = -1;
      void this.trap.focusInitialElementWhenReady().then((moved) => {
        if (!moved && this.ref?.overlayElement === pane) {
          pane.focus({ preventScroll: true });
        }
      });
    }
  }

  close(): void {
    if (!this.ref) {
      return;
    }
    this.trap?.destroy();
    this.trap = null;
    this.ref.dispose();
    this.ref = null;
    this.popoverOpen.set(false);
    this.host.nativeElement.focus({ preventScroll: true });
  }
}
