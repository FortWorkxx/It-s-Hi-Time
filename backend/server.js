'use strict';

/**
 * Hi Time development backend.
 *
 * This is a dependency-free local backend that runs on Node 22+ using the
 * built-in SQLite driver. It serves the prototype and exposes a versioned API
 * so the frontend can be moved from fixture data to real persistence without
 * changing the product contracts. Production should replace the SQLite adapter
 * with the PostgreSQL/Supabase adapter described in BACKEND_PLAN.md.
 */

const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DATA_DIR = path.join(__dirname, 'data');
const MAX_JSON_BYTES = 1 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const SESSION_DAYS = 30;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 180;
const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
};
const ALLOWED_MEDIA_KINDS = new Set(['video', 'image', 'audio', 'voice', 'avatar', 'cover']);
const ALLOWED_VISIBILITY = new Set(['public', 'followers', 'private']);
const rateBuckets = new Map();

function now() {
  return new Date().toISOString();
}

function uuid() {
  return crypto.randomUUID();
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expected] = stored.split(':');
  const actual = crypto.scryptSync(password, salt, 64).toString('hex');
  const actualBuffer = Buffer.from(actual, 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function safeJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch (error) {
    return fallback;
  }
}

function jsonString(value, fallback = {}) {
  return JSON.stringify(value ?? fallback);
}

function createError(status, code, message, details = {}) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.details = details;
  return error;
}

function assert(condition, status, code, message, details) {
  if (!condition) throw createError(status, code, message, details);
}

async function ensureDir(directory) {
  await fsp.mkdir(directory, { recursive: true });
}

function run(db, sql, params = []) {
  return db.prepare(sql).run(...params);
}

function get(db, sql, params = []) {
  return db.prepare(sql).get(...params);
}

function all(db, sql, params = []) {
  return db.prepare(sql).all(...params);
}

function initializeDatabase(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
      role TEXT NOT NULL DEFAULT 'user',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS follows (
      follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      followed_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (follower_id, followed_id),
      CHECK (follower_id <> followed_id)
    );

    CREATE TABLE IF NOT EXISTS blocks (
      blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id),
      CHECK (blocker_id <> blocked_id)
    );

    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('video', 'image', 'audio', 'voice', 'avatar', 'cover')),
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      duration_seconds REAL,
      width INTEGER,
      height INTEGER,
      storage_key TEXT,
      status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'uploading', 'processing', 'ready', 'failed', 'blocked', 'deleted')),
      moderation_state TEXT NOT NULL DEFAULT 'pending' CHECK (moderation_state IN ('pending', 'approved', 'blocked', 'review')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS media_variants (
      id TEXT PRIMARY KEY,
      media_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
      variant_type TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      width INTEGER,
      height INTEGER,
      bitrate INTEGER,
      storage_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (media_id, variant_type)
    );

    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      media_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
      caption TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'followers', 'private')),
      allow_comments INTEGER NOT NULL DEFAULT 1,
      allow_downloads INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'processing', 'published', 'failed', 'deleted')),
      moderation_state TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_state IN ('pending', 'approved', 'blocked', 'review')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      published_at TEXT
    );

    CREATE TABLE IF NOT EXISTS post_likes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );

    CREATE TABLE IF NOT EXISTS post_saves (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );

    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'voice')),
      body TEXT NOT NULL DEFAULT '',
      media_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
      duration_seconds REAL,
      waveform_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'deleted', 'blocked', 'review')),
      moderation_state TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_state IN ('pending', 'approved', 'blocked', 'review')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS comment_likes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, comment_id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      type TEXT NOT NULL,
      entity_id TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      read_at TEXT,
      created_at TEXT NOT NULL,
      dedupe_key TEXT UNIQUE
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversation_members (
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_read_at TEXT,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (conversation_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'post', 'profile')),
      body TEXT NOT NULL DEFAULT '',
      reference_id TEXT,
      created_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS feed_events (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      post_id TEXT REFERENCES posts(id) ON DELETE SET NULL,
      session_id TEXT,
      watch_seconds REAL,
      client_version TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      PRIMARY KEY (user_id, key)
    );

    CREATE INDEX IF NOT EXISTS idx_posts_feed ON posts(status, moderation_state, published_at DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_author ON posts(author_id, published_at DESC);
    CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_events_post_time ON feed_events(post_id, created_at DESC);
  `);

  const migration = get(db, 'SELECT version FROM schema_migrations WHERE version = 1');
  if (!migration) run(db, 'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [1, now()]);
}

function seedDatabase(db) {
  const existing = get(db, 'SELECT id FROM users LIMIT 1');
  if (existing) return;

  const createdAt = now();
  const demoId = '00000000-0000-4000-8000-000000000001';
  const leilaId = '00000000-0000-4000-8000-000000000002';
  const kaiId = '00000000-0000-4000-8000-000000000003';
  const niaId = '00000000-0000-4000-8000-000000000004';
  const password = hashPassword('demo-password');
  const users = [
    [demoId, 'demo@hitime.app', password, 'amaramiles', 'Amara Miles', 'Making room for the moments that matter.', '', 'public', 'user', 'active'],
    [leilaId, 'leila@hitime.app', password, 'leilao', 'Leila Okafor', 'Soft mornings and slow beginnings.', '', 'public', 'creator', 'active'],
    [kaiId, 'kai@hitime.app', password, 'kaimensah', 'Kai Mensah', 'Watching closely.', '', 'public', 'creator', 'active'],
    [niaId, 'nia@hitime.app', password, 'niarowe', 'Nia Rowe', 'Finding the long way home.', '', 'public', 'creator', 'active'],
  ];
  const insertUser = db.prepare(`INSERT INTO users
    (id, email, password_hash, username, display_name, bio, avatar_url, visibility, role, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const user of users) insertUser.run(...user, createdAt, createdAt);

  run(db, 'INSERT INTO follows (follower_id, followed_id, created_at) VALUES (?, ?, ?)', [demoId, leilaId, createdAt]);
  run(db, 'INSERT INTO follows (follower_id, followed_id, created_at) VALUES (?, ?, ?)', [demoId, kaiId, createdAt]);

  const posts = [
    ['00000000-0000-4000-8000-000000000101', leilaId, 'Soft mornings, strong coffee, and a little room to begin again.', ['#slowmornings', '#lagoslife']],
    ['00000000-0000-4000-8000-000000000102', kaiId, 'There is a whole world in the details we usually walk past.', ['#streetstories', '#watchclosely']],
    ['00000000-0000-4000-8000-000000000103', niaId, 'A reminder to take the long way home once in a while.', ['#weekendritual', '#findyourpace']],
  ];
  const insertPost = db.prepare(`INSERT INTO posts
    (id, author_id, caption, tags_json, visibility, allow_comments, allow_downloads, status, moderation_state, created_at, updated_at, published_at)
    VALUES (?, ?, ?, ?, 'public', 1, 0, 'published', 'approved', ?, ?, ?)`);
  for (const [id, authorId, caption, tags] of posts) insertPost.run(id, authorId, caption, JSON.stringify(tags), createdAt, createdAt, createdAt);

  const commentId = '00000000-0000-4000-8000-000000000201';
  run(db, `INSERT INTO comments
    (id, post_id, author_id, kind, body, status, moderation_state, created_at, updated_at)
    VALUES (?, ?, ?, 'text', ?, 'published', 'approved', ?, ?)`, [commentId, posts[0][0], kaiId, 'This feels like a deep breath. Saving this for tomorrow morning.', createdAt, createdAt]);
}

