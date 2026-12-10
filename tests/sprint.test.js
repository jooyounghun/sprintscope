// tests/sprint.test.js — unit tests for the pure sprint helpers.
// Pure functions only: no Jira, no Forge runtime needed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isDone,
  issuePoints,
  assigneeName,
  getBlockers,
  getBlocks,
  getIssueSprints,
  isBlocked,
  enteredSprintAt,
  discoverSprintFieldId,
  isScopeAdded,
  computePace,
  daysBetween,
} from '../src/sprint.mjs';

const SPRINT = {
  id: 1,
  name: 'MOBL Sprint 1',
  state: 'active',
  goal: 'Ship the thing',
  startDate: '2024-04-01T00:00:00.000Z',
  endDate: '2024-04-30T00:00:00.000Z',
};

function sprintItem({ at, to = '1', fieldId = 'customfield_10020', field = 'Sprint' }) {
  return {
    created: at,
    items: [
      {
        field,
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
  statusCategory = 'indeterminate',
  statusName = 'In Progress',
  assignee = { displayName: 'Alice' },
  points = 3,
  pointsField = 'customfield_10031',
  issuelinks = [],
  changelog = [],
} = {}) {
  return {
    key,
    fields: {
      summary: 'Test issue',
      status: { name: statusName, statusCategory: { key: statusCategory } },
      assignee,
      created: '2024-03-31T00:00:00.000Z',
      updated: '2024-04-14T00:00:00.000Z',
      issuelinks,
      [pointsField]: points,
    },
    changelog: { histories: changelog },
  };
}

test('isDone: only the done category counts', () => {
  assert.equal(isDone(makeIssue({ statusCategory: 'done', statusName: 'Done' })), true);
  assert.equal(isDone(makeIssue({ statusCategory: 'indeterminate' })), false);
  assert.equal(isDone(makeIssue({ statusCategory: 'new', statusName: 'To Do' })), false);
  assert.equal(isDone({}), false);
});

test('issuePoints: returns the number, null otherwise', () => {
  assert.equal(issuePoints(makeIssue({ points: 5 }), 'customfield_10031'), 5);
  assert.equal(issuePoints(makeIssue({ points: null }), 'customfield_10031'), null);
  assert.equal(issuePoints(makeIssue({ points: 5 }), 'customfield_10016'), null);
  assert.equal(issuePoints(makeIssue({ points: '5' }), 'customfield_10031'), null);
  assert.equal(issuePoints(makeIssue(), null), null);
});

test('assigneeName: display name or null', () => {
  assert.equal(assigneeName(makeIssue()), 'Alice');
  assert.equal(assigneeName(makeIssue({ assignee: null })), null);
});

test('getBlockers: finds "is blocked by" links with unresolved blockers', () => {
  const issue = makeIssue({
    issuelinks: [
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: {
          key: 'MOBL-2',
          fields: {
            summary: 'Blocker',
            status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
          },
        },
      },
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: {
          key: 'MOBL-3',
          fields: {
            summary: 'Fixed blocker',
            status: { name: 'Done', statusCategory: { key: 'done' } },
          },
        },
      },
    ],
  });
  const blockers = getBlockers(issue);
  assert.equal(blockers.length, 2);
  assert.equal(blockers[0].key, 'MOBL-2');
  assert.equal(blockers[0].resolved, false);
  assert.equal(blockers[1].resolved, true);
  assert.equal(isBlocked(issue), true);
});

test('getBlockers: outward "blocks" links are not blockers of this issue', () => {
  const issue = makeIssue({
    issuelinks: [
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        outwardIssue: {
          key: 'MOBL-4',
          fields: {
            summary: 'Blocked by me',
            status: { name: 'To Do', statusCategory: { key: 'new' } },
          },
        },
      },
    ],
  });
  assert.deepEqual(getBlockers(issue), []);
  assert.equal(isBlocked(issue), false);
});

test('getBlockers: other link types are ignored', () => {
  const issue = makeIssue({
    issuelinks: [
      {
        type: { name: 'Relates', inward: 'relates to', outward: 'relates to' },
        inwardIssue: {
          key: 'MOBL-5',
          fields: {
            summary: 'Related',
            status: { name: 'To Do', statusCategory: { key: 'new' } },
          },
        },
      },
    ],
  });
  assert.deepEqual(getBlockers(issue), []);
});

