#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { REPORT_PAGES } from './report-nav.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEAM_QUEUE_ORDER, PMO_QUEUE_ORDER, STREAM_QUEUE_ORDER } from './team-queue-counts.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.argv[2] || process.env.PMO_DASHBOARD_OUT_DIR || 'site/pmo-dashboard';
const requiredViews = ['activePrograms', 'pmoPipeline', 'completedPrograms', 'incomplete'];
const currentBookViews = ['activePrograms', 'pmoPipeline'];
const validRowLifecycles = new Set(['active', 'pipeline', 'closed']);
const FORBIDDEN_INVENTORY_LIVE_STATE_FIELDS = ['expectedLifecycle', 'expectedPriority', 'expectedTeam'];
const stageLabels = new Set([
  'pmo:stage:idea',
  'pmo:stage:design-needed',
  'pmo:stage:design-ready',
  'pmo:stage:sandbox-testing',
  'pmo:stage:sandbox-completed',
  'pmo:stage:development-testing',
  'pmo:stage:development-completed',
  'pmo:stage:launch-packet-needed',
  'pmo:stage:launch-packet-ready',
  'pmo:stage:graduation-candidate',
  'pmo:stage:initial-idea',
  'pmo:stage:drafted-design',
  'pmo:stage:pending-launch-packet'
]);
const pmoActivePriorityRe = /^pmo:priority:[1-9]\d*$/;
const pmoPipelinePriorityRe = /^pmo:pipeline-priority:[1-9]\d*$/;
const allowedStatusByView = {
  activePrograms: new Set(['Active']),
  pmoPipeline: new Set([
    'Idea',
    'Design Needed',
    'Design Ready',
    'Sandbox Testing',
    'Sandbox Completed',
    'Development Testing',
    'Development Completed',
    'Launch Packet Needed',
    'Launch Packet Ready',
    'Initial Idea',
    'Drafted Design',
    'Pending Launch Packet',
    'Graduation Candidate',
    'Pipeline'
  ]),
  completedPrograms: new Set(['Completed']),
  incomplete: new Set()
};
const errors = [];

async function readJson(file, label) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    errors.push(`${label} is missing or JSON does not parse (${file}): ${error.message}`);
    return null;
  }
}

function validUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'github.com';
  } catch {
    return false;
  }
}

function topLevelViewFromLabel(label) {
  return label.split('[')[0];
}

function isChildLabel(label) {
  return label.includes('.children[');
}

function validateViewStatus(row, label) {
  if (isChildLabel(label)) return;
  const view = topLevelViewFromLabel(label);
  const allowed = allowedStatusByView[view];
  if (row.status && allowed && !allowed.has(row.status)) {
    errors.push(`${label} status ${JSON.stringify(row.status)} is not allowed in ${view}; allowed statuses: ${[...allowed].join(', ')}`);
  }
}

function validateQueueFields(row, label, view) {
  if (isChildLabel(label)) {
    if (row.teamLabel !== null) errors.push(`${label} child rows must use teamLabel null`);
    if (row.priorityLabel !== null) errors.push(`${label} child rows must use priorityLabel null`);
    return;
  }
  if (row.dataQualityErrors?.length) return;
  if (view === 'activePrograms') {
    if (row.teamLabel !== 'team:pmo') errors.push(`${label} Active rows require team:pmo`);
    if (!pmoActivePriorityRe.test(row.priorityLabel || '')) {
      errors.push(`${label} Active rows require pmo:priority:<n> with n a positive integer and no 1-4 cap`);
    }
  } else if (view === 'pmoPipeline') {
    if (row.teamLabel !== 'team:pmo') errors.push(`${label} Pipeline rows require team:pmo`);
    if (!pmoPipelinePriorityRe.test(row.priorityLabel || '')) {
      errors.push(`${label} Pipeline rows require pmo:pipeline-priority:<n> with n a positive integer and no 1-4 cap`);
    }
  }
}

