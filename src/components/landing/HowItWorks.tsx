import { FrogMark } from "@/components/mascot/FrogMascot";
import { GithubIcon } from "./GithubIcon";
import { Network, FileSearch } from "lucide-react";

const steps = [
  {
    n: "01",
    t: "Connect",
    d: "Connect a GitHub repository.",
    icon: <GithubIcon className="size-5" />,
  },
  {
    n: "02",
    t: "Explore",
    d: "The frog maps the codebase.",
    icon: <Network className="size-5 text-olive" strokeWidth={1.75} />,
  },
  {
    n: "03",
    t: "Ask",
    d: "Get answers with file references.",
    icon: <FileSearch className="size-5 text-ember" strokeWidth={1.75} />,
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="container-page scroll-mt-20 pb-24 md:pb-32">
      <div className="flex items-center gap-3">
        <FrogMark className="size-9" />
        <h2 className="text-[28px] font-bold tracking-[-0.03em] sm:text-4xl">
          From repository to understanding.
        </h2>
      </div>
      <ol className="mt-12 grid gap-px overflow-hidden rounded-lg border border-border bg-border md:grid-cols-3">
        {steps.map((s) => (
          <li key={s.n} className="bg-background p-7">
            <div className="flex items-center justify-between">
              <span className="font-mono text-sm text-muted-foreground">{s.n}</span>
              {s.icon}
            </div>
            <h3 className="mt-10 text-xl font-bold">{s.t}</h3>
            <p className="mt-1.5 text-muted-foreground">{s.d}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
