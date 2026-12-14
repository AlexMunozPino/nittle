<script lang="ts">
  import { getAppState } from "$lib/state/context";

  // a range review with two or more commits can be read whole or one commit at a time.
  const { diff, comments } = getAppState();
  const commits = $derived(diff.meta?.commits ?? []);
  const selected = $derived(diff.selectedCommit);

  const tabClass = (active: boolean): string =>
    `flex shrink-0 items-center gap-1.5 rounded px-2 py-1 text-xs ${active ? "bg-surface-2 font-medium text-text" : "text-muted hover:bg-surface-2 hover:text-text"}`;
</script>

{#if commits.length > 1}
  <nav aria-label="Range commits" class="flex items-center gap-1 overflow-x-auto border-b border-divider bg-surface px-3 py-1.5">
    <button type="button" class={tabClass(selected === null)} aria-pressed={selected === null} title="Every commit of the range together" onclick={() => diff.selectCommit(null)}>
      Total
      {#if comments.countForView(null) > 0}<span class="rounded-full bg-accent/15 px-1.5 font-mono text-[10px] text-accent">{comments.countForView(null)}</span>{/if}
    </button>
    {#each commits as commit (commit.hash)}
      <button type="button" class={tabClass(selected === commit.hash)} aria-pressed={selected === commit.hash} title={`${commit.shortHash} ${commit.subject}`} onclick={() => diff.selectCommit(commit.hash)}>
        <span class="max-w-56 truncate">{commit.subject || commit.shortHash}</span>
        {#if comments.countForView(commit.hash) > 0}<span class="rounded-full bg-accent/15 px-1.5 font-mono text-[10px] text-accent">{comments.countForView(commit.hash)}</span>{/if}
      </button>
    {/each}
  </nav>
{/if}
