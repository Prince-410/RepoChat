import { useState } from "react";
import { ArrowRight, Menu, X } from "lucide-react";
import { FrogMark } from "@/components/mascot/FrogMascot";
import { GithubIcon } from "./GithubIcon";
import { Link } from "@tanstack/react-router";

const links = [
  { href: "#features", label: "Features" },
  { href: "#how-it-works", label: "How it works" },
  { href: "#preview", label: "Preview" },
];

export function Navbar() {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/90 backdrop-blur">
      <nav
        className="container-page flex h-[72px] items-center justify-between gap-4"
        aria-label="Main"
      >
        <a href="#top" className="flex items-center gap-2.5 font-bold tracking-tight">
          <FrogMark />
          <span className="text-lg">RepoChat</span>
        </a>
        <ul className="hidden items-center gap-8 text-sm font-medium text-muted-foreground md:flex">
          {links.map((l) => (
            <li key={l.href}>
              <a href={l.href} className="transition-colors hover:text-foreground">
                {l.label}
              </a>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-2 sm:gap-4">
          <a
            href="https://github.com"
            target="_blank"
            rel="noreferrer"
            aria-label="GitHub"
            className="hidden p-1 text-foreground/80 hover:text-foreground sm:block"
          >
            <GithubIcon className="size-5" />
          </a>
          <Link
            to="/app"
            className="group inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-[13px] sm:h-10 sm:px-4 sm:text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            <span>Get Started</span>
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
          <button
            className="-mr-2 p-2 md:hidden"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </nav>
      {open && (
        <ul className="container-page flex flex-col gap-1 border-t border-border pb-4 pt-2 md:hidden">
          {links.map((l) => (
            <li key={l.href}>
              <a
                href={l.href}
                onClick={() => setOpen(false)}
                className="block py-2.5 font-medium text-foreground hover:text-ember"
              >
                {l.label}
              </a>
            </li>
          ))}
          <li className="pt-2">
            <Link
              to="/app"
              onClick={() => setOpen(false)}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-md bg-primary text-sm font-semibold text-primary-foreground"
            >
              Get Started →
            </Link>
          </li>
        </ul>
      )}
    </header>
  );
}
