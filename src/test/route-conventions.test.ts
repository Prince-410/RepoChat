// @vitest-environment node
/**
 * File-based routing conventions.
 *
 * These are not style rules. Each one corresponds to a defect that shipped
 * unnoticed, so they are enforced here rather than left to whoever edits next.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROUTES = join(process.cwd(), "src", "routes");

/** Every route file, relative to `src/routes`, with POSIX separators. */
function routeFiles(dir = ROUTES): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...routeFiles(full));
    } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
      out.push(
        full
          .slice(ROUTES.length + 1)
          .split(sep)
          .join("/"),
      );
    }
  }
  return out;
}

function read(relative: string): string {
  return readFileSync(join(ROUTES, ...relative.split("/")), "utf8");
}

describe("route file conventions", () => {
  it("never pairs a layout file with a directory index", () => {
    // `X.ts` beside `X/` makes `X.ts` the layout for that directory. If the
    // directory also holds `index.ts`, that index child registers the bare
    // path and the layout's own handlers are never reached: the request falls
    // through to the SPA shell and returns HTML with a 200.
    //
    // This happened to `api/v1/repositories/$repositoryId`, so `GET`/`DELETE
    // /api/v1/repositories/:id` returned the app's HTML instead of JSON while
    // the intended `/index` URL 404'd. Nothing threw, so nothing was logged.
    const offenders = routeFiles()
      .filter((file) => !file.replace(/\.tsx?$/, "").endsWith("/index"))
      .filter((file) => {
        const dir = join(ROUTES, ...file.replace(/\.tsx?$/, "").split("/"));
        if (!existsSync(dir)) return false;
        return existsSync(join(dir, "index.ts")) || existsSync(join(dir, "index.tsx"));
      })
      .map((file) => `${file} + index/`);

    expect(offenders).toEqual([]);
  });

  it("never calls a literal '/index' URL under a parameter route", () => {
    // `$repositoryId/index.ts` is a *directory* index and serves the bare
    // repository URL. It cannot serve a literal `/index` segment, so an
    // endpoint at `POST /repositories/:id/index` would 404 while the file looks
    // correct. Full rebuilds go through `/sync` with `full_rebuild: true`.
    const client = readFileSync(join(process.cwd(), "src", "lib", "api", "client.ts"), "utf8");
    const offenders = [...client.matchAll(/["'`](\/api\/v1\/[^"'`]*\/index)["'`]/g)].map(
      (match) => match[1]!,
    );
    expect(offenders).toEqual([]);
  });

  it("backs every API path the client calls with a route file", () => {
    // The client and the route tree are edited independently, so a renamed or
    // deleted endpoint leaves a 404 that only surfaces at runtime.
    const client = readFileSync(join(process.cwd(), "src", "lib", "api", "client.ts"), "utf8");

    const called = new Set<string>();
    for (const match of client.matchAll(/["'`](\/api\/v1\/[^"'`]*)["'`]/g)) {
      const path = match[1]!.split("?")[0]!.replace(/\$\{[^}]*\}/g, "*");
      if (/\$[A-Za-z_]/.test(path)) continue; // not a resolved URL
      called.add(path.replace(/\/+$/, "") || "/");
    }
    expect(called.size).toBeGreaterThan(0);

    // A directory `index.ts` serves its parent's path, and `$param` segments
    // become the wildcard the client interpolates into.
    const served = new Set(
      routeFiles().map((file) => {
        const withoutExtension = file.replace(/\.tsx?$/, "");
        return ("/" + withoutExtension.replace(/(^|\/)index$/, ""))
          .replace(/\/\$\w+/g, "/*")
          .replace(/\/+$/, "");
      }),
    );

    const missing = [...called].filter((path) => !served.has(path)).sort();
    expect(missing).toEqual([]);
  });

  it("gives every route file a route definition", () => {
    const orphans = routeFiles().filter(
      (file) => file !== "__root.tsx" && !read(file).includes("createFileRoute"),
    );
    expect(orphans).toEqual([]);
  });
});
