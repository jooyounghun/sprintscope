// tests/agent.test.js — unit tests for the Rovo agent action payloads.
// Pure functions only: no Jira, no Forge runtime needed.
//
// The fixture below is modeled on the verified live MOBL Sprint 1
// numbers (score 23/100, deductions 25/10/12/0/10/15/5 — see
// TEST-RESULTS.md, Phase 1 verification). The round-trip test at the
// end feeds synthetic issues through the real computeHealthScore and
// asserts the shapers report exactly what the scorer computed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  shapeHealthPayload,
  shapeScopeChangesPayload,
  shapeRiskPayload,
} from '../src/agent.mjs';
import { computeHealthScore } from '../src/scoring.mjs';

const FIELD = 'customfield_10031';

/** A getSprintData-style payload with the verified MOBL Sprint 1 shape. */
function moblFixture() {
  const row = (key, summary, assignee, points) => ({
    key,
    summary,
    status: 'In Progress',
    statusCategory: 'indeterminate',
    assignee,
    points,
    updated: '2024-04-14T00:00:00.000Z',
    ageDays: 1,
    blockedBy: [],
    addedAtMs: null,
    flags: {},
  });
  return {
    project: { key: 'MOBL', name: 'Mobile Dev' },
    board: { id: 2, name: 'MOBL Cowboys' },
    sprint: {
      id: 1,
      name: 'MOBL Sprint 1',
      state: 'active',
      goal: '',
      startDate: '2024-04-01',
      endDate: '2024-04-30',
    },
    result: {
      score: 23,
      band: 'At risk',
      deductions: [
        {
          key: 'scopeAdded',
          label: 'Scope added after sprint start',
          points: 25,
          rawPoints: 31,
          capped: true,
          issues: [
            row('MOBL-52', 'Scope item one', 'Mitch Davis', 5),
            row('MOBL-50', 'Scope item two', 'Alana Grant', 3),
            row('MOBL-49', 'Scope item three', 'Mitch Davis', 2),
          ],
        },
        {
          key: 'unestimated',
          label: 'Unestimated work',
          points: 10,
          rawPoints: 10,
          capped: false,
          issues: [
            row('MOBL-60', 'No estimate one', 'Mitch Davis', null),
            row('MOBL-61', 'No estimate two', 'Alana Grant', null),
          ],
        },
        {
          key: 'blocked',
          label: 'Blocked work',
          points: 12,
          rawPoints: 12,
          capped: false,
          issues: [
            row('MOBL-47', 'Two-Factor Authentication', 'Mitch Davis', 8),
            row('MOBL-43', 'Blocked item two', 'Alana Grant', 8),
            row('MOBL-8', 'Blocked item three', 'Mitch Davis', 1),
          ],
        },
        {
          key: 'unassigned',
          label: 'Unassigned work',
          points: 0,
          rawPoints: 0,
          capped: false,
          issues: [],
        },
        {
          key: 'stale',
          label: 'Stale work',
          points: 10,
          rawPoints: 10,
          capped: false,
          issues: [row('MOBL-70', 'Stale item one', 'Mitch Davis', 3)],
        },
        {
          key: 'pace',
          label: 'Pace risk',
          points: 15,
          rawPoints: 15,
          capped: false,
          issues: [],
        },
        {
          key: 'noGoal',
          label: 'No sprint goal',
          points: 5,
          rawPoints: 5,
          capped: false,
          issues: [],
        },
      ],
      totals: {
        totalIssues: 37,
        doneIssues: 2,
        openIssues: 35,
        totalPoints: 73,
        completedPoints: 0,
        remainingPoints: 73,
        pointsMode: 'points',
        elapsedDays: 954,
        daysLeft: -954,
        velocity: 0,
        projected: 0,
        paceReason: 'overdue',
      },
      diagnostics: {},
    },
  };
}

