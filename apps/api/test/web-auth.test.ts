import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { api, onAuthenticationRequired, resetAuth } from '../../web/src/client.js';

test('a session-expiry response notifies the UI and clears the CSRF token', async (t) => {
  resetAuth();
  let notifications = 0;
  const unsubscribe = onAuthenticationRequired(() => notifications++);
  t.after(() => {
    unsubscribe();
    mock.restoreAll();
    resetAuth();
  });
  let sentToken: string | null = null;
  mock.method(globalThis, 'fetch', async (_input, options) => {
    if (new Headers(options?.headers).get('X-CSRF-Token') === 'valid-token') {
      return Response.json({ error: 'Authentication required' }, { status: 401 });
    }
    if (options?.method === 'POST') sentToken = new Headers(options.headers).get('X-CSRF-Token');
    return Response.json({ csrf: 'valid-token' });
  });
  await api('/demo/login?role=reviewer', { method: 'POST' });
  await assert.rejects(api('/search-suggestions', { method: 'POST' }), /Authentication required/);
  assert.equal(notifications, 1);
  await api('/another', { method: 'POST' });
  assert.equal(sentToken, '');
});

test('an old unauthorized response cannot invalidate a newer session', async (t) => {
  resetAuth();
  let notifications = 0;
  let finishOld!: (response: Response) => void;
  const unsubscribe = onAuthenticationRequired(() => notifications++);
  t.after(() => {
    unsubscribe();
    mock.restoreAll();
    resetAuth();
  });
  mock.method(globalThis, 'fetch', async (input) => {
    if (String(input).endsWith('/old')) {
      return new Promise<Response>((resolve) => {
        finishOld = resolve;
      });
    }
    return Response.json({ csrf: 'new-token' });
  });
  const old = api('/old');
  await api('/demo/login?role=reviewer', { method: 'POST' });
  finishOld(Response.json({ error: 'Authentication required' }, { status: 401 }));
  await assert.rejects(old, /Authentication required/);
  assert.equal(notifications, 0);
});

test('a service error does not report an expired session', async (t) => {
  resetAuth();
  let notifications = 0;
  const unsubscribe = onAuthenticationRequired(() => notifications++);
  t.after(() => {
    unsubscribe();
    mock.restoreAll();
    resetAuth();
  });
  mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: 'Ollama unavailable' }, { status: 503 }),
  );
  await assert.rejects(api('/search-suggestions', { method: 'POST' }), /Ollama unavailable/);
  assert.equal(notifications, 0);
});
