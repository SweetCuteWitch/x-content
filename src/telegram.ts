export class TelegramError extends Error {
  constructor(
    readonly method: string,
    readonly code: number,
    readonly description: string,
  ) {
    super(`${method}: ${code} ${description}`);
  }
}

export interface Telegram {
  call<T = any>(method: string, params: Record<string, unknown>): Promise<T>;
  /** Same call, but as multipart/form-data with files attached as attach://<name>. */
  upload<T = any>(
    method: string,
    params: Record<string, unknown>,
    files: Record<string, { data: Blob; filename: string }>,
  ): Promise<T>;
}

export function createTelegram(token: string, fetchImpl: typeof fetch = fetch): Telegram {
  const base = `https://api.telegram.org/bot${token}`;

  async function parse<T>(method: string, res: Response): Promise<T> {
    const body: any = await res.json().catch(() => ({}));
    if (!body.ok) throw new TelegramError(method, body.error_code ?? res.status, body.description ?? "unknown error");
    return body.result as T;
  }

  return {
    async call(method, params) {
      const res = await fetchImpl(`${base}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(30_000),
      });
      return parse(method, res);
    },

    async upload(method, params, files) {
      const form = new FormData();
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined) continue;
        form.append(key, typeof value === "string" ? value : JSON.stringify(value));
      }
      for (const [name, file] of Object.entries(files)) form.append(name, file.data, file.filename);
      const res = await fetchImpl(`${base}/${method}`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(120_000),
      });
      return parse(method, res);
    },
  };
}
