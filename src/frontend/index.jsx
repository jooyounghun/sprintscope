// src/frontend/index.jsx — SprintScope project-page dashboard (UI Kit 2).
//
// Loads live sprint data through the resolver (invoke 'getSprintData') and
// renders the Sprint Health Score, the deduction breakdown with the exact
// issues behind each deduction, a status mix chart and a sprint picker.
// Every number on screen comes from live Jira data; nothing is hardcoded.
//
// Phase 2 adds: one-click actions on drill-down rows (assign to me, move
// to backlog, set estimate via a modal), a settings section (thresholds
// stored per project in Forge KVS — changing one recomputes the score),
// and demo-data controls (seed a demo sprint / reset it).

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  HorizontalBarChart,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalTransition,
  PieChart,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const BAND_APPEARANCE = {
  'On track': 'success',
  Watch: 'moved',
  'At risk': 'removed',
};

// Short chart labels: the full deduction labels truncate with ellipsis at
// narrow widths ("Scope …", "Blocke…"), so the chart uses these short
// forms. The full label still shows above each drill-down table.
const SHORT_LABELS = {
  scopeAdded: 'Scope',
  unestimated: 'Unestimated',
  blocked: 'Blocked',
  unassigned: 'Unassigned',
  stale: 'Stale',
  pace: 'Pace',
  noGoal: 'No goal',
};

function formatDate(iso) {
  return iso ? String(iso).slice(0, 10) : '—';
}

function bandLozenge(band) {
  return (
    <Lozenge appearance={BAND_APPEARANCE[band] || 'default'}>{band}</Lozenge>
  );
}

