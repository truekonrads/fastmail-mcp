import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { initCrypto, encryptApiKey, decryptApiKey, signCookie, verifyCookie } from './crypto.js';

describe('crypto', () => {
  before(() => {
    initCrypto('test-master-secret-at-least-16-chars');
  });

  describe('initCrypto', () => {
    it('rejects short secret (< 16 chars)', () => {
      assert.throws(() => initCrypto('short'), {
        message: 'MASTER_SECRET must be at least 16 characters',
      });
    });
  });

  describe('encryptApiKey / decryptApiKey', () => {
    it('round-trip returns original plaintext', () => {
      const plaintext = 'fmul-my-secret-api-key-12345';
      const payload = encryptApiKey(plaintext);
      const decrypted = decryptApiKey(payload);
      assert.equal(decrypted, plaintext);
    });

    it('encrypting same plaintext twice produces different IV and ciphertext', () => {
      const plaintext = 'duplicate-test-key';
      const a = encryptApiKey(plaintext);
      const b = encryptApiKey(plaintext);
      assert.ok(!a.iv.equals(b.iv), 'IVs should differ');
      assert.ok(!a.encrypted.equals(b.encrypted), 'ciphertexts should differ');
    });

    it('tampered ciphertext throws on decrypt', () => {
      const payload = encryptApiKey('tamper-test');
      payload.encrypted[0] ^= 0xff;
      assert.throws(() => decryptApiKey(payload));
    });

    it('tampered authTag throws on decrypt', () => {
      const payload = encryptApiKey('tamper-auth-test');
      payload.authTag[0] ^= 0xff;
      assert.throws(() => decryptApiKey(payload));
    });
  });

  describe('signCookie / verifyCookie', () => {
    it('round-trip returns original value', () => {
      const value = 'session-abc-123';
      const signed = signCookie(value);
      const result = verifyCookie(signed);
      assert.equal(result, value);
    });

    it('tampered signature returns null', () => {
      const signed = signCookie('session-xyz');
      const lastDot = signed.lastIndexOf('.');
      const tampered = signed.slice(0, lastDot + 1) + 'badsignature';
      assert.equal(verifyCookie(tampered), null);
    });

    it('malformed cookie (no dot) returns null', () => {
      assert.equal(verifyCookie('nodothere'), null);
    });

    it('empty string cookie returns null', () => {
      assert.equal(verifyCookie(''), null);
    });
  });
});
