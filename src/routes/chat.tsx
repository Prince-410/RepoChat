import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * The workspace moved to `/app`. Old links, bookmarks and OAuth returns that
 * still point at `/chat` land there instead of a blank page.
 */
export const Route = createFileRoute("/chat")({
  beforeLoad: () => {
    throw redirect({ to: "/app", replace: true });
  },
});
