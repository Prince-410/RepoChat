import { useState } from "react";
import { Check, Copy, FileCode2 } from "lucide-react";
import { cn } from "@/lib/utils";

const KEYWORDS =
  /^(export|default|function|return|const|let|import|from|async|def|await|if|not|raise|class|else|for|in|try|except|with|as|None|True|False|interface|type)$/;

type Tok = { t: string; c?: string | undefined };

function tokenize(line: string): Tok[] {
  const out: Tok[] = [];
  const re =
    /(#.*$|\/\/.*$)|("[^"]*"|'[^']*'|`[^`]*`)|(\b\d+\b)|(@?[A-Za-z_][\w]*)(?=\s*\()|([A-Za-z_]\w*)|(\s+|.)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (m[1]) out.push({ t: m[1], c: "text-syn-comment italic" });
    else if (m[2]) out.push({ t: m[2], c: "text-syn-string" });
    else if (m[3]) out.push({ t: m[3], c: "text-syn-number" });
    else if (m[4])
      out.push({ t: m[4], c: KEYWORDS.test(m[4]) ? "text-syn-keyword" : "text-syn-fn" });
    else if (m[5]) out.push({ t: m[5], c: KEYWORDS.test(m[5]) ? "text-syn-keyword" : undefined });
    else out.push({ t: m[0] });
  }
  return out;
}

export function CodeBlock({
  file,
  code,
  startLine = 1,
  highlight = [],
  className,
}: {
  file: string;
  code: string;
  startLine?: number;
  highlight?: number[];
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const lines = code.replace(/\n$/, "").split("\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Clipboard access can be denied (insecure origin, permissions). The
      // snippet is still selectable, so this is not worth an error banner.
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <figure className={cn("overflow-hidden rounded-lg border bg-code", className)}>
      <figcaption className="flex items-center justify-between border-b bg-card px-3 py-2">
        <span className="flex min-w-0 items-center gap-2 font-mono text-xs text-foreground">
          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">{file}</span>
          <span className="text-muted-foreground">
            L{startLine}–{startLine + lines.length - 1}
          </span>
        </span>
        <button
          onClick={copy}
          aria-label={copied ? "Copied" : `Copy code from ${file}`}
          className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
        </button>
      </figcaption>
      <pre className="overflow-x-auto py-2 font-mono text-[12.5px] leading-6">
        <code>
          {lines.map((l, i) => {
            const n = startLine + i;
            return (
              <div key={i} className={cn("flex pr-4", highlight.includes(n) && "bg-code-line")}>
                <span
                  className="w-10 shrink-0 select-none pr-3 text-right text-muted-foreground"
                  aria-hidden
                >
                  {n}
                </span>
                <span className="whitespace-pre">
                  {tokenize(l).map((tk, j) => (
                    <span key={j} className={tk.c}>
                      {tk.t}
                    </span>
                  ))}
                </span>
              </div>
            );
          })}
        </code>
      </pre>
    </figure>
  );
}
