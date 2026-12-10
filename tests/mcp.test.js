// tests/mcp.test.js — unit tests for the MCP (rovo:mcp + rovo:skill) wiring.
//
// No Jira, no Forge runtime needed: these tests parse manifest.yml and
// skills/sprintscope-sprint-health/SKILL.md and assert the wiring the
// Rovo MCP and Rovo Skill references require, plus that the action
// payloads the MCP tools return survive a JSON round-trip (MCP tools
// transport plain JSON to third-party clients).
//
// Reference rules asserted here (developer.atlassian.com, 2026-12-10):
// - rovo:mcp: key + name (<=30 chars) + tools (action keys) mandatory;
//   at most one rovo:mcp module; uses `tools:`, not `actions:`.
// - rovo:skill: source.dir must contain SKILL.md; dependencies.tools
//   must be action keys from the same app; SKILL.md frontmatter name
//   must match the parent directory name (1-55 chars, lowercase /
//   numbers / single hyphens); description 1-1024 chars (>=50
//   recommended); allowed-tools, when present, must include every
//   action in dependencies.tools; body <=500 lines.
// - app.rovo (required from 2027-01-05 for apps with rovo:mcp or
//   rovo:skill): tag <=8 chars, description <=100 chars, keywords
//   combined length <=50 chars.
// - The MCP tools reuse the exact same three actions as the Rovo
//   agent (get-sprint-health, list-scope-changes, explain-risk); no
//   new function code, no new scopes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import {
  shapeHealthPayload,
  shapeScopeChangesPayload,
  shapeRiskPayload,
} from '../src/agent.mjs';

const APP_ROOT = new URL('..', import.meta.url);
const manifest = parseYaml(
  readFileSync(new URL('manifest.yml', APP_ROOT), 'utf8'),
);
const SKILL_DIR = 'skills/sprintscope-sprint-health';
const SKILL_NAME = 'sprintscope-sprint-health';
const skillText = readFileSync(
  new URL(`${SKILL_DIR}/SKILL.md`, APP_ROOT),
  'utf8',
);

const MCP_TOOLS = ['get-sprint-health', 'list-scope-changes', 'explain-risk'];

/** The scopes declared before the MCP build (no new scope allowed). */
const EXPECTED_SCOPES = [
  'read:jira-work',
  'write:jira-work',
  'read:project:jira',
  'read:board-scope:jira-software',
  'write:board-scope:jira-software',
  'read:sprint:jira-software',
  'write:sprint:jira-software',
  'delete:sprint:jira-software',
  'storage:app',
];

function frontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, 'SKILL.md must start with YAML frontmatter');
  return parseYaml(match[1]);
}

function skillBody(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n/, '');
}

test('rovo:mcp module exposes exactly the three Rovo actions as tools', () => {
  const mcp = manifest.modules['rovo:mcp'];
  assert.ok(Array.isArray(mcp), 'manifest must declare a rovo:mcp module');
  assert.equal(mcp.length, 1, 'an app can have at most one rovo:mcp module');
  assert.equal(mcp[0].key, 'sprintscope-mcp');
  assert.equal(typeof mcp[0].name, 'string');
  assert.ok(mcp[0].name.length > 0 && mcp[0].name.length <= 30,
    `MCP name must be 1-30 chars, got ${mcp[0].name.length}`);
  assert.deepEqual(mcp[0].tools, MCP_TOOLS);
  // The plan sketch said `actions:` — the reference says `tools:`.
  assert.equal(mcp[0].actions, undefined);
});

test('every MCP tool is a read-only action module with the shared function', () => {
  const actions = manifest.modules.action;
  assert.ok(Array.isArray(actions));
  const byKey = Object.fromEntries(actions.map((a) => [a.key, a]));
  const functions = manifest.modules.function;
  const functionKeys = new Set(functions.map((f) => f.key));
  for (const tool of MCP_TOOLS) {
    const action = byKey[tool];
    assert.ok(action, `action module ${tool} must exist`);
    assert.equal(action.actionVerb, 'GET', `${tool} must be read-only`);
    assert.equal(typeof action.name, 'string');
    assert.ok(action.name.length > 0);
    assert.equal(typeof action.description, 'string');
    assert.ok(action.description.length > 0);
    // Optional projectKey input, as for the Rovo agent.
    assert.equal(action.inputs?.projectKey?.required, false);
    assert.equal(action.inputs?.projectKey?.type, 'string');
    // The action's function must be declared (same handler the Rovo
    // agent uses — no duplicate data path for MCP).
    assert.ok(functionKeys.has(action.function),
      `function ${action.function} for ${tool} must be declared`);
  }
});

