// src/index.js — the single resolver for all SprintScope UI modules.
//
// Handlers:
// - getSprintData({ projectKey?, sprintId? }): the dashboard payload —
//   project, board, sprint list, selected sprint, health score, drill-down
//   issue lists and discovery diagnostics. No project key or sprint id is
//   ever hardcoded: the resolver auto-detects the first software project
//   with an active sprint when the caller does not say which project it is
//   in, and degrades gracefully (empty state) when there is no sprint.
//   Stored per-project settings (KVS) are loaded and applied to scoring;
//   the effective settings and the seed status ride in diagnostics.
// - getSettings / saveSettings / resetSettings: per-project thresholds.
// - getIssueContext({ issueKey, projectKey? }): per-issue risk context
//   for the issue panel — the issue's sprints, its risk flags, blockers,
//   and the sprint's health score.
// - assignIssue / moveToBacklog / setEstimate: one-click actions.
// - seedDemoSprint / resetDemoData: demo-sprint seeding and cleanup.
// - getText(): kept for backwards compatibility (Phase 1 issue panel).
// - getSprintHealth / listScopeChanges / explainRisk: plain Forge
//   functions backing the Rovo agent actions. They read through the
//   same loadSprintHealthData path as getSprintData and only reshape
//   the result into small plain-JSON payloads (src/agent.mjs), so the
//   agent can never disagree with the dashboard.

import Resolver from '@forge/resolver';
import {
  computeHealthScore,
  summarizeIssue,
  DEFAULT_SETTINGS,
} from './scoring.mjs';
import {
  discoverSprintFieldId,
  getBlockers,
  getBlocks,
  getIssueSprints,
} from './sprint.mjs';
import { sanitizeSettings } from './settings.mjs';
import {
  loadSettings,
  storeSettings,
  clearSettings,
  loadSeed,
  storeSeed,
  clearSeed,
} from './store.js';
import { buildSeedPlan, SEED_SPRINT_NAME, SEED_SPRINT_GOAL } from './seed.mjs';
import {
  shapeHealthPayload,
  shapeScopeChangesPayload,
  shapeRiskPayload,
} from './agent.mjs';
import {
  listProjects,
  listScrumBoards,
  listSprints,
  searchSprintIssues,
  getIssue,
  listIssueTypes,
  getCreateMeta,
  createIssue,
  updateIssue,
  assignIssue,
  deleteIssue,
  createIssueLink,
  moveIssuesToBacklog,
  createSprint,
  addIssuesToSprint,
  updateSprint,
  deleteSprint,
  STORY_POINTS_CANDIDATES,
} from './jira.js';

const resolver = new Resolver();

resolver.define('getText', () => 'Hello, world!');

/**
 * Find the project/board/sprint to show.
 * - projectKey given: use that project.
 * - otherwise: scan software projects in order and take the first board
 *   with an active sprint; if none has one, take the first software
 *   project + board (the dashboard then shows the no-active-sprint state).
 * Returns { project, board, sprints, sprint } where sprint may be null.
 *
 * Board picking matters: the Agile API does not order a project's boards
 * by "has an active sprint", so boards[0] can be a board with no sprints
 * at all (MOBL Baltimore came before MOBL Cowboys, which holds the
 * active MOBL Sprint 1). Every board of the project is therefore checked
 * for an active sprint before falling back to the first board.
 */
async function pickBoard(projectKey) {
  const boards = await listScrumBoards(projectKey);
  let fallback = null;
  for (const board of boards) {
    const boardSprints = await listSprints(board.id);
    const active = boardSprints.find((s) => s.state === 'active');
    if (active) return { board, sprints: boardSprints };
    if (!fallback) fallback = { board, sprints: boardSprints };
  }
  return fallback;
}

