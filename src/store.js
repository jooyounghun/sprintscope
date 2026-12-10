// src/store.js — thin Forge KVS wrapper for SprintScope's stored data.
//
// Storage backend: `@forge/kvs` (`import { kvs } from '@forge/kvs'`).
// The legacy `storage` module was REMOVED from `@forge/api` in v8.0.0
// (CHANGE-3252, June 2026) — `import { storage } from '@forge/api'`
// no longer exists, so do not reintroduce it. The `storage:app` manifest
// scope is still the scope that authorises KVS access.
//
// Keys:
// - `settings:{projectKey}` → a partial settings override object (see
//   src/settings.mjs sanitizeSettings); absent means "defaults".
// - `seed:{projectKey}` → { sprintId, boardId, issueKeys[], createdAt }
//   for the seeded demo sprint, so Reset can delete exactly what Seed
//   created and nothing else.

import { kvs } from '@forge/kvs';

export function settingsKey(projectKey) {
  return `settings:${projectKey}`;
}

export function seedKey(projectKey) {
  return `seed:${projectKey}`;
}

/** Stored settings override for a project, or undefined when never saved. */
export async function loadSettings(projectKey) {
  return kvs.get(settingsKey(projectKey));
}

/** Persist a (sanitised) settings override for a project. */
export async function storeSettings(projectKey, settings) {
  await kvs.set(settingsKey(projectKey), settings);
}

/** Remove a project's settings override (back to defaults). */
export async function clearSettings(projectKey) {
  await kvs.delete(settingsKey(projectKey));
}

/** The seed record for a project, or undefined when nothing was seeded. */
export async function loadSeed(projectKey) {
  return kvs.get(seedKey(projectKey));
}

/** Persist a seed record for a project. */
export async function storeSeed(projectKey, seed) {
  await kvs.set(seedKey(projectKey), seed);
}

/** Remove a project's seed record (after a successful reset). */
export async function clearSeed(projectKey) {
  await kvs.delete(seedKey(projectKey));
}
