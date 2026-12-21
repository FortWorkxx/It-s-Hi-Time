# Hi Time Backend Plan

**Status:** Active local backend implemented; production hardening and managed-service migration remain
**Scope:** Android, iOS, and the existing web prototype
**Product:** Hi Time — short-form video, social discovery, messaging, and voice-note comments

This document turns the current Hi Time product brief and prototype flows into a backend blueprint. A dependency-free local backend now runs on Node 22+ with built-in SQLite and filesystem uploads, serves the prototype, and exposes the initial `/api/v1` contracts. Production should move the same module boundaries to PostgreSQL/Supabase, private object storage, managed media processing, queues, and push providers. The first production backend should remain a secure modular monolith with asynchronous workers; individual services can be split out only when scale or team ownership requires it.

### Current implementation

- `backend/server.js` serves the app and API on one origin.
- Authentication, sessions, profiles, follows, blocks, feeds, uploads, posts, likes, saves, comments, voice-comment media, notifications, conversations, search, reports, and feed events are available in local development.
- `backend/openapi.yaml` documents the initial API surface.
- `backend/server.test.js` covers the core auth, upload, post, feed, comment, and search flow.
- `backend/data/` is runtime state and is intentionally ignored by Git.

---

## 1. Product outcome

Hi Time needs a backend that can reliably support:

- Account creation, login, sessions, profile management, and account deletion.
- A For You feed and a Following feed.
- Camera recording, gallery upload, media processing, captions, hashtags, music metadata, covers, privacy, and publishing.
- Video playback through CDN-delivered adaptive media.
- Text comments and the signature voice-note comments feature.
- Likes, replies, follows, saves, shares, mentions, blocks, restrictions, and reports.
- Direct messages and activity notifications.
- Discover search, trending content, recommended creators, and hashtags.
- Creator analytics.
- Moderation, safety operations, auditability, and abuse prevention.
- Push notifications for Android and iOS.
- A future live-streaming system without forcing live infrastructure into the MVP.

The backend must preserve Hi Time's own brand and product identity. It may use familiar short-video interaction patterns, but it must not copy another platform's proprietary implementation, branding, or content.

---

## 2. Recommended starting architecture

### 2.1 Baseline stack

| Area | Recommended starting choice | Reason |
| --- | --- | --- |
| API | TypeScript modular monolith using Fastify or NestJS | Fast delivery, shared types, clear module boundaries, good mobile support |
| Database | PostgreSQL, managed through Supabase or another managed provider | Relational social graph, transactions, search metadata, and mature tooling |
| Authentication | Supabase Auth or an equivalent OIDC provider | Password, email, Apple, Google, refresh tokens, and account lifecycle support |
| Realtime | Supabase Realtime initially, with WebSocket gateway abstraction | Comments, messaging, presence, and notification updates without premature infrastructure |
| Object storage | S3-compatible private buckets | Large media should bypass the API through signed upload URLs |
| Video delivery | Managed video pipeline such as Mux, Cloudflare Stream, or AWS MediaConvert plus CDN | Transcoding, thumbnails, HLS/DASH, and playback reliability are specialized concerns |
| Background jobs | Redis-backed queue such as BullMQ, or the selected cloud provider's queue | Media processing, moderation, notifications, cleanup, and analytics must be asynchronous |
| Push | Firebase Cloud Messaging for Android and APNs for iOS, behind one notification module | Native delivery and token management |
| Search | PostgreSQL full-text/trigram search for MVP; OpenSearch/Algolia later | Avoid a second search system until product usage justifies it |
| Analytics | Product events in a separate append-only event table, exported to an analytics warehouse later | Keeps product analytics separate from transactional tables |
| Deployment | Managed HTTPS platform with separate staging and production environments | Secure camera uploads, repeatable releases, and simpler operations |

### 2.2 Deployment shape

Start with these deployable units:

