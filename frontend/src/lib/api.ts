export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...options.headers }
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({ detail: "Request failed" })) as { detail?: unknown };
    throw new Error(typeof problem.detail === "string" ? problem.detail : "Request failed");
  }
  return response.json() as Promise<T>;
}
