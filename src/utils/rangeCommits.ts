// the commits of a reviewed `a..b` range, so the range can be reviewed one commit at a time.

import type { RangeCommit } from "../types";
import { runGit } from "./git";

// a range longer than this is a branch history, not a set of steps worth paging through
export const MAX_RANGE_COMMITS = 50;
const FIELD_SEPARATOR = "\x00";
const FORMAT = ["%H", "%h", "%s"].join("%x00");

// oldest first; empty when the range holds fewer than two commits or more than the cap.
// only first-parent history: a merged branch counts as the one commit that merged it.
export function listRangeCommits(range: string, cwd: string): RangeCommit[] {
  let out: string;
  try {
    out = runGit(["log", "--reverse", "--first-parent", `--max-count=${MAX_RANGE_COMMITS + 1}`, `--format=${FORMAT}`, range, "--"], cwd);
  } catch {
    return [];
  }
  const commits = out
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => {
      const [hash = "", shortHash = "", subject = ""] = line.split(FIELD_SEPARATOR);
      return { hash, shortHash, subject };
    });
  return commits.length >= 2 && commits.length <= MAX_RANGE_COMMITS ? commits : [];
}