1. **API** — authenticated REST API, webhooks, signed-upload endpoints, and health checks.
2. **Worker** — queue consumers for media, moderation, notifications, analytics, and cleanup.
3. **Scheduler** — scheduled jobs for feed refreshes, trends, retention, and digests.
4. **PostgreSQL** — primary relational data store with migrations and backups.
5. **Redis** — rate limits, short-lived caches, job queues, and presence where needed.
6. **Object storage/CDN** — original uploads, processed video renditions, thumbnails, voice notes, and profile images.
7. **Monitoring** — structured logs, error tracking, metrics, traces, and alerting.

Keep the API and worker in one repository initially, but give each domain its own module, tests, migrations, and service interface. This allows later extraction of media, messaging, or recommendations without redesigning the product contracts.

### 2.3 Request flow for a video post

1. The authenticated mobile client asks the API for an upload session.
2. The API validates the user, file category, quota, and requested privacy mode.
3. The API returns a short-lived signed upload URL and an upload ID.
4. The client uploads directly to private object storage or the managed video provider.
5. The client tells the API that upload is complete; the API verifies the object and creates a `media_asset` in `processing` state.
6. A media job validates, scans, transcodes, creates thumbnails, extracts metadata, and produces playback renditions.
7. A moderation job evaluates the media, caption, hashtags, and audio metadata.
8. The post becomes `published` only when required processing and safety checks pass.
9. The feed index, creator profile, notifications, analytics, and search index receive asynchronous events.
10. Clients receive a realtime status update or poll the post status with a retry-safe request.

The API must never receive large video bytes directly in the normal request path.

---

## 3. Backend repository shape

When implementation begins, use a structure similar to:

```text
apps/
  api/
    src/modules/
      auth/
      users/
      media/
      posts/
      feed/
      comments/
      social/
      messaging/
      notifications/
      search/
      moderation/
      analytics/
      live/
  worker/
  scheduler/
packages/
  contracts/       # OpenAPI schemas, DTOs, event names, shared validation
  db/              # migrations, seed data, query helpers, RLS policies
  config/          # typed environment configuration; no secrets committed
  observability/
infra/
  staging/
  production/
docs/
  api/
  runbooks/
```

The existing HTML/CSS/JavaScript prototype should remain usable in **fixture mode**. Introduce an API adapter rather than coupling the current `app.js` directly to database details:

- `MockApiClient` keeps the prototype demo and offline development working.
- `HttpApiClient` calls the production API.
- A feature flag selects the adapter by environment.
- No service credentials, storage secrets, or admin keys are ever shipped to the client.

---

## 4. Domain modules

### 4.1 Identity and accounts

Responsibilities:

- Registration, login, logout, refresh, password reset, email verification, and social sign-in.
- Apple and Google sign-in for mobile; email/password as the baseline.
- Optional phone verification after abuse and account-recovery requirements are defined.
- Device/session list, revoke-one-session, revoke-all-sessions, and suspicious-login events.
- Account states: `active`, `pending_verification`, `restricted`, `suspended`, `deleted`.
- Roles: `user`, `creator`, `moderator`, `admin`, and `service`.
- Age gate and date-of-birth policy before public launch.
- Account export and permanent deletion workflows.

Use the auth provider's user ID as the stable identity key. Application profile data belongs in the application database, not in client-controlled JWT claims.

### 4.2 Profiles and social graph

Responsibilities:

- Profile photo, display name, username, biography, location text, links, and verification state.
- Public/private account behavior.
- Follow/unfollow, follower/following counts, pending follow requests for private accounts.
- Block, restrict, mute, and hide relationships.
- Creator profile grid and privacy-aware liked/saved collections.

Username changes need uniqueness checks, reserved names, normalization, and an audit trail.

### 4.3 Media and posts

Responsibilities:

- Upload sessions and signed URLs.
- Image, video, audio, cover, thumbnail, and voice-note metadata.
- Processing state: `created`, `uploading`, `processing`, `ready`, `failed`, `blocked`, `deleted`.
- Post caption, hashtags, mentions, attached music metadata, privacy, comments, downloads, and publication time.
- Soft deletion, takedown, legal hold, and ownership checks.
- Post visibility filtering for blocked users, private accounts, followers-only posts, and `Only me` posts.

