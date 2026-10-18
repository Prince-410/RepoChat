import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Code2,
  FileText,
  Github,
  Search,
  Zap,
  Lightbulb,
  Sparkles,
  MonitorPlay,
  FileCode2,
  ShieldCheck,
} from "lucide-react";
import { CodeBlock } from "@/components/repo/CodeBlock";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "RepoChat — Chat with any codebase" },
      {
        name: "description",
        content:
          "Ask questions about any GitHub repository and get answers with file references, code snippets and explanations.",
      },
      { property: "og:title", content: "RepoChat — Chat with any codebase" },
      {
        property: "og:description",
        content: "RAG-powered answers about your code, with sources and line numbers.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Landing,
});

const features = [
  { icon: FileText, t: "Accurate answers", d: "With file references" },
  { icon: Code2, t: "Understand complex code", d: "Across multiple files" },
  { icon: Search, t: "Find & explain", d: "Functions, classes, APIs" },
  { icon: Zap, t: "Save time", d: "Explore and onboard faster" },
];
const steps = [
  { icon: Github, t: "Connect repository", d: "Link any public or private GitHub repo." },
  { icon: FileText, t: "Index & understand", d: "We parse, chunk and embed your codebase." },
  { icon: Search, t: "Ask questions", d: "Get answers with file references and snippets." },
  { icon: Lightbulb, t: "Explore & learn", d: "Understand architecture and onboard faster." },
];

