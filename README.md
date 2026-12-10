# SprintScope

**Will this sprint actually ship?** SprintScope is a Jira Forge app that answers that question with a live **0–100 Sprint Health Score** for every active Scrum sprint, with the exact issues behind every point lost.

Built for [Codegeist 2026](https://codegeist2026.devpost.com/) — Category: **Apps for Software Teams**.

- **Live demo (production):** https://one-atlas-frzs.atlassian.net/jira/software/projects/MOBL/apps/652f73a4-2294-43e1-b8dc-f926988237f5/ae5a0242-e55b-47f7-b570-5cf5740b17fb
- **App ID:** `ari:cloud:ecosystem::app/652f73a4-2294-43e1-b8dc-f926988237f5`
- **License:** MIT

## The score

Every sprint starts at 100. Points are lost to seven signals, all read from live Jira data — no estimates, no guesses:

| Signal | Deduction | Cap |
| --- | --- | --- |
| Scope added after sprint start (via changelog) | −3 per issue, −1 per story point | −25 |
| Unestimated work (no story points) | −2 per issue | −10 |
| Blocked work (linked "is blocked by") | −4 per issue | −20 |
| Unassigned work | −2 per issue | −10 |
| Stale work (no recent update) | −2 per issue | −10 |
| Pace risk (behind the burndown pace) | −15 | −15 |
| No sprint goal set | −5 | −5 |

Bands: **80+ On track** · **60–79 Watch** · **below 60 At risk**.

Example from the live demo data: MOBL Sprint 1 scores **23/100, At risk** — scope added −25 (capped), unestimated −10, blocked −12, unassigned 0, stale −10, pace −15, no sprint goal −5.

## Features

- **Dashboard** (Jira project page): score, band, sprint picker, deduction charts, and one drill-down table per signal — every deduction lists the exact issue keys, assignees, and story points behind it.
- **Issue panel:** open any issue to see its sprint's health, and its own flags — added mid-sprint, blocked by whom, unestimated, stale, unassigned.
- **Settings:** all 14 scoring parameters (stale threshold, every weight, every cap) are editable per project and persist across reloads. Change a weight and the score recomputes immediately.
- **One-click actions:** from any drill-down row — **Assign to me**, **Move to backlog**, **Set estimate**. The score updates after each action.
- **Seed demo sprint:** creates a 12-issue demo sprint (Story issues with points, blocked and late-added examples) so the app can be tried without touching real data. **Reset demo data** deletes the demo sprint and its issues.
- **Rovo agent** (`rovo:agent` "SprintScope"): ask in Rovo chat — "How healthy is the current sprint?", "What scope was added after sprint start?", "What are the biggest risks?" — and get the same numbers as the dashboard. The agent only reports numbers returned by its actions; it never invents them.
- **MCP** (`rovo:mcp` "SprintScope MCP"): the same three actions exposed as MCP tools for third-party AI clients, plus an open-source skill at `skills/sprintscope-sprint-health/SKILL.md`.

## How to use it

1. Install SprintScope on your Jira site (see "Installation" below).
2. Open any Jira project → **SprintScope** in the project navigation.
3. Read the score. Click any deduction row to see the issues behind it.
4. Fix things from the table: assign an issue to yourself, move one to the backlog, or set a missing estimate — the score recomputes.
5. To try it safely, click **Seed demo sprint**, explore the demo sprint (it scores 49/100), then **Reset demo data** to remove it.
6. Or ask the **SprintScope** agent in Rovo chat instead.

## Installation

**From the installation link (judges / other sites):** open the installation link, pick your Jira site, review the requested scopes, and install. You must be a site admin for that site.

**From the Forge CLI (developers):**

```bash
npm install
forge deploy --non-interactive -e production
forge install --site <your-site>.atlassian.net -p Jira -e production --non-interactive
```

For local development, replace `production` with `development` and use `--demo-site` instead of `--site` if you have a Forge demo site.

The app needs no external services and no API keys. It runs entirely on Forge (UI Kit 2, Node.js 24.x) and stores settings in Forge key-value storage. Cost to run: $0 on the Atlassian free tier.

## Development

```bash
npm install
npm test        # 87 unit tests (scoring, sprint helpers, settings, seeder, agent, MCP)
forge lint      # must be clean before deploy
forge deploy --non-interactive -e development
```

The scoring logic is pure and fully unit-tested (`src/scoring.mjs`, `src/sprint.mjs`). The dashboard, the issue panel, the Rovo agent actions, and the MCP tools all read through the same `loadSprintHealthData` path, so they can never disagree about the numbers.

## Verification (all checked live on 2026-12-10)

- Dashboard: MOBL Sprint 1, 37 issues (2 done, 35 open, 73 pts), **23/100 At risk**, every deduction traced to real issue keys.
- Seeded demo sprint: 12 Story issues with points, **49/100** (scope −19, unestimated −4, blocked −8, unassigned 0, stale 0, pace −15, no goal −5).
- Actions: Assign to me (unassigned → Henry Joo, score 47 → 49), Set estimate (3 pts, score 49 → 51), Move to backlog (12 → 11 issues, score 51 → 56). Reset deletes the demo sprint and its 12 issues; the dashboard returns to 23/100.
- Rovo agent: "How healthy is the current sprint?" → 23/100 At risk with all deductions and keys matching the dashboard; scope list of 12 issues exact; risks in exact order; an off-topic question is declined without inventing numbers.
- MCP: module + `SKILL.md` implemented and deployed; tools exercised via the shared Rovo-agent actions; live MCP-client call not yet demonstrated.

## Privacy

See [PRIVACY.md](PRIVACY.md). In short: SprintScope stores only your scoring settings and demo-seed records in Atlassian Forge storage, talks only to your own Jira site, and sends no data to any external service.

## Original work

SprintScope was built from scratch for Codegeist 2026 (December 2026). It is original, unpublished work.
