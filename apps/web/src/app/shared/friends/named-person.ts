/** Somebody a screen names, and may act on. */
export interface NamedPerson {
  id: string;
  username: string;
  nickname?: string | null;
}

export function nameOf(person: NamedPerson): string {
  return person.nickname?.length ? person.nickname : person.username;
}
