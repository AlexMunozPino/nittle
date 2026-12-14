import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "bun";
import type { Comment, DiffResult, ReviewFile } from "../src/types";
import { createServer, type ServerContext } from "../src/server/router";
import { directoryAssets } from "../src/server/assetSource";
import { compileContextPrompt } from "../src/server/commitViews";
import { loadReviewTarget } from "../src/core/reviewTarget";
import { listRangeCommits } from "../src/utils/rangeCommits";

const dirs: string[] = [];
let repo: string;
let base: string;
let server: Server<undefined> | undefined;

const git = (...args: string[]): string =>
  Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo }).stdout.toString().trim();
const commit = (content: string, subject: string): string => {
  writeFileSync(join(repo, "a.ts"), content);
  git("add", "-A");
  git("commit", "-q", "-m", subject);
  return git("rev-parse", "HEAD");
};

function contextFor(spec: string): ServerContext {
  const loaded = loadReviewTarget(repo, spec);
  return { ...loaded, cwd: repo, assets: directoryAssets(repo), productRoot: repo, served: false, host: "cli" };
}

const comment = (fields: Partial<Comment>): Comment => ({
  id: crypto.randomUUID(), file: "a.ts", line: 1, lineContent: "+one", text: "note", createdAt: "2026-12-14T00:00:00Z", ...fields,
});
const review = (comments: Comment[]): ReviewFile => ({ meta: { ref: "range", createdAt: "2026-12-14T00:00:00Z", updatedAt: "2026-12-14T00:00:00Z" }, viewed: [], comments });

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "range-commits-"));
  dirs.push(repo);
  git("init", "-q");
  base = commit("", "base");
});
afterEach(() => {
  server?.stop(true);
  server = undefined;
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("listRangeCommits", () => {
  it("lists the range's commits oldest first", () => {
    const first = commit("one\n", "Turno 1: uno");
    const second = commit("one\ntwo\n", "Turno 2: dos");
    expect(listRangeCommits(`${base}..${second}`, repo).map((c) => [c.hash, c.subject])).toEqual([[first, "Turno 1: uno"], [second, "Turno 2: dos"]]);
  });

  it("is empty for a range of one commit, so there is nothing to page through", () => {
    const only = commit("one\n", "solo");
    expect(listRangeCommits(`${base}..${only}`, repo)).toEqual([]);
    expect(loadReviewTarget(repo, `${base}..${only}`).meta?.commits).toBeUndefined();
  });
});

describe("GET /api/diff?commit=", () => {
  it("switches between one commit of the range and the whole range", async () => {
    const first = commit("one\n", "Turno 1: uno");
    const second = commit("one\ntwo\n", "Turno 2: dos");
    server = createServer(contextFor(`${base}..${second}`));
    const get = async (query: string) => (await fetch(`http://localhost:${server!.port}/api/diff${query}`)).json() as Promise<DiffResult>;

    const whole = await get("");
    expect(whole.meta?.commits?.length).toBe(2);
    expect(whole.files[0]?.additions).toBe(2);

    const turn = await get(`?commit=${second}`);
    expect(turn.meta?.selectedCommit).toBe(second);
    expect(turn.meta?.commit?.subject).toBe("Turno 2: dos");
    expect(turn.files[0]?.additions).toBe(1);
    expect((await get(`?commit=${second}`)).files[0]?.additions).toBe(1);

    expect((await get(`?commit=${first}`)).files[0]?.additions).toBe(1);
    const back = await get("");
    expect(back.meta?.selectedCommit).toBeUndefined();
    expect(back.files[0]?.additions).toBe(2);
  });

  it("refuses a commit outside the range", async () => {
    commit("one\n", "Turno 1: uno");
    const second = commit("one\ntwo\n", "Turno 2: dos");
    server = createServer(contextFor(`${base}..${second}`));
    expect((await fetch(`http://localhost:${server.port}/api/diff?commit=${base}`)).status).toBe(400);
  });
});

describe("compileContextPrompt", () => {
  it("anchors each comment to the view it was written on and names the commit", () => {
    commit("one\n", "Turno 1: uno");
    const second = commit("zero\none\ntwo\n", "Turno 2: dos");
    const ctx = contextFor(`${base}..${second}`);
    const onTurn = comment({ line: 1, lineContent: "+zero", text: "on turn two", commit: second });
    const onWhole = comment({ line: 3, lineContent: "+two", text: "on the whole range" });

    const prompt = compileContextPrompt(ctx, review([onTurn, onWhole]));

    expect(prompt).toContain(`### a.ts — Line 1 (as of commit ${second.slice(0, 7)}: Turno 2: dos)`);
    expect(prompt).toContain("on turn two");
    expect(prompt).toContain("### a.ts — Line 3\n");
    expect(prompt).toContain("on the whole range");
    expect(prompt).toContain("## Summary: 2 comment(s) across 1 file(s)");
  });

  it("drops a comment whose commit is no longer part of the range", () => {
    commit("one\n", "Turno 1: uno");
    const second = commit("one\ntwo\n", "Turno 2: dos");
    const prompt = compileContextPrompt(contextFor(`${base}..${second}`), review([comment({ commit: base, text: "lost" })]));
    expect(prompt).not.toContain("lost");
  });
});
