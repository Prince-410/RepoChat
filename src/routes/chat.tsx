import { createFileRoute } from "@tanstack/react-router";
import { ChatPage } from "@/components/chat/ChatPage";

/**
 * Chat route.
 *
 * The page lives in `components/chat/ChatPage` so the workspace can be tested
 * without mounting the router. This file is only route registration and
 * metadata.
 *
 * Route files must not statically import `@/server/` — server code is pulled in
 * inside the handlers so it never reaches the browser bundle.
 * `src/test/app-routing.test.tsx` enforces that.
 */
export const Route = createFileRoute("/chat")({
  head: () => ({
    meta: [
      { title: "Workspace — RepoChat" },
      {
        name: "description",
        content:
          "Ask questions about your repository and get answers with file references and code snippets.",
      },
      { property: "og:title", content: "Workspace — RepoChat" },
      {
        property: "og:description",
        content:
          "Chat with your codebase, with every answer traced to the exact files and lines it came from.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ChatPage,
});
