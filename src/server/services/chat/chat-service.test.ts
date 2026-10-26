// @vitest-environment node
/**
 * Chat persistence rules.
 *
 * The important invariant here is that a message which did not finish is never
 * replayed as if it did. A UI that reopens a chat reads `status`, and a partial
 * answer presented as complete is worse than no answer at all - the user has no
 * way to tell it was truncated.
 */

import { describe, expect, it } from "vitest";

import { deriveTitle, toStoredMessage, type MessageRow, type StoredMessage } from "./chat-service";

function row(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: "m1",
    chat_id: "c1",
    session_id: "s1",
    role: "assistant",
    status: "complete",
    content: "The session is created in create_session().",
    citations: [
      {
        path: "src/auth/session.py",
        start_line: 41,
        end_line: 88,
        commit_sha: "abc1234",
        language: "python",
        description: "session creation",
        snippet: "def create_session(...):",
      },
    ],
    related_files: ["src/routes/login.py"],
    follow_ups: ["Where is the token stored?"],
    insufficient_evidence: false,
    retrieval_meta: null,
    repository_id: "r1",
    branch: "main",
    commit_sha: "abc1234",
    provider: "provider.test",
    model: "test-model",
    latency_ms: 120,
    token_usage: null,
    error_code: null,
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("toStoredMessage", () => {
  it("exposes the answer for a completed message", () => {
    const message = toStoredMessage(row());
    expect(message.answer?.answer).toContain("create_session");
    expect(message.answer?.citations).toHaveLength(1);
    expect(message.answer?.follow_up_questions).toEqual(["Where is the token stored?"]);
    expect(message.error_code).toBeNull();
  });

  it("withholds the answer when a stream was interrupted", () => {
    // A legacy or externally written row may still carry text; `answer` is
    // null regardless so the UI renders an interruption notice rather than a
    // finished-looking answer. New interrupted streams persist `content: null`.
    const message = toStoredMessage(row({ status: "interrupted" }));
    expect(message.answer).toBeNull();
    expect(message.status).toBe("interrupted");
    expect(message.content).toContain("create_session");
  });

  it("withholds the answer when generation failed", () => {
    const message = toStoredMessage(row({ status: "failed", error_code: "PROVIDER_ERROR" }));
    expect(message.answer).toBeNull();
    expect(message.error_code).toBe("PROVIDER_ERROR");
  });

  it("withholds the answer while it is still streaming", () => {
    expect(toStoredMessage(row({ status: "streaming" })).answer).toBeNull();
    expect(toStoredMessage(row({ status: "pending", content: null })).answer).toBeNull();
  });

  it("treats an empty completed message as having no answer", () => {
    expect(toStoredMessage(row({ content: "" })).answer).toBeNull();
  });

  it("passes a user message through with no answer", () => {
    const message = toStoredMessage(row({ role: "user", content: "How does auth work?" }));
    expect(message.role).toBe("user");
    expect(message.content).toBe("How does auth work?");
    expect(message.answer).toBeNull();
  });

  it("degrades to an empty answer rather than throwing on malformed JSON columns", () => {
    // A row written by an older version, or corrupted, must still load.
    const message = toStoredMessage(
      row({ citations: "not-an-array", related_files: null, follow_ups: undefined }),
    );
    const answer = message.answer as NonNullable<StoredMessage["answer"]>;
    expect(answer.citations).toEqual([]);
    expect(answer.related_files).toEqual([]);
    expect(answer.follow_up_questions).toEqual([]);
  });
});

describe("deriveTitle", () => {
  it("uses a short question verbatim", () => {
    expect(deriveTitle("How is auth handled?")).toBe("How is auth handled?");
  });

  it("collapses whitespace", () => {
    expect(deriveTitle("How   is\n\tauth handled?")).toBe("How is auth handled?");
  });

  it("truncates a long question on a word boundary", () => {
    const question =
      "Explain in detail how the session token is created, validated, refreshed and finally destroyed across the whole application";
    const title = deriveTitle(question);

    expect(title.length).toBeLessThanOrEqual(61);
    expect(title.endsWith("…")).toBe(true);

    const visible = title.slice(0, -1);
    // A true prefix of the original, cut where a space followed it - so the
    // last visible word is complete rather than sliced through.
    expect(question.startsWith(visible)).toBe(true);
    expect(question[visible.length]).toBe(" ");
  });
});
