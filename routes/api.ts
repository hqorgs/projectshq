import process from 'node:process'
import { route } from '@stacksjs/router'
import { assertGitHubKey } from '../app/Support/crypto'
import { editCard } from '../app/Support/edit-card'
import { setWorkspaceWebhookFanout } from '../app/Support/events'
import { createSprint, transitionSprint } from '../app/Support/sprints'
import { teamBoards, transferBoard } from '../app/Support/teams'
import { dispatchWorkspaceWebhooks } from '../app/Support/webhooks'

if (process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production')
  assertGitHubKey()

setWorkspaceWebhookFanout(dispatchWorkspaceWebhooks)

// Clients poll these. They carry a weak ETag, and an answer that has not changed is an empty 304.
const revalidated = { private: true, noCache: true }

// Health & version checks
route.get('/health', 'Actions/HealthAction')
route.get('/version', 'Actions/VersionAction')

// Authenticated workspace overview & bootstrap
route.get('/workspace', 'Actions/Workspace/ShowWorkspaceAction').cache(revalidated)
route.patch('/workspace', 'Actions/Workspace/UpdateWorkspaceAction')
route.get('/team/boards', request => teamBoards(request, false)).cache(revalidated)
route.post('/team/boards', request => teamBoards(request, true))
route.get('/workspace/transfer', request => transferBoard(request, false))
route.post('/workspace/transfer', request => transferBoard(request, true))
route.post('/team/members/:userId/board', 'Actions/Team/CreateMemberBoardAction')

// Boards
route.post('/boards', 'Actions/Boards/CreateBoardAction')
route.get('/boards/:boardId', 'Actions/Boards/ShowBoardAction').cache(revalidated)
route.patch('/boards/:boardId', 'Actions/Boards/UpdateBoardAction')
route.post('/boards/reorder', 'Actions/Boards/ReorderBoardsAction')
route.post('/boards/:boardId/unarchive', 'Actions/Boards/UnarchiveBoardAction')
route.delete('/boards/:boardId', 'Actions/Boards/DeleteBoardAction')

// Columns
route.post('/boards/:boardId/columns', 'Actions/Columns/CreateColumnAction')
route.post('/boards/:boardId/columns/reorder', 'Actions/Columns/ReorderColumnsAction')
route.patch('/columns/:columnId', 'Actions/Columns/UpdateColumnAction')
route.delete('/columns/:columnId', 'Actions/Columns/DeleteColumnAction')

// Cards
route.get('/boards/:boardId/cards', 'Actions/Cards/ListCardsAction')
route.post('/boards/:boardId/cards', 'Actions/Cards/CreateCardAction')
route.get('/cards/:cardId', 'Actions/Cards/ShowCardAction').cache(revalidated)
route.post('/cards/:cardId/relations', 'Actions/Cards/CreateRelationAction').rateLimit(60, 'minute')
route.delete('/cards/:cardId/relations/:relationId', 'Actions/Cards/DeleteRelationAction')
route.patch('/cards/:cardId', request => editCard(request, false))
route.post('/cards/:cardId/move', request => editCard(request, true))
route.get('/cards/:cardId/activities', 'Actions/Cards/ListActivitiesAction')
route.post('/cards/:cardId/archive', 'Actions/Cards/ArchiveCardAction')
route.post('/cards/:cardId/unarchive', 'Actions/Cards/UnarchiveCardAction')
route.post('/cards/:cardId/push-github', 'Actions/Cards/PushCardToGithubAction')
route.post('/cards/bulk', 'Actions/Cards/BulkUpdateCardsAction').rateLimit(60, 'minute').maxBodySize(256 * 1024)
route.post('/cards/:cardId/clone', 'Actions/Cards/CloneCardAction').rateLimit(60, 'minute')
route.delete('/cards/:cardId', 'Actions/Cards/DeleteCardAction')

// Checklists
route.post('/cards/:cardId/checklists', 'Actions/Checklists/CreateChecklistItemAction')
route.patch('/checklists/:itemId', 'Actions/Checklists/UpdateChecklistItemAction')
route.delete('/checklists/:itemId', 'Actions/Checklists/DeleteChecklistItemAction')

// Comments
route.get('/cards/:cardId/comments', 'Actions/Comments/ListCommentsAction')
route.post('/cards/:cardId/comments', 'Actions/Comments/CreateCommentAction')
route.patch('/comments/:commentId', 'Actions/Comments/UpdateCommentAction')
route.delete('/comments/:commentId', 'Actions/Comments/DeleteCommentAction')
route.post('/comments/:commentId/reactions', 'Actions/Comments/CreateReactionAction')
route.delete('/comments/:commentId/reactions/:emoji', 'Actions/Comments/DeleteReactionAction')

// Workspace Labels Catalog
route.get('/labels', 'Actions/Labels/ListLabelsAction').cache(revalidated)
route.post('/labels', 'Actions/Labels/CreateLabelAction')
route.patch('/labels/:labelId', 'Actions/Labels/UpdateLabelAction')
route.delete('/labels/:labelId', 'Actions/Labels/DeleteLabelAction')

// Reusable Board Issue Templates
route.get('/boards/:boardId/templates', 'Actions/Templates/ListTemplatesAction').cache(revalidated)
route.post('/boards/:boardId/templates', 'Actions/Templates/CreateTemplateAction')
route.patch('/templates/:templateId', 'Actions/Templates/UpdateTemplateAction')
route.delete('/templates/:templateId', 'Actions/Templates/DeleteTemplateAction')
route.post('/comments/:commentId/push-github', 'Actions/Comments/PushCommentToGithubAction')

// Sprints
route.get('/boards/:boardId/sprints', 'Actions/Sprints/ListSprintsAction').cache(revalidated)
route.post('/boards/:boardId/sprints', createSprint)
route.patch('/sprints/:sprintId', 'Actions/Sprints/UpdateSprintAction')
route.get('/sprints/:sprintId/burndown', 'Actions/Sprints/ShowBurndownAction').cache(revalidated)
route.post('/sprints/:sprintId/start', request => transitionSprint(request, 'start'))
route.post('/sprints/:sprintId/complete', request => transitionSprint(request, 'complete'))
route.post('/sprints/:sprintId/sync-github', 'Actions/Sprints/SyncSprintToGithubAction')
route.delete('/sprints/:sprintId', request => transitionSprint(request, 'delete'))
route.get('/boards/:boardId/sprints/velocity', 'Actions/Sprints/ShowVelocityAction').cache(revalidated)
route.get('/sprints/:sprintId/insights', 'Actions/Sprints/ShowInsightsAction').cache(revalidated)

// Issue Export (CSV / JSON / Markdown) & Linear/GitHub CSV/JSON Import
route.get('/boards/:boardId/export', 'Actions/Boards/ExportBoardAction').rateLimit(30, 'minute')
route.post('/boards/:boardId/import', 'Actions/Boards/ImportCardsAction').rateLimit(15, 'minute').maxBodySize(2 * 1024 * 1024)

// Server-Side Saved Views CRUD
route.get('/views', 'Actions/Views/ListViewsAction').cache(revalidated)
route.post('/views', 'Actions/Views/CreateViewAction')
route.patch('/views/:viewId', 'Actions/Views/UpdateViewAction')
route.delete('/views/:viewId', 'Actions/Views/DeleteViewAction')

// Triage Queue API
route.get('/triage', 'Actions/Triage/ListTriageAction').cache(revalidated)
route.post('/triage/:cardId/accept', 'Actions/Triage/AcceptCardAction')
route.post('/triage/:cardId/decline', 'Actions/Triage/DeclineCardAction')
route.post('/triage/:cardId/duplicate', 'Actions/Triage/MarkDuplicateAction')
route.post('/triage/:cardId/snooze', 'Actions/Triage/SnoozeCardAction')

// Outbound Workspace Webhooks (Admin/Owner only)
route.get('/webhooks', 'Actions/Webhooks/ListWebhooksAction').cache(revalidated)
route.post('/webhooks', 'Actions/Webhooks/CreateWebhookAction')
route.patch('/webhooks/:webhookId', 'Actions/Webhooks/UpdateWebhookAction')
route.delete('/webhooks/:webhookId', 'Actions/Webhooks/DeleteWebhookAction')
route.get('/webhooks/:webhookId/deliveries', 'Actions/Webhooks/ListDeliveriesAction')
route.post('/webhooks/:webhookId/test', 'Actions/Webhooks/TestWebhookAction').rateLimit(20, 'minute')

// Workspace-wide Global Search, Cross-Board My Issues, Inbox & Real-Time SSE
route.get('/search', 'Actions/SearchAction').rateLimit(120, 'minute')
route.get('/me/issues', 'Actions/Me/ListMyIssuesAction').cache(revalidated)
route.get('/inbox', 'Actions/Inbox/ListInboxAction').cache(revalidated)
route.post('/inbox/:activityId/state', 'Actions/Inbox/UpdateInboxItemAction')
route.post('/inbox/read-all', 'Actions/Inbox/MarkAllReadAction')
route.get('/events/stream', 'Actions/Events/StreamEventsAction')

// GitHub Integration
route.get('/github/status', 'Actions/Github/ShowStatusAction').cache(revalidated)
route.post('/github/connect', 'Actions/Github/ConnectAction').rateLimit(15, 'minute')
route.patch('/github/settings', 'Actions/Github/UpdateSettingsAction')
route.delete('/github/disconnect', 'Actions/Github/DisconnectAction')
route.post('/github/discover', 'Actions/Github/DiscoverReposAction').rateLimit(20, 'minute')
route.patch('/github/repos/:repoId', 'Actions/Github/UpdateRepoAction')
route.post('/github/sync', 'Actions/Github/SyncReposAction').rateLimit(20, 'minute')

// Profile & Appearance
route.patch('/me/profile', 'Actions/Me/UpdateProfileAction')
route.post('/theme', 'Actions/Me/SaveThemeAction').skipCsrf().rateLimit(60, 'minute')

// Self-service Personal Access Token (PAT) Management
route.get('/me/tokens', 'Actions/Me/ListTokensAction')
route.post('/me/tokens', 'Actions/Me/CreateTokenAction').rateLimit(20, 'minute')
route.delete('/me/tokens/:tokenId', 'Actions/Me/DeleteTokenAction')

// Workspace Activity Feed & Cross-Board Analytics
route.get('/workspace/activity', 'Actions/Workspace/ListActivityAction')
route.get('/workspace/analytics', 'Actions/Workspace/ShowAnalyticsAction')

// Team Member Invitations & Role Management
route.post('/teams', 'Actions/Team/CreateTeamAction').rateLimit(10, 'minute')
route.get('/team/invitations/preview', 'Actions/Team/PreviewInvitationAction').rateLimit(30, 'minute')
route.post('/team/invitations/accept', 'Actions/Team/AcceptInvitationAction').rateLimit(20, 'minute')
route.get('/team/invitations', 'Actions/Team/ListInvitationsAction').cache(revalidated)
route.post('/team/invitations', 'Actions/Team/CreateInvitationAction').rateLimit(30, 'minute')
route.delete('/team/invitations/:invitationId', 'Actions/Team/DeleteInvitationAction')
route.patch('/team/members/:userId', 'Actions/Team/UpdateMemberAction').rateLimit(30, 'minute')
route.delete('/team/members/:userId', 'Actions/Team/DeleteMemberAction').rateLimit(30, 'minute')
route.get('/github/webhooks/deliveries', 'Actions/Github/ListDeliveriesAction').cache(revalidated)
// Verify the exact delivered bytes, then restrict fan-out to matching connections.
route.post('/webhooks/github', 'Actions/Github/ReceiveWebhookAction').parseBody(false).maxBodySize(2 * 1024 * 1024).skipCsrf().rateLimit(120, 'minute')
