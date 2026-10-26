import { FrogMark } from "@/components/mascot/FrogMascot";

export function Footer() {
  return (
    <footer className="border-t border-border">
      <div className="container-page flex flex-col gap-4 py-8 text-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <FrogMark className="size-6" />
          <span className="font-extrabold">RepoChat</span>
          <span className="hidden text-muted-foreground sm:inline">
            — Understand your code, one question at a time.
          </span>
        </div>
        <p className="text-muted-foreground sm:hidden">
          Understand your code, one question at a time.
        </p>
        <nav aria-label="Footer" className="flex gap-6 font-medium text-muted-foreground">
          <a href="#features" className="hover:text-foreground">
            Features
          </a>
          <a href="#how-it-works" className="hover:text-foreground">
            How it works
          </a>
        </nav>
      </div>
    </footer>
  );
}