function validateRow(row, label, rowByNumber, rowDataByNumber) {
  if (!row.name && !row.title) errors.push(`${label} is missing title/name`);
  if (!Number.isInteger(row.issueNumber) || row.issueNumber <= 0) errors.push(`${label} is missing a valid issueNumber`);
  if (!validUrl(row.issueUrl)) errors.push(`${label} contains an obviously invalid issue link`);
  if (!Array.isArray(row.labels)) errors.push(`${label} labels must be an array`);
  if (!validRowLifecycles.has(row.lifecycle)) errors.push(`${label} lifecycle must be active|pipeline|closed, got ${JSON.stringify(row.lifecycle)}`);
  if (row.lifecycle === 'incomplete') errors.push(`${label} must not manufacture lifecycle incomplete`);
  if (!row.status) errors.push(`${label} is missing Status`);
  validateViewStatus(row, label);
  if (!Array.isArray(row.dataQualityErrors)) errors.push(`${label} dataQualityErrors must be an array`);
  if (!Array.isArray(row.requiredRemediation)) errors.push(`${label} requiredRemediation must be an array`);
  if (row.linkedTaskDataQuality != null && !Array.isArray(row.linkedTaskDataQuality)) {
    errors.push(`${label} linkedTaskDataQuality must be an array when present`);
  }

  const view = topLevelViewFromLabel(label);
  if (view === 'incomplete' || view === 'completedPrograms') {
    errors.push(`${label} current-book presentation must not include ${view} rows`);
  } else {
    validateQueueFields(row, label, view);
    if (row.lifecycle === 'pipeline') {
      if (!row.dataQualityErrors?.length) {
        if (!row.pipelineStageLabel || !stageLabels.has(row.pipelineStageLabel)) {
          errors.push(`${label} Pipeline rows require exactly one supported pipelineStageLabel`);
        }
        if (!row.pipelineStageDisplay) errors.push(`${label} Pipeline rows require pipelineStageDisplay`);
      }
    } else if (row.pipelineStageLabel || row.pipelineStageDisplay) {
      errors.push(`${label} non-Pipeline rows must not carry Pipeline stage fields`);
    }
    if (row.lifecycle === 'active' && view !== 'activePrograms' && !isChildLabel(label)) errors.push(`${label} active lifecycle must appear in activePrograms`);
    if (row.lifecycle === 'pipeline' && view !== 'pmoPipeline' && !isChildLabel(label)) errors.push(`${label} pipeline lifecycle must appear in pmoPipeline`);
    if (row.lifecycle === 'closed' && !isChildLabel(label)) {
      errors.push(`${label} closed records are not part of the current PMO book`);
    }
  }

  if (Number.isNaN(row.percentComplete)) errors.push(`${label} percentComplete is NaN`);
  if (row.percentComplete !== null && (typeof row.percentComplete !== 'number' || row.percentComplete < 0 || row.percentComplete > 100)) {
    errors.push(`${label} percentComplete must be null or 0-100`);
  }
  if (!Number.isInteger(row.taskCount) || row.taskCount < 0) errors.push(`${label} taskCount must be a non-negative integer`);
  if (!Number.isInteger(row.tasksCompleted) || row.tasksCompleted < 0) errors.push(`${label} tasksCompleted must be a non-negative integer`);
  if (row.tasksCompleted > row.taskCount) errors.push(`${label} # of Tasks Completed is greater than # of Tasks`);
  if (row.taskCount > 0) {
    const expected = Math.round((row.tasksCompleted / row.taskCount) * 100);
    if (row.percentComplete !== expected) errors.push(`${label} percentComplete must equal round(tasksCompleted / taskCount * 100)`);
  } else if (row.percentComplete !== null) {
    errors.push(`${label} percentComplete must be null when taskCount is 0`);
  }

  if (row.issueNumber) {
    if (rowByNumber.has(row.issueNumber)) errors.push(`issue #${row.issueNumber} appears in multiple dashboard views`);
    rowByNumber.set(row.issueNumber, label);
    rowDataByNumber.set(row.issueNumber, row);
  }

  if (row.children != null) {
    if (!Array.isArray(row.children)) {
      errors.push(`${label} children must be an array`);
      return;
    }
    for (const [index, child] of row.children.entries()) {
      const childLabel = `${label}.children[${index}]`;
      validateRow(child, childLabel, rowByNumber, rowDataByNumber);
      if (!child.parentProgramIssue && row.issueNumber) errors.push(`${childLabel} is missing parentProgramIssue metadata`);
      if (child.parentProgramIssue && child.parentProgramIssue !== row.issueNumber) errors.push(`${childLabel} parentProgramIssue does not match parent row issueNumber`);
      if (!Number.isInteger(child.childSequence) || child.childSequence <= 0) errors.push(`${childLabel} childSequence must be a positive integer`);
    }
  }
}

