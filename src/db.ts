import Database from 'better-sqlite3';
import { encryptApiKey, decryptApiKey, type EncryptedPayload } from './crypto.js';
import { hashSync, compareSync } from 'bcryptjs';

let writer: Database.Database;
let reader: Database.Database;

export function initDb(dbPath: string = './data/fastmail-mcp.db'): void {
  writer = new Database(dbPath);
  writer.pragma('journal_mode = WAL');
  writer.pragma('foreign_keys = ON');
  writer.pragma('busy_timeout = 5000');
  writer.pragma('synchronous = NORMAL');

  writer.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      encrypted_key BLOB NOT NULL,
      iv BLOB NOT NULL,
      auth_tag BLOB NOT NULL,
      validated_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  reader = new Database(dbPath, { readonly: true });
  reader.pragma('journal_mode = WAL');
  reader.pragma('busy_timeout = 5000');
}

export function closeDb(): void {
  reader?.close();
  writer?.close();
}

// --- Users ---

export interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  created_at: string;
}

export function createUser(username: string, password: string): UserRow {
  const hash = hashSync(password, 12);
  const stmt = writer.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)');
  const result = stmt.run(username, hash);
  return {
    id: result.lastInsertRowid as number,
    username,
    password_hash: hash,
    created_at: new Date().toISOString(),
  };
}

export function findUserByUsername(username: string): UserRow | undefined {
  return reader.prepare('SELECT * FROM users WHERE username = ?').get(username) as UserRow | undefined;
}

export function findUserById(id: number): UserRow | undefined {
  return reader.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
}

export function verifyPassword(user: UserRow, password: string): boolean {
  return compareSync(password, user.password_hash);
}

// --- API Keys ---

export interface ApiKeyRow {
  id: number;
  user_id: number;
  encrypted_key: Buffer;
  iv: Buffer;
  auth_tag: Buffer;
  validated_at: string;
  created_at: string;
}

export function storeApiKey(userId: number, plainKey: string): void {
  const { encrypted, iv, authTag } = encryptApiKey(plainKey);
  const stmt = writer.prepare(`
    INSERT INTO api_keys (user_id, encrypted_key, iv, auth_tag, validated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET
      encrypted_key = excluded.encrypted_key,
      iv = excluded.iv,
      auth_tag = excluded.auth_tag,
      validated_at = excluded.validated_at
  `);
  stmt.run(userId, encrypted, iv, authTag);
}

export function getDecryptedApiKey(userId: number): string | null {
  const row = reader.prepare('SELECT encrypted_key, iv, auth_tag FROM api_keys WHERE user_id = ?').get(userId) as ApiKeyRow | undefined;
  if (!row) return null;
  const payload: EncryptedPayload = {
    encrypted: row.encrypted_key,
    iv: row.iv,
    authTag: row.auth_tag,
  };
  return decryptApiKey(payload);
}

export function hasApiKey(userId: number): boolean {
  const row = reader.prepare('SELECT 1 FROM api_keys WHERE user_id = ?').get(userId);
  return !!row;
}

export function getApiKeyMeta(userId: number): { validated_at: string; created_at: string } | null {
  const row = reader.prepare('SELECT validated_at, created_at FROM api_keys WHERE user_id = ?').get(userId) as { validated_at: string; created_at: string } | undefined;
  return row ?? null;
}

export function deleteApiKey(userId: number): void {
  writer.prepare('DELETE FROM api_keys WHERE user_id = ?').run(userId);
}
