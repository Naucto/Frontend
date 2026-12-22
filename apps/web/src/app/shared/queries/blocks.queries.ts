import { type BlockedPeopleDto, blocksControllerList } from '@naucto/api-client';
import {
  type CreateQueryResult,
  injectQuery,
  keepPreviousData,
} from '@tanstack/angular-query-experimental';

import { unwrap } from '../../core/api/api-errors';
import { qk } from './query-keys';

/** One page of the people the viewer blocked, the latest first. */
export function injectBlockedPeople(
  page: () => number,
  enabled: () => boolean,
): CreateQueryResult<BlockedPeopleDto> {
  return injectQuery(() => {
    // Not read again in the request: a page is asked again after the reader has moved to another.
    const asked = page();
    return {
      queryKey: qk.blocks(asked),
      queryFn: async () => unwrap(await blocksControllerList({ query: { page: asked } })),
      enabled: enabled(),
      placeholderData: keepPreviousData,
    };
  });
}
