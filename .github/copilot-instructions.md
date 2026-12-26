# LifeOS commit messages

Do not add commit-message trailers (including `Co-authored-by`) to commits in this repository unless the user explicitly requests one for that commit.

## Release checks

An explicit design approval authorizes implementation, commit, and push after validation. Include migration files from authorized work without a separate release confirmation. Pause for human review before committing or pushing security items that need attention. See the [release preflight skill](skills/lifeos-release-preflight/SKILL.md) for the scope and safeguards.

Before pushing or deploying a LifeOS release, follow the [LifeOS release preflight skill](skills/lifeos-release-preflight/SKILL.md) and pass `bash .github/scripts/check-release.sh` on the exact candidate. Verify the hosted workflow for the pushed SHA; a successful push is not a successful deployment.
