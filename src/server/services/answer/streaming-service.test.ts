// @vitest-environment node
/**
 * Streamed answer boundaries.
 *
 * Two rules are pinned here:
 *
 *  1. A chat may only be answered from the repository and branch it is bound
 *     to, and a repository with no index is refused before SSE headers exist.
 *  2. A stream that does not finish persists no partial answer. Raw deltas are
 *     JSON for progress display, not text the model produced as a result.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "../../core/errors";

const mocks = vi.hoisted(() => ({
  loadChat: vi.fn(),
  assertChatActive: vi.fn(),
  loadRow: vi.fn(),
  retrieve: vi.fn(),
  recordDiagnostics: vi.fn(),
  appendUserMessage: vi.fn(),
  createAssistantMessage: vi.fn(),
  updateAssistantMessage: vi.fn(),
  recentTurns: vi.fn(),
  llmStream: vi.fn(),
}));

vi.mock("../chat/chat-service", () => ({
  loadChat: mocks.loadChat,
  assertChatActive: mocks.assertChatActive,
  appendUserMessage: mocks.appendUserMessage,
  createAssistantMessage: mocks.createAssistantMessage,
  updateAssistantMessage: mocks.updateAssistantMessage,
  recentTurns: mocks.recentTurns,
}));

vi.mock("../github/repository-service", () => ({
  loadRow: mocks.loadRow,
}));

vi.mock("../../retrieval/service", () => ({
  retrieve: mocks.retrieve,
  recordDiagnostics: mocks.recordDiagnostics,
}));

vi.mock("../../llm/provider", () => ({
  readLlmConfig: () => ({ baseUrl: "https://llm.example/v1" }),
  LlmClient: class {
    stream = mocks.llmStream;
  },
}));

const { resolveChatBranch, streamAnswer } = await import("./streaming-service");

const chat = { repository_id: "repo-1", branch: "main" };
const repository = {
  id: "repo-1",
  owner: "acme",
  name: "widget",
  selected_branch: "main",
  default_branch: "main",
  indexed_commit_sha: "commit-1",
};

async function events(stream: ReadableStream<Uint8Array>): Promise<Record<string, unknown>[]> {
  const text = await new Response(stream).text();
  return text
    .split("\n\n")
    .filter((block) => block.startsWith("data: "))
    .map((block) => JSON.parse(block.slice("data: ".length)) as Record<string, unknown>);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadChat.mockResolvedValue({ id: "chat-1", repository_id: "repo-1", branch: "main" });
  mocks.assertChatActive.mockResolvedValue(undefined);
  mocks.loadRow.mockResolvedValue(repository);
  mocks.appendUserMessage.mockResolvedValue("user-message-1");
  mocks.createAssistantMessage.mockResolvedValue("assistant-message-1");
  mocks.updateAssistantMessage.mockResolvedValue(undefined);
  mocks.recentTurns.mockResolvedValue([]);
});

describe("resolveChatBranch", () => {
  it("returns the indexed branch when the chat agrees", () => {
    expect(resolveChatBranch(chat, repository)).toBe("main");
  });

  it("uses the indexed branch for a chat not yet bound to a repository", () => {
    expect(resolveChatBranch({ repository_id: null, branch: null }, repository)).toBe("main");
  });

  it("refuses a chat bound to a different repository", () => {
    expect(() => resolveChatBranch({ ...chat, repository_id: "repo-2" }, repository)).toThrow(
      AppError,
    );
    try {
      resolveChatBranch({ ...chat, repository_id: "repo-2" }, repository);
    } catch (error) {
      expect((error as AppError).code).toBe("CONFLICT");
    }
  });

  it("refuses a chat bound to a branch that is not indexed", () => {
    try {
      resolveChatBranch({ ...chat, branch: "develop" }, repository);
      throw new Error("expected a conflict");
    } catch (error) {
      expect((error as AppError).code).toBe("CONFLICT");
    }
  });
});

describe("stream preflight", () => {
  it("reports an unindexed repository as an SSE error and records the failed turn", async () => {
    mocks.loadRow.mockResolvedValue({ ...repository, indexed_commit_sha: null });
    mocks.retrieve.mockRejectedValue(new AppError("REPOSITORY_NOT_INDEXED"));

    const stream = await streamAnswer(
      {
        sessionId: "session-1",
        chatId: "chat-1",
        repositoryId: "repo-1",
        question: "How does it work?",
        signal: new AbortController().signal,
      },
      "request-1",
    );
    const seen = await events(stream);

    expect(seen.at(-1)).toMatchObject({ type: "error", code: "REPOSITORY_NOT_INDEXED" });
    expect(mocks.llmStream).not.toHaveBeenCalled();
    expect(mocks.updateAssistantMessage).toHaveBeenCalledWith(
      "session-1",
      "assistant-message-1",
      expect.objectContaining({
        status: "failed",
        content: null,
        errorCode: "REPOSITORY_NOT_INDEXED",
      }),
    );
  });

  it("refuses a chat bound to another repository before streaming", async () => {
    mocks.loadChat.mockResolvedValue({ id: "chat-1", repository_id: "repo-2", branch: "main" });

    await expect(
      streamAnswer(
        {
          sessionId: "session-1",
          chatId: "chat-1",
          repositoryId: "repo-1",
          question: "How does it work?",
          signal: new AbortController().signal,
        },
        "request-1",
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("refuses a conversation owned by an inactive account", async () => {
    mocks.assertChatActive.mockRejectedValue(
      new AppError("ACCOUNT_SWITCH_REQUIRED", { message: "Switch to @octocat." }),
    );

    await expect(
      streamAnswer(
        {
          sessionId: "session-1",
          chatId: "chat-1",
          repositoryId: "repo-1",
          question: "How does it work?",
          signal: new AbortController().signal,
        },
        "request-1",
      ),
    ).rejects.toMatchObject({ code: "ACCOUNT_SWITCH_REQUIRED" });
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });

  it("refuses a chat whose branch is not the indexed branch", async () => {
    mocks.loadChat.mockResolvedValue({ id: "chat-1", repository_id: "repo-1", branch: "develop" });

    await expect(
      streamAnswer(
        {
          sessionId: "session-1",
          chatId: "chat-1",
          repositoryId: "repo-1",
          question: "How does it work?",
          signal: new AbortController().signal,
        },
        "request-1",
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("stream persistence", () => {
  it("records an aborted stream as interrupted with no partial content", async () => {
    mocks.retrieve.mockRejectedValue(new AppError("INTERNAL_ERROR"));

    const stream = await streamAnswer(
      {
        sessionId: "session-1",
        chatId: "chat-1",
        repositoryId: "repo-1",
        question: "How does it work?",
        signal: AbortSignal.abort(),
      },
      "request-1",
    );
    const seen = await events(stream);

    expect(seen.at(-1)).toMatchObject({ type: "error", code: "STREAM_INTERRUPTED" });
    expect(mocks.updateAssistantMessage).toHaveBeenCalledWith(
      "session-1",
      "assistant-message-1",
      expect.objectContaining({
        status: "interrupted",
        content: null,
        errorCode: "STREAM_INTERRUPTED",
      }),
    );
  });

  it("does not call the model when retrieval found no evidence", async () => {
    mocks.retrieve.mockResolvedValue({
      context: { blocks: [], dedupedCount: 0, droppedCharacters: 0 },
      plan: { pathHint: undefined },
      evidence: null,
      commitSha: "commit-1",
      branch: "main",
      diagnostics: { vectorCandidates: 0 },
    });

    const stream = await streamAnswer(
      {
        sessionId: "session-1",
        chatId: "chat-1",
        repositoryId: "repo-1",
        question: "How does it work?",
        signal: new AbortController().signal,
      },
      "request-1",
    );
    const seen = await events(stream);

    expect(mocks.llmStream).not.toHaveBeenCalled();
    expect(mocks.updateAssistantMessage).toHaveBeenCalledWith(
      "session-1",
      "assistant-message-1",
      expect.objectContaining({
        status: "complete",
        insufficientEvidence: true,
        provider: "none",
      }),
    );
    expect(seen.at(-1)).toEqual({ type: "done" });
  });
});
