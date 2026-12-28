export interface ErrorDetails {
  name?: string;
  message?: string;
  stack?: string;
  code?: string | number;
  statusCode?: number;
  cause?: ErrorDetails;
}

const MAX_CAUSE_DEPTH = 3;

/** Allowlisted fields only: Redis errors carry the command arguments, HTTP errors carry headers and bodies */
export function errorDetails(error: unknown, depth = 0): ErrorDetails {
  if (typeof error !== "object" || error === null) {
    return error === undefined || error === null ? {} : { message: String(error) };
  }

  const details: ErrorDetails = {};
  if ("name" in error && typeof error.name === "string") details.name = error.name;
  if ("message" in error && typeof error.message === "string") details.message = error.message;
  if ("stack" in error && typeof error.stack === "string") details.stack = error.stack;
  if ("code" in error && (typeof error.code === "string" || typeof error.code === "number")) {
    details.code = error.code;
  }
  if ("statusCode" in error && typeof error.statusCode === "number") {
    details.statusCode = error.statusCode;
  }
  if ("cause" in error && error.cause !== undefined && depth < MAX_CAUSE_DEPTH) {
    details.cause = errorDetails(error.cause, depth + 1);
  }
  return details;
}
