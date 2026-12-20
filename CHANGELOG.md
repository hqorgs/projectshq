# ProjectsHQ Changelog

## 1.0.0-rc.1 (2026-12-20)

### Highlights
- **Linear-Grade Web & Native Craft**: Unified neutral surface scale, `1px` crisp hairlines, compact density controls, keyboard-first navigation (`J`/`K`, `P`/`S`/`A`/`L`/`D`/`E`, `⌘K`, `⌃⌘S`, `⇧⌘P`), collapsible sidebar, swimlanes, and real-time SSE workspace sync.
- **Triage Queue & Server-Synced Inbox**: Dedicated Triage Queue (`GET /api/triage`, Accept/Decline/Duplicate/Snooze) and server-backed Inbox states (Read/Unread, Snooze, Archive/Restore, Show Archived, Undo toast) across Web, macOS Desktop, and iOS/Android Mobile.
- **Full-Text Search & Saved Views**: SQLite FTS5 BM25 search with Unicode tokenization, multi-facet filters (Priority, State, Has PR, Archived, inline prefix tokens), and server-synced personal/team Saved Views (`/api/views`).
- **Cycles, Velocity & Insights**: Interactive burndown chart, Cycle Insights metric strip, historical velocity averages, GitHub Milestone sync, and Cycle rollover target picker (`rollover_sprint_id`).
- **GitHub Two-Way Sync & Webhooks**: Linked PR review & CI check badges, inbound GitHub webhook audit deliveries, outbound workspace webhooks with HMAC-SHA256 signing, IPv4/IPv6 SSRF + DNS guards, and delivery audit logs.
- **Export/Import & Issue Cloning**: CSV/JSON/Markdown exports (with spreadsheet DDE neutralization), CSV/JSON imports with preview, and transactional `POST /api/cards/:id/clone`.
- **Operations & Security Hardening**: Multi-tenant scope enforcement across all endpoints, admin guards on permanent deletes, `/api/health?deep=1`, `/api/version`, self-service PAT management (`/api/me/tokens`), team invitations & roles (`/api/team/invitations`, `/api/team/members/:id`), `hq:doctor` SQLite integrity/FK/WAL/FTS5/encryption/online-backup checks, and scheduled WAL checkpointing.
- **Native macOS 1.0 RC App (`org.projectshq.app`)**: App Sandbox Save Sheet entitlement, Dock Menu, Menu Bar tray item, global quick-capture shortcut, lifecycle sleep/wake SSE recovery, Universal Links (`apple-app-site-association`), and atomic `/Applications/ProjectsHQ.app` installer (`bun run desktop:install`).