function validateQueueRow(errors, order, queues, expected, { orderPath, queuesPath }) {
  const expectedOrder = expected.map((queue) => queue.id);
  if (!Array.isArray(order) || order.join(',') !== expectedOrder.join(',')) {
    errors.push(`${orderPath} must be ${expectedOrder.join(', ')}`);
  }
  if (!Array.isArray(queues) || queues.length !== expected.length) {
    errors.push(`${queuesPath} must contain ${expected.length} rows`);
    return;
  }
  queues.forEach((queue, index) => {
    const expectedQueue = expected[index];
    const label = `${queuesPath}[${index}]`;
    if (!queue || typeof queue !== 'object') {
      errors.push(`${label} must be an object`);
      return;
    }
    if (queue.id !== expectedQueue.id) errors.push(`${label} id must be ${expectedQueue.id}`);
    if (queue.title !== expectedQueue.title) errors.push(`${label} title must be ${expectedQueue.title}`);
    if (!Number.isInteger(queue.count) || queue.count < 0) errors.push(`${label} count must be a non-negative integer`);
    try {
      const url = new URL(queue.issueSearchUrl);
      if (url.protocol !== 'https:' || url.hostname !== 'github.com') {
        errors.push(`${label} issueSearchUrl must be an https GitHub issues search`);
      }
    } catch {
      errors.push(`${label} issueSearchUrl must be a valid URL`);
    }
  });
}

function validateExceptionRow(row, label, rowByNumber) {
  if (!row.name && !row.title) errors.push(`${label} is missing title/name`);
  if (!Number.isInteger(row.issueNumber) || row.issueNumber <= 0) errors.push(`${label} is missing a valid issueNumber`);
  if (!validUrl(row.issueUrl)) errors.push(`${label} contains an obviously invalid issue link`);
  if (!Array.isArray(row.labels)) errors.push(`${label} labels must be an array`);
  if (!row.status) errors.push(`${label} is missing Status`);
  if (!Array.isArray(row.dataQualityErrors) || !row.dataQualityErrors.length) {
    errors.push(`${label} must include dataQualityErrors`);
  }
  if (!Array.isArray(row.requiredRemediation) || !row.requiredRemediation.length) {
    errors.push(`${label} must include requiredRemediation`);
  }
  if (row.lifecycle === 'incomplete') errors.push(`${label} must not manufacture lifecycle incomplete`);
  if (row.issueNumber && rowByNumber.has(row.issueNumber)) {
    errors.push(`issue #${row.issueNumber} cannot appear in both the current book and dataQualityExceptions`);
  }
}

const data = await readJson(path.join(outDir, 'dashboard-data.json'), 'dashboard data');

// #5241: the defect rows come from the data file when present (older files), else from the repair report the
// builder writes when PMO_DASHBOARD_REPAIR_REPORT is set.
function exceptionRows(dashboardData) {
  if (Array.isArray(dashboardData.dataQualityExceptions)) return dashboardData.dataQualityExceptions;
  const reportPath = process.env.PMO_DASHBOARD_REPAIR_REPORT;
  if (!reportPath) return [];
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  return Array.isArray(report.dataQualityExceptions) ? report.dataQualityExceptions : [];
}
const inventoryPath = process.env.PMO_DASHBOARD_INVENTORY_PATH || path.join(__dirname, 'pmo-tracked-inventory.json');
const inventory = process.env.PMO_DASHBOARD_SKIP_INVENTORY_VALIDATION
  ? null
  : await readJson(inventoryPath, 'tracked inventory');

