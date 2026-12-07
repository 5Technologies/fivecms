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

Feature branches (`feature/*`, `chore/*`, `fix/*`) are short-lived and cut from `main` (or `staging`).

## Rules

1. **No direct commits** on `main` or `staging`. All changes arrive through pull requests.
2. **PRs target `staging` first.** A pull request is opened against `staging`.
3. **Green CI is required before merge.** The `CI` workflow (`.github/workflows/ci.yml`) runs lint,
   format check, type-check, unit tests and build on Node 22.x and 24.x for every push and pull
   request on `main` and `staging`. A red pipeline never merges.
4. **`main` is updated by fast-forward only.** After `staging` has been validated by CI, `staging`
   is fast-forwarded onto `main` (`git push origin staging:main`). No merge commits, no divergent
   history. If a fast-forward is impossible, the discrepancy is investigated before anything moves.
5. **Branch protection** (human action, see below) enforces rules 1 and 3 on `main`:
   require PRs, require passing `CI` checks, disallow force-pushes and deletions.

## Typical sequence

```bash
git checkout -b chore/my-change main
# commit, then:
git push -u origin chore/my-change
# open PR → base: staging ; merge only when CI is green
git push origin staging:main   # fast-forward main once staging is validated
```
