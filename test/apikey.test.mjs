// The API key in the terminal: kept, with a notice, unless the owner asks to leave it out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { apiKeyPolicy } from '../server/env.mjs';

test('with no key there is nothing to say and nothing changes', () => {
  const env = { PATH: 'p' };
  assert.equal(apiKeyPolicy(env), null);
  assert.deepEqual(env, { PATH: 'p' });
});

test('a key is kept by default, and a notice names it without showing it', () => {
  const env = { ANTHROPIC_API_KEY: 'sk-ant-FAKEFAKE', PATH: 'p' };
  const n = apiKeyPolicy(env);
  assert.equal(env.ANTHROPIC_API_KEY, 'sk-ant-FAKEFAKE');
  assert.match(n, /ANTHROPIC_API_KEY is set/);
  assert.ok(!n.includes('sk-ant'));
});

test('STRIP_API_KEY removes both keys quietly, under either setting name', () => {
  for (const flag of ['PULSE_STRIP_API_KEY', 'CLAUDE_GLASS_STRIP_API_KEY']) {
    const env = { ANTHROPIC_API_KEY: 'a', ANTHROPIC_AUTH_TOKEN: 'b', [flag]: '1' };
    assert.equal(apiKeyPolicy(env), null);
    assert.equal(env.ANTHROPIC_API_KEY, undefined);
    assert.equal(env.ANTHROPIC_AUTH_TOKEN, undefined);
  }
});
