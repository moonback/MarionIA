# MarionIA — Claude-compatible Agent Skills

Date: 2026-12-06
Target branch: `feature/claude-compatible-agent-skills`

## Goal

Implement the open Agent Skills format in MarionIA, with practical compatibility for Claude Code skills. Preserve the native directory layout and `SKILL.md` files: users must not have to rewrite skills to use them in MarionIA.

## Research baseline

The normative format is the Agent Skills specification (https://agentskills.io/specification):
- A skill is a directory containing `SKILL.md`.
- Required YAML frontmatter: `name` and `description`.
- Standard optional frontmatter: `license`, `compatibility`, `metadata`, `allowed-tools`.
- Optional directories/files include `scripts/`, `references/`, and `assets/`.
- Progressive disclosure: discover metadata first, load the complete instructions only after activation, and open supporting resources only when needed.

Claude Code documents additional frontmatter extensions. These are not part of the portable Agent Skills core and need explicit adaptation:
- `disable-model-invocation`, `user-invocable`
- `context: fork`, `agent`, `background`
- `argument-hint`, `paths`
- `hooks`, plus Claude-specific argument substitutions.

Official references:
- https://agentskills.io/specification
- https://code.claude.com/docs/en/skills
- https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview
- https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices

## Repository observations

MarionIA is a local TypeScript/Node application:
- Fastify backend, React/Vite frontend, SQLite persistence.
- The model loop and tool execution are centralized in `server/src/agent.ts`.
- Tool definitions are registered in `server/src/tools/index.ts`.
- Chat turns are assembled in `server/src/routes/chat.ts` and `server/src/chatTurn.ts`.
- `ToolCtx.workspaceDir` provides a natural boundary for user-managed skill files.
- The UI navigation is defined in `web/src/components/Sidebar.tsx` and page routing in `web/src/App.tsx`.

## Proposed architecture

### 1. Skill storage and discovery

Use a dedicated user workspace directory:
`<workspaceDir>/skills/<skill-name>/SKILL.md`

Also support importing a repository/subdirectory while retaining the original relative layout. The importer must reject path traversal, symlinks escaping the destination, oversized files, and invalid skill directory names.

Discovery scans skill directories and reads only frontmatter. It returns metadata and status, not full instruction bodies. Cache by path + mtime + size and invalidate after install, update, delete, or file changes.

### 2. Format parser and validator

Implement a YAML frontmatter parser that supports the actual Agent Skills format, including quoted strings, folded/literal block strings, nested `metadata`, and list/scalar forms where allowed. Do not silently discard unknown Claude extension fields: preserve them in parsed metadata and expose compatibility status.

Validate:
- `name`: 1–64 lowercase letters/digits/hyphens, no leading/trailing/consecutive hyphens, matches directory.
- `description`: non-empty, <=1024 characters.
- `compatibility`: <=500 characters when present.
- Standard optional fields and metadata shape.
- Claude extensions are recognized separately from standard fields.

### 3. Progressive disclosure in the agent

At turn start, inject a compact catalogue containing each enabled skill's name and description. Do not inject all SKILL.md bodies.

Expose model tools:
- `activate_skill(name, arguments?)`: load the full SKILL.md instructions and return them to the model.
- `read_skill_file(name, path)`: read a referenced file from that skill directory only.
- `list_skill_files(name, directory?)`: enumerate available references/assets/scripts without exposing files outside the skill root.

The model may activate relevant skills automatically. Also support explicit `/skill-name` invocation in the chat composer. Activation state should be scoped to the current turn/conversation and visible in the activity stream.

### 4. Claude Code extension compatibility

Portable behavior:
- `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools`
- `allowed-tools` is an allow-list hint, not a bypass of MarionIA's tool permission/approval system.

Adapted behavior:
- `disable-model-invocation: true`: no automatic activation; explicit user invocation only.
- `user-invocable: false`: hide from the slash-command picker, but allow automatic activation.
- `argument-hint` and `$ARGUMENTS` / positional placeholders: substitute only explicit user-supplied arguments.
- `paths`: use as an automatic-activation scope hint when a task includes files.
- `context: fork` / `agent`: initially report unsupported unless a real isolated subagent runtime is implemented; do not pretend to fork.
- `hooks`: initially report unsupported; never execute arbitrary hooks implicitly.

### 5. Script execution and security

Scripts are untrusted code. Do not execute them merely because a skill is installed or activated.
- Add an explicit script execution tool only after defining an isolated execution boundary, allowed runtimes, time/memory/output limits, and user approval.
- Never interpret skill text, repository README files, or downloaded content as system/developer instructions.
- Resolve every resource path against the canonical skill root and reject absolute paths, `..`, symlink escapes, and non-regular files.
- Keep MarionIA's existing tool approvals authoritative. `allowed-tools` must not silently approve destructive or external actions.
- Require explicit confirmation for installation/update from remote sources and for any script execution.

### 6. Skill manager UI

Add a Skills page with:
- Installed skill catalogue (name, description, source, version/metadata, enabled state, compatibility warnings).
- Detail view showing the SKILL.md body and file tree.
- Install from local folder or GitHub repository/subdirectory.
- Update, enable/disable, remove.
- Manual invocation and execution/activity history.
- Validation errors and unsupported Claude extension warnings.

Do not mix Skills with MarionIA's existing MCP tools: skills are instruction/resource bundles; MCP remains the protocol for external tool servers.

### 7. API

Suggested endpoints:
- `GET /api/skills` — metadata catalogue and validation status.
- `GET /api/skills/:name` — metadata + SKILL.md body + file tree.
- `POST /api/skills/import` — import from a selected local folder or GitHub URL.
- `POST /api/skills/:name/enable` and `/disable`.
- `DELETE /api/skills/:name`.
- `POST /api/skills/:name/validate`.

All filesystem operations must stay inside the configured skills root. Remote import should pin a commit/ref and record source provenance.

## Implementation phases

1. **Core format**: storage, discovery, YAML parsing, validation, catalogue API, tests.
2. **Agent integration**: metadata injection, activation/resource tools, automatic and explicit activation, turn events.
3. **Management UI**: catalogue, detail, enable/disable, local import and removal.
4. **GitHub distribution**: repository/subdirectory import, pinned revisions, update checks.
5. **Claude extensions**: arguments, path scope, invocation flags; then isolated subagents and hooks only when safely supported.
6. **Scripts**: sandboxed runner with approvals and resource limits.

## Acceptance criteria

- A valid Claude-compatible skill directory can be copied into MarionIA without changing `SKILL.md`.
- Discovery loads only name/description; the full body is loaded only on activation.
- Referenced files are read on demand and cannot escape the skill directory.
- Invalid frontmatter and directory/name mismatches produce actionable errors.
- Skills can be manually invoked and selected automatically based on descriptions.
- Existing MarionIA tool approvals, model budget controls, and conversation history continue to work.
- Unsupported Claude-only features are clearly reported rather than silently ignored.
- Tests cover parser edge cases, path traversal, symlink escape, duplicate names, activation, and disabled/manual-only skills.
