/**
 * Canonical API contract. DTO decorators import these values, and
 * `pnpm contract:export` writes them to docs/api-contract.json, which the
 * frontend vendors. Changing anything here means: run contract:export, then
 * contract:sync in the FE repo.
 */
const UUID_V4 =
  '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';

export const API_CONTRACT = {
  version: 1,
  taskPriorities: ['Low', 'Medium', 'High'],
  taskStatuses: ['Pending', 'Complete', 'Overdue'],
  newTaskStatuses: ['Pending', 'Complete'],
  repeatEvery: ['Day', 'Week', 'Month'],
  weekdays: [
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
    'Sunday',
  ],
  // The mode. RD-1a adds 'system' (follow the device); null on the user = never chosen
  themes: ['light', 'dark', 'system'],
  // RD-1a: the theme family; null on the user = classic
  appThemes: ['classic', 'calm', 'field'],
  // FEAT-10a: Pomodoro timer style; null on the user = never chosen (FE shows dial)
  pomodoroStyles: ['dial', 'ticket', 'horizon'],
  // FEAT-16e: Today's layout; null = legacy. Switching never touches the
  // saved bulletin layout.
  dashboardModes: ['legacy', 'bulletin'],
  /**
   * FEAT-34: keyboard shortcuts (account.fields.preferencesBody `shortcuts`:
   * {single, tips, keys}, or null = all defaults). `keys` holds only what was
   * changed: an action and its key, or null for no key. `Mod` is Ctrl, or Cmd
   * on a Mac; a symbol is the character typed, without its Shift. No two
   * actions share a key. Sent whole.
   */
  shortcuts: {
    defaults: {
      help: '?',
      search: '/',
      new: 'N',
      today: null,
      done: 'D',
      star: 'F',
      rename: 'E',
      due: 'R',
      comment: 'C',
      move: 'M',
      trash: 'Delete',
      select: 'S',
      pick: 'X',
      link: 'L',
      links: 'Shift+L',
      view: 'V',
      tlToday: 'T',
      tlDays: '1',
      tlWeeks: '2',
      tlMonths: '3',
    },
    keyPattern: '^(Mod\\+)?(Alt\\+)?(Shift\\+)?([^\\sa-z]|Delete)$',
  },
  booleanStrings: ['true', 'false'],
  notificationTypes: [
    'achievement',
    'milestone',
    'streak',
    'levelUp',
    'reward',
    'taskDue',
    // FEAT-09a: "<username> assigned you "<task>" in <project>"
    'assignment',
    // R4a: made by the server (notifications.kinds has the copy and links)
    'focusFinished',
    'dailySummary',
    'projectProgress',
    // FEAT-29: 'Sam commented on <task>' and 'Ana mentioned you on <task>';
    // message is the quote, the link opens the comment
    'comment',
    'mention',
    // FEAT-32: '<task> is ready to start': the last task it waited for is done
    'ready',
    'info',
  ],
  limits: {
    fullnameMin: 3,
    fullnameMax: 50,
    usernameMin: 3,
    usernameMax: 20,
    passwordMin: 6,
    passwordMax: 20,
    titleMin: 2,
    titleMax: 100,
    descriptionMax: 10000,
    colorLabelMax: 50,
    notificationsPageMax: 100,
    chatMessageMax: 2000,
    chatMessagesPageMax: 50,
    chatMembersMax: 20,
    tokenNameMax: 60,
  },
  patterns: {
    username: '^[A-Za-z0-9_]+$',
    password: '[0-9]',
  },
  // Paths the FE calls, relative to NEXT_PUBLIC_API_URL (which ends in /api).
  routes: {
    taskStatus: '/tasks/update-task-status/:task_id/status/:status',
    subTaskStatus:
      '/tasks/update-subtask-status/:taskSubInstance_id/status/:status',
    notificationsList: '/notifications',
    notificationRead: '/notifications/:notif_id/read',
    notificationsReadAll: '/notifications/read-all',
    chatMembersList: '/chat/projects/:project_id/members',
    chatMemberAdd: '/chat/projects/:project_id/members',
    chatMemberRemove: '/chat/projects/:project_id/members/:user_id',
    chatSharedProjects: '/chat/shared-projects',
    chatMessagesList: '/chat/projects/:project_id/messages',
    chatMessageSend: '/chat/projects/:project_id/messages',
    chatMessageDelete: '/chat/projects/:project_id/messages/:id',
    chatUnread: '/chat/unread',
    chatMarkRead: '/chat/projects/:project_id/read',
    tokensList: '/tokens',
    tokenCreate: '/tokens',
    tokenRevoke: '/tokens/:id',
    oauthAuthorizeCheck: '/oauth/authorize/check',
    oauthAuthorize: '/oauth/authorize',
    oauthGrantsList: '/oauth/grants',
    oauthGrantRevoke: '/oauth/grants/:id',
    // FEAT-09a: PATCH {assignee_id: string | null} -> {status, data: task row}
    taskAssignee: '/tasks/:task_id/assignee',
    // FEAT-15a: PATCH boards.fields.moveBody -> {status, data: boards.fields.moved}
    taskPosition: '/tasks/:task_id/position',
    // FEAT-22a: PATCH tasks.fields.starBody -> {status, data: tasks.fields.starResult}
    taskStar: '/tasks/:task_id/star',
    // FEAT-30: PUT descriptions.fields.saveBody -> {status, data: descriptions.fields.saved}
    taskDescription: '/tasks/:task_id/description',
    // FEAT-30: same body and answer; the owner only
    projectDescription: '/projects/:project_id/description',
    // FEAT-30: POST {editing: boolean} -> {status}; tells the others on the project
    taskDescriptionEditing: '/tasks/:task_id/description/editing',
    // FEAT-22a: GET ?tz=<IANA> -> {status, data: [getTasksByUser row + repeat]}
    tasksStarred: '/tasks/starred',
    // FEAT-23a: GET -> {status, data: [sorts.fields.saved]}, the lists I have sorted
    taskSorts: '/tasks/sorts',
    // FEAT-23a: PUT sorts.fields.saveBody -> {status, data: sorts.fields.saved}
    taskSortsUpdate: '/tasks/sorts',
    // FEAT-26: PUT tags.fields.taskTagsBody -> {status, data: tags.fields.taskTags}
    taskTags: '/tasks/:task_id/tags',
    // FEAT-26: GET -> {status, data: tags.fields.all}
    tags: '/tags',
    // FEAT-26: PUT tags.fields.filter (empty tags: cleared) -> {status, data: tags.fields.filter}
    tagFilters: '/tags/filters',
    // FEAT-26: PATCH any of tags.fields.updateBody -> {status, data: tags.fields.tag}
    tagUpdate: '/tags/:id',
    // FEAT-26: POST tags.fields.mergeBody -> 200 {status, data: the tag merged into}
    tagMerge: '/tags/:id/merge',
    // FEAT-26: DELETE -> {status, data: {id}}; the tasks stay
    tagDelete: '/tags/:id',
    // FEAT-26: GET ?tz=<IANA> -> {status, data: rows as tasksStarred}
    tagTasks: '/tags/:id/tasks',
    // FEAT-27: GET -> {status, data: [tableViews.fields.saved]}, the tables I have changed
    tableViews: '/table-views',
    // FEAT-27: PUT tableViews.fields.saved (replaces) -> {status, data: tableViews.fields.saved}
    tableViewsUpdate: '/table-views',
    // FEAT-29: GET ?limit=&before=&around= -> {status, data: comments.fields.timeline}
    taskComments: '/task-comments/task/:task_id',
    // FEAT-29: POST comments.fields.addBody -> 201 {status, data: comments.fields.comment}
    taskCommentAdd: '/task-comments/task/:task_id',
    // FEAT-29: POST {comment_id}: read up to it -> {status, data: {task_id}}
    taskCommentsRead: '/task-comments/task/:task_id/read',
    // FEAT-29: PATCH comments.fields.editBody -> {status, data: comments.fields.comment}
    taskCommentEdit: '/task-comments/:id',
    // FEAT-29: DELETE -> {status, data: {id}}
    taskCommentDelete: '/task-comments/:id',
    // FEAT-29: POST (no body), within undoMinutes -> {status, data: comments.fields.comment}
    taskCommentRestore: '/task-comments/:id/restore',
    // FEAT-31: GET -> {status, data: {files: [files.fields.file], storage: files.fields.storage}}
    taskFiles: '/task-files/task/:task_id',
    // FEAT-31: POST files.fields.addBody -> 201 {status, data: files.fields.file}.
    // Only the FE server (X-Internal-Secret), once it stored and checked the file
    taskFileAdd: '/task-files',
    // FEAT-31: GET -> {status, data: {id, name, mime, bytes, url}}. Only the FE
    // server, which answers the bytes: `url` never reaches a browser from here
    taskFileSource: '/task-files/:id/source',
    // FEAT-31: DELETE -> {status, data: {id}}: to my trash, where `id` is the
    // entry's (trashRestore takes it back); 403 unless I added it or own the project
    taskFileDelete: '/task-files/:id',
    // FEAT-31: GET -> {status, data: {files: [files.fields.stored], storage}}, mine, biggest first
    filesMine: '/task-files',
    // FEAT-32: POST {links: [links.fields.pair]} (all or none; 409 for a circle)
    // -> 201 {status, data: {links: [links.fields.link]}}, the new ones only
    taskLinksAdd: '/task-links',
    // FEAT-32: POST {ids} -> {status, data: {ids}}: the ones taken away
    taskLinksRemove: '/task-links/remove',
    // FEAT-32: POST {ids}, within links.undoMinutes -> {status, data: {ids}}
    taskLinksRestore: '/task-links/restore',
    // FEAT-32: POST {tasks, q?} -> {status, data: {tasks: [links.fields.choice]}}
    taskLinkChoices: '/task-links/choices',
    // FEAT-35: GET -> {status, data: sync.fields.now}; also for a task in the trash
    taskSync: '/task-sync/:task_id',
    // FEAT-35: POST sync.fields.clashBody -> {status, data: null}
    taskSyncClash: '/task-sync/:task_id/clash',
    // FEAT-35: POST -> {status, data: null}; 409 when it went with its project or series
    taskSyncRestore: '/task-sync/:task_id/restore',
    // FEAT-29: PUT {filter} -> {status, data: {filter}}
    commentFilter: '/task-comments/filter',
    // FEAT-25: GET -> {status, data: repeat.fields.state}; PATCH repeat.fields.body -> same
    taskRepeat: '/tasks/:task_id/repeat',
    // FEAT-15a: GET -> {status, data: boards.fields.saved} (defaults when never saved)
    boardFilters: '/projects/:project_id/filters',
    // FEAT-15a: PUT boards.fields.saved (replaces) -> same as GET
    boardFiltersUpdate: '/projects/:project_id/filters',
    // R3a: PATCH {title?, description?, color?, colorLabel?, due_date?, status?}
    // (status is owner only) -> {status, message, data: project}
    projectUpdate: '/projects/:project_id',
    // R3a: GET ?tz=<IANA> -> {status, data: projects.fields.overview}
    projectsOverview: '/projects/overview',
    // R3a: GET ?tz=<IANA> -> {status, data: overviewRow + summaryExtra}
    projectSummary: '/projects/:project_id/summary',
    // R3a: POST focus.fields.body -> 201 new / 200 repeat {status, data: focus.fields.session}
    focusSessionCreate: '/focus-sessions',
    // R4a: GET -> {status, data: account.fields.preferences}
    accountPreferences: '/users/me/preferences',
    // R4a: PATCH any subset of account.fields.preferencesBody -> same as GET
    accountPreferencesUpdate: '/users/me/preferences',
    // R4a: POST {currentPassword, newPassword} -> 200 {status, data: account.fields.passwordChanged}
    accountPassword: '/users/me/password',
    // R4a: POST {password} -> 200 {status, data: account.fields.deleted}; then log out
    accountDelete: '/users/me/delete',
    // FEAT-12a: GET -> {status, data: recovery.fields.status}; never codes
    accountRecoveryCodes: '/users/me/recovery-codes',
    // FEAT-12a: POST recovery.fields.createBody -> 201 {status, data: recovery.fields.created}
    accountRecoveryCodesCreate: '/users/me/recovery-codes',
    // FEAT-12a: public, called only by the FE server route with the attested
    // client IP (like signup). POST recovery.fields.recoverBody ->
    // 200 {status, data: recovery.fields.recovered}
    authRecover: '/auth/recover',
    // FEAT-02a: public. GET -> {status, data: passwordReset.fields.status}
    authPasswordReset: '/auth/password-reset',
    // FEAT-02a: public, called only by the FE server route with the attested
    // client IP. POST passwordReset.fields.requestBody -> always 202
    // {status, message: passwordReset.messages.requested}; 503
    // messages.unavailable when email is off
    authPasswordResetRequest: '/auth/password-reset/request',
    // FEAT-02a: public, through the FE server route. POST
    // passwordReset.fields.confirmBody -> 200 {status, data: {}}; every
    // failure 400 messages.confirmFailed
    authPasswordResetConfirm: '/auth/password-reset/confirm',
    // FEAT-13a: GET (website JWT) -> {status, data: emailVerification.fields.status}
    accountEmailVerification: '/users/me/email-verification',
    // FEAT-13a: POST (website JWT, no body) -> 202 {status, message:
    // messages.sent | messages.alreadyVerified, data:
    // emailVerification.fields.resent}; 429 messages.capped + Retry-After at
    // the hourly cap; 503 messages.unavailable when email is off
    accountEmailVerificationResend: '/users/me/email-verification/resend',
    // FEAT-13a: public, through the FE server route (attested IP). POST
    // emailVerification.fields.confirmBody -> 200 {status, data:
    // emailVerification.fields.confirmed}; every failure 400 messages.confirmFailed
    authVerifyEmail: '/auth/verify-email',
    // FEAT-04a: public. GET -> {status, data: social.fields.providers}: the
    // sign-in providers configured on this server (empty = hide the buttons)
    socialProviders: '/auth/social/providers',
    // FEAT-04a: public, through the FE server route (attested IP). POST
    // social.fields.startBody -> {status, data: social.fields.started}; 404
    // messages.unknownProvider for a provider that is not configured
    socialStart: '/auth/social/:provider/start',
    // FEAT-04a: public, through the FE server route. POST
    // social.fields.callbackBody -> 200 {status, message, data: the login
    // response + social.fields.signedIn}; 400 stateInvalid, 409 emailInUse,
    // 400 emailUnverified, 502 providerFailed
    socialCallback: '/auth/social/:provider/callback',
    // FEAT-04d: GET (website JWT) -> {status, data: social.fields.connected}
    identitiesList: '/users/me/identities',
    // FEAT-04d: POST (website JWT) social.fields.startBody -> same as socialStart
    identityStart: '/users/me/identities/:provider/start',
    // FEAT-04d: POST (website JWT) social.fields.callbackBody -> 200 {status,
    // message: messages.linked, data: social.fields.linked}; 409
    // messages.identityTaken | messages.providerAlreadyLinked
    identityCallback: '/users/me/identities/:provider/callback',
    // FEAT-04d: DELETE (website JWT) -> 200 {status, message: messages.unlinked,
    // data: social.fields.connected}; 400 messages.lastSignIn
    identityRemove: '/users/me/identities/:provider',
    // FEAT-04a: POST (website JWT, no body) -> {status, data: social.fields.started}:
    // a provider sign-in that proves the account before deleting it
    accountDeleteSocialStart: '/users/me/delete/:provider/start',
    // FEAT-04a: POST (website JWT) social.fields.callbackBody -> 200 {status,
    // data: account.fields.deleted}; 403 messages.wrongIdentity when the
    // provider account is not the one connected here; then log out
    accountDeleteSocial: '/users/me/delete/:provider',
    // R6a: GET ?tz= -> {status, message, data: dashboard.fields.streak}
    tasksStreak: '/tasks/streak/:user_id',
    // R6a: GET ?tz= -> {status, data: dashboard.fields.today}; RD-5a adds leftToday
    tasksToday: '/tasks/today/:user_id',
    // R6a: GET ?month=YYYY-MM&tz= -> {status, data: dashboard.fields.month}
    tasksMonth: '/tasks/month/:user_id',
    // GET ?year=YYYY&tz= -> {status, message, data: number[]}: the local
    // months (1-12, ascending) whose task-distribution has a count
    tasksDistributionMonths: '/tasks/task-distribution/:user_id/months',
    // RD-5a: GET ?month=YYYY-MM&tz= -> {status, data: review.fields.month}
    reviewMonth: '/review/month/:user_id',
    // FEAT-16a: GET -> {status, data: bulletin.fields.layout} (the default
    // layout with version 0 when never saved; stale entries dropped)
    // FEAT-06: POST (website JWT) feedback.fields.body -> 201 {status,
    // message: feedback.messages.received, data: feedback.fields.created};
    // 429 + Retry-After past feedback.perHour
    feedbackCreate: '/feedback',
    dashboardLayout: '/dashboard/layout',
    // FEAT-16a: PUT bulletin.fields.layout (replaces; version = the one read)
    // -> same as GET with version + 1. 409 messages.stale when it changed
    // since; 400 for any broken rule (types, sizes, bounds, overlaps, refs)
    dashboardLayoutUpdate: '/dashboard/layout',
    // FEAT-16b: GET -> {status, data: bulletin.fields.upload[]} newest first
    uploadsList: '/uploads',
    // FEAT-16b: POST bulletin.fields.uploadBody -> 201 {status, data: upload}.
    // Only the FE server route (X-Internal-Secret), after it stored the file
    uploadCreate: '/uploads',
    // FEAT-16b: DELETE -> {status, data: {url}}; also takes it off the
    // layout. Only the FE server route, which then deletes the file
    uploadDelete: '/uploads/:id',
    // OPS-11: POST {urls: string[]} (at most bulletin.uploadSweep.referencedMax)
    // -> {status, data: {referenced: string[]}}, the ones a record still uses.
    // Only the FE server (X-Internal-Secret, no user token): its daily sweep
    uploadsReferenced: '/internal/uploads/referenced',
    // FEAT-20a: GET ?q=&limit= -> {status, data: search.fields.result}
    search: '/search',
    // FEAT-21a: GET -> {status, data: {items: trash.fields.item[], days}}
    // the caller's trash, newest first (at most trash.listMax)
    trashList: '/trash',
    // FEAT-21a: POST (no body) -> {status, message: trash.messages.restored,
    // data: trash.fields.restored}; 404 trash.messages.notFound; 409
    // trash.messages.parentInTrash / seriesInTrash
    trashRestore: '/trash/:id/restore',
    // FEAT-21a: DELETE -> {status, message: trash.messages.deleted, data:
    // {id}} (gone for good); 404 trash.messages.notFound
    trashDelete: '/trash/:id',
    // FEAT-21a: POST (no body) -> {status, data: {purged}}. Only the FE
    // server (X-Internal-Secret, no user token): its daily cron, since
    // Render's free instance sleeps through the hourly one
    trashPurge: '/internal/trash/purge',
    // ANL-01: admin analytics, aggregates only. Only the FE server, after it
    // checked a Payload admin (X-Internal-Secret, no user token).
    // GET ?days= (1..analytics.daysMax, default analytics.daysDefault) or
    // ?from=&to=, plus ?compare=1 -> {status, data: analytics.fields.growth}
    analyticsGrowth: '/internal/analytics/growth',
    // GET ?days= -> {status, data: analytics.fields.engagement}
    analyticsEngagement: '/internal/analytics/engagement',
    // GET ?days= -> {status, data: analytics.fields.health}
    analyticsHealth: '/internal/analytics/health',
    // GET range + ?category=&q=&offset=&limit= -> {status, data:
    // analytics.fields.feedback} newest first. No writer, no page
    analyticsFeedback: '/internal/analytics/feedback',
    // POST (no body) -> {status, data: {id, read: true}}; 404
    // analytics.messages.feedbackNotFound
    analyticsFeedbackRead: '/internal/analytics/feedback/:id/read',
    // POST (no body) -> {status, data: {days}}: rolls up closed UTC days into
    // daily_stats (idempotent). The FE's daily cron, since Render sleeps
    analyticsRollup: '/internal/analytics/rollup',
  },
  /**
   * Dashboard (R6a, board 18). Completion time is `completedAt`; days are
   * local: `tz` (IANA) when sent, else the user's account.timeZone, else
   * UTC (an unknown tz is 400). Applies to streak, completion-trend,
   * task-distribution, calendar-heatmap, today and month. Counts are over
   * "my tasks" (responsible and accessible), status Complete.
   */
  dashboard: {
    monthPattern: '^\\d{4}-(0[1-9]|1[0-2])$',
    fields: {
      // count unchanged; nextMilestone is null after the last threshold.
      streak: [
        'count',
        'longest',
        'isLongest',
        'newMilestoneToday',
        'nextMilestone',
      ],
      // plannedCount: due today or completed today, counted once.
      today: ['date', 'doneToday', 'doneCount', 'plannedCount', 'leftToday'],
      // doneToday rows, newest completedAt first.
      todayTask: ['task_id', 'title', 'completedAt'],
      // RD-5a leftToday rows: my tasks due today (local), not Complete, by
      // due_date then title; recurring = has a template (no "Move to tomorrow").
      todayLeft: ['task_id', 'title', 'due_date', 'recurring'],
      // days: only days with count > 0; bestDay null when nothing.
      month: ['month', 'days', 'total', 'activeDays', 'bestDay'],
      monthDay: ['date', 'count'],
    },
  },
  /**
   * Month in review (RD-5a, board 19). `month` and `tz` as dashboard.month
   * (400 `month must be YYYY-MM.`, 400 `month can't be in the future.`).
   * days/total/activeDays/bestDay are dashboard.month's; daysInMonth is the
   * days so far for the current month; longestRun counts days inside the
   * month only. projects: completions by project, highest count first, the
   * no-project row (project_id and name null) last; a deleted project keeps
   * its name. awards: user_awards earned in the local month, oldest first,
   * one row per label; unknown keys are left out.
   */
  review: {
    fields: {
      month: [
        'month',
        'daysInMonth',
        'days',
        'total',
        'activeDays',
        'bestDay',
        'longestRun',
        'previous',
        'projects',
        'awards',
      ],
      previous: ['month', 'total'],
      project: ['project_id', 'name', 'count'],
      award: ['key', 'label', 'earnedAt'],
    },
  },
  /**
   * Global search (FEAT-20a). `q` is trimmed and inner whitespace collapsed;
   * shorter than queryMin answers empty lists, longer than queryMax is 400
   * messages.queryTooLong. Words (at most queryWordsMax) must all appear in
   * the title or description, case-insensitive, as plain substrings.
   * `limit` (default limitDefault) caps each list. Tasks: every live task the
   * viewer may see (FEAT-09a access), in a live project or none; a repeating
   * series is one row (its next open occurrence, else its latest). Projects:
   * live projects the viewer owns or is a member of, any status; shared =
   * the viewer is a member, not the owner. Both lists: title equal, then
   * title starts with, then title contains, then description only; open
   * before done (tasks) and active before finished/archived (projects).
   */
  search: {
    queryMin: 2,
    queryMax: 100,
    queryWordsMax: 5,
    limitDefault: 8,
    limitMax: 20,
    messages: {
      queryTooLong: 'q must be at most 100 characters.',
      badLimit: 'limit must be a whole number from 1 to 20.',
    },
    fields: {
      result: ['query', 'tasks', 'projects'],
      task: [
        'task_id',
        'title',
        'status',
        'priority',
        'due_date',
        'project_id',
        'project_title',
        'project_color',
        'template_id',
      ],
      project: ['project_id', 'title', 'color', 'status', 'shared'],
    },
  },
  /**
   * Project colors the website offers (label -> hex). The MCP create_project
   * tool takes a label and stores both, like the website's color picker.
   */
  projectColors: [
    { label: 'Lavender', hex: '#E6E6FA' },
    { label: 'Mint', hex: '#B5EAD7' },
    { label: 'Peach', hex: '#FFDAB9' },
    { label: 'Sky', hex: '#A0D8EF' },
    { label: 'Lemon', hex: '#FFFACD' },
    { label: 'Rose', hex: '#FADADD' },
    { label: 'Mauve', hex: '#E0B0FF' },
    { label: 'Baby Blue', hex: '#BDE0FE' },
    { label: 'Coral', hex: '#FFB5A7' },
    { label: 'Seafoam', hex: '#C3FBD8' },
  ],
  /**
   * Personal access tokens (FEAT-07a). Valid only on the MCP endpoint, never
   * on the REST API. REST responses are `{ status: 'success', data }`; the
   * secret (`token`) appears only in the create response.
   */
  tokens: {
    prefix: 'gid_pat_',
    expiresInDays: [30, 90, 365],
    defaultExpiresInDays: 90,
    maxActive: 10,
    createsPerHour: 10,
    statuses: ['active', 'expired', 'revoked'],
    // Server path at the API ORIGIN, not under /api: strip a trailing /api
    // from NEXT_PUBLIC_API_URL before appending it.
    mcpPath: '/mcp',
    fields: {
      token: [
        'id',
        'name',
        'prefix',
        'created_at',
        'last_used_at',
        'expires_at',
        'revoked_at',
        'status',
      ],
      createdToken: [
        'id',
        'name',
        'prefix',
        'created_at',
        'last_used_at',
        'expires_at',
        'revoked_at',
        'status',
        'token',
      ],
    },
  },
  /**
   * OAuth for MCP connectors (FEAT-07c): claude.ai, the Claude apps, Claude
   * Code and other MCP clients sign in through the website's consent page
   * (`authorizePath` on the FE origin) and get opaque tokens valid only on
   * /mcp. The consent page calls `routes.oauthAuthorizeCheck` and
   * `routes.oauthAuthorize` with the website JWT; "Connected apps" uses
   * `routes.oauthGrantsList` / `oauthGrantRevoke`. Responses are
   * `{ status: 'success', data }`. The check always answers 200 with `data`
   * a union on `outcome` (`checkOutcomes`): `ok` (`fields.authorizeCheck`),
   * `redirect` (`fields.authorizeCheckRedirect`: navigate to `redirect_to`,
   * which carries `error=`), `fatal` (`fields.authorizeCheckFatal`: show it,
   * never redirect). The decision answers 200 `{ redirect_to }` for allow,
   * deny and redirectable problems, and 400 `fields.authorizeError` (always
   * `fatal: true`) for the fatal ones. Any other non-2xx is fatal too.
   */
  oauth: {
    // The FE page that is the OAuth authorization endpoint (on FRONTEND_URL).
    authorizePath: '/oauth/authorize',
    scopes: ['mcp', 'offline_access'],
    defaultScope: 'mcp',
    accessTokenPrefix: 'gid_oat_',
    refreshTokenPrefix: 'gid_ort_',
    clientIdPrefix: 'gid_cli_',
    accessTokenSeconds: 3600,
    refreshTokenDays: 30,
    grantMaxDays: 180,
    codeSeconds: 60,
    refreshRetryGraceSeconds: 60,
    redirectUrisMax: 5,
    clientNameMax: 100,
    defaultClientName: 'Unnamed app',
    registersPerHour: 20,
    tokenRequestsPerMinute: 60,
    authorizePerMinute: 30,
    decisions: ['allow', 'deny'],
    checkOutcomes: ['ok', 'redirect', 'fatal'],
    // Query parameters of the authorize request, passed through unchanged by
    // the consent page (check: query string; decision: JSON body + decision).
    authorizeParams: [
      'response_type',
      'client_id',
      'redirect_uri',
      'code_challenge',
      'code_challenge_method',
      'scope',
      'state',
      'resource',
    ],
    fields: {
      authorizeCheck: [
        'outcome',
        'client_name',
        'redirect_host',
        'loopback_only',
        'scopes',
      ],
      authorizeCheckRedirect: ['outcome', 'error', 'redirect_to'],
      authorizeCheckFatal: ['outcome', 'error'],
      authorizeDecision: ['redirect_to'],
      // The decision's 400 body (fatal only).
      authorizeError: ['statusCode', 'error', 'message', 'fatal'],
      grant: [
        'id',
        'client_name',
        'redirect_host',
        'created_at',
        'last_used_at',
      ],
    },
  },
  /**
   * Shared tasks (FEAT-09a). The project owner and every member add, edit,
   * assign and complete the project's tasks; the owner deletes any, a member
   * only their own (`can_delete`). "My tasks" and every dashboard stat follow
   * the responsible person, COALESCE(assignee_id, user_id); `user_id` is the
   * creator.
   */
  tasks: {
    // Event type on the notifications SSE stream (/notifications/sse) when a
    // task in a shared project changed. Data {"project_id"} (fields.tasksEvent),
    // no notification id, no task text. Refetch the project's tasks and
    // getTasksByUser on it.
    sseEventType: 'tasks',
    messages: {
      // FEAT-33
      badStart: 'The start day must be on or before the due date.',
    },
    fields: {
      // Added to every row of getTasksByUser, getTasksByProj and the
      // assignee route (all additions; old fields unchanged).
      sharing: [
        'user_id',
        'creator_username',
        'assignee_id',
        'assignee_username',
        'can_delete',
      ],
      // getTasksByUser rows and the assignee route's row also carry these.
      userRowExtra: [
        'project_id',
        'project_title',
        'project_owner_username',
        'template_id',
        'subInstances',
      ],
      assigneeBody: ['assignee_id'],
      tasksEvent: ['project_id'],
      // R3a: on every row of getTasksByUser, getTasksByProj and the assignee
      // route. ISO string when the task is Complete (when it became Complete),
      // else null.
      completion: ['completedAt'],
      // FEAT-15a: on every row of getTasksByUser, getTasksByProj and the
      // assignee route. The board's manual order key (see boards),
      // or null until the board is first reordered.
      board: ['position'],
      // FEAT-22a: the viewer's own star, private to them, on every row of
      // getTasksByUser, getTasksByProj, the assignee route and tasksStarred.
      // starredAt is an ISO string or null. A repeating task is starred as a
      // series: every copy carries it.
      star: ['starred', 'starredAt'],
      starBody: ['starred'],
      starResult: ['task_id', 'template_id', 'starred', 'starredAt'],
      // FEAT-26: the viewer's own tags on it (ids, see `tags`), in the order
      // picked, on the same rows as `star`. A repeating task is tagged as a series.
      tags: ['tags'],
      // FEAT-29: on the same rows as `tags`: null without comments, else
      // {count, unread, last: {id, user_id, username, body (first 200
      // characters), files (how many), mentions, created_at}}. `last` is the newest, or a new
      // one that mentions the viewer. A series' rows carry the series'.
      comments: ['comments'],
      commentSummary: ['count', 'unread', 'last'],
      // FEAT-31: on the same rows: null without files, else {count, images,
      // first}: `first` is the id of the first picture, or null. Counts the
      // description's and the comments' (the ones the viewer may read).
      files: ['files'],
      fileSummary: ['count', 'images', 'first'],
      // FEAT-32: on the same rows: null without links, else links.fields.summary
      links: ['links'],
      // FEAT-33: on the same rows: its first day (local midnight, ISO) or null.
      // Taken by PATCH /tasks/:task_id and, for a one-off task, by create; only
      // with a due date on or after it. A new due date before it drops it.
      start: ['start_date'],
      // FEAT-15a: getTasksByProj rows now also carry the sub-tasks, as
      // getTasksByUser rows do (a board card shows "done/total").
      projectRow: ['subInstances'],
      // BUG-10: getTasksByProj?repeats=series (optional &tz=IANA zone) shows
      // one row per repeating task, not one per date: its copy for today,
      // else the next one. Those rows come after the others and carry
      // `template_id` and `repeat` {template_id, every Day|Week|Month, days
      // (Week) or null, month_day (Month) or null, occurrence_date, due_today,
      // done_today, next_date, missed [{task_id, date}] (open copies of the
      // last 7 days)}; other rows carry both as null. Without `repeats` the
      // list is unchanged. Any other value of `repeats` is 400.
      series: ['template_id', 'repeat'],
      seriesQuery: { repeats: 'series', missedDays: 7 },
    },
  },
  /**
   * Boards (FEAT-15a): a project shown as a column of its tasks.
   * Manual order: getTasksByProj rows come in board order: `position`
   * ascending in byte order (COLLATE "C"; plain JS string comparison
   * agrees), nulls first, then newest first; Complete rows last. Moving:
   * routes.taskPosition puts the task right after `beforeId` (the task above
   * it), else right before `afterId` (the task below it), else at the top;
   * both must be on `projectId`'s board (400 messages.neighbourNotOnBoard).
   * Reordering is open to everyone who can edit the task; moving to another
   * board only to its creator (403, as FEAT-09a), and it clears the
   * assignee; a repeating task's occurrence stays on its board (400
   * messages.recurringStaysOnBoard). A task lands inside its own group (open
   * or Complete): a neighbour from the other group puts an open task at the
   * bottom of the open tasks and a Complete one at the top of the Complete
   * ones. FEAT-28: `projectId` null takes the task out of its project (its
   * creator only; `project_id` and `position` come back null). Filters: one saved set per board per user; PUT replaces it; `q`
   * may not hold a NUL or a broken surrogate (400).
   */
  /**
   * FEAT-16a/b bulletin dashboard (handover phases 2 and 3). One layout per
   * account. `wide` is the free grid from 900 px: x 0..cols-1, y 0..maxRows-1,
   * w x h inside the type's min/max, inside the grid, no overlaps; every
   * type but `repeatable` at most once. `phone` is the order, size and hidden
   * flag below 900 px: ids of `wide`, each once (GET appends missing ones in
   * reading order). FEAT-16g: GET repairs a stored layout made under older
   * sizes (each widget clamped to its type's min/max, then pushed down past
   * any overlap) instead of falling back to the default. Stickers float in px
   * over the 1040 px board (x, y the top
   * left corner); z < 0 is behind the widgets, z > 0 in front. Limits are the
   * same for every account while the app is free.
   */
  bulletin: {
    // FEAT-16g: 10 px gaps (design A "Reflow")
    grid: { cols: 12, rowHeight: 80, gap: 10, maxRows: 40, width: 1040 },
    // [w, h] in cells: default, min, max
    widgets: {
      taskBoard: { default: [6, 4], min: [3, 4], max: [6, 8] },
      trend: { default: [6, 2], min: [6, 2], max: [8, 4] },
      distribution: { default: [3, 3], min: [3, 2], max: [4, 4] },
      // 4 rows so the flame is never cut
      streak: { default: [3, 4], min: [3, 4], max: [6, 4] },
      month: { default: [6, 4], min: [6, 4], max: [6, 5] },
      wins: { default: [12, 2], min: [8, 2], max: [12, 2] },
      board: { default: [3, 6], min: [3, 4], max: [4, 8] },
      focus: { default: [3, 2], min: [3, 2], max: [4, 3] },
      note: { default: [3, 2], min: [2, 2], max: [4, 4] },
      text: { default: [4, 1], min: [2, 1], max: [12, 4] },
    },
    widgetTypes: [
      'taskBoard',
      'trend',
      'distribution',
      'streak',
      'month',
      'wins',
      'board',
      'focus',
      'note',
      'text',
    ],
    // may appear more than once (board: one per project)
    repeatable: ['board', 'note', 'text'],
    maxWidgets: 30,
    idPattern: '^[A-Za-z0-9_-]{1,40}$',
    noteMax: 500,
    // FEAT-16g text widget: config {text (<= noteMax), style, align, color, card}
    textStyles: ['heading', 'quote', 'label', 'hand'],
    textAligns: ['left', 'center'],
    textColors: ['ink', 'accent', 'blue', 'red'],
    // the layout a new account sees; phone follows reading order
    defaultWide: [
      { id: 'wins', type: 'wins', x: 0, y: 0, w: 12, h: 2 },
      { id: 'taskBoard', type: 'taskBoard', x: 0, y: 2, w: 6, h: 4 },
      { id: 'trend', type: 'trend', x: 6, y: 2, w: 6, h: 2 },
      { id: 'streak', type: 'streak', x: 6, y: 4, w: 3, h: 4 },
      { id: 'focus', type: 'focus', x: 9, y: 4, w: 3, h: 2 },
      { id: 'month', type: 'month', x: 0, y: 6, w: 6, h: 4 },
      { id: 'note', type: 'note', x: 9, y: 6, w: 3, h: 2 },
      { id: 'distribution', type: 'distribution', x: 6, y: 8, w: 3, h: 3 },
    ],
    phoneSizes: ['full', 'half'],
    backgroundKinds: ['theme', 'pattern', 'image'],
    // drawn from the current theme's tokens, so all six modes keep contrast
    backgroundThemes: ['wash', 'warm', 'cool', 'deep'],
    backgroundPatterns: ['dots', 'grid', 'lines', 'confetti'],
    sticker: { minSize: 48, maxSize: 240, rotateMax: 180, zMax: 50 },
    maxStickers: 10,
    uploadKinds: ['sticker', 'background'],
    // bytes, pixels per side, files kept per account, accepted types
    uploadLimits: {
      sticker: {
        bytes: 1048576,
        pixels: 2048,
        count: 10,
        types: ['image/png'],
      },
      background: {
        bytes: 5242880,
        pixels: 8192,
        count: 5,
        types: ['image/jpeg', 'image/png'],
      },
    },
    // files live in the FE's Vercel Blob store under bulletin/<userId>/
    uploadHostSuffix: '.public.blob.vercel-storage.com',
    uploadPathPrefix: 'bulletin',
    // OPS-11: the FE's daily sweep deletes files in the bulletin folder that
    // no record uses and that are older than graceHours
    uploadSweep: { referencedMax: 1000, graceHours: 24 },
    messages: {
      stale: 'Your layout changed somewhere else. Reload to see it.',
      uploadLimit:
        'You have reached the limit for this kind of image. Delete one first.',
      uploadInternalOnly: 'Uploads go through the website.',
      uploadNotFound: 'Upload not found.',
    },
    fields: {
      layout: ['wide', 'phone', 'background', 'stickers', 'version'],
      widget: ['id', 'type', 'x', 'y', 'w', 'h', 'config'],
      textConfig: ['text', 'style', 'align', 'color', 'card'],
      phoneItem: ['id', 'size', 'hidden'],
      background: ['kind', 'value', 'soften'],
      sticker: ['id', 'uploadId', 'x', 'y', 'size', 'rotate', 'z'],
      upload: ['id', 'kind', 'url', 'bytes', 'width', 'height', 'createdAt'],
      uploadBody: ['kind', 'url', 'bytes', 'width', 'height'],
    },
  },
  /**
   * FEAT-25 repeat options. A rule is an iCal RRULE in the exact form of
   * `src/task/repeat-rule.ts` (the FE has the same file): FREQ, INTERVAL
   * 1-99, BYDAY, BYMONTHDAY, BYSETPOS, BYMONTH, then COUNT 1-99 or UNTIL (a
   * local date, included). POST /tasks/create takes `repeat` {rrule, start}
   * with isRecurring true, in place of repeat_every, repeat_days, start_date
   * and end_date, which still work. PATCH /tasks/:task_id/repeat {rrule,
   * start} starts or changes the repeating for the days ahead (done and past
   * copies stay) and {rrule: null} stops it; the task's creator or the project
   * owner only (403). A start before `min_start` is moved to it. Series rows
   * also carry `rrule` and `progress` ({done, total} for COUNT, else null); a
   * series whose times are all done comes back as its last done copy.
   */
  repeat: {
    maxInterval: 99,
    maxCount: 99,
    messages: {
      badRule: 'This repeat schedule is not valid.',
      badStart: 'start must be a date like 2026-12-31.',
      noDates: 'This schedule ends before its first repeat.',
      taskDone: 'Reopen this task before you make it repeat.',
      forbidden:
        "Only the project owner or the task's creator can change how it repeats.",
    },
    fields: {
      body: ['rrule', 'start'],
      state: [
        'template_id',
        'rrule',
        'start',
        'date',
        'done',
        'counted',
        'min_start',
        'can_edit',
      ],
      progress: ['done', 'total'],
    },
  },
  boards: {
    sorts: ['manual', 'due', 'priority'],
    filterStatuses: ['Pending', 'Overdue', 'Complete'],
    // overdue, due today, due this week (Monday start, local), no due date
    dueFilters: ['overdue', 'today', 'week', 'none'],
    // shared boards: tasks assigned to me (COALESCE(assignee, creator)) or all
    assigneeFilters: ['anyone', 'me'],
    queryMax: 100,
    messages: {
      neighbourNotOnBoard: 'beforeId and afterId must be tasks on that board.',
      recurringStaysOnBoard:
        "A repeating task's occurrence can't move to another board.",
    },
    fields: {
      moveBody: ['projectId', 'beforeId', 'afterId'],
      moved: ['task_id', 'project_id', 'position', 'assignee_id'],
      saved: ['filters', 'sort'],
      filterSet: ['status', 'priority', 'due', 'assignee', 'q'],
    },
  },
  /**
   * My sort of each of my task lists (FEAT-23a), private to me. A list never
   * saved is `due`, `asc`. `asc` is soonest, low first, A to Z and oldest;
   * `desc` the reverse; `manual` ignores it. `order` is my whole manual order,
   * top first: kept while another field is chosen, replaced when sent (left
   * out: untouched; empty: cleared). Tasks missing from it are new to the
   * list and go on top. Ids that aren't mine or on the list are dropped.
   */
  sorts: {
    // and `project:<project_id>:up-next`
    lists: ['today', 'starred-everywhere'],
    sortFields: ['due', 'priority', 'title', 'newest', 'manual'],
    dirs: ['asc', 'desc'],
    orderMax: 2000,
    messages: { unknownList: 'Unknown list.' },
    fields: {
      saveBody: ['list', 'field', 'dir', 'order'],
      saved: ['list', 'field', 'dir', 'order'],
    },
  },
  /**
   * Tags (FEAT-26), private to me also on shared projects. A name is 1-30
   * letters, numbers, spaces, - and _ (namePattern, flag u), kept as typed
   * without its #, and mine only once whatever its case. POST /tasks/create
   * and taskTags take a task's tags as names, in order: a name I don't have
   * yet becomes a tag, in the first of `newColors` none of my tags has (then
   * the least used). `count` is my open tasks with it, a repeating one once.
   * A filter is one list's: `match` all (has all of them) or any.
   */
  tags: {
    colors: [
      'red',
      'orange',
      'yellow',
      'green',
      'teal',
      'blue',
      'purple',
      'gray',
    ],
    newColors: [
      'orange',
      'teal',
      'purple',
      'blue',
      'green',
      'red',
      'yellow',
      'gray',
    ],
    nameMax: 30,
    namePattern: '^(?=.*[\\p{L}\\p{N}])[\\p{L}\\p{M}\\p{N} _-]{1,30}$',
    perTaskMax: 10,
    perUserMax: 200,
    matches: ['all', 'any'],
    // and `project:<project_id>:up-next`, `project:<project_id>:board`
    lists: ['today', 'starred-everywhere'],
    messages: {
      badName: 'A tag is 1 to 30 letters, numbers, spaces, - or _.',
      tooMany: 'A task can have up to 10 tags.',
      limit: 'You have 200 tags. Delete or merge one first.',
      nameTaken: 'You already have a tag with this name.',
      mergeSelf: 'Pick another tag to merge into.',
      notFound: 'Tag not found',
      unknownList: 'Unknown list.',
    },
    fields: {
      all: ['tags', 'filters'],
      tag: ['id', 'name', 'color', 'count'],
      filter: ['list', 'tags', 'match'],
      taskTagsBody: ['tags'],
      taskTags: ['task_id', 'template_id', 'tags'],
      updateBody: ['name', 'color'],
      mergeBody: ['into'],
    },
  },
  /**
   * How I left each of my tables (FEAT-27), private to me: `all` or
   * `project:<project_id>`. A table never saved: open tasks, no other filter,
   * grouped by project (`all`) or not at all, `sort` null (the manual order).
   * A filter's `projects` are ids, `none` for tasks without a project.
   * `columns` is the order I chose; one missing from it goes in its usual
   * place, `width` null is its usual width.
   */
  tableViews: {
    lists: ['all'],
    statuses: ['open', 'done', 'all'],
    dueFilters: ['overdue', 'today', 'week', 'none'],
    groups: ['none', 'project', 'priority', 'due'],
    columns: [
      'done',
      'star',
      'title',
      'project',
      'priority',
      'due',
      'tags',
      'assignee',
      'subtasks',
      'repeat',
      // FEAT-29 to FEAT-32: hidden until the viewer shows it; can't be sorted by
      'comments',
      'description',
      'files',
      // FEAT-32: "Comes after"
      'after',
    ],
    hiddenByDefault: ['comments', 'description', 'files', 'after'],
    alwaysShown: ['done', 'title'],
    sortFields: [
      'title',
      'project',
      'priority',
      'due',
      'tags',
      'assignee',
      'subtasks',
      'repeat',
    ],
    projectsMax: 200,
    widthMin: 60,
    widthMax: 800,
    messages: { unknownList: 'Unknown list.' },
    fields: {
      saved: ['list', 'filters', 'group', 'sort', 'columns'],
      filters: ['status', 'priority', 'due', 'projects', 'tags', 'match'],
      sort: ['field', 'dir'],
      column: ['id', 'width', 'hidden'],
    },
  },
  /**
   * Comments and activity on a task (FEAT-29). Whoever may see the task reads
   * and writes them (404 otherwise). On a repeating task a comment is the
   * series' unless scope is `day`. Written while nobody else is on the project
   * (or without a project), a comment is `private`: only its author ever sees
   * it, also after the project is shared. Mentions: user ids of people on the
   * project whose `@username` is in the text; others are dropped. Editing is
   * the author's; deleting the author's and the project owner's.
   * Timeline: comments oldest first, the newest firstPage (or back to the
   * first new one, or to `around`), `earlier` how many come before; `before`
   * pages back. `activity` (oldest first, without `before` only) kinds:
   * created; title, priority, due, status, repeat (from/to strings or null);
   * assignee ({user_id, username} or null); project ({project_id, title} or
   * null; both null inside when the viewer can't open it); description (from
   * null, to {}: the text itself isn't kept); check (a line of its checklist,
   * {text, checked}); commentDeleted
   * (by its author, it mentioned someone) and commentRemoved (by the project
   * owner), both at the comment's own time.
   */
  comments: {
    bodyMax: 2000,
    mentionsMax: 20,
    firstPage: 6,
    pageSize: 20,
    pageMax: 100,
    activityMax: 200,
    undoMinutes: 10,
    perMinute: 30,
    filters: ['all', 'comments'],
    scopes: ['series', 'day'],
    // On /notifications/sse, as tasks.sseEventType; to everyone else on the project.
    sseEventType: 'task-comments',
    activityKinds: [
      'created',
      'title',
      'priority',
      'due',
      // FEAT-33: from and to are {start, due} or null
      'dates',
      'project',
      'assignee',
      'status',
      'repeat',
      'description',
      'check',
      // FEAT-35: from (not used) and to (kept) are sync.fields.side
      'clash',
      'commentDeleted',
      'commentRemoved',
    ],
    messages: {
      notFound: 'Comment not found',
      editForbidden: 'You can only edit your own comments.',
      deleteForbidden:
        'Only its author or the project owner can delete a comment.',
      undoGone: 'This comment can no longer be brought back.',
      idTaken: 'This comment could not be saved. Try again.',
    },
    fields: {
      timeline: ['task', 'filter', 'total', 'earlier', 'comments', 'activity'],
      task: [
        'task_id',
        'title',
        'project_id',
        'project_title',
        'template_id',
        'occurrence_date',
        'people',
      ],
      person: ['user_id', 'username', 'role'],
      comment: [
        'id',
        'user_id',
        'username',
        'body',
        'mentions',
        'created_at',
        'edited_at',
        'previous_body',
        'day_only',
        'private',
        'unread',
        // FEAT-31: [files.fields.commentFile]
        'files',
      ],
      activity: [
        'id',
        'kind',
        'user_id',
        'username',
        'from',
        'to',
        'created_at',
      ],
      // FEAT-31: files: ids added with in_comment; then body may be empty
      addBody: ['id', 'body', 'mentions', 'scope', 'files'],
      editBody: ['body', 'mentions'],
      event: ['project_id', 'task_id', 'template_id'],
    },
  },
  /**
   * FEAT-30 rich descriptions of tasks and projects. The text is Markdown:
   * "# " / "## " headings, "- ", "1. ", "- [ ] " / "- [x] " lists (two spaces
   * per level), "> ", ``` blocks, "---", **bold**, *italic*, ~~strike~~,
   * `code`, [text](url). One newline is a new line. `base` is the text the
   * edit started from: when the saved one is no longer that, nothing is
   * written and the answer is {saved: false} with the current text and who
   * saved it (`by`, a username, or null when unknown). The plain update
   * routes still write without a check.
   */
  descriptions: {
    // Event type on /notifications/sse: someone started or stopped editing.
    // Repeated every `editingSeconds` / 2 while they edit; older is over.
    sseEventType: 'description-editing',
    editingSeconds: 40,
    fields: {
      saveBody: ['description', 'base'],
      saved: ['saved', 'description', 'by'],
      editingEvent: ['task_id', 'username', 'editing'],
    },
  },
  /**
   * FEAT-35: changes made offline. A device compares `now` with the values it
   * started from: only a field changed on both sides is a clash, and the person
   * picks. `changes` has the last change of each kind by someone else (`kind`
   * as comments.activityKinds), `trashed` is null while it is a live task.
   * POST /tasks/create takes `task_id` (one-off tasks) and createSubTask
   * `taskSubInstance_id`: the same id again, by the same person, answers with
   * what it made before.
   */
  sync: {
    // newId('task') and newId('subTask') with a uuid v4
    taskId: `^task-${UUID_V4}$`,
    subTaskId: `^subTask-${UUID_V4}$`,
    clashFields: ['title', 'priority', 'description', 'dates'],
    sides: ['mine', 'theirs'],
    messages: {
      idTaken: 'This task could not be saved. Try again.',
      cantRestore: 'This task went to the trash with its project or series.',
    },
    fields: {
      now: [
        'task_id',
        'title',
        'description',
        'priority',
        'status',
        'due_date',
        'start_date',
        'changes',
        'trashed',
      ],
      change: ['kind', 'username', 'at'],
      trashed: ['username', 'mine', 'at', 'can_restore'],
      clashBody: ['field', 'kept', 'mine', 'theirs', 'by'],
      // `text` for a title, priority or description; `start` and `due` for dates
      side: ['field', 'side', 'by', 'text', 'start', 'due'],
    },
  },
  /**
   * FEAT-32: "this task comes after that one". Whoever may use both tasks may
   * link them, whoever may use one may take the link away. A link is between
   * two tasks (of a repeating task, one copy: the next starts free) and never
   * makes a circle. It stops nobody: a waiting task can still be done. On a
   * row, `after` is what the task comes after (the unfinished first, then the
   * last finished), `before` what it comes before, `ready_at` when the last one
   * it waited for was done (null while it waits). A linked task the viewer
   * can't open has null everywhere but `id` (the link's), `done` and `trashed`;
   * one in the trash blocks nothing.
   */
  links: {
    batchMax: 100,
    idsMax: 2000,
    perTask: 200,
    choicesMax: 30,
    undoMinutes: 10,
    messages: {
      circle: 'This would make a circle.',
      // after "<title> already comes after <title>."
      nothingChanged: 'Nothing was changed.',
      self: "A task can't come after itself.",
      full: 'A task can have up to 200 links.',
      undoGone: 'This link can no longer be brought back.',
    },
    fields: {
      summary: ['after', 'before', 'ready_at'],
      linked: [
        'id',
        'task_id',
        'title',
        'due_date',
        'project_id',
        'project_title',
        'done',
        'trashed',
      ],
      pair: ['before', 'after'],
      link: ['id', 'before', 'after'],
      // loop_before: it can't come before the asked tasks; loop_after: nor after
      choice: [
        'task_id',
        'title',
        'project_id',
        'project_title',
        'due_date',
        'assignee_username',
        'loop_before',
        'loop_after',
      ],
    },
  },
  /**
   * FEAT-31 files on a task. The bytes are in the FE's storage and only its
   * server route answers them, to people who may use the task. A file's place
   * in the description is a line of its text: `![words](file:ID)`, or
   * `![words](file:ID "small")` for a picture at half width; `words` is what
   * it shows (its name until someone describes it). A file of the description
   * with no line there reads after the text. A line whose file is gone, or
   * isn't there yet, reads as nothing. On a repeating task a file is the
   * series', and shows on the days whose text has it (and the day it was added to).
   */
  files: {
    maxBytes: 26214400,
    perTask: 50,
    perComment: 10,
    nameMax: 255,
    // what one person's files may add up to, the trash included
    storageBytes: 5368709120,
    storedMax: 200,
    perMinute: 60,
    pathPrefix: 'tasks',
    // by the end of the name
    types: {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      gif: 'image/gif',
      pdf: 'application/pdf',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ppt: 'application/vnd.ms-powerpoint',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      txt: 'text/plain',
      csv: 'text/csv',
    },
    messages: {
      notFound: 'File not found.',
      removeForbidden:
        'Only the person who added a file or the project owner can remove it.',
      taskFull: 'A task can have up to 50 files.',
      storageFull:
        "Storage is full. New files can't be added until some space is free.",
      idTaken: 'This file could not be added. Try again.',
    },
    fields: {
      file: [
        'id',
        'name',
        'mime',
        'bytes',
        'width',
        'height',
        'user_id',
        'username',
        'created_at',
        'comment_id',
        'can_remove',
      ],
      commentFile: ['id', 'name', 'mime', 'bytes', 'width', 'height'],
      storage: ['used', 'limit'],
      addBody: [
        'id',
        'task_id',
        'name',
        'mime',
        'bytes',
        'width',
        'height',
        'url',
        'in_comment',
      ],
      // task_* null when the task is in the trash
      stored: [
        'id',
        'name',
        'mime',
        'bytes',
        'created_at',
        'task_id',
        'task_title',
        'project_id',
        'trashed',
      ],
    },
  },
  /**
   * Projects list and project page (R3a). `status` is set by the owner
   * through routes.projectUpdate; `finishedAt` is set on the move to
   * finished and cleared when it leaves. Nothing is hidden server-side by
   * status. Endpoints with `tz` take an IANA zone name (default UTC; an
   * unknown one is 400). The week starts Monday 00:00 local; "this month" is
   * the local calendar month. Focus totals are always the viewer's own.
   */
  projects: {
    statuses: ['active', 'finished', 'archived'],
    roles: ['owner', 'member'],
    defaultTz: 'UTC',
    fields: {
      overview: ['projects', 'shared', 'counts', 'week'],
      // Rows of overview.projects (the caller's own) and the summary.
      overviewRow: [
        'project_id',
        'title',
        'description',
        'color',
        'colorLabel',
        'due_date',
        'createdAt',
        'status',
        'finishedAt',
        'total',
        'done',
        'nextTask',
        'focusMinutes',
      ],
      // overview.shared rows are overviewRow + these.
      sharedRowExtra: ['owner_username'],
      // overviewRow.nextTask when not null.
      nextTask: ['task_id', 'title', 'due_date'],
      counts: ['active', 'finished', 'archived', 'finishedThisMonth'],
      week: ['tasksDone', 'focusMinutes'],
      // The summary is overviewRow + these. taskSessions: {task_id: count}.
      summaryExtra: [
        'role',
        'owner_username',
        'open',
        'sessions',
        'lastWorkedAt',
        'taskSessions',
      ],
    },
  },
  /**
   * Notifications list (R4a). GET routes.notificationsList?limit=&cursor=&
   * filter=all|unread -> {status, data: fields.page}. Newest createdAt first.
   * The first page (no cursor) makes today's reminders and summary before it
   * answers. unread_count never depends on the filter. A row's createdAt is
   * its scheduled time (09:00 / 08:00 in the user's account.timeZone).
   */
  notifications: {
    filters: ['all', 'unread'],
    fields: {
      page: ['items', 'unread_count', 'next_cursor'],
      item: [
        'notif_id',
        'type',
        'title',
        'message',
        'read',
        'actionType',
        'actionTarget',
        'createdAt',
      ],
    },
    // Links the server-made kinds use (actionTarget). Anything else (older
    // rows: /achievements, /rewards, /tasks, ...) is no link.
    links: ['/projects/:project_id', '/dashboard', '/profileSettings'],
  },
  /**
   * The signed-in user's account (R4a), always the token's user. Errors:
   * 400 "Your current password isn't right." (password change), 400 "That
   * password isn't right." (delete), 400 class-validator messages for a bad
   * body, 401 without a token, 429 after 10 password checks in 15 minutes.
   * PATCH /user/update/:user_id with `password` is 400 "Use the
   * change-password form.". A deleted account is removed for good after
   * purgeAfterDays; until then its email and username stay taken.
   */
  account: {
    purgeAfterDays: 30,
    // 09:00 local: task reminders; 08:00 local: yesterday's summary.
    reminderHour: 9,
    summaryHour: 8,
    fields: {
      preferences: [
        'notifyTaskReminders',
        'notifyFocusFinished',
        'notifyDailySummary',
        'notifyWeeklyRecap',
        'timeZone',
        'passwordChangedAt',
        'createdAt',
        'monthReviewSeen',
        'dashboardMode',
        'shortcuts',
      ],
      // Booleans (never null), timeZone (IANA name, or null = UTC) and RD-5a
      // monthReviewSeen (dashboard.monthPattern, not after the current month
      // in the user's zone, or null): 400 `monthReviewSeen must be
      // YYYY-MM.` / `monthReviewSeen can't be in the future.` FEAT-16e
      // dashboardMode: dashboardModes or null (= legacy).
      preferencesBody: [
        'notifyTaskReminders',
        'notifyFocusFinished',
        'notifyDailySummary',
        'notifyWeeklyRecap',
        'timeZone',
        'monthReviewSeen',
        'dashboardMode',
        'shortcuts',
      ],
      passwordBody: ['currentPassword', 'newPassword'],
      passwordChanged: ['passwordChangedAt', 'otherSessionsEnded'],
      deleteBody: ['password'],
      deleted: ['deletedAt', 'purgeAfter'],
    },
  },
  /**
   * Recovery codes (FEAT-12a): reset a forgotten password without email.
   * A set is codesPerSet one-time codes, shown once (the create response is
   * the only time codes leave the server). A code is codeLength characters
   * of Crockford base32, shown as XXXX-XXXX-XXXX-XXXX; the server ignores
   * case, spaces and dashes and reads O as 0 and I/L as 1. Creating a set
   * needs the current password (400 "Your current password isn't right.",
   * 429 after 10 password checks in 15 minutes) and ends the old set.
   * Recover: `identifier` is a username or an email (one with `@` is an
   * email), trimmed; `newPassword` follows the signup rules. Every failure
   * (unknown or deleted account, wrong, used or no code) is 400
   * messages.recoverFailed; 5 failures in 15 minutes for one identifier lock
   * it for 15 minutes (429 messages.recoverLocked + Retry-After), and 10
   * requests in 15 minutes per client are 429 too. A success uses the code,
   * sets the password, ends every session and adds a notification.
   */
  recovery: {
    codesPerSet: 10,
    codeLength: 16,
    codeInputMax: 32,
    identifierMax: 200,
    messages: {
      recoverFailed: "That username or email and recovery code don't match.",
      recoverLocked: 'Too many tries. Wait 15 minutes and try again.',
    },
    fields: {
      // createdAt: ISO of the current set, null when there is none
      status: ['total', 'remaining', 'createdAt'],
      createBody: ['currentPassword'],
      created: ['codes', 'createdAt'],
      recoverBody: ['identifier', 'code', 'newPassword'],
      recovered: ['remaining'],
    },
  },
  /**
   * Password reset by email (FEAT-02a), sent through Brevo. GET
   * routes.authPasswordReset says whether it is on (`emailEnabled`). A
   * request always answers 202 messages.requested (unknown or deleted
   * account, the per-account cap of requestsPerHour, a send failure), and
   * 503 messages.unavailable only when email is off; 5 per 15 minutes per
   * client. The link is FRONTEND_URL + linkPath + '#token=<token>' (the
   * fragment never reaches a server); it works once, within linkMinutes,
   * and a newer link makes the older ones fail. Confirm: `token` is
   * base64url (at most tokenMax), `newPassword` follows the signup rules;
   * every failure is 400 messages.confirmFailed; 10 per 15 minutes per
   * client. A success sets the password, ends every session and adds a
   * notification.
   */
  /**
   * FEAT-13a: email verification. A link (FRONTEND_URL + linkPath +
   * '#token=...') is sent on signup and on resend; it works once for
   * linkHours, and a newer link ends the older ones. requestsPerHour counts
   * every link made for the account (signup included). Unverified accounts
   * are not blocked: the FE shows a banner.
   */
  /**
   * FEAT-04a/04d: sign in with Google or Discord (OAuth 2.0 authorization
   * code; Google also PKCE). A provider is on only when its client id and
   * secret are set on the server. The provider sends the browser back to
   * FRONTEND_URL + callbackPath + '/<provider>' with `code` and `state`;
   * the state works once, for stateMinutes, on this server instance only.
   * Sign in: a connected account signs in; else an account whose email is
   * confirmed and matches the provider's confirmed email is connected and
   * signed in; else a new account is made (the provider must confirm the
   * email). An existing account with an unconfirmed matching email is 409
   * messages.emailInUse (sign in with the password, then connect in
   * Settings). `hasPassword` is false for an account made this way until a
   * password reset (Settings sends the reset email for it); such an account
   * cannot remove its last connection, and deletes itself by signing in with
   * a connected provider again (routes.accountDeleteSocial*).
   * FEAT-04c Facebook: Facebook confirms no email for us, so a Facebook
   * email never connects to an existing account (409 messages.emailInUse);
   * a new account made with it starts unconfirmed (the FEAT-13 banner and
   * link), and no email at all is 400 messages.emailMissing. An email reset
   * link used on an unconfirmed account disconnects its outside sign-ins
   * (whoever owns the inbox takes the account back).
   */
  social: {
    providers: ['google', 'discord', 'facebook'],
    callbackPath: '/auth/callback',
    stateMinutes: 10,
    stateMax: 64,
    codeMax: 2048,
    labels: { google: 'Google', discord: 'Discord', facebook: 'Facebook' },
    messages: {
      unknownProvider: "That sign-in option isn't available.",
      stateInvalid: 'This sign-in has expired. Please try again.',
      providerFailed:
        "We couldn't reach the sign-in service. Please try again.",
      emailUnverified:
        "That account has no confirmed email, so we can't make a Get It Done account with it.",
      emailMissing:
        "That account didn't share an email, so we can't make a Get It Done account with it. Sign up with your email, then connect it in Settings.",
      emailInUse:
        'An account already uses this email. Sign in with your password, then connect this sign-in option in Settings.',
      identityTaken:
        'That account is already connected to another Get It Done account.',
      providerAlreadyLinked:
        'You already connected an account for this sign-in option. Disconnect it first.',
      linked: 'Connected.',
      unlinked: 'Disconnected.',
      lastSignIn:
        'This is your only way to sign in. Set a password first (Settings, Password), then disconnect it.',
      wrongAccount: 'This sign-in was started by another account.',
      wrongIdentity:
        "That isn't the account connected to this Get It Done account.",
    },
    fields: {
      providers: ['providers'],
      startBody: ['rememberMe'],
      started: ['url', 'state'],
      callbackBody: ['code', 'state'],
      // outcome: signedIn (connected account) | linked (matched by confirmed
      // email, now connected) | created (new account)
      signedIn: ['outcome', 'provider'],
      linked: ['provider', 'email'],
      // items: [{provider, email, connectedAt}]; providers: the configured ones
      connected: ['items', 'providers', 'hasPassword'],
      connectedItem: ['provider', 'email', 'connectedAt'],
    },
  },
  /**
   * FEAT-06: in-app feedback. POST routes.feedbackCreate stores one row in
   * `feedback` (the signed-in user, a category, the message and the page it
   * was sent from). `page` is an app path, never a full URL.
   */
  feedback: {
    categories: ['bug', 'idea', 'other'],
    messageMin: 3,
    messageMax: 2000,
    pageMax: 200,
    perHour: 10,
    messages: {
      received: 'Thanks! Your feedback was sent.',
    },
    fields: {
      body: ['category', 'message', 'page'],
      created: ['id', 'createdAt'],
    },
  },
  /**
   * FEAT-21a: deleting a task, a repeating series (delete all) or a project
   * moves it to the deleter's trash for `days`; after that it is removed for
   * good (hourly while awake, plus the FE's daily cron). Delete answers carry
   * `trash_id` for an Undo (= restore). Sub-tasks and a skipped repeating day
   * never go to the trash.
   */
  trash: {
    days: 30,
    // file (FEAT-31): its id is the file's, its title the file's name
    kinds: ['task', 'series', 'project', 'file'],
    listMax: 200,
    messages: {
      notFound: 'That item is no longer in the trash.',
      restored: 'Restored.',
      deleted: 'Deleted for good.',
      taskInTrash: 'Its task is in the trash. Restore the task first.',
      parentInTrash: 'Its project is in the trash. Restore the project first.',
      seriesInTrash:
        'Its repeating task is in the trash. Restore the repeating task first.',
    },
    fields: {
      // project_title: the task's project (tasks and series), or null;
      // count: tasks deleted with it (series and project), else null
      item: [
        'id',
        'kind',
        'title',
        'trashedAt',
        'purgeAt',
        'project_id',
        'project_title',
        'due_date',
        'count',
      ],
      restored: ['id', 'kind', 'project_id', 'task_id', 'template_id'],
    },
  },
  /**
   * ANL-01: the admin analytics dashboard. Counts and trends only: no
   * per-user rows, emails, ids, IPs, task text or anyone's own activity.
   * Days are UTC dates. A group of 1 to minGroup-1 people (a source, a
   * method, a cohort, a feature) shows no number (null, `small: true`);
   * totals still count them. `ref` is the source saved at signup (?ref=,
   * utm_source or the referring site), `campaign` its utm_campaign.
   * Range: `days` (1..daysMax, ending today) or `from` + `to` (UTC dates,
   * to <= today, at most daysMax days); `compare=1` adds the same-length
   * window just before as `previous*`.
   */
  analytics: {
    daysDefault: 30,
    daysMax: 365,
    rollupBackfillDays: 730,
    minGroup: 5,
    cohortWeeks: 8,
    retentionDays: [1, 7, 30],
    activationHours: 24,
    feedbackLimitDefault: 20,
    feedbackLimitMax: 100,
    feedbackQueryMax: 100,
    jobRunsMax: 10,
    jobRunsKeepDays: 90,
    refMax: 40,
    refPattern: '^[a-z0-9][a-z0-9._-]{0,39}$',
    signupMethods: ['email', 'google', 'discord', 'facebook'],
    emailKinds: ['verify', 'reset'],
    jobs: ['trash_purge', 'analytics_rollup'],
    // daily_counters events (bumped where they happen; never a user id)
    events: [
      'active_user',
      'login_failed',
      'rate_limited',
      'email_sent_verify',
      'email_failed_verify',
      'email_sent_reset',
      'email_failed_reset',
      'search',
      'trash_purge_run',
      'trash_purged',
    ],
    features: [
      'bulletin',
      'legacy',
      'boards',
      'repeating',
      'pomodoro',
      'search',
    ],
    messages: {
      badRange:
        'Pick days 1-365, or from and to (YYYY-MM-DD, at most 365 days, not after today).',
      feedbackNotFound: 'That feedback no longer exists.',
    },
    fields: {
      range: ['from', 'to', 'days'],
      // every analytics answer (feedback too) carries these
      meta: ['range', 'previousRange', 'asOf', 'closedThrough'],
      growth: [
        'range',
        'previousRange',
        'asOf',
        'closedThrough',
        'totals',
        'previousTotals',
        'series',
        'previousSeries',
        'methods',
        'sources',
        'campaigns',
      ],
      totals: [
        'users',
        'usersAtStart',
        'verified',
        'verifiedRate',
        'signupsInRange',
      ],
      growthDay: ['date', 'signups'],
      // count null + small true: a group of 1..minGroup-1
      method: ['method', 'count', 'rate', 'verifiedRate', 'small'],
      // the last row may be {ref: 'other', count: null, groups: n}: small groups
      source: ['ref', 'count', 'rate', 'groups'],
      engagement: [
        'range',
        'previousRange',
        'asOf',
        'closedThrough',
        'active',
        'previousActive',
        'series',
        'previousSeries',
        'activation',
        'previousActivation',
        'retention',
        'features',
      ],
      active: ['dau', 'wau', 'mau', 'stickiness'],
      engagementDay: [
        'date',
        'dau',
        'wau',
        'mau',
        'tasksCreated',
        'tasksCompleted',
      ],
      activation: ['cohort', 'activated', 'rate'],
      // day share null: not reached yet, or small (then small: true)
      cohort: ['week', 'size', 'day1', 'day7', 'day30', 'small'],
      // users: active users in range using it, rate over active users;
      // search: a count of search requests in range, users null
      feature: ['key', 'users', 'rate', 'count', 'small'],
      health: [
        'range',
        'previousRange',
        'asOf',
        'closedThrough',
        'series',
        'previousSeries',
        'email',
        'runs',
        'storage',
      ],
      healthDay: [
        'date',
        'loginFailed',
        'rateLimited',
        'emailSent',
        'emailFailed',
        'trashPurgeRuns',
        'trashPurged',
      ],
      email: ['kind', 'sent', 'failed', 'failRate'],
      runs: ['job', 'inRange', 'ok', 'failed', 'latest'],
      run: ['startedAt', 'items', 'ms', 'ok'],
      storage: [
        'stickers',
        'backgrounds',
        'uploadBytes',
        'uploadCapBytes',
        'databaseBytes',
        'databaseCapBytes',
        'maxStickersPerUser',
      ],
      feedback: [
        'range',
        'previousRange',
        'asOf',
        'closedThrough',
        'total',
        'counts',
        'unread',
        'newInRange',
        'previousNewInRange',
        'items',
      ],
      feedbackItem: ['id', 'category', 'message', 'createdAt', 'read'],
    },
  },
  emailVerification: {
    linkHours: 24,
    requestsPerHour: 3,
    tokenMax: 64,
    linkPath: '/verify-email',
    messages: {
      sent: 'A new confirmation link is on its way. Check your inbox.',
      alreadyVerified: 'Your email is already confirmed.',
      capped: "You've asked for 3 links this hour. Try again later.",
      unavailable: "Email confirmation isn't available right now.",
      confirmFailed:
        'This confirmation link is invalid or has expired. Sign in and ask for a new one.',
    },
    fields: {
      status: ['verified', 'emailEnabled'],
      confirmBody: ['token'],
      confirmed: ['alreadyVerified'],
      resent: ['alreadyVerified'],
    },
  },
  passwordReset: {
    linkMinutes: 30,
    requestsPerHour: 3,
    tokenMax: 64,
    emailMax: 200,
    linkPath: '/reset-password',
    messages: {
      requested: 'If an account uses that email, a reset link is on its way.',
      unavailable: "Email reset isn't available right now.",
      confirmFailed:
        'This reset link is invalid or has expired. Ask for a new one.',
    },
    fields: {
      status: ['emailEnabled'],
      requestBody: ['email'],
      confirmBody: ['token', 'newPassword'],
    },
  },
  /**
   * Focus sessions (R3a). POST routes.focusSessionCreate, idempotent on
   * `clientId` (a uuid the client makes once per session): 201 when stored,
   * 200 with the stored row on a repeat. `projectId` comes from the task,
   * never from the body. A task the caller cannot see is 404.
   */
  focus: {
    minutesMin: 1,
    minutesMax: 180,
    // startedAt and endedAt: at most this far in the future / the past.
    futureSkewMinutes: 5,
    maxAgeDays: 7,
    fields: {
      body: ['clientId', 'startedAt', 'endedAt', 'minutes', 'taskId'],
      session: ['id', 'clientId', 'minutes', 'taskId', 'projectId', 'endedAt'],
    },
  },
  /**
   * Project chat (FEAT-05). REST responses are `{ status: 'success', data }`.
   * The socket only receives; sending goes through REST.
   */
  chat: {
    // Relative to NEXT_PUBLIC_API_URL, like `routes` (the server path is /api/chat/ws).
    wsPath: '/chat/ws',
    authTimeoutMs: 5000,
    closeCodes: { unauthorized: 4401 },
    messagesPerMinute: 30,
    maxRoomsPerSocket: 50,
    // Client -> server frames: {"type":"auth","token"}, {"type":"join","project_id"}, {"type":"leave","project_id"}
    clientFrames: ['auth', 'join', 'leave'],
    // Server -> client frames: {"type", "data"}; message.created data is a
    // `message`, message.deleted data is {id, project_id}, the same as REST.
    serverEvents: [
      'ready',
      'joined',
      'left',
      'removed',
      'message.created',
      'message.deleted',
      'error',
    ],
    errorCodes: ['NOT_FOUND', 'BAD_FRAME', 'TOO_MANY_ROOMS'],
    // FEAT-08a: per-project unread counts stop here (the FE shows "99+").
    unreadCap: 100,
    // FEAT-08a: event type on the notifications SSE stream
    // (/notifications/sse) when the user's chat unread counts changed. Its
    // data is {"project_id"} (fields.unreadEvent). It carries no notification
    // id: Nest numbers id-less frames itself (like `ping`), so Last-Event-ID is
    // not a notification id and is not used. Refetch chatUnread on it.
    sseEventType: 'chat',
    // Exact keys of each response object.
    fields: {
      member: ['user_id', 'username', 'fullname'],
      members: ['owner', 'members'],
      sharedProject: ['project_id', 'title', 'color', 'owner_username'],
      message: [
        'id',
        'project_id',
        'user_id',
        'username',
        'body',
        'created_at',
      ],
      messagesPage: ['items', 'next_cursor'],
      memberRemoved: ['project_id', 'user_id'],
      messageDeleted: ['id', 'project_id'],
      unread: ['items', 'total'],
      unreadItem: ['project_id', 'unread_count'],
      readPoint: ['project_id', 'last_read_at'],
      unreadEvent: ['project_id'],
    },
  },
} as const;

export type ApiContract = typeof API_CONTRACT;
