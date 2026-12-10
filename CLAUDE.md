# Instructions for Claude

- Committing and pushing directly to `develop` is fine; no feature branch or pull request needed unless asked.
- Every finished ticket (feature or fix) gets an entry at the top of `CHANGELOG.md`, in the same commit as
  the work: the next version (minor step for a feature, patch step for a fix), date and time
  (Europe/Amsterdam, `YYYY-MM-DD HH:MM`), a bold title and a short description of what changed for the
  user. Bump `"version"` in `web/package.json` to match.
