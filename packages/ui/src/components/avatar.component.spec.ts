import { render, screen } from '@testing-library/angular';

import { AvatarComponent } from './avatar.component';

describe('AvatarComponent', () => {
  it('keeps the type scale for the initial of a small box', async () => {
    await render(AvatarComponent, { inputs: { name: 'Quentin', size: 84 } });
    expect(screen.getByText('Q').style.fontSize).toBe('');
  });

  it('grows the initial with a large box, on the face’s eight-pixel grid', async () => {
    await render(AvatarComponent, { inputs: { name: 'Quentin', size: 176 } });
    expect(screen.getByText('Q').style.fontSize).toBe('80px');
  });
});
