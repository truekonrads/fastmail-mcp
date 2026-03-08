/**
 * Minimal cookie jar for test HTTP requests.
 * Captures Set-Cookie headers and sends them back on subsequent requests.
 */
export class CookieJar {
  private cookies: Map<string, string> = new Map();

  /** Extract and store cookies from a response */
  capture(res: Response): void {
    const setCookie = res.headers.get('set-cookie');
    if (!setCookie) return;
    // Handle multiple cookies (split on comma only when followed by a cookie name=)
    for (const part of setCookie.split(/,(?=\s*\w+=)/)) {
      const trimmed = part.trim();
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const name = trimmed.slice(0, eqIdx).trim();
      const rest = trimmed.slice(eqIdx + 1);
      const semiIdx = rest.indexOf(';');
      const value = semiIdx >= 0 ? rest.slice(0, semiIdx) : rest;
      if (value.trim() === '' || trimmed.toLowerCase().includes('max-age=0')) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value.trim());
      }
    }
  }

  /** Build a Cookie header string */
  header(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  /** Get fetch options with cookie header */
  fetchOpts(extra: RequestInit = {}): RequestInit {
    const cookie = this.header();
    const headers: Record<string, string> = {
      ...(extra.headers as Record<string, string> || {}),
    };
    if (cookie) headers['Cookie'] = cookie;
    return { ...extra, headers, redirect: extra.redirect || 'manual' };
  }

  clear(): void {
    this.cookies.clear();
  }
}
