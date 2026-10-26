import { createFileRoute, Outlet } from "@tanstack/react-router";
import { AppStateProvider } from "@/hooks/useAppState";

export const Route = createFileRoute("/app")({
  component: AppLayoutRoute,
});

function AppLayoutRoute() {
  return (
    <AppStateProvider>
      <Outlet />
    </AppStateProvider>
  );
}
