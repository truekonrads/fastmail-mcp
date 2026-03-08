import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FastmailAuth } from './auth.js';

describe('FastmailAuth', () => {
  describe('normalizeBaseUrl', () => {
    it('uses default base URL when none provided', () => {
      const auth = new FastmailAuth({ apiToken: 'tok' });
      assert.equal(auth.getSessionUrl(), 'https://api.fastmail.com/jmap/session');
    });

    it('uses default base URL when empty string provided', () => {
      const auth = new FastmailAuth({ apiToken: 'tok', baseUrl: '' });
      assert.equal(auth.getSessionUrl(), 'https://api.fastmail.com/jmap/session');
    });

    it('trims trailing slashes', () => {
      const auth = new FastmailAuth({ apiToken: 'tok', baseUrl: 'https://example.com///' });
      assert.equal(auth.getApiUrl(), 'https://example.com/jmap/api/');
    });

    it('prepends https:// when scheme is missing', () => {
      const auth = new FastmailAuth({ apiToken: 'tok', baseUrl: 'custom.api.com' });
      assert.equal(auth.getSessionUrl(), 'https://custom.api.com/jmap/session');
    });

    it('preserves explicit http:// scheme', () => {
      const auth = new FastmailAuth({ apiToken: 'tok', baseUrl: 'http://localhost:8080' });
      assert.equal(auth.getSessionUrl(), 'http://localhost:8080/jmap/session');
    });
  });

  describe('getSessionUrl', () => {
    it('returns {baseUrl}/jmap/session', () => {
      const auth = new FastmailAuth({ apiToken: 'tok', baseUrl: 'https://mail.example.com' });
      assert.equal(auth.getSessionUrl(), 'https://mail.example.com/jmap/session');
    });
  });

  describe('getApiUrl', () => {
    it('returns {baseUrl}/jmap/api/', () => {
      const auth = new FastmailAuth({ apiToken: 'tok', baseUrl: 'https://mail.example.com' });
      assert.equal(auth.getApiUrl(), 'https://mail.example.com/jmap/api/');
    });
  });

  describe('getAuthHeaders', () => {
    it('includes correct Bearer token and Content-Type', () => {
      const auth = new FastmailAuth({ apiToken: 'my-secret-token' });
      const headers = auth.getAuthHeaders();
      assert.equal(headers['Authorization'], 'Bearer my-secret-token');
      assert.equal(headers['Content-Type'], 'application/json');
    });
  });
});
