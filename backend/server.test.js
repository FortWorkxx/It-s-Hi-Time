'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createServer } = require('./server');

async function runningServer() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hi-time-'));
  const server = createServer({ dataDir, staticRoot: path.resolve(__dirname, '..') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  return {
    base,
    dataDir,
    server,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      server.context.db.close();
      await fs.rm(dataDir, { recursive: true, force: true });
    },
  };
}

async function jsonRequest(base, route, options = {}) {
  const response = await fetch(`${base}${route}`, {
    ...options,
    headers: { ...(options.body ? { 'content-type': 'application/json' } : {}), ...(options.headers || {}) },
  });
  const body = await response.json();
  return { response, body };
}

async function login(app, email, password = 'demo-password') {
  const result = await jsonRequest(app.base, '/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  assert.equal(result.response.status, 200);
  return { ...result, headers: { authorization: `Bearer ${result.body.token}` } };
}

test('health, authentication, feed, upload, post, and comment flow', async (t) => {
  const app = await runningServer();
  t.after(() => app.close());

  const health = await jsonRequest(app.base, '/api/health');
  assert.equal(health.response.status, 200);
  assert.equal(health.body.ok, true);
  assert.equal(health.body.version, 'v1');

  const login = await jsonRequest(app.base, '/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'demo@hitime.app', password: 'demo-password' }),
  });
  assert.equal(login.response.status, 200);
  assert.ok(login.body.token);
  const auth = { authorization: `Bearer ${login.body.token}` };

  const me = await jsonRequest(app.base, '/api/v1/me', { headers: auth });
  assert.equal(me.response.status, 200);
  assert.equal(me.body.user.username, 'amaramiles');

  const feed = await jsonRequest(app.base, '/api/v1/feed/for-you?limit=3', { headers: auth });
  assert.equal(feed.response.status, 200);
  assert.equal(feed.body.items.length, 3);

  const uploadSession = await jsonRequest(app.base, '/api/v1/media/upload-sessions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ kind: 'video', filename: 'hello.webm', mimeType: 'video/webm', size: 5 }),
  });
  assert.equal(uploadSession.response.status, 201);
  const uploaded = await fetch(`${app.base}${uploadSession.body.uploadUrl}`, {
    method: 'PUT',
    headers: { ...auth, 'content-type': 'video/webm', 'content-length': '5' },
    body: Buffer.from('hello'),
  });
  assert.equal(uploaded.status, 200);
  const uploadedBody = await uploaded.json();
  assert.equal(uploadedBody.media.status, 'ready');

  const post = await jsonRequest(app.base, '/api/v1/posts', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ mediaId: uploadSession.body.uploadId, caption: 'A backend-powered moment', tags: ['#madebyme'] }),
  });
  assert.equal(post.response.status, 201);
  assert.equal(post.body.post.caption, 'A backend-powered moment');

  const like = await jsonRequest(app.base, `/api/v1/posts/${post.body.post.id}/like`, { method: 'POST', headers: auth });
  assert.equal(like.response.status, 200);
  assert.equal(like.body.liked, true);

  const comment = await jsonRequest(app.base, `/api/v1/posts/${post.body.post.id}/comments`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ body: 'This is persisted by the API.' }),
  });
  assert.equal(comment.response.status, 201);
  assert.equal(comment.body.comment.body, 'This is persisted by the API.');

  const comments = await jsonRequest(app.base, `/api/v1/posts/${post.body.post.id}/comments`, { headers: auth });
  assert.equal(comments.response.status, 200);
  assert.equal(comments.body.items.length, 1);

  const search = await jsonRequest(app.base, '/api/v1/search?q=backend', { headers: auth });
  assert.equal(search.response.status, 200);

  const logout = await jsonRequest(app.base, '/api/v1/auth/logout', { method: 'POST', headers: auth });
  assert.equal(logout.response.status, 200);
  const afterLogout = await jsonRequest(app.base, '/api/v1/me', { headers: auth });
  assert.equal(afterLogout.response.status, 401);
});

