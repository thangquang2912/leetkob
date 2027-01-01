export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    readonly method?: string;
    readonly token?: string;
    readonly body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
  });

  const text = await res.text();
  let parsed: Record<string, unknown> | null = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { detail: text };
    }
  }

  if (!res.ok) {
    const title = typeof parsed?.['title'] === 'string' ? parsed['title'] : res.statusText;
    const detail =
      typeof parsed?.['detail'] === 'string'
        ? parsed['detail']
        : `Request failed with status ${res.status}`;
    // The API cites the product owners' FAQ entry, e.g. "(FAQ-12)", which means nothing to users.
    const message = detail.replace(/ \(FAQ-\d+\)/g, '');
    throw new ApiError(res.status, `HTTP ${res.status} — ${title}: ${message}`);
  }

  return parsed as T;
}
