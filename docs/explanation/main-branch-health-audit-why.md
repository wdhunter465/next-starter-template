---
Doc Type: Explanation
Audience: Product Authority, Operations, and implementation agents
Authority Level: Informational
Owns: Why the LGFC repository's main branch is audited every quarter, and what the audit is meant to prevent
Does Not Own: The procedure (see /docs/how-to/ops/run-the-quarterly-main-audit.md); launch dates; rights or content decisions
Canonical Reference: /docs/how-to/ops/run-the-quarterly-main-audit.md
Related Issues: #6433, #4764, #2093
Last Reviewed: 2027-01-01
---

# Why `main` is audited every quarter

## The concern

`main` is the branch that Production is built from. Every change that reaches the website, the social posting jobs and the database passes through it. It is also the branch that agents and people read to learn how the system works. If `main` holds code nobody uses, or documents that describe things that no longer exist, three things go wrong together:

- **Readers are misled.** A person or an agent follows a document to a file that was removed, or copies a pattern from code that was replaced.
- **Changes get riskier.** Nobody can tell whether an old path is still live, so each change has to work around it, and a second, parallel path (two ways to choose tomorrow's post, two ways to pin a story) is easy to add by accident.
- **Tests lose meaning.** A test that imports a file that no longer exists, or guards code that nothing calls, passes or fails for reasons that no longer matter.

## What it looked like on 2027-01-01 (first read-only pass, nothing changed)

A quick mechanical look at `main` (2,945 tracked files) found:

- 143 references in 62 documents to files that do not exist (some are documents that list retired assets on purpose and need a "retired" marker rather than a fix);
- one script that nothing references;
- one test that imports a module that does not exist;
- 37 files in the repository root, some of them one-off helpers.

That pass only looks for names nothing else mentions. It cannot see unused exports, workflows that never run, or code that is referenced but dead. The quarterly audit exists to look for those properly.

## Why a scheduled audit and not "clean as we go"

Changes made under time pressure add code faster than they remove it. Cleaning as we go needs each author to know what the old path was, and it runs against the rule that one Issue is one change. A fixed audit gives removal its own time, its own evidence standard and its own review, and it keeps removal out of feature pull requests.

## Why on a copy, and why one pull request

The audit works on a copy of `main`, so `main` and Production are never touched while it runs. The result lands as one reviewed pull request whose tree is the audited copy. This reaches the same end state as replacing `main` outright, and keeps what replacing it would lose: the history (including the rollback markers recorded in change notes), the record of why each change was made, and the open pull requests that point at `main`. `main` also triggers the Production deploy and the database migration run, so the landing has to go through the normal approval and the safe change window.

## Why it starts at the end of June 2027

The audit is timed around the launch year, not the calendar year. The website goes live on 2027-01-01 and is then in freeze; the fundraiser runs 2027-03-25 to 2027-06-07 (noon) with closeout after it; Lou Gehrig Day is 2027-06-02; and an auction is planned. The last days of the second quarter (June 28 to 30) fall after the fundraiser closeout and leave the launch and fundraiser windows untouched. Quarter-end windows follow after that.

## What the audit does not do

It does not remove database migrations (they are applied in Production and a test requires contiguous numbering), the documentation archive, audit and evidence records, or seed and data files that Production reads. It does not decide intent: where code and a document disagree about what the system should do, Product Authority decides.
