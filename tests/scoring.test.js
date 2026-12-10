// tests/scoring.test.js — unit tests for the Sprint Health Score.
// Pure functions only: no Jira, no Forge runtime needed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeHealthScore, bandFor, DEFAULT_SETTINGS } from '../src/scoring.mjs';

const FIELD = 'customfield_10031';
// Mid-sprint "now": sprint runs 2024-04-01 -> 2024-04-30, so at this moment
// 14.5 days have elapsed and 14.5 days are left.
const NOW = Date.parse('2024-04-15T12:00:00.000Z');
const SPRINT = {
  id: 1,
  name: 'MOBL Sprint 1',
  state: 'active',
  goal: 'Ship the thing',
  startDate: '2024-04-01T00:00:00.000Z',
  endDate: '2024-04-30T00:00:00.000Z',
};
const NO_GOAL_SPRINT = { ...SPRINT, goal: '' };

function sprintChange({ at, to = '1', fieldId = 'customfield_10020' }) {
  return {
    created: at,
    items: [
      {
        field: 'Sprint',
        fieldId,
        fieldtype: 'custom',
        from: null,
        fromString: null,
        to,
        toString: 'MOBL Sprint 1',
      },
    ],
  };
}

function makeIssue({
  key = 'MOBL-1',
  summary = 'Test issue',
  status = 'In Progress',
  statusCategory = 'indeterminate',
  assignee = { displayName: 'Alice' },
  points = 3,
  created = '2024-03-31T00:00:00.000Z',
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
      created,
      updated,
      issuelinks,
      [FIELD]: points,
    },
    changelog: { histories: changelog },
  };
}

const doneIssue = (key, points = 10) =>
  makeIssue({
    key,
    status: 'Done',
    statusCategory: 'done',
    points,
    updated: '2024-04-14T00:00:00.000Z',
  });

function deduction(result, key) {
  return result.deductions.find((d) => d.key === key);
}

test('empty sprint with a goal scores 100 / On track', () => {
  const result = computeHealthScore([], SPRINT, {}, FIELD, NOW);
  assert.equal(result.score, 100);
  assert.equal(result.band, 'On track');
  assert.equal(result.totals.totalIssues, 0);
});

test('empty sprint without a goal loses only the 5 no-goal points', () => {
  const result = computeHealthScore([], NO_GOAL_SPRINT, {}, FIELD, NOW);
  assert.equal(result.score, 95);
  assert.equal(deduction(result, 'noGoal').points, 5);
});

test('no sprint at all does not crash', () => {
  const result = computeHealthScore([], null, {}, FIELD, NOW);
  assert.equal(typeof result.score, 'number');
  assert.equal(result.score, 95); // only the no-goal deduction fires
});

test('all issues Done scores 100', () => {
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 5), doneIssue('MOBL-2', 8)],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(result.score, 100);
  assert.equal(result.band, 'On track');
});

test('scope added: issue entering after start deducts 3 + its points', () => {
  const added = makeIssue({
    key: 'MOBL-9',
    points: 5,
    changelog: [sprintChange({ at: '2024-04-05T00:00:00.000Z' })],
  });
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), added],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'scopeAdded').points, 8);
  assert.deepEqual(
    deduction(result, 'scopeAdded').issues.map((i) => i.key),
    ['MOBL-9'],
  );
  assert.equal(result.score, 92);
});

test('scope added: entering exactly at startDate does NOT count', () => {
  const issue = makeIssue({
    key: 'MOBL-9',
    points: 5,
    changelog: [sprintChange({ at: '2024-04-01T00:00:00.000Z' })],
  });
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), issue],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'scopeAdded').points, 0);
  assert.equal(result.score, 100);
});

test('scope added: created after start with no changelog entry counts', () => {
  const issue = makeIssue({
    key: 'MOBL-9',
    points: 2,
    created: '2024-04-10T00:00:00.000Z',
    changelog: [],
  });
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), issue],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'scopeAdded').points, 5); // 3 + 2 pts
});

test('scope added: deduction is capped at -25', () => {
  const added = Array.from({ length: 5 }, (_, i) =>
    makeIssue({
      key: `MOBL-${10 + i}`,
      points: 5,
      changelog: [sprintChange({ at: '2024-04-05T00:00:00.000Z' })],
    }),
  );
  // 5 Done x 5 pts keeps pace safe (completed 25, remaining 25).
  const done = Array.from({ length: 5 }, (_, i) => doneIssue(`MOBL-${20 + i}`, 5));
  const result = computeHealthScore([...done, ...added], SPRINT, {}, FIELD, NOW);
  const d = deduction(result, 'scopeAdded');
  assert.equal(d.rawPoints, 40);
  assert.equal(d.points, 25);
  assert.equal(d.capped, true);
  assert.equal(result.score, 75);
  assert.equal(result.band, 'Watch');
});