### 4.4 Feed and recommendations

Responsibilities:

- Following feed with deterministic pagination.
- For You candidate generation and ranking.
- Exclude blocked, muted, reported, deleted, private, processing, and moderation-blocked content.
- Record watch starts, watch duration, completion, skips, replays, likes, comments, shares, follows, saves, and hides.
- Cold-start recommendations from selected categories, location-independent global content, and onboarding interests.
- Feature flags for ranking changes and safe rollback.

The first version should use a transparent scoring model. A machine-learning recommender comes after reliable event collection, moderation filters, and enough content.

### 4.5 Comments and voice-note comments

Responsibilities:

- Cursor-paginated text comments and replies.
- Voice-note upload sessions, duration limits, waveform metadata, playback URLs, and moderation status.
- Like, reply, delete-own, report, hide, and moderation actions for both text and voice comments.
- Comment permissions inherited from the post and creator settings.
- Transcription as an optional moderation/search aid; never expose a transcript as authoritative without a clear label.
- Rate limits and anti-spam controls for repeated comments or recordings.

Recommended voice-note limits for MVP:

- Maximum duration: 60 seconds.
- Accepted capture formats: platform-native recording converted to AAC or Opus.
- Maximum processed file size: define and enforce a conservative limit, for example 10 MB.
- Waveform generated server-side from normalized audio.
- Private storage object with a signed playback URL unless the post and comment policy allows public caching.

### 4.6 Messaging and notifications

Responsibilities:

- One-to-one conversations first; group conversations can follow.
- Conversation membership, read state, typing/presence events, text messages, shared post references, and attachments.
- Push notification registration and per-category preferences.
- In-app notification inbox for likes, comments, replies, follows, mentions, messages, moderation decisions, and post-processing status.
- Idempotent notification creation so retries never duplicate alerts.

### 4.7 Search and discovery

Responsibilities:

- Search people, posts, hashtags, and optionally audio.
- Prefix and typo-tolerant username search.
- Trending hashtags and posts based on a time-decayed, safety-filtered signal.
- Recent searches stored per user with clear/delete controls.
- Search visibility respects privacy, blocks, moderation, and account deletion.

### 4.8 Moderation and safety

Responsibilities:

- User, post, comment, voice comment, message, and live-room reports.
- Automated pre-publication checks where appropriate and post-publication monitoring.
- Text toxicity/spam checks, media safety classification, duplicate/spam detection, and optional voice transcription for review.
- Human moderation queue with priority, assignment, evidence, action, reason, appeal, and audit history.
- Actions: warn, label, reduce distribution, hide, remove, restrict, suspend, and ban.
- Creator notification of enforcement decisions and an appeal path.
- Emergency takedown and legal-hold workflow.

Do not attempt to build a classifier from scratch for the MVP. Use a replaceable moderation provider plus human review and clear policy rules.

### 4.9 Analytics

Responsibilities:

- Product events with anonymous/device and authenticated user identifiers.
- Creator-facing aggregates: views, qualified views, completion, likes, comments, shares, saves, follows, audience retention, and follower growth.
- Internal operational metrics: upload success, processing latency, playback errors, notification delivery, report volume, and moderation turnaround.
- Daily/hourly rollups so profile analytics never query raw event logs in the request path.
- Consent-aware analytics and deletion propagation.

### 4.10 Live streaming (later phase)

Responsibilities when activated:

- Live room creation, eligibility, title, privacy, start/stop state, stream key/token, viewer count, reactions, chat, moderation, replay policy, and reporting.
- Use a managed live provider rather than sending live video through the application API.
- Keep live-specific data and workers behind a feature flag until safety, staffing, and cost controls are ready.

---

## 5. Initial relational data model

