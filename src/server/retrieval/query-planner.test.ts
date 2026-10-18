// @vitest-environment node
import { describe, expect, it } from "vitest";

import { extractPathHint, extractSymbolHints, planQuery } from "./query-planner";

describe("extractPathHint", () => {
  it.each([
    ["Explain app/api/v1/auth.py", "app/api/v1/auth.py"],
    ["what does src/routes/index.ts do?", "src/routes/index.ts"],
    ["open README.md", "README.md"],
    ["explain main.py", "main.py"],
  ])("extracts the path from %s", (question, expected) => {
    expect(extractPathHint(question)).toBe(expected);
  });

  it.each([
    "How does authentication work?",
    "What is the difference between e.g. auth and billing?",
    "Is this a test?",
  ])("returns undefined for %s", (question) => {
    expect(extractPathHint(question)).toBeUndefined();
  });

  it("does not treat a bare version number as a path", () => {
    expect(extractPathHint("Does this work in version 1.5 of the app?")).toBeUndefined();
  });
});

describe("extractSymbolHints", () => {
  it.each([
    "What does create_access_token do?",
    "Where is UserService defined?",
    "Explain the MAX_FILE_BYTES constant",
    "How is session_token generated?",
    "What happens in requests.Session?",
  ])("finds identifiers in %s", (question) => {
    expect(extractSymbolHints(question).length).toBeGreaterThan(0);
  });

  it("ignores ordinary question words", () => {
    const hints = extractSymbolHints("How does the project work?");
    expect(hints).not.toContain("how");
    expect(hints).not.toContain("does");
    expect(hints).not.toContain("the");
  });

  it("finds nothing in a plain question", () => {
    expect(extractSymbolHints("How does authentication work?")).toEqual([]);
  });

  it("is bounded so a long question cannot flood retrieval", () => {
    const many = Array.from({ length: 40 }, (_, i) => `function_name_${i}`).join(" ");
    expect(extractSymbolHints(many).length).toBeLessThanOrEqual(8);
  });
});

describe("planQuery", () => {
  it("treats a named file as a file question", () => {
    const plan = planQuery("Explain app/api/v1/auth.py");
    expect(plan.intent).toBe("file");
    expect(plan.pathHint).toBe("app/api/v1/auth.py");
    expect(plan.topK).toBeLessThan(20);
  });

  it.each([
    "What is the architecture of this project?",
    "Give me a high-level overview",
    "How is the project organised?",
    "What does the whole repo do?",
  ])("treats %s as an architecture question", (question) => {
    expect(planQuery(question).intent).toBe("architecture");
  });

  it("retrieves more broadly for an architecture question", () => {
    expect(planQuery("What is the architecture?").topK).toBeGreaterThan(
      planQuery("Where is get_user defined?").topK,
    );
  });

  it("treats a named symbol as a symbol question", () => {
    const plan = planQuery("What does create_access_token do?");
    expect(plan.intent).toBe("symbol");
    expect(plan.symbolHints).toContain("create_access_token");
  });

  it("falls back to general", () => {
    const plan = planQuery("How does authentication work?");
    expect(plan.intent).toBe("general");
    expect(plan.pathHint).toBeUndefined();
  });

  it("always records a reason, for diagnostics", () => {
    for (const q of [
      "Explain a.py",
      "What is the architecture?",
      "What does foo_bar do?",
      "hello",
    ]) {
      expect(planQuery(q).reason.length).toBeGreaterThan(0);
    }
  });

  it("is deterministic", () => {
    const q = "What does create_access_token do in app/auth.py?";
    expect(planQuery(q)).toEqual(planQuery(q));
  });
});
