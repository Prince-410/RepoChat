import { Code2, MessageCircleQuestion, GitFork, CheckCheck } from "lucide-react";

const features = [
  { icon: Code2, label: "Understand code" },
  { icon: MessageCircleQuestion, label: "Ask anything" },
  { icon: GitFork, label: "Trace dependencies" },
  { icon: CheckCheck, label: "Get clear answers" },
];

export function FeatureStrip() {
  return (
    <section id="features" aria-label="Features" className="scroll-mt-20 border-y border-border">
      <ul className="container-page grid grid-cols-2 lg:grid-cols-4">
        {features.map(({ icon: Icon, label }, i) => (
          <li
            key={label}
            className={`flex items-center gap-3 py-7 lg:justify-center ${i > 0 ? "lg:border-l lg:border-border" : ""} ${i % 2 ? "pl-4 lg:pl-0" : ""}`}
          >
            <Icon className="size-5 shrink-0 text-olive" strokeWidth={1.75} aria-hidden />
            <span className="text-sm font-semibold sm:text-base">{label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