function createContext(options = {}) {
  const dataDir = options.dataDir || process.env.HI_TIME_DATA_DIR || DEFAULT_DATA_DIR;
  const dbPath = options.dbPath || process.env.HI_TIME_DB || path.join(dataDir, 'hi-time.sqlite');
  const uploadDir = options.uploadDir || path.join(dataDir, 'uploads');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadDir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  initializeDatabase(db);
  seedDatabase(db);
  return { db, dataDir, dbPath, uploadDir, staticRoot: options.staticRoot || ROOT };
}

function publicUser(db, user, viewerId = null) {
  if (!user) return null;
  const followers = get(db, 'SELECT COUNT(*) AS count FROM follows WHERE followed_id = ?', [user.id]).count;
  const following = get(db, 'SELECT COUNT(*) AS count FROM follows WHERE follower_id = ?', [user.id]).count;
  const viewerFollows = viewerId && viewerId !== user.id
    ? Boolean(get(db, 'SELECT 1 AS yes FROM follows WHERE follower_id = ? AND followed_id = ?', [viewerId, user.id]))
    : false;
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    bio: user.bio,
    avatarUrl: user.avatar_url,
    visibility: user.visibility,
    role: user.role,
    followersCount: followers,
    followingCount: following,
    isFollowing: viewerFollows,
    createdAt: user.created_at,
  };
}

function userById(db, id) {
  return get(db, 'SELECT * FROM users WHERE id = ?', [id]);
}

function userByIdentifier(db, identifier) {
  return get(db, 'SELECT * FROM users WHERE id = ? OR username = ?', [identifier, identifier]);
}

function getBlockedIds(db, userId) {
  if (!userId) return new Set();
  const rows = all(db, `SELECT blocked_id AS id FROM blocks WHERE blocker_id = ?
    UNION SELECT blocker_id AS id FROM blocks WHERE blocked_id = ?`, [userId, userId]);
  return new Set(rows.map((row) => row.id));
}

function canViewPost(db, row, viewerId, blockedIds) {
  if (!row || blockedIds.has(row.author_id) || row.status === 'deleted' || row.moderation_state === 'blocked') return false;
  if (row.author_id === viewerId && row.status !== 'published') return row.moderation_state !== 'blocked';
  if (row.status !== 'published' || row.moderation_state !== 'approved') return false;
  if (row.visibility === 'public') return true;
  if (!viewerId) return false;
  if (row.author_id === viewerId) return true;
  if (row.visibility === 'followers') return Boolean(get(db, 'SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?', [viewerId, row.author_id]));
  return false;
}

function mediaJson(asset) {
  if (!asset) return null;
  return {
    id: asset.id,
    kind: asset.kind,
    originalName: asset.original_name,
    mimeType: asset.mime_type,
    sizeBytes: asset.size_bytes,
    durationSeconds: asset.duration_seconds,
    width: asset.width,
    height: asset.height,
    status: asset.status,
    url: asset.storage_key ? `/uploads/${encodeURIComponent(asset.id)}` : null,
    createdAt: asset.created_at,
  };
}

function postJson(db, row, viewerId = null) {
  const author = userById(db, row.author_id);
  const media = row.media_id ? get(db, 'SELECT * FROM media_assets WHERE id = ?', [row.media_id]) : null;
  const liked = viewerId ? Boolean(get(db, 'SELECT 1 FROM post_likes WHERE user_id = ? AND post_id = ?', [viewerId, row.id])) : false;
  const saved = viewerId ? Boolean(get(db, 'SELECT 1 FROM post_saves WHERE user_id = ? AND post_id = ?', [viewerId, row.id])) : false;
  const likes = get(db, 'SELECT COUNT(*) AS count FROM post_likes WHERE post_id = ?', [row.id]).count;
  const comments = get(db, "SELECT COUNT(*) AS count FROM comments WHERE post_id = ? AND status = 'published'", [row.id]).count;
  return {
    id: row.id,
    author: publicUser(db, author, viewerId),
    media: mediaJson(media),
    caption: row.caption,
    tags: safeJson(row.tags_json, []),
    visibility: row.visibility,
    allowComments: Boolean(row.allow_comments),
    allowDownloads: Boolean(row.allow_downloads),
    status: row.status,
    moderationState: row.moderation_state,
    likesCount: likes,
    commentsCount: comments,
    isLiked: liked,
    isSaved: saved,
    createdAt: row.created_at,
    publishedAt: row.published_at,
  };
}

