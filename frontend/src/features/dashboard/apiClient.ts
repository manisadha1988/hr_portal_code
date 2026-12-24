export interface CallOk<T> { ok: true; data: T }
export interface CallFailed { ok: false; error: string }


export async function readError(response: Response): Promise<string> {
  try {
    const body = await response.json();
    if (typeof body.detail === "string") return body.detail;
    if (Array.isArray(body.detail)) return body.detail.map((item: { msg: string }) => item.msg.replace(/^Value error, /, "")).join(" ");
  } catch {
    // Non-JSON error body; fall through to the status text.
  }
  return response.statusText || `Request failed (${response.status})`;
}

export async function call<T>(url: string, init?: RequestInit): Promise<CallOk<T> | CallFailed> {
  try {
    const response = await fetch(url, init);
    if (!response.ok) return { ok: false, error: await readError(response) };
    const text = await response.text();
    return { ok: true, data: (text ? JSON.parse(text) : null) as T };
  } catch {
    return { ok: false, error: "Could not reach the payroll service." };
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

