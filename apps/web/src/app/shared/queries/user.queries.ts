import { type TranslocoService } from '@jsverse/transloco';
import {
  authControllerGetPasswordPolicy,
  type MeDto,
  type PasswordPolicyDto,
  userControllerGetMe,
  userPublicControllerGetPublicProfile,
} from '@naucto/api-client';
import { type CreateQueryResult, injectQuery } from '@tanstack/angular-query-experimental';

import { unwrap } from '../../core/api/api-errors';
import { qk } from './query-keys';

export function injectUserAvatar(id: () => string | null): CreateQueryResult<string | null> {
  return injectQuery(() => ({
    queryKey: qk.userAvatar(id()),
    enabled: id() !== null,
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const current = id();
      if (current === null) {
        return null;
      }
      const res = unwrap(await userPublicControllerGetPublicProfile({ path: { id: current } }));
      return res.data.profileImageUrl ?? null;
    },
  }));
}

/** The account's own settings, whether it has a password among them. */
export function injectMe(): CreateQueryResult<MeDto> {
  return injectQuery(() => ({
    queryKey: qk.me(),
    queryFn: async () => unwrap(await userControllerGetMe()),
    retry: false,
  }));
}

/**
 * The password rule as the API states it, so no form keeps a second copy of the numbers. Asked for
 * only while `wanted` holds: most visits never choose a password. A failure leaves no data, and the
 * server still enforces the rule.
 */
export function injectPasswordPolicy(wanted: () => boolean): CreateQueryResult<PasswordPolicyDto> {
  return injectQuery(() => ({
    queryKey: qk.passwordPolicy(),
    enabled: wanted(),
    staleTime: 10 * 60 * 1000,
    retry: false,
    queryFn: async () => unwrap(await authControllerGetPasswordPolicy()),
  }));
}

/** The policy put into words for a form's hint; empty until it is known. */
export function passwordHint(
  policy: PasswordPolicyDto | undefined,
  i18n: TranslocoService,
): string {
  return policy
    ? i18n.translate('auth.passwordHint', {
        length: policy.minLength,
        classes: policy.minCharacterClasses,
      })
    : '';
}
