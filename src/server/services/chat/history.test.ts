// @vitest-environment node
/**
 * Conversation history queries.
 *
 * The question currently being answered is persisted before retrieval starts.
 * It must not also be read back as "previous turn" history: the model would see
 * it twice, once quoted as context and once as the question.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let rows: { role: string; content: string | null; status: string }[] = [];

vi.mock("../../db/supabase", () => ({
  getDb: () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          calls.push(`eq:${column}=${String(value)}`);
          return query;
        },
        neq: (column: string, value: unknown) => {
          calls.push(`neq:${column}=${String(value)}`);
          return query;
        },
        order: () => query,
        limit: () => query,
        then: (resolve: (result: { data: unknown; error: null }) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(resolve),
      };
      return query;
    },
  }),
  requireOk: (value: unknown) => value,
}));

const { recentTurns } = await import("./chat-service");

beforeEach(() => {
  calls.length = 0;
  rows = [
    { role: "user", content: "older question", status: "complete" },
    { role: "assistant", content: "older answer", status: "complete" },
  ];
});

describe("recentTurns", () => {
  it("excludes the question already persisted for this request", async () => {
    await recentTurns("session-1", "chat-1", 6, "message-1");

    expect(calls).toContain("neq:id=message-1");
    expect(calls).toContain("eq:status=complete");
  });

  it("returns prior turns in chronological order", async () => {
    const history = await recentTurns("session-1", "chat-1", 6, "message-1");
    expect(history).toEqual([
      { role: "assistant", content: "older answer" },
      { role: "user", content: "older question" },
    ]);
  });

  it("omits the exclusion when no message id is supplied", async () => {
    await recentTurns("session-1", "chat-1", 6);
    expect(calls.some((call) => call.startsWith("neq:"))).toBe(false);
  });
});
