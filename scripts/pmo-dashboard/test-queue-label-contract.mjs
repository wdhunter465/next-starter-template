#!/usr/bin/env node
import {
  analyzeQueueLabels,
  isPeerEngineeringPreparation,
  isStandaloneGovernanceIssue,
  isStandaloneOperationsIssue
} from './queue-label-contract.mjs';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function analyze({ labels, lifecycle, role = 'portfolio' }) {
  return analyzeQueueLabels({ labels, lifecycle, role });
}

const active = analyze({
  labels: ['pmo', 'pmo:active', 'team:pmo', 'pmo:priority:1'],
  lifecycle: 'active'
});
assert(active.errors.length === 0, 'active parent should be valid');
assert(active.teamLabel === 'team:pmo', 'active team label');
assert(active.priorityLabel === 'pmo:priority:1', 'active priority label');

const pipeline = analyze({
  labels: [
    'pmo',
    'pmo:pipeline',
    'team:pmo',
    'pmo:pipeline-priority:12',
    'pmo:stage:initial-idea'
  ],
  lifecycle: 'pipeline'
});
assert(pipeline.errors.length === 0, 'pipeline parent should be valid');
assert(pipeline.teamLabel === 'team:pmo', 'pipeline team label');
assert(pipeline.priorityLabel === 'pmo:pipeline-priority:12', 'pipeline priority label');
assert(pipeline.priorityDisplay === '12', 'pipeline unbounded priority display');

const activeUnbounded = analyze({
  labels: ['pmo', 'pmo:active', 'team:pmo', 'pmo:priority:12'],
  lifecycle: 'active'
});
assert(activeUnbounded.errors.length === 0, 'active priority 12 should be valid');
assert(activeUnbounded.priorityDisplay === '12', 'active unbounded priority display');

for (const invalid of [
  analyze({ labels: ['pmo', 'pmo:active', 'pmo:priority:1'], lifecycle: 'active' }),
  analyze({
    labels: ['pmo', 'pmo:active', 'team:pmo', 'eng:priority:1'],
    lifecycle: 'active'
  }),
  analyze({
    labels: ['pmo', 'pmo:pipeline', 'team:engineering', 'pmo:priority:1'],
    lifecycle: 'pipeline'
  }),
  analyze({
    labels: ['pmo', 'pmo:pipeline', 'team:pmo', 'pmo:priority:1'],
    lifecycle: 'pipeline'
  }),
  analyze({
    labels: ['pmo', 'pmo:pipeline', 'team:engineering', 'eng:priority:1'],
    lifecycle: 'pipeline'
  }),
  analyze({
    labels: [
      'pmo',
      'pmo:active',
      'team:pmo',
      'team:engineering',
      'pmo:priority:1'
    ],
    lifecycle: 'active'
  }),
  analyze({
    labels: ['pmo', 'pmo:task', 'pmo:active', 'team:operations'],
    lifecycle: 'active',
    role: 'task'
  }),
  analyze({
    labels: ['pmo', 'pmo:task', 'pmo:active', 'team:pmo', 'ops:priority:4'],
    lifecycle: 'active',
    role: 'task'
  }),
  analyze({
    labels: ['pmo', 'pmo:task', 'pmo:active', 'pmo:priority:1'],
    lifecycle: 'active',
    role: 'task'
  })
]) {
  assert(invalid.errors.length > 0, 'invalid queue state must fail closed');
}

const task = analyze({
  labels: ['pmo', 'pmo:task', 'pmo:active'],
  lifecycle: 'active',
  role: 'task'
});
assert(task.errors.length === 0, 'task without team priority should be valid');
assert(task.teamLabel === null, 'task team must be null');

const pmoTeamTask = analyze({
  labels: ['pmo', 'pmo:task', 'pmo:active', 'team:pmo'],
  lifecycle: 'active',
  role: 'task'
});
assert(pmoTeamTask.errors.length === 0, 'task owned by team:pmo should be valid (#6095 / #6196)');
assert(pmoTeamTask.teamLabel === null, 'task team stays null so the child is never team-prioritized');
assert(task.priorityLabel === null, 'task priority must be null');

