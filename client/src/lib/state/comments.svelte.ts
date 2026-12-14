// reviewer comment commands, derived from the review store's record + the current diff.
// every mutation treats the server response as the next authoritative record and adopts it
// back into the review store, so the two compose without a shared global.

import type { Comment, DiffResult } from "$types";
import { saveComments, saveViewed, type CommentsResponse } from "$lib/api/comments";
import { resolveReviewComment, replyToReviewComment } from "$lib/api/review";
import { partitionComments } from "$lib/anchor";
import { withTimeout } from "./withTimeout";
import { isRecord, isResolved, commentsOf, errorMessage } from "./reviewRecord";
import type { ReviewStore } from "./review.svelte";

const EMPTY_DIFF: DiffResult = { ref: "", files: [] };
export const WRITE_TIMEOUT_MS = 15_000;
const RESYNC_FAILED_MESSAGE = "Could not confirm the latest comments with the server. Try again.";

export interface RemoveResult {
  error: string | null;
  removed: Comment | null; // the comment as the write that deleted it saw it
}

export interface CommentsDeps {
  saveComments: (comments: Comment[], signal?: AbortSignal) => Promise<CommentsResponse>;
  saveViewed: (viewed: string[], signal?: AbortSignal) => Promise<CommentsResponse>;
  resolveReviewComment: typeof resolveReviewComment;
  replyToReviewComment: typeof replyToReviewComment;
}

const realDeps: CommentsDeps = { saveComments, saveViewed, resolveReviewComment, replyToReviewComment };

