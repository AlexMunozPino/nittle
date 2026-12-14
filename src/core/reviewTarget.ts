import type { DiffMeta, DiffResult } from "../types";
import { collectDiff, repoName, resolveRef } from "../utils/git";
import { listRangeCommits } from "../utils/rangeCommits";
import { parseDiff } from "./diffParser";
import { excludeReviewFile } from "./reviewFilter";
import { scanProject } from "./projectScan";

const RANGE_MODE = "range";

export interface LoadedReviewTarget {
  diff: DiffResult;
  newRef: string | null;
  diffArgs: string[];
  includeUntracked: boolean;
  meta?: DiffMeta;
  mode: "diff" | "browse";
  scope?: string;
  pinnedSpec?: string; // stable spec for the review record (full commit hash)
}

export function loadReviewTarget(cwd: string, spec?: string, scope?: string, showReviewFile = false): LoadedReviewTarget {
  if (spec === "browse") {
    const diff = excludeReviewFile(scanProject(cwd, scope), showReviewFile);
    return { diff, newRef: null, diffArgs: [], includeUntracked: false, meta: diff.meta, mode: "browse", scope };
  }
  const plan = resolveRef(spec === "working" || spec === "working-tree" ? undefined : spec, cwd);
  const commits = plan.mode === RANGE_MODE ? listRangeCommits(plan.diffArgs[1]!, cwd) : [];
  const meta = { repo: repoName(cwd), mode: plan.mode, source: plan.source, target: plan.target, ...(plan.commit ? { commit: plan.commit } : {}), ...(commits.length ? { commits } : {}) };
  const raw = collectDiff(plan.diffArgs, cwd, plan.includeUntracked, showReviewFile);
  const diff = excludeReviewFile({ ...parseDiff(raw, plan.refLabel), meta }, showReviewFile);
  return { diff, newRef: plan.newRef, diffArgs: plan.diffArgs, includeUntracked: plan.includeUntracked, meta, mode: "diff", ...(plan.pinnedSpec ? { pinnedSpec: plan.pinnedSpec } : {}) };
}