async function resolveSprint(requestedProjectKey, requestedSprintId) {
  const projects = await listProjects();
  const software = projects.filter((p) => p.projectTypeKey === 'software');
  const ordered =
    software.length > 0 ? software : projects;

  let chosenProject = null;
  let chosenBoard = null;
  let sprints = [];

  if (requestedProjectKey) {
    chosenProject =
      ordered.find((p) => p.key === requestedProjectKey) || null;
    if (chosenProject) {
      const picked = await pickBoard(chosenProject.key);
      if (picked) {
        chosenBoard = picked.board;
        sprints = picked.sprints;
      }
    }
  } else {
    for (const project of ordered) {
      const picked = await pickBoard(project.key);
      if (!picked) continue;
      const active = picked.sprints.find((s) => s.state === 'active');
      if (active) {
        chosenProject = project;
        chosenBoard = picked.board;
        sprints = picked.sprints;
        break;
      }
      if (!chosenProject) {
        chosenProject = project;
        chosenBoard = picked.board;
        sprints = picked.sprints;
      }
    }
  }

  if (!chosenProject || !chosenBoard) {
    return { project: chosenProject, board: chosenBoard, sprints: [], sprint: null };
  }
  if (!sprints.length) {
    sprints = await listSprints(chosenBoard.id);
  }

  let sprint = null;
  if (requestedSprintId) {
    sprint =
      sprints.find((s) => String(s.id) === String(requestedSprintId)) || null;
  }
  if (!sprint) {
    sprint = sprints.find((s) => s.state === 'active') || sprints[0] || null;
  }
  return { project: chosenProject, board: chosenBoard, sprints, sprint };
}

/**
 * Shared data path for the dashboard resolver and the Rovo agent
 * actions: resolve project/board/sprint, load per-project settings,
 * search the sprint's issues, discover the story-points field and
 * compute the health score. Returns the same payload getSprintData
 * has always returned, so the dashboard and the agent can never
 * disagree about the numbers.
 */
async function loadSprintHealthData(requestedProjectKey, requestedSprintId) {
  const nowMs = Date.now();
  try {
    const { project, board, sprints, sprint } = await resolveSprint(
      requestedProjectKey,
      requestedSprintId,
    );

    // Per-project settings override (KVS) and seed status. Stored
    // settings are sanitised before use; absent means "defaults".
    let settings = DEFAULT_SETTINGS;
    let settingsCustomized = false;
    let seed = null;
    if (project) {
      const stored = await loadSettings(project.key);
      if (stored) {
        settings = sanitizeSettings(stored);
        settingsCustomized = true;
      }
      seed = (await loadSeed(project.key)) || null;
    }

    const base = {
      project: project
        ? { key: project.key, name: project.name }
        : null,
      board: board ? { id: board.id, name: board.name } : null,
      sprints: sprints.map((s) => ({
        id: s.id,
        name: s.name,
        state: s.state,
        goal: s.goal || '',
        startDate: s.startDate || null,
        endDate: s.endDate || null,
      })),
      sprint: null,
      result: null,
      seed: seed
        ? {
            sprintId: seed.sprintId,
            issueCount: (seed.issueKeys || []).length,
          }
        : null,
      // Effective settings, also when there is no sprint (the settings
      // form needs them even then).
      settings,
      settingsCustomized,
      asOf: new Date(nowMs).toISOString(),
    };
    if (!sprint) return base;

    base.sprint = {
      id: sprint.id,
      name: sprint.name,
      state: sprint.state,
      goal: sprint.goal || '',
      startDate: sprint.startDate || null,
      endDate: sprint.endDate || null,
    };

    const { issues, total, truncated } = await searchSprintIssues(sprint.id);

    // Runtime discovery of the story-points field: try the known candidates
    // and use the one actually populated on this sprint's issues. If neither
    // is populated anywhere, scoring falls back to issue counts.
    const coverage = {};
    for (const fieldId of STORY_POINTS_CANDIDATES) {
      coverage[fieldId] = issues.filter(
        (issue) => typeof issue?.fields?.[fieldId] === 'number',
      ).length;
    }
    let storyPointsFieldId = null;
    for (const fieldId of STORY_POINTS_CANDIDATES) {
      if (coverage[fieldId] > 0) {
        storyPointsFieldId = fieldId;
        break;
      }
    }
    const sprintFieldId = discoverSprintFieldId(issues);

    const result = computeHealthScore(
      issues,
      sprint,
      settings,
      storyPointsFieldId,
      nowMs,
    );

    base.result = {
      ...result,
      diagnostics: {
        ...result.diagnostics,
        sprintFieldId,
        storyPointsCoverage: coverage,
        totalIssuesInSprint: total,
        truncated,
        settings,
        settingsCustomized,
      },
    };
    return base;
  } catch (error) {
    console.error('getSprintData failed:', error);
    return { error: error?.message || 'Failed to load sprint data.' };
  }
}