test('unestimated: non-Done issue without points deducts 2', () => {
  const issue = makeIssue({ key: 'MOBL-9', points: null });
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), issue],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'unestimated').points, 2);
  assert.equal(result.score, 98);
});

test('unestimated: Done issues without points do NOT count', () => {
  const issue = doneIssue('MOBL-2', null);
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), issue],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'unestimated').points, 0);
  assert.equal(result.score, 100);
});

test('unestimated: deduction is capped at -10', () => {
  const issues = Array.from({ length: 6 }, (_, i) =>
    makeIssue({ key: `MOBL-${10 + i}`, points: null }),
  );
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), ...issues],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  const d = deduction(result, 'unestimated');
  assert.equal(d.rawPoints, 12);
  assert.equal(d.points, 10);
  assert.equal(d.capped, true);
});

test('blocked: unresolved "is blocked by" link deducts 4', () => {
  const issue = makeIssue({
    key: 'MOBL-9',
    issuelinks: [
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: {
          key: 'MOBL-2',
          fields: {
            summary: 'Blocker',
            status: {
              name: 'In Progress',
              statusCategory: { key: 'indeterminate' },
            },
          },
        },
      },
    ],
  });
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), issue],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'blocked').points, 4);
  assert.deepEqual(deduction(result, 'blocked').issues[0].blockedBy, ['MOBL-2']);
  assert.equal(result.score, 96);
});

test('blocked: blocker that is Done does NOT count', () => {
  const issue = makeIssue({
    key: 'MOBL-9',
    issuelinks: [
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: {
          key: 'MOBL-2',
          fields: {
            summary: 'Blocker',
            status: { name: 'Done', statusCategory: { key: 'done' } },
          },
        },
      },
    ],
  });
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), issue],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'blocked').points, 0);
  assert.equal(result.score, 100);
});

test('blocked: deduction is capped at -20', () => {
  const issues = Array.from({ length: 6 }, (_, i) =>
    makeIssue({
      key: `MOBL-${10 + i}`,
      issuelinks: [
        {
          type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
          inwardIssue: {
            key: `MOBL-${30 + i}`,
            fields: {
              summary: 'Blocker',
              status: {
                name: 'In Progress',
                statusCategory: { key: 'indeterminate' },
              },
            },
          },
        },
      ],
    }),
  );
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 30), ...issues],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  const d = deduction(result, 'blocked');
  assert.equal(d.rawPoints, 24);
  assert.equal(d.points, 20);
  assert.equal(d.capped, true);
});

test('unassigned: non-Done issue without assignee deducts 2', () => {
  const issue = makeIssue({ key: 'MOBL-9', assignee: null });
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), issue],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'unassigned').points, 2);
  assert.equal(result.score, 98);
});

test('unassigned: deduction is capped at -10', () => {
  const issues = Array.from({ length: 6 }, (_, i) =>
    makeIssue({ key: `MOBL-${10 + i}`, assignee: null }),
  );
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), ...issues],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'unassigned').points, 10);
});

test('stale: non-Done issue untouched for > 5 days deducts 2', () => {
  const issue = makeIssue({
    key: 'MOBL-9',
    updated: '2024-04-01T00:00:00.000Z',
  });
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), issue],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'stale').points, 2);
  assert.equal(result.score, 98);
});

test('stale: Done issue untouched for weeks does NOT count', () => {
  const issue = doneIssue('MOBL-2', 5);
  issue.fields.updated = '2024-03-01T00:00:00.000Z';
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), issue],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'stale').points, 0);
  assert.equal(result.score, 100);
});

test('stale: deduction is capped at -10', () => {
  const issues = Array.from({ length: 6 }, (_, i) =>
    makeIssue({
      key: `MOBL-${10 + i}`,
      updated: '2024-04-01T00:00:00.000Z',
    }),
  );
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 10), ...issues],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'stale').points, 10);
});

test('pace: behind pace deducts 15', () => {
  const open = Array.from({ length: 4 }, (_, i) =>
    makeIssue({ key: `MOBL-${10 + i}`, points: 5 }),
  );
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 5), ...open],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  // Completed 5 pts in 14.5 days -> ~5 pts projected, 20 remaining.
  assert.equal(deduction(result, 'pace').points, 15);
  assert.equal(result.totals.paceReason, 'behind-pace');
  assert.equal(result.score, 85);
});

test('pace: on pace deducts nothing', () => {
  const open = [makeIssue({ key: 'MOBL-9', points: 5 })];
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 15), ...open],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'pace').points, 0);
  assert.equal(result.totals.paceReason, 'on-pace');
});

