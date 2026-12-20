import { Component, signal } from '@angular/core';
import { fireEvent, render, screen } from '@testing-library/angular';

import { DropZoneDirective } from './drop-zone.directive';

@Component({
  imports: [DropZoneDirective],
  template: `
    <div ncDropZone #zone="ncDropZone" data-testid="zone" (dropped)="files.set($event)">
      <span>{{ zone.over() ? 'over' : 'idle' }}</span>
    </div>
  `,
})
class HostComponent {
  readonly files = signal<File[]>([]);
}

function transfer(files: File[], types = ['Files']): { dataTransfer: Partial<DataTransfer> } {
  return { dataTransfer: { types, files: files as unknown as FileList, dropEffect: 'none' } };
}

describe('DropZoneDirective', () => {
  it('shows it is held over while files cross its children, and hands on what is dropped', async () => {
    const { fixture } = await render(HostComponent);
    const zone = screen.getByTestId('zone');
    const child = screen.getByText('idle');
    const file = new File(['x'], 'game.ncto');

    fireEvent.dragEnter(zone, transfer([]));
    fireEvent.dragEnter(child, transfer([]));
    fireEvent.dragLeave(zone, transfer([]));
    expect(zone).toHaveAttribute('data-drop-over');
    expect(screen.getByText('over')).toBeInTheDocument();

    fireEvent.drop(child, transfer([file]));
    expect(zone).not.toHaveAttribute('data-drop-over');
    expect(fixture.componentInstance.files()).toEqual([file]);
  });

  it('lets a drag that carries no file pass unseen', async () => {
    const { fixture } = await render(HostComponent);
    const zone = screen.getByTestId('zone');

    fireEvent.dragEnter(zone, transfer([], ['text/plain']));
    expect(zone).not.toHaveAttribute('data-drop-over');
    fireEvent.drop(zone, transfer([], ['text/plain']));
    expect(fixture.componentInstance.files()).toEqual([]);
  });
});
