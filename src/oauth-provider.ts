import { createServer, IncomingMessage, ServerResponse } from 'http';
import { parse } from 'url';
import { createHash, randomBytes } from 'crypto';
import jwt from 'jsonwebtoken';
const { sign, verify } = jwt;

// Simple OAuth 2.1 Provider for MCP Server
// Note: This is a simplified implementation for development purposes
// Production should use a proper OAuth provider like Auth0, Okta, or Cognito

interface OAuthConfig {
  port?: number;
  issuer: string;
  jwtSecret: string;
  clients?: OAuthClient[];
  scopesSupported: string[];
}

interface OAuthClient {
  clientId: string;
  clientSecret?: string;
  redirectUris: string[];
}

interface AuthorizationCode {
  code: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  resource: string;
  expiresAt: Date;
  codeChallenge: string;
  codeChallengeMethod: string;
}

interface AccessToken {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  scope: string;
  resource: string;
}

export class OAuthProvider {
  private config: OAuthConfig;
  private server: ReturnType<typeof createServer>;
  private authorizationCodes: Map<string, AuthorizationCode> = new Map();
  private clients: OAuthClient[];
  private sessions: Map<string, Date> = new Map();
  private readonly sessionCookieName = 'mcp_oauth_session';
  private readonly dynamicClientRegistrationEnabled: boolean;
  private readonly requireLogin: boolean;
  private readonly loginUsername?: string;
  private readonly loginPassword?: string;

  constructor(config: OAuthConfig) {
    this.config = {
      port: 3001,
      clients: [],
      ...config
    };
    
    // Initialize with default client if none provided
    if (!this.config.clients || this.config.clients.length === 0) {
      const defaultClientId = process.env.OAUTH_CLIENT_ID || 'chatgpt-client';
      const defaultClientSecret = process.env.OAUTH_CLIENT_SECRET || 'chatgpt-secret';
      const defaultRedirectUri = process.env.OAUTH_REDIRECT_URI || 'https://chatgpt.com/connector/oauth/callback';
      this.clients = [{
        clientId: defaultClientId,
        clientSecret: defaultClientSecret,
        redirectUris: [defaultRedirectUri]
      }];
    } else {
      this.clients = this.config.clients;
    }

    this.dynamicClientRegistrationEnabled = process.env.OAUTH_ENABLE_DYNAMIC_CLIENT_REGISTRATION === 'true';
    this.requireLogin = process.env.OAUTH_REQUIRE_LOGIN !== 'false';
    this.loginUsername = process.env.OAUTH_LOGIN_USERNAME;
    this.loginPassword = process.env.OAUTH_LOGIN_PASSWORD;
    
    this.server = createServer(this.handleHttpRequest.bind(this));
  }

  async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const parsedUrl = parse(req.url || '', true);
      
      // OAuth discovery endpoint
      if (req.method === 'GET' && parsedUrl.pathname === '/.well-known/oauth-authorization-server') {
        await this.handleOAuthDiscovery(req, res);
        return;
      }
      