Use UUIDs or equivalent non-guessable IDs, UTC timestamps, soft-delete fields where needed, and explicit foreign keys. Add `created_at`, `updated_at`, and an audit trail to mutable high-risk records.

### Identity and settings

- `auth.users` — owned by the auth provider.
- `profiles` — `user_id`, username, normalized username, display name, bio, avatar asset ID, account visibility, verification state, moderation state, locale, timezone, and deletion timestamps.
- `user_preferences` — notification, autoplay, content, language, download, and privacy preferences.
- `user_sessions` — optional application-side device/session metadata and revocation state.
- `push_tokens` — user ID, platform, token, app version, last seen, and disabled timestamp.

### Social graph

- `follows` — follower ID, followed ID, state, timestamps, unique pair constraint.
- `blocks` — blocker ID, blocked ID, reason, timestamps.
- `restrictions` — actor ID, target ID, restriction type, expiry.
- `mutes` — actor ID, target ID or hashtag, expiry.
- `verification_requests` — profile, evidence references, reviewer, status, decision reason.

### Content and media

- `media_assets` — owner, kind, storage key, provider asset ID, MIME type, byte size, width, height, duration, checksum, processing state, moderation state, and playback metadata.
- `media_variants` — media asset, rendition type, codec, dimensions, bitrate, storage/CDN URL, checksum, and status.
- `posts` — author, primary media asset, caption, visibility, comments policy, downloads policy, status, published time, moderation state, and deleted time.
- `post_media` — for future carousel/multi-asset posts.
- `covers` — post/media asset and crop/focal point metadata.
- `hashtags` — normalized tag, display tag, usage counters.
- `post_hashtags` — post/hashtag join table.
- `mentions` — source post/comment, mentioned user, notification state.
- `music_tracks` — licensed/catalog metadata, provider reference, rights territory, and availability.
- `post_music` — post, track, trim start/end, and source.

### Engagement and comments

- `post_likes` — user/post unique pair.
- `post_saves` — user/post unique pair.
- `post_shares` — user/post, destination, and timestamp.
- `comments` — post, author, parent comment, kind (`text` or `voice`), body or media asset, duration, waveform, status, moderation state, and deleted time.
- `comment_likes` — user/comment unique pair.
- `post_views` or partitioned `engagement_events` — never use an unbounded row-per-view table without a retention/aggregation plan.
- `reports` — reporter, target type/ID, reason, details, status, priority, and resolution.
- `moderation_cases` — target, classifier results, reviewer, action, appeal state, and audit fields.

### Messaging and notifications

- `conversations` — type, created by, last activity, and deleted time.
- `conversation_members` — conversation, user, role, joined/left time, last read message.
- `messages` — conversation, sender, kind, body, shared post/profile reference, moderation state, and deleted time.
- `message_attachments` — message/media asset relationship.
- `notifications` — recipient, actor, type, entity reference, payload version, read time, and dedupe key.

### Feed, analytics, and operations

- `feed_events` — append-only event ID, user/device, event type, content ID, session ID, watch duration, position, client version, and timestamp.
- `creator_daily_metrics` — creator/post/day rollups.
- `trending_snapshots` — generated trend results with expiration.
- `feature_flags` — key, environment, targeting rules, and audit information.
- `idempotency_keys` — user, route, key, request hash, response reference, and expiration.
- `audit_logs` — actor, action, target, request ID, IP/device metadata as permitted, and timestamp.
- `outbox_events` — transactionally written events waiting for worker delivery.
- `job_runs` — job type, attempt, status, error, duration, and correlation ID.

Important indexes include normalized usernames, published post time/status, author/time, hashtag joins, comment post/time, notification recipient/read/time, conversation activity, message conversation/time, and every social-graph unique pair. Add partial indexes for active/public content.

---

## 6. API contract

Version the API from the start: `/v1`. Use JSON for normal requests, cursor pagination for feeds and timelines, and consistent errors:

