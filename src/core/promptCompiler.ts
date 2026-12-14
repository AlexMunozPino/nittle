import type { DiffResult, ReviewFile, Comment, DiffFile, DiffLine, RangeCommit } from "../types";
import { type Side, sideOf, numOn, rangeEnd, isAnchored, isOpenComment } from "./anchor";
import { expandSuggestions, type LineRange } from "./suggestionPrompt";

// assembles inline review comments + their diff context into a markdown prompt.
// pure: all header values derive from inputs, no clock access.

const DIVIDER = "\n\n---\n\n";
const SHORT_HASH_LENGTH = 7;

// comments written on one commit of a range anchor to that commit's diff, not the whole range's
export interface PromptViews {
  diffs: Map<string, DiffResult>; // keyed by commit hash
  commits: RangeCommit[];
}

// lines that carry a number on `side`: new = additions + context, old = deletions + context.
function lineSlice(file: DiffFile, side: Side): DiffLine[] {
  return file.hunks.flatMap((h) => h.lines).filter((l) => numOn(l, side) !== null);
}

function markerFor(line: DiffLine): string {
  if (line.type === "addition") return "+";
  if (line.type === "deletion") return "-";
  return " ";
}

// builds the fenced context block around the commented range on `side`.
// window is 2 lines above `start` and 2 below `end`, clamped at file boundaries.
// every line whose number is in [start, end] is marked with `> `; others are context.
// the block is fenced so the `> ` markers render as code, not a markdown blockquote.
function buildContextBlock(file: DiffFile, side: Side, start: number, end: number): string {
  const slice = lineSlice(file, side);
  const startIdx = slice.findIndex((l) => numOn(l, side) === start);
  const endIdx = slice.findIndex((l) => numOn(l, side) === end);
  if (startIdx === -1 || endIdx === -1) return "";

  const from = Math.max(0, startIdx - 2);
  const to = Math.min(slice.length - 1, endIdx + 2);
  const window = slice.slice(from, to + 1);

  const width = Math.max(...window.map((l) => String(numOn(l, side)).length));
  const lines = window
    .map((l) => {
      const n = numOn(l, side) as number;
      const num = String(n).padStart(width, " ");
      const inRange = n >= start && n <= end;
      if (inRange) return `  > ${num} | ${markerFor(l)}${l.content}`;
      return `    ${num} | ${l.content}`;
    })
    .join("\n");
  return `\`\`\`\n${lines}\n\`\`\``;
}

// a comment's reply thread as an indented "author: text" list, in stored order.
// empty when there are no replies, so untouched comments render exactly as before.
// continuation lines of a multiline reply are indented under the bullet so the nested list survives.
function replyThread(comment: Comment): string {
  if (!comment.replies?.length) return "";
  const lines = comment.replies.map((r) => `  - ${r.author}: ${r.text.replace(/\n/g, "\n    ")}`).join("\n");
  return `\n${lines}`;
}

// joins multiple comment texts on one target with a blank line between them;
// tagged comments get a bold [tag] prefix so the llm sees the reviewer's intent.
function joinTexts(comments: Comment[], expand: (text: string) => string = (text) => text): string {
  return comments.map((c) => `${c.tag ? `**[${c.tag}]** ${expand(c.text)}` : expand(c.text)}${replyThread(c)}`).join("\n\n");
}

function fileLevelSection(file: string, comments: Comment[], where: string): string {
  // file-level: header then the comment text directly, no code block.
  return `### ${file} — File-level${where}\n\n${joinTexts(comments)}`;
}

function lineSection(file: string, diffFile: DiffFile | undefined, side: Side, start: number, end: number, comments: Comment[], where: string): string {
  // new side uses "Line n" / "Lines a–b"; old side prefixes with "Old" for removed lines.
  const one = side === "old" ? "Old line" : "Line";
  const many = side === "old" ? "Old lines" : "Lines";
  const header = `${start === end ? `### ${file} — ${one} ${start}` : `### ${file} — ${many} ${start}–${end}`}${where}`;
  const block = diffFile ? buildContextBlock(diffFile, side, start, end) : "";
  // comments sharing the exact side+range share one block; different ranges are separate sections.
  const range: LineRange = { path: file, side, start, end };
  return `${header}\n\n${block}\n\n${joinTexts(comments, (text) => expandSuggestions(text, range, diffFile))}`;
}

