# ProjectsHQ

Project management, Kanban boards, sprints, roadmap timelines, and automatic two-way GitHub Issues sync built with [Stacks](https://stacksjs.com).

Live at [projectshq.org](https://projectshq.org).

## Getting started

Use Bun 1.4.4 and SQLite 3.47.2 or newer. In a fresh checkout, run

```bash
bun install --frozen-lockfile
cp -n .env.example .env
./buddy key:generate
./buddy migrate --no-generate
./buddy dev
```

Generate a key only for a new installation. Preserve the existing `APP_KEY` on upgrades. Keep `APP_URL` aligned with the dashboard origin so sign-in redirects and CLI approvals work. Run `./buddy doctor` to check the setup.

## Core capabilities

- **Boards, Lists, Sprints & Roadmap** include Kanban drag-and-drop with WIP limits, dense grouped list view, Jira-style sprint planning, and timeline roadmap view.
- **Automatic Two-Way GitHub Sync** can discover personal and organization repositories, pull issues into mapped columns with ETag caching, post new cards directly as GitHub Issues, close/reopen issues on column moves, and sync comments both ways.
- **Local SQLite Database via Stacks Models** stores each domain entity defined as a native `@stacksjs/orm` `defineModel()` model backed by local SQLite (`database/stacks.sqlite` in dev, persisted at `/var/lib/projectshq/stacks.sqlite` in production).

## Everyday commands

| Command | What it does |
|---|---|
| `./buddy dev` | Start the development servers |
| `./buddy migrate --no-generate` | Apply reviewed database migrations |
| `./buddy test` | Run the test suite |
| `./buddy typecheck` | Type check `app/`, `config/`, `resources/`, and `routes/` |
| `bun run typecheck:views` | Check web templates |
| `bun run typecheck:components` | Check shared components |
| `bun run typecheck:native` | Check desktop and mobile templates |
| `./buddy schedule:list` | Check scheduled work |
| `./buddy lint` | Lint, and `./buddy lint:fix` to auto-fix |
| `./buddy deploy --prod` | Deploy to production with Porkbun DNS + TLS |

## Building the macOS app

The AppKit controls, split view and appearance support use changes newer than the packages in the lockfile. To reproduce the tested build on macOS, use [stx at 757216b6ed0](https://github.com/stacksjs/stx/commit/757216b6ed06b6d256d56091d23ca5951d8e3360) and [Craft at 270a5aa74](https://github.com/craft-native/craft/commit/270a5aa741dae44d75ee509bbe710e6220c07116). Install dependencies in each checkout. With both repos next to ProjectsHQ, run these commands from the ProjectsHQ root.

```sh
STX_NATIVE_SRC="$PWD/../stx/packages/stx/src/native/index.ts" \
CRAFT_MACOS_SRC="$PWD/../craft/packages/macos/src/index.ts" \
./buddy build:desktop
codesign --verify --deep --strict storage/framework/desktop/macos/ProjectsHQ.app
```

Use Settings → General → Appearance to compare Light, Dark and System. At 940 × 600, check a focused column with deadlines, open a card, resize the inspector and navigate away and back to an unsaved edit. Run `bun test tests/unit/native-client*.test.ts` for the client and screen tests against the installed packages.

## Upgrading an existing installation

1. Back up the primary SQLite database and the key used to encrypt credentials. Test migrations on a copy before switching releases. Keep the API and scheduler on the same database and key. Production uses `/var/lib/projectshq/stacks.sqlite`.
2. Run `./buddy migrate --no-generate`. The identity check stops on duplicate identities, multiple active sprints or inconsistent card destinations. Review the affected records, resolve the conflict and rerun. The backfill uses member slugs, unique local roster matches and known repository mappings. Review unmatched assignments and disconnected repositories manually.
3. Deploy the API, dashboard and native updates together. Edits and moves require the card's current `revision`. A 409 means another edit won. Reload the detail and compare the draft before retrying. Bulk edits accept at most 100 distinct cards per request. The clients split larger selections.
4. Check the scheduler and perform a sync against a test repository. If an older installation used the development fallback key, reconnect GitHub with a configured key. Native profiles that cannot persist secrets securely use the current session only. Sign in again to persist credentials after upgrading.
5. If an earlier preview used `PROJECTSHQ_HQ_DB` or `storage/framework/runtime/projectshq-hq.sqlite`, retain a separate backup. The old records lack a verified workspace binding. Reconnect the CLI and replay verified deployments under the intended workspace. The new version never reads the preview file.

Personal workspaces stay private when a user joins a team. A team owner or administrator can preview eligible boards in the dashboard and explicitly transfer one. Connected boards, member boards, boards with deployments and conflicting slugs need review first.

## GitHub synchronization

Workspace administrators manage the connection and repository mappings. To offer a server token, set both `GITHUB_TOKEN` and `PROJECTSHQ_GITHUB_WORKSPACE` to the corresponding token and workspace slug. Switching accounts disables previous bindings until repositories are enabled again.

Configure a webhook secret on the connection and send JSON issue and issue-comment events to `/api/webhooks/github`. The API verifies the original bytes against each subscribed connection. A legacy `GITHUB_WEBHOOK_SECRET` applies only when a single connection matches and has no secret of its own.

The main site runs the Stacks scheduler. `github-auto-sync` checks each minute for connections due at their configured interval of 1 to 1440 minutes. Monitor the scheduler service and its logs. A connection overdue by more than two intervals logs a warning on the next tick. `expire-cli-connect-sessions` runs every five minutes.

With auto-push enabled, linked card edits and lane changes normally update GitHub. Set `skip_github_push: true` to suppress an edit's push. Publishing a new card requires explicit opt-in. A failed push keeps the local edit. If the outcome of a create is unknown, a retry checks GitHub for the hidden operation marker and stops if it cannot confirm the original post. Check the repository before creating a replacement.

## CLI and deployment integration

Start with `POST /api/cli/connect` using `app` and `projectSlug`. Open the returned `approveUrl`, verify the workspace and project, and enter the CLI's confirmation code within ten minutes. Poll `GET /api/cli/connect/{code}` for the one-time write key and read key. Keep both private. A workspace administrator can revoke a project's keys with `DELETE /api/cli/credentials/{project}`.

Send a write key as a Bearer token to `POST /api/v1/integrations/deployments`. Include the approved `projectSlug`, an explicit `environment` and `status`, and a stable `Idempotency-Key` header, `deliveryId` or `commitSha`. Retries of the same delivery, environment, PR and status reuse the event. Only unique active card keys found in `branch` or `commitMessage` in the approved workspace are linked. Preview URLs must use HTTPS.

Either key can read `GET /api/v1/usage`. Usage counts active workspace boards and distinct deployment events since the start of the UTC month. `PROJECTSHQ_BOARD_LIMIT` and `PROJECTSHQ_DEPLOYMENT_LIMIT` default to 50 and 50,000. These are reporting thresholds.

### InfraHQ provisioning

`POST /api/v1/projects/provision` issues deployment credentials for an
integration project in an existing workspace. It does not create a board.
Leave provisioning disabled unless this installation serves an InfraHQ team.

Set these server variables alongside the existing `APP_KEY` and restart the API.

| Variable | Value |
| --- | --- |
| `PROJECTSHQ_PROVISION_WORKSPACE` | Local workspace slug from `GET /api/workspace`. Its owner must still have administrator access. |
| `PROJECTSHQ_PROVISION_TEAM` | External InfraHQ team ID, sent as the JSON string `teamId`. |
| `PROJECTSHQ_PROVISION_TOKEN` | A dedicated random secret supplied to InfraHQ as `orgToken`. InfraHQ sends it as a bearer token. |

InfraHQ supplies `projectSlug` and `teamId` in the JSON body. The first request
returns 201 with `key` and `readKey`. Retries return 200 with the same pair.
Only token hashes are stored. Keep the binding, token and application key stable.
Revoke both keys through the CLI credentials endpoint before changing the
binding or rotating secrets. Retrying the same revoked binding returns 409.

The standard InfraHQ client uses bearer authentication. For callers that
also sign requests, setting `PROJECTSHQ_PROVISION_SIGNING_SECRET` requires
`X-HQ-Timestamp` in Unix seconds and `X-HQ-Signature-256` containing
`sha256=<hex>`. Sign the timestamp, a period and the exact request bytes with
HMAC-SHA256. The API accepts timestamps within five minutes of server time.

### Teams and projects

A Stacks team owns one workspace. Each shared board is a project with its own
columns, cards and sprints. Member boards stay under Team. Use the team menu
to change the workspace, then open a project from the sidebar.

To provision projects, edit `config/projects.ts` and restart the API. Use the
numeric team ID from `GET /api/workspace` (the `teams` array). For example,

```ts
teams: {
  42: [
    { slug: 'website', name: 'Website', keyPrefix: 'WEB', color: '#0891b2' },
    { slug: 'mobile', name: 'Mobile', keyPrefix: 'APP' },
  ],
}
```

On the next workspace load, each missing slug gets an empty five-column board.
New configured workspaces skip the demo board. Existing boards, including
archived ones, keep their data. Removing an entry leaves its board in place.
Changing a slug creates a separate project. Use 1 to 8 uppercase letters or
digits for the key prefix. Configuration never grants team membership.

API clients can send `X-ProjectsHQ-Team` with an active team ID. This selection
takes precedence over the browser's active team cookie. A stale explicit team
is rejected so a write cannot silently land in the default workspace.