function commentJson(db, row, viewerId = null) {
  const author = userById(db, row.author_id);
  const likes = get(db, 'SELECT COUNT(*) AS count FROM comment_likes WHERE comment_id = ?', [row.id]).count;
  return {
    id: row.id,
    postId: row.post_id,
    parentId: row.parent_id,
    author: publicUser(db, author, viewerId),
    kind: row.kind,
    body: row.body,
    media: row.media_id ? mediaJson(get(db, 'SELECT * FROM media_assets WHERE id = ?', [row.media_id])) : null,
    durationSeconds: row.duration_seconds,
    waveform: safeJson(row.waveform_json, []),
    likesCount: likes,
    isLiked: viewerId ? Boolean(get(db, 'SELECT 1 FROM comment_likes WHERE user_id = ? AND comment_id = ?', [viewerId, row.id])) : false,
    createdAt: row.created_at,
  };
}

function notificationJson(db, row) {
  return {
    id: row.id,
    type: row.type,
    actor: row.actor_id ? publicUser(db, userById(db, row.actor_id)) : null,
    entityId: row.entity_id,
    payload: safeJson(row.payload_json, {}),
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

function issueSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const createdAt = now();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  run(db, `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?)`, [uuid(), userId, sha256(token), expiresAt, createdAt, createdAt]);
  return { token, expiresAt };
}

function userFromRequest(context, req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const tokenHash = sha256(header.slice(7).trim());
  const session = get(context.db, `SELECT s.*, u.status FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`, [tokenHash, now()]);
  if (!session || session.status !== 'active') return null;
  run(context.db, 'UPDATE sessions SET last_seen_at = ? WHERE id = ?', [now(), session.id]);
  return userById(context.db, session.user_id);
}

function requireUser(context, req) {
  const user = userFromRequest(context, req);
  assert(user, 401, 'AUTH_REQUIRED', 'A valid bearer token is required.');
  return user;
}

function requestIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
}

function enforceRateLimit(req) {
  const key = requestIp(req);
  const current = Date.now();
  const bucket = rateBuckets.get(key) || { start: current, count: 0 };
  if (current - bucket.start > RATE_WINDOW_MS) {
    bucket.start = current;
    bucket.count = 0;
  }
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  if (bucket.count > RATE_LIMIT) throw createError(429, 'RATE_LIMITED', 'Too many requests. Try again shortly.');
}

function setHeaders(res, contentType = 'application/json; charset=utf-8') {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PATCH, PUT, DELETE, OPTIONS');
}

function sendJson(res, status, payload) {
  setHeaders(res);
  res.statusCode = status;
  res.end(JSON.stringify(payload));
}

function sendError(res, error, requestId) {
  const status = error.status || 500;
  if (status >= 500) console.error(`[${requestId}]`, error);
  sendJson(res, status, {
    error: {
      code: error.code || 'INTERNAL_ERROR',
      message: status >= 500 ? 'The server could not complete the request.' : error.message,
      requestId,
      details: error.details || {},
    },
  });
}

