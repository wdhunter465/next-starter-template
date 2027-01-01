# Content ID plan (#6429)

`id-plan.json` records, ahead of use, which story and photo ids feed the website and social posts: where each
story's source file is, its parent when it was split out of a longer article, the channels it may use, and what is
tracked after a change.

- Story id = `content_inventory.id`; photo id = `photos.id` (Production D1). Most are in the 9000 series.
- D1 assigns an id when a row is inserted, so an id cannot be reserved. A story is planned by its `tag`; its id is added
  here in the PR that follows the batch load.
- The file is data only. It approves, publishes and sends nothing. Approval and channel limits stay with the use
  decision records and Product Authority.
- `tests/content-id-plan-6429.test.mjs` checks the file against the batch files in `data/stories/`.
