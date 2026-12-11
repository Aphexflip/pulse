// The secret scanner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { looksSecret, cleanLabel } from '../core/secrets.mjs';

// Planted fake credentials: none of these may ever appear in anything sent.
const PLANTED = ['sk-ant-api03-FAKEFAKEFAKEFAKEFAKE', 'AKIAABCDEFGHIJKLMNOP', 'ghp_FAKEfakeFAKEfakeFAKEfake1234', 'xoxb-1234567890-FAKEFAKE', '-----BEGIN RSA PRIVATE KEY-----', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLWZha2U', 'API_KEY=hunter2hunter2', '#k=0123456789abcdef0123456789abcdef'];

test('the secret scanner catches every planted credential, and leaves ordinary names alone', () => {
  for (const s of PLANTED) assert.equal(looksSecret(s), true, s);
  for (const s of ['Opus 5.5', 'Project 1', 'Sonnet 5.5 (1M context)', 'my-app', 'Haiku']) assert.equal(looksSecret(s), false, s);
  let n = 0;
  assert.equal(cleanLabel('sk-ant-api03-FAKEFAKEFAKEFAKEFAKE', { onRedact: () => { n += 1; } }), 'hidden');
  assert.equal(n, 1);
  assert.equal(cleanLabel('Opus <b>5.5</b>'), 'Opus b 5.5 b');
});
