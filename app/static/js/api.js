// Fetch wrapper: JSON in/out, CSRF header, friendly errors.
const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content || "";

export class ApiError extends Error {
  constructor(message, status, data = {}) {
    super(message);
    this.status = status;
    this.field = data.field;
    this.data = data;
  }
}

export async function api(url, { method = "GET", body, form, signal } = {}) {
  const headers = { "X-CSRFToken": csrf(), Accept: "application/json" };
  let payload;
  if (form) {
    payload = form; // FormData - browser sets multipart boundary
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, { method, headers, body: payload, signal, credentials: "same-origin" });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError("Network error - check your connection and try again.", 0);
  }
  let data = {};
  const type = res.headers.get("Content-Type") || "";
  if (type.includes("application/json")) data = await res.json().catch(() => ({}));
  if (res.status === 401 || (res.redirected && res.url.includes("/login"))) {
    window.location.href = "/login?next=" + encodeURIComponent(location.pathname);
    throw new ApiError("Please sign in again.", 401);
  }
  if (!res.ok || data.ok === false) {
    const fallback = { 413: "That file is too large.", 429: "Too many requests - slow down a little.", 500: "Server error. Please try again." };
    throw new ApiError(data.error || fallback[res.status] || `Request failed (${res.status}).`, res.status, data);
  }
  return data;
}

export const get = (url, opts) => api(url, { ...opts, method: "GET" });
export const post = (url, body, opts) => api(url, { ...opts, method: "POST", body });
export const patch = (url, body, opts) => api(url, { ...opts, method: "PATCH", body });
export const del = (url, opts) => api(url, { ...opts, method: "DELETE" });
