import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { FrogMascot } from "@/components/mascot/FrogMascot";
import { GithubIcon } from "./GithubIcon";
import { ConnectGithubDialog } from "@/components/landing/ConnectGithubDialog";
import { Link } from "@tanstack/react-router";

export function HeroSection() {
  const [connectOpen, setConnectOpen] = useState(false);

  return (
    <>
      <section
        id="top"
        className="container-page grid items-center gap-6 pb-12 pt-8 md:gap-10 md:pb-20 md:pt-16 lg:grid-cols-[1.05fr_1fr] lg:gap-12 lg:py-24"
      >
        <div>
          <p className="text-[11px] font-semibold tracking-[0.2em] text-muted-foreground sm:text-xs uppercase">
            YOUR CODEBASE. ANSWERED.
          </p>
          <h1 className="mt-4 text-[42px] sm:text-6xl lg:text-[4rem] xl:text-[4.5rem] font-bold leading-[1.03] tracking-[-0.035em]">
            <span className="text-foreground">Give your codebase</span>
            <br />
            <span className="text-ember">to a frog.</span>
          </h1>
          <p className="mt-4 max-w-[22rem] text-[16px] sm:text-lg leading-relaxed text-muted-foreground sm:max-w-md md:mt-6">
            Connect a GitHub repository. Ask questions. Understand your code.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-2.5 sm:gap-3 md:mt-8">
            <button
              type="button"
              onClick={() => setConnectOpen(true)}
              className="group inline-flex h-12 sm:h-14 shrink-0 items-center gap-2 whitespace-nowrap rounded-md bg-foreground px-4 text-sm sm:text-base font-semibold text-background transition-opacity hover:opacity-90 active:scale-98"
            >
              <GithubIcon className="size-[18px]" />
              <span>Connect GitHub</span>
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
            </button>
            <Link
              to="/app"
              className="inline-flex h-12 sm:h-14 shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-border bg-card px-4 sm:px-5 text-sm sm:text-base font-semibold text-foreground transition-colors hover:border-foreground/40 hover:bg-surface active:scale-98"
            >
              Open workspace
            </Link>
          </div>
        </div>

        <div className="relative mx-auto mt-2 w-full max-w-[340px] sm:max-w-[460px] lg:max-w-[560px] lg:mt-0">
          <div
            aria-hidden
            className="blob-sun absolute left-[12%] right-[8%] top-[14%] bottom-[6%] -z-10"
          />
          <FrogMascot variant="hero" eager className="relative z-0" />
        </div>
      </section>

      {/* Accessible Connect GitHub Dialog */}
      <ConnectGithubDialog open={connectOpen} onClose={() => setConnectOpen(false)} />
    </>
  );
}