// Settings form fields: dotted path into the settings object, label and
// the range the form allows. The server (sanitizeSettings) is authoritative
// and clamps to the same ranges, so a hand-edited value can never break
// scoring. Mirrors SETTINGS_FIELDS in src/settings.mjs.
const SETTINGS_FIELDS = [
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

function getByPath(obj, path) {
  const parts = String(path).split('.');
  let node = obj;
  for (const part of parts) {
    if (node === null || typeof node !== 'object') return undefined;
    node = node[part];
  }
  return node;
}

function setByPath(obj, path, value) {
  const parts = String(path).split('.');
  const copy = JSON.parse(JSON.stringify(obj || {}));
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

const TABLE_HEAD = {
  cells: [
    { key: 'key', content: 'Key' },
    { key: 'summary', content: 'Summary' },
    { key: 'assignee', content: 'Assignee' },
    { key: 'points', content: 'Points' },
    { key: 'age', content: 'Age' },
    { key: 'blockedBy', content: 'Blocked by' },
    { key: 'actions', content: 'Actions' },
  ],
};

const App = () => {
  const context = useProductContext();
  const projectKey =
    context?.extension?.project?.key ||
    context?.extension?.projectKey ||
    null;
  const accountId = context?.accountId || null;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedSprintId, setSelectedSprintId] = useState(null);
  const [actionStatus, setActionStatus] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [estimateIssue, setEstimateIssue] = useState(null);
  const [estimateValue, setEstimateValue] = useState('');
  const [settingsForm, setSettingsForm] = useState(null);
  const [settingsStatus, setSettingsStatus] = useState(null);
  const [seederStatus, setSeederStatus] = useState(null);
  const [seederBusy, setSeederBusy] = useState(false);

  const load = (sprintId) => {
    setLoading(true);
    setError(null);
    invoke('getSprintData', { projectKey, sprintId: sprintId || null })
      .then((result) => {
        if (result?.error) {
          setError(result.error);
          setData(null);
        } else {
          setData(result);
        }
        setLoading(false);
      })
      .catch((err) => {
        setError(err?.message || 'Failed to load sprint data.');
        setLoading(false);
      });
  };

  useEffect(() => {
    load(selectedSprintId);
    // Reload when the picked sprint changes; projectKey is stable per page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSprintId]);

  // Initialise the settings form from the effective settings the resolver
  // returns (stored override merged over defaults). Present at the top
  // level even when there is no sprint to score.
  useEffect(() => {
    const effective =
      data?.settings || data?.result?.diagnostics?.settings;
    if (effective) {
      setSettingsForm(effective);
    }
  }, [data]);

  const runAction = (name, payload, successText) => {
    setActionBusy(true);
    setActionStatus(null);
    invoke(name, payload)
      .then((res) => {
        if (res?.error) {
          setActionStatus(`Failed: ${res.error}`);
        } else {
          setActionStatus(successText);
          load(selectedSprintId);
        }
        setActionBusy(false);
      })
      .catch((err) => {
        setActionStatus(`Failed: ${err?.message || 'Unknown error'}`);
        setActionBusy(false);
      });
  };

  const handleAssign = (issueKey) => {
    if (!accountId) {
      setActionStatus('Failed: could not identify the current user.');
      return;
    }
    runAction(
      'assignIssue',
      { issueKey, accountId },
      `Assigned ${issueKey} to you.`,
    );
  };

  const handleBacklog = (issueKey) => {
    runAction(
      'moveToBacklog',
      { issueKey },
      `Moved ${issueKey} to the backlog.`,
    );
  };

  const openEstimate = (issueKey) => {
    setEstimateValue('');
    setEstimateIssue(issueKey);
  };

  const saveEstimate = () => {
    const points = Number(estimateValue);
    if (!Number.isFinite(points) || points < 0 || points > 100) {
      setActionStatus('Enter an estimate between 0 and 100.');
      return;
    }
    const issueKey = estimateIssue;
    setEstimateIssue(null);
    runAction(
      'setEstimate',
      {
        issueKey,
        points,
        fieldId:
          data?.result?.diagnostics?.storyPointsFieldId || null,
      },
      `Set ${issueKey} to ${points} points.`,
    );
  };

  const saveSettings = () => {
    if (!settingsForm || !projectKey) return;
    setSettingsStatus(null);
    invoke('saveSettings', { projectKey, settings: settingsForm })
      .then((res) => {
        if (res?.error) {
          setSettingsStatus(`Failed: ${res.error}`);
        } else {
          setSettingsStatus('Settings saved — score recomputed.');
          load(selectedSprintId);
        }
      })
      .catch((err) => {
        setSettingsStatus(`Failed: ${err?.message || 'Unknown error'}`);
      });
  };

  const resetSettings = () => {
    if (!projectKey) return;
    setSettingsStatus(null);
    invoke('resetSettings', { projectKey })
      .then((res) => {
        if (res?.error) {
          setSettingsStatus(`Failed: ${res.error}`);
        } else {
          setSettingsStatus('Settings reset to defaults.');
          load(selectedSprintId);
        }
      })
      .catch((err) => {
        setSettingsStatus(`Failed: ${err?.message || 'Unknown error'}`);
      });
  };

  const handleSeed = () => {
    if (!projectKey) return;
    setSeederBusy(true);
    setSeederStatus(null);
    invoke('seedDemoSprint', {
      projectKey,
      accountId,
      storyPointsFieldId:
        data?.result?.diagnostics?.storyPointsFieldId || null,
    })
      .then((res) => {
        setSeederBusy(false);
        if (res?.error) {
          setSeederStatus(`Failed: ${res.error}`);
        } else {
          setSeederStatus(
            `Seeded demo sprint with ${res.issueKeys.length} issues` +
              (res.issueType ? ` (${res.issueType})` : '') +
              (res.pointsSet === false
                ? ' — story points could not be set on this site, so the score differs from the 58 prediction.'
                : '.'),
          );
          setSelectedSprintId(res.sprintId);
        }
      })
      .catch((err) => {
        setSeederBusy(false);
        setSeederStatus(`Failed: ${err?.message || 'Unknown error'}`);
      });
  };

  const handleResetSeed = () => {
    if (!projectKey) return;
    setSeederBusy(true);
    setSeederStatus(null);
    invoke('resetDemoData', { projectKey })
      .then((res) => {
        setSeederBusy(false);
        if (res?.error) {
          setSeederStatus(`Failed: ${res.error}`);
        } else {
          const removed = (res.deletedIssues || []).length;
          setSeederStatus(
            `Demo data removed (${removed} issues${
              res.sprintDeleted
                ? ', sprint deleted'
                : res.sprintClosed
                  ? ', sprint closed'
                  : ''
            }).`,
          );
          setSelectedSprintId(null);
          load(null);
        }
      })
      .catch((err) => {
        setSeederBusy(false);
        setSeederStatus(`Failed: ${err?.message || 'Unknown error'}`);
      });
  };

  const deductionRows = (issues) =>
    issues.map((issue) => ({
      key: issue.key,
      cells: [
        { key: 'key', content: issue.key },
        { key: 'summary', content: issue.summary || '' },
        { key: 'assignee', content: issue.assignee || 'Unassigned' },
        {
          key: 'points',
          content: issue.points === null ? '—' : String(issue.points),
        },
        {
          key: 'age',
          content: issue.ageDays === null ? '—' : `${issue.ageDays}d`,
        },
        {
          key: 'blockedBy',
          content:
            issue.blockedBy && issue.blockedBy.length
              ? issue.blockedBy.join(', ')
              : '—',
        },
        {
          key: 'actions',
          content: (
            <Stack space="space.050">
              {!issue.assignee && (
                <Button
                  spacing="compact"
                  isDisabled={actionBusy}
                  onClick={() => handleAssign(issue.key)}
                >
                  Assign to me
                </Button>
              )}
              <Button
                spacing="compact"
                isDisabled={actionBusy}
                onClick={() => handleBacklog(issue.key)}
              >
                Move to backlog
              </Button>
              <Button
                spacing="compact"
                isDisabled={actionBusy}
                onClick={() => openEstimate(issue.key)}
              >
                Set estimate
              </Button>
            </Stack>
          ),
        },
      ],
    }));

  if (loading && !data) {
    return (
      <Stack space="space.200">
        <Spinner size="large" />
        <Text>Loading sprint health…</Text>
      </Stack>
    );
  }

  if (error) {
    return (
      <Stack space="space.200">
        <Heading size="large">SprintScope</Heading>
        <SectionMessage appearance="error" title="Could not load sprint data">
          <Text>{error}</Text>
        </SectionMessage>
        <Button onClick={() => load(selectedSprintId)}>Try again</Button>
      </Stack>
    );
  }

  if (!data) {
    return (
      <Stack space="space.200">
        <Heading size="large">SprintScope</Heading>
        <Text>No sprint data available.</Text>
      </Stack>
    );
  }

  const { sprint, sprints, result, project, board, seed } = data;
  const pickerOptions = (sprints || []).map((s) => ({
    label: `${s.name} (${s.state})`,
    value: String(s.id),
  }));
  const pickerValue =
    pickerOptions.find(
      (option) => option.value === String(sprint ? sprint.id : ''),
    ) || null;

  const header = (
    <Stack space="space.100">
      <Heading size="large">SprintScope</Heading>
      <Text>
        {project ? `${project.name} (${project.key})` : 'Sprint health'} ·{' '}
        {board ? `Board: ${board.name}` : ''}
      </Text>
      <Select
        label="Sprint"
        options={pickerOptions}
        value={pickerValue}
        onChange={(option) => {
          if (option?.value) setSelectedSprintId(Number(option.value));
        }}
      />
      <Button onClick={() => load(selectedSprintId)}>Refresh</Button>
      {actionStatus && <Text>{actionStatus}</Text>}
    </Stack>
  );

  const settingsSection = (
    <Stack space="space.100">
      <Heading size="small">Settings</Heading>
      <Text>
        Tune the score for this project. Saving recomputes the score
        immediately; settings are stored per project.
        {(data?.settingsCustomized ??
          result?.diagnostics?.settingsCustomized)
          ? ' (Custom settings in use.)'
          : ' (Using defaults.)'}
      </Text>
      {settingsForm &&
        SETTINGS_FIELDS.map((field) => (
          <Stack key={field.path} space="space.050">
            <Text>{field.label}</Text>
            <Textfield
              type="number"
              min={field.min}
              max={field.max}
              value={String(getByPath(settingsForm, field.path) ?? '')}
              onChange={(e) => {
                const value = Number(e.target.value);
                setSettingsForm((prev) =>
                  setByPath(
                    prev,
                    field.path,
                    Number.isFinite(value) ? value : 0,
                  ),
                );
              }}
            />
          </Stack>
        ))}
      <Stack space="space.100">
        <Button appearance="primary" onClick={saveSettings}>
          Save settings
        </Button>
        <Button appearance="subtle" onClick={resetSettings}>
          Reset to defaults
        </Button>
      </Stack>
      {settingsStatus && <Text>{settingsStatus}</Text>}
    </Stack>
  );

  const seederSection = (
    <Stack space="space.100">
      <Heading size="small">Demo data</Heading>
      <Text>
        Seed a demo sprint with 12 issues in mixed states (blocked,
        unassigned, unestimated, added after the sprint starts) to show the
        score working on any project. Reset removes exactly what seeding
        created.
      </Text>
      <Button
        onClick={handleSeed}
        isDisabled={!!seed || seederBusy}
      >
        Seed demo sprint
      </Button>
      <Button
        appearance="subtle"
        onClick={handleResetSeed}
        isDisabled={!seed || seederBusy}
      >
        Reset demo data
      </Button>
      {seed && (
        <Text>
          {`Demo sprint seeded: ${seed.issueCount} issues.`}
        </Text>
      )}
      {seederStatus && <Text>{seederStatus}</Text>}
    </Stack>
  );

  if (!sprint || !result) {
    return (
      <Stack space="space.200">
        {header}
        <SectionMessage appearance="information" title="No active sprint">
          <Text>
            This project has no active sprint. Pick a sprint above, or start
            a sprint in Jira and refresh this page.
          </Text>
        </SectionMessage>
        {settingsSection}
        {seederSection}
      </Stack>
    );
  }

  const { score, band, deductions, totals, diagnostics } = result;
  const chartData = deductions.map((d) => ({
    signal: SHORT_LABELS[d.key] || d.label,
    points: d.points,
  }));
  const statusData = [
    { status: 'Done', count: totals.doneIssues },
    { status: 'Open', count: totals.openIssues },
  ];

  return (
    <Stack space="space.300">
      {header}

      <Box>
        <Heading size="medium">
          {sprint.name} · {formatDate(sprint.startDate)} →{' '}
          {formatDate(sprint.endDate)}
        </Heading>
        <Text>{sprint.goal ? `Goal: ${sprint.goal}` : 'No sprint goal set.'}</Text>
      </Box>

      <Stack space="space.100">
        <Heading size="small">Sprint Health Score</Heading>
        <Heading size="xlarge">{`${score} / 100`}</Heading>
        {bandLozenge(band)}
        <Text>
          {totals.totalIssues} issues · {totals.doneIssues} done ·{' '}
          {totals.openIssues} open
          {totals.pointsMode === 'points'
            ? ` · ${totals.remainingPoints} pts remaining of ${totals.totalPoints} pts`
            : ' · no story-points field populated, scoring by issue count'}
          {totals.daysLeft !== null
            ? ` · ${Math.round(totals.daysLeft)} days left`
            : ''}
          {totals.velocity !== null && totals.velocity !== undefined
            ? ` · ${totals.velocity.toFixed(1)} ${
                totals.pointsMode === 'points' ? 'pts' : 'issues'
              }/day`
            : ''}
        </Text>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Where the score went</Heading>
        <HorizontalBarChart
          data={chartData}
          xAccessor="signal"
          yAccessor="points"
          height={260}
        />
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Issues by status</Heading>
        <PieChart
          data={statusData}
          colorAccessor="status"
          valueAccessor="count"
          labelAccessor="status"
          showMarkLabels
          height={260}
        />
      </Stack>

      {deductions.map((deduction) => (
        <Stack key={deduction.key} space="space.100">
          <Heading size="small">
            {`${deduction.label} — ${deduction.points} pts`}
            {deduction.capped ? ' (capped)' : ''}
            {deduction.key === 'pace' && totals.paceReason
              ? ` · ${totals.paceReason}`
              : ''}
          </Heading>
          {deduction.issues && deduction.issues.length > 0 ? (
            <DynamicTable
              head={TABLE_HEAD}
              rows={deductionRows(deduction.issues)}
              rowsPerPage={10}
            />
          ) : (
            <Text>
              {deduction.points > 0
                ? 'Applies to the sprint as a whole (no single issue to list).'
                : 'No issues affected.'}
            </Text>
          )}
        </Stack>
      ))}

      {settingsSection}
      {seederSection}

      <Box>
        <Text>
          {`Scored from ${totals.totalIssues} live issues · Story-points field: ${
            diagnostics.storyPointsFieldId || 'none populated'
          } · Sprint field: ${diagnostics.sprintFieldId || 'unknown'} · Data as of ${
            data.asOf || ''
          }`}
          {diagnostics.truncated
            ? ' · Showing the first 500 issues of the sprint.'
            : ''}
        </Text>
      </Box>

      <ModalTransition>
        {estimateIssue && (
          <Modal
            title={`Set estimate — ${estimateIssue}`}
            onClose={() => setEstimateIssue(null)}
          >
            <ModalBody>
              <Text>
                Story points for {estimateIssue} (0–100). The score
                recomputes after saving.
              </Text>
              <Textfield
                type="number"
                min={0}
                max={100}
                value={estimateValue}
                onChange={(e) => setEstimateValue(e.target.value)}
              />
            </ModalBody>
            <ModalFooter>
              <Button
                appearance="subtle"
                onClick={() => setEstimateIssue(null)}
              >
                Cancel
              </Button>
              <Button appearance="primary" onClick={saveEstimate}>
                Save estimate
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
