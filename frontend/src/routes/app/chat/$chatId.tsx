import { createFileRoute } from "@tanstack/react-router";
import { AppStateProvider } from "@/hooks/useAppState";
import { AppLayout } from "@/components/layout/AppLayout";

export const Route = createFileRoute("/app/chat/$chatId")({
  head: () => ({
    meta: [
      { title: "RepoChat — Conversation" },
      { name: "description", content: "Explore repository context and codebase answers." },
    ],
  }),
  component: ChatRoutePage,
});

function ChatRoutePage() {
  const { chatId } = Route.useParams();

  return (
    <AppStateProvider initialChatId={chatId}>
      <AppLayout />
    </AppStateProvider>
  );
}
