// src/jira.js — thin wrappers around the Jira REST APIs, called from the
// resolver via api.asApp().requestJira().
//
// asApp (not asUser) is used for dashboard reads on purpose: the health score
// must be the same for every viewer of the project page, regardless of that
// viewer's own Jira permissions. The project page itself is only reachable
// by people who can already see the project, and the app only reads sprint
// data — it writes nothing in Phase 1.
//
// `route` is a tagged template and is mandatory: plain strings throw, and
// interpolated values are escaped (a "/" inside an interpolated value is
// rejected as path manipulation). So every call site below builds its route
// as a literal template with only ids interpolated.

import api, { route } from '@forge/api';

/** GET helper: takes a pre-built `route` value, parses JSON, throws readable errors. */
async function jiraGet(url) {
  const res = await api.asApp().requestJira(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Jira GET failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return res.json();
}

/** POST helper with a JSON body; takes a pre-built `route` value. */
async function jiraPost(url, body) {
  const res = await api.asApp().requestJira(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Jira POST failed (${res.status}): ${text.slice(0, 300)}`);
  }
  // Several Agile POSTs (add issues to sprint, move issues to backlog)
  // return 204 No Content, so an empty body resolves to null instead
  // of throwing on JSON parse.
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** PUT helper with a JSON body; takes a pre-built `route` value. Jira
 * returns 204 No Content for most successful writes, so an empty body
 * resolves to null instead of throwing on JSON parse. */
async function jiraPut(url, body) {
  const res = await api.asApp().requestJira(url, {
    method: 'PUT',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Jira PUT failed (${res.status}): ${text.slice(0, 300)}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** DELETE helper; takes a pre-built `route` value. */
async function jiraDelete(url) {
  const res = await api.asApp().requestJira(url, {
    method: 'DELETE',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Jira DELETE failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }
  return null;
}

/** All projects on the site. */
export async function listProjects() {
  const data = await jiraGet(route`/rest/api/3/project`);
  return Array.isArray(data) ? data : [];
}

/** Scrum boards of a project. */
export async function listScrumBoards(projectKey) {
  const data = await jiraGet(
    route`/rest/agile/1.0/board?projectKeyOrId=${projectKey}&type=scrum&maxResults=50`,
  );
  return data?.values || [];
}

/** All sprints of a board (active, future and closed). */
export async function listSprints(boardId) {
  const data = await jiraGet(
    route`/rest/agile/1.0/board/${boardId}/sprint?maxResults=50`,
  );
  return data?.values || [];
}

/** The active sprint of a board, or null. */
export async function getActiveSprint(boardId) {
  const data = await jiraGet(
    route`/rest/agile/1.0/board/${boardId}/sprint?state=active&maxResults=50`,
  );
  const values = data?.values || [];
  return values.length ? values[0] : null;
}

export const STORY_POINTS_CANDIDATES = ['customfield_10031', 'customfield_10016'];

/**
 * Issues of a sprint, with changelog (needed for scope-added detection).
 * Uses the enhanced JQL search POST /rest/api/3/search/jql (CHANGE-2046:
 * the old POST /rest/api/3/search was removed and returns 410 Gone).
 * Pagination is cursor-based: pass nextPageToken back until isLast.
 * expand is a comma-delimited string on this endpoint, not an array.
 * The endpoint returns no total count, so total is the fetched count and
 * truncated only means "stopped at the cap while more pages remained".
 */
export async function searchSprintIssues(sprintId) {
  const fields = [
    'summary',
    'status',
    'assignee',
    'issuetype',
    'priority',
    'issuelinks',
    'created',
    'updated',
    ...STORY_POINTS_CANDIDATES,
  ];
  const issues = [];
  let nextPageToken = null;
  let isLast = false;
  const MAX_ISSUES = 500;
  do {
    const body = {
      jql: `sprint = ${sprintId}`,
      fields,
      expand: 'changelog',
      maxResults: 100,
    };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const data = await jiraPost(route`/rest/api/3/search/jql`, body);
    const page = data?.issues || [];
    issues.push(...page);
    nextPageToken = data?.nextPageToken || null;
    isLast = data?.isLast === true || !nextPageToken;
    if (page.length === 0) break;
  } while (!isLast && issues.length < MAX_ISSUES);
  return {
    issues,
    total: issues.length,
    truncated: !isLast && issues.length >= MAX_ISSUES,
  };
}

/** All issue types on the site (used by the seeder to find "Task"). */
export async function listIssueTypes() {
  const data = await jiraGet(route`/rest/api/3/issuetype`);
  return Array.isArray(data) ? data : [];
}

/**
 * Create-screen metadata for a project: which fields each issue type
 * accepts at creation. Used by the seeder to pick an issue type whose
 * create screen includes the story-points field — on this site the Task
 * type's screens do not include it, so creating Task issues with story
 * points fails with 400 "Field ... cannot be set. It is not on the
 * appropriate screen" (verified live 2026-12-10, both POST and PUT).
 */
export async function getCreateMeta(projectKey) {
  const data = await jiraGet(
    route`/rest/api/3/issue/createmeta?projectKeys=${projectKey}&expand=projects.issuetypes.fields`,
  );
  const project = (data?.projects || []).find((p) => p.key === projectKey);
  return project?.issuetypes || [];
}

/**
 * One issue with the fields the issue panel needs, including the
 * changelog (scope-added detection) and issuelinks (blockers). The
 * Sprint custom field is included so the panel can read which sprints
 * the issue belongs to.
 */
export async function getIssue(issueKey) {
  const fields = [
    'summary',
    'status',
    'assignee',
    'issuetype',
    'priority',
    'issuelinks',
    'created',
    'updated',
    'project',
    ...STORY_POINTS_CANDIDATES,
    'customfield_10020',
  ].join(',');
  return jiraGet(
    route`/rest/api/3/issue/${issueKey}?fields=${fields}&expand=changelog`,
  );
}

/**
 * Create an issue. `fields` must at least carry `summary`; project key
 * and issue-type id are passed separately and merged in. Returns the
 * created issue ({ id, key, self }).
 */
export async function createIssue(projectKey, issueTypeId, fields) {
  return jiraPost(route`/rest/api/3/issue`, {
    fields: {
      project: { key: projectKey },
      issuetype: { id: String(issueTypeId) },
      ...fields,
    },
  });
}

/** Update an issue's fields (e.g. set the story-points estimate). */
export async function updateIssue(issueKey, fields) {
  return jiraPut(route`/rest/api/3/issue/${issueKey}`, { fields });
}

/** Assign an issue to a user account. */
export async function assignIssue(issueKey, accountId) {
  return jiraPut(route`/rest/api/3/issue/${issueKey}/assignee`, {
    accountId,
  });
}

/** Delete an issue. */
export async function deleteIssue(issueKey) {
  return jiraDelete(route`/rest/api/3/issue/${issueKey}`);
}

/**
 * Create an issue link. For a "Blocks" link, `inwardKey` is the blocked
 * issue and `outwardKey` is the blocker ("inward is blocked by outward").
 */
export async function createIssueLink(typeName, inwardKey, outwardKey) {
  return jiraPost(route`/rest/api/3/issueLink`, {
    type: { name: typeName },
    inwardIssue: { key: inwardKey },
    outwardIssue: { key: outwardKey },
  });
}

/** Move issues to the backlog (removes them from their sprint). */
export async function moveIssuesToBacklog(issueKeys) {
  return jiraPost(route`/rest/agile/1.0/backlog/issue`, {
    issues: issueKeys,
  });
}

/**
 * Create a sprint on a board. The sprint is created in the future state;
 * start it with updateSprint({ state: 'active', ... }). Returns the
 * created sprint ({ id, name, state, ... }).
 */
export async function createSprint(boardId, { name, goal }) {
  return jiraPost(route`/rest/agile/1.0/sprint`, {
    name,
    originBoardId: boardId,
    goal: goal || '',
  });
}

/** Add issues to a sprint. */
export async function addIssuesToSprint(sprintId, issueKeys) {
  return jiraPost(route`/rest/agile/1.0/sprint/${sprintId}/issue`, {
    issues: issueKeys,
  });
}

/**
 * Update a sprint (start it with { state: 'active', startDate, endDate },
 * close it with { state: 'closed' }). Returns the updated sprint.
 */
export async function updateSprint(sprintId, patch) {
  return jiraPut(route`/rest/agile/1.0/sprint/${sprintId}`, patch);
}

/** Delete a sprint (its issues return to the backlog). */
export async function deleteSprint(sprintId) {
  return jiraDelete(route`/rest/agile/1.0/sprint/${sprintId}`);
}
