/**
 * Decides what is worth indexing.
 *
 * Two separate concerns, deliberately:
 *
 *  - **Path rules** are cheap and reject the overwhelming majority of a typical
 *    repository (dependencies, build output, media) before any network call or
 *    content read happens.
 *  - **Binary detection** needs the bytes, so it runs after fetch, on the first
 *    8 KB. Doing it any earlier would mean downloading every image and archive
 *    in the repository just to throw them away.
 *
 * Nothing here executes repository content. A file named `install.sh` is
 * treated as text and read, never run.
 */

/** Directory names pruned at any depth. */
export const EXCLUDED_DIRECTORIES: ReadonlySet<string> = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  "bower_components",
  "vendor",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".output",
  ".vercel",
  ".netlify",
  ".cache",
  "coverage",
  ".nyc_output",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".tox",
  ".venv",
  "venv",
  "env",
  "site-packages",
  "target",
  ".gradle",
  ".idea",
  ".vscode",
  ".terraform",
  "Pods",
  "DerivedData",
  ".dart_tool",
  "elm-stuff",
  "_build",
  ".serverless",
]);

/**
 * Exact filenames pruned anywhere in the tree.
 *
 * Includes lockfiles: they are enormous, machine-generated, and low value to a
 * question about how the code works. Generated minified bundles are covered by
 * extension rules.
 */
export const EXCLUDED_FILENAMES: ReadonlySet<string> = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  "npm-shrinkwrap.json",
  "composer.lock",
  "gemfile.lock",
  "cargo.lock",
  "poetry.lock",
  "uv.lock",
  "pdm.lock",
  "go.sum",
  "flake.lock",
  ".DS_Store",
  "Thumbs.db",
]);

/**
 * Filenames that look indexable but are almost always secrets.
 *
 * Refusing these outright is deliberate: the brief says to exclude secrets, and
 * a `.env` in a repository would otherwise be chunked, embedded and returned in
 * an answer. Excluding by exact name only, so a legitimate `env.example` or
 * `settings.py` is unaffected.
 */
export const SECRET_FILENAMES: ReadonlySet<string> = new Set([
  ".env",
  ".env.local",
  ".env.development",
  ".env.production",
  ".env.staging",
  ".env.test",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  ".npmrc",
  ".pypirc",
  ".netrc",
  "credentials",
  "secrets.yaml",
  "secrets.yml",
  "secrets.json",
]);

/** Extensions treated as binary or non-text and skipped without reading deeply. */
export const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "bmp",
  "ico",
  "icns",
  "webp",
  "avif",
  "tiff",
  "svgz",
  "pdf",
  "zip",
  "gz",
  "tgz",
  "bz2",
  "xz",
  "7z",
  "rar",
  "tar",
  "jar",
  "war",
  "exe",
  "dll",
  "so",
  "dylib",
  "bin",
  "o",
  "a",
  "obj",
  "class",
  "pyc",
  "pyo",
  "wasm",
  "mp3",
  "mp4",
  "wav",
  "ogg",
  "flac",
  "avi",
  "mov",
  "mkv",
  "webm",
  "m4a",
  "ttf",
  "otf",
  "woff",
  "woff2",
  "eot",
  "psd",
  "ai",
  "sketch",
  "fig",
  "blend",
  "dxf",
  "step",
  "stl",
  "db",
  "sqlite",
  "sqlite3",
  "mdb",
  "dat",
  "idx",
  "pack",
  "lockb",
  "pkl",
  "npy",
  "npz",
  "parquet",
  "avro",
  "h5",
  "onnx",
  "pt",
  "pth",
  "ckpt",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "odt",
  "ods",
  "woff2_map",
]);

export type SkipReason =
  | "directory"
  | "locked-file"
  | "secret"
  | "binary-extension"
  | "too-large"
  | "binary-content"
  | "empty";

export interface FilterVerdict {
  include: boolean;
  reason?: SkipReason;
}

export interface FileFilterLimits {
  maxFileBytes: number;
}

function directoryOf(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

/** True when any directory component is excluded. */
export function hasExcludedDirectory(path: string): boolean {
  const segments = path.split("/");
  segments.pop(); // drop the filename itself
  return segments.some((segment) => EXCLUDED_DIRECTORIES.has(segment));
}

/**
 * Path-level decision, made before any content is fetched.
 *
 * `size` is GitHub's blob size and is only a hint - the authoritative check is
 * the actual byte length after decoding.
 */
export function shouldIndexPath(
  path: string,
  size: number | undefined,
  limits: FileFilterLimits,
): FilterVerdict {
  if (hasExcludedDirectory(path)) return { include: false, reason: "directory" };

  const filename = path.slice(path.lastIndexOf("/") + 1).toLowerCase();

  if (SECRET_FILENAMES.has(filename)) return { include: false, reason: "secret" };
  if (EXCLUDED_FILENAMES.has(filename)) return { include: false, reason: "locked-file" };

  const dot = filename.lastIndexOf(".");
  const extension = dot > 0 ? filename.slice(dot + 1) : "";

  if (extension && BINARY_EXTENSIONS.has(extension)) {
    return { include: false, reason: "binary-extension" };
  }
  // A double extension like `.min.js` is a build artifact.
  if (filename.endsWith(".min.js") || filename.endsWith(".min.css")) {
    return { include: false, reason: "binary-extension" };
  }
  if (filename.endsWith(".map")) return { include: false, reason: "binary-extension" };

  if (size !== undefined && size > limits.maxFileBytes) {
    return { include: false, reason: "too-large" };
  }
  if (size === 0) return { include: false, reason: "empty" };

  return { include: true };
}

/** Sample size used for binary sniffing. */
export const BINARY_SNIFF_BYTES = 8192;

/**
 * Detects binary content from the leading bytes.
 *
 * A NUL byte is the standard signal (git itself treats a file as binary when it
 * contains one in the first 8000 bytes). Additionally, a high proportion of
 * non-printable bytes catches UTF-16 and compressed data that contains no NUL.
 */
export function looksBinary(sample: Uint8Array): boolean {
  if (sample.length === 0) return false;

  for (const byte of sample) {
    if (byte === 0) return true;
  }

  let suspicious = 0;
  for (const byte of sample) {
    const printable =
      byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126) || byte >= 128;
    if (!printable) suspicious += 1;
  }
  return suspicious / sample.length > 0.3;
}

/** Strips a UTF-8 BOM, which would otherwise become part of line 1. */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
