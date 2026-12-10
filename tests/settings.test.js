// tests/settings.test.js — unit tests for settings sanitising.
// Pure functions only: no Jira, no Forge runtime needed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeSettings,
  getSettingValue,
  setSettingValue,
  SETTINGS_FIELDS,
  fieldForPath,
} from '../src/settings.mjs';
import { DEFAULT_SETTINGS } from '../src/scoring.mjs';

test('sanitizeSettings: null/undefined/non-object input returns defaults', () => {
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings(undefined), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings('nope'), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings([1, 2, 3]), DEFAULT_SETTINGS);
});

test('sanitizeSettings: empty object returns defaults', () => {
  assert.deepEqual(sanitizeSettings({}), DEFAULT_SETTINGS);
});

test('sanitizeSettings: partial override keeps the rest at defaults', () => {
  const clean = sanitizeSettings({ staleDays: 10 });
  assert.equal(clean.staleDays, 10);
  assert.equal(clean.weights.pace, DEFAULT_SETTINGS.weights.pace);
  assert.equal(clean.caps.blocked, DEFAULT_SETTINGS.caps.blocked);
});

test('sanitizeSettings: nested weight and cap overrides apply', () => {
  const clean = sanitizeSettings({
    weights: { pace: 25, noGoal: 0 },
    caps: { scopeAdded: 40 },
  });
  assert.equal(clean.weights.pace, 25);
  assert.equal(clean.weights.noGoal, 0);
  assert.equal(clean.caps.scopeAdded, 40);
  assert.equal(clean.weights.blockedPerIssue, DEFAULT_SETTINGS.weights.blockedPerIssue);
});

test('sanitizeSettings: out-of-range numbers are clamped to the field range', () => {
  const clean = sanitizeSettings({
    staleDays: 0,
    weights: { pace: 999 },
    caps: { blocked: -5 },
  });
  assert.equal(clean.staleDays, 1);
  assert.equal(clean.weights.pace, 50);
  assert.equal(clean.caps.blocked, 0);
});

test('sanitizeSettings: non-numeric values fall back to defaults', () => {
  const clean = sanitizeSettings({
    staleDays: 'soon',
    weights: { pace: NaN },
    caps: { blocked: null },
  });
  assert.equal(clean.staleDays, DEFAULT_SETTINGS.staleDays);
  assert.equal(clean.weights.pace, DEFAULT_SETTINGS.weights.pace);
  assert.equal(clean.caps.blocked, DEFAULT_SETTINGS.caps.blocked);
});

test('sanitizeSettings: unknown keys are dropped', () => {
  const clean = sanitizeSettings({
    staleDays: 7,
    unknownTopLevel: 123,
    weights: { pace: 10, secretSauce: 99 },
    caps: { blocked: 5, whatever: 1 },
  });
  assert.equal(clean.staleDays, 7);
  assert.equal(clean.weights.pace, 10);
  assert.equal(clean.caps.blocked, 5);
  assert.equal('unknownTopLevel' in clean, false);
  assert.equal('secretSauce' in clean.weights, false);
  assert.equal('whatever' in clean.caps, false);
});

test('sanitizeSettings: fractional numbers are rounded', () => {
  const clean = sanitizeSettings({ staleDays: 5.7, weights: { pace: 12.4 } });
  assert.equal(clean.staleDays, 6);
  assert.equal(clean.weights.pace, 12);
});

test('sanitizeSettings: does not mutate the input or the defaults', () => {
  const input = { staleDays: 9, weights: { pace: 20 } };
  const before = JSON.stringify(input);
  const defaultsBefore = JSON.stringify(DEFAULT_SETTINGS);
  sanitizeSettings(input);
  assert.equal(JSON.stringify(input), before);
  assert.equal(JSON.stringify(DEFAULT_SETTINGS), defaultsBefore);
});

test('SETTINGS_FIELDS covers every tunable value in DEFAULT_SETTINGS', () => {
  const paths = new Set(SETTINGS_FIELDS.map((f) => f.path));
  assert.equal(paths.has('staleDays'), true);
  for (const key of Object.keys(DEFAULT_SETTINGS.weights)) {
    assert.equal(paths.has(`weights.${key}`), true, `missing weights.${key}`);
  }
  for (const key of Object.keys(DEFAULT_SETTINGS.caps)) {
    assert.equal(paths.has(`caps.${key}`), true, `missing caps.${key}`);
  }
  // Every field has a label and a sane range.
  for (const field of SETTINGS_FIELDS) {
    assert.equal(typeof field.label, 'string');
    assert.ok(field.label.length > 0);
    assert.ok(field.min <= field.max);
    assert.equal(fieldForPath(field.path), field);
  }
});

test('getSettingValue / setSettingValue round-trip dotted paths', () => {
  assert.equal(getSettingValue(DEFAULT_SETTINGS, 'staleDays'), 5);
  assert.equal(getSettingValue(DEFAULT_SETTINGS, 'weights.pace'), 15);
  assert.equal(getSettingValue(DEFAULT_SETTINGS, 'caps.blocked'), 20);
  assert.equal(getSettingValue(DEFAULT_SETTINGS, 'weights.nope'), undefined);
  assert.equal(getSettingValue(null, 'staleDays'), undefined);

  const next = setSettingValue(DEFAULT_SETTINGS, 'weights.pace', 25);
  assert.equal(next.weights.pace, 25);
  assert.equal(DEFAULT_SETTINGS.weights.pace, 15);
  assert.equal(getSettingValue(next, 'weights.pace'), 25);
});