function readBody(req, maxBytes = MAX_JSON_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.resume();
        reject(createError(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req, MAX_JSON_BYTES);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch (error) {
    throw createError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }
}

async function saveUpload(req, target, maxBytes) {
  const declared = Number(req.headers['content-length'] || 0);
  assert(!declared || declared <= maxBytes, 413, 'UPLOAD_TOO_LARGE', 'The upload is larger than the allowed limit.');
  const data = await readBody(req, maxBytes);
  await fsp.writeFile(target, data, { mode: 0o600 });
  return data.length;
}

function cursorValue(value) {
  if (!value) return null;
  try {
    return Buffer.from(value, 'base64url').toString('utf8');
  } catch (error) {
    return null;
  }
}

function cursorFor(value) {
  return Buffer.from(value || '').toString('base64url');
}

function parseTags(value) {
  if (Array.isArray(value)) return value.map(String).filter(Boolean).slice(0, 20);
  return String(value || '').split(/\s+/).filter(Boolean).map((tag) => tag.startsWith('#') ? tag : `#${tag}`).slice(0, 20);
}

function ensureUserCanAccessConversation(db, conversationId, userId) {
  return Boolean(get(db, `SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?`, [conversationId, userId]));
}

function notification(db, recipientId, actorId, type, entityId, payload = {}, dedupeKey = null) {
  run(db, `INSERT OR IGNORE INTO notifications
    (id, recipient_id, actor_id, type, entity_id, payload_json, created_at, dedupe_key)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [uuid(), recipientId, actorId, type, entityId, jsonString(payload), now(), dedupeKey]);
}

async function handleApi(context, req, res, url) {
  const { db } = context;
  const parts = url.pathname.split('/').filter(Boolean);
  const method = req.method || 'GET';
  const user = userFromRequest(context, req);
  const id = parts[3];

  if (url.pathname === '/api/health' || url.pathname === '/api/v1/health') {
    return sendJson(res, 200, { ok: true, service: 'hi-time-api', version: 'v1', database: 'sqlite', time: now() });
  }
  if (url.pathname === '/api/v1/capabilities') {
    return sendJson(res, 200, {
      version: 'v1',
      features: { auth: true, mediaUploads: true, posts: true, comments: true, voiceComments: true, messaging: true, notifications: true, search: true, live: false },
      note: 'Local backend uses SQLite and filesystem media storage; production adapters are planned in BACKEND_PLAN.md.',
    });
  }
  assert(parts[0] === 'api' && parts[1] === 'v1', 404, 'NOT_FOUND', 'API route not found.');

  if (parts[2] === 'auth' && method === 'POST' && parts[3] === 'register') {
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    const displayName = String(body.displayName || username || 'Hi Time user').trim();
    assert(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 400, 'INVALID_EMAIL', 'Enter a valid email address.');
    assert(/^[a-z0-9_]{3,24}$/.test(username), 400, 'INVALID_USERNAME', 'Username must be 3–24 characters using letters, numbers, or underscores.');
    assert(password.length >= 8, 400, 'WEAK_PASSWORD', 'Password must contain at least 8 characters.');
    assert(!get(db, 'SELECT 1 FROM users WHERE email = ? OR username = ?', [email, username]), 409, 'ACCOUNT_EXISTS', 'That email or username is already in use.');
    const createdAt = now();
    const newUser = { id: uuid(), email, username, displayName, bio: '', avatarUrl: '', visibility: 'public', role: 'user', status: 'active', createdAt };
    run(db, `INSERT INTO users (id, email, password_hash, username, display_name, bio, avatar_url, visibility, role, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, '', '', 'public', 'user', 'active', ?, ?)`, [newUser.id, email, hashPassword(password), username, displayName, createdAt, createdAt]);
    const session = issueSession(db, newUser.id);
    return sendJson(res, 201, { user: publicUser(db, userById(db, newUser.id), newUser.id), ...session });
  }

  if (parts[2] === 'auth' && method === 'POST' && parts[3] === 'login') {
    const body = await readJson(req);
    const identifier = String(body.email || body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    const found = get(db, 'SELECT * FROM users WHERE email = ? OR username = ?', [identifier, identifier]);
    assert(found && verifyPassword(password, found.password_hash), 401, 'INVALID_CREDENTIALS', 'Email/username or password is incorrect.');
    assert(found.status === 'active', 403, 'ACCOUNT_UNAVAILABLE', 'This account is not available.');
    const session = issueSession(db, found.id);
    return sendJson(res, 200, { user: publicUser(db, found, found.id), ...session });
  }

  if (parts[2] === 'auth' && method === 'POST' && parts[3] === 'logout') {
    if (req.headers.authorization?.startsWith('Bearer ')) run(db, 'DELETE FROM sessions WHERE token_hash = ?', [sha256(req.headers.authorization.slice(7).trim())]);
    return sendJson(res, 200, { ok: true });
  }

  if (parts[2] === 'me' && method === 'GET') {
    const current = requireUser(context, req);
    return sendJson(res, 200, { user: publicUser(db, current, current.id) });
  }
  if (parts[2] === 'me' && method === 'PATCH') {
    const current = requireUser(context, req);
    const body = await readJson(req);
    const displayName = body.displayName === undefined ? current.display_name : String(body.displayName).trim().slice(0, 80);
    const bio = body.bio === undefined ? current.bio : String(body.bio).trim().slice(0, 280);
    const avatarUrl = body.avatarUrl === undefined ? current.avatar_url : String(body.avatarUrl).slice(0, 500);
    const visibility = body.visibility === undefined ? current.visibility : String(body.visibility);
    assert(ALLOWED_VISIBILITY.has(visibility), 400, 'INVALID_VISIBILITY', 'Visibility must be public or private.');
    run(db, 'UPDATE users SET display_name = ?, bio = ?, avatar_url = ?, visibility = ?, updated_at = ? WHERE id = ?', [displayName, bio, avatarUrl, visibility, now(), current.id]);
    return sendJson(res, 200, { user: publicUser(db, userById(db, current.id), current.id) });
  }

  if (parts[2] === 'users' && parts.length === 4 && method === 'GET') {
    const found = userByIdentifier(db, parts[3]);
    assert(found, 404, 'USER_NOT_FOUND', 'User not found.');
    return sendJson(res, 200, { user: publicUser(db, found, user?.id || null) });
  }
  if (parts[2] === 'users' && parts.length === 5 && parts[4] === 'follow') {
    const current = requireUser(context, req);
    const target = userByIdentifier(db, parts[3]);
    assert(target, 404, 'USER_NOT_FOUND', 'User not found.');
    assert(target.id !== current.id, 400, 'INVALID_FOLLOW', 'You cannot follow yourself.');
    assert(!get(db, 'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)', [current.id, target.id, target.id, current.id]), 403, 'BLOCKED', 'This follow is unavailable.');
    if (method === 'POST') {
      run(db, 'INSERT OR IGNORE INTO follows (follower_id, followed_id, created_at) VALUES (?, ?, ?)', [current.id, target.id, now()]);
      notification(db, target.id, current.id, 'followed', current.id, { username: current.username }, `follow:${current.id}:${target.id}`);
      return sendJson(res, 200, { following: true });
    }
    if (method === 'DELETE') {
      run(db, 'DELETE FROM follows WHERE follower_id = ? AND followed_id = ?', [current.id, target.id]);
      return sendJson(res, 200, { following: false });
    }
  }
  if (parts[2] === 'users' && parts.length === 5 && parts[4] === 'block') {
    const current = requireUser(context, req);
    const target = userByIdentifier(db, parts[3]);
    assert(target && target.id !== current.id, 404, 'USER_NOT_FOUND', 'User not found.');
    if (method === 'POST') {
      run(db, 'INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)', [current.id, target.id, now()]);
      run(db, 'DELETE FROM follows WHERE (follower_id = ? AND followed_id = ?) OR (follower_id = ? AND followed_id = ?)', [current.id, target.id, target.id, current.id]);
      return sendJson(res, 200, { blocked: true });
    }
    if (method === 'DELETE') {
      run(db, 'DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', [current.id, target.id]);
      return sendJson(res, 200, { blocked: false });
    }
  }

  if (parts[2] === 'media' && method === 'POST' && parts.length === 4 && parts[3] === 'upload-sessions') {
    const current = requireUser(context, req);
    const body = await readJson(req);
    const kind = String(body.kind || 'video');
    const mimeType = String(body.mimeType || 'application/octet-stream').slice(0, 120);
    const originalName = String(body.filename || 'upload').slice(0, 180);
    const size = Number(body.size || 0);
    assert(ALLOWED_MEDIA_KINDS.has(kind), 400, 'INVALID_MEDIA_KIND', 'Unsupported media kind.');
    assert(!size || size <= MAX_UPLOAD_BYTES, 413, 'UPLOAD_TOO_LARGE', 'The upload is larger than 100 MB.');
    const assetId = uuid();
    const createdAt = now();
    run(db, `INSERT INTO media_assets (id, owner_id, kind, original_name, mime_type, size_bytes, duration_seconds, width, height, status, moderation_state, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'created', 'pending', ?, ?)`, [assetId, current.id, kind, originalName, mimeType, size, Number(body.durationSeconds) || null, Number(body.width) || null, Number(body.height) || null, createdAt, createdAt]);
    return sendJson(res, 201, { uploadId: assetId, uploadUrl: `/api/v1/media/${assetId}/upload`, completeUrl: `/api/v1/media/${assetId}/complete`, statusUrl: `/api/v1/media/${assetId}/status`, expiresAt: new Date(Date.now() + 3600000).toISOString() });
  }
  if (parts[2] === 'media' && parts.length === 5 && parts[4] === 'upload' && method === 'PUT') {
    const current = requireUser(context, req);
    const asset = get(db, 'SELECT * FROM media_assets WHERE id = ? AND owner_id = ?', [parts[3], current.id]);
    assert(asset, 404, 'MEDIA_NOT_FOUND', 'Upload session not found.');
    const target = path.join(context.uploadDir, asset.id);
    const size = await saveUpload(req, target, MAX_UPLOAD_BYTES);
    run(db, "UPDATE media_assets SET size_bytes = ?, storage_key = ?, status = 'ready', moderation_state = 'approved', updated_at = ? WHERE id = ?", [size, path.relative(context.dataDir, target), now(), asset.id]);
    return sendJson(res, 200, { media: mediaJson(get(db, 'SELECT * FROM media_assets WHERE id = ?', [asset.id])) });
  }
  if (parts[2] === 'media' && parts.length === 5 && parts[4] === 'complete' && method === 'POST') {
    const current = requireUser(context, req);
    const asset = get(db, 'SELECT * FROM media_assets WHERE id = ? AND owner_id = ?', [parts[3], current.id]);
    assert(asset, 404, 'MEDIA_NOT_FOUND', 'Upload session not found.');
    const body = await readJson(req);
    run(db, `UPDATE media_assets SET duration_seconds = COALESCE(?, duration_seconds), width = COALESCE(?, width), height = COALESCE(?, height), updated_at = ? WHERE id = ?`, [Number(body.durationSeconds) || null, Number(body.width) || null, Number(body.height) || null, now(), asset.id]);
    return sendJson(res, 200, { media: mediaJson(get(db, 'SELECT * FROM media_assets WHERE id = ?', [asset.id])) });
  }
  if (parts[2] === 'media' && parts.length === 5 && parts[4] === 'status' && method === 'GET') {
    const current = requireUser(context, req);
    const asset = get(db, 'SELECT * FROM media_assets WHERE id = ? AND owner_id = ?', [parts[3], current.id]);
    assert(asset, 404, 'MEDIA_NOT_FOUND', 'Media asset not found.');
    return sendJson(res, 200, { media: mediaJson(asset) });
  }

  if (parts[2] === 'feed' && method === 'GET') {
    const feedType = parts[3] === 'following' ? 'following' : 'for-you';
    const current = feedType === 'following' ? requireUser(context, req) : userFromRequest(context, req);
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 10), 1), 50);
    const cursor = cursorValue(url.searchParams.get('cursor'));
    const blocked = getBlockedIds(db, current?.id);
    const followClause = feedType === 'following' && current ? 'AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = p.author_id)' : '';
    const params = [];
    if (feedType === 'following' && current) params.push(current.id);
    let sql = `SELECT p.* FROM posts p WHERE p.status = 'published' AND p.moderation_state = 'approved' ${followClause}`;
    if (cursor) { sql += ' AND p.published_at < ?'; params.push(cursor); }
    sql += ' ORDER BY p.published_at DESC LIMIT ?';
    params.push(limit + blocked.size + 5);
    const rows = all(db, sql, params).filter((row) => canViewPost(db, row, current?.id, blocked)).slice(0, limit);
    const nextCursor = rows.length === limit ? cursorFor(rows[rows.length - 1].published_at) : null;
    return sendJson(res, 200, { items: rows.map((row) => postJson(db, row, current?.id)), nextCursor, feed: feedType });
  }

  if (parts[2] === 'posts' && parts.length === 3 && method === 'POST') {
    const current = requireUser(context, req);
    const body = await readJson(req);
    const mediaId = body.mediaId ? String(body.mediaId) : null;
    if (mediaId) {
      const asset = get(db, "SELECT * FROM media_assets WHERE id = ? AND owner_id = ? AND status = 'ready'", [mediaId, current.id]);
      assert(asset, 400, 'MEDIA_NOT_READY', 'Upload and process the media before publishing.');
    }
    const caption = String(body.caption || '').trim().slice(0, 150);
    const tags = parseTags(body.tags);
    const visibility = String(body.visibility || 'public');
    assert(ALLOWED_VISIBILITY.has(visibility), 400, 'INVALID_VISIBILITY', 'Visibility must be public, followers, or private.');
    const postId = uuid();
    const createdAt = now();
    run(db, `INSERT INTO posts (id, author_id, media_id, caption, tags_json, visibility, allow_comments, allow_downloads, status, moderation_state, created_at, updated_at, published_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'published', 'approved', ?, ?, ?)`, [postId, current.id, mediaId, caption, JSON.stringify(tags), visibility, body.allowComments === false ? 0 : 1, body.allowDownloads === true ? 1 : 0, createdAt, createdAt, createdAt]);
    return sendJson(res, 201, { post: postJson(db, get(db, 'SELECT * FROM posts WHERE id = ?', [postId]), current.id) });
  }
  if (parts[2] === 'posts' && parts.length === 4 && method === 'GET') {
    const current = userFromRequest(context, req);
    const row = get(db, 'SELECT * FROM posts WHERE id = ?', [id]);
    assert(row && canViewPost(db, row, current?.id, getBlockedIds(db, current?.id)), 404, 'POST_NOT_FOUND', 'Post not found.');
    return sendJson(res, 200, { post: postJson(db, row, current?.id) });
  }
  if (parts[2] === 'posts' && parts.length === 4 && method === 'DELETE') {
    const current = requireUser(context, req);
    const row = get(db, 'SELECT * FROM posts WHERE id = ? AND author_id = ?', [id, current.id]);
    assert(row, 404, 'POST_NOT_FOUND', 'Post not found.');
    run(db, "UPDATE posts SET status = 'deleted', updated_at = ? WHERE id = ?", [now(), id]);
    return sendJson(res, 200, { deleted: true });
  }
  if (parts[2] === 'posts' && parts.length === 5 && (parts[4] === 'like' || parts[4] === 'save')) {
    const current = requireUser(context, req);
    const row = get(db, 'SELECT * FROM posts WHERE id = ?', [id]);
    assert(row && canViewPost(db, row, current.id, getBlockedIds(db, current.id)), 404, 'POST_NOT_FOUND', 'Post not found.');
    const table = parts[4] === 'like' ? 'post_likes' : 'post_saves';
    if (method === 'POST') {
      run(db, `INSERT OR IGNORE INTO ${table} (user_id, post_id, created_at) VALUES (?, ?, ?)`, [current.id, id, now()]);
      if (parts[4] === 'like' && row.author_id !== current.id) notification(db, row.author_id, current.id, 'post_liked', id, {}, `like:${current.id}:${id}`);
      return sendJson(res, 200, { [parts[4] === 'like' ? 'liked' : 'saved']: true });
    }
    if (method === 'DELETE') {
      run(db, `DELETE FROM ${table} WHERE user_id = ? AND post_id = ?`, [current.id, id]);
      return sendJson(res, 200, { [parts[4] === 'like' ? 'liked' : 'saved']: false });
    }
  }

  if (parts[2] === 'posts' && parts.length === 5 && parts[4] === 'comments' && method === 'GET') {
    const current = userFromRequest(context, req);
    const post = get(db, 'SELECT * FROM posts WHERE id = ?', [id]);
    assert(post && canViewPost(db, post, current?.id, getBlockedIds(db, current?.id)), 404, 'POST_NOT_FOUND', 'Post not found.');
    const rows = all(db, "SELECT * FROM comments WHERE post_id = ? AND status = 'published' AND moderation_state = 'approved' ORDER BY created_at ASC LIMIT 100", [id]);
    return sendJson(res, 200, { items: rows.map((row) => commentJson(db, row, current?.id)) });
  }
  if (parts[2] === 'posts' && parts.length === 5 && parts[4] === 'comments' && method === 'POST') {
    const current = requireUser(context, req);
    const post = get(db, 'SELECT * FROM posts WHERE id = ?', [id]);
    assert(post && canViewPost(db, post, current.id, getBlockedIds(db, current.id)), 404, 'POST_NOT_FOUND', 'Post not found.');
    assert(post.allow_comments, 403, 'COMMENTS_DISABLED', 'Comments are disabled for this post.');
    const body = await readJson(req);
    const kind = body.kind === 'voice' ? 'voice' : 'text';
    const text = String(body.body || '').trim().slice(0, 1000);
    const mediaId = body.mediaId ? String(body.mediaId) : null;
    assert(kind === 'voice' ? mediaId && !text : !mediaId && text.length > 0, 400, 'COMMENT_CONTENT_REQUIRED', 'A text body or voice media asset is required.');
    if (mediaId) assert(get(db, "SELECT 1 FROM media_assets WHERE id = ? AND owner_id = ? AND kind IN ('voice', 'audio') AND status = 'ready'", [mediaId, current.id]), 400, 'MEDIA_NOT_READY', 'Voice media is not ready.');
    let parentId = body.parentId ? String(body.parentId) : null;
    if (parentId) {
      const parent = get(db, "SELECT id FROM comments WHERE id = ? AND post_id = ? AND status = 'published'", [parentId, id]);
      assert(parent, 400, 'INVALID_PARENT_COMMENT', 'Parent comment was not found on this post.');
    }
    const commentId = uuid();
    const createdAt = now();
    run(db, `INSERT INTO comments (id, post_id, author_id, parent_id, kind, body, media_id, duration_seconds, waveform_json, status, moderation_state, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 'approved', ?, ?)`, [commentId, id, current.id, parentId, kind, text, mediaId, Number(body.durationSeconds) || null, JSON.stringify(Array.isArray(body.waveform) ? body.waveform.slice(0, 200) : []), createdAt, createdAt]);
    if (post.author_id !== current.id) notification(db, post.author_id, current.id, kind === 'voice' ? 'voice_comment_created' : 'comment_created', id, { commentId }, `comment:${commentId}`);
    return sendJson(res, 201, { comment: commentJson(db, get(db, 'SELECT * FROM comments WHERE id = ?', [commentId]), current.id) });
  }
  if (parts[2] === 'comments' && parts.length === 4 && method === 'DELETE') {
    const current = requireUser(context, req);
    const comment = get(db, 'SELECT * FROM comments WHERE id = ? AND author_id = ?', [id, current.id]);
    assert(comment, 404, 'COMMENT_NOT_FOUND', 'Comment not found.');
    run(db, "UPDATE comments SET status = 'deleted', body = '', updated_at = ? WHERE id = ?", [now(), id]);
    return sendJson(res, 200, { deleted: true });
  }
  if (parts[2] === 'comments' && parts.length === 5 && parts[4] === 'like') {
    const current = requireUser(context, req);
    assert(get(db, 'SELECT 1 FROM comments WHERE id = ?', [id]), 404, 'COMMENT_NOT_FOUND', 'Comment not found.');
    if (method === 'POST') {
      run(db, 'INSERT OR IGNORE INTO comment_likes (user_id, comment_id, created_at) VALUES (?, ?, ?)', [current.id, id, now()]);
      return sendJson(res, 200, { liked: true });
    }
    if (method === 'DELETE') {
      run(db, 'DELETE FROM comment_likes WHERE user_id = ? AND comment_id = ?', [current.id, id]);
      return sendJson(res, 200, { liked: false });
    }
  }

  if (parts[2] === 'notifications' && method === 'GET') {
    const current = requireUser(context, req);
    const rows = all(db, 'SELECT * FROM notifications WHERE recipient_id = ? ORDER BY created_at DESC LIMIT 100', [current.id]);
    return sendJson(res, 200, { items: rows.map((row) => notificationJson(db, row)), unreadCount: rows.filter((row) => !row.read_at).length });
  }
  if (parts[2] === 'notifications' && parts[3] === 'read-all' && method === 'POST') {
    const current = requireUser(context, req);
    run(db, 'UPDATE notifications SET read_at = ? WHERE recipient_id = ? AND read_at IS NULL', [now(), current.id]);
    return sendJson(res, 200, { ok: true });
  }
  if (parts[2] === 'notifications' && parts.length === 4 && method === 'POST') {
    const current = requireUser(context, req);
    run(db, 'UPDATE notifications SET read_at = ? WHERE id = ? AND recipient_id = ?', [now(), id, current.id]);
    return sendJson(res, 200, { ok: true });
  }

  if (parts[2] === 'conversations' && parts.length === 3 && method === 'GET') {
    const current = requireUser(context, req);
    const rows = all(db, `SELECT c.* FROM conversations c JOIN conversation_members cm ON cm.conversation_id = c.id
      WHERE cm.user_id = ? ORDER BY c.updated_at DESC`, [current.id]);
    return sendJson(res, 200, { items: rows.map((row) => ({ id: row.id, createdAt: row.created_at, updatedAt: row.updated_at })) });
  }
  if (parts[2] === 'conversations' && parts.length === 3 && method === 'POST') {
    const current = requireUser(context, req);
    const body = await readJson(req);
    const target = userByIdentifier(db, String(body.userId || ''));
    assert(target && target.id !== current.id, 400, 'INVALID_RECIPIENT', 'A valid recipient is required.');
    assert(!get(db, 'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)', [current.id, target.id, target.id, current.id]), 403, 'BLOCKED', 'Messaging with this user is unavailable.');
    const conversationId = uuid();
    const createdAt = now();
    run(db, 'INSERT INTO conversations (id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?)', [conversationId, current.id, createdAt, createdAt]);
    run(db, 'INSERT INTO conversation_members (conversation_id, user_id, joined_at) VALUES (?, ?, ?)', [conversationId, current.id, createdAt]);
    run(db, 'INSERT INTO conversation_members (conversation_id, user_id, joined_at) VALUES (?, ?, ?)', [conversationId, target.id, createdAt]);
    return sendJson(res, 201, { conversation: { id: conversationId, createdAt, updatedAt: createdAt } });
  }
  if (parts[2] === 'conversations' && parts.length === 4 && parts[4] === undefined && method === 'GET') {
    const current = requireUser(context, req);
    assert(ensureUserCanAccessConversation(db, id, current.id), 403, 'FORBIDDEN', 'You are not a member of this conversation.');
    const rows = all(db, 'SELECT * FROM messages WHERE conversation_id = ? AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 200', [id]);
    return sendJson(res, 200, { items: rows.map((row) => ({ id: row.id, senderId: row.sender_id, kind: row.kind, body: row.body, referenceId: row.reference_id, createdAt: row.created_at })) });
  }
  if (parts[2] === 'conversations' && parts.length === 5 && parts[4] === 'messages' && method === 'POST') {
    const current = requireUser(context, req);
    const conversationId = parts[3];
    assert(ensureUserCanAccessConversation(db, conversationId, current.id), 403, 'FORBIDDEN', 'You are not a member of this conversation.');
    const otherMembers = all(db, 'SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ?', [conversationId, current.id]);
    assert(!otherMembers.some((member) => get(db, 'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)', [current.id, member.user_id, member.user_id, current.id])), 403, 'BLOCKED', 'Messaging with this user is unavailable.');
    const body = await readJson(req);
    const kind = ['text', 'post', 'profile'].includes(body.kind) ? body.kind : 'text';
    const text = String(body.body || '').trim().slice(0, 4000);
    assert(text || body.referenceId, 400, 'MESSAGE_CONTENT_REQUIRED', 'Message content is required.');
    const messageId = uuid();
    const createdAt = now();
    run(db, 'INSERT INTO messages (id, conversation_id, sender_id, kind, body, reference_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [messageId, conversationId, current.id, kind, text, body.referenceId || null, createdAt]);
    run(db, 'UPDATE conversations SET updated_at = ? WHERE id = ?', [createdAt, conversationId]);
    const members = all(db, 'SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ?', [conversationId, current.id]);
    for (const member of members) notification(db, member.user_id, current.id, 'message_created', conversationId, { messageId }, `message:${messageId}`);
    return sendJson(res, 201, { message: { id: messageId, senderId: current.id, kind, body: text, referenceId: body.referenceId || null, createdAt } });
  }

  if (parts[2] === 'search' && method === 'GET') {
    const current = userFromRequest(context, req);
    const blockedIds = getBlockedIds(db, current?.id);
    const query = String(url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 80);
    assert(query.length >= 2, 400, 'SEARCH_QUERY_REQUIRED', 'Search query must contain at least 2 characters.');
    const like = `%${query}%`;
    const users = all(db, 'SELECT * FROM users WHERE status = \'active\' AND (username LIKE ? OR display_name LIKE ?) LIMIT 20', [like, like])
      .filter((item) => !blockedIds.has(item.id))
      .map((item) => publicUser(db, item, current?.id));
    const posts = all(db, "SELECT * FROM posts WHERE status = 'published' AND moderation_state = 'approved' AND (caption LIKE ? OR tags_json LIKE ?) ORDER BY published_at DESC LIMIT 50", [like, like])
      .filter((row) => canViewPost(db, row, current?.id, blockedIds))
      .slice(0, 20)
      .map((row) => postJson(db, row, current?.id));
    return sendJson(res, 200, { users, posts, hashtags: posts.flatMap((post) => post.tags).filter((tag) => tag.toLowerCase().includes(query)).slice(0, 20) });
  }
  if (parts[2] === 'trending' && method === 'GET') {
    const current = userFromRequest(context, req);
    const blockedIds = getBlockedIds(db, current?.id);
    const rows = all(db, "SELECT * FROM posts WHERE status = 'published' AND moderation_state = 'approved'")
      .filter((row) => canViewPost(db, row, current?.id, blockedIds));
    const counts = new Map();
    for (const row of rows) for (const tag of safeJson(row.tags_json, [])) counts.set(tag, (counts.get(tag) || 0) + 1);
    const items = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([tag, count]) => ({ tag, postCount: count }));
    return sendJson(res, 200, { items });
  }

  if (parts[2] === 'reports' && method === 'POST') {
    const current = requireUser(context, req);
    const body = await readJson(req);
    const targetType = String(body.targetType || '').slice(0, 40);
    const targetId = String(body.targetId || '').slice(0, 100);
    const reason = String(body.reason || '').slice(0, 80);
    assert(targetType && targetId && reason, 400, 'REPORT_REQUIRED', 'Target and reason are required.');
    const reportId = uuid();
    run(db, 'INSERT INTO reports (id, reporter_id, target_type, target_id, reason, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [reportId, current.id, targetType, targetId, reason, String(body.details || '').slice(0, 1000), now()]);
    return sendJson(res, 201, { reportId, status: 'open' });
  }
  if (parts[2] === 'events' && method === 'POST') {
    const current = requireUser(context, req);
    const body = await readJson(req);
    const events = Array.isArray(body.events) ? body.events : [body];
    assert(events.length <= 100, 400, 'TOO_MANY_EVENTS', 'Send no more than 100 events per request.');
    for (const event of events) run(db, `INSERT INTO feed_events (id, user_id, event_type, post_id, session_id, watch_seconds, client_version, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [uuid(), current.id, String(event.type || event.eventType || 'unknown').slice(0, 80), event.postId || null, event.sessionId || null, Number(event.watchSeconds) || null, String(event.clientVersion || '').slice(0, 40), now()]);
    return sendJson(res, 202, { accepted: events.length });
  }

  throw createError(404, 'NOT_FOUND', 'API route not found.');
}

async function serveStatic(context, req, res, url) {
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch (error) {
    throw createError(400, 'INVALID_PATH', 'Invalid URL path.');
  }
  if (pathname === '/') pathname = '/index.html';
  const candidate = path.resolve(context.staticRoot, `.${pathname}`);
  assert(candidate === context.staticRoot || candidate.startsWith(`${context.staticRoot}${path.sep}`), 403, 'FORBIDDEN', 'Path is not allowed.');
  let filePath = candidate;
  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch (error) {
    throw createError(404, 'NOT_FOUND', 'File not found.');
  }
  if (!stat.isFile()) throw createError(404, 'NOT_FOUND', 'File not found.');
  const contentType = MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  setHeaders(res, contentType);
  res.setHeader('Cache-Control', 'no-cache');
  res.statusCode = 200;
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath).pipe(res);
}

