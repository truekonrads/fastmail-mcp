import { signCookie, verifyCookie } from './crypto.js';
import {
  createUser,
  findUserByUsername,
  findUserById,
  verifyPassword,
  hasApiKey,
  getApiKeyMeta,
  storeApiKey,
  deleteApiKey,
} from './db.js';

const COOKIE_NAME = 'fmcp_session';
const COOKIE_MAX_AGE = 43200; // 12 hours

function htmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const pair of cookieHeader.split(';')) {
    const trimmed = pair.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf('=');
    if (idx <= 0) continue;
    cookies[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
  return cookies;
}

export function getSessionUserId(req: any): number | null {
  const cookies = parseCookies(req.headers.cookie);
  const signed = cookies[COOKIE_NAME];
  if (!signed) return null;
  const val = verifyCookie(signed);
  if (!val) return null;
  const parsed = parseInt(val, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function setSessionCookie(res: any, userId: number, isSecure: boolean): void {
  const signed = signCookie(String(userId));
  const parts = [
    `${COOKIE_NAME}=${signed}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${COOKIE_MAX_AGE}`,
  ];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res: any): void {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0`);
}

async function validateFastmailToken(apiToken: string): Promise<{ valid: boolean; error?: string }> {
  try {
    const response = await fetch('https://api.fastmail.com/jmap/session', {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
    });
    if (!response.ok) return { valid: false, error: `Fastmail API returned ${response.status}: ${response.statusText}` };
    const data = (await response.json()) as any;
    if (!data.apiUrl) return { valid: false, error: 'Invalid JMAP session response' };
    return { valid: true };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${htmlEscape(title)} — Fastmail MCP</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: #f8fafc; color: #1e293b; margin: 0; padding: 40px 16px; }
    main { max-width: 480px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 32px; }
    h1 { margin-top: 0; font-size: 22px; }
    label { display: block; font-weight: 500; margin-bottom: 4px; margin-top: 14px; }
    input[type="text"], input[type="password"] { width: 100%; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; }
    button, .btn { display: inline-block; padding: 10px 18px; border: 0; border-radius: 8px; font-weight: 600; font-size: 14px; cursor: pointer; text-decoration: none; }
    .btn-primary { background: #0f172a; color: #fff; width: 100%; }
    .btn-danger { background: #dc2626; color: #fff; }
    .btn-secondary { background: #e2e8f0; color: #1e293b; }
    .alert { padding: 10px 14px; border-radius: 8px; margin-bottom: 16px; font-size: 14px; }
    .alert-error { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
    .alert-success { background: #f0fdf4; color: #166534; border: 1px solid #bbf7d0; }
    .meta { color: #64748b; font-size: 13px; }
    hr { border: none; border-top: 1px solid #e2e8f0; margin: 24px 0; }
    .tabs { display: flex; gap: 0; margin-bottom: 20px; }
    .tab { flex: 1; text-align: center; padding: 10px; border: 1px solid #cbd5e1; cursor: pointer; font-weight: 500; background: #f1f5f9; }
    .tab:first-child { border-radius: 8px 0 0 8px; }
    .tab:last-child { border-radius: 0 8px 8px 0; }
    .tab.active { background: #0f172a; color: #fff; border-color: #0f172a; }
    .tab-content { display: none; }
    .tab-content.active { display: block; }
  </style>
</head>
<body>
  <main>${body}</main>
</body>
</html>`;
}

function authPage(error?: string, returnTo?: string, activeTab?: string): string {
  const escapedReturn = returnTo ? htmlEscape(returnTo) : '';
  const returnField = returnTo ? `<input type="hidden" name="return_to" value="${escapedReturn}" />` : '';
  const errorHtml = error ? `<div class="alert alert-error">${htmlEscape(error)}</div>` : '';
  const loginActive = activeTab === 'signup' ? '' : 'active';
  const signupActive = activeTab === 'signup' ? 'active' : '';

  return layout('Sign In', `
    <h1>Fastmail MCP</h1>
    <p class="meta">Connect your Fastmail account to use with AI assistants.</p>
    ${errorHtml}
    <div class="tabs">
      <div class="tab ${loginActive}" onclick="showTab('login')">Sign In</div>
      <div class="tab ${signupActive}" onclick="showTab('signup')">Sign Up</div>
    </div>
    <div id="tab-login" class="tab-content ${loginActive}">
      <form method="post" action="/login">
        ${returnField}
        <label for="login-username">Username</label>
        <input id="login-username" name="username" type="text" required autocomplete="username" />
        <label for="login-password">Password</label>
        <input id="login-password" name="password" type="password" required autocomplete="current-password" />
        <div style="margin-top:18px"><button type="submit" class="btn btn-primary">Sign In</button></div>
      </form>
    </div>
    <div id="tab-signup" class="tab-content ${signupActive}">
      <form method="post" action="/signup">
        ${returnField}
        <label for="signup-username">Username</label>
        <input id="signup-username" name="username" type="text" required autocomplete="username" minlength="3" maxlength="64" />
        <label for="signup-password">Password</label>
        <input id="signup-password" name="password" type="password" required autocomplete="new-password" minlength="8" />
        <div style="margin-top:18px"><button type="submit" class="btn btn-primary">Create Account</button></div>
      </form>
    </div>
    <script>
      function showTab(name) {
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
        document.querySelector('.tab:nth-child(' + (name === 'login' ? '1' : '2') + ')').classList.add('active');
        document.getElementById('tab-' + name).classList.add('active');
      }
    </script>
  `);
}

function dashboardPage(username: string, keyMeta: { validated_at: string; created_at: string } | null, message?: string, error?: string): string {
  const errorHtml = error ? `<div class="alert alert-error">${htmlEscape(error)}</div>` : '';
  const successHtml = message ? `<div class="alert alert-success">${htmlEscape(message)}</div>` : '';

  const keySection = keyMeta
    ? `<p>✅ Fastmail API key is configured.</p>
       <p class="meta">Validated: ${htmlEscape(keyMeta.validated_at)}<br/>Stored: ${htmlEscape(keyMeta.created_at)}</p>
       <form method="post" action="/api-key/delete" style="margin-top:12px">
         <button type="submit" class="btn btn-danger" onclick="return confirm('Delete your Fastmail API key? Active MCP sessions will stop working.')">Delete API Key</button>
       </form>
       <hr />
       <p class="meta">To update your key, delete the current one and deposit a new one.</p>`
    : `<form method="post" action="/api-key">
         <label for="api-token">Fastmail API Token</label>
         <input id="api-token" name="api_token" type="password" required placeholder="fmu1-..." autocomplete="off" />
         <p class="meta" style="margin-top:4px">Get one from Fastmail → Settings → Privacy &amp; Security → API tokens</p>
         <div style="margin-top:14px"><button type="submit" class="btn btn-primary">Deposit &amp; Validate Key</button></div>
       </form>`;

  return layout('Dashboard', `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <h1>Dashboard</h1>
      <form method="post" action="/logout"><button type="submit" class="btn btn-secondary">Logout</button></form>
    </div>
    <p>Signed in as <strong>${htmlEscape(username)}</strong></p>
    ${errorHtml}${successHtml}
    <hr />
    <h2 style="font-size:16px;margin-bottom:8px">Fastmail API Key</h2>
    ${keySection}
  `);
}

function apiKeyDepositPage(returnTo: string, error?: string): string {
  const errorHtml = error ? `<div class="alert alert-error">${htmlEscape(error)}</div>` : '';
  return layout('Deposit API Key', `
    <h1>One more step</h1>
    <p>To use Fastmail MCP, you need to deposit your Fastmail API token.</p>
    ${errorHtml}
    <form method="post" action="/api-key">
      <input type="hidden" name="return_to" value="${htmlEscape(returnTo)}" />
      <label for="api-token">Fastmail API Token</label>
      <input id="api-token" name="api_token" type="password" required placeholder="fmu1-..." autocomplete="off" />
      <p class="meta" style="margin-top:4px">Get one from Fastmail → Settings → Privacy &amp; Security → API tokens</p>
      <div style="margin-top:14px"><button type="submit" class="btn btn-primary">Deposit &amp; Validate Key</button></div>
    </form>
  `);
}

function parseFormBody(body: string): Record<string, string> {
  const parsed = new URLSearchParams(body);
  const result: Record<string, string> = {};
  parsed.forEach((value, key) => { result[key] = value; });
  return result;
}

function readBody(req: any): Promise<string> {
  return new Promise((resolve) => {
    if (req.body !== undefined && typeof req.body === 'string') { resolve(req.body); return; }
    let data = '';
    req.on('data', (chunk: any) => { data += chunk.toString(); });
    req.on('end', () => resolve(data));
  });
}

function sanitizeReturnTo(returnTo: string | undefined): string | undefined {
  if (!returnTo) return undefined;
  if (returnTo.startsWith('/authorize') || returnTo === '/') return returnTo;
  return '/';
}

export function registerWebRoutes(app: any, isSecure: boolean): void {

  // GET / — landing or dashboard
  app.get('/', (req: any, res: any) => {
    const userId = getSessionUserId(req);
    if (!userId) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(authPage());
      return;
    }
    const user = findUserById(userId);
    if (!user) {
      clearSessionCookie(res);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(authPage());
      return;
    }
    const meta = getApiKeyMeta(userId);
    const url = new URL(req.url, `http://${req.headers.host}`);
    const msg = url.searchParams.get('msg') || undefined;
    const err = url.searchParams.get('err') || undefined;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(dashboardPage(user.username, meta, msg, err));
  });

  // POST /signup
  app.post('/signup', async (req: any, res: any) => {
    const body = await readBody(req);
    const { username, password, return_to } = parseFormBody(body);
    const returnTo = sanitizeReturnTo(return_to);

    if (!username || username.length < 3 || username.length > 64) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(authPage('Username must be 3-64 characters.', returnTo, 'signup'));
      return;
    }
    if (!password || password.length < 8) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(authPage('Password must be at least 8 characters.', returnTo, 'signup'));
      return;
    }

    const existing = findUserByUsername(username);
    if (existing) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(authPage('Username already taken.', returnTo, 'signup'));
      return;
    }

    const user = createUser(username, password);
    setSessionCookie(res, user.id, isSecure);
    res.writeHead(302, { Location: returnTo || '/' });
    res.end();
  });

  // POST /login
  app.post('/login', async (req: any, res: any) => {
    const body = await readBody(req);
    const { username, password, return_to } = parseFormBody(body);
    const returnTo = sanitizeReturnTo(return_to);

    if (!username || !password) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(authPage('Username and password are required.', returnTo));
      return;
    }

    const user = findUserByUsername(username);
    if (!user || !verifyPassword(user, password)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(authPage('Invalid username or password.', returnTo));
      return;
    }

    setSessionCookie(res, user.id, isSecure);
    res.writeHead(302, { Location: returnTo || '/' });
    res.end();
  });

  // POST /logout
  app.post('/logout', (_req: any, res: any) => {
    clearSessionCookie(res);
    res.writeHead(302, { Location: '/' });
    res.end();
  });

  // POST /api-key — deposit + validate
  app.post('/api-key', async (req: any, res: any) => {
    const userId = getSessionUserId(req);
    if (!userId) { res.writeHead(302, { Location: '/' }); res.end(); return; }

    const body = await readBody(req);
    const { api_token, return_to } = parseFormBody(body);
    const returnTo = sanitizeReturnTo(return_to);

    if (!api_token || api_token.trim().length === 0) {
      if (returnTo && returnTo.startsWith('/authorize')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(apiKeyDepositPage(returnTo, 'API token is required.'));
      } else {
        res.writeHead(302, { Location: '/?err=' + encodeURIComponent('API token is required.') });
        res.end();
      }
      return;
    }

    const validation = await validateFastmailToken(api_token.trim());
    if (!validation.valid) {
      const errMsg = `Invalid API token: ${validation.error}`;
      if (returnTo && returnTo.startsWith('/authorize')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(apiKeyDepositPage(returnTo, errMsg));
      } else {
        res.writeHead(302, { Location: '/?err=' + encodeURIComponent(errMsg) });
        res.end();
      }
      return;
    }

    storeApiKey(userId, api_token.trim());

    if (returnTo && returnTo.startsWith('/authorize')) {
      res.writeHead(302, { Location: returnTo });
      res.end();
    } else {
      res.writeHead(302, { Location: '/?msg=' + encodeURIComponent('API key validated and stored successfully.') });
      res.end();
    }
  });

  // POST /api-key/delete
  app.post('/api-key/delete', (req: any, res: any) => {
    const userId = getSessionUserId(req);
    if (!userId) { res.writeHead(302, { Location: '/' }); res.end(); return; }
    deleteApiKey(userId);
    res.writeHead(302, { Location: '/?msg=' + encodeURIComponent('API key deleted.') });
    res.end();
  });
}

export { authPage, apiKeyDepositPage };