      // Dynamic client registration
      if (req.method === 'POST' && parsedUrl.pathname === '/register') {
        if (!this.dynamicClientRegistrationEnabled) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'not_found', error_description: 'Endpoint not found' }));
          return;
        }
        await this.handleClientRegistration(req, res);
        return;
      }

      // Local login endpoint for authorization gate
      if (req.method === 'POST' && parsedUrl.pathname === '/authorize/login') {
        await this.handleLoginRequest(req, res);
        return;
      }
      
      // Authorization endpoint
      if (req.method === 'GET' && parsedUrl.pathname === '/authorize') {
        await this.handleAuthorizationRequest(req, res, parsedUrl.query);
        return;
      }
      
      // Token endpoint
      if (req.method === 'POST' && parsedUrl.pathname === '/token') {
        await this.handleTokenRequest(req, res);
        return;
      }
      
      // 404 for unknown routes
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found', error_description: 'Endpoint not found' }));
      
    } catch (error) {
      console.error('OAuth provider error:', error);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'server_error', error_description: 'Internal server error' }));
    }
  }

  private async handleOAuthDiscovery(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const discoveryResponse: Record<string, unknown> = {
      issuer: this.config.issuer,
      authorization_endpoint: `${this.config.issuer}/authorize`,
      token_endpoint: `${this.config.issuer}/token`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: this.config.scopesSupported,
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post']
    };

    if (this.dynamicClientRegistrationEnabled) {
      discoveryResponse.registration_endpoint = `${this.config.issuer}/register`;
    }
    
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(discoveryResponse));
  }

  private async handleClientRegistration(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Parse request body
    let body = '';
    req.on('data', chunk => body += chunk.toString());
    
    const requestData = await new Promise<any>((resolve) => {
      req.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          resolve(null);
        }
      });
    });
    
    if (!requestData) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_request', error_description: 'Invalid request format' }));
      return;
    }
    
    // Generate new client credentials
    const clientId = `client_${randomBytes(8).toString('hex')}`;
    const clientSecret = randomBytes(16).toString('hex');
    
    const newClient: OAuthClient = {
      clientId,
      clientSecret,
      redirectUris: requestData.redirect_uris || []
    };
    
    this.clients.push(newClient);
    
    const response = {
      client_id: clientId,
      client_secret: clientSecret,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      redirect_uris: newClient.redirectUris,
      token_endpoint_auth_method: 'client_secret_basic'
    };
    
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(response));
  }

  private async handleAuthorizationRequest(req: IncomingMessage, res: ServerResponse, query: any): Promise<void> {
    // Validate required parameters
    const clientId = query.client_id;
    const responseType = query.response_type;
    const redirectUri = query.redirect_uri;
    const scopes = query.scope ? String(query.scope).split(' ').filter(Boolean) : [];
    const resource = query.resource;
    const codeChallenge = query.code_challenge;
    const codeChallengeMethod = query.code_challenge_method;
    
    if (responseType !== 'code') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unsupported_response_type', error_description: 'Only code response type is supported' }));
      return;
    }
    
    if (!codeChallenge || codeChallengeMethod !== 'S256') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_request', error_description: 'PKCE with S256 is required' }));
      return;
    }

    if (this.requireLogin) {
      if (!this.loginUsername || !this.loginPassword) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'server_error', error_description: 'OAuth login credentials not configured' }));
        return;
      }

      if (!this.isAuthenticated(req)) {
        const returnTo = req.url || '/authorize';
        this.renderLoginPage(res, returnTo);
        return;
      }
    }

    const unsupportedScopes = scopes.filter((scope: string) => !this.config.scopesSupported.includes(scope));
    if (unsupportedScopes.length > 0) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_scope', error_description: `Unsupported scopes: ${unsupportedScopes.join(', ')}` }));
      return;
    }
    
    // Find client or use default client for dynamic client IDs (e.g. ChatGPT sends user's email)
    let client = this.clients.find(c => c.clientId === clientId);
    if (!client && this.clients.length > 0) {
      client = this.clients[0];
    }
    if (!client) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized_client', error_description: 'Client not found' }));
      return;
    }
    
    // Validate redirect URI by matching origin against registered URIs
    if (!this.isRedirectUriAllowed(redirectUri, client.redirectUris)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_redirect_uri', error_description: 'Redirect URI not registered for client' }));
      return;
    }
    
    // Generate authorization code
    const code = randomBytes(16).toString('hex');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
    
    const authCode: AuthorizationCode = {
      code,
      clientId,
      redirectUri,
      scopes,
      resource,
      expiresAt,
      codeChallenge,
      codeChallengeMethod
    };
    
    this.authorizationCodes.set(code, authCode);
    
    // In a real implementation, this would show a login/consent page
    // For simplicity, we'll auto-redirect with the code
    const redirectUrl = new URL(String(redirectUri));
    redirectUrl.searchParams.append('code', code);
    if (query.state) {
      redirectUrl.searchParams.append('state', String(query.state));
    }
    
    res.writeHead(302, { Location: redirectUrl.toString() });
    res.end();
  }

  private async handleTokenRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Parse request body
    let body = '';
    req.on('data', chunk => body += chunk.toString());
    
    const requestData = await new Promise<any>((resolve) => {
      req.on('end', () => {
        try {
          const parsed = new URLSearchParams(body);
          const result: any = {};
          parsed.forEach((value, key) => {
            result[key] = value;
          });
          resolve(result);
        } catch (error) {
          resolve(null);
        }
      });
    });
    
    if (!requestData) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_request', error_description: 'Invalid request format' }));
      return;
    }
    
    // Validate grant type
    if (requestData.grant_type !== 'authorization_code') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unsupported_grant_type', error_description: 'Only authorization_code grant type is supported' }));
      return;
    }
    
    // Authenticate client (client_secret_basic or client_secret_post)
    const basicClientAuth = this.parseBasicClientAuth(req.headers.authorization);
    const clientId = basicClientAuth?.clientId || requestData.client_id;
    const clientSecret = basicClientAuth?.clientSecret || requestData.client_secret;

    let client = this.clients.find(c => c.clientId === clientId);
    if (!client && this.clients.length > 0) {
      client = this.clients[0];
    }
    if (!client) {
      res.writeHead(401, { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Basic realm="OAuth"' });
      res.end(JSON.stringify({ error: 'invalid_client', error_description: 'Client authentication failed' }));
      return;
    }

    if (client.clientSecret && client.clientSecret !== clientSecret) {
      res.writeHead(401, { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Basic realm="OAuth"' });
      res.end(JSON.stringify({ error: 'invalid_client', error_description: 'Client authentication failed' }));
      return;
    }
    
    // Validate authorization code
    const authCode = this.authorizationCodes.get(requestData.code);
    if (!authCode || authCode.clientId !== clientId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid authorization code' }));
      return;
    }
    
    // Check if code has expired
    if (authCode.expiresAt < new Date()) {
      this.authorizationCodes.delete(requestData.code);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'Authorization code expired' }));
      return;
    }

    if (!requestData.redirect_uri || requestData.redirect_uri !== authCode.redirectUri) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'Redirect URI mismatch' }));
      return;
    }

    // Verify PKCE code_verifier against S256 code_challenge
    if (!requestData.code_verifier) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_request', error_description: 'Missing code_verifier' }));
      return;
    }

    const verifierDigest = createHash('sha256')
      .update(String(requestData.code_verifier))
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    if (verifierDigest !== authCode.codeChallenge) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'PKCE verification failed' }));
      return;
    }
    
    // Generate access token
    const accessToken = sign(
      {
        iss: this.config.issuer,
        sub: 'user123', // In real implementation, this would be the user ID
        aud: authCode.resource || this.config.issuer,
        scope: authCode.scopes.join(' '),
        exp: Math.floor(Date.now() / 1000) + 3600, // 1 hour expiration
        iat: Math.floor(Date.now() / 1000)
      },
      this.config.jwtSecret,
      { algorithm: 'HS256' }
    );
    
    const response: AccessToken = {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 3600,
      scope: authCode.scopes.join(' '),
      resource: authCode.resource || this.config.issuer
    };
    
    // Clean up authorization code
    this.authorizationCodes.delete(requestData.code);
    
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Pragma': 'no-cache' });
    res.end(JSON.stringify(response));
  }

  private async handleLoginRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.requireLogin) {
      res.writeHead(302, { Location: '/authorize' });
      res.end();
      return;
    }

    let body = '';
    req.on('data', chunk => body += chunk.toString());
    await new Promise<void>((resolve) => req.on('end', () => resolve()));

    const parsed = new URLSearchParams(body);
    const username = parsed.get('username') || '';
    const password = parsed.get('password') || '';
    const returnTo = parsed.get('return_to') || '/authorize';

    if (username !== this.loginUsername || password !== this.loginPassword) {
      this.renderLoginPage(res, returnTo, 'Invalid username or password');
      return;
    }

    const sessionId = randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000);
    this.sessions.set(sessionId, expiresAt);

    const secure = this.config.issuer.startsWith('https://');
    const cookieParts = [
      `${this.sessionCookieName}=${sessionId}`,
      'HttpOnly',
      'Path=/',
      'SameSite=Lax',
      'Max-Age=43200'
    ];
    if (secure) cookieParts.push('Secure');

    res.writeHead(302, {
      'Set-Cookie': cookieParts.join('; '),
      Location: this.sanitizeReturnTo(returnTo)
    });
    res.end();
  }

  private sanitizeReturnTo(returnTo: string): string {
    if (!returnTo.startsWith('/authorize')) {
      return '/authorize';
    }
    return returnTo;
  }

  private parseCookies(req: IncomingMessage): Record<string, string> {
    const cookieHeader = req.headers.cookie || '';
    const cookies: Record<string, string> = {};
    for (const pair of cookieHeader.split(';')) {
      const trimmed = pair.trim();
      if (!trimmed) continue;
      const idx = trimmed.indexOf('=');
      if (idx <= 0) continue;
      const key = trimmed.slice(0, idx).trim();
      const value = trimmed.slice(idx + 1).trim();
      cookies[key] = value;
    }
    return cookies;
  }

  private isAuthenticated(req: IncomingMessage): boolean {
    const cookies = this.parseCookies(req);
    const sessionId = cookies[this.sessionCookieName];
    if (!sessionId) return false;

    const expiresAt = this.sessions.get(sessionId);
    if (!expiresAt) return false;

    if (expiresAt.getTime() <= Date.now()) {
      this.sessions.delete(sessionId);
      return false;
    }

    return true;
  }

  private htmlEscape(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private renderLoginPage(res: ServerResponse, returnTo: string, errorMessage?: string): void {
    const escapedReturnTo = this.htmlEscape(this.sanitizeReturnTo(returnTo));
    const escapedError = errorMessage ? `<p style="color:#b91c1c;">${this.htmlEscape(errorMessage)}</p>` : '';

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Fastmail MCP Login</title>
</head>
<body style="font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background:#f8fafc; margin:0; padding:40px;">
  <main style="max-width:420px; margin:0 auto; background:#fff; border:1px solid #e5e7eb; border-radius:10px; padding:24px;">
    <h1 style="margin-top:0; font-size:20px;">Sign in to authorize Fastmail MCP</h1>
    ${escapedError}
    <form method="post" action="/authorize/login">
      <input type="hidden" name="return_to" value="${escapedReturnTo}" />
      <label for="username" style="display:block; margin-bottom:6px;">Username</label>
      <input id="username" name="username" type="text" required style="width:100%; padding:10px; margin-bottom:14px; border:1px solid #cbd5e1; border-radius:8px;" />
      <label for="password" style="display:block; margin-bottom:6px;">Password</label>
      <input id="password" name="password" type="password" required style="width:100%; padding:10px; margin-bottom:16px; border:1px solid #cbd5e1; border-radius:8px;" />
      <button type="submit" style="width:100%; padding:10px 14px; border:0; border-radius:8px; background:#0f172a; color:#fff; font-weight:600;">
        Continue
      </button>
    </form>
  </main>
</body>
</html>`;

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  }

  private isRedirectUriAllowed(redirectUri: string, registeredUris: string[]): boolean {
    try {
      const requested = new URL(redirectUri);
      return registeredUris.some(uri => {
        const registered = new URL(uri);
        return requested.origin === registered.origin;
      });
    } catch {
      return false;
    }
  }

  private parseBasicClientAuth(header: string | undefined): { clientId: string; clientSecret: string } | null {
    if (!header || !header.startsWith('Basic ')) {
      return null;
    }

    try {
      const raw = Buffer.from(header.slice(6), 'base64').toString('utf8');
      const separatorIndex = raw.indexOf(':');
      if (separatorIndex <= 0) {
        return null;
      }

      return {
        clientId: raw.slice(0, separatorIndex),
        clientSecret: raw.slice(separatorIndex + 1)
      };
    } catch {
      return null;
    }
  }

  // Token verification method for MCP server
  async verifyToken(token: string, requiredScopes: string[] = []): Promise<{ valid: boolean; scopes?: string[]; error?: string }> {
    try {
      const decoded = verify(token, this.config.jwtSecret, { algorithms: ['HS256'] }) as any;
      
      // Check expiration
      if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
        return { valid: false, error: 'Token expired' };
      }
      
      // Check required scopes
      const tokenScopes = decoded.scope ? decoded.scope.split(' ') : [];
      const hasRequiredScopes = requiredScopes.every(scope => tokenScopes.includes(scope));
      
      if (!hasRequiredScopes) {
        return { valid: false, error: 'Insufficient scope', scopes: tokenScopes };
      }
      
      return { valid: true, scopes: tokenScopes };
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Invalid token' };
    }
  }

  start(): Promise<void> {
    return new Promise((resolve) => {
      this.server.listen(this.config.port, () => {
        console.log(`OAuth Provider running on port ${this.config.port}`);
        console.log(`Discovery endpoint: http://localhost:${this.config.port}/.well-known/oauth-authorization-server`);
        resolve();
      });
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.close((error) => {
        if (error) {
          reject(error);
        } else {
          console.log('OAuth Provider stopped');
          resolve();
        }
      });
    });
  }
}

// Export for use in index.ts
if (import.meta.url === `file://${process.argv[1]}`) {
  // Direct execution
  const config: OAuthConfig = {
    issuer: 'http://localhost:3001',
    jwtSecret: 'your-jwt-secret-key-change-in-production',
    scopesSupported: ['email.read', 'email.write', 'contacts.read', 'calendar.read']
  };
  
  const oauthProvider = new OAuthProvider(config);
  oauthProvider.start().catch(console.error);
}
