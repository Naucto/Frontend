import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { projectControllerFindOne } from '@naucto/api-client';

import { unwrap } from '../../../core/api/api-errors';
import { AuthStore } from '../../../core/auth/auth.store';
import { EDITOR_MIN_WIDTH } from '../state/editor-ui.store';
import { BlockedInside, CHECK_TIMEOUT_MS } from './blocked-inside.service';

/** Where nobody goes back to: the pages one is sent through to sign in. */
const PASSED_THROUGH = /^\/(sign-in|oauth)\b/;

/**
 * Asks, over the page the viewer comes from, before a project where somebody they blocked is.
 *
 * With no such page (the editor opened at its address, or reloaded), or while nothing would join the session (a
 * window too narrow, a suspended account, a project that could not be read), it lets through:
 * `WorkSessionService.open` holds the same question, and is what no way in goes round.
 */
export const blockedInsideGuard: CanActivateFn = async (route) => {
  const router = inject(Router);
  const auth = inject(AuthStore);
  const inside = inject(BlockedInside);
  const id = route.paramMap.get('id') ?? '';
  inside.leavePass(id, router.navigated ? null : inside.resume(id));
  if (
    !router.navigated ||
    PASSED_THROUGH.test(router.url) ||
    window.innerWidth < EDITOR_MIN_WIDTH ||
    auth.suspension()
  ) {
    return true;
  }
  const navigation = router.currentNavigation()?.id;
  let project;
  try {
    project = unwrap(
      await projectControllerFindOne({
        path: { id },
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      }),
    );
  } catch {
    return true;
  }
  const answer = await inside.ask(project, () => router.currentNavigation()?.id === navigation);
  if (typeof answer === 'string') {
    return false;
  }
  inside.leavePass(id, answer);
  return true;
};