test('privacy, social graph, messaging, notifications, reports, and events enforce authorization', async (t) => {
  const app = await runningServer();
  t.after(() => app.close());
  const demo = await login(app, 'demo@hitime.app');
  const leila = await login(app, 'leila@hitime.app');
  const kai = await login(app, 'kai@hitime.app');

  const anonymousFollowing = await jsonRequest(app.base, '/api/v1/feed/following');
  assert.equal(anonymousFollowing.response.status, 401);

  const privatePost = await jsonRequest(app.base, '/api/v1/posts', {
    method: 'POST',
    headers: leila.headers,
    body: JSON.stringify({ caption: 'Private backend moment', visibility: 'private' }),
  });
  assert.equal(privatePost.response.status, 201);
  const privatePostId = privatePost.body.post.id;
  const ownerView = await jsonRequest(app.base, `/api/v1/posts/${privatePostId}`, { headers: leila.headers });
  assert.equal(ownerView.response.status, 200);
  const blockedView = await jsonRequest(app.base, `/api/v1/posts/${privatePostId}`, { headers: demo.headers });
  assert.equal(blockedView.response.status, 404);
  const hiddenComments = await jsonRequest(app.base, `/api/v1/posts/${privatePostId}/comments`, { headers: demo.headers });
  assert.equal(hiddenComments.response.status, 404);
  const hiddenLike = await jsonRequest(app.base, `/api/v1/posts/${privatePostId}/like`, { method: 'POST', headers: demo.headers });
  assert.equal(hiddenLike.response.status, 404);

  const block = await jsonRequest(app.base, '/api/v1/users/leilao/block', { method: 'POST', headers: demo.headers });
  assert.equal(block.response.status, 200);
  const followBlocked = await jsonRequest(app.base, '/api/v1/users/leilao/follow', { method: 'POST', headers: demo.headers });
  assert.equal(followBlocked.response.status, 403);
  const blockedSearch = await jsonRequest(app.base, '/api/v1/search?q=leilao', { headers: demo.headers });
  assert.equal(blockedSearch.response.status, 200);
  assert.equal(blockedSearch.body.users.some((user) => user.username === 'leilao'), false);

  const conversation = await jsonRequest(app.base, '/api/v1/conversations', {
    method: 'POST',
    headers: demo.headers,
    body: JSON.stringify({ userId: kai.body.user.id }),
  });
  assert.equal(conversation.response.status, 201);
  const conversationId = conversation.body.conversation.id;
  const message = await jsonRequest(app.base, `/api/v1/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: demo.headers,
    body: JSON.stringify({ body: 'A persisted message' }),
  });
  assert.equal(message.response.status, 201);
  const kaiMessages = await jsonRequest(app.base, `/api/v1/conversations/${conversationId}`, { headers: kai.headers });
  assert.equal(kaiMessages.response.status, 200);
  assert.equal(kaiMessages.body.items[0].body, 'A persisted message');
  const notifications = await jsonRequest(app.base, '/api/v1/notifications', { headers: kai.headers });
  assert.equal(notifications.response.status, 200);
  assert.equal(notifications.body.items.some((item) => item.type === 'message_created'), true);
  const readAll = await jsonRequest(app.base, '/api/v1/notifications/read-all', { method: 'POST', headers: kai.headers });
  assert.equal(readAll.response.status, 200);
  const notificationsAfterRead = await jsonRequest(app.base, '/api/v1/notifications', { headers: kai.headers });
  assert.equal(notificationsAfterRead.body.unreadCount, 0);

  const report = await jsonRequest(app.base, '/api/v1/reports', {
    method: 'POST',
    headers: demo.headers,
    body: JSON.stringify({ targetType: 'post', targetId: privatePostId, reason: 'test' }),
  });
  assert.equal(report.response.status, 201);
  const events = await jsonRequest(app.base, '/api/v1/events', {
    method: 'POST',
    headers: demo.headers,
    body: JSON.stringify({ events: [{ type: 'watch_started', postId: privatePostId, watchSeconds: 2.5 }] }),
  });
  assert.equal(events.response.status, 202);
  assert.equal(events.body.accepted, 1);
});

test('registration rejects weak passwords and creates a new session', async (t) => {
  const app = await runningServer();
  t.after(() => app.close());
  const weak = await jsonRequest(app.base, '/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email: 'new@example.com', username: 'newuser', password: 'short' }),
  });
  assert.equal(weak.response.status, 400);
  assert.equal(weak.body.error.code, 'WEAK_PASSWORD');

  const created = await jsonRequest(app.base, '/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email: 'new@example.com', username: 'newuser', password: 'safe-password', displayName: 'New User' }),
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.user.username, 'newuser');
  assert.ok(created.body.token);
});