```json
{
  "error": {
    "code": "POST_NOT_READY",
    "message": "This moment is still being processed.",
    "requestId": "...",
    "details": {}
  }
}
```

Every mutating endpoint should support authentication, authorization, input validation, rate limits, audit logging where relevant, and idempotency for retryable operations.

### Core endpoints

| Area | Endpoints to plan |
| --- | --- |
| Auth | Provider-managed sign-in/refresh; `GET /v1/me`; `POST /v1/sessions/revoke`; `DELETE /v1/me` |
| Profiles | `GET /v1/users/:username`; `PATCH /v1/me`; `POST /v1/users/:id/follow`; `DELETE /v1/users/:id/follow`; block/restrict/mute endpoints |
| Feed | `GET /v1/feed/for-you`; `GET /v1/feed/following`; `POST /v1/feed/events`; `POST /v1/posts/:id/hide` |
| Media | `POST /v1/media/upload-sessions`; `POST /v1/media/:id/complete`; `GET /v1/media/:id/status`; `DELETE /v1/media/:id` |
| Posts | `POST /v1/posts`; `GET /v1/posts/:id`; `PATCH /v1/posts/:id`; `DELETE /v1/posts/:id`; publish/unpublish/download-policy endpoints |
| Engagement | Like/unlike, save/unsave, share, follow, and report endpoints using resource-oriented routes |
| Comments | `GET /v1/posts/:id/comments`; `POST /v1/posts/:id/comments`; `POST /v1/comments/:id/replies`; like/delete/report endpoints |
| Voice comments | Upload session, complete, playback metadata, delete, report, and optional transcript status endpoints |
| Discover | `GET /v1/search?q=&type=`; `GET /v1/trending`; `GET /v1/hashtags/:tag`; recent-search endpoints |
| Messaging | Conversations, messages, read receipts, shared post messages, and attachment upload sessions |
| Notifications | `GET /v1/notifications`; read/read-all; push-token register/remove; preference endpoints |
| Analytics | Creator-only summary and time-series endpoints with bounded date ranges |
| Moderation | Authenticated user reports; internal moderator endpoints isolated from public API |
| Live | Reserved endpoint namespace behind a feature flag; do not expose until the live provider and safety model are ready |

Use a generated OpenAPI contract and shared request/response schemas so the eventual React Native client, web prototype adapter, API, and tests agree on types.

---

## 7. Authorization and data protection

- Enforce authorization on the server for every object, not only in the client.
- Use row-level security if PostgreSQL/Supabase is the selected database provider.
- A user may edit/delete only their own profile, media, posts, comments, and messages unless a moderator/admin action applies.
- A private account's posts and follower list must be filtered for non-approved viewers.
- Blocks must affect feeds, search, comments, follows, messages, notifications, and recommendations.
- Only permitted users may download original media; public playback should use processed variants and CDN URLs.
- Moderator/admin endpoints require separate role checks, audit records, and preferably a separate admin UI/API origin.
- Keep service-role/database-admin keys server-side only.
- Validate MIME type and file signature, not only filename extension.
- Encrypt data in transit and at rest; keep media buckets private by default.
- Store the minimum IP/device metadata needed for security and abuse prevention, with a documented retention period.
- Use short-lived signed URLs and rotate credentials.
- Protect against OWASP API risks: broken object-level authorization, injection, mass assignment, SSRF, unsafe file parsing, replay, and excessive data exposure.
- Add per-user, per-IP, per-device, and per-route rate limits with stricter limits for auth, comments, voice recordings, reports, and uploads.
- Review Nigeria's NDPA and any other jurisdictions in which Hi Time operates with qualified counsel; provide consent, export, correction, deletion, retention, and privacy-policy workflows.

The backend cannot grant camera or microphone permission itself. The Android/iOS client requests those OS permissions, then uploads captured media through the secure upload flow.

---

## 8. Media processing requirements

### Video

