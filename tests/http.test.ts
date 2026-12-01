import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameOrigin } from '../src/lib/http-security';
test('origin validation accepts the actual public host and denies cross-site writes', () => {
  assert.equal(sameOrigin('http://127.0.0.1:3001', '127.0.0.1:3001', 'http:'), true);
  assert.equal(sameOrigin('https://repbook.vercel.app', 'repbook.vercel.app', 'https:'), true);
  assert.equal(sameOrigin('https://attacker.example', 'repbook.vercel.app', 'https:'), false);
  assert.equal(sameOrigin(null, 'repbook.vercel.app', 'https:'), false);
  assert.equal(sameOrigin('null', 'repbook.vercel.app', 'https:'), false);
  assert.equal(sameOrigin('https://repbook.vercel.app.attacker.example', 'repbook.vercel.app', 'https:'), false);
  assert.equal(sameOrigin('http://repbook.vercel.app', 'repbook.vercel.app', 'https:'), false);
});