resolver.define('getSprintData', async ({ payload }) => {
  return loadSprintHealthData(
    payload?.projectKey || null,
    payload?.sprintId || null,
  );
});

resolver.define('getSettings', async ({ payload }) => {
  const projectKey = payload?.projectKey;
  if (!projectKey) return { error: 'projectKey is required.' };
  try {
    const stored = await loadSettings(projectKey);
    return {
      settings: sanitizeSettings(stored),
      customized: !!stored,
    };
  } catch (error) {
    console.error('getSettings failed:', error);
    return { error: error?.message || 'Failed to load settings.' };
  }
});

resolver.define('saveSettings', async ({ payload }) => {
  const projectKey = payload?.projectKey;
  if (!projectKey) return { error: 'projectKey is required.' };
  try {
    const settings = sanitizeSettings(payload?.settings);
    await storeSettings(projectKey, settings);
    return { settings, customized: true };
  } catch (error) {
    console.error('saveSettings failed:', error);
    return { error: error?.message || 'Failed to save settings.' };
  }
});

resolver.define('resetSettings', async ({ payload }) => {
  const projectKey = payload?.projectKey;
  if (!projectKey) return { error: 'projectKey is required.' };
  try {
    await clearSettings(projectKey);
    return { settings: DEFAULT_SETTINGS, customized: false };
  } catch (error) {
    console.error('resetSettings failed:', error);
    return { error: error?.message || 'Failed to reset settings.' };
  }
});

/**
 * Per-issue risk context for the issue panel. Loads the issue (with
 * changelog + links), finds its sprints from the Sprint custom field,
 * and — when it belongs to a sprint — scores that sprint and reports
 * this issue's flags inside it. Reuses the same scoring helpers as the
 * dashboard, so the panel can never disagree with the dashboard.
 */
