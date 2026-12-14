# Architecture — Backend

## Module dependency
`AppModule` imports `ScheduleModule.forRoot()`, `ConfigModule` (global), `TypeOrmModule.forRoot` (PostgreSQL, `autoLoadEntities`), `EventEmitterModule`, and the feature modules: `AuthModule`, `UserModule`, `ProjectsModule`, `TaskModule`, `NotificationsModule`, `ChatModule`, `TokensModule`, `McpModule`, `FocusModule` (R3a). `McpModule` imports the feature modules whose services the tools call (they export them); nothing imports `McpModule`.

## Request pipeline
Request → (CORS from `FRONTEND_URL`) → route → `AuthorizeGuard` on protected controllers → controller → service → TypeORM repositories → PostgreSQL.

`AuthorizeGuard` extracts the Bearer token and calls `verifyAccessToken` (`jwtService.verifyAsync`, requires `type === 'access'`; the chat WebSocket uses the same function). Its 401s carry `code: TOKEN_MISSING | TOKEN_INVALID`, which is how the frontend tells a token problem from an ownership 401. The frontend middleware is only a UX layer; this guard is the security boundary.

Two gates. Website JWTs pass `AuthorizeGuard` on the REST routes. Personal access tokens (FEAT-07a) and OAuth access tokens (FEAT-07c) pass only `requireBearerAuth` + `McpTokenVerifier`, mounted as Nest middleware on `/mcp`; since `AuthorizeGuard` verifies a JWT signature, both are 401 everywhere else.

## Authentication
- Login returns an access token (`JWT_SECRET`, lifetime `JWT_ACCESS_EXPIRATION`) and a refresh token (`JWT_REFRESH_SECRET`, `1d` or `7d` with `rememberMe`).
- Refresh tokens are stored as sha256 in `AuthTokenEntity` and rotated on every refresh, inheriting `family_id` and `remember_me`. Rotation runs under `SELECT ... FOR UPDATE`; the old row keeps an AES-GCM encrypted copy of its replacement for `REFRESH_REUSE_GRACE_SECONDS`, so a repeated refresh inside the window returns the same new refresh token. A repeat after the window revokes the family (`REFRESH_REUSED`).
- Lifetimes are read from the signed tokens (`exp - iat`) and returned as `access_expires_in` / `refresh_expires_in`, so cookie lifetimes can match.
- `JWT_REFRESH_SECRET` currently falls back to a hardcoded value when unset. Fix this so the service fails closed.

## Client IP
`src/auth/client-ip.ts` returns `X-Client-IP` only when `X-Internal-Secret` matches `INTERNAL_API_SECRET` (sent by the frontend BFF) and the value passes `net.isIP()`; otherwise `null`. There is no `X-Real-IP` or `req.ip` fallback. It never blocks authentication; the value is audit data only and must never drive an auth decision. The secret is not an auth control, so endpoints stay open to other clients.

## API contract
- Canonical source: `src/common/api-contract.ts`, exported to `docs/api-contract.json` (`pnpm contract:export`), mirrored by the FE `src/app/contracts/`. Contract tests compare the JSON with the constant and the DTO metadata with the constant.
- Shapes: timestamps are ISO strings. Heatmap and trend `date` are `YYYY-MM-DD`; trend `day` is a short weekday. Analytics counts are integers. `enableNotifications` and `soundFx` are the strings `'true'` / `'false'`.
- Nullability as sent: project `title`/`description`/`color`/`colorLabel` and task `description` may be null. Task and sub-task `title` are NOT NULL. User `theme`, `enableNotifications`, `soundFx`, `pomodoroStyle` (FEAT-10a), `appTheme` (RD-1a), `role`, `status` may be null (key always present).
- Envelope endpoints return `{status, message, data}`. Raw endpoints: `getTasksByProj`, `user/get/:id`, `user/getAll`, `projects/getAll`. Empty lists are `status: 'success'` with `[]`.
- Validation: global `ValidationPipe` (whitelist, transform). Dates arrive as ISO strings and are converted by `@Type(() => Date)`. Weekly recurrence needs one or more unique weekday names.
- Authorization: create endpoints derive the owner from the token (`@AuthUserId()`); a foreign `project_id` or parent task is refused with the same message as a missing one. Admin checks read the JWT `role` claim, so a demotion applies at the next refresh (at most the access TTL).
- Known limits: access tokens minted before DATA-02 still carry the password hash until they expire; there is no access-token revocation.

