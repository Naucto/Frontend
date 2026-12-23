import { DOCUMENT } from '@angular/common';
import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { type UserSummaryDto, workSessionControllerGetInfo } from '@naucto/api-client';
import { DialogService, ToastService } from '@naucto/ui';
import { firstValueFrom } from 'rxjs';

import { ApiError, unwrap } from '../../../core/api/api-errors';
import { AuthStore } from '../../../core/auth/auth.store';
import { readJson, remove, STORAGE_KEYS, writeJson } from '../../../core/storage/local-storage';
import { nameOf } from '../../../shared/friends/named-person';
import type { BlockedInsideAnswer, BlockedInsideData } from './blocked-inside.dialog';
import type { SessionProject } from './session-save.service';

/** How long a read made on the way into a project may hold up the way in. */
export const CHECK_TIMEOUT_MS = 5000;
/** A page back later than this was not reloaded: the browser reopened a tab closed long ago. */
const RELOAD_MS = 60_000;
const HERE_TOO_TOAST_MS = 10_000;

/** What lets the editor into a project without asking. */
export interface Pass {
  /** The project as it was just read, or null when it has to be read again. */
  project: SessionProject | null;
  /** The people the viewer was already warned about. */
  told: readonly string[];
}

/** One stay in a project's live session, kept by the tab so that a reload goes on with it. */
interface Visit {
  projectId: string;
  told: string[];
  /** When the page went away, a reload being the one way it comes back to the same visit. */
  leftAt: number | null;
}

const reloaded = (): boolean =>
  (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)
    ?.type === 'reload';

/**
 * Warns the viewer that somebody they blocked sees them in a project: a question before they go
 * in, a toast once they are inside. Whoever is blocked has nothing to notice: the check joins no
 * session, and what they are sent does not depend on it.
 */
@Injectable({ providedIn: 'root' })
export class BlockedInside {
  private readonly auth = inject(AuthStore);
  private readonly dialogs = inject(DialogService);
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  /** Left by the route's guard for the editor the same navigation builds. */
  private pass: (Pass & { projectId: string }) | null = null;
  private visit: Visit | null = null;
  private readonly shown: number[] = [];

  /** Whether the tab is looked at: a toast in one that is not would be gone before it is read. */
  readonly watched = signal(this.document.visibilityState !== 'hidden');

  constructor() {
    this.document.addEventListener('visibilitychange', () => {
      this.watched.set(this.document.visibilityState !== 'hidden');
    });
  }

  /**
   * The people the viewer blocked who are in the project now. When the server cannot say, all who
   * work on it, as people who may be: going in unasked would show the viewer to them, and a
   * refusal would lock the viewer out.
   */
  private async inside(
    project: SessionProject,
  ): Promise<{ people: UserSummaryDto[]; sure: boolean }> {
    const { blockedMembers } = project;
    // Absent on a server that does not know blocking.
    if (!blockedMembers?.length) {
      return { people: [], sure: true };
    }
    try {
      const { users } = unwrap(
        await workSessionControllerGetInfo({
          path: { id: project.id },
          signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        }),
      );
      return { people: blockedMembers.filter(({ id }) => users.includes(id)), sure: true };
    } catch (error) {
      // No session: nobody is in the project.
      return error instanceof ApiError && error.status === 404
        ? { people: [], sure: true }
        : { people: blockedMembers, sure: false };
    }
  }

  private store(visit: Visit): void {
    this.visit = visit;
    writeJson(STORAGE_KEYS.editorVisit, visit, sessionStorage);
  }

  /**
   * Lets the viewer into a project, asking first when somebody they blocked is inside. Answers
   * `back` when they would rather not, and `away` when they are already going elsewhere, which
   * `wanted` tells of the waits before the question.
   */
  async ask(project: SessionProject, wanted: () => boolean): Promise<Pass | 'back' | 'away'> {
    const { people, sure } = await this.inside(project);
    if (!people.length) {
      return { project, told: [] };
    }
    const [{ BlockedInsideDialog, listNames }] = await Promise.all([
      import('./blocked-inside.dialog'),
      // Opened at its address, the project may answer before the catalogue has.
      firstValueFrom(this.transloco.selectTranslation()),
    ]);
    if (!wanted()) {
      return 'away';
    }
    // A page reloaded on the question asks it again. Asked from inside another project, the visit
    // there goes on, since the viewer may well stay.
    if (!this.visit) {
      remove(STORAGE_KEYS.editorVisit, sessionStorage);
    }
    const key = !sure ? 'titleUnsure' : people.length > 1 ? 'titleMany' : 'title';
    const title = this.transloco.translate(`editor.blockedInside.${key}`, {
      names: listNames(people),
      game: project.name,
    });
    const answer = await firstValueFrom(
      this.dialogs.open<
        InstanceType<typeof BlockedInsideDialog>,
        BlockedInsideData,
        BlockedInsideAnswer
      >(BlockedInsideDialog, {
        data: {
          title,
          projectId: project.id,
          people,
          mine: project.creator.id === this.auth.userId(),
        },
        ariaLabel: title,
      }).closed,
    );
    return answer === 'open'
      ? // Read again: the question may have stood for a while, and people been removed in it.
        { project: null, told: people.map(({ id }) => id) }
      : (answer ?? 'back');
  }

  /**
   * What lets the page into the project it was loaded on: the visit it was on when it was reloaded,
   * or nothing. Asked by the first navigation alone, since any other left that visit.
   */
  resume(projectId: string): Pass | null {
    const visit = readJson<Visit | null>(STORAGE_KEYS.editorVisit, null, sessionStorage);
    if (
      visit?.projectId === projectId &&
      visit.leftAt !== null &&
      Date.now() - visit.leftAt < RELOAD_MS &&
      reloaded()
    ) {
      return { project: null, told: visit.told };
    }
    this.leave();
    return null;
  }

  leavePass(projectId: string, pass: Pass | null): void {
    this.pass = pass && { ...pass, projectId };
  }

  takePass(projectId: string): Pass | null {
    const pass = this.pass;
    this.pass = null;
    return pass?.projectId === projectId ? pass : null;
  }

  /** The viewer is in the project's session from here on, until `leave`. */
  enter(projectId: string, told: readonly string[]): void {
    this.store({ projectId, told: [...told], leftAt: null });
  }

  /** The page goes away with the viewer still inside, for good or to be loaded again. */
  pause(): void {
    if (this.visit) {
      this.store({ ...this.visit, leftAt: Date.now() });
    }
  }

  leave(): void {
    this.visit = null;
    remove(STORAGE_KEYS.editorVisit, sessionStorage);
    for (const id of this.shown.splice(0)) {
      this.toasts.dismiss(id);
    }
  }

  /**
   * Says, once a visit for each, that these people the viewer blocked are in the project too. Keeps
   * it for when the tab is looked at again, which `watched` tells the caller of.
   */
  tell(people: readonly UserSummaryDto[]): void {
    if (!this.watched()) {
      return;
    }
    for (const person of people) {
      if (!this.visit || this.visit.told.includes(person.id)) {
        continue;
      }
      this.store({ ...this.visit, told: [...this.visit.told, person.id] });
      this.shown.push(
        this.toasts.show(
          this.transloco.translate('editor.blockedInside.hereToo'),
          'warning',
          HERE_TOO_TOAST_MS,
          {
            title: this.transloco.translate('editor.blockedInside.hereTooTitle', {
              name: nameOf(person),
            }),
            action: {
              label: this.transloco.translate('editor.blockedInside.leave'),
              run: () => void this.router.navigate(['/games']),
            },
          },
        ),
      );
    }
  }
}
