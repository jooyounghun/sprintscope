// src/seed.mjs — the deterministic demo-sprint plan for SprintScope.
//
// buildSeedPlan() is pure: it describes the 12 demo issues (and the 2
// blocker links between them) without touching Jira, so it is unit-tested
// without the network. The resolver (src/index.js) executes the plan:
// create the issues, add them to a new sprint, start it, add the late
// issues afterwards (so they count as scope added), then create the links.
//
// The mix is chosen so the seeded sprint exercises every deduction except
// the ones that cannot be fabricated through the REST API:
// - 2 blocked (via issue links created after the issues exist),
// - 2 unassigned, 2 unestimated,
// - 3 added after the sprint starts (created + added after activation),
// - no sprint goal is set on the seeded sprint (no-goal deduction fires),
// - pace does not fire on a fresh sprint (0 elapsed days), which is
//   correct behaviour, not a gap.
// - 0 stale: a "stale" issue needs an old `updated` timestamp, and Jira
//   sets `updated` server-side on create — there is no REST call that
//   backdates it. Seeded sprints therefore show 0 stale work; the MOBL
//   Sprint 1 demo data already covers stale. This is documented in
//   TEST-RESULTS.md rather than faked.

export const SEED_SPRINT_NAME = 'SprintScope demo sprint';
export const SEED_SPRINT_GOAL = '';

/**
 * The 12 demo issues. `assignee: 'me'` means "assign to the user who
 * clicked Seed" (the resolver fills in their accountId); 'none' means
 * leave unassigned. `points: null` means unestimated. `addAfterStart`
 * issues are created and added only after the sprint is activated, so
 * the changelog records them entering after the sprint start date.
 */
export const SEED_ISSUES = [
  { ref: 'demo-1', summary: 'Demo: user registration flow', points: 5, assignee: 'me', addAfterStart: false },
  { ref: 'demo-2', summary: 'Demo: password reset email', points: 3, assignee: 'me', addAfterStart: false },
  { ref: 'demo-3', summary: 'Demo: mobile navigation', points: 8, assignee: 'me', addAfterStart: false },
  { ref: 'demo-4', summary: 'Demo: payment webhook', points: 5, assignee: 'me', addAfterStart: false },
  { ref: 'demo-5', summary: 'Demo: analytics dashboard', points: 3, assignee: 'none', addAfterStart: false },
  { ref: 'demo-6', summary: 'Demo: export to CSV', points: 2, assignee: 'none', addAfterStart: false },
  { ref: 'demo-7', summary: 'Demo: dark mode toggle', points: null, assignee: 'me', addAfterStart: false },
  { ref: 'demo-8', summary: 'Demo: accessibility audit', points: null, assignee: 'me', addAfterStart: false },
  { ref: 'demo-9', summary: 'Demo: onboarding tour', points: 3, assignee: 'me', addAfterStart: false },
  { ref: 'demo-10', summary: 'Demo: late request — push notifications', points: 5, assignee: 'me', addAfterStart: true },
  { ref: 'demo-11', summary: 'Demo: late request — SSO login', points: 3, assignee: 'me', addAfterStart: true },
  { ref: 'demo-12', summary: 'Demo: late request — API rate limits', points: 2, assignee: 'none', addAfterStart: true },
];

/**
 * Blocker links, by issue ref. `inward` is the blocked issue, `outward`
 * is the blocker: "demo-3 is blocked by demo-1", "demo-4 is blocked by
 * demo-2" (Jira link type "Blocks", inward name "is blocked by").
 */
export const SEED_LINKS = [
  { type: 'Blocks', inward: 'demo-3', outward: 'demo-1' },
  { type: 'Blocks', inward: 'demo-4', outward: 'demo-2' },
];

/**
 * Build the executable seed plan. `accountId` is the seeding user's
 * account id (or null — 'me' issues are then left unassigned).
 * `storyPointsFieldId` is the estimate field to write points to.
 *
 * Returns { sprintName, sprintGoal, issues, links } where each issue is
 * { ref, summary, points, assigneeAccountId|null, addAfterStart } and
 * each link is { type, inwardRef, outwardRef }.
 */
export function buildSeedPlan({ accountId = null, storyPointsFieldId = null } = {}) {
  const issues = SEED_ISSUES.map((def) => ({
    ref: def.ref,
    summary: def.summary,
    points: def.points,
    assigneeAccountId:
      def.assignee === 'me' && accountId ? accountId : null,
    addAfterStart: def.addAfterStart,
    storyPointsFieldId,
  }));
  const links = SEED_LINKS.map((link) => ({
    type: link.type,
    inwardRef: link.inward,
    outwardRef: link.outward,
  }));
  return {
    sprintName: SEED_SPRINT_NAME,
    sprintGoal: SEED_SPRINT_GOAL,
    issues,
    links,
  };
}
