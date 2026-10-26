import { describe, expect, it } from "vitest";

import type {
  Answer,
  ChatDetail,
  Citation,
  FileContent,
  RepositoryStats,
  RepositorySummary,
  StoredMessage,
  TreeNode,
} from "@/lib/api/types";
import {
  answerToChatMessage,
  citationToFileReference,
  evidenceSummary,
  fileGithubUrl,
  titleFromQuestion,
  toChatDetail,
  toChatMessage,
  toFileDetail,
  toFileTree,
  toRepository,
} from "./view-models";

const SUMMARY: RepositorySummary = {
  id: "repo-1",
  owner: "acme",
  name: "widgets",
  full_name: "acme/widgets",
  description: "A widget factory",
  visibility: "private",
  default_branch: "main",
  selected_branch: "release",
  indexed_commit_sha: "a".repeat(40),
  status: "ready",
  status_message: null,
  last_sync_at: "2026-10-01T10:00:00.000Z",
  last_error_code: null,
  files_indexed: 10,
  chunks_indexed: 40,
  lines_indexed: 900,
  is_demo: false,
};

const STATS: RepositoryStats = {
  files_indexed: 12,
  chunks_indexed: 58,
  lines_indexed: 1234,
  bytes_indexed: 5000,
  languages: [
    { language: "TypeScript", files: 9, lines: 1100 },
    { language: "CSS", files: 3, lines: 134 },
  ],
  last_sync_at: "2026-10-02T08:30:00.000Z",
  indexed_commit_sha: "b".repeat(40),
};

const TREE: TreeNode = {
  name: "",
  path: "",
  kind: "directory",
  children: [
    { name: "zeta.ts", path: "zeta.ts", kind: "file" },
    {
      name: "src",
      path: "src",
      kind: "directory",
      children: [
        { name: "b.ts", path: "src/b.ts", kind: "file" },
        { name: "a.ts", path: "src/a.ts", kind: "file" },
      ],
    },
    { name: "alpha", path: "alpha", kind: "directory" },
  ],
};

const CITATION: Citation = {
  path: "src/auth/sign.ts",
  start_line: 12,
  end_line: 34,
  commit_sha: "c".repeat(40),
  language: "TypeScript",
  description: "Signs a payload with the configured key",
  snippet: "export function sign(payload: string) {}",
  owner: "acme",
  repo: "widgets",
};

const ANSWER: Answer = {
  answer: "The library signs a payload in `sign`.",
  citations: [CITATION],
  related_files: ["src/auth/sign.ts"],
  follow_up_questions: ["How is the key rotated?"],
  insufficient_evidence: false,
  rejected_citations: 1,
};

describe("toRepository", () => {
  it("prefers indexed statistics over stale summary counters", () => {
    const repository = toRepository(SUMMARY, { stats: STATS, tree: TREE });

    expect(repository.fullName).toBe("acme/widgets");
    expect(repository.selectedBranch).toBe("release");
    expect(repository.language).toBe("TypeScript");
    expect(repository.fileCount).toBe(12);
    expect(repository.lineCount).toBe(1234);
    expect(repository.chunkCount).toBe(58);
    expect(repository.updatedAt).toBe("2026-10-02T08:30:00.000Z");
    expect(repository.fileTree.map((node) => node.name)).toEqual(["alpha", "src", "zeta.ts"]);
  });

  it("keeps nulls null when the server has not returned statistics yet", () => {
    const repository = toRepository(SUMMARY);

    expect(repository.language).toBeNull();
    expect(repository.languages).toEqual([]);
    expect(repository.fileCount).toBe(10);
    expect(repository.updatedAt).toBe("2026-10-01T10:00:00.000Z");
    expect(repository.fileTree).toEqual([]);
  });
});

describe("toFileTree", () => {
  it("sorts directories first, then names, recursively", () => {
    const nodes = toFileTree(TREE);

    expect(nodes.map((node) => node.name)).toEqual(["alpha", "src", "zeta.ts"]);
    expect(nodes[1]?.children?.map((node) => node.name)).toEqual(["a.ts", "b.ts"]);
  });

  it("returns an empty tree when the repository is unindexed", () => {
    expect(toFileTree(null)).toEqual([]);
  });
});

