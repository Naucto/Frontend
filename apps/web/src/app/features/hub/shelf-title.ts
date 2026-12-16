import type { TranslocoService } from '@jsverse/transloco';

import type { HubPeriod } from '../../shared/queries/hub.queries';

const TAG_KEY = 'tag:';

/** The tag a shelf key names; null for a shelf that is not a tag's. */
export function shelfTag(key: string): string | null {
  return key.startsWith(TAG_KEY) ? key.slice(TAG_KEY.length) : null;
}

export const capitalised = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * What a shelf is called: a tag's shelf by its tag, the others by their name, which says the
 * `period` of a shelf shown over one.
 */
export function shelfTitle(key: string, transloco: TranslocoService, period?: HubPeriod): string {
  const tag = shelfTag(key);
  if (tag !== null) {
    return capitalised(tag);
  }
  return transloco.translate(period ? `hub.shelf.${key}Over.${period}` : `hub.shelf.${key}`);
}
