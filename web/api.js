export async function api(path, options = {}) {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(data.error || `Request failed (${response.status})`);
    if (data.duplicate) error.duplicate = data.duplicate;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}
export const send = (path, body, method = "POST") =>
  api(path, { method, body: JSON.stringify(body) });
export function download(url) {
  const a = document.createElement("a");
  a.href = url;
  a.click();
}
