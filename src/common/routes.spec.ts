import 'reflect-metadata';
import { TaskSyncController } from '../task/task-sync.controller';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { TaskController } from '../task/task.controller';
import { TagController } from '../task/tag.controller';
import { TaskCommentController } from '../task/task-comment.controller';
import { TableViewController } from '../task/table-view.controller';
import { NotificationsController } from '../notifications/notifications.controller';
import { ChatController } from '../chat/chat.controller';
import { TokensController } from '../tokens/tokens.controller';
import { OAuthApiController } from '../oauth/oauth-api.controller';
import { ProjectsController } from '../projects/projects.controller';
import { FocusController } from '../focus/focus.controller';
import { AccountController } from '../user/account.controller';
import { TaskFileController } from '../task/task-file.controller';
import { TaskLinkController } from '../task/task-link.controller';
import { ReviewController } from '../task/review.controller';
import { RecoveryController } from '../user/recovery.controller';
import { PasswordResetController } from '../user/password-reset.controller';
import {
  AccountEmailVerificationController,
  VerifyEmailController,
} from '../user/email-verification.controller';
import {
  DashboardLayoutController,
  InternalUploadsController,
  UploadsController,
} from '../bulletin/bulletin.controller';
import {
  IdentitiesController,
  SocialAuthController,
  SocialDeleteController,
} from '../social/social.controller';
import { FeedbackController } from '../feedback/feedback.controller';
import { SearchController } from '../search/search.controller';
import {
  InternalTrashController,
  TrashController,
} from '../trash/trash.controller';
import { InternalAnalyticsController } from '../analytics/analytics.controller';
import { API_CONTRACT } from './api-contract';

/**
 * Ties the paths the FE calls (API_CONTRACT.routes) to the real controller
 * routes, and pins the canonical lowercase form.
 */
function pathOf(target: object, what: string): string {
  const p: unknown = Reflect.getMetadata(PATH_METADATA, target);
  if (typeof p !== 'string') {
    throw new Error(
      `${what}: PATH_METADATA must be a string, got ${JSON.stringify(p)}`,
    );
  }
  return p;
}

type Ctl =
  | typeof TaskSyncController
  | typeof TaskLinkController
  | typeof TaskFileController
  | typeof TaskCommentController
  | typeof TableViewController
  | typeof TagController
  | typeof TaskController
  | typeof NotificationsController
  | typeof ChatController
  | typeof TokensController
  | typeof OAuthApiController
  | typeof ProjectsController
  | typeof FocusController
  | typeof AccountController
  | typeof ReviewController
  | typeof RecoveryController
  | typeof PasswordResetController
  | typeof AccountEmailVerificationController
  | typeof VerifyEmailController
  | typeof DashboardLayoutController
  | typeof UploadsController
  | typeof InternalUploadsController
  | typeof SocialAuthController
  | typeof IdentitiesController
  | typeof SocialDeleteController
  | typeof FeedbackController
  | typeof SearchController
  | typeof TrashController
  | typeof InternalTrashController
  | typeof InternalAnalyticsController;

function routeOf(controller: Ctl, method: string) {
  const handler = Object.getOwnPropertyDescriptor(controller.prototype, method)
    ?.value as object;
  const controllerPath = pathOf(controller, controller.name);
  const methodPath = pathOf(handler, `${controller.name}.${method}`).replace(
    /^\/+|\/+$/g,
    '',
  );
  return {
    path: `/${controllerPath.replace(/^api\//, '')}${methodPath ? `/${methodPath}` : ''}`,
    verb: Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod,
  };
}