## Entity relationships
```
User ─┬─< Project ─< TaskInstance
      ├─< TaskInstance ─< TaskSubInstance   (user_id = creator)
      ├─< TaskInstance                      (assignee_id, FK_task_assignee, SET NULL; FEAT-09a)
      ├─< TaskSubInstance
      ├─< Notification
      ├─< ProjectMember >─ Project   (project_members, PK (project_id, user_id), both CASCADE)
      ├─< ChatMessage   >─ Project   (chat_messages, soft delete, both CASCADE)
      ├─< ChatRead      >─ Project   (chat_reads, PK (project_id, user_id), last_read_at, both CASCADE)
      ├─< PersonalAccessToken        (personal_access_tokens, unique prefix, sha256 secret_hash, CASCADE)
      ├─< OAuthGrant    >─ OAuthClient (oauth_grants, both CASCADE; FEAT-07c)
      │     ├─< OAuthCode             (oauth_codes, PK sha256 code_hash, CASCADE)
      │     └─< OAuthToken            (oauth_tokens, access/refresh, unique prefix, sha256 secret_hash, CASCADE)
      ├─< TaskTemplate  >─ Project   (FK_task_template_user / FK_task_template_project, both CASCADE, project nullable; REF-14c)
      ├─< AuthToken                  (FK_auth_token_user, CASCADE; REF-14c)
      └─< FocusSession               (focus_session_entity, UNIQUE (user_id, client_id), CASCADE; task_id and project_id SET NULL; R3a)
TaskTemplate ─< TaskInstance        (onDelete: SET NULL)
AuthToken: stores user_id, sha256 token, expiry, family_id, remember_me, revoked_at, replaced_by_token_id, replay_ciphertext, ip_address
```
Deleting a user cascades to projects, tasks, subtasks, notifications, recurring templates and refresh-token rows. Deleting a project cascades to its tasks and templates (their instances keep existing with a null template link). Deleting a task instance cascades to its subtasks.

## Project chat (FEAT-05)
- Sharing: the owner (`project_entity.user_id`) adds members by username into `project_members`; members see the project's name, color and chat, and (FEAT-09a) work on its tasks. `ChatAccessService.assertCanChat` is the one access check.
- Live updates: `configureApp` installs `WsAdapter` (`@nestjs/platform-ws`), and `ChatGateway` serves `/api/chat/ws` on the HTTP port. The socket only receives: REST writes call `ChatRoomsService.broadcast` after the write, and member removal calls `kick`.
- Rooms, like the notification stream, the rate-limit counters and the login lockout (BUG-08), live in memory: correct for one API instance only. More instances need a shared pub/sub.
- Unread counts (FEAT-08a): `chat_reads` holds each user's read point per project. Unread = messages in a project the user can chat in that are not deleted, not their own, and newer than the later of `last_read_at` and (for a member) their join time `project_members.created_at`; the owner with no row counts everything. `GET /api/chat/unread` computes it in one query (a lateral `LIMIT 100` per project, so the cap also bounds the scan). `PUT .../read` upserts with `GREATEST`, so the point never moves back. Removing a member deletes their row in the same transaction. No notification rows are stored for chat.
- Live unread signal: after a chat write commits, `ChatUnreadService` emits `chat.unread.changed {userIds, projectId}` on the global `EventEmitter2` (message created or deleted: owner and members minus the actor; mark-read: the reader; member removed: that user). `NotificationsService` listens and pushes `event: chat` with data `{project_id}` onto the same per-user SSE subject as notifications, so the FE needs no extra connection. It has no notification id; Nest's `SseStream` numbers id-less frames (`ping` too), so `Last-Event-ID` is not a notification id, and nothing reads it (clients refetch on reconnect). The FE refetches `GET /api/chat/unread` on it.

