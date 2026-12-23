import { type ReauthenticationRequiredDto, type SignInMethod } from '@naucto/api-client';

import { ApiError } from '../api/api-errors';

/**
 * What the account can prove itself with, when the server refused a sensitive change because the
 * last sign-in is too old. Null for any other failure.
 */
export function methodsAsked(error: unknown): readonly SignInMethod[] | null {
  return error instanceof ApiError && error.code === 'REAUTHENTICATION_REQUIRED'
    ? (error.body as ReauthenticationRequiredDto).methods
    : null;
}