async function serveUpload(context, req, res, assetId) {
  const asset = get(context.db, 'SELECT * FROM media_assets WHERE id = ? AND status <> \'deleted\'', [assetId]);
  assert(asset?.storage_key, 404, 'MEDIA_NOT_FOUND', 'Media file not found.');
  const filePath = path.resolve(context.dataDir, asset.storage_key);
  assert(filePath.startsWith(`${path.resolve(context.dataDir)}${path.sep}`), 403, 'FORBIDDEN', 'Media path is not allowed.');
  const stat = await fsp.stat(filePath);
  setHeaders(res, asset.mime_type || 'application/octet-stream');
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.statusCode = 200;
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath).pipe(res);
}

function createServer(options = {}) {
  const context = createContext(options);
  const server = http.createServer(async (req, res) => {
    const requestId = req.headers['x-request-id'] || uuid();
    res.setHeader('X-Request-Id', requestId);
    try {
      if (req.method === 'OPTIONS') {
        setHeaders(res);
        res.statusCode = 204;
        return res.end();
      }
      enforceRateLimit(req);
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) {
        return await handleApi(context, req, res, url);
      }
      if (url.pathname.startsWith('/uploads/')) {
        return await serveUpload(context, req, res, decodeURIComponent(url.pathname.slice('/uploads/'.length)));
      }
      if (!['GET', 'HEAD'].includes(req.method || 'GET')) throw createError(405, 'METHOD_NOT_ALLOWED', 'This method is not allowed.');
      return await serveStatic(context, req, res, url);
    } catch (error) {
      if (!res.headersSent) sendError(res, error, requestId);
      else res.destroy();
    }
  });
  server.context = context;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || '0.0.0.0';
  const server = createServer();
  server.listen(port, host, () => {
    console.log(`Hi Time API and app listening on http://${host}:${port}`);
    console.log(`Demo login: demo@hitime.app / demo-password`);
    console.log(`Health: http://localhost:${port}/api/health`);
  });
  const shutdown = () => server.close(() => server.context.db.close());
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { createServer, createContext, hashPassword, verifyPassword };