if (data) {
  if (data.source !== 'github-issues') errors.push('dashboard source must be github-issues');
  const rowByNumber = new Map();
  const rowDataByNumber = new Map();
  for (const view of requiredViews) {
    if (!Array.isArray(data.views?.[view])) errors.push(`required top-level view missing: ${view}`);
  }
  if ((data.views?.completedPrograms || []).length) {
    errors.push('views.completedPrograms must be empty; Completed Programs is not part of current-book presentation');
  }
  if ((data.views?.incomplete || []).length) {
    errors.push('views.incomplete must be empty; Incomplete is not a PMO lifecycle');
  }
  // #5241: dataQualityExceptions is no longer part of the published data. When a file still carries it, it must
  // be an array; the rows are checked below.
  if (data.dataQualityExceptions !== undefined && !Array.isArray(data.dataQualityExceptions)) {
    errors.push('dataQualityExceptions must be an array when present');
  }
  if (!data.teamQueues || typeof data.teamQueues !== 'object') {
    errors.push('teamQueues summary must be present');
  } else {
    validateQueueRow(errors, data.teamQueues.order, data.teamQueues.queues, TEAM_QUEUE_ORDER, {
      orderPath: 'teamQueues.order',
      queuesPath: 'teamQueues.queues'
    });
    validateQueueRow(errors, data.teamQueues.pmoOrder, data.teamQueues.pmoQueues, PMO_QUEUE_ORDER, {
      orderPath: 'teamQueues.pmoOrder',
      queuesPath: 'teamQueues.pmoQueues'
    });
    if (Array.isArray(data.teamQueues.pmoQueues) && data.teamQueues.pmoQueues.length === PMO_QUEUE_ORDER.length) {
      const tracked = data.teamQueues.pmoQueues[0];
      const pipeline = data.teamQueues.pmoQueues[1];
      const active = data.teamQueues.pmoQueues[2];
      if (
        tracked && pipeline && active &&
        Number.isInteger(tracked.count) && Number.isInteger(pipeline.count) && Number.isInteger(active.count) &&
        tracked.count !== pipeline.count + active.count
      ) {
        errors.push('teamQueues.pmoQueues tracked count must equal Pipeline plus Active');
      }
    }
    validateQueueRow(errors, data.teamQueues.streamOrder, data.teamQueues.streamQueues, STREAM_QUEUE_ORDER, {
      orderPath: 'teamQueues.streamOrder',
      queuesPath: 'teamQueues.streamQueues'
    });
    // Stream sum vs total is enforced in unit tests and shown on the page.
    // Live data may lag while stream:* labels are applied; structure is required always.
    if (!Number.isInteger(data.teamQueues.totalOpenIssues) || data.teamQueues.totalOpenIssues < 0) {
      errors.push('teamQueues.totalOpenIssues must be a non-negative integer');
    }
    const taskQ = data.teamQueues.pmoTaskQueue;
    if (!taskQ || typeof taskQ !== 'object') {
      errors.push('teamQueues.pmoTaskQueue must be present');
    } else {
      if (taskQ.id !== 'pmoTasks') errors.push('teamQueues.pmoTaskQueue.id must be pmoTasks');
      if (!Number.isInteger(taskQ.count) || taskQ.count < 0) {
        errors.push('teamQueues.pmoTaskQueue.count must be a non-negative integer');
      }
      try {
        const url = new URL(taskQ.issueSearchUrl);
        if (url.protocol !== 'https:' || url.hostname !== 'github.com') {
          errors.push('teamQueues.pmoTaskQueue.issueSearchUrl must be an https GitHub issues search');
        }
      } catch {
        errors.push('teamQueues.pmoTaskQueue.issueSearchUrl must be a valid URL');
      }
    }
    const otherQ = data.teamQueues.otherQueue;
    if (!otherQ || typeof otherQ !== 'object') {
      errors.push('teamQueues.otherQueue must be present');
    } else if (!Number.isInteger(otherQ.count) || otherQ.count < 0) {
      errors.push('teamQueues.otherQueue.count must be a non-negative integer');
    }
    const br = data.teamQueues.breakout;
    if (!br || typeof br !== 'object') {
      errors.push('teamQueues.breakout must be present');
    } else {
      const keys = ['operations', 'engineering', 'governance', 'pmoParents', 'pmoTasks', 'other', 'totalOpenIssues'];
      for (const key of keys) {
        if (!Number.isInteger(br[key]) || br[key] < 0) {
          errors.push(`teamQueues.breakout.${key} must be a non-negative integer`);
        }
      }
      if (
        Number.isInteger(br.operations) && Number.isInteger(br.engineering) && Number.isInteger(br.governance) &&
        Number.isInteger(br.pmoParents) && Number.isInteger(br.pmoTasks) && Number.isInteger(br.other) &&
        Number.isInteger(br.totalOpenIssues)
      ) {
        const sum = br.operations + br.engineering + br.governance + br.pmoParents + br.pmoTasks + br.other;
        if (sum !== br.totalOpenIssues) {
          errors.push(`teamQueues.breakout categories (${sum}) must equal totalOpenIssues (${br.totalOpenIssues})`);
        }
        if (br.totalOpenIssues !== data.teamQueues.totalOpenIssues) {
          errors.push('teamQueues.breakout.totalOpenIssues must equal teamQueues.totalOpenIssues');
        }
      }
      if (taskQ && Number.isInteger(taskQ.count) && Number.isInteger(br.pmoTasks) && taskQ.count !== br.pmoTasks) {
        errors.push('teamQueues.pmoTaskQueue.count must equal breakout.pmoTasks');
      }
    }
  }
  if (!data.currentBook || typeof data.currentBook !== 'object') {
    errors.push('currentBook summary must be present');
  } else {
    const activeCount = (data.views?.activePrograms || []).length;
    const pipelineCount = (data.views?.pmoPipeline || []).length;
    if (data.currentBook.activeCount !== activeCount) {
      errors.push(`currentBook.activeCount (${data.currentBook.activeCount}) must equal activePrograms length (${activeCount})`);
    }
    if (data.currentBook.pipelineCount !== pipelineCount) {
      errors.push(`currentBook.pipelineCount (${data.currentBook.pipelineCount}) must equal pmoPipeline length (${pipelineCount})`);
    }
    if (data.currentBook.parentStandaloneCount !== activeCount + pipelineCount) {
      errors.push('currentBook.parentStandaloneCount must equal activeCount + pipelineCount');
    }
    if (!Number.isInteger(data.currentBook.openChildCount) || data.currentBook.openChildCount < 0) {
      errors.push('currentBook.openChildCount must be a non-negative integer');
    }
    if (!Number.isInteger(data.currentBook.closedChildCount) || data.currentBook.closedChildCount < 0) {
      errors.push('currentBook.closedChildCount must be a non-negative integer');
    }
  }
  for (const view of currentBookViews) {
    for (const [index, row] of (data.views?.[view] || []).entries()) validateRow(row, `${view}[${index}]`, rowByNumber, rowDataByNumber);
  }
  for (const [index, row] of exceptionRows(data).entries()) {
    validateExceptionRow(row, `dataQualityExceptions[${index}]`, rowByNumber);
  }

  const taskAccountingByNumber = new Map();
  if (!Array.isArray(data.taskAccounting)) {
    errors.push('taskAccounting must be present and must be an array');
  } else {
    for (const [index, entry] of data.taskAccounting.entries()) {
      const label = `taskAccounting[${index}]`;
      if (!Number.isInteger(entry.parentIssueNumber) || entry.parentIssueNumber <= 0) errors.push(`${label} parentIssueNumber must be a positive integer`);
      if (!Array.isArray(entry.declaredTaskIssueNumbers)) errors.push(`${label} declaredTaskIssueNumbers must be an array`);
      if (!Array.isArray(entry.missingTaskIssueNumbers)) errors.push(`${label} missingTaskIssueNumbers must be an array`);
      if (!Array.isArray(entry.completedTaskIssueNumbers)) errors.push(`${label} completedTaskIssueNumbers must be an array`);
      if (!Number.isInteger(entry.taskCount) || entry.taskCount < 0) errors.push(`${label} taskCount must be a non-negative integer`);
      if (!Number.isInteger(entry.tasksCompleted) || entry.tasksCompleted < 0) errors.push(`${label} tasksCompleted must be a non-negative integer`);
      if (entry.tasksCompleted > entry.taskCount) errors.push(`${label} tasksCompleted is greater than taskCount`);
      const declaredUnique = new Set(entry.declaredTaskIssueNumbers || []);
      if (declaredUnique.size !== (entry.declaredTaskIssueNumbers || []).length) errors.push(`${label} declaredTaskIssueNumbers must not contain duplicates`);
      if (entry.taskCount !== declaredUnique.size) errors.push(`${label} taskCount must equal declaredTaskIssueNumbers length`);
      if (entry.tasksCompleted !== (entry.completedTaskIssueNumbers || []).length) errors.push(`${label} tasksCompleted must equal completedTaskIssueNumbers length`);
      const row = rowDataByNumber.get(entry.parentIssueNumber);
      if (row && row.taskCount !== entry.taskCount) errors.push(`${label} taskCount does not match dashboard row value for #${entry.parentIssueNumber}`);
      if (row && row.tasksCompleted !== entry.tasksCompleted) errors.push(`${label} tasksCompleted does not match dashboard row value for #${entry.parentIssueNumber}`);
      if (taskAccountingByNumber.has(entry.parentIssueNumber)) errors.push(`${label} duplicates task accounting for issue #${entry.parentIssueNumber}`);
      taskAccountingByNumber.set(entry.parentIssueNumber, entry);
    }
  }

  for (const [collection, items] of [['included', inventory?.included], ['excluded', inventory?.excluded]]) {
    for (const item of items || []) {
      for (const field of FORBIDDEN_INVENTORY_LIVE_STATE_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(item, field)) {
          errors.push(`tracked inventory ${collection} #${item.issueNumber} must not declare ${field}; live GitHub Issue metadata is sole lifecycle/team/priority authority`);
        }
      }
    }
  }
  for (const item of inventory?.excluded || []) {
    const view = rowByNumber.get(item.issueNumber);
    if (view) errors.push(`excluded issue #${item.issueNumber} must not appear in dashboard output (found in ${view})`);
  }
}

// #4451: the Queue worklist must account for every open Issue.
if (!data.queueWorklist || !Array.isArray(data.queueWorklist.queues)) {
  errors.push('queueWorklist must be present');
} else if (!data.queueWorklist.accounting?.balanced) {
  errors.push('queueWorklist accounting does not balance (listed + project children + unplaced must equal open Issues)');
}

for (const file of ['index.html', 'queues.html', 'worklist.html', 'scorecard.html', 'assets/pmo-dashboard.css', 'assets/pmo-dashboard.js', 'assets/pmo-queues.js', 'assets/pmo-worklist.js']) {
  try {
    const text = await readFile(path.join(outDir, file), 'utf8');
    // #4976: every report page shows links to the other two at the top.
    if (['index.html', 'queues.html', 'worklist.html', 'scorecard.html'].includes(file)) {
      for (const page of REPORT_PAGES) {
        if (!text.includes(`<a href="${page.href}"`)) errors.push(`${file} is missing the report navigation link to ${page.label}`);
      }
    }
  } catch {
    errors.push(`generated ${file} is missing`);
  }
}

if (errors.length) {
  console.error(errors.map((error) => `- ${error}`).join('\n'));
  process.exit(1);
}
console.log(`PMO dashboard validation passed for ${outDir}`);