- Limit upload duration, file size, resolution, and supported containers at the API boundary.
- Virus/malware scan uploaded files before processing.
- Extract duration, dimensions, codec, frame rate, and audio presence.
- Generate a poster image and multiple adaptive renditions.
- Normalize orientation and rotation metadata.
- Produce HLS/DASH manifests and CDN URLs for playback.
- Keep originals private and apply lifecycle rules for failed/abandoned uploads.
- Generate a low-resolution moderation proxy so moderation does not wait on every rendition.
- Watermarking, creator attribution, and download policy belong in the post-processing pipeline.

### Images and covers

- Resize to bounded dimensions, strip unsafe metadata where appropriate, normalize orientation, and generate thumbnails.
- Reject unsupported or oversized files before storage.

### Voice comments and audio

- Normalize capture formats to a small set of playback formats.
- Enforce duration and size limits.
- Generate waveform data and optional transcript asynchronously.
- Run safety/spam checks before making a voice comment visible when policy requires it.
- Do not expose storage keys directly; issue signed playback URLs.

### Job guarantees

Every media job must be retryable, idempotent, observable, and safe to run more than once. Use an outbox/event pattern so a successful database transaction cannot lose its processing event.

---

## 9. Realtime and push events

Use realtime for state that benefits from immediate updates, not as the source of truth:

- Comment count and new comment notifications.
- Voice comment processing status.
- Message delivery, typing, read state, and presence.
- Post processing/publishing status.
- Live-room chat and viewer count in the future.

Suggested event envelope:

```json
{
  "id": "event-id",
  "type": "comment.created",
  "version": 1,
  "occurredAt": "2026-01-01T00:00:00Z",
  "entityId": "...",
  "payload": {}
}
```

Events must be versioned, authenticated, authorized per channel, and safe to replay. Push notifications are a separate delivery attempt and must not be assumed to have been seen.

---

## 10. Recommendation and feed rollout

### MVP feed

1. Following: posts from approved followed accounts, cursor-paginated and ordered by publish time.
2. For You: a safety-filtered mix of globally eligible recent posts, followed interests, popular content, and onboarding selections.
3. Record reliable watch/skip/completion signals before adding complex ranking.
4. Add diversity limits so one creator or hashtag does not dominate a session.
5. Always apply block, mute, privacy, moderation, age, and regional-rights filters before ranking.

### Later ranking signals

- Completion rate and qualified watch time.
- Replays, likes, comments, shares, saves, follows after viewing, and hides.
- Freshness, creator diversity, topic diversity, and user-selected interests.
- Negative signals such as rapid skips, reports, and “not interested.”

Keep ranking behind feature flags and log candidate/reason metadata for debugging and fairness review.

---

## 11. Notifications and messaging details

- Store device tokens per installation, not only per user.
- Handle token rotation, invalid-token responses, logout, and reinstall.
- Respect quiet hours, category preferences, blocks, private accounts, and notification deduplication.
- Localize notification copy on the server using event type and client locale, or send typed payloads for client localization.
- Deep links must open the correct post, comment, profile, conversation, or moderation result after authorization is rechecked.
- Do not include sensitive message content in lock-screen payloads by default.

---

## 12. Observability, reliability, and operations

### Required from the first backend release

- Structured JSON logs with request ID, user ID where allowed, route, status, latency, and error code.
- Distributed correlation ID across API, queue, media provider, and notifications.
- Error tracking with source maps and environment separation.
- Metrics for request latency/error rate, queue depth, job failures, upload success, processing time, playback starts/errors, push delivery, and report backlog.
- `/health/live` and `/health/ready` endpoints; readiness must check required dependencies.
- Database backups, point-in-time recovery, restore drills, and documented recovery objectives.
- Runbooks for failed media jobs, provider outage, moderation backlog, database rollback, credential rotation, and abusive traffic.
- Alert thresholds and an on-call owner before public launch.

### Suggested initial targets

Set explicit targets before launch, then revise with real measurements:

