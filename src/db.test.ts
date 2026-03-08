import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTempDb, TempDb } from './test-support/tmp-db.js';
import { TEST_MASTER_SECRET } from './test-support/fixtures.js';
import { initCrypto } from './crypto.js';
import {
  initDb,
  closeDb,
  createUser,
  findUserByUsername,
  findUserById,
  verifyPassword,
  storeApiKey,
  getDecryptedApiKey,
  hasApiKey,
  getApiKeyMeta,
  deleteApiKey,
} from './db.js';

describe('db', () => {
  let tempDb: TempDb;

  before(() => {
    initCrypto(TEST_MASTER_SECRET);
    tempDb = createTempDb();
    initDb(tempDb.dbPath);
  });

  after(() => {
    closeDb();
    tempDb.cleanup();
  });

  // --- Users ---

  describe('createUser + findUserById', () => {
    it('returns correct user', () => {
      const user = createUser('testuser', 'secret123');
      const found = findUserById(user.id);
      assert.ok(found);
      assert.equal(found.id, user.id);
      assert.equal(found.username, 'testuser');
      assert.ok(found.password_hash);
      assert.ok(found.created_at);
    });
  });

  describe('findUserByUsername', () => {
    it('returns the user', () => {
      createUser('findme', 'pass');
      const found = findUserByUsername('findme');
      assert.ok(found);
      assert.equal(found.username, 'findme');
    });

    it('is case-insensitive', () => {
      createUser('mixedCase', 'pass');
      const found = findUserByUsername('MIXEDCASE');
      assert.ok(found);
      assert.equal(found.username, 'mixedCase');
    });

    it('returns undefined for non-existent user', () => {
      const found = findUserByUsername('no-such-user');
      assert.equal(found, undefined);
    });
  });

  describe('createUser duplicate', () => {
    it('throws on duplicate username', () => {
      createUser('dupuser', 'pass');
      assert.throws(() => createUser('dupuser', 'pass2'));
    });
  });

  // --- Password verification ---

  describe('verifyPassword', () => {
    it('returns true for correct password', () => {
      const user = createUser('pwuser', 'correct-password');
      assert.equal(verifyPassword(user, 'correct-password'), true);
    });

    it('returns false for wrong password', () => {
      const user = createUser('pwuser2', 'correct-password');
      assert.equal(verifyPassword(user, 'wrong-password'), false);
    });
  });

  // --- API Keys ---

  describe('storeApiKey + getDecryptedApiKey', () => {
    it('round-trips the key', () => {
      const user = createUser('keyuser', 'pass');
      storeApiKey(user.id, 'fmu1-my-secret-token');
      const decrypted = getDecryptedApiKey(user.id);
      assert.equal(decrypted, 'fmu1-my-secret-token');
    });
  });

  describe('hasApiKey', () => {
    it('returns true after store', () => {
      const user = createUser('haskey', 'pass');
      storeApiKey(user.id, 'some-key');
      assert.equal(hasApiKey(user.id), true);
    });

    it('returns false when no key', () => {
      const user = createUser('nokey', 'pass');
      assert.equal(hasApiKey(user.id), false);
    });
  });

  describe('getApiKeyMeta', () => {
    it('returns metadata after store', () => {
      const user = createUser('metauser', 'pass');
      storeApiKey(user.id, 'a-key');
      const meta = getApiKeyMeta(user.id);
      assert.ok(meta);
      assert.ok(meta.validated_at);
      assert.ok(meta.created_at);
    });

    it('returns null when no key', () => {
      const user = createUser('nometauser', 'pass');
      const meta = getApiKeyMeta(user.id);
      assert.equal(meta, null);
    });
  });

  describe('storeApiKey upsert', () => {
    it('second call for same user does not throw and returns new key', () => {
      const user = createUser('upsertuser', 'pass');
      storeApiKey(user.id, 'first-key');
      storeApiKey(user.id, 'second-key');
      const decrypted = getDecryptedApiKey(user.id);
      assert.equal(decrypted, 'second-key');
    });
  });

  describe('deleteApiKey', () => {
    it('removes the key so hasApiKey becomes false', () => {
      const user = createUser('delkeyuser', 'pass');
      storeApiKey(user.id, 'to-delete');
      assert.equal(hasApiKey(user.id), true);
      deleteApiKey(user.id);
      assert.equal(hasApiKey(user.id), false);
    });
  });
});
