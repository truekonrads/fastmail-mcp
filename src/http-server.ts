import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { initCrypto } from './crypto.js';
import { initDb, getDecryptedApiKey, closeDb } from './db.js';
import { FastmailAuth } from './auth.js';
import { JmapClient } from './jmap-client.js';
import { ContactsCalendarClient } from './contacts-calendar.js';
import { OAuthProvider } from './oauth-provider.js';
import { createFastmailMcpServer } from './mcp-server.js';
import { registerWebRoutes } from './web-routes.js';

export interface OAuthClientConfig {
  clientId: string;
  clientSecret?: string;
  redirectUris: string[];
}

export interface HttpServerOptions {
  port?: number;
  host?: string;
  publicBaseUrl?: string;
  oauthIssuer?: string;
  oauthJwtSecret?: string;
  masterSecret: string;
  dbPath?: string;
  installSignalHandlers?: boolean;
  oauthClients?: OAuthClientConfig[];
}

export interface HttpServerHandle {
  baseUrl: string;
  close(): Promise<void>;
}

interface SessionEntry {
  transport: StreamableHTTPServerTransport;
  server: Server;
  userId: number;
}

function buildResourceMetadata(resourceUrl: string, authorizationServer: string, scopesSupported: string[]) {
  return {
    resource: resourceUrl,
    authorization_servers: [authorizationServer],
    scopes_supported: scopesSupported,
    resource_name: 'Fastmail MCP'
  };
}

export async function startHttpServer(opts: HttpServerOptions): Promise<HttpServerHandle> {
  const port = opts.port ?? 3000;
  const host = opts.host ?? '0.0.0.0';
  const dbPath = opts.dbPath ?? './data/fastmail-mcp.db';
  const isSecure = (opts.publicBaseUrl ?? '').startsWith('https://');

  const dataDir = dbPath.substring(0, dbPath.lastIndexOf('/'));
  if (dataDir) mkdirSync(dataDir, { recursive: true });

  initCrypto(opts.masterSecret);
  initDb(dbPath);

  const scopesSupported = ['mcp:tools', 'email.read', 'email.write', 'contacts.read', 'calendar.read', 'calendar.write'];

  // We need to determine the actual base URL after listen (for ephemeral port)
  let actualBaseUrl = opts.publicBaseUrl ?? `http://localhost:${port}`;

  const oauthJwtSecret = opts.oauthJwtSecret ?? 'change-this-oauth-jwt-secret';

  const oauthProvider = new OAuthProvider({
    issuer: opts.oauthIssuer ?? actualBaseUrl,
    jwtSecret: oauthJwtSecret,
    scopesSupported,
    ...(opts.oauthClients ? { clients: opts.oauthClients } : {}),
  });

  const app = createMcpExpressApp({ host });
  const sessions: Record<string, SessionEntry> = {};

  // --- Request logging ---
  app.use((req: any, res: any, next: any) => {
    const start = Date.now();
    res.on('finish', () => {
      console.error(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`);
    });
    next();
  });

  // --- OAuth routes (handled by OAuthProvider) ---
  app.use(async (req: any, res: any, next: any) => {
    const oauthPaths = new Set([
      '/.well-known/oauth-authorization-server',
      '/register',
      '/authorize',
      '/token'
    ]);
    if (oauthPaths.has(req.path)) {
      await oauthProvider.handleHttpRequest(req, res);
      return;
    }
    next();
  });

  // --- Web UI routes ---
  registerWebRoutes(app, isSecure);

  // --- MCP authentication middleware ---
  const authenticate = async (req: any, res: any, next: any) => {
    const authHeader: string | undefined = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'invalid_token', error_description: 'Missing bearer token' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const verification = await oauthProvider.verifyToken(token, ['mcp:tools']);
    if (!verification.valid) {
      const errorCode = verification.error === 'Insufficient scope' ? 'insufficient_scope' : 'invalid_token';
      res.status(401).json({ error: errorCode, error_description: verification.error || 'Invalid access token' });
      return;
    }

    req.mcpUserId = verification.sub ? parseInt(verification.sub, 10) : undefined;
    if (!req.mcpUserId || !Number.isFinite(req.mcpUserId)) {
      res.status(401).json({ error: 'invalid_token', error_description: 'Token missing user identity' });
      return;
    }

    next();
  };

  function createUserMcpServer(userId: number): Server {
    const apiKey = getDecryptedApiKey(userId);
    if (!apiKey) {
      throw new Error('No API key found for user. Please deposit your Fastmail API token.');
    }
    const auth = new FastmailAuth({ apiToken: apiKey });
    const jmapClient = new JmapClient(auth);
    const contactsCalendarClient = new ContactsCalendarClient(auth);
    return createFastmailMcpServer({ userId, jmapClient, contactsCalendarClient });
  }

  const handleMcpPost = async (req: any, res: any) => {
    try {
      const sessionId = req.headers['mcp-session-id'] as string | undefined;
      let entry = sessionId ? sessions[sessionId] : undefined;

      if (!entry) {
        if (!isInitializeRequest(req.body)) {
          res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Bad Request: session not initialized' }, id: null });
          return;
        }

        const userId: number = req.mcpUserId;
        let mcpServer: Server;
        try {
          mcpServer = createUserMcpServer(userId);
        } catch (err) {
          res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message: err instanceof Error ? err.message : 'Failed to create MCP session' }, id: null });
          return;
        }

        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (newSessionId) => {
            sessions[newSessionId] = { transport, server: mcpServer, userId };
          }
        });

        transport.onclose = () => {
          const sid = transport.sessionId;
          if (sid && sessions[sid]) delete sessions[sid];
        };

        await mcpServer.connect(transport);
        entry = { transport, server: mcpServer, userId };
      }

      await entry.transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
      }
    }
  };

  const handleMcpGetOrDelete = async (req: any, res: any) => {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    if (!sessionId || !sessions[sessionId]) {
      res.status(400).send('Invalid or missing mcp-session-id');
      return;
    }
    await sessions[sessionId].transport.handleRequest(req, res);
  };

  // --- Protected resource metadata ---
  const resourceMetadata = buildResourceMetadata(
    `${actualBaseUrl}/mcp`,
    opts.oauthIssuer ?? actualBaseUrl,
    scopesSupported
  );
  app.get('/.well-known/oauth-protected-resource', (_req: any, res: any) => res.json(resourceMetadata));
  app.get('/.well-known/oauth-protected-resource/mcp', (_req: any, res: any) => res.json(resourceMetadata));

  app.post('/mcp', authenticate, handleMcpPost);
  app.get('/mcp', authenticate, handleMcpGetOrDelete);
  app.delete('/mcp', authenticate, handleMcpGetOrDelete);

  if (opts.installSignalHandlers !== false) {
    const shutdown = () => {
      console.error('Shutting down...');
      closeDb();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }

  return new Promise<HttpServerHandle>((resolve, reject) => {
    const httpServer = app.listen(port, host, (error?: Error) => {
      if (error) { reject(error); return; }
      const addr = httpServer.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      actualBaseUrl = `http://localhost:${actualPort}`;
      console.error(`Fastmail MCP server running at ${actualBaseUrl}/mcp`);
      resolve({
        baseUrl: actualBaseUrl,
        close: () => new Promise<void>((res, rej) => {
          closeDb();
          httpServer.close((err) => err ? rej(err) : res());
        }),
      });
    });
  });
}