- API availability target: 99.9% for core reads/writes.
- p95 feed API response: under 500 ms excluding CDN media transfer.
- Upload status visibility: under 30 seconds for normal processing updates.
- No silent loss of published post or comment requests.
- Recovery point and recovery time objectives documented for each data class.

---

## 13. Testing strategy

- **Unit tests:** validation, ranking, permissions, privacy filters, notification dedupe, moderation decisions, and media state transitions.
- **Database tests:** migrations, indexes, foreign keys, RLS policies, soft deletion, and transaction boundaries.
- **API integration tests:** auth, feed, uploads, posts, comments, voice comments, messaging, notifications, and reports.
- **Contract tests:** generated OpenAPI schemas consumed by the mobile client and prototype API adapter.
- **Media tests:** invalid MIME/signature, oversized files, interrupted upload, retries, orientation, audio-only fallback, and cleanup.
- **Realtime tests:** authorization, reconnect, duplicate delivery, event versioning, and offline recovery.
- **Security tests:** dependency scanning, secret scanning, API fuzzing, authorization matrix, rate-limit tests, and file-upload abuse tests.
- **Load tests:** feed reads, upload-session creation, comments, notifications, and queue throughput.
- **End-to-end tests:** sign up, record/upload, process, edit, publish, view, comment with text/voice, message, report, and delete account.
- **Mobile acceptance tests:** camera/microphone permission denial, iOS/Android recording, backgrounding, network loss, rotation, low storage, and push handling.

No feature is complete until the unhappy path is tested: denied permission, expired token, duplicate request, offline retry, moderation failure, and deleted/blocked content.

---

## 14. Environments and delivery pipeline

### Environments

- **Local:** seeded database, local object storage emulator or development bucket, fake push provider, mock media provider, and fixture mode.
- **Staging:** production-like auth, storage, queues, media processing, push sandbox, and test moderation configuration.
- **Production:** isolated credentials, private buckets, real CDN/media provider, backups, monitoring, and approved moderation policies.

### CI/CD gates

1. Formatting, linting, type checking, and unit tests.
2. API contract generation and compatibility check.
3. Migration validation from a clean database and from the previous release.
4. Integration/security tests.
5. Build immutable API and worker artifacts.
6. Deploy staging and run smoke tests.
7. Manual approval for production migrations or high-risk feature flags.
8. Post-deploy health verification and rollback plan.

Never run destructive migrations without a backup, forward/backward compatibility plan, and a tested rollback or repair procedure.

---

## 15. Delivery phases

### Phase 0 — Foundation

- Confirm product/legal decisions and initial providers.
- Create TypeScript API/worker workspace, typed configuration, logging, CI, and environments.
- Create PostgreSQL migrations, UUID conventions, RLS/authorization strategy, and seed data.
- Add auth provider integration and API adapter contract.
- Add health checks, error format, rate-limit middleware, and request IDs.

**Exit:** A test user can authenticate in staging and call a protected `GET /v1/me` endpoint.

### Phase 1 — Accounts and social graph

- Profiles, usernames, settings, follows, private accounts, blocks, mutes, and notifications foundation.
- Android/iOS token registration and basic account deletion.

**Exit:** A user can create a profile, follow another user, block them, and see privacy behavior enforced server-side.

### Phase 2 — Media, posts, and feeds

- Signed upload sessions, media state machine, video processing integration, thumbnails, posts, captions, hashtags, covers, privacy, and Following/For You MVP feeds.
- Replace prototype fixture post creation with the API adapter.

**Exit:** A mobile user can record or select a video, upload it, see processing progress, publish it, and view it through a CDN URL.

### Phase 3 — Comments and voice-note comments

- Text comments, replies, likes, delete/report, voice upload, waveform, playback URLs, moderation state, and realtime updates.
- Add microphone permission-denied and offline retry handling to mobile.

**Exit:** A user can record a voice comment, preview it, send it, play it back, reply, report it, and delete their own comment.

### Phase 4 — Inbox, notifications, and sharing

- Conversations, messages, shared posts, read state, push notifications, deep links, and notification preferences.

