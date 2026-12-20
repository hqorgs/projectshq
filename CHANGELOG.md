# ProjectsHQ Changelog

## 1.0.0-rc.1 (2026-12-20)

### Highlights
- **Linear-Grade Web & Native Craft**: Unified neutral surface scale, `1px` crisp hairlines, compact density controls, keyboard-first navigation (`J`/`K`, `P`/`S`/`A`/`L`/`D`/`E`, `⌘K`, `⌃⌘S`, `⇧⌘P`), collapsible sidebar, swimlanes, and real-time SSE workspace sync.
- **Triage Queue & Server-Synced Inbox**: Dedicated Triage Queue (`GET /api/triage`, Accept/Decline/Duplicate/Snooze) and server-backed Inbox states (Read/Unread, Snooze, Archive/Restore, Show Archived, Undo toast) across Web, macOS Desktop, and iOS/Android Mobile.
- **Full-Text Search & Saved Views**: SQLite FTS5 BM25 search with Unicode tokenization, multi-facet filters (Priority, State, Has PR, Archived, inline prefix tokens), and server-synced personal/team Saved Views (`/api/views`).
- **Cycles, Velocity & Insights**: Interactive burndown chart, Cycle Insights metric strip, historical velocity averages, GitHub Milestone sync, and Cycle rollover target picker (`rollover_sprint_id`).
- **GitHub Two-Way Sync & Webhooks**: Linked PR review & CI check badges, inbound GitHub webhook audit deliveries, outbound workspace webhooks with HMAC-SHA256 signing, IPv4/IPv6 SSRF + DNS guards, and delivery audit logs.
- **Export/Import & Issue Cloning**: CSV/JSON/Markdown exports (with spreadsheet DDE neutralization), CSV/JSON imports with preview, and transactional `POST /api/cards/:id/clone`.
- **Operations & Security Hardening**: Multi-tenant scope enforcement across all endpoints, admin/owner RBAC guards on permanent deletes & team roles, `/api/health?deep=1`, `/api/version`, `/api/workspace/activity`, `/api/workspace/analytics`, self-service PAT management (`/api/me/tokens` with Web & Native UI), Team Invitations preview/accept/revoke flow, outbound webhook delivery history & secret rotation, card relation cycle guards, `actorUserId` backfill across all activity logs, `hq:doctor` SQLite integrity/FK/WAL/FTS5/encryption/online-backup checks, and scheduled WAL checkpointing.
- **Native macOS 1.0 RC App (`org.projectshq.app`)**: Zero `[STX Native]` style warnings, App Sandbox Save Sheet entitlement, Dock Menu & Menu Bar tray item with full `nav-triage` support, global quick-capture shortcut (`⇧⌘Space`), lifecycle sleep/wake SSE recovery, Universal Links (`apple-app-site-association`), Pantry Release Flow GitHub Action (`.github/workflows/release.yml`), and atomic `/Applications/ProjectsHQ.app` installer (`bun run desktop:install`).
