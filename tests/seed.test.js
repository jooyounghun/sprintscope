// tests/seed.test.js — unit tests for the demo-sprint seed plan.
// Pure functions only: no Jira, no Forge runtime needed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSeedPlan,
  SEED_ISSUES,
  SEED_LINKS,
  SEED_SPRINT_NAME,
} from '../src/seed.mjs';

test('seed plan: 12 issues, 9 up front and 3 added after start', () => {
  const plan = buildSeedPlan({ accountId: 'acct-1' });
  assert.equal(plan.issues.length, 12);
  assert.equal(plan.issues.filter((i) => !i.addAfterStart).length, 9);
  assert.equal(plan.issues.filter((i) => i.addAfterStart).length, 3);
  assert.equal(plan.sprintName, SEED_SPRINT_NAME);
  assert.equal(typeof plan.sprintGoal, 'string');
});

test('seed plan: refs are unique and every issue has a summary', () => {
  const plan = buildSeedPlan({});
  const refs = plan.issues.map((i) => i.ref);
  assert.equal(new Set(refs).size, refs.length);
  for (const issue of plan.issues) {
    assert.ok(issue.summary.length > 0, `${issue.ref} needs a summary`);
    assert.equal(typeof issue.addAfterStart, 'boolean');
  }
});

test('seed plan: the intended risk mix is present', () => {
  const plan = buildSeedPlan({ accountId: 'acct-1' });
  // 2 unassigned (assigneeAccountId null) among the up-front issues.
  const upfront = plan.issues.filter((i) => !i.addAfterStart);
  assert.equal(
    upfront.filter((i) => i.assigneeAccountId === null).length,
    2,
  );
  // 2 unestimated (points null).
  assert.equal(plan.issues.filter((i) => i.points === null).length, 2);
  // 3 late issues carry points and one of them is unassigned.
  const late = plan.issues.filter((i) => i.addAfterStart);
  assert.equal(late.filter((i) => i.points !== null).length, 3);
  assert.equal(late.filter((i) => i.assigneeAccountId === null).length, 1);
  // Every estimated issue has a positive point value.
  for (const issue of plan.issues.filter((i) => i.points !== null)) {
    assert.ok(issue.points > 0, `${issue.ref} points must be positive`);
  }
});

test('seed plan: blocker links reference real refs, inward is the blocked issue', () => {
  const plan = buildSeedPlan({});
  const refs = new Set(plan.issues.map((i) => i.ref));
  assert.equal(plan.links.length, 2);
  for (const link of plan.links) {
    assert.equal(link.type, 'Blocks');
    assert.ok(refs.has(link.inwardRef), `unknown inward ref ${link.inwardRef}`);
    assert.ok(refs.has(link.outwardRef), `unknown outward ref ${link.outwardRef}`);
    assert.notEqual(link.inwardRef, link.outwardRef);
  }
  // The two blocked issues are the up-front ones, so the links exist
  // before the sprint starts (blocked work is visible from day one).
  const blockedRefs = plan.links.map((l) => l.inwardRef);
  assert.deepEqual(blockedRefs.sort(), ['demo-3', 'demo-4']);
});

test('seed plan: without an accountId, "me" issues are left unassigned', () => {
  const plan = buildSeedPlan({});
  assert.ok(
    plan.issues.every((i) => i.assigneeAccountId === null),
    'no accountId means nobody is assigned',
  );
});

test('seed plan: with an accountId, "me" issues carry it', () => {
  const plan = buildSeedPlan({ accountId: 'acct-9' });
  const mine = plan.issues.filter((i) => i.assigneeAccountId === 'acct-9');
  assert.equal(mine.length, 9);
});

test('seed plan: story-points field id is passed through to every issue', () => {
  const plan = buildSeedPlan({ storyPointsFieldId: 'customfield_10031' });
  assert.ok(
    plan.issues.every((i) => i.storyPointsFieldId === 'customfield_10031'),
  );
  const planWithoutField = buildSeedPlan({});
  assert.ok(
    planWithoutField.issues.every((i) => i.storyPointsFieldId === null),
  );
});

test('SEED_ISSUES / SEED_LINKS constants match the built plan', () => {
  assert.equal(SEED_ISSUES.length, 12);
  assert.equal(SEED_LINKS.length, 2);
  const plan = buildSeedPlan({ accountId: 'acct-1' });
  assert.deepEqual(
    plan.issues.map((i) => i.ref),
    SEED_ISSUES.map((i) => i.ref),
  );
});