test('health payload reports the exact score, band and deductions', () => {
  const payload = shapeHealthPayload(moblFixture());
  assert.equal(payload.score, 23);
  assert.equal(payload.band, 'At risk');
  assert.equal(payload.project.key, 'MOBL');
  assert.equal(payload.sprint.name, 'MOBL Sprint 1');
  assert.equal(payload.totals.totalIssues, 37);
  assert.equal(payload.totals.remainingPoints, 73);
  const byKey = Object.fromEntries(
    payload.deductions.map((d) => [d.key, d]),
  );
  assert.equal(byKey.scopeAdded.points, 25);
  assert.deepEqual(byKey.scopeAdded.issueKeys, [
    'MOBL-52',
    'MOBL-50',
    'MOBL-49',
  ]);
  assert.equal(byKey.blocked.points, 12);
  assert.deepEqual(byKey.blocked.issueKeys, ['MOBL-47', 'MOBL-43', 'MOBL-8']);
  assert.equal(byKey.unassigned.points, 0);
  assert.deepEqual(byKey.unassigned.issueKeys, []);
  assert.equal(byKey.pace.points, 15);
  assert.equal(byKey.noGoal.points, 5);
  // Deduction points sum to 100 - score.
  const sum = payload.deductions.reduce((s, d) => s + d.points, 0);
  assert.equal(sum, 77);
});

test('scope-changes payload lists only the scope-added issues', () => {
  const payload = shapeScopeChangesPayload(moblFixture());
  assert.equal(payload.score, 23);
  assert.equal(payload.scopeAdded.count, 3);
  assert.equal(payload.scopeAdded.points, 25);
  assert.deepEqual(payload.scopeAdded.issues, [
    {
      key: 'MOBL-52',
      summary: 'Scope item one',
      assignee: 'Mitch Davis',
      points: 5,
    },
    {
      key: 'MOBL-50',
      summary: 'Scope item two',
      assignee: 'Alana Grant',
      points: 3,
    },
    {
      key: 'MOBL-49',
      summary: 'Scope item three',
      assignee: 'Mitch Davis',
      points: 2,
    },
  ]);
});

test('risk payload sorts deductions biggest first and drops zero ones', () => {
  const payload = shapeRiskPayload(moblFixture());
  assert.equal(payload.score, 23);
  assert.deepEqual(
    payload.risks.map((r) => [r.key, r.points]),
    [
      ['scopeAdded', 25],
      ['pace', 15],
      ['blocked', 12],
      ['unestimated', 10],
      ['stale', 10],
      ['noGoal', 5],
    ],
  );
  // The zero-point unassigned deduction is not a risk.
  assert.ok(!payload.risks.some((r) => r.key === 'unassigned'));
  assert.deepEqual(payload.risks[2].issueKeys, [
    'MOBL-47',
    'MOBL-43',
    'MOBL-8',
  ]);
});

test('shapers return an error object when there is no sprint', () => {
  const noSprint = { project: { key: 'MOBL', name: 'Mobile Dev' }, sprint: null, result: null };
  assert.deepEqual(shapeHealthPayload(noSprint), {
    error: 'No active sprint found. There is no sprint to report on.',
  });
  assert.deepEqual(shapeScopeChangesPayload(noSprint), {
    error: 'No active sprint found. There is no sprint to report on.',
  });
  assert.deepEqual(shapeRiskPayload(noSprint), {
    error: 'No active sprint found. There is no sprint to report on.',
  });
});

test('shapers pass a loader error through unchanged', () => {
  const failed = { error: 'Jira GET failed (401): Unauthorized' };
  assert.deepEqual(shapeHealthPayload(failed), failed);
  assert.deepEqual(shapeScopeChangesPayload(failed), failed);
  assert.deepEqual(shapeRiskPayload(failed), failed);
});

// --- Round-trip: real scorer output into the shapers -----------------------

