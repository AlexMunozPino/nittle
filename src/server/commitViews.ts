// a range review can show one of its commits instead of the whole range. switching swaps the
// context's diff plan, so every handler that reads it (file, lsp, search, scorecard) follows.

import type { Comment, DiffMeta, DiffResult, ReviewFile } from "../types";
import type { ServerContext } from "./handlers";
import { parseDiff } from "../core/diffParser";
import { compileReviewPrompt } from "../core/promptCompiler";
import { excludeReviewFile } from "../core/reviewFilter";
import { COMMIT_SPEC_SUFFIX, resolveCommit } from "../utils/commitTarget";
import { collectDiff } from "../utils/git";

// what one view needs to be diffed: the whole range, or one of its commits against its parent
export interface CommitView {
  diffArgs: string[];
  newRef: string | null;
  ref: string; // the diff's label
  meta: DiffMeta;
}

export type SelectOutcome = "unchanged" | "switched" | "unknown";

// the whole range's view, remembered the first time it is asked for, before any switch
function rangeOf(ctx: ServerContext): CommitView | undefined {
  if (!ctx.range && ctx.meta?.commits) ctx.range = { diffArgs: ctx.diffArgs, newRef: ctx.newRef, ref: ctx.diff.ref, meta: ctx.meta };
  return ctx.range;
}

function viewOf(range: CommitView, hash: string | null, cwd: string): CommitView | undefined {
  if (hash === null) return range;
  if (!range.meta.commits?.some((commit) => commit.hash === hash)) return undefined;
  const plan = resolveCommit(`${hash}${COMMIT_SPEC_SUFFIX}`, cwd);
  return { diffArgs: plan.diffArgs, newRef: plan.newRef, ref: plan.refLabel, meta: { ...range.meta, ...(plan.commit ? { commit: plan.commit } : {}), selectedCommit: hash } };
}

function render(view: CommitView, cwd: string): DiffResult {
  return excludeReviewFile({ ...parseDiff(collectDiff(view.diffArgs, cwd, false, false), view.ref), meta: view.meta }, false);
}

const selectedOf = (ctx: ServerContext): string | null => ctx.meta?.selectedCommit ?? null;

// puts one commit of the range on screen, or the whole range with null
export function selectView(ctx: ServerContext, hash: string | null): SelectOutcome {
  if (selectedOf(ctx) === hash) return "unchanged";
  const range = rangeOf(ctx);
  const view = range && viewOf(range, hash, ctx.cwd);
  if (!view) return "unknown";
  ctx.diff = render(view, ctx.cwd);
  ctx.diffArgs = view.diffArgs;
  ctx.newRef = view.newRef;
  ctx.meta = view.meta;
  ctx.served = true;
  ctx.diffGeneration = (ctx.diffGeneration ?? 0) + 1;
  return "switched";
}

// the diff of a view without putting it on screen; undefined for a hash outside the range
export function diffOfView(ctx: ServerContext, hash: string | null): DiffResult | undefined {
  if (selectedOf(ctx) === hash) return ctx.diff;
  const range = rangeOf(ctx);
  const view = range && viewOf(range, hash, ctx.cwd);
  return view && render(view, ctx.cwd);
}

// the new side of the whole range, whatever view is on screen
export function rangeNewRef(ctx: ServerContext): string | null {
  return rangeOf(ctx)?.newRef ?? ctx.newRef;
}

// the diff each commit-scoped comment was written on, keyed by commit hash
export function commentDiffs(ctx: ServerContext, comments: Comment[]): Map<string, DiffResult> {
  const diffs = new Map<string, DiffResult>();
  for (const hash of new Set(comments.flatMap((comment) => (comment.commit ? [comment.commit] : [])))) {
    const diff = diffOfView(ctx, hash);
    if (diff) diffs.set(hash, diff);
  }
  return diffs;
}

// the review prompt over the whole range, each commit-scoped comment read against its own commit
export function compileContextPrompt(ctx: ServerContext, review: ReviewFile, summary?: string): string {
  const whole = diffOfView(ctx, null) ?? ctx.diff;
  return compileReviewPrompt(whole, review, summary, { diffs: commentDiffs(ctx, review.comments), commits: ctx.range?.meta.commits ?? [] });
}
