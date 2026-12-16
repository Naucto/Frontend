import type { ChangeItem } from '@naucto/engine';

interface FieldWords {
  change: ChangeItem;
  before: string;
  after: string;
}

/** A setting in words, as it is struck or written beside its decision. */
export function fieldText(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map(fieldText).join(', ');
  }
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value) || '-'
    : '-';
}

/** The size and the name of a sheet or a map, where they change, in words. */
export function fieldsOf(items: readonly ChangeItem[]): FieldWords[] {
  return items.flatMap((change): FieldWords[] => {
    switch (change.type) {
      case 'sheet-size':
      case 'map-size':
        return [
          {
            change,
            before: `${String(change.before.width)} × ${String(change.before.height)}`,
            after: `${String(change.after.width)} × ${String(change.after.height)}`,
          },
        ];
      case 'sheet-name':
      case 'map-name':
        return [{ change, before: change.before || '-', after: change.after || '-' }];
      default:
        return [];
    }
  });
}
