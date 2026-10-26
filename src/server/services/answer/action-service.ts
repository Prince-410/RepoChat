/**
 * Codebase actions.
 *
 * Each action is a real operation against the index - not a canned prompt
 * pasted into the input box. An action that cannot be satisfied by the index
 * says so, rather than producing a plausible-looking answer about code it
 * never read.
 */

import { AppError } from "../../core/errors";
import { generateAnswer } from "./answer-service";
import { retrieve } from "../../retrieval/service";
import type { AskAction } from "../../../lib/api/types";

export interface ActionDefinition {
  action: AskAction;
  label: string;
  /** Builds the question sent to the retrieval + answer pipeline. */
  buildPrompt: (target: string | undefined) => string;
  /** Restricts retrieval to a path, when the action names one. */
  buildPathPrefix?: (target: string | undefined) => string | undefined;
  /** True when the action needs a specific file to be useful. */
  requiresTarget?: boolean;
}

export const ACTIONS: Record<AskAction, ActionDefinition> = {
  explain_file: {
    action: "explain_file",
    label: "Explain this file",
    requiresTarget: true,
    buildPrompt: (target) =>
      `Explain what this file does: \`${target}\`. Cover its purpose, the main symbols it defines, what it depends on, and who calls into it. Cite the code you are describing.`,
    buildPathPrefix: (target) => target,
  },

  summarize_repository: {
    action: "summarize_repository",
    label: "Summarize repository",
    buildPrompt: () =>
      "Summarize this repository: its overall architecture, the main directories and what each is responsible for, the runtime entry points, the major modules, how the test suite is set up, and how it is configured. Cite representative files for each claim.",
  },

  find_similar_code: {
    action: "find_similar_code",
    label: "Find similar code",
    buildPrompt: (target) =>
      `Find code that does something similar to \`${target ?? "the main entry point"}\`. Explain what each one does and how they differ, citing each.`,
  },

  show_dependencies: {
    action: "show_dependencies",
    label: "Show dependencies",
    buildPrompt: (target) =>
      target
        ? `What does \`${target}\` import and depend on, and what appears to import it? Trace the references you can actually see in the code, and say plainly where you cannot verify a reference statically.`
        : "What are the main dependencies of this project, and which files import what? Cite the import statements you are describing.",
  },

  explain_symbol: {
    action: "explain_symbol",
    label: "Explain a function or class",
    requiresTarget: true,
    buildPrompt: (target) =>
      `Explain the function or class \`${target}\`: what it takes, what it returns, what side effects it has, who calls it, and which tests cover it. If the code does not show the callers or tests, say that rather than guessing.`,
  },

  find_api_endpoints: {
    action: "find_api_endpoints",
    label: "Find API endpoints",
    buildPrompt: () =>
      "Find the HTTP API endpoints in this repository. For each, give the route, the HTTP method, the request and response shape, any authentication dependency, and the file that defines it. Cite each handler.",
  },

  explain_data_flow: {
    action: "explain_data_flow",
    label: "Explain data flow",
    buildPrompt: (target) =>
      `Trace the data flow ${target ? `for \`${target}\`` : "through the main request path"}. Follow it across files and cite every step. Where the code does not show the next step, say so.`,
  },

  onboarding_guide: {
    action: "onboarding_guide",
    label: "Onboarding guide",
    buildPrompt: () =>
      "Write an onboarding guide for a new contributor to this repository: how to install and run it, where the code lives, the key concepts, where to make a common change, and how tests are run. Cite the files that support each instruction.",
  },
};

export function isKnownAction(value: string): value is AskAction {
  return Object.prototype.hasOwnProperty.call(ACTIONS, value);
}

export interface ActionRequest {
  sessionId: string;
  repositoryId: string;
  action: AskAction;
  target?: string | undefined;
  branch?: string | undefined;
  signal?: AbortSignal | undefined;
}

/**
 * Runs an action through the same retrieval and verification pipeline as a
 * normal question, so its citations are verified identically.
 */
export async function runAction(request: ActionRequest) {
  const definition = ACTIONS[request.action] as ActionDefinition;

  if (definition.requiresTarget && !request.target) {
    throw new AppError("BAD_REQUEST", {
      message: `"${definition.label}" needs a file or symbol to work on.`,
      logReason: `action ${request.action} requires a target`,
    });
  }

  const question = definition.buildPrompt(request.target);
  const pathPrefix = definition.buildPathPrefix?.(request.target);

  const result = await generateAnswer({
    sessionId: request.sessionId,
    repositoryId: request.repositoryId,
    question,
    branch: request.branch,
    pathPrefix,
    signal: request.signal,
  });

  return { ...result, action: request.action, label: definition.label };
}

/**
 * Cheap pre-flight so the UI can tell the user an action will fail before
 * they wait for a model call it cannot answer.
 */
export async function checkActionFeasible(
  sessionId: string,
  repositoryId: string,
  action: AskAction,
  target?: string,
): Promise<{ feasible: boolean; reason?: string }> {
  const definition = ACTIONS[action] as ActionDefinition;
  if (definition.requiresTarget && !target) {
    return { feasible: false, reason: `${definition.label} needs a file or symbol.` };
  }

  try {
    const retrieval = await retrieve({
      sessionId,
      repositoryId,
      question: definition.buildPrompt(target),
      pathPrefix: definition.buildPathPrefix?.(target),
    });
    if (retrieval.context.blocks.length === 0) {
      return {
        feasible: false,
        reason: "The index has nothing relevant to this action yet.",
      };
    }
    return { feasible: true };
  } catch (error) {
    if (error instanceof AppError && error.code === "REPOSITORY_NOT_INDEXED") {
      return { feasible: false, reason: "This repository has not been indexed yet." };
    }
    return { feasible: true };
  }
}