## MCP server (FEAT-07a)
- `ALL /mcp`, outside `/api`. Order: `mcpJsonParser` (1 MB, in `configureApp`) → helmet/CORS (as for every route) → `mcpOriginCheck` (403) → `requireBearerAuth` from `@modelcontextprotocol/express` with `PatVerifier` (401 + `WWW-Authenticate: Bearer`) → `AuthThrottlerGuard` (`mcp` group keyed on `req.auth.clientId`, the token id) → `McpController` → `toNodeHandler(createMcpHandler(() => factory.create()))` with the parsed body.
- Stateless: a fresh `McpServer` (name `get-it-done`, package version, `instructions`) per request, no sessions, nothing in memory between requests. The SDK serves 2026-07-28 requests and 2025-era ones (initialize, tools/list, tools/call) through its stateless legacy path; a 2025 GET/DELETE is 405.
- Tools call the REST services with the token's user id; they pre-check ownership so a foreign id answers like a missing one, and run the REST DTOs' class-validator rules on mapped input. Services that answer with `{status: 'error'}` envelopes are unwrapped into a generic error (logged, never shown).
- FEAT-07c: `McpTokenVerifier` replaced `PatVerifier` as the verifier and dispatches by marker (`gid_pat_` → `PatVerifier`, `gid_oat_` → `OAuthGrantsService.verifyAccess`, anything else `invalid_token`). `req.auth.clientId` is the PAT id or the OAuth grant id (the rate-limit key). `requireBearerAuth` gets `resourceMetadataUrl`, so every 401 says `Bearer error="invalid_token", error_description=..., scope="mcp", resource_metadata="<issuer>/.well-known/oauth-protected-resource/mcp"`.

## OAuth authorization server (FEAT-07c)
- Roles: issuer = this API's origin (`RENDER_EXTERNAL_URL`, else `PUBLIC_API_URL`, else `http://localhost:<PORT>`; read per request in `oauthUrls()`), resource = `<issuer>/mcp` (production `https://get-it-done-be.onrender.com/mcp`), authorization endpoint = the FE page `<FRONTEND_URL>/oauth/authorize` (the user's session lives there), token/registration/revocation = this API.
- Discovery (no database, `public, max-age=300`, CORS `*`): `GET /.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-protected-resource` (RFC 9728), `GET /.well-known/oauth-authorization-server` (RFC 8414; S256 only, `none` client auth, no CIMD). Served by `OAuthMetadataController`, not the SDK's `mcpAuthMetadataRouter` (that has no root alias, no cache header, and refuses an http issuer locally without an env flag).
- Flow: DCR `POST /oauth/register` (always a public client) → the client sends the browser to the FE page → the FE calls `GET /api/oauth/authorize/check` and `POST /api/oauth/authorize` with the website JWT through its BFF → the BE validates every parameter again, creates a grant and a 60 s single-use code (sha256 stored, bound to client, user, redirect URI, PKCE challenge, scopes, resource) and returns `redirect_to` → the client posts `POST /oauth/token` (form) with the PKCE verifier.
- Fatal vs redirectable: an unknown client or a redirect URI that is not registered is fatal (shown, never redirected to). Everything else goes back to the client's redirect URI with `error=`, `state` and `iss`.
- Tokens: opaque like PATs, `gid_oat_<prefix>_<secret>` (1 h) and `gid_ort_<prefix>_<secret>` (30 days, reset on rotation), both capped by the grant's 180-day limit; only sha256 of the secret, prefix lookup, `timingSafeEqual`. Every refresh rotates (`SELECT ... FOR UPDATE` on the presented row). An old refresh token back within 60 s while its replacement pair was never used is a retry (the unused pair is revoked and a new one issued). Any other reuse, a reused code, or a refresh token presented by another client revokes the whole grant (logged with the grant id). Rows are issued in pairs: an access row's `pair_id` is its refresh row, and the first `/mcp` use of an access token marks both `used_at`.
- A refresh token is always issued; `offline_access` is accepted for clients that ask for it.
- CORS: `configureApp` passes a delegate to `enableCors`: `*` without credentials for the discovery, register, token and revoke paths (`isPublicOAuthPath`), the website origin with credentials for everything else (`/api/oauth/*` included). Helmet's `Cross-Origin-Resource-Policy: same-origin` stays: it applies to no-cors loads, not to CORS `fetch`.
- Errors: `/oauth/*` answer RFC 6749 bodies (`OAuthExceptionFilter`, the 429 included) and `Cache-Control: no-store`. The consent check always answers 200 with a union on `outcome` (`ok`, `redirect` with `redirect_to`, `fatal`), because the FE's API client keeps only `message` from a non-2xx body; the decision answers 200 `{redirect_to}` for allow, deny and redirectable problems and 400 `{statusCode, error, message, fatal: true}` only for fatal ones.
- Cleanup: `OAuthMaintenanceService` daily at 04:00 deletes codes expired over a day, tokens expired over 7 days, grants revoked or expired over 30 days (and consents over a day old that never got a token), and clients over 7 days old with no grant.

