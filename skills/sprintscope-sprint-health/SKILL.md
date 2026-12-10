---
name: sprintscope-sprint-health
description: Report on a Jira sprint's health using the SprintScope MCP tools. Get the live 0-100 Sprint Health Score with its deduction breakdown, list the issues added after sprint start, and explain the biggest delivery risks. Use when asked whether a sprint will ship, what scope crept in mid-sprint, or why the health score is low.
license: MIT
allowed-tools: get-sprint-health list-scope-changes explain-risk
---

# SprintScope sprint health

SprintScope scores a Jira Scrum sprint's health from live Jira data.
The score is a deterministic 0-100 heuristic, not a prediction model:
every point lost is traced to the exact issues behind it. All three
tools are read-only. They report the same numbers as the SprintScope
Jira dashboard, so never contradict the dashboard.

## Tools

### `get-sprint-health`

Returns the current sprint's health score (0-100), band, totals and
the full deduction breakdown, each deduction with the exact issue
keys behind it.

- Input: `projectKey` (optional string, e.g. `MOBL`). Omit it to use
  the project with the active sprint.
- Bands: 80+ On track, 60-79 Watch, below 60 At risk.
- Deductions: scope added after sprint start, unestimated work,
  blocked work, unassigned work, stale work, pace risk, no sprint
  goal. A deduction of 0 points means that signal is clean, not
  that it was not checked.

Use it when the user asks how healthy the sprint is, or as the
first call before answering any sprint-health question.

### `list-scope-changes`

Returns the issues added to the current sprint after it started,
each with key, summary, assignee and story points, plus the total
scope-added deduction.

- Input: `projectKey` (optional, same as above).
- An issue counts as scope added when it entered the sprint after
  the sprint's start date (detected from the issue changelog).

Use it when the user asks what scope was added mid-sprint or what
changed since the sprint started.

### `explain-risk`

Returns the deductions that actually cost points, sorted biggest
first, each with the affected issue keys. Zero-point deductions
are left out — they are not risks.

- Input: `projectKey` (optional, same as above).

Use it when the user asks what the biggest risks are, why the
score is low, or what to fix first.

## How to answer

1. Call `get-sprint-health` first, then the tool that matches the
   question (`list-scope-changes` for scope, `explain-risk` for
   risks). Do not call all three when one answers the question.
2. Quote the score, band and deduction numbers exactly as the
   tools returned them. Never round, estimate or invent a number
   or an issue key.
3. When listing issues, use the keys the tools returned and keep
   them in the order returned.
4. If a tool returns `{ "error": ... }` (for example no active
   sprint), say so plainly and stop — do not guess a score or
   invent issues. A sprint with no goal loses 5 points; report
   that as the no-goal deduction, not as missing data.
5. Answer in English, short and factual. Name the sprint and the
   project the tools reported.
