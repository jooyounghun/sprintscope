// src/frontend/issue-panel.jsx — SprintScope per-issue risk context.
//
// Shows, on the issue itself, the same risk analysis the dashboard
// computes: which sprint(s) the issue belongs to, the sprint's health
// score, and this issue's flags (added mid-sprint, blocked by, blocks,
// unestimated, stale, unassigned). Data comes from the resolver
// (invoke 'getIssueContext'); nothing is hardcoded.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Heading,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const BAND_APPEARANCE = {
  'On track': 'success',
  Watch: 'moved',
  'At risk': 'removed',
};

const App = () => {
  const context = useProductContext();
  const issueKey =
    context?.extension?.issue?.key || context?.extension?.issueKey || null;
  const projectKey =
    context?.extension?.project?.key ||
    context?.extension?.projectKey ||
    null;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!issueKey) {
      setLoading(false);
      return;
    }
    invoke('getIssueContext', { issueKey, projectKey })
      .then((result) => {
        if (result?.error) {
          setError(result.error);
        } else {
          setData(result);
        }
        setLoading(false);
      })
      .catch((err) => {
        setError(err?.message || 'Failed to load issue context.');
        setLoading(false);
      });
    // Reload only when the viewed issue changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issueKey]);

  if (loading) {
    return (
      <Stack space="space.200">
        <Spinner size="medium" />
        <Text>Loading sprint context…</Text>
      </Stack>
    );
  }

  if (!issueKey) {
    return (
      <Stack space="space.100">
        <Heading size="small">SprintScope</Heading>
        <Text>Could not identify the current issue.</Text>
      </Stack>
    );
  }

  if (error) {
    return (
      <Stack space="space.100">
        <Heading size="small">SprintScope</Heading>
        <SectionMessage appearance="error" title="Could not load sprint context">
          <Text>{error}</Text>
        </SectionMessage>
      </Stack>
    );
  }

  if (!data) {
    return (
      <Stack space="space.100">
        <Heading size="small">SprintScope</Heading>
        <Text>No sprint context available.</Text>
      </Stack>
    );
  }

  const { issue, flags, blockedBy, blocks, sprints, sprint, score, band } =
    data;

  const flagItems = [];
  if (flags) {
    if (flags.scopeAdded) flagItems.push('Added mid-sprint');
    if (flags.blocked) flagItems.push('Blocked');
    if (flags.unestimated) flagItems.push('Unestimated');
    if (flags.unassigned) flagItems.push('Unassigned');
    if (flags.stale) {
      flagItems.push(
        `Stale${issue.ageDays !== null ? ` (${issue.ageDays}d)` : ''}`,
      );
    }
  }
  if (blocks && blocks.length) {
    flagItems.push(`Blocks ${blocks.length} issue${blocks.length > 1 ? 's' : ''}`);
  }

  return (
    <Stack space="space.100">
      <Heading size="small">SprintScope</Heading>
      <Text>
        {issue.key} · {issue.summary || ''}
      </Text>
      <Text>
        {issue.status || ''} ·{' '}
        {issue.points === null || issue.points === undefined
          ? 'No estimate'
          : `${issue.points} pts`}
        {' · '}
        {issue.assignee || 'Unassigned'}
      </Text>

      {!data.inSprint && (
        <Text>This issue is not in a sprint.</Text>
      )}

      {data.inSprint && sprint && (
        <Stack space="space.100">
          <Text>
            {`Sprint: ${sprint.name} · Health ${score} / 100`}
          </Text>
          {band && (
            <Lozenge appearance={BAND_APPEARANCE[band] || 'default'}>
              {band}
            </Lozenge>
          )}
          {blockedBy && blockedBy.length > 0 && (
            <Text>{`Blocked by: ${blockedBy.join(', ')}`}</Text>
          )}
          {blocks && blocks.length > 0 && (
            <Text>
              {`Blocks: ${blocks
                .map((b) => b.key)
                .join(', ')}`}
            </Text>
          )}
          {flagItems.length > 0 ? (
            <Stack space="space.050">
              {flagItems.map((flag) => (
                <Text key={flag}>{`• ${flag}`}</Text>
              ))}
            </Stack>
          ) : (
            <Text>No sprint risks for this issue.</Text>
          )}
        </Stack>
      )}

      {sprints && sprints.length > 1 && (
        <Text>
          {`Also in: ${sprints
            .filter((s) => s.id !== sprint?.id)
            .map((s) => s.name)
            .join(', ')}`}
        </Text>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