test('enteredSprintAt: returns the entry time from the changelog', () => {
  const issue = makeIssue({
    changelog: [sprintItem({ at: '2024-04-05T09:00:00.000Z' })],
  });
  assert.equal(
    enteredSprintAt(issue, 1),
    Date.parse('2024-04-05T09:00:00.000Z'),
  );
});

test('enteredSprintAt: earliest entry wins when the issue entered twice', () => {
  const issue = makeIssue({
    changelog: [
      sprintItem({ at: '2024-04-10T09:00:00.000Z' }),
      sprintItem({ at: '2024-04-03T09:00:00.000Z' }),
    ],
  });
  assert.equal(
    enteredSprintAt(issue, 1),
    Date.parse('2024-04-03T09:00:00.000Z'),
  );
});

test('enteredSprintAt: ignores entries for other sprints and other fields', () => {
  const issue = makeIssue({
    changelog: [
      sprintItem({ at: '2024-04-05T09:00:00.000Z', to: '2', toString: 'Other sprint' }),
      sprintItem({ at: '2024-04-06T09:00:00.000Z', field: 'Status' }),
    ],
  });
  assert.equal(enteredSprintAt(issue, 1), null);
});

test('enteredSprintAt: null when there is no changelog', () => {
  assert.equal(enteredSprintAt(makeIssue({ changelog: [] }), 1), null);
  assert.equal(enteredSprintAt({}, 1), null);
});

test('discoverSprintFieldId: reads the field id from changelog items', () => {
  const issues = [
    makeIssue({
      changelog: [sprintItem({ at: '2024-04-05T09:00:00.000Z' })],
    }),
  ];
  assert.equal(discoverSprintFieldId(issues), 'customfield_10020');
  assert.equal(discoverSprintFieldId([]), null);
  assert.equal(discoverSprintFieldId([makeIssue({ changelog: [] })]), null);
});

test('isScopeAdded: entered after start is added, at/before start is not', () => {
  const after = makeIssue({
    changelog: [sprintItem({ at: '2024-04-05T09:00:00.000Z' })],
  });
  const atStart = makeIssue({
    changelog: [sprintItem({ at: '2024-04-01T00:00:00.000Z' })],
  });
  const before = makeIssue({
    changelog: [sprintItem({ at: '2024-03-31T09:00:00.000Z' })],
  });
  assert.equal(isScopeAdded(after, SPRINT), true);
  assert.equal(isScopeAdded(atStart, SPRINT), false);
  assert.equal(isScopeAdded(before, SPRINT), false);
});

test('isScopeAdded: created after start with no changelog entry is added', () => {
  const issue = makeIssue({ changelog: [] });
  issue.fields.created = '2024-04-10T00:00:00.000Z';
  assert.equal(isScopeAdded(issue, SPRINT), true);
  issue.fields.created = '2024-03-31T00:00:00.000Z';
  assert.equal(isScopeAdded(issue, SPRINT), false);
});

test('isScopeAdded: sprint without a start date never counts as added', () => {
  const issue = makeIssue({
    changelog: [sprintItem({ at: '2024-04-05T09:00:00.000Z' })],
  });
  assert.equal(isScopeAdded(issue, { ...SPRINT, startDate: '' }), false);
  assert.equal(isScopeAdded(issue, null), false);
});

test('daysBetween: fractional days', () => {
  assert.equal(
    daysBetween(
      Date.parse('2024-04-01T00:00:00.000Z'),
      Date.parse('2024-04-15T12:00:00.000Z'),
    ),
    14.5,
  );
});

test('computePace: on pace when projected covers remaining', () => {
  const pace = computePace({
    completed: 15,
    remaining: 10,
    elapsedDays: 14.5,
    daysLeft: 14.5,
  });
  assert.equal(pace.atRisk, false);
  assert.equal(pace.reason, 'on-pace');
});

test('computePace: behind pace when projected falls short', () => {
  const pace = computePace({
    completed: 5,
    remaining: 20,
    elapsedDays: 14.5,
    daysLeft: 14.5,
  });
  assert.equal(pace.atRisk, true);
  assert.equal(pace.reason, 'behind-pace');
});

test('computePace: overdue with remaining work is at risk', () => {
  const pace = computePace({
    completed: 20,
    remaining: 5,
    elapsedDays: 34,
    daysLeft: -5,
  });
  assert.equal(pace.atRisk, true);
  assert.equal(pace.reason, 'overdue');
});

