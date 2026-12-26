# LifeOS commit messages

Do not add commit-message trailers (including `Co-authored-by`) to commits in this repository unless the user explicitly requests one for that commit.

## Release checks

Before pushing or deploying a LifeOS release, follow the [LifeOS release preflight skill](skills/lifeos-release-preflight/SKILL.md) and pass `bash .github/scripts/check-release.sh` on the exact candidate. Verify the hosted workflow for the pushed SHA; a successful push is not a successful deployment.
