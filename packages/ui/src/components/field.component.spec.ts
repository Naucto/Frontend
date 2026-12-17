import { Component, signal } from '@angular/core';
import { render, screen } from '@testing-library/angular';

import { FieldComponent } from './field.component';

@Component({
  selector: 'nc-field-host',
  imports: [FieldComponent],
  template: `
    <nc-field label="Password" for="password" required="Required" [hint]="hint()" [error]="error()">
      <input id="password" required aria-describedby="elsewhere" />
    </nc-field>
  `,
})
class HostComponent {
  readonly hint = signal('At least 8 characters');
  readonly error = signal('');
}

describe('FieldComponent', () => {
  it('describes the control by its hint, keeping what else describes it', async () => {
    await render(HostComponent);
    const control = screen.getByLabelText('Password');

    expect(control).toHaveAttribute('aria-describedby', 'elsewhere password-hint');
    expect(control).toHaveAccessibleDescription(/At least 8 characters/);
    expect(control).not.toHaveAttribute('aria-invalid');
    expect(screen.getByText('Required')).toBeVisible();
  });

  it('points the control at its error and marks it refused, until the error goes', async () => {
    const { fixture } = await render(HostComponent);
    const control = screen.getByLabelText('Password');

    fixture.componentInstance.error.set('That password is too short.');
    await fixture.whenStable();
    expect(control).toHaveAttribute('aria-describedby', 'elsewhere password-error');
    expect(control).toHaveAttribute('aria-invalid', 'true');
    expect(control).toHaveAccessibleDescription('That password is too short.');

    fixture.componentInstance.error.set('');
    await fixture.whenStable();
    expect(control).toHaveAttribute('aria-describedby', 'elsewhere password-hint');
    expect(control).not.toHaveAttribute('aria-invalid');
  });
});
