---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: How to create the two Zapier Zaps that post the daily social post to the Facebook Page and Instagram from GitHub hand-off Issues, how Pinterest is sent instead, and how to test and turn the Zaps off
Does Not Own: The hand-off job (see scripts/ops/social-post-dispatch.mjs); the posts themselves (see data/social-post-queue.json); the strategy (see /docs/reference/operations/social-posting-strategy-revised-2026-11.md)
Canonical Reference: /docs/reference/operations/social-posting-strategy-revised-2026-11.md
Related Issues: #5321, #5173, #5158, #5143, #5536, #5600, #5606, #5680
Last Reviewed: 2026-12-01
---

# Zapier Zaps for the daily social posts

## What this is

At each post's time (10:00 New York) the GitHub job `OPS — Social Post Hand-off to Zapier` opens one Issue per platform, labelled `social-post` and `social:<platform>`. The Issue **title** is the photo address and the Issue **body** is the post text. Each Zap watches for its label and posts. These replace the RSS Zaps (#5158). X and Pinterest are sent by Buffer from GitHub and need no Zap: Zapier needs a paid plan for Pinterest, so since 2026-12-01 the job `OPS — Social Post to X` also sends the Pinterest pin through the Buffer channel `lougehrigfanclub` (#5600). The hand-off job no longer opens Pinterest Issues; if a Pinterest Zap exists, turn it off.

## One repository, one label per platform (#5321)

All hand-off Issues open in this repository. No extra repositories, token or variables are needed. Each Issue carries two labels: `social-post` and `social:<platform>` (`social:facebook`, `social:instagram`). Each Zap watches only its platform's label, so it never sees another platform's Issue. This works on the Zapier **Free** plan, which has no Filter step: the label is chosen in the trigger itself.

Which GitHub trigger to use, in order of preference (both are single-step Zaps, so they fit the Free plan):

1. **New Labeled Issue.** Repository: `wdhunter465/next-starter-template`. Label: `social:facebook` (or the other platform's label).
2. If the label cannot be chosen there, **New Issue Matching Search** with the search `repo:wdhunter465/next-starter-template is:issue label:social:facebook`.

Do not use plain **New Issue** on this repository: it fires for every Issue.

## Steps: create each Zap (twice)

1. Trigger: **GitHub**, event **New Labeled Issue** (or **New Issue Matching Search**, see above), set to that platform's label.
2. Action, one per Zap, using only the Issue's **Body** and **Title** (the Issue's own Title, not Milestone > Title):
   - Facebook: **Facebook Pages**, **Create Page Post**. Page: Lou Gehrig Fan Club. Message: Body. Photo: Title. Link: empty.
   - Instagram: **Instagram for Business**, **Publish Photo(s)**. Account: lougehrigfanclub. Caption: Body. Photo URL: Title.
3. Leave each Zap off until you have checked the field mapping.

## Test

Do not use **Test action** on a live account: it posts for real. Use the sample Issue Zapier loads to check that Body and Title land in the right fields, then turn the Zap on. The first live run is the next 10:00 post. A Zap may post up to about 15 minutes after 10:00 on the Free plan.

## Pinterest through Buffer (#5600)

Nothing to set up in Zapier. The Buffer key is the one X already uses. The sender finds the board named `lougehrigfanclub` in the Buffer channel at run time; to use another board, set the repository variable `BUFFER_PINTEREST_BOARD`. Each pin carries the title `Lou Gehrig Fan Club`, the destination `https://lougehrigfanclub.com`, the original photo with its alt text, and the queue text. A pin is sent once: a Pinterest ledger row that is `posted` or `handed_off` is never sent again. The evidence record for it is appended to the `social-audit` branch like X's.

## Thursday reels: the two video Zaps (#5606)

From 2026-12-10 at the earliest, a Thursday reel (a video of 10 photos, `data/social-reel-queue.json`) replaces or joins that day's photo post. When a reel is approved, due and its MP4 streams, the hand-off job opens one Issue per platform the reel lists, labelled `social-post`, `area:social` and **`social:facebook-reel`** or **`social:instagram-reel`**. Hand-offs are no longer Operations Issues (#5536). **Title = the video address, body = the caption.** Create two more Zaps the same way as above:

| Platform | Trigger | Action | Fields |
| --- | --- | --- | --- |
| Facebook Page | GitHub **New Labeled Issue**, label `social:facebook-reel` | Facebook Pages **Create Page Video** | Video = Issue **Title**; Description = Issue **Body**; Title left blank |
| Instagram | GitHub **New Labeled Issue**, label `social:instagram-reel` | Instagram for Business **Publish Video** | Video = Issue **Title**; Caption = Issue **Body** |

**Both video Zaps stay off** until Product Authority's test with the first reel; the photo Zaps keep running. If the MP4 does not exist on the day, no reel Issue opens and the photo Issue opens as usual, so a Thursday never goes without a post. When the reel's `photo_post` is `replace`, that platform's photo Issue is not opened for the date; when it is `also`, both open. X is sent by the X job as a video post, with the same fallback to the photo if Buffer rejects the video. Pinterest stays a photo every day.

## When B2 is down: the membership card (#5680)

If Backblaze B2 refuses downloads (for example the daily download cap), the Zaps do not fail: the image address in each hand-off Issue then returns the fan club membership card instead of the day's photo, so the Facebook and Instagram posts go out with the card and the day's text. Nothing to change in a Zap. The card is `public/membercard-front.jpg`. The audit record for the post says `failover-card`. Check the Facebook Page and Instagram after such a day: the post is real, with the card as its picture.

## Turn off

Turn the Zap off in Zapier. Posts already published stay.

## Known limits

- A post that fails in a Zap is not retried by the site. Zapier's task history shows it, and the heartbeat (#5159) flags a post with no ledger row.
- A photo unsuitable for Instagram is left off Instagram in the queue; no Issue is opened for that platform.
- Hand-off Issues close themselves after 3 days.