**Exit:** Two test users can message, share a post, receive push/in-app notifications, and recover state after reconnecting.

### Phase 5 — Safety, discovery, and creator tools

- Reports, moderation queue, audit logs, search, trends, creator analytics, verification workflow, and recommendation event collection.

**Exit:** Unsafe/reported content is filtered from feeds and search, moderators can act with an audit trail, and creators can see trusted daily metrics.

### Phase 6 — Scale and advanced features

- Better ranking, dedicated search, advanced editing, downloads policy, live streaming, group messaging, subscriptions/monetization if approved, and warehouse analytics.

**Exit:** Each advanced feature has a cost model, safety plan, load test, support runbook, and rollback flag.

---

## 16. MVP definition of done

The first production backend is ready for a controlled beta when all of the following work:

- A user can register, sign in, sign out, recover an account, and delete it.
- A user can edit a profile and follow/block another user.
- A user can record with the Android/iOS camera or select gallery media.
- Media is uploaded directly, processed asynchronously, moderated, and served through a CDN.
- A user can publish a captioned post with privacy and download settings.
- For You and Following feeds enforce permissions and block/mute rules.
- Text comments and voice-note comments work with recording, preview, playback, reply, delete, report, and rate limits.
- Push and in-app notifications work for core social events.
- Basic direct messaging works with authorization and abuse controls.
- Reporting, moderation actions, audit logs, account deletion, and data retention are operational.
- Backups, monitoring, alerts, staging, CI/CD, and incident runbooks exist.
- The mobile client handles denied permissions, slow networks, retries, backgrounding, and expired sessions.

---

## 17. Decisions to confirm before implementation

The following choices affect cost and code. The recommended defaults are listed so work can start without blocking:

1. **Backend provider:** Supabase Postgres/Auth/Realtime/Storage plus a TypeScript API and worker — recommended default.
2. **Video provider:** Mux, Cloudflare Stream, or AWS MediaConvert — choose after pricing, Nigerian/global delivery, moderation, and download requirements are compared.
3. **Search:** PostgreSQL search for MVP, managed search later — recommended default.
4. **Messaging realtime:** Supabase Realtime initially — recommended default.
5. **Live streaming:** deferred until the core social loop and moderation operations are stable.
6. **Authentication:** email plus Apple/Google first; phone auth only after fraud and support costs are understood.
7. **Voice transcription:** optional moderation/search aid, not a dependency for sending a voice note.
8. **Age policy:** confirm minimum age, parental/legal requirements, and region availability before public launch.
9. **Content rights:** confirm music licensing, user-upload terms, takedown policy, and storage/retention obligations.
10. **Launch geography and data residency:** document the first supported regions and provider availability before selecting production vendors.

---

## 18. First implementation backlog

The first backend sprint should be ordered as follows:

- [ ] Create `apps/api`, `apps/worker`, `packages/contracts`, and `packages/db`.
- [ ] Add TypeScript configuration, formatting, linting, tests, and environment validation.
- [ ] Select and configure managed PostgreSQL/Auth/Realtime/Storage projects for local, staging, and production.
- [ ] Add initial migrations for profiles, follows, blocks, media assets, posts, comments, and audit logs.
- [ ] Implement authentication middleware and `GET /v1/me`.
- [ ] Implement profile read/update and username uniqueness.
- [ ] Implement signed media upload sessions and media completion callbacks.
- [ ] Implement the post state machine and a fake media worker before connecting a paid provider.
- [ ] Implement Following feed with cursor pagination and visibility filters.
- [ ] Publish the OpenAPI contract and build the prototype's `HttpApiClient` behind a feature flag.
- [ ] Add integration tests for object authorization, blocked users, private posts, upload retries, and idempotent publishing.
- [ ] Add staging deployment, logs, health checks, and a basic operational runbook.

This backlog deliberately starts with the secure data and media foundation. Live streaming, machine-learning recommendations, monetization, and complex editing should not delay the first safe beta.
