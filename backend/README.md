# Hi Time development backend

This folder contains the first active backend for Hi Time. It is intentionally dependency-free and runs on Node 22+ with the built-in `node:sqlite` driver so the app can be started immediately in local development.

It serves both:

- The existing prototype from the repository root.
- The versioned API under `/api/v1`.

The local adapter is designed to be replaced by PostgreSQL/Supabase, managed object storage, a video provider, and a queue worker for production. The contracts and module boundaries follow `BACKEND_PLAN.md`.

## Start

From the repository root:

```bash
npm start
```

Or during development:

```bash
npm run dev
```

The default server binds to `0.0.0.0:4173` and creates its SQLite database and uploads directory under `backend/data/`. Those runtime files are ignored by Git.

Health check:

```bash
curl http://localhost:4173/api/health
```

The OpenAPI contract is available at `backend/openapi.yaml` and is also served locally at `http://localhost:4173/backend/openapi.yaml`. Run the automated backend checks with:

```bash
npm test
npm run check
```

The seeded local account is:

```text
Email: demo@hitime.app
Password: demo-password
```

Use that account only for local development. Production must use a managed identity provider and real secret configuration.

## Implemented API areas

- `POST /api/v1/auth/register`
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/logout`
- `GET/PATCH /api/v1/me`
- Profile lookup, follow/unfollow, block/unblock
- `GET /api/v1/feed/for-you`
- `GET /api/v1/feed/following`
- Media upload sessions, binary upload, completion, and status
- Create, read, delete, like, and save posts
- List/create text or voice comments, comment likes, and comment deletion
- Notifications and mark-read operations
- Conversations and messages
- Search and trending tags
- Reports and feed event ingestion
- `/api/v1/capabilities` for client feature discovery

## Upload flow

1. Authenticate and request `POST /api/v1/media/upload-sessions` with `kind`, `filename`, `mimeType`, and optional metadata.
2. Upload bytes with `PUT` to the returned `uploadUrl`.
3. Call the returned `completeUrl` with final dimensions/duration if available.
4. Create a post or voice comment using the returned `mediaId`.

The local backend marks an upload ready after it is written to disk. Production must insert virus scanning, media validation, transcoding, moderation, CDN publishing, signed URLs, and asynchronous retryable jobs before marking it ready.

## Example

```bash
TOKEN=$(curl -s http://localhost:4173/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"demo@hitime.app","password":"demo-password"}' | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).token))")

curl http://localhost:4173/api/v1/me \
  -H "authorization: Bearer $TOKEN"

curl 'http://localhost:4173/api/v1/feed/for-you?limit=10' \
  -H "authorization: Bearer $TOKEN"
```

## Production boundary

This local server is an active development backend, not a production deployment. Before public release, replace or extend the local adapters with:

- PostgreSQL/Supabase and row-level security.
- A managed auth provider with Apple/Google mobile sign-in.
- Private object storage and short-lived signed URLs.
- Video/audio transcoding, CDN delivery, and moderation workers.
- Redis/queue infrastructure and scheduled jobs.
- APNs/FCM push delivery.
- Centralized logs, metrics, backups, alerts, and restore drills.
- Automated migrations, security scanning, load tests, and incident runbooks.
