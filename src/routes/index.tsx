import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Code2, FileText, Github, Search, Zap, Lightbulb, Sparkles, MonitorPlay } from "lucide-react";
import { AnswerView } from "@/components/repo/Answer";
import { authAnswer } from "@/lib/mock-data";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "RepoChat — Chat with any codebase" },
      { name: "description", content: "Ask questions about any GitHub repository and get answers with file references, code snippets and explanations." },
      { property: "og:title", content: "RepoChat — Chat with any codebase" },
      { property: "og:description", content: "RAG-powered answers about your code, with sources and line numbers." },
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
      <a href="#main" className="skip-link rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground">Skip to content</a>
      <header className="border-b bg-card/60 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4">
          <Link to="/" className="flex items-center gap-2.5 rounded-lg">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary text-primary-foreground"><Code2 className="h-5 w-5" aria-hidden /></span>
            <span className="text-lg font-bold">RepoChat</span>
          </Link>
          <nav aria-label="Primary" className="hidden md:block">
            <ul className="flex gap-7 text-sm font-medium text-muted-foreground">
              {["Features", "How it works", "FAQ"].map((n) => (
                <li key={n}><a href={`#${n.toLowerCase().replace(/ /g, "-")}`} className="hover:text-foreground">{n}</a></li>
              ))}
            </ul>
          </nav>
          <Link to="/chat" className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">Get started</Link>
        </div>
      </header>

      <main id="main">
        <section className="mx-auto grid max-w-6xl gap-12 px-5 py-16 lg:grid-cols-[1fr_1.05fr] lg:py-20">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-primary-soft px-3 py-1.5 text-sm font-medium">
              <Sparkles className="h-4 w-4 text-primary" aria-hidden /> Your codebase. <span className="text-primary">Answered.</span>
            </p>
            <h1 className="mt-6 text-5xl font-extrabold leading-[1.02] tracking-tight sm:text-6xl">
              Chat with any <span className="text-gradient">codebase</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-muted-foreground">
              Ask questions about any GitHub repository and get clear answers with file references, code snippets and explanations. Powered by RAG and long‑context understanding.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/chat" className="inline-flex items-center gap-3 rounded-xl bg-ink px-6 py-3.5 font-semibold text-ink-foreground hover:opacity-90">
                <Github className="h-5 w-5" aria-hidden /> Connect GitHub <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
              <Link to="/chat" className="inline-flex items-center gap-3 rounded-xl border bg-card px-6 py-3.5 font-semibold shadow-soft hover:bg-muted">
                <MonitorPlay className="h-5 w-5" aria-hidden /> Try a demo repo
              </Link>
            </div>
            <ul id="features" className="mt-12 grid grid-cols-2 gap-6 sm:grid-cols-4">
              {features.map((f) => (
                <li key={f.t} className="text-center">
                  <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-primary-soft text-primary"><f.icon className="h-5 w-5" aria-hidden /></span>
                  <p className="mt-3 text-sm font-semibold">{f.t}</p>
                  <p className="text-xs text-muted-foreground">{f.d}</p>
                </li>
              ))}
            </ul>
          </div>

          <div aria-label="Example answer preview" role="region" className="rounded-2xl border bg-card p-5 shadow-panel">
            <div className="mb-4 flex items-center justify-between border-b pb-3 text-sm">
              <span className="flex items-center gap-2 font-medium"><Github className="h-4 w-4" aria-hidden /> prince/pte-teaching-assistant</span>
              <span className="rounded-md border px-2 py-0.5 font-mono text-xs">main</span>
            </div>
            <p className="mb-4 ml-auto w-fit rounded-xl bg-primary-soft px-3 py-2 text-sm">How is user authentication implemented?</p>
            <div className="max-h-[520px] overflow-hidden [mask-image:linear-gradient(to_bottom,black_80%,transparent)]">
              <AnswerView answer={{ intro: authAnswer.intro, steps: authAnswer.steps, sources: authAnswer.sources }} />
            </div>
          </div>
        </section>

        <section id="how-it-works" aria-labelledby="hiw" className="mx-auto max-w-6xl px-5 pb-20">
          <h2 id="hiw" className="text-center text-3xl font-bold tracking-tight">How it works</h2>
          <p className="mt-2 text-center text-muted-foreground">From repository to insights in a few steps.</p>
          <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((s, i) => (
              <li key={s.t} className="flex gap-4 rounded-xl border bg-card p-5">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary"><s.icon className="h-5 w-5" aria-hidden /></span>
                <div>
                  <h3 className="font-semibold">{i + 1}. {s.t}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{s.d}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section id="faq" aria-labelledby="faq-h" className="mx-auto max-w-3xl px-5 pb-24">
          <h2 id="faq-h" className="text-center text-3xl font-bold tracking-tight">FAQ</h2>
          <dl className="mt-8 divide-y rounded-xl border bg-card">
            {[
              ["Can I use private repositories?", "Yes — connect GitHub and choose which repositories to index."],
              ["How do I know an answer is right?", "Every answer lists the source files, line ranges and a retrieval confidence score."],
              ["Does it stay up to date?", "Use Sync repo any time to re-index the selected branch."],
            ].map(([q, a]) => (
              <div key={q} className="p-5"><dt className="font-semibold">{q}</dt><dd className="mt-1 text-sm text-muted-foreground">{a}</dd></div>
            ))}
          </dl>
        </section>
      </main>
    </div>
  );
}
