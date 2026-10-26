import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";
import { getRepositories, getRepositoryById } from "@/services/repositoryService";
import { getFileDetail } from "@/services/fileService";
import { generateResponse } from "@/services/mockAssistant";

describe("App routing", () => {
  it("matches a page for / instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    const matches = router.matchRoutes("/");
    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });

  it("matches a page for /app instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    const matches = router.matchRoutes("/app");
    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
    expect(matches.at(-1)?.routeId).toBe("/app/");
  });

  it("matches a page for /app/chat/$chatId instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    const matches = router.matchRoutes("/app/chat/chat-1");
    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
    expect(matches.at(-1)?.routeId).toBe("/app/chat/$chatId");
  });
});

describe("Repository & File Services", () => {
  it("loads 3 demo repositories with full trees", () => {
    const repos = getRepositories();
    expect(repos).toHaveLength(3);
    expect(repos.map((r) => r.fullName)).toEqual([
      "vercel/next.js",
      "facebook/react",
      "pallets/flask",
    ]);
  });

  it("retrieves a repository by ID", () => {
    const repo = getRepositoryById("repo-nextjs");
    expect(repo).toBeDefined();
    expect(repo?.fullName).toBe("vercel/next.js");
    expect(repo?.branches).toContain("main");
    expect(repo?.fileTree.length).toBeGreaterThan(0);
  });

  it("retrieves file details with code snippets", () => {
    const file = getFileDetail("repo-nextjs", "app/layout.tsx");
    expect(file).toBeDefined();
    expect(file?.language).toBe("TypeScript");
    expect(file?.snippet).toContain("RootLayout");
  });
});

describe("Mock Assistant Engine", () => {
  it("generates structured answers for architecture questions", async () => {
    const res = await generateResponse("How is this project structured?", "repo-nextjs", "main");
    expect(res.content).toBeDefined();
    expect(res.content.length).toBeGreaterThan(50);
    expect(res.fileReferences?.length).toBeGreaterThan(0);
    expect(res.suggestedQuestions?.length).toBeGreaterThan(0);
  }, 10000);

  it("tailors answers to selected repository context", async () => {
    const resFlask = await generateResponse("Explain the structure", "repo-flask", "main");
    expect(resFlask.content).toContain("Flask");
  }, 10000);
});
