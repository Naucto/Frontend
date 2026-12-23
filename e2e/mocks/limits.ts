import type { Page } from '@playwright/test';

/** Thirty seconds without an answer, or the five of a second read, passed at once. */
export const hurryLimits = (page: Page): Promise<void> =>
  page.addInitScript(() => {
    const real = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => real(ms === 30_000 ? 1000 : ms === 5000 ? 1500 : ms);
  });
