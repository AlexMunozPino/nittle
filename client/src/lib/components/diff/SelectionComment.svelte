<script lang="ts">
  import MessageSquarePlus from "@lucide/svelte/icons/message-square-plus";
  import { getAppState } from "$lib/state/context";
  import { addDraftKey } from "$lib/state/draftKeys";
  import { draftWithQuote, selectionTarget, type SelectionTarget } from "$lib/diff/selectionComment";

  // a floating button on a text selection in the diff: opens the comment box on the lines the
  // selection covers, with the selected text quoted in it.
  const { ui, drafts } = getAppState();
  const GAP = 6;
  let target = $state<SelectionTarget | null>(null);
  let at = $state({ left: 0, top: 0 });

  function refresh(): void {
    const selection = document.getSelection();
    const found = selectionTarget(selection);
    if (!found || !selection) {
      target = null;
      return;
    }
    const range = selection.getRangeAt(0);
    const rects = range.getClientRects();
    const end = rects[rects.length - 1] ?? range.getBoundingClientRect();
    at = { left: end.right + GAP, top: end.bottom + GAP };
    target = found;
  }

  $effect(() => {
    let frame = 0;
    // the selection settles after the event that made it, so read it on the next frame
    const later = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(refresh);
    };
    const onChange = (): void => {
      if (document.getSelection()?.isCollapsed) target = null;
    };
    document.addEventListener("mouseup", later);
    document.addEventListener("keyup", later);
    document.addEventListener("scroll", later, true);
    document.addEventListener("selectionchange", onChange);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("mouseup", later);
      document.removeEventListener("keyup", later);
      document.removeEventListener("scroll", later, true);
      document.removeEventListener("selectionchange", onChange);
    };
  });

  function open(): void {
    const picked = target;
    if (!picked) return;
    const anchor = { file: picked.file, side: picked.side, line: picked.line, endLine: picked.endLine };
    const key = addDraftKey(anchor);
    drafts.set(key, draftWithQuote(drafts.get(key), picked.quote));
    ui.selectCommit(picked.file, picked.side, picked.line, picked.endLine);
    document.getSelection()?.removeAllRanges();
    target = null;
  }
</script>

{#if target}
  <button
    type="button"
    class="selection-comment-btn"
    style="left: {at.left}px; top: {at.top}px"
    title="Comment on the selected text"
    onmousedown={(e) => e.preventDefault()}
    onclick={open}
  ><MessageSquarePlus size={13} aria-hidden="true" />Comment</button>
{/if}
