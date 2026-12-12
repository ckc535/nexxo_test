// nexxo-fp: 23218ce8
// Route handler plumbing: one error shape, request context, JSON parsing and the
// same-origin check. Handlers take a plain Request so tests can call them directly.
import { randomUUID } from "node:crypto";
import { ZodError, type ZodType } from "zod";
import { ERROR_CODES, type ApiError, type ErrorCode } from "@/shared/api";
import { env } from "@/server/env";

export class HttpError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export type RequestContext = { requestId: string; ip: string; userAgent: string | null };

export function requestContext(req: Request): RequestContext {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return {
    requestId: req.headers.get("x-request-id") ?? randomUUID(),
    ip: forwarded || req.headers.get("x-real-ip") || "unknown",
    userAgent: req.headers.get("user-agent"),
  };
}

export function json(data: unknown, init: number | ResponseInit = 200): Response {
  return Response.json(data, typeof init === "number" ? { status: init } : init);
}

export function errorResponse(code: ErrorCode, message: string, fields?: Record<string, string>): Response {
  const body: ApiError = { error: { code, message, ...(fields ? { fields } : {}) } };
  return Response.json(body, { status: ERROR_CODES[code] });
}

/**
 * Wraps a route handler: maps HttpError and ZodError to the API error shape and
 * hides everything else behind a 500 with a request id.
 */
export function handle<C = unknown>(fn: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof HttpError) return errorResponse(err.code, err.message, err.fields);
      if (err instanceof ZodError) return errorResponse("validation_failed", "Invalid request.", zodFields(err));
      const { requestId } = requestContext(req);
      console.error(JSON.stringify({ level: "error", requestId, error: String(err), stack: (err as Error)?.stack }));
      return errorResponse("internal", `Something went wrong. Request id: ${requestId}`);
    }
  };
}

function zodFields(err: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) fields[issue.path.join(".") || "_"] ??= issue.message;
  return fields;
}

/** Reads and validates a JSON body. Throws HttpError("validation_failed"). */
export async function parseJson<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new HttpError("validation_failed", "Body must be JSON.");
  }
  const result = schema.safeParse(body);
  if (!result.success) throw new HttpError("validation_failed", "Invalid request.", zodFields(result.error));
  return result.data;
}

/**
 * CSRF defence in depth (cookies are also SameSite=Lax): every state-changing
 * request must carry an Origin header equal to APP_ORIGIN.
 */
export function assertSameOrigin(req: Request): void {
  if (req.method === "GET" || req.method === "HEAD") return;
  if (req.headers.get("origin") !== env().APP_ORIGIN) {
    throw new HttpError("forbidden", "Cross-origin request blocked.");
  }
}

/** Reads one cookie from the request's Cookie header. */
export function readCookie(req: Request, name: string): string | null {
  for (const part of req.headers.get("cookie")?.split(";") ?? []) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}
