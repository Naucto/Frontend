import { NgTemplateOutlet } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  type CommentResponseDto,
  projectCommentControllerCreateComment,
  projectCommentControllerCreateReply,
  projectCommentControllerDeleteComment,
  projectCommentControllerGetComments,
} from '@naucto/api-client';
import {
  AvatarComponent,
  ButtonDirective,
  ChipComponent,
  DialogService,
  EmptyStateComponent,
  InputDirective,
  MarkComponent,
  NoticeComponent,
  RelativeTimePipe,
  SkeletonComponent,
  ToastService,
} from '@naucto/ui';
import {
  injectInfiniteQuery,
  injectMutation,
  QueryClient,
} from '@tanstack/angular-query-experimental';

import { unwrap } from '../../../core/api/api-errors';
import { AuthStore } from '../../../core/auth/auth.store';
import { FeaturesService } from '../../../core/config/features.service';
import { CommentBubbleComponent } from '../../../shared/comments/comment-bubble.component';
import { PersonBlock } from '../../../shared/friends/person-block.service';
import { PersonMenuComponent } from '../../../shared/friends/person-menu.component';
import { ContentFlagLauncher } from '../../../shared/moderation/content-flag-launcher.service';
import { GoodStandingAction } from '../../../shared/moderation/good-standing-action';
import { qk } from '../../../shared/queries/query-keys';

const PAGE = 20;
const MAX_LEN = 500;