resolver.define('getIssueContext', async ({ payload }) => {
  const issueKey = payload?.issueKey;
  const projectKey = payload?.projectKey || null;
  if (!issueKey) return { error: 'issueKey is required.' };
  const nowMs = Date.now();
  try {
    const issue = await getIssue(issueKey);
    const sprintFieldId =
      discoverSprintFieldId([issue]) || 'customfield_10020';
    const sprints = getIssueSprints(issue, sprintFieldId);
    const issueProjectKey = issue?.fields?.project?.key || projectKey;

    const blockedBy = getBlockers(issue)
      .filter((b) => !b.resolved)
      .map((b) => b.key);
    const blocks = getBlocks(issue).map((b) => ({
      key: b.key,
      summary: b.summary,
      resolved: b.resolved,
    }));

    const base = {
      issue: {
        key: issue.key,
        summary: issue?.fields?.summary || '',
        status: issue?.fields?.status?.name || '',
        statusCategory:
          issue?.fields?.status?.statusCategory?.key || '',
        assignee: issue?.fields?.assignee?.displayName || null,
        updated: issue?.fields?.updated || null,
      },
      flags: null,
      blockedBy,
      blocks,
      sprints: sprints.map((s) => ({
        id: s.id,
        name: s.name,
        state: s.state,
        goal: s.goal || '',
        startDate: s.startDate,
        endDate: s.endDate,
      })),
      inSprint: sprints.length > 0,
      sprint: null,
      score: null,
      band: null,
    };
    if (!sprints.length) return base;

    const sprint =
      sprints.find((s) => s.state === 'active') || sprints[0];
    const { issues } = await searchSprintIssues(sprint.id);

    // Same story-points discovery as getSprintData.
    const coverage = {};
    for (const fieldId of STORY_POINTS_CANDIDATES) {
      coverage[fieldId] = issues.filter(
        (i) => typeof i?.fields?.[fieldId] === 'number',
      ).length;
    }
    let storyPointsFieldId = null;
    for (const fieldId of STORY_POINTS_CANDIDATES) {
      if (coverage[fieldId] > 0) {
        storyPointsFieldId = fieldId;
        break;
      }
    }

    let settings = DEFAULT_SETTINGS;
    if (issueProjectKey) {
      const stored = await loadSettings(issueProjectKey);
      if (stored) settings = sanitizeSettings(stored);
    }

    const result = computeHealthScore(
      issues,
      sprint,
      settings,
      storyPointsFieldId,
      nowMs,
    );
    // This issue's flags (summarizeIssue leaves `stale` unset; the
    // scorer fills it in — mirror that here with the same rule).
    const summary = summarizeIssue(issue, sprint, storyPointsFieldId, nowMs);
    summary.flags.stale =
      !summary.flags.done &&
      summary.ageDays !== null &&
      summary.ageDays > settings.staleDays;

    return {
      ...base,
      issue: {
        ...base.issue,
        points: summary.points,
        ageDays: summary.ageDays,
      },
      flags: summary.flags,
      sprint: {
        id: sprint.id,
        name: sprint.name,
        state: sprint.state,
        goal: sprint.goal || '',
        startDate: sprint.startDate,
        endDate: sprint.endDate,
      },
      score: result.score,
      band: result.band,
    };
  } catch (error) {
    console.error('getIssueContext failed:', error);
    return { error: error?.message || 'Failed to load issue context.' };
  }
});

/** One-click action: assign an issue to the invoking user. */
resolver.define('assignIssue', async ({ payload }) => {
  const issueKey = payload?.issueKey;
  const accountId = payload?.accountId;
  if (!issueKey || !accountId) {
    return { error: 'issueKey and accountId are required.' };
  }
  try {
    await assignIssue(issueKey, accountId);
    return { ok: true, issueKey };
  } catch (error) {
    console.error('assignIssue failed:', error);
    return { error: error?.message || 'Failed to assign issue.' };
  }
});

/** One-click action: move an issue to the backlog (out of its sprint). */
resolver.define('moveToBacklog', async ({ payload }) => {
  const issueKey = payload?.issueKey;
  if (!issueKey) return { error: 'issueKey is required.' };
  try {
    await moveIssuesToBacklog([issueKey]);
    return { ok: true, issueKey };
  } catch (error) {
    console.error('moveToBacklog failed:', error);
    return { error: error?.message || 'Failed to move issue to backlog.' };
  }
});

/** One-click action: set an issue's story-points estimate (0–100). */
resolver.define('setEstimate', async ({ payload }) => {
  const issueKey = payload?.issueKey;
  const points = Number(payload?.points);
  if (!issueKey) return { error: 'issueKey is required.' };
  if (!Number.isFinite(points) || points < 0 || points > 100) {
    return { error: 'Provide an estimate between 0 and 100.' };
  }
  const fieldId = payload?.fieldId || STORY_POINTS_CANDIDATES[0];
  try {
    await updateIssue(issueKey, { [fieldId]: points });
    return { ok: true, issueKey, points };
  } catch (error) {
    console.error('setEstimate failed:', error);
    return { error: error?.message || 'Failed to set estimate.' };
  }
});

/**
 * Seed a demo sprint: create a sprint on the project's board, create 9
 * issues and add them, start the sprint, then create 3 more issues and
 * add them (so they count as scope added), then create the 2 blocker
 * links. Records everything in KVS so resetDemoData can remove exactly
 * what was created. Refuses when a seed already exists for the project.
 */
