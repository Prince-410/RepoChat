import React from "react";
import { FrogMascot } from "@/components/mascot/FrogMascot";
import { FileReference } from "@/components/chat/FileReference";
import { CodeBlock } from "@/components/chat/CodeBlock";
import { Sparkles } from "lucide-react";
import type { ChatMessage } from "@/types/chat";
import { useAppState } from "@/hooks/useAppState";

interface AssistantMessageProps {
  message: ChatMessage;
}

export function AssistantMessage({ message }: AssistantMessageProps) {
  const { sendMessage } = useAppState();

  const formattedTime = new Date(message.timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="flex items-start gap-3 py-3">
      <FrogMascot variant="assistant" size={32} className="mt-0.5" />
      <div className="min-w-0 flex-1 space-y-3">
        {/* Header with demo badge and timestamp */}
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-foreground">RepoChat</span>
          <span className="inline-flex items-center gap-1 rounded bg-sun/40 px-1.5 py-0.5 text-[10px] font-medium text-foreground">
            <Sparkles className="size-2.5 text-ember" />
            Demo Mode
          </span>
          <span className="text-[10px] text-muted-foreground">{formattedTime}</span>
        </div>

        {/* Content body */}
        <div className="text-sm leading-relaxed text-foreground space-y-2.5">
          {renderFormattedContent(message.content)}
        </div>

        {/* File references section */}
        {message.fileReferences && message.fileReferences.length > 0 && (
          <div className="pt-1 space-y-1.5">
            <p className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
              Referenced Files ({message.fileReferences.length})
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {message.fileReferences.map((ref) => (
                <FileReference key={ref.path} reference={ref} />
              ))}
            </div>
          </div>
        )}

        {/* Code blocks section */}
        {message.codeBlocks && message.codeBlocks.length > 0 && (
          <div className="pt-1">
            {message.codeBlocks.map((block, idx) => (
              <CodeBlock
                key={idx}
                code={block.code}
                language={block.language}
                filename={block.filename}
              />
            ))}
          </div>
        )}

        {/* Suggested follow-up questions */}
        {message.suggestedQuestions && message.suggestedQuestions.length > 0 && (
          <div className="pt-2">
            <p className="text-[11px] font-semibold text-muted-foreground mb-1.5">
              Suggested follow-ups:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {message.suggestedQuestions.map((question, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => sendMessage(question)}
                  className="rounded-full border border-border bg-card px-3 py-1 text-xs text-foreground transition-all hover:border-olive hover:bg-olive/10 hover:text-foreground active:scale-98 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
                >
                  {question} →
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Lightweight formatting for markdown headers, lists, code, and bold text
 */
function renderFormattedContent(content: string) {
  const blocks = content.split("\n\n");

  return blocks.map((block, index) => {
    // Markdown H3
    if (block.startsWith("### ")) {
      return (
        <h3 key={index} className="text-base font-bold text-foreground mt-2">
          {block.replace("### ", "")}
        </h3>
      );
    }

    // Numbered list
    if (/^\d+\.\s/.test(block)) {
      const items = block.split("\n");
      return (
        <ol key={index} className="list-decimal space-y-1 pl-5">
          {items.map((item, itemIdx) => {
            const clean = item.replace(/^\d+\.\s*/, "");
            return <li key={itemIdx}>{renderInlineMarkdown(clean)}</li>;
          })}
        </ol>
      );
    }

    // Bullet list
    if (block.startsWith("- ") || block.startsWith("* ")) {
      const items = block.split("\n");
      return (
        <ul key={index} className="list-disc space-y-1 pl-5">
          {items.map((item, itemIdx) => {
            const clean = item.replace(/^[-*]\s*/, "");
            return <li key={itemIdx}>{renderInlineMarkdown(clean)}</li>;
          })}
        </ul>
      );
    }

    // Normal paragraph
    return <p key={index}>{renderInlineMarkdown(block)}</p>;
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
          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] text-foreground font-medium"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}
