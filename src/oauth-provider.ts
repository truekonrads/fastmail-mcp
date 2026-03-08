import { createServer, IncomingMessage, ServerResponse } from 'http';
import { parse } from 'url';
import { createHash, randomBytes } from 'crypto';
import { sign, verify } from 'jsonwebtoken';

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

  constructor(config: OAuthConfig) {
    this.config = {
      port: 3001,
      clients: [],
      ...config
    };
    
    // Initialize with default client if none provided
    if (!this.config.clients || this.config.clients.length === 0) {
      this.clients = [{
        clientId: 'chatgpt-client',
        clientSecret: process.env.OAUTH_DEFAULT_CLIENT_SECRET || 'chatgpt-secret',
        redirectUris: ['https://chatgpt.com/connector/oauth/callback']
      }];
    } else {
      this.clients = this.config.clients;
    }
    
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
        await this.handleClientRegistration(req, res);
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
    const discoveryResponse = {
      issuer: this.config.issuer,
      authorization_endpoint: `${this.config.issuer}/authorize`,
      token_endpoint: `${this.config.issuer}/token`,
      registration_endpoint: `${this.config.issuer}/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: this.config.scopesSupported,
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post']
    };
    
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

    const unsupportedScopes = scopes.filter((scope: string) => !this.config.scopesSupported.includes(scope));
    if (unsupportedScopes.length > 0) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_scope', error_description: `Unsupported scopes: ${unsupportedScopes.join(', ')}` }));
      return;
    }
    
    // Find client
    const client = this.clients.find(c => c.clientId === clientId);
    if (!client) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized_client', error_description: 'Client not found' }));
      return;
    }
    
    // Validate redirect URI
    if (!client.redirectUris.includes(redirectUri)) {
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

    const client = this.clients.find(c => c.clientId === clientId);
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