## Shared tasks (FEAT-09a)
- Access is decided in one place, `TaskAccessService` (pure `decideTaskAccess`): no project = the creator only; in a project = the owner (even after a soft delete) or a current member of a live project. Everyone allowed edits, assigns and completes; the owner and the creator delete. `ChatAccessService.assertCanChat` ("owner or member, not deleted") is the project check, exported from `ChatModule`.
- `task_instance_entity.user_id` stays the creator; `assignee_id` (FK `FK_task_assignee`, SET NULL) is optional. The responsible person is `COALESCE(assignee_id, user_id)` (`task-scope.ts`), indexed by `idx_task_responsible`; every "my tasks" read and stat uses that expression plus the access predicate (`myTasks`), and a completion credits the responsible person.
- Removing a member gives their responsible tasks in that project to the owner, in the same transaction as the membership delete.

## Project progress and focus (R3a)
- `project_entity.status` (`active|finished|archived`, CHECK, default active) and `finishedAt`; `task_instance_entity.completedAt` follows the status on every write (`task-completion.ts`); `focus_session_entity` holds finished focus sessions, idempotent per user and client id, the project copied from the task.
- `ProjectOverviewService` answers the projects list and the project page with a fixed number of queries (LATERAL subqueries per project, no N+1). Focus totals are only ever the viewer's own rows.
- Local time: `src/common/local-time.ts` turns `tz` into the local Monday week and calendar month as UTC instants, passed to SQL as timestamptz bounds.

## Events and schedules
- `task.completed` is emitted by `TaskStatusService` and consumed by `NotificationsService`.
- `tasks.changed` (FEAT-09a) is emitted after the commit by every task write on a task with a project and by member removal; `NotificationsService` sends `event: tasks` with data `{project_id}` on the same per-user SSE stream as `chat`, to the owner and members minus the actor (a removed member too). No text, no notification row; the FE refetches.
- R4a: `tasks.changed` carries `completed: true` when the write set a task Complete; `NotificationScheduleService` then checks the project's halfway mark.
- `notification.created` (FEAT-09a) carries an `assignment` notification committed by `TaskAssignService`; `NotificationsService` pushes it as `event: notification`.
- `chat.unread.changed` is emitted by `ChatUnreadService` and consumed by `NotificationsService` (FEAT-08a); the modules don't import each other.
- `TaskGeneratorService` runs daily at midnight and creates instances from templates.
- `OAuthMaintenanceService` runs daily at 04:00 (FEAT-07c cleanup); `AuthMaintenanceService` hourly.

## Database
PostgreSQL through TypeORM (production: Neon). `synchronize` is on only when `DATABASE_SYNCHRONIZE === 'true'` (local development and tests). Production's schema came from synchronize before any migration ran; `src/migrations/1762700000000-CatchUpBaseline.ts` (OPS-04) creates what that baseline lacks (`notifications`), and the hand-written migrations after it run in one transaction on every Render start (`npm run start:render`). Locally, `npm run migration:run` / `migration:revert` / `migration:show` build first and use the same compiled CLI and `dist/data-source.js` (OPS-05). Task `id` is uuid, as in production.

## Recurring tasks (BUG-09a)
- A template is expanded into instances for a rolling 31-day window of local calendar dates in the owner's `user.timeZone` (UTC when unset), each due 23:59 local. The date rules are pure (`src/task/recurrence-dates.ts`, on R3a's `local-time.ts`); `TaskGeneratorService` does the I/O.
- `task_instance_entity.occurrenceDate` with the unique partial index `UQ_task_template_occurrence` makes generation idempotent: inserts use `ON CONFLICT DO NOTHING`, so the hourly cron, the boot run (not awaited, so a Render wake is not delayed) and a recurring create (its own template only) can overlap. Because Render sleeps, the window (not the cron) is what keeps month ends covered.

