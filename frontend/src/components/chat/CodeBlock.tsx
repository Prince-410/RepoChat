import React, { useState } from "react";
import { Check, Copy, FileCode } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export interface CodeBlockProps {
  code: string;
  language?: string | undefined;
  filename?: string | undefined;
  className?: string | undefined;
}

export function CodeBlock({ code, language = "text", filename, className }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(code);
        setCopied(true);
        toast.success("Snippet copied to clipboard");
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      toast.error("Failed to copy to clipboard");
    }
  };

  const lines = code.trim().split("\n");

  return (
    <div
      className={cn(
        "group relative my-3 overflow-hidden rounded-lg border border-border bg-[#191A17] text-[#F4F0E9] shadow-sm",
        className,
      )}
    >
      {/* Header with language/filename & copy button */}
      <div className="flex h-9 items-center justify-between border-b border-[#2D2E2B] bg-[#222320] px-3.5 text-xs text-[#B9BAB1]">
        <div className="flex items-center gap-1.5 font-mono text-[11px]">
          <FileCode className="size-3.5 text-olive" />
          <span className="font-semibold text-[#E5E0D7]">{filename ?? language}</span>
          {filename && <span className="text-[10px] text-[#8C8D85]">({language})</span>}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code snippet"
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-[#B9BAB1] transition-colors hover:bg-[#2D2E2B] hover:text-[#FFFFFF] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
        >
          {copied ? (
            <>
              <Check className="size-3.5 text-[#87913A]" />
              <span className="text-[#87913A]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="size-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      {/* Code body with line numbers */}
      <div className="overflow-x-auto p-3.5 text-[12px] leading-relaxed font-mono">
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, i) => (
              <tr key={i} className="leading-5">
                <td
                  aria-hidden
                  className="w-8 select-none pr-3 text-right text-[11px] text-[#66665E]"
                >
                  {i + 1}
                </td>
                <td className="whitespace-pre font-mono text-[#F4F0E9]">
                  {renderHighlightedLine(line)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Lightweight, zero-dependency token colorizer for code readability
 */
function renderHighlightedLine(line: string) {
  // Comments
  if (line.trim().startsWith("//") || line.trim().startsWith("#")) {
    return <span className="text-[#8C8D85] italic">{line}</span>;
  }

  // Keywords
  const parts = line.split(
    /(\b(?:import|export|default|function|const|let|var|class|return|if|else|from|async|await|type|interface|def|self)\b|"[^"]*"|'[^']*'|`[^`]*`)/g,
  );

  return parts.map((part, index) => {
    if (
      /^\b(import|export|default|function|const|let|var|class|return|if|else|from|async|await|type|interface|def|self)\b$/.test(
        part,
      )
    ) {
      return (
        <span key={index} className="text-[#E65336] font-medium">
          {part}
        </span>
      );
    }
    if (/^["'`].*["'`]$/.test(part)) {
      return (
        <span key={index} className="text-[#87913A]">
          {part}
        </span>
      );
    }
    return <span key={index}>{part}</span>;
  });
}
