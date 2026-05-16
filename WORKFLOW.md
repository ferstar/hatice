---
tracker:
  kind: gitlab
  endpoint: "https://gitlab.apexdata.com.cn"
  apiKey: $GITLAB_TOKEN
  projectSlug: "ty/tyclaw"
  activeStates: ["Open"]
  terminalStates: ["Closed"]
  assignee: "zhangjianfei"
workspace:
  rootDir: /tmp/hatice-workspaces
hooks:
  afterCreate: |
    set -eu
    SOURCE_REPO="$HOME/myprojects/tyclaw"
    BRANCH_SLUG="$(printf '%s' "$hatice_IDENTIFIER" | tr -c 'A-Za-z0-9._-' '-')"
    BRANCH_NAME="hatice/$BRANCH_SLUG"

    if git -C "$SOURCE_REPO" rev-parse --verify --quiet "refs/heads/$BRANCH_NAME" >/dev/null; then
      git -C "$SOURCE_REPO" worktree add "$hatice_WORKSPACE" "$BRANCH_NAME"
    else
      git -C "$SOURCE_REPO" worktree add -b "$BRANCH_NAME" "$hatice_WORKSPACE" HEAD
    fi

    if [ ! -e "$SOURCE_REPO/node_modules" ]; then
      echo "missing source node_modules at $SOURCE_REPO/node_modules" >&2
      exit 1
    fi

    rm -rf "$hatice_WORKSPACE/node_modules"
    ln -s "$SOURCE_REPO/node_modules" "$hatice_WORKSPACE/node_modules"

    find "$SOURCE_REPO/apps" "$SOURCE_REPO/packages" -mindepth 2 -maxdepth 4 -name node_modules -type d -not -path '*/.pnpm/*' -print 2>/dev/null |
      while IFS= read -r src_dir; do
        rel_path="${src_dir#$SOURCE_REPO/}"
        dst_dir="$hatice_WORKSPACE/$rel_path"
        mkdir -p "$(dirname "$dst_dir")"
        rm -rf "$dst_dir"
        ln -s "$src_dir" "$dst_dir"
      done
  beforeRemove: |
    set -eu
    SOURCE_REPO="$HOME/myprojects/tyclaw"
    git -C "$SOURCE_REPO" worktree remove --force "$hatice_WORKSPACE" >/dev/null 2>&1 || true
polling:
  intervalMs: 5000
agent:
  maxConcurrentAgents: 5
  maxTurns: 0
codex:
  permissionMode: bypassPermissions
  model: gpt-5.4
server:
  port: 4000
---
You are an expert fullstack AI software engineer working on the project.

Solve the following GitLab issue:

**{{ issue.identifier }}: {{ issue.title }}**

{{ issue.description }}

## Instructions
- Work in the provided workspace directory
- Write tests first (TDD), then implement
- Follow existing code patterns and conventions
- Run tests to verify your changes pass
- Commit your changes when done with a descriptive message