describe("citations and answers", () => {
  it("maps a verified citation without inventing a language", () => {
    const reference = citationToFileReference({ ...CITATION, language: null });

    expect(reference.language).toBe("text");
    expect(reference.startLine).toBe(12);
    expect(reference.endLine).toBe(34);
    expect(reference.commitSha).toBe(CITATION.commit_sha);
    expect(reference.owner).toBe("acme");
  });

  it("maps a verified answer to a complete assistant message", () => {
    const message = answerToChatMessage(ANSWER, {
      id: "message-1",
      timestamp: "2026-10-02T09:00:00.000Z",
      evidence: { label: "strong", value: 0.91, basis: "hybrid_retrieval" },
    });

    expect(message.status).toBe("complete");
    expect(message.content).toBe(ANSWER.answer);
    expect(message.fileReferences).toHaveLength(1);
    expect(message.fileReferences?.[0]?.path).toBe("src/auth/sign.ts");
    expect(message.suggestedQuestions).toEqual(["How is the key rotated?"]);
    expect(message.evidence?.label).toBe("strong");
  });

  it("shows a stored streaming answer as interrupted, never complete", () => {
    const message = toChatMessage({
      id: "message-2",
      role: "assistant",
      status: "streaming",
      content: null,
      answer: null,
      created_at: "2026-10-02T09:00:00.000Z",
    });

    expect(message.status).toBe("interrupted");
    expect(message.error).toMatch(/interrupted/i);
  });

  it("keeps a stored failed answer failed", () => {
    const message = toChatMessage({
      id: "message-3",
      role: "assistant",
      status: "failed",
      content: null,
      answer: null,
      created_at: "2026-10-02T09:00:00.000Z",
    });

    expect(message.status).toBe("failed");
  });

  it("replays a stored answer as complete with citations", () => {
    const stored: StoredMessage = {
      id: "message-4",
      role: "assistant",
      status: "complete",
      content: null,
      answer: ANSWER,
      created_at: "2026-10-02T09:00:00.000Z",
    };

    const message = toChatMessage(stored);

    expect(message.status).toBe("complete");
    expect(message.fileReferences).toHaveLength(1);
  });
});

describe("toChatDetail", () => {
  it("counts user turns rather than every message", () => {
    const detail: ChatDetail = {
      id: "chat-1",
      title: "Auth flow",
      connection_id: "connection-1",
      connection_login: "octocat",
      account_active: true,
      repository_id: SUMMARY.id,
      branch: "main",
      indexed_commit_sha: SUMMARY.indexed_commit_sha,
      messages: [
        {
          id: "m1",
          role: "user",
          status: "complete",
          content: "How does signing work?",
          answer: null,
          created_at: "2026-10-02T09:00:00.000Z",
        },
        {
          id: "m2",
          role: "assistant",
          status: "complete",
          content: null,
          answer: ANSWER,
          created_at: "2026-10-02T09:00:01.000Z",
        },
      ],
    };

    const chat = toChatDetail(detail);

    expect(chat.id).toBe("chat-1");
    expect(chat.messages).toHaveLength(2);
    expect(chat.messageCount).toBe(1);
    expect(chat.connectionLogin).toBe("octocat");
  });
});

describe("file details", () => {
  const content: FileContent = {
    path: "src/auth/sign.ts",
    branch: "main",
    commit_sha: "d".repeat(40),
    language: "TypeScript",
    line_count: 120,
    content: "export function sign() {}\n",
    truncated: false,
  };

  it("pins the GitHub URL to the commit and the cited lines", () => {
    const file = toFileDetail(content, {
      owner: "acme",
      repo: "widgets",
      startLine: 12,
      endLine: 34,
    });

    expect(file.githubUrl).toBe(
      `https://github.com/acme/widgets/blob/${"d".repeat(40)}/src/auth/sign.ts#L12-L34`,
    );
    expect(file.focusStartLine).toBe(12);
    expect(file.focusEndLine).toBe(34);
  });

  it("encodes each path segment and omits the anchor without a citation", () => {
    const url = fileGithubUrl("acme", "widgets", "e".repeat(40), "docs/with space/read me.md");

    expect(url).toBe(
      `https://github.com/acme/widgets/blob/${"e".repeat(40)}/docs/with%20space/read%20me.md`,
    );
    expect(fileGithubUrl(undefined, "widgets", "e".repeat(40), "a.ts")).toBeNull();
  });
});

describe("copy helpers", () => {
  it("describes retrieval relevance without inventing a confidence percentage", () => {
    expect(evidenceSummary({ label: "strong", value: 0.9, basis: "hybrid_retrieval" })).toBe(
      "Strong retrieval match",
    );
    expect(evidenceSummary(null)).toBeNull();
  });

  it("bounds the derived chat title", () => {
    const title = titleFromQuestion("a".repeat(200));

    expect(title.length).toBeLessThanOrEqual(80);
    expect(title.endsWith("…")).toBe(true);
  });
});
