# Branch workflow

This repository follows a strict two-stage integration flow:

```
feature/*  →  staging  →  main
```

## Long-lived branches

| Branch   | Role                                                             |
| -------- | ---------------------------------------------------------------- |
| `main`   | Production-ready branch. Always release-worthy.                  |
| `staging`| Integration branch where all changes land first and CI validates. |

Feature branches (`feature/*`, `chore/*`, `fix/*`, `test/*`, `docs/*`) are short-lived, cut from
`staging`, and deleted automatically once merged (see rule 5).

## Rules

1. **No direct commits** on `main` or `staging`. All changes arrive through pull requests.
   Agents open PRs based on `staging` and merge their own work branches onto `staging` once CI is
   green (CEO autonomy decision, TK-29).
2. **PRs target `staging` first.** A pull request is opened against `staging`.
3. **Green CI is required at every step.** The `CI` workflow (`.github/workflows/ci.yml`) runs
   lint, format check, type-check, unit tests and build on Node 22.x and 24.x for every push and
   pull request on `main` and `staging`. A red pipeline never merges and never promotes.
4. **`main` is promoted automatically.** When `CI` completes green on `staging`,
   `.github/workflows/promote-staging-to-main.yml` runs and pushes a single clean
   `chore(release):` commit carrying the exact content of `staging` onto `main`. Idempotence is a
   content comparison (`git diff main staging` empty means no-op), never commit ancestry: the
   squash promotion makes the two histories diverge by design. The push is a fast-forward only;
   `main` and `staging` are never force-pushed or deleted. Because this workflow file must live on
   the default branch, `main` always carries it — that is also why promotion commits land on `main`
   as the default branch. The bot push to `main` does not re-trigger `CI` there; the gate is the
   green `staging` run of the identical content.
5. **Merged work branches are deleted automatically.** After each successful promotion,
   `.github/workflows/cleanup-merged-branches.yml` deletes branches whose pull request into
   `staging` or `main` was merged. Branches with open PRs or with no merged PR (possible unmerged
   work) are never deleted.
6. **Branch protection** (human action, see below) is expected to enforce rules 1 and 3 on `main`:
   require PRs or the Actions promotion push, require passing `CI` checks, disallow force-pushes
   and deletions.

## Typical sequence

```bash
git checkout -b chore/my-change staging
# commit, then:
git push -u origin chore/my-change
# open PR → base: staging ; merge (squash) only when CI is green
# CI then runs on staging; once green, promotion to main is automatic:
# one clean chore(release) commit on main + automatic deletion of the work branch.
```

## Branch protection status (human action)

Rules 1, 3 and 5 are automation-enforced today; repository-admin settings still need a human:

- Settings → Branches → add protections for `main` and `staging`: require PR before merging,
  require the `CI` checks to pass, block force-pushes and branch deletion.
- Settings → General → "Automatically delete head branches": enable so merged PR head branches
  are removed by GitHub itself; `cleanup-merged-branches.yml` covers the rest.
