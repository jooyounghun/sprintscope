// src/scoring.js — pure Sprint Health Score computation.
//
// computeHealthScore(issues, sprint, settings, storyPointsFieldId, nowMs)
// turns live Jira data into an explainable 0-100 score. It is pure: no I/O,
// no Forge imports, no clock reads (the caller passes `nowMs`), so it can be
// unit-tested without Jira.
//
// Scoring rules (build-plan §1):
// - Scope added after sprint start: -3 per issue, -1 per story point, cap -25
// - Unestimated work (non-Done, no story points): -2 per issue, cap -10
// - Blocked work (non-Done, blocked by an unresolved issue): -4, cap -20
// - Unassigned work (non-Done, no assignee): -2 per issue, cap -10
// - Stale work (non-Done, updated > staleDays ago): -2 per issue, cap -10
// - Pace risk: -15 (see sprint.js computePace)
// - No sprint goal: -5
// Bands: 80+ On track, 60-79 Watch, <60 At risk. Score is clamped to 0-100.
//
// Decisions (documented here so judges can follow them):
// - Unestimated / blocked / unassigned / stale only count non-Done issues:
//   a Done issue is finished work, so it cannot threaten delivery. Scope
//   added counts Done issues too: the work was added mid-sprint and consumed
//   capacity even if it is finished now.
// - When no story-points field is populated anywhere, pace falls back to
//   issue counts (completed issues / elapsed days vs remaining issues /
//   days left) and unestimated does not fire (there is no estimate field to
//   be missing from — every issue would otherwise be "unestimated").

import {
  isDone,
  isBlocked,
  getBlockers,
  issuePoints,
  assigneeName,
  isScopeAdded,
  enteredSprintAt,
  computePace,
  daysBetween,
  MS_PER_DAY,
} from './sprint.mjs';

export const DEFAULT_SETTINGS = {
  staleDays: 5,
  weights: {
    scopeAddedPerIssue: 3,
    scopeAddedPerPoint: 1,
    unestimatedPerIssue: 2,
    blockedPerIssue: 4,
    unassignedPerIssue: 2,
    stalePerIssue: 2,
    pace: 15,
    noGoal: 5,
  },
  caps: {
    scopeAdded: 25,
    unestimated: 10,
    blocked: 20,
    unassigned: 10,
    stale: 10,
  },
};

/** Band label for a score: 80+ On track, 60-79 Watch, <60 At risk. */
export function bandFor(score) {
  if (score >= 80) return 'On track';
  if (score >= 60) return 'Watch';
  return 'At risk';
}

/**
 * One drill-down row per issue: everything the dashboard table needs, plus
 * the flags that explain why the issue appears in each deduction list.
 */
export function summarizeIssue(issue, sprint, storyPointsFieldId, nowMs) {
  const updatedMs = Date.parse(issue?.fields?.updated || '');
  const ageDays =
    Number.isNaN(updatedMs) || nowMs == null
      ? null
      : Math.max(0, Math.floor((nowMs - updatedMs) / MS_PER_DAY));
  const blockers = getBlockers(issue);
  const done = isDone(issue);
  const points = issuePoints(issue, storyPointsFieldId);
  return {
    key: issue.key,
    summary: issue?.fields?.summary || '',
    status: issue?.fields?.status?.name || '',
    statusCategory: issue?.fields?.status?.statusCategory?.key || '',
    assignee: assigneeName(issue),
    points,
    updated: issue?.fields?.updated || null,
    ageDays,
    blockedBy: blockers.filter((b) => !b.resolved).map((b) => b.key),
    addedAtMs: enteredSprintAt(issue, sprint?.id),
    flags: {
      done,
      scopeAdded: sprint ? isScopeAdded(issue, sprint) : false,
      unestimated: !done && points === null,
      blocked: !done && isBlocked(issue),
      unassigned: !done && !assigneeName(issue),
      stale: false, // filled in by computeHealthScore (needs staleDays)
    },
  };
}

/**
 * Compute the Sprint Health Score for a sprint's issues.
 *
 * @param {Array} issues - Jira search results (with changelog) for the sprint.
 * @param {Object|null} sprint - the sprint ({ id, name, goal, startDate,
 *   endDate, state }) or null when there is no sprint to score.
 * @param {Object} [settings] - overrides for DEFAULT_SETTINGS.
 * @param {string|null} [storyPointsFieldId] - the estimate field id in use,
 *   or null when no estimate field is populated (issue-count mode).
 * @param {number} [nowMs] - "now" as a millisecond timestamp (default:
 *   Date.now()). Passing it in keeps the function pure and testable.
 * @returns {Object} { score, band, deductions[], totals{}, diagnostics{} }
 *   Each deduction carries its point value and the exact issues behind it.
 */