export function createCommentsStore(
  review: ReviewStore,
  getCurrentDiff: () => DiffResult | null,
  deps: CommentsDeps = realDeps,
) {
  let error = $state<string | null>(null);

  const comments = (): Comment[] => commentsOf(review.record);
  // a range review shows one view at a time: the whole range or one of its commits. a comment
  // belongs to the view it was written on, because its line numbers count on that view's diff.
  const selectedCommit = (): string | null => getCurrentDiff()?.meta?.selectedCommit ?? null;
  const inView = (c: Comment, hash: string | null): boolean => (c.commit ?? null) === hash;
  const visible = (): Comment[] => comments().filter((c) => inView(c, selectedCommit()));
  const viewed = (): string[] => {
    const r = review.record;
    return r ? r.viewed : [];
  };

  // writes run one at a time, each building its payload from the record the previous one
  // adopted. two quick deletes or saves can't race, and a late response can't resurrect a comment.
  // a failed or timed-out write may still have landed, so the next task first re-reads the record
  // and builds on that. if the re-read fails too, the task is refused rather than guessed.
  let queueTail: Promise<unknown> = Promise.resolve();
  let stale = false;
  function inOrder<T>(task: () => Promise<T>, refused: (message: string) => T): Promise<T> {
    const run = queueTail.then(async () => {
      if (stale) {
        if (!(await review.resync())) return refused(RESYNC_FAILED_MESSAGE);
        stale = false;
      }
      return task();
    });
    queueTail = run.catch(() => undefined);
    return run;
  }

  // save the full comments array (built from the latest record) and adopt what the server returns.
  function persist(build: (current: Comment[]) => Comment[]): Promise<string | null> {
    return inOrder(() => persistNow(build), (message) => (error = message));
  }

  async function persistNow(build: (current: Comment[]) => Comment[]): Promise<string | null> {
    error = null;
    try {
      review.adopt(await withTimeout(WRITE_TIMEOUT_MS, (signal) => deps.saveComments(build(comments()), signal)));
      return null;
    } catch (e) {
      stale = true;
      error = errorMessage(e);
      return error;
    }
  }

  // toggle a file's viewed mark, saving the full viewed array and adopting the returned record.
  function toggleViewed(path: string): Promise<void> {
    return inOrder(() => toggleViewedNow(path), (message) => void (error = message));
  }

  async function toggleViewedNow(path: string): Promise<void> {
    const set = new Set(viewed());
    if (set.has(path)) set.delete(path);
    else set.add(path);
    error = null;
    try {
      review.adopt(await withTimeout(WRITE_TIMEOUT_MS, (signal) => deps.saveViewed([...set], signal)));
    } catch (e) {
      stale = true;
      error = errorMessage(e);
    }
  }

  // the record id, or null for a legacy file (which has no reply/resolve affordance).
  function recordId(): string | null {
    const r = review.record;
    return isRecord(r) ? r.id : null;
  }

  function viaRecord(run: (id: string, signal: AbortSignal) => Promise<CommentsResponse>): Promise<string | null> {
    return inOrder(() => viaRecordNow(run), (message) => (error = message));
  }

  async function viaRecordNow(run: (id: string, signal: AbortSignal) => Promise<CommentsResponse>): Promise<string | null> {
    const id = recordId();
    if (id == null) {
      error = "not available on a legacy review";
      return error;
    }
    error = null;
    try {
      review.adopt(await withTimeout(WRITE_TIMEOUT_MS, (signal) => run(id, signal)));
      return null;
    } catch (e) {
      stale = true;
      error = errorMessage(e);
      return error;
    }
  }

  // the comment is read inside the queued write, so it carries every earlier resolve or reply.
  // a second delete of the same id while one is pending shares its result.
  const pendingDeletes = new Map<string, Promise<RemoveResult>>();
  function removeComment(id: string): Promise<RemoveResult> {
    const pending = pendingDeletes.get(id);
    if (pending) return pending;
    const seen: { comment: Comment | null } = { comment: null };
    const run = persist((current) => {
      seen.comment = current.find((c) => c.id === id) ?? null;
      return current.filter((c) => c.id !== id);
    }).then((failure) => ({ error: failure, removed: failure ? null : seen.comment }));
    pendingDeletes.set(id, run);
    void run.finally(() => pendingDeletes.delete(id));
    return run;
  }

  return {
    get comments(): Comment[] {
      return comments();
    },
    get anchored(): Comment[] {
      return partitionComments(visible(), getCurrentDiff() ?? EMPTY_DIFF).anchored;
    },
    get stale(): Comment[] {
      return partitionComments(visible(), getCurrentDiff() ?? EMPTY_DIFF).stale;
    },
    get error(): string | null {
      return error;
    },
    get viewedSet(): Set<string> {
      return new Set(viewed());
    },
    // unresolved comment count for a file, for the index badge.
    countFor(path: string): number {
      return visible().filter((c) => c.file === path && !isResolved(c)).length;
    },
    // unresolved comment count of one view of a range review (null = the whole range).
    countForView(hash: string | null): number {
      return comments().filter((c) => inView(c, hash) && !isResolved(c)).length;
    },
    toggleViewed,
    // skips an id that is already there, so a repeated undo can't duplicate a comment.
    // a new comment written on one commit of a range records that commit.
    add: (comment: Comment) => {
      const hash = selectedCommit();
      const stamped = hash && comment.commit === undefined ? { ...comment, commit: hash } : comment;
      return persist((current) => (current.some((c) => c.id === stamped.id) ? current : [...current, stamped]));
    },
    edit: (id: string, patch: Partial<Comment>) =>
      persist((current) => current.map((c) => (c.id === id ? { ...c, ...patch } : c))),
    remove: (id: string) => removeComment(id).then((result) => result.error),
    removeComment,
    resolve: (commentId: string) => viaRecord((id, signal) => deps.resolveReviewComment(id, commentId, "resolved", signal)),
    reopen: (commentId: string) => viaRecord((id, signal) => deps.resolveReviewComment(id, commentId, "open", signal)),
    reply: (commentId: string, text: string) => viaRecord((id, signal) => deps.replyToReviewComment(id, commentId, text, signal)),
  };
}

export type CommentsStore = ReturnType<typeof createCommentsStore>;
