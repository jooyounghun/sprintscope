// src/sprint.js — pure helpers for sprint / issue analysis.
//
// These functions are deliberately pure: they take plain Jira REST payloads
// and return plain values. They never touch the network, Forge APIs or the
// clock, so they can be unit-tested with `node --test` and reused by the
// resolver, the Rovo agent actions and the MCP tools.
//
// Jira payload shapes used here:
// - Issue: { key, fields: { summary, status: { name, statusCategory: { key } },
//   assignee: { displayName } | null, issuelinks: [...], created, updated,
//   customfield_XXXXX: number | null, ... }, changelog: { histories: [...] } }
// - Sprint: { id, name, state, goal, startDate, endDate }
// - Changelog history: { created, items: [{ field, fieldId, from, fromString,
//   to, toString }] } — for the Sprint field, `to` holds sprint id(s) as a
//   comma-separated string and `toString` holds sprint name(s).

export const DONE_CATEGORY = 'done';
export const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Status-category key of an issue (e.g. "done", "indeterminate", "new"). */
export function statusCategoryKey(issue) {
  return issue?.fields?.status?.statusCategory?.key || '';
}

/** True when the issue's status category is Done. */
export function isDone(issue) {
  return statusCategoryKey(issue) === DONE_CATEGORY;
}

/** Story-points value of an issue for a given field id, or null when empty. */
export function issuePoints(issue, storyPointsFieldId) {
  if (!storyPointsFieldId) return null;
  const value = issue?.fields?.[storyPointsFieldId];
  return typeof value === 'number' ? value : null;
}

/** Display name of the assignee, or null when unassigned. */
export function assigneeName(issue) {
  return issue?.fields?.assignee?.displayName || null;
}

/**
 * Blockers of an issue: links of type "is blocked by" (the inward name of the
 * standard Jira "Blocks" link type). Each entry carries the blocking issue's
 * key/summary/status and whether that blocker is itself resolved (Done).
 */
export function getBlockers(issue) {
  const links = issue?.fields?.issuelinks || [];
  const blockers = [];
  for (const link of links) {
    const inwardName = String(link?.type?.inward || '').toLowerCase();
    if (link?.inwardIssue && inwardName === 'is blocked by') {
      const blocker = link.inwardIssue;
      const blockerCategory =
        blocker?.fields?.status?.statusCategory?.key || '';
      blockers.push({
        key: blocker.key,
        summary: blocker?.fields?.summary || '',
        status: blocker?.fields?.status?.name || '',
        resolved: blockerCategory === DONE_CATEGORY,
      });
    }
  }
  return blockers;
}

/** True when the issue is blocked by at least one unresolved issue. */
export function isBlocked(issue) {
  return getBlockers(issue).some((blocker) => !blocker.resolved);
}

/**
 * Issues this issue blocks: links of type "blocks" (the outward name of
 * the standard Jira "Blocks" link type). Each entry carries the blocked
 * issue's key/summary/status and whether that issue is itself resolved
 * (Done). Inward "is blocked by" links are NOT included here — those are
 * getBlockers().
 */
export function getBlocks(issue) {
  const links = issue?.fields?.issuelinks || [];
  const blocked = [];
  for (const link of links) {
    const outwardName = String(link?.type?.outward || '').toLowerCase();
    if (link?.outwardIssue && outwardName === 'blocks') {
      const other = link.outwardIssue;
      const otherCategory =
        other?.fields?.status?.statusCategory?.key || '';
      blocked.push({
        key: other.key,
        summary: other?.fields?.summary || '',
        status: other?.fields?.status?.name || '',
        resolved: otherCategory === DONE_CATEGORY,
      });
    }
  }
  return blocked;
}

/**
 * The sprints an issue belongs to, read from the Sprint custom field
 * (`fields[sprintFieldId]` holds an array of sprint objects on the issue).
 * Returns [] when the field is absent or not an array. Each sprint is
 * normalised to { id, name, state, boardId, goal, startDate, endDate }.
 */
