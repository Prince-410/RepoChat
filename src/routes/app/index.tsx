import { createFileRoute } from "@tanstack/react-router";
import { AppLayout } from "@/components/layout/AppLayout";

export const Route = createFileRoute("/app/")({
  head: () => ({
    meta: [
      { title: "RepoChat — Codebase Assistant Workspace" },
      {
        name: "description",
        content: "Ask questions about an indexed repository and read every cited file.",
      },
    ],
  }),
  component: AppLayout,
});
