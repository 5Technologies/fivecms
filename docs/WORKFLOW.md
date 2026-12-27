# Delivery workflow

This repository follows a strict two-stage integration flow:

```
work branch  →  staging  →  main
```

The default delivery path is **autonomous rebase + squash + direct push onto `staging`**.
Pull requests are the exception, opened only when the CEO explicitly asks for a review
(CEO decisions TK-29, 2026-12-09 and TK-71, 2026-12-12).

## Long-lived branches

| Branch    | Role                                                              |
| --------- | ----------------------------------------------------------------- |
| `main`    | Production-ready branch. Always release-worthy.                    |
| `staging` | Integration branch where all changes land first and CI validates.  |

Work branches (`feat/*`, `chore/*`, `fix/*`, `test/*`, `docs/*`) are short-lived, cut from
`staging`, and deleted once their content has landed (see rule 6).

## Rules

1. **Default delivery: squash-push onto `staging`, no PR.** Cut a work branch from
   `staging`, do the work, `git rebase origin/staging`, squash the branch to a single
   commit (English message), then push it directly onto `staging`. Agents deliver their
   own validated chains this way without waiting for a review step.
2. **PRs only on CEO request.** If the CEO asks to review a change, open a pull request
   targeting `staging` and merge it once CI is green. Nothing else changes: promotion
   and cleanup work the same either way.
3. **`main` is never pushed to directly.** A human or agent push to `main` is forbidden,
   and `main`/`staging` are never force-pushed or deleted. `main` only ever moves through
   the automatic promotion described in rule 5.
4. **Green CI is required at every step.** The `CI` workflow (`.github/workflows/ci.yml`)
   runs lint, format check, type-check, unit tests (with coverage) and build on Node
   22.x and 24.x, plus the production npm audit, Docker target builds, containerized unit
   tests, and a Compose runtime healthcheck on every push to `staging`. A red pipeline
   never promotes and tests are never weakened to make it green.
5. **`main` is promoted automatically.** When `CI` completes green for the exact current
   `staging` SHA, `.github/workflows/promote-staging-to-main.yml` runs and pushes a single
   clean `chore(release):` commit carrying the exact content of `staging` onto `main`.
   Manual dispatch must provide the same green-CI proof; stale runs are skipped. Idempotence
   is a content comparison (`git diff main staging` empty means no-op), never commit ancestry:
   the squash promotion makes the two histories diverge by design. The push is a fast-forward
   only. Because this workflow file must live on the default branch, `main` always carries it.
   The bot push to `main` does not re-trigger `CI` there; the gate is the green `staging` run
   of the identical content.
6. **Delivered work branches are deleted.** Delete the branch right after its squashed
   push lands on `staging` (its content is now the shared history's). After each
   successful promotion, `.github/workflows/cleanup-merged-branches.yml` sweeps any
   branch whose content is already carried by `staging` or `main` (content comparison —
   squash delivery does not preserve ancestry) or whose pull request into `staging` or
   `main` was merged. Branches with an open pull request or with content not present on
   `staging`/`main` (possible unmerged work) are never deleted.
7. **Branch protection** (human action, see below) backs rules 3 and 4: protect `main`
   against force-pushes, deletions and direct human pushes while allowing the Actions
   promotion push. Do **not** enable "require a pull request before merging" on
   `staging`: that setting would block the default delivery path of rule 1.

## Typical sequence

```bash
git checkout -b feat/my-change origin/staging
# commit the validated work, then:
git fetch origin
git rebase origin/staging
git reset --soft origin/staging
git commit -m "Add <what the change does> (<slice>)"   # one squashed commit
git push origin HEAD:refs/heads/staging                # the delivery
git push origin --delete feat/my-change                # cleanup (rule 6)
# CI runs on the staging push; once green, promotion to main is automatic:
# one clean chore(release) commit on main, then the cleanup sweep.
```

## Branch protection status (human action)

Rules 4, 5 and 6 are automation-enforced today; repository-admin settings still need a
human and must fit the flow above:

- Settings → Branches → protect `main`: block force-pushes and deletions, restrict
  pushes to the Actions bot (the promotion push); do not require PRs on `main` (the
  promotion is a direct push).
- Settings → Branches → `staging`: if protected, allow direct pushes by the team (no
  "require PR" — see rule 7); block force-pushes and deletions.
- Settings → General → "Automatically delete head branches": optional; it only covers
  merged PRs, and `cleanup-merged-branches.yml` covers squash-delivered branches anyway.