// groups a file's comments into ordered sections: file-level first, then by range
// (start asc, end asc, new side before old). same side+start+end merge into one section.
function sectionsForFile(file: string, diffFile: DiffFile | undefined, comments: Comment[], where = ""): string[] {
  const out: string[] = [];

  const fileLevel = comments.filter((c) => c.line === null);
  if (fileLevel.length > 0) out.push(fileLevelSection(file, fileLevel, where));

  const byRange = new Map<string, { side: Side; start: number; end: number; comments: Comment[] }>();
  for (const c of comments) {
    if (c.line === null) continue;
    const side = sideOf(c);
    const start = c.line;
    const end = rangeEnd(c);
    const key = `${side}:${start}:${end}`;
    const bucket = byRange.get(key) ?? { side, start, end, comments: [] };
    bucket.comments.push(c);
    byRange.set(key, bucket);
  }

  const sideRank = (s: Side) => (s === "new" ? 0 : 1);
  const ranges = [...byRange.values()].sort(
    (a, b) => a.start - b.start || a.end - b.end || sideRank(a.side) - sideRank(b.side)
  );
  for (const r of ranges) {
    out.push(lineSection(file, diffFile, r.side, r.start, r.end, r.comments, where));
  }
  return out;
}

// the header suffix that says which commit of the range a comment's line numbers belong to
function commitWhere(hash: string, views: PromptViews | undefined): string {
  const commit = views?.commits.find((c) => c.hash === hash);
  const short = commit?.shortHash ?? hash.slice(0, SHORT_HASH_LENGTH);
  return commit?.subject ? ` (as of commit ${short}: ${commit.subject})` : ` (as of commit ${short})`;
}

export function compileReviewPrompt(diff: DiffResult, review: ReviewFile, summary?: string, views?: PromptViews): string {
  const ref = review.meta.ref;
  const date = review.meta.updatedAt.slice(0, 10);
  const title = `## Code Review — ${ref} — ${date}`;

  // resolved comments stay in the file for the record; orphaned comments (anchor no longer
  // in the diff) are managed in the ui. both are left out of the prompt.
  // a comment on one commit of the range is checked against that commit's diff.
  const diffOf = (c: Comment): DiffResult | undefined => (c.commit ? views?.diffs.get(c.commit) : diff);
  const open = review.comments.filter((c) => {
    const own = diffOf(c);
    return isOpenComment(c) && own !== undefined && isAnchored(c, own);
  });

  // one bucket per file and view; the whole range's comments come before each commit's, in range order.
  const order = (hash: string | undefined): number => (hash ? 1 + (views?.commits.findIndex((c) => c.hash === hash) ?? 0) : 0);
  const byFile = new Map<string, Comment[]>();
  for (const c of open) {
    const key = `${c.file}\0${c.commit ?? ""}`;
    const bucket = byFile.get(key) ?? [];
    bucket.push(c);
    byFile.set(key, bucket);
  }
  const buckets = [...byFile.values()].sort((a, b) => a[0]!.file.localeCompare(b[0]!.file) || order(a[0]!.commit) - order(b[0]!.commit));

  const sections: string[] = [];
  for (const bucket of buckets) {
    const first = bucket[0]!;
    const diffFile = diffOf(first)?.files.find((f) => f.path === first.file);
    sections.push(...sectionsForFile(first.file, diffFile, bucket, first.commit ? commitWhere(first.commit, views) : ""));
  }

  const total = open.length;
  const fileCount = new Set(open.map((c) => c.file)).size;
  const summaryLine = `## Summary: ${total} comment(s) across ${fileCount} file(s)`;

  const trimmedSummary = summary?.trim();
  const summarySection = trimmedSummary ? `## Reviewer summary\n\n${trimmedSummary}${DIVIDER}` : "";

  const body = sections.length > 0 ? sections.join(DIVIDER) + DIVIDER : "";
  return `${title}${DIVIDER}${summarySection}${body}${summaryLine}`;
}
