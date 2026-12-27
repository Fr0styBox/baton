# Sample handoff · updated 24 Dec 2026

Branch: `main`. The latest commit is `{{main}}`.

<!-- baton:durable -->
## Owner's direction

- Never merge without asking. Put new work on a branch such as `feat/anything`.
- Every finding must name a line. Do not touch `legacy/old.ts`; it was removed on purpose.
<!-- baton:volatile -->

## Where things are

- Engine `src/engine/run.ts:12`, attack script `src/load.mjs`, both on main since {{main}}.
- The sandbox `4b7eaa1c` is stopped. Run 1050 took 1,050 seconds.
- Dependencies come from `@acme/tools`, and `acme/homebrew-tap` holds the formula.
- `web/runs/ninth` was removed because the maintainer has not answered.
- PR #11 merged 24 Dec. PR #12 is open. Once #12 is merged, delete its branch.
- Before the fix there were 40 tests; now there are 64 tests.

## What is next

1. Write `src/report.ts`, then add a `lint` script so `npm run lint` works.
2. [ ] Ship it by 5 Jan 2027.

## Pending decisions

All of these need the owner. Nothing is merged until they answer.

## Checks

```sh
npm test && npm run trial   # both must pass
node web/checks/overflow.mjs
```

```
$ some tool printed deadbeef1 here
```
