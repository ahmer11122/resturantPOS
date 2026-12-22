export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

interface ApiRequestOptions {
  idempotencyKey?: string;
  approvalToken?: string;
  signal?: AbortSignal;
}

interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: { code?: string; message?: string; details?: unknown };
}

function buildHeaders(opts: ApiRequestOptions, isJson: boolean): HeadersInit {
  const headers: Record<string, string> = {};
  if (isJson) headers["Content-Type"] = "application/json";
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  if (opts.approvalToken) headers["X-Approval-Token"] = opts.approvalToken;
  return headers;
}

const DEFAULT_TIMEOUT_MS = 15_000;

async function request<T>(
  method: string,
  url: string,
  body?: unknown,
  opts: ApiRequestOptions = {},
): Promise<T> {
  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
  const hasBody = body !== undefined;

  const controller = new AbortController();
  const forwardAbort = () => controller.abort(opts.signal?.reason);
  if (opts.signal) {
    if (opts.signal.aborted) {
      controller.abort(opts.signal.reason);
    } else {
      opts.signal.addEventListener("abort", forwardAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    controller.abort(new DOMException("Request timed out", "AbortError"));
  }, DEFAULT_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      headers: buildHeaders(opts, hasBody && !isFormData),
      body: !hasBody ? undefined : isFormData ? body : JSON.stringify(body),
    });

    let payload: ApiEnvelope<T> | null = null;
    try {
      payload = (await res.json()) as ApiEnvelope<T>;
    } catch {
      payload = null;
    }

    if (!res.ok || !payload?.ok) {
      throw new ApiClientError(
        res.status,
        payload?.error?.code ?? "REQUEST_FAILED",
        payload?.error?.message ?? `Request failed (${res.status})`,
        payload?.error?.details,
      );
    }

    return payload.data as T;
  } finally {
    clearTimeout(timer);
    if (opts.signal) {
      opts.signal.removeEventListener("abort", forwardAbort);
    }
  }
}

export const apiGet = <T>(url: string, opts?: ApiRequestOptions) => request<T>("GET", url, undefined, opts);
export const apiPost = <T>(url: string, body?: unknown, opts?: ApiRequestOptions) => request<T>("POST", url, body, opts);
export const apiPatch = <T>(url: string, body?: unknown, opts?: ApiRequestOptions) => request<T>("PATCH", url, body, opts);
export const apiPut = <T>(url: string, body?: unknown, opts?: ApiRequestOptions) => request<T>("PUT", url, body, opts);
export const apiDelete = <T>(url: string, opts?: ApiRequestOptions) => request<T>("DELETE", url, undefined, opts);

export function apiUpload(file: Blob, filename = "photo.webp", opts?: ApiRequestOptions) {
  const form = new FormData();
  form.append("file", file, filename);
  return request<{ url: string; filename: string; mimeType: string; sizeBytes: number }>(
    "POST",
    "/api/uploads",
    form,
    opts,
  );
}
