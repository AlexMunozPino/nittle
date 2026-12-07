import { describe, expect, it } from "vitest";
import { draftWithQuote, quoteBlock, selectionTarget } from "./selectionComment";

function section(path: string, lines: Array<{ side: "old" | "new" | null; line: number; text: string }>): HTMLElement {
  const root = document.createElement("section");
  root.className = "file-section";
  root.dataset.filePath = path;
  for (const { side, line, text } of lines) {
    const cell = document.createElement("span");
    cell.className = "code-inner";
    if (side) {
      cell.dataset.lspSide = side;
      cell.dataset.lspLine = String(line);
    }
    cell.textContent = text;
    root.append(cell);
  }
  document.body.append(root);
  return root;
}

function select(from: Node, fromOffset: number, to: Node, toOffset: number): Selection {
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.setBaseAndExtent(from, fromOffset, to, toOffset);
  return selection;
}

const textOf = (root: HTMLElement, index: number): Node => root.children[index]!.firstChild!;

describe("selectionTarget", () => {
  it("reads a selection inside one line as that line and its text", () => {
    const root = section("src/a.ts", [{ side: "new", line: 7, text: "const total = a + b;" }]);
    const target = selectionTarget(select(textOf(root, 0), 6, textOf(root, 0), 11));
    expect(target).toEqual({ file: "src/a.ts", side: "new", line: 7, endLine: 7, quote: "total" });
  });

  it("covers every line between the two ends, whichever way it was dragged", () => {
    const root = section("src/a.ts", [
      { side: "new", line: 3, text: "first" },
      { side: "new", line: 4, text: "second" },
      { side: "new", line: 5, text: "third" },
    ]);
    const target = selectionTarget(select(textOf(root, 2), 3, textOf(root, 0), 1));
    expect(target?.line).toBe(3);
    expect(target?.endLine).toBe(5);
    expect(target?.quote).toBe("irst\nsecond\nthi");
  });

  it("quotes only the side the selection is on", () => {
    const root = section("src/a.ts", [
      { side: "new", line: 3, text: "kept" },
      { side: "old", line: 4, text: "removed" },
      { side: "new", line: 4, text: "added" },
    ]);
    const target = selectionTarget(select(textOf(root, 0), 0, textOf(root, 2), 5));
    expect(target?.quote).toBe("kept\nadded");
    expect(target?.endLine).toBe(4);
  });

  it("is nothing for a collapsed selection, blank text, or code that takes no comment", () => {
    const root = section("src/a.ts", [
      { side: "new", line: 1, text: "   " },
      { side: null, line: 0, text: "read only" },
    ]);
    expect(selectionTarget(select(textOf(root, 0), 1, textOf(root, 0), 1))).toBeNull();
    expect(selectionTarget(select(textOf(root, 0), 0, textOf(root, 0), 3))).toBeNull();
    expect(selectionTarget(select(textOf(root, 1), 0, textOf(root, 1), 4))).toBeNull();
    expect(selectionTarget(null)).toBeNull();
  });

  it("is nothing when the ends sit on different sides or in different files", () => {
    const mixed = section("src/a.ts", [
      { side: "old", line: 2, text: "removed" },
      { side: "new", line: 2, text: "added" },
    ]);
    expect(selectionTarget(select(textOf(mixed, 0), 0, textOf(mixed, 1), 3))).toBeNull();
    const other = section("src/b.ts", [{ side: "new", line: 2, text: "elsewhere" }]);
    expect(selectionTarget(select(textOf(mixed, 1), 0, textOf(other, 0), 3))).toBeNull();
  });
});

describe("quoteBlock", () => {
  it("quotes each selected line and leaves room to write under it", () => {
    expect(quoteBlock("a + b")).toBe("> a + b\n\n");
    expect(quoteBlock("first\r\n\r\nthird\n")).toBe("> first\n>\n> third\n\n");
  });
});

describe("draftWithQuote", () => {
  it("starts a draft with the quote, or adds it under what was already written", () => {
    expect(draftWithQuote(undefined, "x")).toBe("> x\n\n");
    expect(draftWithQuote("  \n", "x")).toBe("> x\n\n");
    expect(draftWithQuote("ya escrito\n", "x")).toBe("ya escrito\n\n> x\n\n");
  });
});
