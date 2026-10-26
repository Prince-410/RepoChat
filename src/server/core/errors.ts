/**
 * Application error taxonomy and the single non-sensitive error response shape
 * required by the API contract:
 *
 *   { "error": { "code", "message", "request_id" } }
 *
 * Nothing here ever exposes stack traces, tokens, SQL, provider payloads or
 * server filesystem paths.
 */

export const ERROR_STATUS = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 422,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  CONFIG_INVALID: 500,
  INTERNAL_ERROR: 500,
  GITHUB_AUTH_FAILED: 502,
  GITHUB_RATE_LIMITED: 429,
  GITHUB_REPO_NOT_FOUND: 404,
  GITHUB_PERMISSION_DENIED: 403,
  PROVIDER_ERROR: 502,
  PROVIDER_RATE_LIMITED: 429,
  PROVIDER_TIMEOUT: 504,
  PROVIDER_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

const DEFAULT_MESSAGE: Record<ErrorCode, string> = {
  BAD_REQUEST: "The request could not be understood.",
  VALIDATION_FAILED: "The request payload failed validation.",
  UNAUTHORIZED: "Authentication is required for this action.",
  FORBIDDEN: "You do not have access to this resource.",
  NOT_FOUND: "The requested resource was not found.",
  CONFLICT: "The request conflicts with the current state of the resource.",
  PAYLOAD_TOO_LARGE: "The request payload is too large.",
  RATE_LIMITED: "Too many requests. Please slow down.",
  CONFIG_INVALID: "The server is not configured correctly.",
  INTERNAL_ERROR: "Something went wrong while handling the request.",
  GITHUB_AUTH_FAILED: "GitHub authorization failed.",
  GITHUB_RATE_LIMITED: "GitHub API rate limit reached. Please retry later.",
  GITHUB_REPO_NOT_FOUND: "That GitHub repository was not found.",
  GITHUB_PERMISSION_DENIED: "GitHub denied access to that repository.",
  PROVIDER_ERROR: "The model provider returned an error.",
  PROVIDER_RATE_LIMITED: "The model provider rate limit was reached.",
  PROVIDER_TIMEOUT: "The model provider timed out.",
  PROVIDER_UNAVAILABLE: "The model provider is unavailable.",
};

/** Messages for codes that are not transport-level errors. */
const DOMAIN_MESSAGE: Record<string, string> = {
  REPOSITORY_NOT_INDEXED: "This repository has not been indexed yet.",
  REPOSITORY_STALE: "The branch has new commits that have not been indexed yet.",
  REPOSITORY_BUSY: "This repository already has an indexing job in progress.",
  JOB_NOT_FOUND: "That indexing job could not be found.",
  CHAT_NOT_FOUND: "That chat could not be found.",
  MESSAGE_NOT_FOUND: "That message could not be found.",
  ACTION_NOT_SUPPORTED: "That action is not supported for this repository.",
  STREAM_INTERRUPTED: "The response was interrupted before it completed.",
  ACCOUNT_SWITCH_REQUIRED: "This conversation belongs to a different GitHub account.",
};

/** Domain-level codes that do not map to a transport status directly. */
export const DOMAIN_CODE = {
  REPOSITORY_NOT_INDEXED: "REPOSITORY_NOT_INDEXED",
  REPOSITORY_STALE: "REPOSITORY_STALE",
  REPOSITORY_BUSY: "REPOSITORY_BUSY",
  JOB_NOT_FOUND: "JOB_NOT_FOUND",
  CHAT_NOT_FOUND: "CHAT_NOT_FOUND",
  MESSAGE_NOT_FOUND: "MESSAGE_NOT_FOUND",
  ACTION_NOT_SUPPORTED: "ACTION_NOT_SUPPORTED",
  STREAM_INTERRUPTED: "STREAM_INTERRUPTED",
  ACCOUNT_SWITCH_REQUIRED: "ACCOUNT_SWITCH_REQUIRED",
} as const;

export type DomainCode = (typeof DOMAIN_CODE)[keyof typeof DOMAIN_CODE];

export type AnyCode = ErrorCode | DomainCode;

export interface AppErrorOptions {
  /** Overrides the default safe message. Must never contain sensitive data. */
  message?: string;
  /** Short, safe, machine-readable reason recorded in logs. */
  logReason?: string;
  /** Seconds to send as Retry-After. */
  retryAfterSeconds?: number;
  cause?: unknown;
}

function isErrorCode(code: AnyCode): code is ErrorCode {
  return Object.prototype.hasOwnProperty.call(ERROR_STATUS, code);
}

export class AppError extends Error {
  readonly code: AnyCode;
  readonly status: number;
  readonly logReason: string | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(code: AnyCode, options: AppErrorOptions = {}) {
    const status = isErrorCode(code) ? ERROR_STATUS[code] : statusForDomainCode(code);
    const message =
      options.message ??
      (isErrorCode(code)
        ? DEFAULT_MESSAGE[code]
        : (DOMAIN_MESSAGE[code] ?? DEFAULT_MESSAGE.INTERNAL_ERROR));
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.logReason = options.logReason;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

function statusForDomainCode(code: DomainCode): number {
  switch (code) {
    case DOMAIN_CODE.REPOSITORY_NOT_INDEXED:
    case DOMAIN_CODE.REPOSITORY_STALE:
      return 409;
    case DOMAIN_CODE.REPOSITORY_BUSY:
      return 409;
    case DOMAIN_CODE.JOB_NOT_FOUND:
    case DOMAIN_CODE.CHAT_NOT_FOUND:
    case DOMAIN_CODE.MESSAGE_NOT_FOUND:
      return 404;
    case DOMAIN_CODE.ACTION_NOT_SUPPORTED:
      return 400;
    case DOMAIN_CODE.STREAM_INTERRUPTED:
      return 409;
    case DOMAIN_CODE.ACCOUNT_SWITCH_REQUIRED:
      return 409;
    default:
      return 400;
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

/**
 * Error body writer. Always uses the documented shape and always echoes the
 * request id so a user-visible failure can be traced in structured logs.
 */
export function errorResponse(error: AppError, requestId: string): Response {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  if (error.retryAfterSeconds !== undefined) {
    headers.set("retry-after", String(error.retryAfterSeconds));
  }
  return new Response(
    JSON.stringify({
      error: {
        code: error.code,
        message: error.message,
        request_id: requestId,
      },
    }),
    { status: error.status, headers },
  );
}

export function jsonResponse(
  data: unknown,
  init: { status?: number; headers?: HeadersInit; requestId?: string } = {},
): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  if (init.requestId) headers.set("x-request-id", init.requestId);
  return new Response(JSON.stringify(data), {
    status: init.status ?? 200,
    headers,
  });
}