test('pace: overdue sprint with remaining work deducts 15', () => {
  const lateNow = Date.parse('2024-05-05T12:00:00.000Z');
  const open = [
    makeIssue({
      key: 'MOBL-9',
      points: 5,
      updated: '2024-05-04T00:00:00.000Z',
    }),
  ];
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 5), ...open],
    SPRINT,
    {},
    FIELD,
    lateNow,
  );
  assert.equal(deduction(result, 'pace').points, 15);
  assert.equal(result.totals.paceReason, 'overdue');
  assert.equal(result.score, 85);
});

test('pace: no remaining work means no pace risk', () => {
  const result = computeHealthScore(
    [doneIssue('MOBL-1', 5)],
    SPRINT,
    {},
    FIELD,
    NOW,
  );
  assert.equal(deduction(result, 'pace').points, 0);
  assert.equal(result.totals.paceReason, 'nothing-remaining');
});

test('pace: sprint not started yet means no pace risk', () => {
  const beforeStart = Date.parse('2024-03-31T12:00:00.000Z');
  const open = [makeIssue({ key: 'MOBL-9', points: 5 })];
  const result = computeHealthScore(open, SPRINT, {}, FIELD, beforeStart);
  assert.equal(deduction(result, 'pace').points, 0);
  assert.equal(result.totals.paceReason, 'not-started');
});

test('no story points anywhere: issue-count mode, unestimated does not fire', () => {
  const issues = [
    doneIssue('MOBL-1', null),
    doneIssue('MOBL-2', null),
    makeIssue({ key: 'MOBL-3', points: null }),
    makeIssue({ key: 'MOBL-4', points: null }),
  ];
  const result = computeHealthScore(issues, SPRINT, {}, FIELD, NOW);
  assert.equal(result.totals.pointsMode, 'issues');
  assert.equal(deduction(result, 'unestimated').points, 0);
  // 2 done / 2 open, 14.5 days elapsed and left: projected 2 >= 2.
  assert.equal(deduction(result, 'pace').points, 0);
  assert.equal(result.score, 100);
});

test('bands: boundaries are exact', () => {
  assert.equal(bandFor(100), 'On track');
  assert.equal(bandFor(80), 'On track');
  assert.equal(bandFor(79), 'Watch');
  assert.equal(bandFor(60), 'Watch');
  assert.equal(bandFor(59), 'At risk');
  assert.equal(bandFor(0), 'At risk');
});

test('worst case: deductions are bounded by the caps, score never goes below 0', () => {
  // 5 unestimated issues + 5 estimated (5 pts) issues, all added mid-sprint,
  // blocked, unassigned and stale; no sprint goal; nothing completed so pace
  // is also at risk. Caps: scope 25 + unestimated 10 + blocked 20 +
  // unassigned 10 + stale 10 + pace 15 + no-goal 5 = 95.
  const worst = (key, points) =>
    makeIssue({
      key,
      points,
      assignee: null,
      updated: '2024-04-01T00:00:00.000Z',
      changelog: [sprintChange({ at: '2024-04-05T00:00:00.000Z' })],
      issuelinks: [
        {
          type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
          inwardIssue: {
            key: `${key}-blocker`,
            fields: {
              summary: 'Blocker',
              status: {
                name: 'In Progress',
                statusCategory: { key: 'indeterminate' },
              },
            },
          },
        },
      ],
    });
  const issues = [
    ...Array.from({ length: 5 }, (_, i) => worst(`MOBL-${10 + i}`, null)),
    ...Array.from({ length: 5 }, (_, i) => worst(`MOBL-${20 + i}`, 5)),
  ];
  const result = computeHealthScore(issues, NO_GOAL_SPRINT, {}, FIELD, NOW);
  assert.equal(deduction(result, 'scopeAdded').points, 25);
  assert.equal(deduction(result, 'unestimated').points, 10);
  assert.equal(deduction(result, 'blocked').points, 20);
  assert.equal(deduction(result, 'unassigned').points, 10);
  assert.equal(deduction(result, 'stale').points, 10);
  assert.equal(deduction(result, 'pace').points, 15);
  assert.equal(deduction(result, 'noGoal').points, 5);
  assert.equal(result.score, 5);
  assert.equal(result.band, 'At risk');
  assert.ok(result.score >= 0);
});

test('DEFAULT_SETTINGS matches the build plan', () => {
  assert.equal(DEFAULT_SETTINGS.staleDays, 5);
  assert.equal(DEFAULT_SETTINGS.weights.scopeAddedPerIssue, 3);
  assert.equal(DEFAULT_SETTINGS.weights.scopeAddedPerPoint, 1);
  assert.equal(DEFAULT_SETTINGS.weights.blockedPerIssue, 4);
  assert.equal(DEFAULT_SETTINGS.weights.pace, 15);
  assert.equal(DEFAULT_SETTINGS.weights.noGoal, 5);
  assert.equal(DEFAULT_SETTINGS.caps.scopeAdded, 25);
  assert.equal(DEFAULT_SETTINGS.caps.blocked, 20);
});
