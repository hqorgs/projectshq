# ProjectsHQ

Project management, Kanban boards, sprints, roadmap timelines, and automatic two-way GitHub Issues sync built with [Stacks](https://stacksjs.com).

Live at [projectshq.org](https://projectshq.org).

## Getting started

```bash
./buddy migrate
./buddy dev
```

`./buddy doctor` checks your setup if anything does not start.

## Core capabilities

- **Boards, Lists, Sprints & Roadmap**: Kanban drag-and-drop with WIP limits, dense grouped list view, Jira-style sprint planning, and timeline roadmap view.
- **Automatic Two-Way GitHub Sync**: Auto-discover personal and organization repositories, pull issues into mapped columns with ETag caching, post new cards directly as GitHub Issues, close/reopen issues on column moves, and sync comments both ways.
- **Local SQLite Database via Stacks Models**: Every domain entity is defined as a native `@stacksjs/orm` `defineModel()` model backed by local SQLite (`database/stacks.sqlite` in dev, persisted at `/var/lib/projectshq/stacks.sqlite` in production).

## Everyday commands

| Command | What it does |
|---|---|
| `./buddy dev` | Start the development servers |
| `./buddy migrate` | Apply pending database migrations |
| `./buddy test` | Run the test suite |
| `./buddy typecheck` | Type check `app/`, `config/`, `resources/`, and `routes/` |
| `./buddy lint` | Lint, and `./buddy lint:fix` to auto-fix |
| `./buddy deploy --prod` | Deploy to production with Porkbun DNS + TLS |