resolver.define('seedDemoSprint', async ({ payload }) => {
  const projectKey = payload?.projectKey;
  const accountId = payload?.accountId || null;
  const storyPointsFieldId =
    payload?.storyPointsFieldId || STORY_POINTS_CANDIDATES[0];
  if (!projectKey) return { error: 'projectKey is required.' };
  try {
    const existing = await loadSeed(projectKey);
    if (existing) {
      return {
        error:
          'A demo sprint already exists for this project. Reset demo data first.',
      };
    }
    const { board } = await resolveSprint(projectKey, null);
    if (!board) return { error: 'No Scrum board found for this project.' };

    // Pick the issue type via create metadata: the story-points field
    // must be on the type's create screen, or creation fails with 400
    // "Field ... cannot be set. It is not on the appropriate screen".
    // On this site the Task type's screens do not include it (verified
    // live 2026-12-10: both POST create and PUT edit fail for Task).
    // Prefer Story, then Task, then any non-subtask type that accepts
    // the field. If no type accepts it, fall back to Task and set
    // points after creation where possible — the sprint still seeds,
    // just with a different score (see pointsSet in the result).
    let seedType = null;
    let pointsOnCreate = false;
    try {
      const metaTypes = await getCreateMeta(projectKey);
      const accepts = (t) =>
        !t.subtask &&
        t.fields &&
        Object.prototype.hasOwnProperty.call(t.fields, storyPointsFieldId);
      seedType =
        metaTypes.find((t) => t.name === 'Story' && accepts(t)) ||
        metaTypes.find((t) => t.name === 'Task' && accepts(t)) ||
        metaTypes.find(accepts) ||
        null;
      pointsOnCreate = !!seedType;
    } catch (metaError) {
      console.error('seed create-meta lookup failed, falling back:', metaError);
    }
    if (!seedType) {
      const types = await listIssueTypes();
      seedType =
        types.find((t) => t.name === 'Task' && !t.subtask) ||
        types.find((t) => !t.subtask);
    }
    if (!seedType) return { error: 'No usable issue type found.' };

    const sprint = await createSprint(board.id, {
      name: SEED_SPRINT_NAME,
      goal: SEED_SPRINT_GOAL,
    });
    const plan = buildSeedPlan({ accountId, storyPointsFieldId });
    const created = [];
    let pointsSet = false;
    try {
      const keyByRef = {};
      const createPlanned = async (def) => {
        const fields = { summary: def.summary };
        if (def.assigneeAccountId) {
          fields.assignee = { accountId: def.assigneeAccountId };
        }
        if (pointsOnCreate && def.points !== null) {
          fields[storyPointsFieldId] = def.points;
        }
        const createdIssue = await createIssue(
          projectKey,
          seedType.id,
          fields,
        );
        keyByRef[def.ref] = createdIssue.key;
        created.push(createdIssue.key);
        if (def.points !== null) {
          if (pointsOnCreate) {
            pointsSet = true;
          } else {
            // Field is on no create screen: try the edit call. If
            // that fails too, leave the issue unestimated rather
            // than failing the whole seed.
            try {
              await updateIssue(createdIssue.key, {
                [storyPointsFieldId]: def.points,
              });
              pointsSet = true;
            } catch (putError) {
              console.error(
                'seed: could not set story points on',
                createdIssue.key,
                putError,
              );
            }
          }
        }
        return createdIssue.key;
      };

      const initial = plan.issues.filter((i) => !i.addAfterStart);
      const initialKeys = [];
      for (const def of initial) {
        initialKeys.push(await createPlanned(def));
      }
      await addIssuesToSprint(sprint.id, initialKeys);

      const now = new Date();
      const end = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
      await updateSprint(sprint.id, {
        state: 'active',
        name: SEED_SPRINT_NAME,
        goal: SEED_SPRINT_GOAL,
        startDate: now.toISOString(),
        endDate: end.toISOString(),
      });

      const late = plan.issues.filter((i) => i.addAfterStart);
      const lateKeys = [];
      for (const def of late) {
        lateKeys.push(await createPlanned(def));
      }
      await addIssuesToSprint(sprint.id, lateKeys);

      for (const link of plan.links) {
        await createIssueLink(
          link.type,
          keyByRef[link.inwardRef],
          keyByRef[link.outwardRef],
        );
      }
    } catch (stepError) {
      // Best-effort cleanup so a failed seed leaves no partial data.
      for (const key of created) {
        try {
          await deleteIssue(key);
        } catch (cleanupError) {
          console.error('seed cleanup failed for', key, cleanupError);
        }
      }
      try {
        await deleteSprint(sprint.id);
      } catch (cleanupError) {
        console.error('seed cleanup failed for sprint', cleanupError);
      }
      throw stepError;
    }

    const seed = {
      sprintId: sprint.id,
      boardId: board.id,
      issueKeys: created,
      issueType: seedType.name,
      pointsSet,
      createdAt: new Date().toISOString(),
    };
    await storeSeed(projectKey, seed);
    return {
      ok: true,
      sprintId: sprint.id,
      sprintName: SEED_SPRINT_NAME,
      issueKeys: created,
      issueType: seedType.name,
      // True when story points were actually set on the seeded issues.
      // False means the score differs from the 58 prediction: with no
      // points, unestimated caps at −10 and scope-added is −9, so the
      // expected score is 62 instead (deductions −38).
      pointsSet,
      boardId: board.id,
    };
  } catch (error) {
    console.error('seedDemoSprint failed:', error);
    return { error: error?.message || 'Failed to seed demo sprint.' };
  }
});

