"use client";

/**
 * Answer view.
 *
 * The visual design is the original Lovable one: same card, same section
 * headings, same badges, same code block. What changed is the *content*.
 *
 * Previously this component rendered a fabricated answer - invented sources,
 * invented line ranges, and a "confidence" number that was a hard-coded 0.94.
 * It now renders a real, server-verified answer:
 *
 *  - every source is a citation the server checked against the indexed snapshot
 *  - the badge shows a **retrieval evidence score**, which measures how well the
 *    retrieved code matched the question - not a probability that the answer is
 *    correct, and labelled as such
 *  - an insufficient-evidence answer says so instead of inventing detail
 *
 * Nothing here injects repository text as HTML; code is rendered as text.
 */

import { useState } from "react";
import { FileCode2, ListOrdered, Gauge, Code2, HelpCircle, AlertTriangle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CodeBlock } from "./CodeBlock";
import type { Citation, EvidenceScore } from "@/lib/api/types";
import { cn } from "@/lib/utils";

/** Renders `backtick` spans as inline code, without interpreting HTML. */
export function InlineText({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("`") ? (
          <code
            key={i}
            className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-accent-foreground"
          >
            {p.slice(1, -1)}
          </code>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

/**
 * Retrieval evidence, explicitly not correctness.
 *
 * The tooltip says so, because a percentage sitting next to an answer is
 * exactly the kind of number users read as a guarantee.
 */
export function EvidenceBadge({ score }: { score: EvidenceScore | null | undefined }) {
  if (!score) {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
        title="No retrieval score: the index produced no matching evidence."
      >
        <Gauge className="h-3 w-3" aria-hidden />
        <span className="sr-only">Retrieval evidence: </span>
        none
      </span>
    );
  }

  const pct = Math.round(score.value * 100);
  const level = score.label;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        level === "strong"
          ? "bg-success-soft text-success"
          : level === "moderate"
            ? "bg-warning-soft text-warning"
            : "bg-muted text-muted-foreground",
      )}
      title={`Retrieval evidence ${pct}% — how well the indexed code matched the question. This is not a measure of whether the answer is correct.`}
    >
      <Gauge className="h-3 w-3" aria-hidden />
      <span className="sr-only">Retrieval evidence: </span>
      {level} · {pct}%
    </span>
  );
}

export interface AnswerViewProps {
  answer: string;
  citations: Citation[];
  followUpQuestions?: string[];
  insufficientEvidence?: boolean;
  evidence?: EvidenceScore | null;
  /** Set while tokens are still arriving, so the user knows it is not stuck. */
  streaming?: boolean;
}

export function AnswerView({
  answer,
  citations,
  followUpQuestions = [],
  insufficientEvidence = false,
  evidence,
  streaming = false,
}: AnswerViewProps) {
  const [open, setOpen] = useState<Citation | null>(null);

  // The answer arrives as prose. Where the original design showed numbered
  // "how it works" steps, show the model's own paragraphs in order rather than
  // inventing a sequence it never stated.
  const paragraphs = answer
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <div className="space-y-6 text-[15px] leading-7">
      {insufficientEvidence && (
        <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2.5 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span>
            The indexed code does not cover this question. No answer is inferred from code that was
            not read.
          </span>
        </p>
      )}

      <section aria-labelledby="ans-body">
        <h3 id="ans-body" className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <ListOrdered className="h-4 w-4 text-primary" aria-hidden />
          {paragraphs.length > 1 ? "How it works" : "Answer"}
        </h3>
        {paragraphs.length > 1 ? (
          <ol className="space-y-2">
            {paragraphs.map((paragraph, i) => (
              <li key={i} className="flex gap-3">
                <span
                  className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary"
                  aria-hidden
                >
                  {i + 1}
                </span>
                <span className="min-w-0">
                  <InlineText text={paragraph} />
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p>
            <InlineText text={paragraphs[0] ?? (streaming ? "Reading the source…" : "")} />
          </p>
        )}
        {streaming && (
          <span role="status" className="sr-only">
            Answer is still being generated.
          </span>
        )}
      </section>

      {citations.length > 0 && (
        <section aria-labelledby="ans-files">
          <h3 id="ans-files" className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <FileCode2 className="h-4 w-4 text-primary" aria-hidden /> Source files used
          </h3>
          <ul className="space-y-2">
            {citations.map((citation) => (
              <li key={`${citation.path}:${citation.start_line}`}>
                <button
                  onClick={() => setOpen(citation)}
                  className="group flex w-full items-center gap-3 rounded-lg border bg-card px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-accent"
                  aria-label={`Open ${citation.path}, lines ${citation.start_line} to ${citation.end_line}`}
                >
                  <FileCode2 className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-[13px] text-primary group-hover:underline">
                      {citation.path}
                      <span className="text-muted-foreground">
                        :{citation.start_line}-{citation.end_line}
                      </span>
                    </span>
                    {citation.description && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {citation.description}
                      </span>
                    )}
                  </span>
                  <EvidenceBadge score={evidence} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {citations[0] && citations[0].snippet && (
        <section aria-labelledby="ans-ex">
          <h3 id="ans-ex" className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <Code2 className="h-4 w-4 text-primary" aria-hidden /> Cited source
          </h3>
          <CodeBlock
            file={citations[0].path}
            code={citations[0].snippet}
            startLine={citations[0].start_line}
          />
        </section>
      )}

      {followUpQuestions.length > 0 && (
        <section aria-labelledby="ans-followups">
          <h3 id="ans-followups" className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <HelpCircle className="h-4 w-4 text-primary" aria-hidden /> Follow-up questions
          </h3>
          <ul className="space-y-1">
            {followUpQuestions.map((question, i) => (
              <li key={i} className="text-muted-foreground">
                <InlineText text={question} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-w-2xl">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle className="font-mono text-base">{open.path}</DialogTitle>
                <DialogDescription className="flex flex-wrap items-center gap-2">
                  Lines {open.start_line}–{open.end_line} · commit {open.commit_sha.slice(0, 8)} ·{" "}
                  {open.language ?? "unknown"}
                  <EvidenceBadge score={evidence} />
                </DialogDescription>
              </DialogHeader>
              <CodeBlock file={open.path} code={open.snippet} startLine={open.start_line} />
              <a
                href={githubBlobUrl(open)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-primary underline-offset-2 hover:underline"
              >
                View on GitHub at this exact commit
              </a>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Commit-pinned GitHub URL, so a citation stays valid as the branch moves. */
function githubBlobUrl(citation: Citation): string {
  const encoded = citation.path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `https://github.com/${citation.owner ?? ""}/${citation.repo ?? ""}/blob/${encodeURIComponent(
    citation.commit_sha,
  )}/${encoded}#L${citation.start_line}-L${citation.end_line}`;
}
