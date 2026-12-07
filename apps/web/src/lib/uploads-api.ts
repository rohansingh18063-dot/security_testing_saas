import type { UploadDto } from "@audit/shared";
import { CSRF_HEADER, apiFetch, readCsrfToken } from "./api-client";
import { ensureCsrf } from "./auth-api";

// Same base as api-client.ts (includes the /v1 prefix).
const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";

/** Typed upload failure. `aborted` is true when the user cancelled. */
export class UploadError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    public readonly status?: number,
    public readonly aborted = false,
  ) {
    super(message);
    this.name = "UploadError";
  }
}

export interface UploadOptions {
  /** Called with 0..1 as bytes are sent. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/**
 * Uploads a ZIP as multipart/form-data (field "file"). XMLHttpRequest is used
 * because fetch cannot report upload progress.
 */
export async function uploadZip(
  projectId: string,
  file: File,
  opts: UploadOptions = {},
): Promise<UploadDto> {
  await ensureCsrf();
  const csrf = readCsrfToken();

  return new Promise<UploadDto>((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new UploadError("aborted", "Upload cancelled", undefined, undefined, true));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE_URL}/projects/${encodeURIComponent(projectId)}/uploads`);
    xhr.withCredentials = true;
    xhr.responseType = "text";
    if (csrf) xhr.setRequestHeader(CSRF_HEADER, csrf);
    // No Content-Type: the browser sets the multipart boundary.

    const onAbort = () => xhr.abort();
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => opts.signal?.removeEventListener("abort", onAbort);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) opts.onProgress?.(Math.min(1, e.loaded / e.total));
    };

    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          opts.onProgress?.(1);
          resolve(JSON.parse(xhr.responseText) as UploadDto);
        } catch {
          reject(new UploadError("bad_response", "The server sent an unexpected response.", undefined, xhr.status));
        }
        return;
      }
      // Map the standard envelope { error: { code, message, request_id } }.
      let code = "unknown_error";
      let message = "The upload failed. Please try again.";
      let requestId = xhr.getResponseHeader("x-request-id") ?? undefined;
      try {
        const data = JSON.parse(xhr.responseText) as {
          error?: { code?: unknown; message?: unknown; request_id?: unknown };
        };
        if (typeof data.error?.code === "string") code = data.error.code;
        if (typeof data.error?.message === "string") message = data.error.message;
        if (typeof data.error?.request_id === "string") requestId = data.error.request_id;
      } catch {
        // Non-JSON body (e.g. proxy error page): keep defaults.
      }
      reject(new UploadError(code, message, requestId, xhr.status));
    };

    xhr.onerror = () => {
      cleanup();
      reject(new UploadError("network_error", "Could not reach the server. Check your connection and try again."));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new UploadError("aborted", "Upload cancelled", undefined, undefined, true));
    };

    const body = new FormData();
    body.append("file", file, file.name);
    xhr.send(body);
  });
}

export function getUpload(id: string, signal?: AbortSignal): Promise<UploadDto> {
  return apiFetch<UploadDto>(`/uploads/${encodeURIComponent(id)}`, { signal });
}