const NOW = Date.parse('2024-04-15T12:00:00.000Z');
const SPRINT = {
  id: 1,
  name: 'MOBL Sprint 1',
  state: 'active',
  goal: '',
  startDate: '2024-04-01T00:00:00.000Z',
  endDate: '2024-04-30T00:00:00.000Z',
};

function sprintChange(at) {
  return {
    created: at,
    items: [
      {
        field: 'Sprint',
        fieldId: 'customfield_10020',
        fieldtype: 'custom',
        from: null,
        fromString: null,
        to: '1',
        toString: 'MOBL Sprint 1',
      },
    ],
  };
}

function makeIssue({
  key,
  summary = 'Test issue',
  status = 'In Progress',
  statusCategory = 'indeterminate',
  assignee = { displayName: 'Alice' },
  points = 3,
  updated = '2024-04-14T00:00:00.000Z',
  issuelinks = [],
  changelog = [],
} = {}) {
  return {
    key,
    fields: {
      summary,
      status: { name: status, statusCategory: { key: statusCategory } },
      assignee,
      created: '2024-03-31T00:00:00.000Z',
      updated,
      issuelinks,
      [FIELD]: points,
    },
    changelog: { histories: changelog },
  };
}

test('shapers report exactly what the scorer computed (round-trip)', () => {
  const issues = [
    // In the sprint from the start: clean.
    makeIssue({
      key: 'MOBL-10',
      summary: 'In sprint from the start',
      points: 5,
      changelog: [sprintChange('2024-04-01T00:00:00.000Z')],
    }),
    // Entered 2024-04-10, after the start: scope added -3 -5 = -8.
    makeIssue({
      key: 'MOBL-11',
      summary: 'Added mid-sprint',
      assignee: { displayName: 'Bob' },
      points: 5,
      changelog: [sprintChange('2024-04-10T00:00:00.000Z')],
    }),
    // Blocked by MOBL-11 and unestimated: blocked -4, unestimated -2.
    makeIssue({
      key: 'MOBL-12',
      summary: 'Blocked and unestimated',
      points: null,
      issuelinks: [
        {
          type: { inward: 'is blocked by', outward: 'blocks' },
          inwardIssue: {
            key: 'MOBL-11',
            fields: {
              summary: 'Added mid-sprint',
              status: {
                name: 'In Progress',
                statusCategory: { key: 'indeterminate' },
              },
            },
          },
        },
      ],
    }),
    // Done, 20 points: pace stays on track (20 done vs 10 remaining).
    makeIssue({
      key: 'MOBL-13',
      summary: 'Finished work',
      status: 'Done',
      statusCategory: 'done',
      points: 20,
    }),
  ];
  const result = computeHealthScore(issues, SPRINT, {}, FIELD, NOW);
  // Scope -8, unestimated -2, blocked -4, no goal -5 = -19 -> 81.
  assert.equal(result.score, 81);
  assert.equal(result.band, 'On track');

  const data = {
    project: { key: 'MOBL', name: 'Mobile Dev' },
    sprint: SPRINT,
    result,
  };
  const health = shapeHealthPayload(data);
  assert.equal(health.score, 81);
  assert.equal(health.band, 'On track');
  const scope = health.deductions.find((d) => d.key === 'scopeAdded');
  assert.equal(scope.points, 8);
  assert.deepEqual(scope.issueKeys, ['MOBL-11']);

  const changes = shapeScopeChangesPayload(data);
  assert.equal(changes.scopeAdded.count, 1);
  assert.deepEqual(changes.scopeAdded.issues, [
    { key: 'MOBL-11', summary: 'Added mid-sprint', assignee: 'Bob', points: 5 },
  ]);

  const risks = shapeRiskPayload(data);
  assert.deepEqual(
    risks.risks.map((r) => [r.key, r.points]),
    [
      ['scopeAdded', 8],
      ['noGoal', 5],
      ['blocked', 4],
      ['unestimated', 2],
    ],
  );
});
