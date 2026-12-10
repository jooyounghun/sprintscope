# Privacy Policy — SprintScope

Last updated: 2026-12-10.

SprintScope is a Jira Forge app. It runs entirely inside Atlassian's Forge
platform and talks only to the Jira site it is installed on. It sends no
data to any external service, and it contains no analytics or tracking.

## What the app stores

- **Scoring settings** — the 14 scoring parameters (stale threshold,
  deduction weights, deduction caps) you edit on the dashboard. They are
  stored per Jira project in Atlassian Forge key-value storage, and only
  on the site where the app is installed.
- **Demo-seed record** — if you use "Seed demo sprint", the app records
  the keys of the demo sprint and its issues so "Reset demo data" can
  delete exactly those items. The record is stored in the same Forge
  storage and cleared by the reset.
- **Nothing else.** The app does not store issue contents, user data,
  credentials, or anything outside the site it runs on.

## What the app reads

To compute the Sprint Health Score the app reads, through the Jira API
acting as the app: the active sprint and its issues, their status,
assignee, story points, changelog (to detect scope added after sprint
start), and issue links (to detect blocked work). This data is read only
when you open the dashboard, an issue panel, or ask the Rovo agent /
MCP tools, and it is never sent anywhere else.

## Personal data

The app displays assignee names and account IDs that already exist in
your Jira site (for example in drill-down tables). It does not collect,
share, or sell personal data, and it does not store personal data
outside your Atlassian site.

## Contact

Questions about this policy: open an issue at
https://github.com/jooyounghun/sprintscope/issues.