@Component({
  selector: 'nc-comments',
  imports: [
    NgTemplateOutlet,
    FormsModule,
    TranslocoDirective,
    AvatarComponent,
    ButtonDirective,
    ChipComponent,
    EmptyStateComponent,
    InputDirective,
    MarkComponent,
    NoticeComponent,
    RelativeTimePipe,
    SkeletonComponent,
    CommentBubbleComponent,
    PersonMenuComponent,
  ],
  templateUrl: './comments.component.html',
  styleUrl: '../../../shared/comments/speech-tail.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommentsComponent {
  readonly projectId = input.required<string>();
  readonly authorId = input<string | null>(null);
  protected readonly auth = inject(AuthStore);
  private readonly qc = inject(QueryClient);
  private readonly toasts = inject(ToastService);
  private readonly dialogs = inject(DialogService);
  private readonly transloco = inject(TranslocoService);
  private readonly features = inject(FeaturesService);
  private readonly flags = inject(ContentFlagLauncher);
  private readonly standing = inject(GoodStandingAction);
  private readonly blocks = inject(PersonBlock);
  protected readonly maxLen = MAX_LEN;
  protected draft = '';
  protected replyDraft = '';
  protected readonly replyTo = signal<string | null>(null);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly replyField = viewChild<ElementRef<HTMLTextAreaElement>>('replyField');
  /** The Reply button that opened the field: a reply given up hands the focus back to it. */
  private replyOpener: HTMLElement | null = null;

  /** Every page asked for so far, read again together: nothing folds back when they are. */
  protected readonly query = injectInfiniteQuery(() => ({
    queryKey: qk.comments(this.projectId()),
    initialPageParam: 1,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await projectCommentControllerGetComments({
          path: { projectId: this.projectId() },
          query: { page: pageParam, limit: PAGE, sort: 'newest' },
        }),
      ),
    getNextPageParam: (last): number | undefined =>
      last.page * PAGE < last.total ? last.page + 1 : undefined,
  }));
  protected readonly total = computed(() => this.query.data()?.pages.at(-1)?.total ?? 0);
  /** One posted meanwhile moves the others down, and the first of a page can come twice. */
  protected readonly comments = computed(() => {
    const read = (this.query.data()?.pages ?? []).flatMap((page) => page.comments);
    return [...new Map(read.map((comment) => [comment.id, comment])).values()];
  });

  constructor() {
    afterRenderEffect(() => {
      if (this.replyTo() !== null) {
        this.replyField()?.nativeElement.focus();
      }
    });
  }

  /**
   * Pages being read again are let finish first: asking for one more would drop that, and put it
   * after the ones from before, with whoever was just blocked still in them.
   */
  protected async loadMore(): Promise<void> {
    if (this.query.isRefetching()) {
      await this.query.fetchNextPage({ cancelRefetch: false });
    }
    await this.query.fetchNextPage({ cancelRefetch: false });
  }

  protected readonly posting = injectMutation(() => ({
    mutationFn: async (content: string) =>
      unwrap(
        await projectCommentControllerCreateComment({
          path: { projectId: this.projectId() },
          body: { content },
        }),
      ),
    onSuccess: () => {
      this.draft = '';
      return this.refresh();
    },
    onError: (error: unknown) => {
      this.fail(error);
    },
  }));

  protected post(): void {
    const text = this.draft.trim();
    if (!text) {
      return;
    }
    this.standing.run(() => {
      this.posting.mutate(text);
    });
  }

  protected cancelReply(): void {
    this.replyTo.set(null);
    this.replyOpener?.focus();
  }

  protected toggleReply(commentId: string, opener: HTMLElement): void {
    if (this.replyTo() === commentId) {
      this.cancelReply();
      return;
    }
    this.replyOpener = opener;
    this.replyTo.set(commentId);
  }

  protected postReply(commentId: string): void {
    const text = this.replyDraft.trim();
    if (!text) {
      return;
    }
    this.standing.run(() => {
      void this.sendReply(commentId, text);
    });
  }

  /** An Enter that repeats was held since it pressed Reply, and says nothing about the text here. */
  protected sendOnEnter(event: Event, commentId: string): void {
    event.preventDefault();
    if (!(event as KeyboardEvent).repeat) {
      this.postReply(commentId);
    }
  }

  private async sendReply(commentId: string, text: string): Promise<void> {
    try {
      unwrap(
        await projectCommentControllerCreateReply({
          path: { projectId: this.projectId(), commentId },
          body: { content: text },
        }),
      );
    } catch (error) {
      this.fail(error);
      return;
    }
    this.replyDraft = '';
    this.replyTo.set(null);
    await this.refresh();
  }

  protected async remove(commentId: string): Promise<void> {
    const confirmed = await this.dialogs.confirmDanger({
      title: this.transloco.translate('comments.deleteTitle'),
      message: this.transloco.translate('comments.deleteMessage'),
      confirmLabel: this.transloco.translate('comments.delete'),
    });
    if (!confirmed) {
      return;
    }
    try {
      unwrap(
        await projectCommentControllerDeleteComment({
          path: { projectId: this.projectId(), commentId },
        }),
      );
    } catch (error) {
      this.fail(error);
      return;
    }
    await this.refresh();
  }

  /** A comment that still reads, written by someone else: nobody reports or blocks themselves. */
  private isSomebodyElses(comment: CommentResponseDto): boolean {
    return comment.deleted !== true && comment.author.id !== this.auth.userId();
  }

  protected canReport(comment: CommentResponseDto): boolean {
    return this.features.moderation() && this.isSomebodyElses(comment);
  }

  protected hasMenu(comment: CommentResponseDto): boolean {
    return this.auth.isAuthenticated() && this.isSomebodyElses(comment);
  }

  /** The thread leaves with the dots the focus was on, so the keyboard starts again from the title. */
  protected block(author: CommentResponseDto['author']): void {
    this.blocks.ask(author, () => {
      this.heading()?.nativeElement.focus({ preventScroll: true });
    });
  }

  protected report(comment: CommentResponseDto): void {
    this.flags.report({
      targetType: 'COMMENT',
      targetId: comment.id,
      label: comment.content,
      author: {
        id: comment.author.id,
        name: comment.author.nickname ?? comment.author.username,
      },
    });
  }

  private fail(error: unknown): void {
    this.toasts.show(error instanceof Error ? error.message : String(error), 'error');
  }

  private async refresh(): Promise<void> {
    await this.qc.invalidateQueries({ queryKey: qk.comments(this.projectId()) });
  }
}
