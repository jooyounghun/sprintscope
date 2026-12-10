// src/settings.mjs — SprintScope settings: shape, validation, sanitising.
//
// Settings are the tunable inputs to the health score (build-plan §1):
// staleDays, per-signal weights and per-signal caps. They are stored per
// project in Forge KVS (see src/store.js) as a partial override; the
// resolver merges them over DEFAULT_SETTINGS via sanitizeSettings() and
// passes the result to computeHealthScore(). Everything here is pure, so
// it is unit-tested without Jira.
//
// The single source of truth for defaults is DEFAULT_SETTINGS in
// scoring.mjs. This module only describes the editable fields (labels,
// min/max) and how to clean an untrusted stored/frontend value.

import { DEFAULT_SETTINGS } from './scoring.mjs';

/**
 * Every setting the dashboard form exposes. `path` is a dotted path into
 * the settings object ('staleDays', 'weights.pace', 'caps.blocked').
 * min/max are the values the form allows; sanitizeSettings() clamps to
 * the same ranges, so a hand-edited stored value can never break scoring.
 */
export const SETTINGS_FIELDS = [
  { path: 'staleDays', label: 'Stale after (days)', min: 1, max: 30 },
  { path: 'weights.scopeAddedPerIssue', label: 'Scope added — per issue', min: 0, max: 10 },
  { path: 'weights.scopeAddedPerPoint', label: 'Scope added — per point', min: 0, max: 5 },
  { path: 'weights.unestimatedPerIssue', label: 'Unestimated — per issue', min: 0, max: 10 },
  { path: 'weights.blockedPerIssue', label: 'Blocked — per issue', min: 0, max: 10 },
  { path: 'weights.unassignedPerIssue', label: 'Unassigned — per issue', min: 0, max: 10 },
  { path: 'weights.stalePerIssue', label: 'Stale — per issue', min: 0, max: 10 },
  { path: 'weights.pace', label: 'Pace risk', min: 0, max: 50 },
  { path: 'weights.noGoal', label: 'No sprint goal', min: 0, max: 20 },
  { path: 'caps.scopeAdded', label: 'Scope added cap', min: 0, max: 100 },
  { path: 'caps.unestimated', label: 'Unestimated cap', min: 0, max: 50 },
  { path: 'caps.blocked', label: 'Blocked cap', min: 0, max: 50 },
  { path: 'caps.unassigned', label: 'Unassigned cap', min: 0, max: 50 },
  { path: 'caps.stale', label: 'Stale cap', min: 0, max: 50 },
];

const FIELD_BY_PATH = new Map(SETTINGS_FIELDS.map((f) => [f.path, f]));

/** Read a dotted-path value out of a settings object (undefined if absent). */
export function getSettingValue(settings, path) {
  const parts = String(path).split('.');
  let node = settings;
  for (const part of parts) {
    if (node === null || typeof node !== 'object') return undefined;
    node = node[part];
  }
  return node;
}

/** Return a copy of `settings` with the dotted-path value replaced. */
export function setSettingValue(settings, path, value) {
  const parts = String(path).split('.');
  const copy = JSON.parse(JSON.stringify(settings || {}));
  let node = copy;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (node[parts[i]] === null || typeof node[parts[i]] !== 'object') {
      node[parts[i]] = {};
    }
    node = node[parts[i]];
  }
  node[parts[parts.length - 1]] = value;
  return copy;
}

/**
 * Clean an untrusted settings value (from storage or the frontend) into a
 * complete, safe settings object. Unknown keys are dropped, non-numeric
 * values fall back to the default, and out-of-range numbers are clamped
 * and rounded to integers. A null/undefined/non-object input returns the
 * defaults unchanged.
 */
export function sanitizeSettings(input) {
  const clean = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return clean;
  }
  for (const field of SETTINGS_FIELDS) {
    const raw = getSettingValue(input, field.path);
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const clamped = Math.max(
      field.min,
      Math.min(field.max, Math.round(raw)),
    );
    if (field.path === 'staleDays') {
      clean.staleDays = clamped;
    } else if (field.path.startsWith('weights.')) {
      clean.weights[field.path.slice('weights.'.length)] = clamped;
    } else if (field.path.startsWith('caps.')) {
      clean.caps[field.path.slice('caps.'.length)] = clamped;
    }
  }
  return clean;
}

/** The field definition for a dotted path, or undefined when unknown. */
export function fieldForPath(path) {
  return FIELD_BY_PATH.get(path);
}