assert(
  isStandaloneOperationsIssue({
    labels: [{ name: 'team:operations' }],
    body: 'Related project: #1'
  }),
  'operations issue detection'
);
assert(
  isStandaloneOperationsIssue({
    labels: [{ name: 'team:operations' }, { name: 'ops:priority:1' }],
    body: 'Related project: #1'
  }),
  'operations issue with native ops priority remains a clean standalone peer'
);
assert(
  isStandaloneOperationsIssue({
    labels: [{ name: 'team:operations' }, { name: 'ops:monitoring' }],
    body: 'Related project: #1'
  }),
  'operations issue with native ops state remains a clean standalone peer'
);
assert(
  !isStandaloneOperationsIssue({
    labels: [
      { name: 'team:operations' },
      { name: 'pmo:active' },
      { name: 'pmo:priority:1' }
    ],
    body: 'Related project: #1'
  }),
  'operations issue with PMO lifecycle state must remain visible for fail-closed classification'
);
assert(
  !isStandaloneOperationsIssue({
    labels: [{ name: 'team:operations' }, { name: 'team:pmo' }],
    body: 'Related project: #1'
  }),
  'operations issue with conflicting team ownership must remain visible for validation'
);
assert(
  !isStandaloneOperationsIssue({
    labels: [{ name: 'team:operations' }, { name: 'pmo:priority:1' }],
    body: 'Related project: #1'
  }),
  'operations issue with PMO priority must remain visible for fail-closed classification'
);
assert(
  !isStandaloneOperationsIssue({
    labels: [{ name: 'team:operations' }, { name: 'eng:priority:1' }],
    body: 'Related project: #1'
  }),
  'operations issue with Engineering priority must remain visible for fail-closed classification'
);
assert(
  !isStandaloneOperationsIssue({
    labels: [{ name: 'team:operations' }, { name: 'pmo:stage:intake' }],
    body: 'Related project: #1'
  }),
  'operations issue with Pipeline stage must remain visible for fail-closed classification'
);
assert(
  !isStandaloneOperationsIssue({
    labels: [
      { name: 'team:operations' },
      { name: 'ops:monitoring' },
      { name: 'pmo:stage:intake' }
    ],
    body: 'Related project: #1'
  }),
  'operations issue with ops state and Pipeline stage must remain visible for fail-closed classification'
);
assert(
  isPeerEngineeringPreparation({
    labels: [{ name: 'team:engineering' }],
    body: 'Related Pipeline Project: #42\nOwner / Agent: ChatGPT\n'
  }),
  'peer engineering preparation detection'
);
assert(
  !isPeerEngineeringPreparation({
    labels: [{ name: 'team:engineering' }, { name: 'pmo:task' }],
    body: 'Parent Project: #42\n'
  }),
  'project child is not peer engineering preparation'
);
assert(
  !isPeerEngineeringPreparation({
    labels: [
      { name: 'team:engineering' },
      { name: 'pmo:active' },
      { name: 'pmo:priority:1' }
    ],
    body: 'Related Pipeline Project: #42\n'
  }),
  'engineering preparation with PMO lifecycle state must remain visible for fail-closed classification'
);
assert(
  !isPeerEngineeringPreparation({
    labels: [{ name: 'team:engineering' }, { name: 'eng:priority:idea' }],
    body: 'Related Pipeline Project: #42\n'
  }),
  'engineering preparation with queue priority must remain visible for validation'
);
assert(
  !isPeerEngineeringPreparation({
    labels: [{ name: 'team:engineering' }, { name: 'pmo:stage:prep' }],
    body: 'Related Pipeline Project: #42\n'
  }),
  'engineering preparation with Pipeline stage must remain visible for fail-closed classification'
);
assert(
  !isPeerEngineeringPreparation({
    labels: [{ name: 'team:engineering' }, { name: 'ops:hold' }],
    body: 'Related Pipeline Project: #42\n'
  }),
  'engineering preparation with Operations state must remain visible for fail-closed classification'
);
assert(
  isStandaloneGovernanceIssue({
    labels: [{ name: 'team:governance' }, { name: 'gov:priority:2' }],
    body: 'Standalone stewardship audit'
  }),
  'governance issue with native gov priority remains a clean standalone peer'
);
assert(
  isStandaloneGovernanceIssue({
    labels: [{ name: 'team:governance' }, { name: 'gov:review' }],
    body: 'Standalone stewardship audit'
  }),
  'governance issue with native gov review state remains a clean standalone peer'
);
assert(
  !isStandaloneGovernanceIssue({
    labels: [{ name: 'team:governance' }, { name: 'ops:priority:1' }],
    body: 'Standalone stewardship audit'
  }),
  'governance issue with Operations priority must remain visible for fail-closed classification'
);
assert(
  !isStandaloneGovernanceIssue({
    labels: [{ name: 'team:governance' }, { name: 'team:pmo' }],
    body: 'Standalone stewardship audit'
  }),
  'governance issue with conflicting team ownership must remain visible for validation'
);
assert(
  !isStandaloneOperationsIssue({
    labels: [{ name: 'team:operations' }, { name: 'gov:priority:1' }],
    body: 'Related project: #1'
  }),
  'operations issue with Governance priority must remain visible for fail-closed classification'
);

console.log('Queue label contract tests passed');
