#!/usr/bin/env bash
# Brings a copy of Cozy CRM up to date, as one new commit. It keeps what the copy changed, like the database id.
# The "Update Cozy CRM" action fetches the main repo and runs its newest version of this file.
set -euo pipefail

new=$(git rev-parse FETCH_HEAD)
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "This copy has changes that are not committed. Commit them or undo them, and run this again."
  exit 1
fi
if [ -n "${GITHUB_ACTIONS:-}" ]; then
  git config user.name "github-actions[bot]"
  git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
fi

# A copy made by the deploy button has no history in common with the main repo.
# The version it has is the one that looks most like it. On a tie, the oldest.
old=""
fewest=""
for commit in $(git rev-list --reverse "$new"); do
  lines=$(git diff --numstat "$commit" HEAD -- . ":!.github" | awk '{ n += $1 + $2 } END { print n + 0 }')
  if [ -z "$old" ] || [ "$lines" -lt "$fewest" ]; then
    old=$commit
    fewest=$lines
  fi
done

# Actions can't change workflow files, so the copy keeps its own.
index=$(mktemp -d)
trap 'rm -rf "$index"' EXIT
without_workflows() {
  GIT_INDEX_FILE="$index/index" git read-tree "$1" &&
  GIT_INDEX_FILE="$index/index" git rm -r -q --cached --ignore-unmatch .github &&
  GIT_INDEX_FILE="$index/index" git write-tree
}
before=$(without_workflows "$old")
after=$(without_workflows "$new")
if [ "$before" = "$after" ]; then
  echo "Already up to date."
  exit 0
fi

# Everything that changed between the two versions, applied to the copy.
base=$(git commit-tree "$before" -m "Before")
update=$(git commit-tree "$after" -p "$base" -m "Update Cozy CRM to $(git rev-parse --short "$new")")
if ! git cherry-pick "$update" > /dev/null 2>&1; then
  echo "Nothing was updated. This copy and the new version both changed the same part of:"
  git diff --name-only --diff-filter=U
  echo "Undo the copy's changes there, or copy the new version by hand, and run this again."
  git cherry-pick --abort
  exit 1
fi
echo "Updated. The new version deploys when this commit is pushed."
git show --stat --format= HEAD