export function getIssueSprints(issue, sprintFieldId) {
  const value = sprintFieldId ? issue?.fields?.[sprintFieldId] : null;
  if (!Array.isArray(value)) return [];
  return value.map((sprint) => ({
    id: sprint?.id ?? null,
    name: sprint?.name || '',
    state: sprint?.state || '',
    boardId: sprint?.boardId ?? null,
    goal: sprint?.goal || '',
    startDate: sprint?.startDate || null,
    endDate: sprint?.endDate || null,
  }));
}

/**
 * Millisecond timestamp of the first time the issue entered the given sprint,
 * read from the issue changelog (Sprint field changes), or null when the
 * changelog holds no entry for this sprint.
 */
export function enteredSprintAt(issue, sprintId) {
  const histories = issue?.changelog?.histories || [];
  let earliest = null;
  for (const history of histories) {
    for (const item of history.items || []) {
      if (item.field !== 'Sprint') continue;
      const toIds = String(item.to ?? '')
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      if (!toIds.includes(String(sprintId))) continue;
      const at = Date.parse(history.created);
      if (!Number.isNaN(at) && (earliest === null || at < earliest)) {
        earliest = at;
      }
    }
  }
  return earliest;
}

/**
 * The custom-field id of the Sprint field, discovered from any changelog
 * entry in the given issues (the Sprint item's `fieldId`), or null when no
 * issue changelog mentions the Sprint field.
 */
export function discoverSprintFieldId(issues) {
  for (const issue of issues || []) {
    for (const history of issue?.changelog?.histories || []) {
      for (const item of history.items || []) {
        if (item.field === 'Sprint' && item.fieldId) return item.fieldId;
      }
    }
  }
  return null;
}

/**
 * True when the issue counts as scope added after the sprint started:
 * it entered the sprint (per changelog) strictly after `sprint.startDate`,
 * or — when the changelog holds no entry for this sprint — it was created
 * after the sprint started while being in the sprint. Entering exactly at
 * the start date does NOT count as added (the issue was in the sprint when
 * the sprint began).
 */
export function isScopeAdded(issue, sprint) {
  const start = Date.parse(sprint?.startDate || '');
  if (Number.isNaN(start)) return false;
  const entered = enteredSprintAt(issue, sprint.id);
  if (entered !== null) return entered > start;
  const created = Date.parse(issue?.fields?.created || '');
  return !Number.isNaN(created) && created > start;
}

/** Whole days (fractional) between two millisecond timestamps. */
export function daysBetween(fromMs, toMs) {
  return (toMs - fromMs) / MS_PER_DAY;
}

/**
 * Pace assessment. `completed` / `remaining` are story points (or issue
 * counts when no estimate field is populated — same math either way).
 *
 * - Nothing remaining -> no risk.
 * - Overdue (daysLeft <= 0) with work remaining -> risk.
 * - Sprint not started yet (elapsedDays <= 0) -> no risk (no data yet).
 * - Otherwise velocity = completed / elapsedDays; projected = velocity *
 *   daysLeft; risk when projected < remaining.
 */
export function computePace({ completed, remaining, elapsedDays, daysLeft }) {
  const velocity = elapsedDays > 0 ? completed / elapsedDays : null;
  const projected =
    velocity === null ? null : velocity * Math.max(daysLeft, 0);
  if (remaining <= 0) {
    return { atRisk: false, reason: 'nothing-remaining', velocity, projected };
  }
  if (daysLeft <= 0) {
    return { atRisk: true, reason: 'overdue', velocity, projected: 0 };
  }
  if (elapsedDays <= 0 || velocity === null) {
    return { atRisk: false, reason: 'not-started', velocity, projected };
  }
  const atRisk = projected < remaining;
  return {
    atRisk,
    reason: atRisk ? 'behind-pace' : 'on-pace',
    velocity,
    projected,
  };
}
