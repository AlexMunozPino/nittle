// a text selection inside the diff, read as the lines it covers and the text to quote. pure dom reads.

import type { Side } from "./threads";

export interface SelectionTarget {
  file: string;
  side: Side;
  line: number;
  endLine: number;
  quote: string;
}

const CODE_CELL = ".code-inner[data-lsp-line]";
const FILE_SECTION = ".file-section";
const QUOTE_PREFIX = "> ";

function codeCellOf(node: Node | null): HTMLElement | null {
  const element = node instanceof Element ? node : (node?.parentElement ?? null);
  return element?.closest<HTMLElement>(CODE_CELL) ?? null;
}

function sideOf(cell: HTMLElement): Side | null {
  const side = cell.dataset.lspSide;
  return side === "old" || side === "new" ? side : null;
}

// the part of one code cell the range covers.
function textInside(range: Range, cell: HTMLElement): string {
  const part = document.createRange();
  part.selectNodeContents(cell);
  if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) part.setStart(range.startContainer, range.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(range.endContainer, range.endOffset);
  return part.toString();
}

// the selected code, a line per row. read cell by cell: the selection's own text carries the
// table's cell separators and whatever sits on the other side.
function quoteOf(range: Range, section: HTMLElement, side: Side): string {
  return [...section.querySelectorAll<HTMLElement>(CODE_CELL)]
    .filter((cell) => sideOf(cell) === side && range.intersectsNode(cell))
    .map((cell) => textInside(range, cell))
    .join("\n");
}

// null unless the selection starts and ends in commentable code of one file, on one side.
export function selectionTarget(selection: Selection | null): SelectionTarget | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const from = codeCellOf(selection.anchorNode);
  const to = codeCellOf(selection.focusNode);
  if (!from || !to) return null;
  const section = from.closest<HTMLElement>(FILE_SECTION);
  const file = section?.dataset.filePath;
  if (!section || !file || to.closest(FILE_SECTION) !== section) return null;
  const side = sideOf(from);
  if (!side || sideOf(to) !== side) return null;
  const first = Number(from.dataset.lspLine);
  const last = Number(to.dataset.lspLine);
  if (!Number.isInteger(first) || !Number.isInteger(last)) return null;
  const quote = quoteOf(selection.getRangeAt(0), section, side);
  if (!quote.trim()) return null;
  return { file, side, line: Math.min(first, last), endLine: Math.max(first, last), quote };
}

// the selected text as a markdown quote, ready to be followed by the reviewer's words.
export function quoteBlock(quote: string): string {
  const lines = quote.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  return `${lines.map((line) => `${QUOTE_PREFIX}${line}`.trimEnd()).join("\n")}\n\n`;
}

// a draft already kept for that anchor stays, with the new quote under it.
export function draftWithQuote(saved: string | undefined, quote: string): string {
  const block = quoteBlock(quote);
  return saved?.trim() ? `${saved.trimEnd()}\n\n${block}` : block;
}
