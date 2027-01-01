# Codebase Index — Backend

One line per source file. Paths are relative to the repo root.

## Root (`src/`)
- `src/main.ts` — bootstrap, CORS, listen on `PORT`
- `src/app.module.ts` — root module: Schedule, Config, TypeORM, feature modules
- `src/app.controller.ts`, `src/app.service.ts` — health check at `GET /`
- `src/config/env.validation.ts` — boot-time environment validation (replaces `auth/auth-env.ts`); `test/boot-validation.int-spec.ts` spawns `main.ts`
- `src/data-source.ts` — TypeORM CLI data source for migrations
- `src/utc.ts` — R4a: `process.env.TZ = 'UTC'`, imported first by `main.ts` and `data-source.ts`; `utc.spec.ts`, `test/utc.int-spec.ts` + `test/tz-probe.ts`

## social (`src/social/`, FEAT-04a/04d)
- `social.module.ts` — `SocialModule` (imports `UserModule` for `UserService.startSession`)
- `social.controller.ts` — `SocialAuthController` (`api/auth/social`: providers, start, callback) and `IdentitiesController` (`api/users/me/identities`: list, start, callback, remove)
- `social.service.ts` — `SocialService`: sign in / connect by confirmed email / new account, Settings connect and disconnect, notifications
- `social-state.service.ts` — `SocialStateService`: pending sign-ins in memory (once, 10 minutes)
- `social-providers.ts` — Google, Discord and Facebook (FEAT-04c, GET token exchange, `appsecret_proof`): env credentials, consent URL, PKCE, code exchange + profile (`fetchProfile`), profile normalizers, username helpers; `social-providers.spec.ts`
- `provider-param.pipe.ts` — `:provider` in `API_CONTRACT.social.providers` or 404
- `dto/social.dto.ts` — `SocialStartDto`, `SocialCallbackDto`
- `models/user-identity.entity.ts` — `UserIdentityEntity` (`user_identities`)
- `../migrations/1764830000000-SocialIdentities.ts` — the table and `users."hasPassword"`; `test/social-identities-migration.int-spec.ts`; flows in `test/social.int-spec.ts`