test('app.rovo discovery metadata is present and within limits', () => {
  const rovo = manifest.app?.rovo;
  assert.ok(rovo, 'app.rovo is required for apps with rovo:mcp / rovo:skill');
  assert.equal(typeof rovo.tag, 'string');
  assert.ok(rovo.tag.length >= 1 && rovo.tag.length <= 8,
    `tag must be 1-8 chars, got ${rovo.tag.length}`);
  assert.equal(typeof rovo.description, 'string');
  assert.ok(rovo.description.length >= 1 && rovo.description.length <= 100,
    `description must be 1-100 chars, got ${rovo.description.length}`);
  assert.ok(Array.isArray(rovo.keywords) && rovo.keywords.length > 0);
  const combined = rovo.keywords.join('').length;
  assert.ok(combined <= 50,
    `keywords combined length must be <=50 chars, got ${combined}`);
});

test('rovo:skill module points at the skill directory and the same tools', () => {
  const skills = manifest.modules['rovo:skill'];
  assert.ok(Array.isArray(skills));
  assert.equal(skills.length, 1);
  assert.equal(skills[0].key, SKILL_NAME);
  assert.equal(skills[0].source?.dir, SKILL_DIR);
  assert.ok(existsSync(new URL(`${SKILL_DIR}/SKILL.md`, APP_ROOT)),
    'source.dir must contain SKILL.md');
  assert.deepEqual(skills[0].dependencies?.tools, MCP_TOOLS);
  // No duplicate tool keys.
  assert.equal(new Set(skills[0].dependencies.tools).size, MCP_TOOLS.length);
});

test('the Rovo agent lists the skill, so it can use it', () => {
  const agents = manifest.modules['rovo:agent'];
  assert.ok(Array.isArray(agents));
  assert.equal(agents.length, 1);
  assert.ok((agents[0].skills || []).includes(SKILL_NAME),
    'rovo:agent skills must include the sprint-health skill');
  // The agent's own actions are unchanged.
  assert.deepEqual(agents[0].actions, MCP_TOOLS);
});

test('SKILL.md frontmatter is valid and names the three tools', () => {
  const fm = frontmatter(skillText);
  assert.equal(fm.name, SKILL_NAME);
  assert.ok(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name),
    'skill name must be lowercase letters, numbers and single hyphens');
  assert.ok(fm.name.length >= 1 && fm.name.length <= 55,
    `skill name must be 1-55 chars, got ${fm.name.length}`);
  assert.equal(typeof fm.description, 'string');
  assert.ok(fm.description.length >= 50 && fm.description.length <= 1024,
    `description must be 50-1024 chars, got ${fm.description.length}`);
  assert.equal(fm.license, 'MIT');
  const allowed = String(fm['allowed-tools'] || '').split(/\s+/).filter(Boolean);
  for (const tool of MCP_TOOLS) {
    assert.ok(allowed.includes(tool),
      `allowed-tools must include ${tool}`);
  }
});

test('SKILL.md body documents every tool and stays within the line limit', () => {
  const body = skillBody(skillText);
  const lines = body.split('\n').length;
  assert.ok(lines <= 500, `SKILL.md body must be <=500 lines, got ${lines}`);
  for (const tool of MCP_TOOLS) {
    assert.ok(body.includes(`\`${tool}\``),
      `SKILL.md body must document ${tool}`);
  }
  // The skill must tell the agent never to invent numbers or keys.
  assert.ok(/never/i.test(body) && /invent/i.test(body));
});

test('MCP adds no scopes', () => {
  assert.deepEqual([...manifest.permissions.scopes].sort(),
    [...EXPECTED_SCOPES].sort());
  assert.ok(!manifest.permissions.scopes.includes('read:chat:rovo'),
    'read:chat:rovo is for other agents reusing our actions, not needed');
});

test('action payloads survive a JSON round-trip (MCP transport)', () => {
  const data = {
    project: { key: 'MOBL', name: 'Mobile Dev' },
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
          issues: [
            { key: 'MOBL-52', summary: 'Scope item', assignee: 'Mitch Davis', points: 5 },
          ],
        },
        { key: 'pace', label: 'Pace risk', points: 15, issues: [] },
      ],
      totals: {
        totalIssues: 37,
        doneIssues: 2,
        openIssues: 35,
        totalPoints: 73,
        remainingPoints: 73,
        daysLeft: -954,
      },
    },
  };
  for (const shape of [shapeHealthPayload, shapeScopeChangesPayload, shapeRiskPayload]) {
    const payload = shape(data);
    const roundTripped = JSON.parse(JSON.stringify(payload));
    assert.deepEqual(roundTripped, payload);
    assert.equal(roundTripped.score, 23);
  }
});
