import { buildTeamQueueCounts, classifyTeamQueue, classifyTeamQueueTile, classifyOpenIssuePartition, classifyStream } from './team-queue-counts.mjs';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function issue(number, { state = 'open', labels = [], pull_request, body = '', title = '' } = {}) {
  return {
    number,
    state,
    title,
    body,
    labels: labels.map((name) => ({ name })),
    pull_request
  };
}

assert(classifyTeamQueue(issue(1, { labels: ['team:operations', 'ops:priority:1'] })) === 'operations', 'operations');
assert(
  classifyTeamQueue(issue(15, { labels: ['ops-pr-escalation'] })) === 'operations',
  'ops-pr-escalation alone counts as operations'
);
assert(
  classifyTeamQueue(issue(16, { labels: ['ops-pr-escalation', 'team:pmo', 'pmo:active'] })) === 'operations',
  'ops-pr-escalation takes precedence for Operations count'
);
assert(
  classifyTeamQueue(issue(18, { labels: ['post-merge-failure', 'status:active', 'agent:claude'] })) ===
    'operations',
  'post-merge-failure exception (e.g. #4381) counts as operations'
);
assert(
  classifyTeamQueue(issue(19, { labels: ['post-merge-failure', 'ops-pr-escalation'] })) === 'operations',
  'both exception labels still count once as operations'
);
assert(classifyTeamQueue(issue(2, { labels: ['team:pmo', 'pmo:active', 'pmo:priority:1'] })) === 'pmoActive', 'pmo active');
assert(
  classifyTeamQueue(issue(12, { labels: ['team:pmo', 'pmo:active', 'pmo:task'] })) === null,
  'pmo task with team:pmo is not a parent queue row'
);
assert(
  classifyTeamQueue(issue(13, { labels: ['team:pmo', 'pmo:pipeline', 'pmo:task'] })) === null,
  'pmo task with pipeline labels is not a parent queue row'
);
assert(classifyTeamQueue(issue(3, { labels: ['team:engineering', 'eng:priority:1'] })) === 'engineering', 'engineering');
assert(classifyTeamQueue(issue(4, { labels: ['team:governance', 'gov:priority:1'] })) === 'governance', 'governance');
assert(
  classifyTeamQueue(issue(5, { labels: ['team:pmo', 'pmo:pipeline', 'pmo:pipeline-priority:3'] })) === 'pmoPipeline',
  'pmo pipeline'
);

assert(classifyTeamQueue(issue(6, { state: 'closed', labels: ['team:operations'] })) === null, 'closed omitted');
assert(classifyTeamQueue(issue(7, { labels: ['team:operations', 'team:pmo'] })) === null, 'multi-team omitted');
assert(
  classifyTeamQueueTile(issue(7, { labels: ['team:operations', 'team:pmo'] })) === 'operations',
  'multi-team has no clear owner: Operations triage catch-all tile'
);
assert(
  classifyTeamQueue(issue(8, { labels: ['team:pmo', 'pmo:active', 'pmo:pipeline'] })) === null,
  'dual lifecycle omitted'
);
assert(classifyTeamQueue(issue(9, { labels: ['team:pmo', 'pmo:priority:3'] })) === null, 'team:pmo without lifecycle omitted');
assert(classifyTeamQueue(issue(10, { labels: ['pmo:active'] })) === null, 'no team omitted');
assert(
  classifyTeamQueueTile(issue(10, { labels: ['pmo:active'] })) === 'operations',
  'no team label: Operations triage catch-all tile'
);
assert(classifyTeamQueue(issue(11, { labels: ['team:operations'], pull_request: {} })) === null, 'pull requests omitted');
assert(
  classifyTeamQueue(issue(17, { state: 'closed', labels: ['ops-pr-escalation'] })) === null,
  'closed ops-pr-escalation omitted'
);
assert(
  classifyTeamQueue(issue(20, { state: 'closed', labels: ['post-merge-failure'] })) === null,
  'closed post-merge-failure omitted'
);

