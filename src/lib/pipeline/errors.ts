export type OpErrorCode =
  | "forbidden"
  | "not_found"
  | "invalid"
  | "conflict"
  | "busy"
  | "stale_lock"
  | "no_audit"
  | "setup";

const STATUS: Record<OpErrorCode, number> = {
  forbidden: 403,
  not_found: 404,
  invalid: 400,
  conflict: 409,
  busy: 503,
  stale_lock: 503,
  no_audit: 500,
  setup: 500,
};

/** An expected failure with a message safe to show the operator. */
export class OpError extends Error {
  readonly status: number;
  constructor(
    readonly code: OpErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "OpError";
    this.status = STATUS[code];
  }
}

export const invalid = (message: string, details?: unknown) => new OpError("invalid", message, details);
export const notFound = (message: string) => new OpError("not_found", message);
export const conflict = (message: string) => new OpError("conflict", message);
export const forbidden = (message = "You do not have permission to do that.") => new OpError("forbidden", message);