export function computeHealthScore(
  issues,
  sprint,
  settings = {},
  storyPointsFieldId = null,
  nowMs = Date.now(),
) {
  const merged = {
    staleDays: settings.staleDays ?? DEFAULT_SETTINGS.staleDays,
    weights: { ...DEFAULT_SETTINGS.weights, ...(settings.weights || {}) },
    caps: { ...DEFAULT_SETTINGS.caps, ...(settings.caps || {}) },
  };
  const list = Array.isArray(issues) ? issues : [];

  // Does any issue actually carry an estimate? If not, pace uses issue
  // counts and "unestimated" does not fire (see the header comment).
  const anyPoints = list.some(
    (issue) => issuePoints(issue, storyPointsFieldId) !== null,
  );
  const pointsInUse = storyPointsFieldId && anyPoints ? storyPointsFieldId : null;
  const pointsMode = pointsInUse ? 'points' : 'issues';

  const summaries = list.map((issue) =>
    summarizeIssue(issue, sprint, pointsInUse, nowMs),
  );
  for (const summary of summaries) {
    summary.flags.stale =
      !summary.flags.done &&
      summary.ageDays !== null &&
      summary.ageDays > merged.staleDays;
  }

  const doneIssues = summaries.filter((s) => s.flags.done);
  const openIssues = summaries.filter((s) => !s.flags.done);
  const totalPoints = summaries.reduce((sum, s) => sum + (s.points ?? 0), 0);
  const completedPoints = doneIssues.reduce(
    (sum, s) => sum + (s.points ?? 0),
    0,
  );
  const remainingPoints = openIssues.reduce(
    (sum, s) => sum + (s.points ?? 0),
    0,
  );

  const startMs = sprint ? Date.parse(sprint.startDate || '') : NaN;
  const endMs = sprint ? Date.parse(sprint.endDate || '') : NaN;
  const elapsedDays =
    Number.isNaN(startMs) || nowMs == null
      ? null
      : Math.max(0, daysBetween(startMs, nowMs));
  const daysLeft =
    Number.isNaN(endMs) || nowMs == null
      ? null
      : daysBetween(nowMs, endMs);

  const pace = computePace({
    completed:
      pointsMode === 'points' ? completedPoints : doneIssues.length,
    remaining:
      pointsMode === 'points' ? remainingPoints : openIssues.length,
    elapsedDays: elapsedDays ?? 0,
    daysLeft: daysLeft ?? 0,
  });
  // When the sprint has no usable dates, pace cannot be assessed.
  const paceApplies = elapsedDays !== null && daysLeft !== null;
  const paceAtRisk = paceApplies && pace.atRisk;

  // --- Deductions ---------------------------------------------------------
  const deductions = [];

  const scopeAdded = summaries.filter((s) => s.flags.scopeAdded);
  const scopeRaw = scopeAdded.reduce(
    (sum, s) =>
      sum +
      merged.weights.scopeAddedPerIssue +
      (s.points ?? 0) * merged.weights.scopeAddedPerPoint,
    0,
  );
  deductions.push({
    key: 'scopeAdded',
    label: 'Scope added after sprint start',
    points: Math.min(merged.caps.scopeAdded, scopeRaw),
    rawPoints: scopeRaw,
    capped: scopeRaw > merged.caps.scopeAdded,
    issues: scopeAdded,
  });

  const unestimated = pointsInUse
    ? summaries.filter((s) => s.flags.unestimated)
    : [];
  const unestimatedRaw =
    unestimated.length * merged.weights.unestimatedPerIssue;
  deductions.push({
    key: 'unestimated',
    label: 'Unestimated work',
    points: Math.min(merged.caps.unestimated, unestimatedRaw),
    rawPoints: unestimatedRaw,
    capped: unestimatedRaw > merged.caps.unestimated,
    issues: unestimated,
  });

  const blocked = summaries.filter((s) => s.flags.blocked);
  const blockedRaw = blocked.length * merged.weights.blockedPerIssue;
  deductions.push({
    key: 'blocked',
    label: 'Blocked work',
    points: Math.min(merged.caps.blocked, blockedRaw),
    rawPoints: blockedRaw,
    capped: blockedRaw > merged.caps.blocked,
    issues: blocked,
  });

  const unassigned = summaries.filter((s) => s.flags.unassigned);
  const unassignedRaw = unassigned.length * merged.weights.unassignedPerIssue;
  deductions.push({
    key: 'unassigned',
    label: 'Unassigned work',
    points: Math.min(merged.caps.unassigned, unassignedRaw),
    rawPoints: unassignedRaw,
    capped: unassignedRaw > merged.caps.unassigned,
    issues: unassigned,
  });

  const stale = summaries.filter((s) => s.flags.stale);
  const staleRaw = stale.length * merged.weights.stalePerIssue;
  deductions.push({
    key: 'stale',
    label: 'Stale work',
    points: Math.min(merged.caps.stale, staleRaw),
    rawPoints: staleRaw,
    capped: staleRaw > merged.caps.stale,
    issues: stale,
  });

  deductions.push({
    key: 'pace',
    label: 'Pace risk',
    points: paceAtRisk ? merged.weights.pace : 0,
    rawPoints: paceAtRisk ? merged.weights.pace : 0,
    capped: false,
    issues: [],
    detail: paceApplies ? pace : null,
  });

  const noGoal = !sprint?.goal;
  deductions.push({
    key: 'noGoal',
    label: 'No sprint goal',
    points: noGoal ? merged.weights.noGoal : 0,
    rawPoints: noGoal ? merged.weights.noGoal : 0,
    capped: false,
    issues: [],
  });

  const totalDeductions = deductions.reduce((sum, d) => sum + d.points, 0);
  const score = Math.max(0, Math.min(100, 100 - totalDeductions));

  return {
    score,
    band: bandFor(score),
    deductions,
    totals: {
      totalIssues: summaries.length,
      doneIssues: doneIssues.length,
      openIssues: openIssues.length,
      totalPoints,
      completedPoints,
      remainingPoints,
      pointsMode,
      elapsedDays,
      daysLeft,
      velocity: pace.velocity,
      projected:
        pointsMode === 'points' ? pace.projected : pace.projected,
      paceReason: paceApplies ? pace.reason : 'no-dates',
    },
    diagnostics: {
      storyPointsFieldId: pointsInUse,
      pointsCoverage: summaries.length
        ? summaries.filter((s) => s.points !== null).length
        : 0,
    },
  };
}