assert(classifyOpenIssuePartition(issue(100, { labels: ['pmo:task'] })) === 'pmoTasks', 'partition task');
assert(
  classifyOpenIssuePartition(issue(101, { labels: ['pmo:task', 'team:engineering'] })) === 'pmoTasks',
  'partition task wins over team label'
);
assert(
  classifyOpenIssuePartition(issue(102, { labels: ['status:active'] })) === 'operations',
  'partition: no team label goes to Operations (catch-all), never Other'
);
assert(
  classifyOpenIssuePartition(issue(105, { labels: ['team:pmo', 'pmo:priority:3'] })) === 'pmoParents',
  'partition: team:pmo without a lifecycle label is still PMO'
);
assert(
  classifyOpenIssuePartition(issue(106, { labels: ['team:engineering', 'team:governance'] })) === 'operations',
  'partition: more than one team has no clear owner, so Operations triage'
);
assert(
  classifyOpenIssuePartition(issue(103, { labels: ['team:pmo', 'pmo:active'] })) === 'pmoParents',
  'partition pmo parent'
);
assert(
  classifyTeamQueue(issue(104, { labels: ['ops-pr-escalation', 'pmo:task'] })) === null,
  'project child is excluded from Operations even with an exception label'
);
assert(
  classifyOpenIssuePartition(issue(104, { labels: ['ops-pr-escalation', 'pmo:task'] })) === 'pmoTasks',
  'project child partition wins over an operations exception'
);
assert(
  classifyTeamQueue(issue(30, { labels: ['team:engineering', 'go-live-2027'], body: 'Parent: #4414' })) === null,
  'parent-linked child is not an engineering queue row'
);
assert(
  classifyOpenIssuePartition(issue(30, { labels: ['team:engineering', 'go-live-2027'], body: 'Parent: #4414' })) === 'pmoTasks',
  'parent-linked child counts as a task, not engineering'
);

// Stream classification (#5711 / #5698)
assert(classifyStream(issue(200, { labels: ['stream:immediate'] })) === 'streamImmediate', 'stream immediate');
assert(classifyStream(issue(201, { labels: ['stream:blocked', 'wait:product'] })) === 'streamBlocked', 'stream blocked');
assert(classifyStream(issue(202, { labels: ['stream:postponed', 'post-launch'] })) === 'streamPostponed', 'stream postponed');
assert(classifyStream(issue(203, { labels: [] })) === null, 'no stream label');
assert(
  classifyStream(issue(204, { labels: ['stream:immediate', 'stream:blocked'] })) === null,
  'ambiguous multi-stream omitted from exclusive count'
);
assert(classifyStream(issue(205, { state: 'closed', labels: ['stream:immediate'] })) === null, 'closed stream omitted');

const counts = buildTeamQueueCounts(
  [
    issue(1, { labels: ['team:operations', 'stream:immediate'] }),
    issue(2, { labels: ['team:operations', 'stream:blocked'] }),
    issue(3, { labels: ['team:pmo', 'pmo:active', 'stream:immediate'] }),
    issue(4, { labels: ['team:engineering', 'stream:postponed'] }),
    issue(5, { labels: ['team:governance', 'stream:blocked'] }),
    issue(6, { labels: ['team:pmo', 'pmo:pipeline', 'stream:postponed'] }),
    issue(7, { labels: ['team:pmo', 'pmo:pipeline', 'stream:immediate'] }),
    issue(8, { labels: ['team:pmo', 'pmo:pipeline', 'stream:blocked'] }),
    issue(9, { state: 'closed', labels: ['team:operations', 'stream:immediate'] }),
    issue(10, { labels: ['team:operations', 'team:engineering', 'stream:immediate'] }),
    issue(14, { labels: ['team:pmo', 'pmo:active', 'pmo:task', 'stream:immediate'] }),
    issue(15, { labels: ['ops-pr-escalation', 'stream:blocked'] }),
    issue(16, { labels: ['ops-pr-escalation', 'post-merge-failure', 'stream:immediate'] }),
    issue(18, { labels: ['post-merge-failure', 'status:active', 'agent:claude', 'stream:blocked'] }),
    issue(21, { labels: ['pmo:task', 'stream:postponed'] }),
    issue(22, { labels: ['random-label', 'stream:postponed'] })
  ],
  { owner: 'wdhunter465', repo: 'next-starter-template' }
);

assert(counts.order.join(',') === 'operations,engineering,governance', 'team row order');
assert(counts.queues.map((queue) => queue.title).join(',') === 'Operations,Engineering,Governance', 'team display titles');
assert(
  counts.queues.map((queue) => queue.count).join(',') === '7,1,1',
  'team open counts including exception labels and the Operations catch-all (#7, #10, #22)'
);
assert(counts.pmoOrder.join(',') === 'pmoTracked,pmoPipeline,pmoActive', 'pmo row order');
assert(counts.pmoQueues.map((queue) => queue.title).join(',') === 'PMO tracked,PMO Pipeline,PMO Active', 'pmo display titles');
assert(
  counts.pmoQueues.map((queue) => queue.count).join(',') === '4,3,1',
  'pmo parent counts: tracked is every PMO parent; here all have a lifecycle label'
);