/**
 * Remove a seeded demo sprint: delete exactly the issues recorded in the
 * seed record (never anything else), then delete the sprint — or close
 * it when deletion is not available — and clear the seed record.
 */
resolver.define('resetDemoData', async ({ payload }) => {
  const projectKey = payload?.projectKey;
  if (!projectKey) return { error: 'projectKey is required.' };
  try {
    const seed = await loadSeed(projectKey);
    if (!seed) {
      return { error: 'No seeded demo data found for this project.' };
    }
    const deletedIssues = [];
    const failedIssues = [];
    for (const key of seed.issueKeys || []) {
      try {
        await deleteIssue(key);
        deletedIssues.push(key);
      } catch (error) {
        console.error('resetDemoData: could not delete', key, error);
        failedIssues.push(key);
      }
    }
    let sprintDeleted = false;
    let sprintClosed = false;
    if (seed.sprintId) {
      try {
        await deleteSprint(seed.sprintId);
        sprintDeleted = true;
      } catch (error) {
        try {
          await updateSprint(seed.sprintId, { state: 'closed' });
          sprintClosed = true;
        } catch (closeError) {
          console.error(
            'resetDemoData: could not delete or close sprint',
            closeError,
          );
        }
      }
    }
    await clearSeed(projectKey);
    return {
      ok: true,
      deletedIssues,
      failedIssues,
      sprintDeleted,
      sprintClosed,
    };
  } catch (error) {
    console.error('resetDemoData failed:', error);
    return { error: error?.message || 'Failed to reset demo data.' };
  }
});

/**
 * Rovo agent actions. Each is a plain Forge function (not a resolver
 * handler): Rovo calls it with the action inputs as the payload and
 * hands the returned JSON to the agent. All three read through
 * loadSprintHealthData — the exact same data path as the dashboard —
 * and only reshape it into small plain-JSON payloads the agent can
 * quote directly. No new scopes: the reads use the scopes already
 * declared for the dashboard.
 */
export async function getSprintHealth(payload) {
  const data = await loadSprintHealthData(payload?.projectKey || null, null);
  return shapeHealthPayload(data);
}

export async function listScopeChanges(payload) {
  const data = await loadSprintHealthData(payload?.projectKey || null, null);
  return shapeScopeChangesPayload(data);
}

export async function explainRisk(payload) {
  const data = await loadSprintHealthData(payload?.projectKey || null, null);
  return shapeRiskPayload(data);
}

export const handler = resolver.getDefinitions();
