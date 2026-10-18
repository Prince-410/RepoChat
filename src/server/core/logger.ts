/**
 * Structured logging with secret redaction.
 *
 * Every record is a single JSON line carrying a correlation id so a failure
 * reported in the UI can be found in the logs. Values that look like
 * credentials are replaced before serialization, never after.
 */

import { getServerEnv } from "../config/env";

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

const LEVEL_ORDER: Record<LogLevel, number> = { DEBUG: 10, INFO: 20, WARN: 30, ERROR: 40 };

/**
 * Keys whose values are never written to logs regardless of content.
 * Matched case-insensitively against the whole key.
 */
const SECRET_KEY_PATTERN =
  /(token|secret|password|passwd|authorization|api[-_]?key|apikey|credential|cookie|session[-_]?id|private[-_]?key|signature)/i;

/**
 * Keys that identify a user or repository. Their values are safe to log
 * (UUIDs and slugs) and are needed to trace authorization decisions.
 */
const IDENTIFIER_KEY_ALLOWLIST = new Set([
  "sessionid",
  "requestid",
  "jobid",
  "repositoryid",
  "chatid",
]);

export const REDACTED = "[redacted]";

function isSecretKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z]/g, "");
  if (IDENTIFIER_KEY_ALLOWLIST.has(normalized)) return false;
  return SECRET_KEY_PATTERN.test(key);
}

/** Scrubs obvious credential shapes that can appear inside free-text values. */
export function redactString(value: string): string {
  return value
    .replace(/\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}\b/g, REDACTED)
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, REDACTED)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi, `Bearer ${REDACTED}`)
    .replace(/([?&](?:access_token|token|code)=)[^&\s]+/gi, `$1${REDACTED}`);
}

const MAX_STRING_LENGTH = 2000;
const MAX_DEPTH = 4;

export function redact(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === "string") {
    const redacted = redactString(value);
    return redacted.length > MAX_STRING_LENGTH
      ? `${redacted.slice(0, MAX_STRING_LENGTH)}…[truncated ${redacted.length - MAX_STRING_LENGTH} chars]`
      : redacted;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      ...(depth < MAX_DEPTH && value.cause !== undefined
        ? { cause: redact(value.cause, depth + 1) }
        : {}),
    };
  }
  if (Array.isArray(value)) {
    if (depth >= MAX_DEPTH) return "[array]";
    return value.slice(0, 50).map((item) => redact(item, depth + 1));
  }
  if (typeof value === "object") {
    if (depth >= MAX_DEPTH) return "[object]";
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSecretKey(key) ? REDACTED : redact(item, depth + 1);
    }
    return out;
  }
  return String(value);
}

export interface LogContext {
  requestId?: string | undefined;
  jobId?: string | undefined;
  repositoryId?: string | undefined;
  chatId?: string | undefined;
  sessionId?: string | undefined;
  stage?: string | undefined;
  latencyMs?: number | undefined;
  [key: string]: unknown;
}

function write(level: LogLevel, message: string, context: LogContext = {}): void {
  let threshold: LogLevel = "INFO";
  try {
    threshold = getServerEnv().LOG_LEVEL;
  } catch {
    // Configuration is invalid; fall back to INFO rather than losing the log
    // that would explain why.
    threshold = "INFO";
  }
  if (LEVEL_ORDER[level] < LEVEL_ORDER[threshold]) return;

  const record = {
    ts: new Date().toISOString(),
    level,
    message,
    ...(redact(context) as Record<string, unknown>),
  };

  const line = JSON.stringify(record);
  if (level === "ERROR") console.error(line);
  else if (level === "WARN") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (message: string, context?: LogContext) => write("DEBUG", message, context),
  info: (message: string, context?: LogContext) => write("INFO", message, context),
  warn: (message: string, context?: LogContext) => write("WARN", message, context),
  error: (message: string, context?: LogContext) => write("ERROR", message, context),
};
