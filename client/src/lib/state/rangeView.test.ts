import { describe, it, expect } from "vitest";
import { REVIEW_SCHEMA_VERSION } from "$types";
import type { Comment, DiffResult, ReviewRecord } from "$types";
import { createDiffStore } from "./diff.svelte";
import { createReviewStore } from "./review.svelte";
import { createCommentsStore, type CommentsDeps } from "./comments.svelte";

const TURN = "a".repeat(40);
const rangeMeta = { repo: "o/r", mode: "range", source: "fork", target: "snap", commits: [{ hash: TURN, shortHash: "aaaaaaa", subject: "Turno 1" }] };
const whole: DiffResult = { ref: "fork → snap", meta: rangeMeta, files: [] };
const onTurn: DiffResult = { ref: "commit aaaaaaa", meta: { ...rangeMeta, selectedCommit: TURN }, files: [] };

const rec = (comments: Comment[]): ReviewRecord => ({
  schemaVersion: REVIEW_SCHEMA_VERSION, id: "r1", target: { cwd: "/x", ref: "HEAD" }, policy: "handoff", status: "awaiting_human",
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", viewed: [], comments, activity: [],
});
const cmt = (id: string, over: Partial<Comment> = {}): Comment => ({ id, file: "a.ts", line: null, lineContent: null, text: "t", createdAt: "2026-01-01T00:00:00Z", ...over });
const deps = (): CommentsDeps => ({
  saveComments: async (comments) => rec(comments),
  saveViewed: async () => rec([]),
  resolveReviewComment: async () => rec([]),
  replyToReviewComment: async () => rec([]),
});

describe("range review views", () => {
  it("asks the server for the selected commit and back for the whole range", async () => {
    const asked: (string | null | undefined)[] = [];
    const store = createDiffStore({ getDiff: async (_signal, commit) => { asked.push(commit); return commit ? onTurn : whole; } });
    await store.load();
    await store.selectCommit(TURN);
    expect(store.selectedCommit).toBe(TURN);
    expect(store.meta?.selectedCommit).toBe(TURN);
    await store.refresh();
    await store.selectCommit(null);
    expect(asked).toEqual([null, TURN, TURN, null]);
    expect(store.meta?.selectedCommit).toBeUndefined();
  });

  it("keeps the previous view when the switch fails", async () => {
    let fail = false;
    const store = createDiffStore({ getDiff: async () => { if (fail) throw new Error("nope"); return whole; } });
    await store.load();
    fail = true;
    await store.selectCommit(TURN);
    expect(store.selectedCommit).toBeNull();
  });

  it("shows only the comments of the view on screen and stamps new ones with its commit", async () => {
    const review = createReviewStore();
    review.adopt(rec([cmt("whole"), cmt("turn", { commit: TURN })]));
    let current: DiffResult = whole;
    const comments = createCommentsStore(review, () => current, deps());

    expect(comments.countForView(null)).toBe(1);
    expect(comments.countForView(TURN)).toBe(1);
    expect(comments.countFor("a.ts")).toBe(1);

    current = onTurn;
    await comments.add(cmt("new"));
    expect(comments.comments.find((c) => c.id === "new")?.commit).toBe(TURN);
    expect(comments.countForView(TURN)).toBe(2);
    expect(comments.countForView(null)).toBe(1);
  });
});
