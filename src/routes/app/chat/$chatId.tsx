import { createFileRoute } from "@tanstack/react-router";
import { AppLayout } from "@/components/layout/AppLayout";

export const Route = createFileRoute("/app/chat/$chatId")({
  head: () => ({
    meta: [
      { title: "RepoChat — Conversation" },
      { name: "description", content: "A saved conversation with verified repository citations." },
    ],
  }),
  component: AppLayout,
});