// Open issues in the fixture (exclude closed #9): 15
assert(counts.totalOpenIssues === 15, `totalOpenIssues expected 15 got ${counts.totalOpenIssues}`);
assert(counts.pmoTaskQueue.id === 'pmoTasks', 'pmo task queue id');
assert(counts.pmoTaskQueue.count === 2, 'pmo task count: #14 and #21');
assert(counts.otherQueue === undefined, 'there is no Other queue');
assert(counts.breakout.other === undefined, 'there is no Other breakout row');

const b = counts.breakout;
assert(b.operations === 7, 'breakout operations includes the catch-all');
assert(b.engineering === 1, 'breakout engineering');
assert(b.governance === 1, 'breakout governance');
assert(b.pmoParents === 4, 'breakout pmo parents');
assert(b.pmoTasks === 2, 'breakout pmo tasks');
assert(
  b.operations + b.engineering + b.governance + b.pmoParents + b.pmoTasks === b.totalOpenIssues,
  'breakout partition sums to totalOpenIssues'
);
assert(b.totalOpenIssues === counts.totalOpenIssues, 'breakout total matches top-level');

// Stream counts: every open fixture issue has exactly one stream label
assert(counts.streamOrder.join(',') === 'streamImmediate,streamBlocked,streamPostponed', 'stream order');
assert(
  counts.streamQueues.map((q) => q.title).join(',') === 'Stream: Immediate,Stream: Blocked,Stream: Postponed',
  'stream titles'
);
// immediate: 1,3,7,10,14,16 = 6
// blocked: 2,5,8,15,18 = 5
// postponed: 4,6,21,22 = 4
// sum 15
assert(counts.streamQueues.map((q) => q.count).join(',') === '6,5,4', 'stream open counts');
assert(
  counts.streamQueues[0].count + counts.streamQueues[1].count + counts.streamQueues[2].count ===
    counts.totalOpenIssues,
  'stream counts sum to totalOpenIssues'
);
assert(b.streamImmediate === 6 && b.streamBlocked === 5 && b.streamPostponed === 4, 'breakout stream fields');

// Residual stream tile (#5744): zero or ambiguous stream labels are counted so streams + residual = total.
assert(counts.streamResidualQueue.id === 'streamUnlabeled', 'residual tile id');
assert(counts.streamResidualQueue.count === 0, 'residual is 0 when every open issue has one stream label');
assert(counts.streamPartitionTotal === counts.totalOpenIssues, 'partition total equals total (fully labeled)');
assert(b.streamUnlabeled === 0, 'breakout residual is 0 when fully labeled');

const mixed = buildTeamQueueCounts(
  [
    issue(300, { labels: ['stream:immediate'] }),
    issue(301, { labels: ['stream:blocked', 'wait:product'] }),
    issue(302, { labels: ['stream:postponed'] }),
    issue(303, { labels: ['team:engineering'] }),
    issue(304, { labels: [] }),
    issue(305, { labels: ['stream:immediate', 'stream:blocked'] }),
    issue(306, { state: 'closed', labels: [] }),
    issue(307, { labels: ['team:operations'], pull_request: {} })
  ],
  { owner: 'wdhunter465', repo: 'next-starter-template' }
);
assert(mixed.totalOpenIssues === 6, 'mixed fixture open issues');
assert(mixed.streamQueues.map((q) => q.count).join(',') === '1,1,1', 'mixed exclusive stream counts unchanged');
assert(mixed.streamResidualQueue.count === 3, 'residual counts none (#303, #304) and ambiguous (#305)');
assert(
  mixed.streamQueues.reduce((n, q) => n + q.count, 0) + mixed.streamResidualQueue.count === mixed.totalOpenIssues,
  'labeled streams + residual equal totalOpenIssues'
);
assert(mixed.streamPartitionTotal === mixed.totalOpenIssues, 'streamPartitionTotal equals totalOpenIssues');
assert(mixed.breakout.streamUnlabeled === 3, 'breakout carries residual count');
assert(
  mixed.streamOrder.join(',') === 'streamImmediate,streamBlocked,streamPostponed',
  'residual is not added to the exclusive stream order'
);
const residualUrl = decodeURIComponent(mixed.streamResidualQueue.issueSearchUrl);
assert(
  residualUrl.includes('is:issue') &&
    residualUrl.includes('-label:stream:immediate') &&
    residualUrl.includes('-label:stream:blocked') &&
    residualUrl.includes('-label:stream:postponed'),
  'residual search link finds open Issues with no stream:* label'
);
assert(buildTeamQueueCounts([], {}).streamResidualQueue.count === 0, 'empty input has zero residual');

