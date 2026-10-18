/**
 * Extension to language mapping.
 *
 * Only the languages whose structure we can reason about are listed. Anything
 * unrecognised is still indexable as plain text - `undefined` here means "no
 * language-aware handling", not "skip this file".
 */

export const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  // Explicitly listed in the brief
  py: "python",
  js: "javascript",
  ts: "typescript",
  jsx: "javascript",
  tsx: "typescript",
  java: "java",
  go: "go",
  rs: "rust",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  cs: "csharp",
  php: "php",
  rb: "ruby",
  sql: "sql",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  json: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  md: "markdown",
  mdx: "markdown",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ps1: "powershell",
  bat: "batch",
  cmd: "batch",
  lua: "lua",
  swift: "swift",
  kt: "kotlin",
  kts: "kotlin",
  scala: "scala",
  dart: "dart",
  ex: "elixir",
  exs: "elixir",
  erl: "erlang",
  hs: "haskell",
  clj: "clojure",
  cljs: "clojure",
  r: "r",
  jl: "julia",
  vim: "vim",
  pl: "perl",
  pm: "perl",
  raku: "perl",
  graphql: "graphql",
  gql: "graphql",
  proto: "protobuf",
  tf: "terraform",
  tfvars: "terraform",
  dockerfile: "dockerfile",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  xml: "xml",
  svg: "xml",
  vue: "vue",
  svelte: "svelte",
  css_: "css",
  txt: "text",
};

/** Extension-less filenames that are still meaningful source or config. */
export const LANGUAGE_BY_FILENAME: Readonly<Record<string, string>> = {
  dockerfile: "dockerfile",
  makefile: "make",
  gemfile: "ruby",
  rakefile: "ruby",
  procfile: "text",
  cmakelists: "cmake",
  "cargo.lock": "toml",
  "go.mod": "text",
  "go.sum": "text",
};

/** Parses the lowercase extension of a path, or undefined when there is none. */
export function extensionOf(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return undefined; // no dot, or a dotfile like ".env"
  return name.slice(dot + 1).toLowerCase();
}

export function filenameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).toLowerCase();
}

/**
 * Best-effort language for a path.
 *
 * Filename rules win over extension rules so `Dockerfile.prod` is still a
 * Dockerfile rather than "prod".
 */
export function detectLanguage(path: string): string | undefined {
  const filename = filenameOf(path);

  if (filename === "dockerfile" || filename.startsWith("dockerfile.")) return "dockerfile";
  const byName = LANGUAGE_BY_FILENAME[filename];
  if (byName) return byName;

  const extension = extensionOf(path);
  if (!extension) return undefined;
  return LANGUAGE_BY_EXTENSION[extension];
}

/** Languages whose symbols we attempt to extract. */
const SYMBOL_AWARE = new Set([
  "python",
  "javascript",
  "typescript",
  "java",
  "go",
  "rust",
  "c",
  "cpp",
  "csharp",
  "php",
  "ruby",
  "shell",
  "lua",
  "swift",
  "kotlin",
  "scala",
  "dart",
  "elixir",
]);

export function supportsSymbols(language: string | undefined): boolean {
  return language !== undefined && SYMBOL_AWARE.has(language);
}
