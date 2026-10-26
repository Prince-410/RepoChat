import { describe, expect, it } from "vitest";

import {
  composeQuestion,
  hasRepoPathDrag,
  pathScopeFor,
  readRepoPathDrag,
  REPO_PATH_MIME,
  setRepoPathDrag,
} from "./repo-drag";

function createDataTransfer(initial: Record<string, string> = {}): DataTransfer {
  const store = new Map(Object.entries(initial));
  return {
    effectAllowed: "none",
    dropEffect: "none",
    get types() {
      return Array.from(store.keys());
    },
    setData(type: string, value: string) {
      store.set(type, value);
    },
    getData(type: string) {
      return store.get(type) ?? "";
    },
  } as unknown as DataTransfer;
}

describe("repository drag payloads", () => {
  it("writes a typed payload plus a plain-text fallback", () => {
    const dataTransfer = createDataTransfer();

    setRepoPathDrag(dataTransfer, { path: "src/components/Chat.tsx", type: "file" });

    expect(dataTransfer.effectAllowed).toBe("copy");
    expect(dataTransfer.getData("text/plain")).toBe("src/components/Chat.tsx");
    expect(hasRepoPathDrag(dataTransfer)).toBe(true);
    expect(readRepoPathDrag(dataTransfer)).toEqual({
      path: "src/components/Chat.tsx",
      kind: "file",
    });
  });

  it("ignores drags that do not carry the repository MIME type", () => {
    const dataTransfer = createDataTransfer({ "text/plain": "src/index.ts" });

    expect(hasRepoPathDrag(dataTransfer)).toBe(false);
    expect(readRepoPathDrag(dataTransfer)).toBeNull();
    expect(hasRepoPathDrag(null)).toBe(false);
    expect(readRepoPathDrag(null)).toBeNull();
  });

  it("rejects malformed, empty, oversized and unknown-kind payloads", () => {
    const malformed = createDataTransfer({ [REPO_PATH_MIME]: "{not json" });
    const emptyPath = createDataTransfer({
      [REPO_PATH_MIME]: JSON.stringify({ path: "   ", kind: "file" }),
    });
    const oversized = createDataTransfer({
      [REPO_PATH_MIME]: JSON.stringify({ path: "a".repeat(513), kind: "file" }),
    });
    const unknownKind = createDataTransfer({
      [REPO_PATH_MIME]: JSON.stringify({ path: "src", kind: "symlink" }),
    });

    expect(readRepoPathDrag(malformed)).toBeNull();
    expect(readRepoPathDrag(emptyPath)).toBeNull();
    expect(readRepoPathDrag(oversized)).toBeNull();
    expect(readRepoPathDrag(unknownKind)).toBeNull();
  });

  it("trims the path before it reaches the question", () => {
    const dataTransfer = createDataTransfer({
      [REPO_PATH_MIME]: JSON.stringify({ path: "  src/app  ", kind: "directory" }),
    });

    expect(readRepoPathDrag(dataTransfer)).toEqual({ path: "src/app", kind: "directory" });
  });
});

describe("composeQuestion", () => {
  it("prefixes a typed question with the attached path", () => {
    expect(composeQuestion({ path: "src/app.tsx", kind: "file" }, "  Why is it slow?  ")).toBe(
      "About the file `src/app.tsx`: Why is it slow?",
    );
    expect(
      composeQuestion({ path: "src/components", kind: "directory" }, "How is it organised?"),
    ).toBe("About the folder `src/components`: How is it organised?");
  });

  it("falls back to an overview question when the composer is empty", () => {
    expect(composeQuestion({ path: "src/components", kind: "directory" }, "  ")).toBe(
      "Explain the folder `src/components` and what it contains.",
    );
    expect(composeQuestion({ path: "src/index.ts", kind: "file" }, "")).toBe(
      "Explain the file `src/index.ts` and what it does.",
    );
  });
});

describe("pathScopeFor", () => {
  it("keeps a file path exact", () => {
    expect(pathScopeFor({ path: "src/index.ts", kind: "file" })).toBe("src/index.ts");
  });

  it("adds the separator so a folder never scopes to similarly named siblings", () => {
    expect(pathScopeFor({ path: "src/components", kind: "directory" })).toBe("src/components/");
    expect(pathScopeFor({ path: "src/components/", kind: "directory" })).toBe("src/components/");
    expect(pathScopeFor({ path: "src", kind: "directory" })).toBe("src/");
  });
});
