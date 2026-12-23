import { ToastService } from '@naucto/ui';
import { render, type RenderResult, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { type OutsideProof } from '../../core/auth/oauth/oauth-provider';
import { testProviders } from '../../testing/providers';
import { ProviderProofsComponent } from './provider-proofs.component';

const proof: OutsideProof = { google: { code: 'c', codeVerifier: 'v' } };

describe('ProviderProofsComponent', () => {
  const accept = vi.fn<(given: OutsideProof) => Promise<void>>();
  const accepted = vi.fn();
  let answer: (given: OutsideProof) => void;

  const mount = async (): Promise<RenderResult<ProviderProofsComponent>> => {
    const view = await render(ProviderProofsComponent, {
      inputs: { methods: ['google'], accept },
      on: { accepted },
      providers: [
        ...testProviders(),
        { provide: AuthStore, useValue: {} },
        { provide: ToastService, useValue: { show: vi.fn() } },
        {
          provide: OAuthService,
          useValue: {
            providers: () => [
              { id: 'google', label: 'Elsewhere', mark: { grid: [1, 1], rects: [] } },
            ],
            prove: () =>
              new Promise<OutsideProof>((resolve) => {
                answer = resolve;
              }),
          },
        },
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Continue with Elsewhere' }));
    return view;
  };
  const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  beforeEach(() => {
    accept.mockReset().mockResolvedValue(undefined);
    accepted.mockReset();
  });

  it('hands over the proof, then says it was taken', async () => {
    await mount();
    answer(proof);
    await settled();

    expect(accept).toHaveBeenCalledWith(proof);
    expect(accepted).toHaveBeenCalledOnce();
  });

  it('drops a proof that comes once the host has put the buttons down', async () => {
    const { fixture } = await mount();
    fixture.componentRef.setInput('disabled', true);
    answer(proof);
    await settled();

    expect(accept).not.toHaveBeenCalled();
  });

  it('says nothing of a proof taken after it is gone', async () => {
    let take: () => void = () => undefined;
    accept.mockReturnValue(
      new Promise((resolve) => {
        take = resolve;
      }),
    );
    const { fixture } = await mount();
    answer(proof);
    await settled();
    expect(accept).toHaveBeenCalledOnce();

    fixture.destroy();
    take();
    await settled();
    expect(accepted).not.toHaveBeenCalled();
  });
});