test('computePace: nothing remaining is never at risk, even overdue', () => {
  const pace = computePace({
    completed: 20,
    remaining: 0,
    elapsedDays: 34,
    daysLeft: -5,
  });
  assert.equal(pace.atRisk, false);
  assert.equal(pace.reason, 'nothing-remaining');
});

test('computePace: zero elapsed days means not started, no risk', () => {
  const pace = computePace({
    completed: 0,
    remaining: 10,
    elapsedDays: 0,
    daysLeft: 14,
  });
  assert.equal(pace.atRisk, false);
  assert.equal(pace.reason, 'not-started');
  assert.equal(pace.velocity, null);
});

test('computePace: zero remaining points with zero days left is safe', () => {
  const pace = computePace({
    completed: 10,
    remaining: 0,
    elapsedDays: 14.5,
    daysLeft: 0,
  });
  assert.equal(pace.atRisk, false);
  assert.equal(pace.reason, 'nothing-remaining');
});

test('getBlocks: returns outward "blocks" links only', () => {
  const issue = {
    key: 'MOBL-40',
    fields: {
      issuelinks: [
        {
          type: { outward: 'blocks', inward: 'is blocked by' },
          outwardIssue: {
            key: 'MOBL-43',
            fields: { summary: 'Blocked thing', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
          },
        },
        {
          type: { outward: 'blocks', inward: 'is blocked by' },
          outwardIssue: {
            key: 'MOBL-44',
            fields: { summary: 'Done thing', status: { name: 'Done', statusCategory: { key: 'done' } } },
          },
        },
        {
          type: { outward: 'relates to', inward: 'relates to' },
          outwardIssue: {
            key: 'MOBL-45',
            fields: { summary: 'Unrelated', status: { name: 'To Do', statusCategory: { key: 'new' } } },
          },
        },
        {
          type: { outward: 'blocks', inward: 'is blocked by' },
          inwardIssue: {
            key: 'MOBL-47',
            fields: { summary: 'Blocks me', status: { name: 'To Do', statusCategory: { key: 'new' } } },
          },
        },
      ],
    },
  };
  const blocks = getBlocks(issue);
  assert.deepEqual(
    blocks.map((b) => b.key),
    ['MOBL-43', 'MOBL-44'],
  );
  assert.equal(blocks[0].resolved, false);
  assert.equal(blocks[1].resolved, true);
  assert.equal(blocks[0].summary, 'Blocked thing');
});

test('getBlocks: no links means no blocked issues', () => {
  assert.deepEqual(getBlocks({ key: 'MOBL-1', fields: {} }), []);
  assert.deepEqual(getBlocks(null), []);
});

test('getIssueSprints: maps the Sprint field array to sprint objects', () => {
  const issue = {
    key: 'MOBL-47',
    fields: {
      customfield_10020: [
        {
          id: 1,
          name: 'MOBL Sprint 1',
          state: 'active',
          boardId: 2,
          goal: 'Ship it',
          startDate: '2024-04-01T00:00:00.000Z',
          endDate: '2024-04-30T00:00:00.000Z',
        },
        { id: 2, name: 'MOBL Sprint 2', state: 'closed', boardId: 2 },
      ],
    },
  };
  const sprints = getIssueSprints(issue, 'customfield_10020');
  assert.equal(sprints.length, 2);
  assert.equal(sprints[0].id, 1);
  assert.equal(sprints[0].name, 'MOBL Sprint 1');
  assert.equal(sprints[0].state, 'active');
  assert.equal(sprints[0].boardId, 2);
  assert.equal(sprints[1].goal, '');
  assert.equal(sprints[1].startDate, null);
});

test('getIssueSprints: absent or non-array field means no sprints', () => {
  assert.deepEqual(getIssueSprints({ key: 'MOBL-1', fields: {} }, 'customfield_10020'), []);
  assert.deepEqual(
    getIssueSprints({ key: 'MOBL-1', fields: { customfield_10020: 'not-an-array' } }, 'customfield_10020'),
    [],
  );
  assert.deepEqual(getIssueSprints({ key: 'MOBL-1', fields: { customfield_10020: [] } }, null), []);
  assert.deepEqual(getIssueSprints(null, 'customfield_10020'), []);
});
