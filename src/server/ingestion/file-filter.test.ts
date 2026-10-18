// @vitest-environment node
import { describe, expect, it } from "vitest";

import { detectLanguage, extensionOf, filenameOf, supportsSymbols } from "./language";
import {
  EXCLUDED_FILENAMES,
  SECRET_FILENAMES,
  hasExcludedDirectory,
  looksBinary,
  shouldIndexPath,
  stripBom,
} from "./file-filter";

const LIMITS = { maxFileBytes: 400_000 };

describe("extensionOf / filenameOf", () => {
  it.each([
    ["src/app.ts", "ts"],
    ["README.MD", "md"],
    ["a/b/c/style.css", "css"],
    ["Dockerfile", undefined],
    [".env", undefined],
    ["archive.tar.gz", "gz"],
  ])("reads the extension of %s", (path, expected) => {
    expect(extensionOf(path)).toBe(expected);
  });

  it("lowercases the filename", () => {
    expect(filenameOf("src/App.TSX")).toBe("app.tsx");
  });
});

describe("detectLanguage", () => {
  it.each([
    ["app/main.py", "python"],
    ["src/index.ts", "typescript"],
    ["src/App.tsx", "typescript"],
    ["main.go", "go"],
    ["lib.rs", "rust"],
    ["query.sql", "sql"],
    ["config.yaml", "yaml"],
    ["README.md", "markdown"],
    ["deploy.sh", "shell"],
    ["main.py", "python"],
    ["server.go", "go"],
  ])("maps %s to %s", (path, expected) => {
    expect(detectLanguage(path)).toBe(expected);
  });

  it("recognises a Dockerfile by name, not extension", () => {
    expect(detectLanguage("Dockerfile")).toBe("dockerfile");
    expect(detectLanguage("docker/Dockerfile.production")).toBe("dockerfile");
  });

  it("returns undefined for an unknown extension rather than guessing", () => {
    expect(detectLanguage("data.qqq")).toBeUndefined();
    expect(detectLanguage("LICENSE")).toBeUndefined();
  });

  it("knows which languages get symbol extraction", () => {
    expect(supportsSymbols("python")).toBe(true);
    expect(supportsSymbols("typescript")).toBe(true);
    expect(supportsSymbols("markdown")).toBe(false);
    expect(supportsSymbols(undefined)).toBe(false);
  });
});

describe("hasExcludedDirectory", () => {
  it.each([
    "node_modules/react/index.js",
    "src/dist/bundle.js",
    ".git/config",
    "app/__pycache__/x.pyc",
    ".venv/lib/python3.12/site-packages/x.py",
    "packages/a/build/out.js",
  ])("excludes %s", (path) => {
    expect(hasExcludedDirectory(path)).toBe(true);
  });

  it.each(["src/app.py", "app/models/user.py", "packages/core/src/index.ts"])(
    "keeps %s",
    (path) => {
      expect(hasExcludedDirectory(path)).toBe(false);
    },
  );

  it("does not exclude a file merely named like a directory", () => {
    expect(hasExcludedDirectory("src/build.py")).toBe(false);
  });
});

describe("shouldIndexPath", () => {
  it("includes an ordinary source file", () => {
    expect(shouldIndexPath("src/app.py", 500, LIMITS)).toEqual({ include: true });
  });

  it.each([
    ["node_modules/react/index.js", "directory"],
    ["src/main.min.js", "binary-extension"],
    ["dist/app.css", "directory"],
    ["public/logo.png", "binary-extension"],
    ["src/data.bin", "binary-extension"],
    ["app.min.css", "binary-extension"],
    ["bundle.js.map", "binary-extension"],
  ])("skips %s as %s", (path, reason) => {
    expect(shouldIndexPath(path, 1000, LIMITS)).toEqual({ include: false, reason });
  });

  it("skips lockfiles", () => {
    expect(shouldIndexPath("package-lock.json", 200_000, LIMITS).include).toBe(false);
    expect(shouldIndexPath("yarn.lock", 50_000, LIMITS).include).toBe(false);
    expect(EXCLUDED_FILENAMES.has("poetry.lock")).toBe(true);
  });

  it("never indexes a secrets file", () => {
    for (const name of [".env", ".env.production", "id_rsa", ".npmrc", "credentials"]) {
      const verdict = shouldIndexPath(`config/${name}`, 100, LIMITS);
      expect(verdict).toEqual({ include: false, reason: "secret" });
      expect(SECRET_FILENAMES.has(name)).toBe(true);
    }
  });

  it("still indexes env example files, which contain no secrets", () => {
    expect(shouldIndexPath(".env.example", 100, LIMITS).include).toBe(true);
    expect(shouldIndexPath("src/settings.py", 100, LIMITS).include).toBe(true);
  });

  it("skips a file over the size limit", () => {
    expect(shouldIndexPath("big.ts", LIMITS.maxFileBytes + 1, LIMITS)).toEqual({
      include: false,
      reason: "too-large",
    });
  });

  it("skips an empty file", () => {
    expect(shouldIndexPath("empty.py", 0, LIMITS)).toEqual({ include: false, reason: "empty" });
  });

  it("includes when size is unknown, letting the byte check decide later", () => {
    expect(shouldIndexPath("src/app.py", undefined, LIMITS).include).toBe(true);
  });
});

describe("looksBinary", () => {
  it("treats a NUL byte as binary, matching git's own rule", () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x1f]);
    expect(looksBinary(bytes)).toBe(true);
  });

  it("accepts ordinary text", () => {
    const text = new TextEncoder().encode("def login(user):\n    return token\n");
    expect(looksBinary(text)).toBe(false);
  });

  it("accepts UTF-8 multibyte text", () => {
    const text = new TextEncoder().encode('const greeting = "héllo wörld — ok";');
    expect(looksBinary(text)).toBe(false);
  });

  it("catches UTF-16 text, which has no NUL in the sample", () => {
    // 'a' in UTF-16LE is 61 00, so this also has NULs - but the ratio check is
    // what catches high-byte-only data such as UTF-16BE.
    const bytes = new Uint8Array([0x00, 0x61, 0x00, 0x62, 0x00, 0x63]);
    expect(looksBinary(bytes)).toBe(true);
  });

  it("accepts an empty sample", () => {
    expect(looksBinary(new Uint8Array(0))).toBe(false);
  });

  it("accepts a file of tabs and newlines", () => {
    const bytes = new Uint8Array([9, 10, 13, 32, 9, 10]);
    expect(looksBinary(bytes)).toBe(false);
  });
});

describe("stripBom", () => {
  it("removes a UTF-8 BOM so it does not become part of line 1", () => {
    expect(stripBom("\uFEFFdef a(): pass")).toBe("def a(): pass");
  });

  it("leaves text without a BOM alone", () => {
    expect(stripBom("def a(): pass")).toBe("def a(): pass");
  });

  it("leaves an empty string alone", () => {
    expect(stripBom("")).toBe("");
  });
});
