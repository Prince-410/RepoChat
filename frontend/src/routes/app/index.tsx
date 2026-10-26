import { createFileRoute } from "@tanstack/react-router";
import { AppStateProvider } from "@/hooks/useAppState";
import { AppLayout } from "@/components/layout/AppLayout";

export const Route = createFileRoute("/app/")({
  head: () => ({
    meta: [
      { title: "RepoChat — Codebase Assistant Workspace" },
      {
        name: "description",
        content: "Interactive AI codebase exploration workspace for developers.",
      },
    ],
  }),
  component: AppPage,
});

function AppPage() {
  return (
    <AppStateProvider>
      <AppLayout />
    </AppStateProvider>
  );
}
