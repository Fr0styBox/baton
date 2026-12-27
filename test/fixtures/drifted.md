# Sample handoff · updated 24 Dec 2026

## Where things are
- **PR #11 merged 24 Dec** ({{main}}): load of 100. Old preview stopped.
- **Cleaned up 24 Dec (owner asked):** all merged branches deleted locally and on GitHub (only main is left). Old tunnel stopped and trial-site.zip deleted. The stopped sandbox 4b7eaa1c is the owner's call.
- Sent 24 Dec: public issue https://github.com/acme/shop/issues/900. Comment on https://github.com/acme/tracker/issues/1086.
- No replies yet: Tracker #1081 and #1086, Shop #900.
- Engine `src/engine/` (run.ts is the loop), attack script `src/load.mjs`.
- Untracked on purpose: `PLAN.md`, `trial-site.zip`.

## Open PRs, stacked, merge in order
All merged into main on 21 Dec, in order, with merge commits (owner said yes). Branches kept.

## Waiting for the owner
1. **Run 12 done.** The list was refused (their `src/routes/cart/new/+page.server.ts:94`). Command: `npm run trial -- https://github.com/acme/shop --authorized`.
1b. **Saved (21 Dec).** Added as `web/runs/ninth`. Site checks pass (flows, overflow 770 views).
2. **Merged 22 Dec** (PR #8). Remote branch feat/live-demos still exists.

## Checks
- `npm test` (64), `npx tsc`.
- `node web/checks/flows.mjs` (52) and `node web/checks/overflow.mjs` (1,050 views).