## auth (`src/auth/`)
- `auth.module.ts` — JWT module setup (`JWT_SECRET`, `JWT_ACCESS_EXPIRATION`)
- `auth.controller.ts` — `POST /api/auth/refresh`, `POST /api/auth/logout`
- `auth.service.ts` — token generation, idempotent `refresh()` with grace replay, `logout()` family revoke
- `token-crypto.ts` — `sha256Hex`, `safeEqual`, AES-GCM `encryptReplay`/`decryptReplay`
- `auth-maintenance.service.ts` — hourly cleanup cron
- `auth.service.int-spec.ts` — integration tests (`pnpm test:int`)
- `../migrations/1762700000000-CatchUpBaseline.ts` — OPS-04: creates `notifications` (synchronize's DDL) where production lacks it; no-op elsewhere. `test/catchup-migration.int-spec.ts`; drift record `docs/migrations/2026-11-17-prod-drift.md`
- `../migrations/1762800000000-AuthTokenRotation.ts` — hand-written migration for the new token columns
- `../migrations/1763000000000-AwardOnce.ts` — lifetime counter, `user_awards` ledger, award backfill from notifications
- `../migrations/1763400000000-TemplateAndTokenForeignKeys.ts` — REF-14c: `FK_task_template_user`, `FK_task_template_project`, `FK_auth_token_user` (all CASCADE); `test/template-token-fks.int-spec.ts`
- `streak.ts` — pure `computeStreak` (count, run start, R6a `longest` over local dates), `STREAK_MILESTONES`, `nextMilestone`, `isLongestRun`; `test/award-once*.int-spec.ts`, `test/jest-global-tz.ts` (TZ=UTC for jest)
- `client-ip.ts` — `getClientIp(req)` for audit records
- `rate-limit/` — `ip.ts`, `client-key.ts`, `identifier-key.ts`, `rate-limits.ts` (throttler table), `rate-limit.decorator.ts`, `auth-throttler.guard.ts`, `rate-limit-config.module.ts` (SEC-09); `login-attempts.service.ts` (per-account login lockout) and `login-locked.filter.ts` (its 429 + `Retry-After`) (BUG-08); FEAT-12a `recover-attempts.service.ts` (`RecoverAttemptsService`: the same lockout, its own counters and message)
- `../user/identifier.ts` — shared email-like test and `normalizeEmail` (trim + lower-case, BUG-01) used by signup, login lookup and rate limiting
- `guards/authorize.guard.ts` — Bearer JWT guard
- `verify-access-token.ts` — `verifyAccessToken()`, the access-token check shared by `AuthorizeGuard` and the chat gateway
- `models/auth.entity.ts` — `AuthTokenEntity`
- `models/auth.interface.ts` — auth types
- `Interfaces/authenticatedRequest.ts`, `Interfaces/tokenPayload.ts` — request and token payload types

## user (`src/user/`)
- `user.module.ts`, `user.controller.ts`, `user.service.ts` — signup, login, profile CRUD; `user-signup.spec.ts` — BUG-07 duplicate signup 409, no database text or email in answers and logs
- `models/user.entity.ts` — `UserEntity`
- `models/user.interface.ts`, `models/userCleanupResponse.ts` — user types and sanitized response
- `dto/create-user-dto.ts`, `dto/update-user-dto.ts` — request payloads
- FEAT-10a: `../migrations/1763700000000-PomodoroStyle.ts` (`pomodoroStyle`, `identityChangedAt` + backfill); `../../test/pomodoro-style.int-spec.ts`, `pomodoro-style-migration.int-spec.ts`
- BUG-10: `identity-rule.ts` (`identityLocked`: the six-month rule, NULL = never changed) and `identity-rule.spec.ts`
- RD-1a: `../migrations/1763800000000-AppTheme.ts` (nullable `appTheme`); `../../test/app-theme.int-spec.ts`, `app-theme-migration.int-spec.ts`
- RD-3a: `user.service.ts` `LoginResponseData` (token pair + `appearance`); `../../test/login-appearance.int-spec.ts`
- R4a: `account.controller.ts` (`/api/users/me/preferences|password|delete`), `account.service.ts` (`AccountService`), `account-maintenance.service.ts` (hourly 30-day purge), `dto/account.dto.ts`; `../auth/decorators/token-family.decorator.ts`; `../migrations/1764000000000-R4NotificationPreferences.ts`; `../../test/account.int-spec.ts`, `r4-migration.int-spec.ts`
- FEAT-12a recovery codes: `recovery-codes.service.ts` (`RecoveryCodesService`: status, create, recover), `recovery.controller.ts` (`RecoveryController`, public `POST api/auth/recover`), `account.controller.ts` (`GET`/`POST api/users/me/recovery-codes`), `dto/recovery.dto.ts`, `models/recovery-code.entity.ts` (`RecoveryCodeEntity`, table `recovery_codes`); `../auth/recovery-code.ts` (generate, format, normalize, SHA-256; `recovery-code.spec.ts`); `../migrations/1764300000000-RecoveryCodes.ts`; `../../test/recovery-codes.int-spec.ts`, `recovery-codes-migration.int-spec.ts`
- FEAT-02a email reset: `password-reset.service.ts` (`PasswordResetService`: `request` queues the work with `setImmediate`, `settled()` for tests, `confirm`), `password-reset.controller.ts` (`PasswordResetController`, public `GET api/auth/password-reset`, `POST .../request`, `POST .../confirm`), `password-reset-steps.ts` (`applyPasswordReset`: bcrypt 12, `passwordChangedAt`, every session ended, the notification; shared with FEAT-12a's recover), `dto/password-reset.dto.ts`, `models/password-reset-token.entity.ts` (`PasswordResetTokenEntity`, table `password_reset_tokens`); `../auth/reset-token.ts` (256-bit base64url token, SHA-256, the `#token=` link; `reset-token.spec.ts`); `../auth/auth-maintenance.service.ts` `cleanupResetTokens`; `../migrations/1764400000000-PasswordResetTokens.ts`; `../../test/password-reset.int-spec.ts`, `password-reset-migration.int-spec.ts`
- RD-5a: `monthReviewSeen` (entity, `UpdatePreferencesDto`, `AccountService` future check, `AccountService.now`); `../migrations/1764200000000-MonthReviewSeen.ts`; `../../test/month-review-seen-migration.int-spec.ts`

## mail (`src/mail/`, FEAT-02a)
- `mail.module.ts` (`MailModule`), `mail.service.ts` (`MailService.sendPasswordReset`: one `fetch` POST to Brevo's `https://api.brevo.com/v3/smtp/email`, 10 s `AbortSignal.timeout`, `X-Sib-Sandbox: drop` when `BREVO_SANDBOX=true`, logs status and messageId only; `mail.service.spec.ts`), `mail-config.ts` (`mailConfig()`: on only with `BREVO_API_KEY` and `MAIL_FROM_EMAIL`, read per call), `password-reset-email.ts` (subject, `escapeHtml`, `firstName`, `fillTemplate`: fills `{{name}}` placeholders, HTML-escaped in the HTML part and raw in the text part, and checks the template, not the filled result, for a leftover `{{`; `password-reset-email.spec.ts`), `templates/reset-password.html` and `templates/reset-password.txt` (FEAT-02b: the Letter design's files, never edited by hand, sha256-pinned by the spec, read once at load, copied to dist by `nest-cli.json` assets, LF line endings forced by `.gitattributes`). No SMTP, no mail library

## projects (`src/projects/`)
- `projects.module.ts`, `projects.controller.ts`, `projects.service.ts` — project CRUD
- `models/projects.entity.ts` — `ProjectEntity`
- `dto/create-project-dto.ts`, `dto/update-project-dto.ts` — request payloads
- `interfaces/sanitizedProject.ts` — response shape
- R3a: `project-overview.service.ts` — `ProjectOverviewService` (`overview`, `summary`: fixed query counts, LATERAL next task); `project-status.spec.ts`; `projects.service.ts` `finishedAtFor`; `../migrations/1763900000000-R3ProjectProgressFocus.ts`; `../../test/project-progress.int-spec.ts`, `r3-migration.int-spec.ts`
- FEAT-15a: `board-filters.service.ts` (`BoardFiltersService` get/put, pure `normalizeSaved`; `board-filters.service.spec.ts`), `models/board-filter.entity.ts` (`BoardFilterEntity`, table `board_filters`), `dto/board-filters-dto.ts`

## bulletin (`src/bulletin/`) — FEAT-16a/b bulletin dashboard
- `bulletin.module.ts` (`BulletinModule`), `bulletin.controller.ts` (`DashboardLayoutController` GET/PUT `/api/dashboard/layout`; `UploadsController` GET `/api/uploads`, POST and DELETE `/api/uploads/:id` only with the FE route's `X-Internal-Secret`; OPS-11 `InternalUploadsController` POST `/api/internal/uploads/referenced`, `InternalSecretGuard` only)
- `layout-rules.ts`: pure `defaultLayout`, `wideError`, `layoutError`, `normalizeStored`, `completePhone` (API_CONTRACT.bulletin limits; `layout-rules.spec.ts`, also covers upload rules)
- `dashboard-layout.service.ts` (`DashboardLayoutService` get/put with optimistic `version`, 409 when stale), `uploads.service.ts` (`UploadsService` list/create/remove/`referenced` (OPS-11); pure `uploadUrlError`, `uploadLimitError`; remove also strips the image from the layout)
- `models/dashboard-layout.entity.ts` (`dashboard_layouts`), `models/user-upload.entity.ts` (`user_uploads`), `dto/layout.dto.ts`, `dto/upload.dto.ts`; `../migrations/1764600000000-Bulletin.ts`; `../../test/bulletin.int-spec.ts`, `bulletin-migration.int-spec.ts`

## feedback (`src/feedback/`) — FEAT-06 in-app feedback
- `feedback.module.ts`, `feedback.controller.ts` (`POST /api/feedback`, 201, `@RateLimit('feedback')`), `feedback.service.ts` (`FeedbackService.create`)
- `models/feedback.entity.ts` — `FeedbackEntity` (table `feedback`); `dto/create-feedback.dto.ts` (+ `create-feedback.dto.spec.ts`); `../migrations/1764860000000-Feedback.ts`; `../../test/feedback.int-spec.ts`, `feedback-migration.int-spec.ts`


## search (`src/search/`) — FEAT-20a global search
- `search.module.ts` (`SearchModule`), `search.controller.ts` (`SearchController` GET `/api/search`), `search.service.ts` (`SearchService.search`: the tasks and projects queries), `search-query.ts` (pure `parseSearchQuery`, `likeEscape`; `search-query.spec.ts`); `../../test/search.int-spec.ts`

## focus (`src/focus/`) — R3a focus sessions
- `focus.module.ts`, `focus.controller.ts` (`POST /api/focus-sessions`, 201 new / 200 repeat), `focus.service.ts` (`FocusService.record`, idempotent on `(user_id, client_id)`, project from the task)
- `models/focus-session.entity.ts` — `FocusSessionEntity` (table `focus_session_entity`)
- `dto/create-focus-session.dto.ts` — bounds (`focusWindowOk`, after start, fits span); `focus-dto.spec.ts`

## task (`src/task/`)
- `task.module.ts`, `task.controller.ts` — wiring and routes; services: `task.service.ts` (task writes), `task-query.service.ts`, `subtask.service.ts`, `task-status.service.ts`, `task-stats.service.ts`, `task-streak.service.ts`, `task-recurrence.service.ts`; R6a `task-day.service.ts` (today, month), `local-days.ts` (+ `local-days.spec.ts`), `planned-day.ts` (planned/done SQL shared with the daily summary), `user-zone.ts` (`zoneFor`); RD-5a `review.controller.ts` (`ReviewController`, `api/review/month/:user_id`), `month-review.service.ts` (`MonthReviewService`), `local-days.ts` `longestRun`/`reviewDays`/`previousMonth`, `../../test/month-review.int-spec.ts` (pinned clock; also `leftToday` and `monthReviewSeen`); `task-ids.ts`, `service-size.spec.ts`; R3a `task-completion.ts` (`completedAtOnCreate`, `completedAtSetSql`: `completedAt` follows the status) and `task-completion.spec.ts`
- `taskGenerator.service.ts` — `TaskGeneratorService`: hourly `run()` (also at boot, not awaited) and `generateForTemplate(id)`; BUG-09a `recurrence-dates.ts` (pure window and rules) and `recurrence-dates.spec.ts`; `../migrations/1764100000000-RecurringOccurrences.ts` (`occurrenceDate`, `UQ_task_template_occurrence`, nullable `identityChangedAt`); `../../test/recurring-dates.int-spec.ts`, `recurring-occurrences-migration.int-spec.ts`
- FEAT-09a shared tasks: `task-access.service.ts` — `TaskAccessService` (`assertCanUseTask`, `assertCanUseProject` via `ChatAccessService`, `assertAssignable`, `assertCanDelete`), pure `decideTaskAccess`, `rethrowAccess` and the fixed messages; `task-scope.ts` — the shared SQL `responsibleSql`/`responsibleIs`/`accessibleTo`/`myTasks`; `task-assign.service.ts` — `TaskAssignService` (`setAssignee`, `notifyAssignment`, after-commit `tasksChanged` / `notificationCreated`); `task-events.ts` — `TASKS_CHANGED`, `NOTIFICATION_CREATED`, pure `tasksEventRecipients`, `assignmentMessage`; `dto/set-assignee-dto.ts`; `task-access.spec.ts`; `../migrations/1763600000000-SharedTasks.ts`; `../../test/shared-tasks.int-spec.ts`, `shared-tasks-migration.int-spec.ts`
- `models/taskInstance.entity.ts`, `taskSubInstance.entity.ts`, `taskTemplate.entity.ts` — task entities
- `dto/create-task-dto.ts`, `create-task-subInstance-dto.ts`, `update-task-dto.ts` — request payloads
- FEAT-22 stars: `task-star.service.ts` (`setStar`, `listStarred`), `models/task-star.entity.ts`, `dto/star-task-dto.ts`, `starredAtSql` in `task-scope.ts`; `../migrations/1765100000000-TaskStars.ts`; `../../test/task-stars.int-spec.ts`, `task-stars-migration.int-spec.ts`
- FEAT-23 list sorts: `task-sort.service.ts` (`TaskSortService.all`, `save`, pure `listProject`), `rank-plan.ts` (pure `planRanks`: the fewest rank rows to write; `rank-plan.spec.ts`), `models/sort-pref.entity.ts`, `models/manual-rank.entity.ts`, `dto/save-sort-dto.ts`; `../migrations/1765200000000-TaskSorts.ts`; `../../test/task-sorts.int-spec.ts`, `task-sorts-migration.int-spec.ts`
- FEAT-29 comments and activity: `task-comment.controller.ts` (`api/task-comments`), `task-comment.service.ts` (`TaskCommentService`), `task-comment-target.ts` (task, people, access), `task-comment-sql.ts` (who sees what, unread, the row summary), `task-comment-timeline.ts` (activity), `task-comment-notify.ts`, `task-comment-events.ts`, `task-activity.ts` (records changes; `task-activity.spec.ts`), `models/task-comment.entity.ts`, `models/task-comment-read.entity.ts`, `models/task-activity.entity.ts`, `dto/comment-dto.ts`; `../migrations/1765700000000-TaskComments.ts`; `../../test/task-comments.int-spec.ts`, `task-comments-migration.int-spec.ts`
- FEAT-27 table views: `table-view.controller.ts` (`api/table-views`), `table-view.service.ts` (`TableViewService`, pure `normalizeView` and `tableProject`; `table-view.service.spec.ts`), `models/table-view.entity.ts`, `dto/table-view-dto.ts`; `../migrations/1765500000000-TableViews.ts`; `../../test/table-views.int-spec.ts`, `table-views-migration.int-spec.ts`
- FEAT-26 tags: `tag.controller.ts` (`api/tags`), `task-tag.service.ts` (`TaskTagService`), `tag-rules.ts` (pure name and color rules; `tag-rules.spec.ts`), `task-marks.ts` and `task-meta.ts` (the caller's star and tags on every task row), `models/{tag,task-tag,tag-filter}.entity.ts`, `dto/tag-dto.ts`; `../migrations/1765400000000-Tags.ts`; `../../test/tags.int-spec.ts`, `tags-migration.int-spec.ts`
- FEAT-15a boards: `position-key.ts` (base-62 fractional keys: `keyBetween`, `spreadKeys`, `isPositionKey`; `position-key.spec.ts`), `task-position.service.ts` (`TaskPositionService.move` and `setProject` (MCP project change), pure `landingSlot`, `freeSlot`, `keysHealthy`; `task-position.service.spec.ts`), `board-lock.ts` (`lockBoards`: sorted per-board advisory locks, taken before any task row by moves, MCP project changes, member removal, account delete and recurring-task delete), `dto/move-task-dto.ts`; `../migrations/1764500000000-Boards.ts`; `../../test/boards.int-spec.ts`, `boards-migration.int-spec.ts`
- `interfaces/` — `dashboardData`, `taskCompletionTrend`, `taskDistribution`, `calendarHeatmap`, `taskInstanceResponse`, `taskSubInstanceResponse`

## notifications (`src/notifications/`)
- `notifications.module.ts`, `notifications.controller.ts` — SSE stream and clear endpoint
- `notifications.service.ts` — `task.completed` event listener, notification creation
- `models/notifications.entity.ts`, `models/notification.interfaces.ts` — entity and types
- `award-key.ts` — pure `awardKeyFor(rule, value, ctx)`; RD-5a `award-label.ts` — pure `awardLabel(key)`, `awardKeyType`, `labelAwards` (one row per label) + `award-label.spec.ts`; `models/user-award.entity.ts` — award ledger
- `notification.rules.json` — notification rule definitions
- R4a `schedule/`: `notification-schedule.service.ts` (`NotificationScheduleService`: `catchUp`, hourly cron, `focusFinished`, halfway on `tasks.changed`), `notification-copy.ts` (copy, links, dedupe keys), `notification-clock.ts` (09:00/08:00 local), `notification-insert.ts` (`insertScheduled`, ON CONFLICT on `UQ_notification_dedupe`); `notification-schedule.spec.ts`; `../../test/notification-schedule.int-spec.ts`

## chat (`src/chat/`) — FEAT-05 project sharing and chat
- `chat.module.ts`, `chat.controller.ts` — `/api/chat` routes (members, shared-projects, messages)
- `chat-access.service.ts` — `assertCanChat` / `assertOwner` (owner or member; a stranger gets the missing-project 404), pure `decideAccess`
- `chat-members.service.ts` — list, add by username (locked, 20 max), remove/leave, shared-projects
- `chat-messages.service.ts` — paged list, send, soft delete; broadcasts after the write
- `chat-rooms.service.ts` — in-memory rooms, `broadcast`, `kick` (one API instance)
- `chat.gateway.ts` — receive-only WebSocket at `/api/chat/ws` (origin check, auth frame, join/leave, 4401); `ws-origin.ts` — `isAllowedOrigin`
- `chat-cursor.ts` — opaque `(created_at, id)` page cursor; `chat.dto.ts` — response shapes and `toMessageDto`
- `chat-unread.service.ts` — FEAT-08a unread counts (one query), mark-read upsert, recipients and `notify`; `chat-events.ts` — `CHAT_UNREAD_CHANGED`, pure `unreadRecipients`
- `dto/add-member.dto.ts`, `dto/send-message.dto.ts`, `dto/list-messages-query.dto.ts`, `dto/mark-read.dto.ts` — request payloads
- `models/project-member.entity.ts`, `models/chat-message.entity.ts`, `models/chat-read.entity.ts` — `ProjectMemberEntity`, `ChatMessageEntity`, `ChatReadEntity`
- `../migrations/1763100000000-ProjectChat.ts` — `project_members`, `chat_messages`; `1763200000000-ChatReads.ts` — `chat_reads` (FEAT-08a)
- `*.spec.ts` — access, cursor, DTO validation, rooms and origin unit specs; `../../test/chat.int-spec.ts`, `chat-ws.int-spec.ts`, `project-chat-migration.int-spec.ts`, `chat-unread.int-spec.ts`, `chat-reads-migration.int-spec.ts`, `chat-fixtures.ts`

## tokens (`src/tokens/`) — FEAT-07a personal access tokens
- `tokens.module.ts`, `tokens.controller.ts` — `/api/tokens` (list, create, revoke; website JWT; `no-store`)
- `tokens.service.ts` — list, create (10 active, users row lock), revoke, `verify` (prefix lookup, constant-time hash check, active user), `touch` (`last_used_at` once a minute), `tokenStatus`, `toTokenDto`
- `pat-format.ts` — `generatePat`, `parsePat`, `hashSecret`, `secretMatches` (`gid_pat_<10 base62>_<43 base64url>`)
- `dto/create-token.dto.ts`; `models/personal-access-token.entity.ts`; `../migrations/1763300000000-PersonalAccessTokens.ts`
- `pat-format.spec.ts`; `../../test/tokens.int-spec.ts`, `pat-migration.int-spec.ts`

## mcp (`src/mcp/`) — FEAT-07a MCP server
- `mcp.module.ts` — middleware (`mcpOriginCheck`, `requireBearerAuth`) on `/mcp`; `mcp.controller.ts` — `@All('mcp')`, `@RateLimit('mcp')`, `toNodeHandler(createMcpHandler(...))`
- `mcp-server.factory.ts` — `McpServerFactory` (one `McpServer` per request), `ALL_TOOLS`, `MCP_INSTRUCTIONS`
- `pat-verifier.ts` — `PatVerifier` (`OAuthTokenVerifier`); `mcp-token-verifier.ts` — FEAT-07c `McpTokenVerifier` (the `/mcp` verifier: `gid_pat_` → `PatVerifier`, `gid_oat_` → `OAuthGrantsService`)
- `mcp-tool.ts` — `defineTool`, `McpDeps`, result/error helpers, call logging; `mcp-shapes.ts` — zod output schemas and safe mappers; `mcp-validate.ts` — `toDto` (REST DTO rules); `mcp-errors.ts` — `toolErrorMessage`, `unwrap`; `mcp-origin.ts` — `parseAllowedOrigins`, `originAllowed`, `mcpOriginCheck`
- `tools/account-tools.ts`, `tools/task-tools.ts`, `tools/project-tools.ts`, `tools/chat-tools.ts` — the 23 tools; `tools/assignee.ts` — FEAT-07e assignee input, `pickAssignee` / `resolveAssignee` (owner and members only), `checkCreateAssignee`
- `pat-verifier.spec.ts`, `mcp-units.spec.ts`; `../../test/mcp.int-spec.ts`, `mcp-helpers.ts`; user docs `../../docs/MCP.md`

## oauth (`src/oauth/`) — FEAT-07c OAuth for MCP connectors
- `oauth.module.ts` — controllers, services, entities, `noStore` middleware
- `oauth-metadata.controller.ts` — `/.well-known/oauth-protected-resource[/mcp]`, `/.well-known/oauth-authorization-server`
- `oauth-public.controller.ts` — `POST /oauth/register`, `/oauth/token`, `/oauth/revoke` (`OAuthExceptionFilter`)
- `oauth-api.controller.ts` — `/api/oauth/authorize/check`, `/api/oauth/authorize`, `/api/oauth/grants` (website JWT)
- `oauth-config.ts` — `oauthUrls()` (issuer from `RENDER_EXTERNAL_URL`/`PUBLIC_API_URL`), metadata builders
- `oauth-params.ts` — pure rules: `redirectUriProblem`, `redirectMatches` (loopback port rule), `validateRegistration`, `parseScope`, `validateAuthorize` (fatal vs redirectable), `withParams`
- `oauth-format.ts` — `gid_oat_`/`gid_ort_` tokens, `gid_cli_` client ids, codes, PKCE `pkceS256`/`pkceMatches`
- `oauth-errors.ts` — `OAuthHttpError`, `authorizeHttpError`, `OAuthExceptionFilter`
- `oauth-clients.service.ts` (DCR, `find`), `oauth-authorize.service.ts` (check, decision), `oauth-token.service.ts` (code exchange, refresh rotation and retry grace, revoke), `oauth-grants.service.ts` (list, revoke, `revokeGrant`, `verifyAccess`, `touch`), `oauth-maintenance.service.ts` (daily cleanup)
- `dto/authorize.dto.ts`; `models/oauth-{client,grant,code,token}.entity.ts`; `../migrations/1763500000000-OAuth.ts`
- `oauth-units.spec.ts`; `../../test/oauth.int-spec.ts`, `oauth-migration.int-spec.ts`

## pipes (`src/pipes/`)
- `status-validation.pipe.ts` — validates task status values

## common (`src/common/`)
- `api-contract.ts` — canonical contract constants
- `is-after-or-equal.ts` — class-validator `IsAfterOrEqual`
- `local-time.ts` — R3a: `parseTz`/`TimeZonePipe` (IANA `tz`, default UTC, 400 otherwise), `localPeriods` (local Monday week and month as UTC instants), `zonedMidnight`; R6a `OptionalTimeZonePipe`, `userZone`, `addDays`, `dayBounds`, `weekdayShort`; `local-time.spec.ts`
- `ids.ts` — REF-14b `newId(prefix)`: `<prefix>-<uuid v4>` for every business id (user, PRJ, task, generatedTask, TMP, subTask, notif); `ids.spec.ts`
- `api-contract.spec.ts`, `body-dtos.spec.ts` — unit specs
- `../app.setup.ts` — `configureApp()` (helmet, CORS, global ValidationPipe, `WsAdapter`)
- `../auth/token-user.ts` — `toTokenUser()` allowlist; `../auth/decorators/auth-user-id.decorator.ts` — `@AuthUserId()`; `../auth/decorators/current-user.decorator.ts` — `@CurrentUser()`; `../auth/guards/self-param.guard.ts` — `SelfParam()` (the one id comparison); `../auth/guards/admin-only.guard.ts`; `../auth/guards/internal-secret.guard.ts` — OPS-11 `InternalSecretGuard` (X-Internal-Secret, before validation; spec beside it); `../common/controller-identity.spec.ts` — scans controllers
- `../auth/rehash-passwords.ts`, `../migrations/1762900000000-HashPlaintextPasswords.ts`, `../../scripts/rehash-plaintext-passwords.ts`, `../../scripts/export-contract.ts`
- `../../test/` — `int-env.ts`, `int-db.ts`, `int-app.ts`, `int-auth.ts`, `authorization.int-spec.ts`, `api-contract.int-spec.ts`, `password-migration.int-spec.ts`, `catchup-migration.int-spec.ts`, `login-email-case.int-spec.ts` (BUG-01), `signup.int-spec.ts` (BUG-07 duplicate signup 409), `uuid-ids.int-spec.ts` (REF-14b), `dashboard-days.int-spec.ts` (R6a local days, pinned clock), `fixtures/responses/`

## Root config
- `package.json`, `tsconfig.json`, `nest-cli.json`, `codegraph.json`
- `Dockerfile`, `scripts/docker-start.sh` (Docker start: synchronize mode starts the app; otherwise pending migrations first), `docker-compose.yml`, `DOCKER.md`
