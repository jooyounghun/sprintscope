// src/agent.mjs — pure payload shapers for the Rovo agent actions.
//
// The three action handlers in src/index.js all read through
// loadSprintHealthData — the exact same data path as the dashboard
// resolver — and these functions only reshape that payload into small
// plain-JSON objects the agent can quote directly. No I/O, no Forge
// imports, no clock reads, so they are unit-tested without Jira.
//
// Every payload carries the same numbers the dashboard shows for the
// same sprint; the agent prompt forbids the agent from reporting any
// number or issue key that did not come from one of these payloads.

/** The sprint/project header shared by every action payload. */
function header(data) {
  return {
    project: data?.project
      ? { key: data.project.key, name: data.project.name }
      : null,
    sprint: data?.sprint
      ? {
          name: data.sprint.name,
          state: data.sprint.state,
          goal: data.sprint.goal || '',
          startDate: data.sprint.startDate || null,
          endDate: data.sprint.endDate || null,
        }
      : null,
  };
}

/**
 * Common guard: the loader returns { error } when the Jira calls fail,
 * and result is null when there is no sprint to score. Either way the
 * action must return a plain error object the agent can report, never
 * an invented score.
 */
function guard(data) {
  if (data?.error) return { error: data.error };
  if (!data?.sprint || !data?.result) {
    return {
      error:
        'No active sprint found. There is no sprint to report on.',
    };
  }
  return null;
}

/**
 * get-sprint-health payload: score, band, totals and the full deduction
 * breakdown, each deduction with the exact issue keys behind it.
 */
export function shapeHealthPayload(data) {
  const blocked = guard(data);
  if (blocked) return blocked;
  const { result } = data;
  return {
    ...header(data),
    score: result.score,
    band: result.band,
    totals: {
      totalIssues: result.totals.totalIssues,
      doneIssues: result.totals.doneIssues,
      openIssues: result.totals.openIssues,
      totalPoints: result.totals.totalPoints,
      remainingPoints: result.totals.remainingPoints,
      daysLeft: result.totals.daysLeft,
    },
    deductions: result.deductions.map((d) => ({
      key: d.key,
      label: d.label,
      points: d.points,
      issueKeys: (d.issues || []).map((issue) => issue.key),
    })),
  };
}

/**
 * list-scope-changes payload: the issues added to the sprint after it
 * started, each with key, summary, assignee and story points.
 */
export function shapeScopeChangesPayload(data) {
  const blocked = guard(data);
  if (blocked) return blocked;
  const { result } = data;
  const scope = result.deductions.find((d) => d.key === 'scopeAdded');
  const issues = (scope?.issues || []).map((issue) => ({
    key: issue.key,
    summary: issue.summary,
    assignee: issue.assignee || null,
    points: issue.points ?? null,
  }));
  return {
    ...header(data),
    score: result.score,
    band: result.band,
    scopeAdded: {
      count: issues.length,
      points: scope ? scope.points : 0,
      issues,
    },
  };
}

/**
 * explain-risk payload: the deductions that actually cost points,
 * sorted biggest first, each with the affected issue keys. Zero-point
 * deductions are left out — they are not risks.
 */
export function shapeRiskPayload(data) {
  const blocked = guard(data);
  if (blocked) return blocked;
  const { result } = data;
  const risks = result.deductions
    .filter((d) => d.points > 0)
    .sort((a, b) => b.points - a.points)
    .map((d) => ({
      key: d.key,
      label: d.label,
      points: d.points,
      issueKeys: (d.issues || []).map((issue) => issue.key),
    }));
  return {
    ...header(data),
    score: result.score,
    band: result.band,
    risks,
  };
}
