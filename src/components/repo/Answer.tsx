import { useState } from "react";
import { FileCode2, ListOrdered, Gauge, Code2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CodeBlock } from "./CodeBlock";
import type { Answer, Source } from "@/lib/mock-data";
import { cn } from "@/lib/utils";

export function InlineText({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("`") ? (
          <code key={i} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-accent-foreground">
            {p.slice(1, -1)}
          </code>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

export function Confidence({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const level = value >= 0.85 ? "High" : value >= 0.7 ? "Medium" : "Low";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        level === "High" ? "bg-success-soft text-success" : "bg-warning-soft text-warning",
      )}
      title={`Retrieval confidence ${pct}%`}
    >
      <Gauge className="h-3 w-3" aria-hidden />
      <span className="sr-only">Retrieval confidence: </span>
      {level} · {pct}%
    </span>
  );
}

export function AnswerView({ answer }: { answer: Answer }) {
  const [open, setOpen] = useState<Source | null>(null);
  return (
    <div className="space-y-6 text-[15px] leading-7">
      <p>
        <InlineText text={answer.intro} />
      </p>

      <section aria-labelledby="ans-steps">
        <h3 id="ans-steps" className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <ListOrdered className="h-4 w-4 text-primary" aria-hidden /> How it works
        </h3>
        <ol className="space-y-2">
          {answer.steps.map((s, i) => (
            <li key={i} className="flex gap-3">
              <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary" aria-hidden>
                {i + 1}
              </span>
              <span className="min-w-0">
                <InlineText text={s} />
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="ans-files">
        <h3 id="ans-files" className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <FileCode2 className="h-4 w-4 text-primary" aria-hidden /> Source files used
        </h3>
        <ul className="space-y-2">
          {answer.sources.map((s) => (
            <li key={s.path}>
              <button
                onClick={() => setOpen(s)}
                className="group flex w-full items-center gap-3 rounded-lg border bg-card px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-accent"
                aria-label={`Open ${s.path}, lines ${s.lines[0]} to ${s.lines[1]}`}
              >
                <FileCode2 className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[13px] text-primary group-hover:underline">
                    {s.path}
                    <span className="text-muted-foreground">:{s.lines[0]}-{s.lines[1]}</span>
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{s.description}</span>
                </span>
                <Confidence value={s.confidence} />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {answer.example && (
        <section aria-labelledby="ans-ex">
          <h3 id="ans-ex" className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <Code2 className="h-4 w-4 text-primary" aria-hidden /> {answer.example.title}
          </h3>
          <CodeBlock
            file={answer.example.source.path}
            code={answer.example.source.snippet}
            startLine={answer.example.source.lines[0]}
            highlight={[answer.example.source.lines[0] + 5]}
          />
        </section>
      )}

      {answer.outro && (
        <p className="text-muted-foreground">
          <InlineText text={answer.outro} />
        </p>
      )}

      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-w-2xl">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle className="font-mono text-base">{open.path}</DialogTitle>
                <DialogDescription className="flex flex-wrap items-center gap-2">
                  Lines {open.lines[0]}–{open.lines[1]} · {open.description}
                  <Confidence value={open.confidence} />
                </DialogDescription>
              </DialogHeader>
              <CodeBlock file={open.path} code={open.snippet} startLine={open.lines[0]} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
