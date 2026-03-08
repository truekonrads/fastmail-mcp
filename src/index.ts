#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { FastmailAuth } from './auth.js';
import { JmapClient } from './jmap-client.js';
import { ContactsCalendarClient } from './contacts-calendar.js';
import { createFastmailMcpServer } from './mcp-server.js';
import { startHttpServer } from './http-server.js';

function resolveEnvValue(...keys: string[]): string | undefined {
  const isPlaceholder = (val: string) => /\$\{[^}]+\}/.test(val.trim());
  for (const key of keys) {
    const raw = process.env[key];
    if (typeof raw === 'string' && raw.trim().length > 0 && !isPlaceholder(raw)) {
      return raw.trim();
    }
  }
  return undefined;
}

function parsePort(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

async function runHttpServer(): Promise<void> {
  const port = parsePort(resolveEnvValue('PORT', 'MCP_PORT'), 3000);
  const host = resolveEnvValue('HOST', 'MCP_HOST') || '0.0.0.0';
  const publicBaseUrl = resolveEnvValue('PUBLIC_BASE_URL') || `http://localhost:${port}`;
  const oauthIssuer = resolveEnvValue('OAUTH_ISSUER_URL') || publicBaseUrl;
  const oauthJwtSecret = resolveEnvValue('OAUTH_JWT_SECRET') || 'change-this-oauth-jwt-secret';
  const masterSecret = resolveEnvValue('MASTER_SECRET');
  const dbPath = resolveEnvValue('DB_PATH') || './data/fastmail-mcp.db';

  if (!masterSecret) {
    console.error('FATAL: MASTER_SECRET environment variable is required');
    process.exit(1);
  }

  await startHttpServer({
    port,
    host,
    publicBaseUrl,
    oauthIssuer,
    oauthJwtSecret,
    masterSecret,
    dbPath,
    installSignalHandlers: true,
  });
}

async function runStdioServer(): Promise<void> {
  const apiToken = resolveEnvValue('FASTMAIL_API_TOKEN');
  if (!apiToken) {
    console.error('FASTMAIL_API_TOKEN is required for stdio mode');
    process.exit(1);
  }
  const auth = new FastmailAuth({ apiToken, baseUrl: resolveEnvValue('FASTMAIL_BASE_URL') });
  const jmapClient = new JmapClient(auth);
  const contactsCalendarClient = new ContactsCalendarClient(auth);
  const server = createFastmailMcpServer({ userId: 0, jmapClient, contactsCalendarClient });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('Fastmail MCP server running on stdio');
}

async function runServer(): Promise<void> {
  const transportMode = (resolveEnvValue('MCP_TRANSPORT') || 'http').toLowerCase();
  if (transportMode === 'stdio') {
    await runStdioServer();
    return;
  }
  await runHttpServer();
}

runServer().catch((err) => {
  console.error('Fastmail MCP server failed to start:', err);
  process.exit(1);
});