## Password recovery codes (FEAT-12a)
- No email provider yet, so a forgotten password is reset with one-time recovery codes the user created while signed in. 80 random bits (Crockford base32) need no slow hash: `recovery_codes."codeHash"` is SHA-256 of the normalized code, so a recover attempt is one cheap lookup. bcrypt runs only on success (the new password).
- `POST /api/auth/recover` is public and reached through the FE BFF with the attested client IP, so the `recover` throttler is per client; the main brake is a per-identifier lockout (`RecoverAttemptsService`, a `LoginAttemptsService` subclass with its own in-memory counters, one instance like the other limiters). Every failure is the same 400 after the same queries, so the answer says nothing about whether an account exists.
- A recover ends every refresh session (no family is kept) in the same transaction as the password change. Email reset (FEAT-02a) is the second path; both share `applyPasswordReset` (`src/user/password-reset-steps.ts`).

## Password reset by email (FEAT-02a)
- Email goes through Brevo's HTTP API (`src/mail/`, one `fetch` POST, 10 s timeout). No SMTP and no mail library: an earlier leaked SMTP setup is why. The API key is only in the Render environment; email is on only when `BREVO_API_KEY` and `MAIL_FROM_EMAIL` are both set (`GET /api/auth/password-reset` tells the FE).
- The token is 256 random bits (base64url); `password_reset_tokens."tokenHash"` is its SHA-256 (unique), so confirm is one indexed lookup and needs no lockout. The link carries it in the `#` fragment, which browsers never send to a server, so it stays out of Vercel logs and `Referer`.
- The request answers 202 before it looks anything up: the lookup, the per-account cap (3 an hour, the user row locked), the new link and the send run after the response (`setImmediate`), so neither the answer nor its time says whether an account exists. A newer link (or a reset) moves the older links' `expiresAt` to now instead of deleting them, so they fail and the cap still counts them; rows go 7 days after expiry (`AuthMaintenanceService`).
- Rate limits `resetRequest` and `resetConfirm` are per attested client (through the FE BFF, like signup and recover).

## Notification preferences and server-made notifications (R4a)
- The process runs in UTC (`src/utc.ts`, first import of `main.ts` and `data-source.ts`): `timestamp` columns hold UTC wall time and `pg` reads them with the process zone.
- `users` gains three switches (default on), `notifyWeeklyRecap` (stored only), `timeZone` and `passwordChangedAt`, all `select: false` so older responses keep their shape; `AccountService` reads them with SQL.
- Render's free instance sleeps, so crons are unreliable. `NotificationScheduleService.catchUp` runs on the list's first page (opening the app) and hourly while awake; it is idempotent through `notifications.dedupeKey` and its unique partial index, and stamps each row with its scheduled local time. The account purge is hourly for the same reason.
- An access token carries `family` (its refresh family), so a password change ends every other session and keeps the caller's.

## Boards (FEAT-15a)
- A project is a board. Manual order is `task_instance_entity."position"`, a base-62 fractional key (`src/task/position-key.ts`) in a `COLLATE "C"` column, indexed with `project_id`. Null until a board is first reordered: nulls sort first, newest first, which keeps today's order without a backfill and puts new tasks at the top.
- `TaskPositionService.move` is the only writer: one transaction serialised per target board by `pg_advisory_xact_lock(hashtext('board:<project_id>'))`, so concurrent drags never share a key; the first move keys the whole board in display order. Cross-board moves reuse the FEAT-09a rule (creator only, assignee cleared).
- `board_filters` (PK `(user_id, project_id)`, both FKs CASCADE) holds one user's saved filter set and sort per board, so the Projects page and a later pinned board widget agree. Filtering itself happens in the FE on the rows `getTasksByProj` returns.
- `users."dashboardMode"` (FEAT-16e, `legacy|bulletin`, null = legacy) is a preference only; the bulletin layout is a later phase and toggling never resets it.
