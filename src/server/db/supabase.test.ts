// @vitest-environment node
import { describe, expect, it } from "vitest";

import { toPostgrestRoot } from "./supabase";

describe("toPostgrestRoot", () => {
  it("appends /rest/v1 to a plain project URL", () => {
    expect(toPostgrestRoot("https://abcdefgh.supabase.co")).toBe(
      "https://abcdefgh.supabase.co/rest/v1",
    );
  });

  it("strips a trailing slash before appending", () => {
    expect(toPostgrestRoot("https://abcdefgh.supabase.co/")).toBe(
      "https://abcdefgh.supabase.co/rest/v1",
    );
    expect(toPostgrestRoot("https://abcdefgh.supabase.co///")).toBe(
      "https://abcdefgh.supabase.co/rest/v1",
    );
  });

  it("is idempotent when the dashboard's /rest/v1 URL was pasted in", () => {
    // The single most common misconfiguration: the dashboard shows this URL on
    // several screens and it must not become .../rest/v1/rest/v1.
    expect(toPostgrestRoot("https://abcdefgh.supabase.co/rest/v1/")).toBe(
      "https://abcdefgh.supabase.co/rest/v1",
    );
    expect(toPostgrestRoot("https://abcdefgh.supabase.co/rest/v1")).toBe(
      "https://abcdefgh.supabase.co/rest/v1",
    );
  });

  it("handles a localhost instance", () => {
    expect(toPostgrestRoot("http://localhost:54321")).toBe("http://localhost:54321/rest/v1");
  });
});