describe('API_CONTRACT.routes', () => {
  const cases: [
    keyof typeof API_CONTRACT.routes,
    Ctl,
    string,
    RequestMethod,
  ][] = [
    ['taskStatus', TaskController, 'updateTaskStatus', RequestMethod.PATCH],
    [
      'subTaskStatus',
      TaskController,
      'updateSubTaskStatus',
      RequestMethod.PATCH,
    ],
    ['notificationsList', NotificationsController, 'list', RequestMethod.GET],
    ['notificationRead', NotificationsController, 'read', RequestMethod.PATCH],
    [
      'notificationsReadAll',
      NotificationsController,
      'readAll',
      RequestMethod.PATCH,
    ],
    ['chatMembersList', ChatController, 'listMembers', RequestMethod.GET],
    ['chatMemberAdd', ChatController, 'addMember', RequestMethod.POST],
    ['chatMemberRemove', ChatController, 'removeMember', RequestMethod.DELETE],
    ['chatSharedProjects', ChatController, 'sharedProjects', RequestMethod.GET],
    ['chatMessagesList', ChatController, 'listMessages', RequestMethod.GET],
    ['chatMessageSend', ChatController, 'sendMessage', RequestMethod.POST],
    [
      'chatMessageDelete',
      ChatController,
      'deleteMessage',
      RequestMethod.DELETE,
    ],
    ['chatUnread', ChatController, 'unreadCounts', RequestMethod.GET],
    ['chatMarkRead', ChatController, 'markRead', RequestMethod.PUT],
    ['tokensList', TokensController, 'list', RequestMethod.GET],
    ['tokenCreate', TokensController, 'create', RequestMethod.POST],
    ['tokenRevoke', TokensController, 'revoke', RequestMethod.DELETE],
    ['oauthAuthorizeCheck', OAuthApiController, 'check', RequestMethod.GET],
    ['oauthAuthorize', OAuthApiController, 'decide', RequestMethod.POST],
    ['oauthGrantsList', OAuthApiController, 'list', RequestMethod.GET],
    ['oauthGrantRevoke', OAuthApiController, 'revoke', RequestMethod.DELETE],
    ['taskAssignee', TaskController, 'setAssignee', RequestMethod.PATCH],
    ['taskPosition', TaskController, 'moveTask', RequestMethod.PATCH],
    ['taskRepeat', TaskController, 'setRepeat', RequestMethod.PATCH],
    ['taskTags', TaskController, 'setTags', RequestMethod.PUT],
    ['tags', TagController, 'all', RequestMethod.GET],
    ['tagFilters', TagController, 'saveFilter', RequestMethod.PUT],
    ['tagUpdate', TagController, 'update', RequestMethod.PATCH],
    ['tagMerge', TagController, 'merge', RequestMethod.POST],
    ['tagDelete', TagController, 'remove', RequestMethod.DELETE],
    ['tagTasks', TagController, 'tasks', RequestMethod.GET],
    ['taskComments', TaskCommentController, 'timeline', RequestMethod.GET],
    ['taskCommentAdd', TaskCommentController, 'add', RequestMethod.POST],
    ['taskCommentsRead', TaskCommentController, 'markRead', RequestMethod.POST],
    ['taskCommentEdit', TaskCommentController, 'edit', RequestMethod.PATCH],
    [
      'taskCommentDelete',
      TaskCommentController,
      'remove',
      RequestMethod.DELETE,
    ],
    [
      'taskCommentRestore',
      TaskCommentController,
      'restore',
      RequestMethod.POST,
    ],
    ['taskFiles', TaskFileController, 'list', RequestMethod.GET],
    ['taskFileAdd', TaskFileController, 'add', RequestMethod.POST],
    ['taskFileSource', TaskFileController, 'source', RequestMethod.GET],
    ['taskFileDelete', TaskFileController, 'remove', RequestMethod.DELETE],
    ['taskLinksAdd', TaskLinkController, 'add', RequestMethod.POST],
    ['taskLinksRemove', TaskLinkController, 'remove', RequestMethod.POST],
    ['taskLinksRestore', TaskLinkController, 'restore', RequestMethod.POST],
    ['taskLinkChoices', TaskLinkController, 'choices', RequestMethod.POST],
    ['filesMine', TaskFileController, 'mine', RequestMethod.GET],
    ['commentFilter', TaskCommentController, 'setFilter', RequestMethod.PUT],
    ['tableViews', TableViewController, 'all', RequestMethod.GET],
    ['tableViewsUpdate', TableViewController, 'save', RequestMethod.PUT],
    ['taskDescription', TaskController, 'saveDescription', RequestMethod.PUT],
    [
      'taskDescriptionEditing',
      TaskController,
      'descriptionEditing',
      RequestMethod.POST,
    ],
    [
      'projectDescription',
      ProjectsController,
      'saveDescription',
      RequestMethod.PUT,
    ],
    ['taskStar', TaskController, 'setStar', RequestMethod.PATCH],
    ['tasksStarred', TaskController, 'starred', RequestMethod.GET],
    ['taskSorts', TaskController, 'sorts', RequestMethod.GET],
    ['taskSortsUpdate', TaskController, 'saveSort', RequestMethod.PUT],
    ['tasksStreak', TaskController, 'getStreakCount', RequestMethod.GET],
    [
      'tasksDistributionMonths',
      TaskController,
      'getTaskDistributionMonths',
      RequestMethod.GET,
    ],
    ['tasksToday', TaskController, 'getToday', RequestMethod.GET],
    ['tasksMonth', TaskController, 'getMonth', RequestMethod.GET],
    ['reviewMonth', ReviewController, 'getMonth', RequestMethod.GET],
    ['projectUpdate', ProjectsController, 'update', RequestMethod.PATCH],
    ['projectsOverview', ProjectsController, 'overview', RequestMethod.GET],
    ['projectSummary', ProjectsController, 'summary', RequestMethod.GET],
    ['boardFilters', ProjectsController, 'getFilters', RequestMethod.GET],
    ['boardFiltersUpdate', ProjectsController, 'putFilters', RequestMethod.PUT],
    ['focusSessionCreate', FocusController, 'create', RequestMethod.POST],
    ['dashboardLayout', DashboardLayoutController, 'get', RequestMethod.GET],
    [
      'dashboardLayoutUpdate',
      DashboardLayoutController,
      'put',
      RequestMethod.PUT,
    ],
    ['uploadsList', UploadsController, 'list', RequestMethod.GET],
    ['uploadCreate', UploadsController, 'create', RequestMethod.POST],
    ['uploadDelete', UploadsController, 'remove', RequestMethod.DELETE],
    [
      'uploadsReferenced',
      InternalUploadsController,
      'referenced',
      RequestMethod.POST,
    ],
    ['search', SearchController, 'search', RequestMethod.GET],
    ['trashList', TrashController, 'list', RequestMethod.GET],
    ['trashRestore', TrashController, 'restore', RequestMethod.POST],
    ['trashDelete', TrashController, 'remove', RequestMethod.DELETE],
    ['trashPurge', InternalTrashController, 'purge', RequestMethod.POST],
    [
      'analyticsGrowth',
      InternalAnalyticsController,
      'growth',
      RequestMethod.GET,
    ],
    [
      'analyticsEngagement',
      InternalAnalyticsController,
      'engagement',
      RequestMethod.GET,
    ],
    [
      'analyticsHealth',
      InternalAnalyticsController,
      'health',
      RequestMethod.GET,
    ],
    [
      'analyticsFeedback',
      InternalAnalyticsController,
      'feedback',
      RequestMethod.GET,
    ],
    [
      'analyticsFeedbackRead',
      InternalAnalyticsController,
      'markRead',
      RequestMethod.POST,
    ],
    [
      'analyticsRollup',
      InternalAnalyticsController,
      'rollup',
      RequestMethod.POST,
    ],
    [
      'accountPreferences',
      AccountController,
      'getPreferences',
      RequestMethod.GET,
    ],
    [
      'accountPreferencesUpdate',
      AccountController,
      'updatePreferences',
      RequestMethod.PATCH,
    ],
    [
      'accountPassword',
      AccountController,
      'changePassword',
      RequestMethod.POST,
    ],
    ['accountDelete', AccountController, 'deleteAccount', RequestMethod.POST],
    [
      'accountRecoveryCodes',
      AccountController,
      'recoveryCodes',
      RequestMethod.GET,
    ],
    [
      'accountRecoveryCodesCreate',
      AccountController,
      'createRecoveryCodes',
      RequestMethod.POST,
    ],
    ['authRecover', RecoveryController, 'recover', RequestMethod.POST],
    ['authPasswordReset', PasswordResetController, 'status', RequestMethod.GET],
    [
      'authPasswordResetRequest',
      PasswordResetController,
      'request',
      RequestMethod.POST,
    ],
    [
      'authPasswordResetConfirm',
      PasswordResetController,
      'confirm',
      RequestMethod.POST,
    ],
    [
      'accountEmailVerification',
      AccountEmailVerificationController,
      'status',
      RequestMethod.GET,
    ],
    [
      'accountEmailVerificationResend',
      AccountEmailVerificationController,
      'resend',
      RequestMethod.POST,
    ],
    ['authVerifyEmail', VerifyEmailController, 'confirm', RequestMethod.POST],
    ['socialProviders', SocialAuthController, 'providers', RequestMethod.GET],
    ['socialStart', SocialAuthController, 'start', RequestMethod.POST],
    ['socialCallback', SocialAuthController, 'callback', RequestMethod.POST],
    ['identitiesList', IdentitiesController, 'list', RequestMethod.GET],
    ['identityStart', IdentitiesController, 'start', RequestMethod.POST],
    ['identityCallback', IdentitiesController, 'callback', RequestMethod.POST],
    ['identityRemove', IdentitiesController, 'remove', RequestMethod.DELETE],
    [
      'accountDeleteSocialStart',
      SocialDeleteController,
      'start',
      RequestMethod.POST,
    ],
    [
      'accountDeleteSocial',
      SocialDeleteController,
      'confirm',
      RequestMethod.POST,
    ],
    ['taskSync', TaskSyncController, 'now', RequestMethod.GET],
    ['taskSyncClash', TaskSyncController, 'clash', RequestMethod.POST],
    ['taskSyncRestore', TaskSyncController, 'restore', RequestMethod.POST],
    ['feedbackCreate', FeedbackController, 'create', RequestMethod.POST],
  ];

  it('lists exactly the contract routes', () => {
    expect(Object.keys(API_CONTRACT.routes).sort()).toEqual(
      cases.map(([k]) => k).sort(),
    );
  });

  for (const [key, controller, method, verb] of cases) {
    it(`${key} matches ${controller.name}.${method}`, () => {
      const route = routeOf(controller, method);
      expect(route.path).toBe(API_CONTRACT.routes[key]);
      expect(route.verb).toBe(verb);
    });

    it(`${key} is canonical lowercase apart from :params`, () => {
      const route = API_CONTRACT.routes[key];
      const plain = route.replace(/:\w+/g, '');
      // notif_id style params are removed above; the rest must be lowercase.
      expect(plain).toBe(plain.toLowerCase());
    });
  }
});
