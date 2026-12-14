import type { DiffResult } from "$types";
import { apiGet } from "./http";

// GET /api/diff → the current DiffResult; the server re-runs git diff on each call.
// commit puts one commit of a range review on screen; omitted, the whole range.
export function getDiff(signal?: AbortSignal, commit?: string | null): Promise<DiffResult> {
  return apiGet<DiffResult>(commit ? `/api/diff?commit=${encodeURIComponent(commit)}` : "/api/diff", signal);
}