// No Other category (#6097): every open Issue lands in one of the four teams or the PMO child count.
const owned = buildTeamQueueCounts(
  [
    issue(400, { labels: ['team:pmo'] }),
    issue(401, { labels: ['team:pmo', 'pmo:active'] }),
    issue(402, { labels: [] }),
    issue(403, { labels: ['team:engineering', 'team:pmo'] }),
    issue(404, { labels: ['team:governance'] }),
    issue(405, { labels: ['pmo:task'] })
  ],
  { owner: 'wdhunter465', repo: 'next-starter-template' }
);
const ob = owned.breakout;
assert(ob.pmoParents === 2, 'team:pmo counts as PMO with or without a lifecycle label');
assert(ob.operations === 2, 'no-team and multi-team Issues are Operations triage');
assert(owned.pmoQueues[0].count === 2, 'PMO tracked tile counts every PMO parent');
assert(
  ob.operations + ob.engineering + ob.governance + ob.pmoParents + ob.pmoTasks === owned.totalOpenIssues,
  'four teams plus PMO children equal total open Issues'
);

const expectedOpsQuery = encodeURIComponent(
  'is:open is:issue label:team:operations,ops-pr-escalation,post-merge-failure -label:pmo:task'
);
assert(
  counts.queues[0].issueSearchUrl ===
    `https://github.com/wdhunter465/next-starter-template/issues?q=${expectedOpsQuery}`,
  'operations search URL includes exception labels and is:issue'
);

// Every queue search must exclude PRs (is:issue) so links match classifyTeamQueue.
for (const queue of [
  ...counts.queues,
  ...counts.pmoQueues,
  ...counts.streamQueues,
  counts.pmoTaskQueue
]) {
  assert(
    queue.issueSearchUrl.includes('is%3Aissue'),
    `${queue.id} search URL must include is:issue`
  );
}

assert(
  counts.queues[1].issueSearchUrl.includes('label%3Ateam%3Aengineering'),
  'engineering search includes team:engineering'
);
assert(
  counts.queues[2].issueSearchUrl.includes('label%3Ateam%3Agovernance'),
  'governance search includes team:governance'
);
assert(
  counts.pmoQueues[1].issueSearchUrl.includes('label%3Apmo%3Apipeline'),
  'pmo pipeline search includes lifecycle'
);
assert(
  counts.pmoQueues[2].issueSearchUrl.includes('label%3Apmo%3Aactive') &&
    counts.pmoQueues[2].issueSearchUrl.includes('label%3Apmo%3Aparent') &&
    counts.pmoQueues[2].issueSearchUrl.includes('-label%3Apmo%3Atask'),
  'pmo active search includes parent, lifecycle, and omits tasks'
);
assert(
  counts.pmoQueues[0].issueSearchUrl.includes('label%3Ateam%3Apmo') &&
    !counts.pmoQueues[0].issueSearchUrl.includes('pmo%3Aparent') &&
    counts.pmoQueues[0].issueSearchUrl.includes('-label%3Apmo%3Atask'),
  'pmo tracked search is every team:pmo parent, with or without a lifecycle label'
);
assert(
  counts.pmoTaskQueue.issueSearchUrl.includes('label%3Apmo%3Atask'),
  'pmo task search includes pmo:task'
);
assert(
  counts.totalOpenIssuesUrl.includes('is%3Aopen') && counts.totalOpenIssuesUrl.includes('is%3Aissue'),
  'total open issues search URL'
);
assert(
  counts.streamQueues[0].issueSearchUrl.includes('label%3Astream%3Aimmediate'),
  'stream immediate search'
);
assert(
  counts.streamQueues[1].issueSearchUrl.includes('label%3Astream%3Ablocked'),
  'stream blocked search'
);
assert(
  counts.streamQueues[2].issueSearchUrl.includes('label%3Astream%3Apostponed'),
  'stream postponed search'
);

console.log('team-queue count contract passed');
