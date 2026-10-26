import React from "react";
import { FrogMascot } from "@/components/mascot/FrogMascot";
import { FileReference } from "@/components/chat/FileReference";
import { CodeBlock } from "@/components/chat/CodeBlock";
import { AlertTriangle, CheckCircle2, CircleSlash, Sparkles } from "lucide-react";
import type { ChatMessage } from "@/types/chat";
import { useAppState } from "@/hooks/useAppState";
import { evidenceSummary, shortCommit } from "@/lib/view-models";
import { cn } from "@/lib/utils";

interface AssistantMessageProps {
  message: ChatMessage;
}

export function AssistantMessage({ message }: AssistantMessageProps) {
  const { sendMessage, isThinking, canAsk } = useAppState();

  const sentAt = new Date(message.timestamp);
  const formattedTime = Number.isNaN(sentAt.getTime())
    ? ""
    : sentAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const failed = message.status === "failed";
  const interrupted = message.status === "interrupted";
  const citations = message.fileReferences ?? [];
  const followUps = message.suggestedQuestions ?? [];
  const commit = citations[0]?.commitSha ?? null;
  const evidence = evidenceSummary(message.evidence);

  return (
    <article
      aria-label="Assistant answer"
      className="flex animate-in items-start gap-3 py-3 fade-in-0 slide-in-from-bottom-2 duration-500 ease-out"
    >
      <FrogMascot variant="assistant" size={32} className="mt-0.5" />
      <div className="min-w-0 flex-1 space-y-3">
        {/* Header with the real provenance of this answer */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-foreground">RepoChat</span>

          {failed ? (
            <span className="inline-flex items-center gap-1 rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
              <AlertTriangle className="size-2.5" />
              Failed
            </span>
          ) : interrupted ? (
            <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              <CircleSlash className="size-2.5" />
              Interrupted
            </span>
          ) : message.insufficientEvidence ? (
            <span className="inline-flex items-center gap-1 rounded bg-sun/40 px-1.5 py-0.5 text-[10px] font-medium text-foreground">
              <AlertTriangle className="size-2.5 text-ember" />
              Insufficient evidence
            </span>
          ) : evidence ? (
            <span className="inline-flex items-center gap-1 rounded bg-sun/40 px-1.5 py-0.5 text-[10px] font-medium text-foreground">
              <Sparkles className="size-2.5 text-ember" />
              {evidence}
            </span>
          ) : null}

          {commit && !failed && !interrupted && (
            <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
              <CheckCircle2 className="size-2.5 text-olive" />
              <span className="font-mono">{shortCommit(commit)}</span>
            </span>
          )}

          {formattedTime && (
            <span className="text-[10px] text-muted-foreground">{formattedTime}</span>
          )}
        </div>

        {/* Content body */}
        {message.content.trim() ? (
          <div className="space-y-2.5 text-sm leading-relaxed text-foreground">
            {renderContent(message.content)}
          </div>
        ) : (
          !failed &&
          !interrupted && (
            <p className="text-sm italic text-muted-foreground">
              The answer completed without any text.
            </p>
          )
        )}

        {(failed || interrupted) && (
          <p className="flex items-start gap-1.5 rounded-md border border-border bg-muted/50 px-2.5 py-2 text-[11px] text-muted-foreground">
            <AlertTriangle className="mt-0.5 size-3 shrink-0 text-ember" />
            <span>
              {message.error ??
                (interrupted
                  ? "This response was interrupted before it finished."
                  : "This response could not be completed.")}
            </span>
          </p>
        )}

        {/* Verified file references */}
        {citations.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Cited files ({citations.length})
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {citations.map((reference, index) => (
                <div
                  key={`${reference.path}:${reference.startLine}-${reference.endLine}:${index}`}
                  className="animate-in fill-mode-both fade-in-0 slide-in-from-bottom-1 duration-300"
                  style={{ animationDelay: `${80 + Math.min(index, 6) * 45}ms` }}
                >
                  <FileReference reference={reference} className="h-full" />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Code blocks explicitly attached to the message */}
        {message.codeBlocks && message.codeBlocks.length > 0 && (
          <div className="pt-1">
            {message.codeBlocks.map((block, index) => (
              <CodeBlock
                key={index}
                code={block.code}
                language={block.language}
                filename={block.filename}
              />
            ))}
          </div>
        )}

        {/* Suggested follow-up questions */}
        {followUps.length > 0 && message.status === "complete" && (
          <div
            className="animate-in fill-mode-both pt-2 fade-in-0 duration-300"
            style={{ animationDelay: "160ms" }}
          >
            <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
              Suggested follow-ups:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {followUps.map((question, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => sendMessage(question)}
                  disabled={isThinking || !canAsk}
                  className="rounded-full border border-border bg-card px-3 py-1 text-xs text-foreground transition-all hover:border-olive hover:bg-olive/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember active:scale-98 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {question} →
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

/**
 * Renders fenced code blocks as CodeBlock and the remaining prose as formatted
 * paragraphs, lists and inline code.
 */
function renderContent(content: string) {
  const segments = content.split(/```/);
  return segments.map((segment, index) => {
    if (index % 2 === 1) {
      const newline = segment.indexOf("\n");
      const language =
        (newline === -1 ? segment : segment.slice(0, newline)).trim().toLowerCase() || "text";
      const code = newline === -1 ? "" : segment.slice(newline + 1);
      if (!code.trim()) return null;
      return <CodeBlock key={`code-${index}`} code={code} language={language} />;
    }
    const prose = segment.trim();
    if (!prose) return null;
    return <React.Fragment key={`prose-${index}`}>{renderFormattedContent(prose)}</React.Fragment>;
  });
}

/**
 * Lightweight formatting for markdown headers, lists, code, and bold text
 */
function renderFormattedContent(content: string) {
  const blocks = content.split(/\n{2,}/);

  return blocks.map((block, index) => {
    const trimmed = block.trim();
    if (!trimmed) return null;

    // Markdown headings
    if (/^#{1,3}\s/.test(trimmed)) {
      return (
        <h3 key={index} className="mt-2 text-base font-bold text-foreground">
          {trimmed.replace(/^#{1,3}\s+/, "")}
        </h3>
      );
    }

    // Numbered list
    if (/^\d+\.\s/.test(trimmed)) {
      const items = trimmed.split("\n").filter((line) => line.trim());
      return (
        <ol key={index} className="list-decimal space-y-1 pl-5">
          {items.map((item, itemIdx) => (
            <li key={itemIdx}>{renderInlineMarkdown(item.replace(/^\d+\.\s*/, ""))}</li>
          ))}
        </ol>
      );
    }

    // Bullet list
    if (/^[-*]\s/.test(trimmed)) {
      const items = trimmed.split("\n").filter((line) => line.trim());
      return (
        <ul key={index} className="list-disc space-y-1 pl-5">
          {items.map((item, itemIdx) => (
            <li key={itemIdx}>{renderInlineMarkdown(item.replace(/^[-*]\s*/, ""))}</li>
          ))}
        </ul>
      );
    }

    // Normal paragraph
    return <p key={index}>{renderInlineMarkdown(trimmed)}</p>;
  });
}

function renderInlineMarkdown(text: string) {
  // Split on bold (**text**) and code (`code`)
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);

  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={i} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={i}
          className={cn(
            "rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] font-medium text-foreground",
          )}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}