function Landing() {
  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="skip-link rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground"
      >
        Skip to content
      </a>
      <header className="border-b bg-card/60 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4">
          <Link to="/" className="flex items-center gap-2.5 rounded-lg">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary text-primary-foreground">
              <Code2 className="h-5 w-5" aria-hidden />
            </span>
            <span className="text-lg font-bold">RepoChat</span>
          </Link>
          <nav aria-label="Primary" className="hidden md:block">
            <ul className="flex gap-7 text-sm font-medium text-muted-foreground">
              {["Features", "How it works", "FAQ"].map((n) => (
                <li key={n}>
                  <a
                    href={`#${n.toLowerCase().replace(/ /g, "-")}`}
                    className="hover:text-foreground"
                  >
                    {n}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <Link
            to="/chat"
            className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Get started
          </Link>
        </div>
      </header>

      <main id="main">
        <section className="mx-auto grid max-w-6xl gap-12 px-5 py-16 lg:grid-cols-[1fr_1.05fr] lg:py-20">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-primary-soft px-3 py-1.5 text-sm font-medium">
              <Sparkles className="h-4 w-4 text-primary" aria-hidden /> Your codebase.{" "}
              <span className="text-primary">Answered.</span>
            </p>
            <h1 className="mt-6 text-5xl font-extrabold leading-[1.02] tracking-tight sm:text-6xl">
              Chat with any <span className="text-gradient">codebase</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-muted-foreground">
              Ask questions about any GitHub repository and get clear answers with file references,
              code snippets and explanations. Powered by RAG and long‑context understanding.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                to="/chat"
                className="inline-flex items-center gap-3 rounded-xl bg-ink px-6 py-3.5 font-semibold text-ink-foreground hover:opacity-90"
              >
                <Github className="h-5 w-5" aria-hidden /> Connect GitHub{" "}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
              <Link
                to="/chat"
                className="inline-flex items-center gap-3 rounded-xl border bg-card px-6 py-3.5 font-semibold shadow-soft hover:bg-muted"
              >
                <MonitorPlay className="h-5 w-5" aria-hidden /> Try a demo repo
              </Link>
            </div>
            <ul id="features" className="mt-12 grid grid-cols-2 gap-6 sm:grid-cols-4">
              {features.map((f) => (
                <li key={f.t} className="text-center">
                  <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-primary-soft text-primary">
                    <f.icon className="h-5 w-5" aria-hidden />
                  </span>
                  <p className="mt-3 text-sm font-semibold">{f.t}</p>
                  <p className="text-xs text-muted-foreground">{f.d}</p>
                </li>
              ))}
            </ul>
          </div>

          {/*
            A mockup of the answer format, not an answer.

            This used to render a fabricated answer for a repository that does
            not exist, complete with invented file paths, line numbers and a
            hard-coded "94% confidence". A landing page has no index to read, so
            there is nothing truthful to show here — this panel now illustrates
            the *shape* of a real answer and says so, in the UI and to
            assistive technology. Every real answer comes from indexed code.
          */}
          <div
            aria-label="Illustration of the answer format. This is not a real answer."
            role="region"
            className="rounded-2xl border bg-card p-5 shadow-panel"
          >
            <div className="mb-4 flex items-center justify-between border-b pb-3 text-sm">
              <span className="flex items-center gap-2 font-medium">
                <Github className="h-4 w-4" aria-hidden /> your-org/your-repo
              </span>
              <span className="rounded-md border px-2 py-0.5 font-mono text-xs">main</span>
            </div>
            <p className="mb-4 ml-auto w-fit rounded-xl bg-primary-soft px-3 py-2 text-sm">
              How is user authentication implemented?
            </p>

            <div className="space-y-4 text-[15px] leading-7">
              <div>
                <p className="text-muted-foreground">
                  An answer is written <em>only</em> from code that was retrieved and shown to the
                  model. Every claim below it is traceable to a real file at a real commit.
                </p>
              </div>

              <section>
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <FileCode2 className="h-4 w-4 text-primary" aria-hidden /> Source files used
                </h3>
                <ul className="space-y-2">
                  <li className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5">
                    <FileCode2 className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-[13px] text-primary">
                        src/auth/session.py<span className="text-muted-foreground">:41-88</span>
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        Where the session cookie is created and validated
                      </span>
                    </span>
                  </li>
                  <li className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5">
                    <FileCode2 className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-[13px] text-primary">
                        src/routes/login.py<span className="text-muted-foreground">:12-57</span>
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        The login endpoint that calls into the session module
                      </span>
                    </span>
                  </li>
                </ul>
              </section>

              <CodeBlock
                file="src/auth/session.py"
                startLine={41}
                code={
                  'def create_session(user_id: str, ttl: int = SESSION_TTL) -> str:\n    """Issue a signed session token for `user_id`."""\n    payload = {"sub": user_id, "exp": now() + ttl}\n    return signer.dumps(payload)'
                }
              />

              <p className="flex items-start gap-2 rounded-lg border border-success/40 bg-success-soft px-3 py-2.5 text-sm">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
                <span>
                  Line ranges are checked against the indexed snapshot before the answer is sent. A
                  citation that does not exist is dropped, not displayed.
                </span>
              </p>

              <p className="border-t pt-3 text-xs text-muted-foreground">
                This panel is a mockup of the answer layout. Nothing here was retrieved from a
                repository — real answers appear once you index a codebase.
              </p>
            </div>
          </div>
        </section>

        <section id="how-it-works" aria-labelledby="hiw" className="mx-auto max-w-6xl px-5 pb-20">
          <h2 id="hiw" className="text-center text-3xl font-bold tracking-tight">
            How it works
          </h2>
          <p className="mt-2 text-center text-muted-foreground">
            From repository to insights in a few steps.
          </p>
          <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((s, i) => (
              <li key={s.t} className="flex gap-4 rounded-xl border bg-card p-5">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
                  <s.icon className="h-5 w-5" aria-hidden />
                </span>
                <div>
                  <h3 className="font-semibold">
                    {i + 1}. {s.t}
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">{s.d}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section id="faq" aria-labelledby="faq-h" className="mx-auto max-w-3xl px-5 pb-24">
          <h2 id="faq-h" className="text-center text-3xl font-bold tracking-tight">
            FAQ
          </h2>
          <dl className="mt-8 divide-y rounded-xl border bg-card">
            {[
              [
                "Can I use private repositories?",
                "Yes — connect GitHub and choose which repositories to index.",
              ],
              [
                "How do I know an answer is right?",
                "Every answer names the files and exact line ranges it came from, with a commit SHA. Those ranges are verified against the indexed snapshot before the answer is shown, and a link opens the file on GitHub at that commit.",
              ],
              [
                "What does the evidence score mean?",
                "It describes how well the retrieved code matched your question — not how likely the answer is to be correct. A weak score is a signal that the index may not cover what you asked about.",
              ],
              [
                "What if the index does not cover it?",
                "The answer says so rather than guessing, and asks you to index the repository or narrow the question.",
              ],
              [
                "Does it stay up to date?",
                "Use Sync repo any time to re-index the selected branch. Answers stay pinned to the commit they were produced from.",
              ],
            ].map(([q, a]) => (
              <div key={q} className="p-5">
                <dt className="font-semibold">{q}</dt>
                <dd className="mt-1 text-sm text-muted-foreground">{a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
    </div>
  );
}
