# Orchestration policy

Claude leads the work. Other models give a second read or a cheap check. They do not replace Claude's own testing.

## Who does what

- **Claude builds and tests.** It writes each change, runs the tests and owns the result.
- **Codex reviews each version once.** The review runs in a clean worktree checked out at that version (`git worktree add`). It covers only that round's diff and ends with a verdict, **ship** or **hold**, with reasons. A hold means Claude fixes the problem and makes a new version, and the next review covers only the new diff.
- **Long test suites go to the home desktop.** `multimodel/desk test <repo>` runs `cargo test` there on a code-only copy, so this machine stays free. It is slower per run (fewer cores), so use it for long suites, not quick checks.
- **Local models do free, narrow checks.** These are a logic checklist for each changed file, a wording pass and a list of test gaps. Their findings are leads for Claude to confirm, not verdicts.

## Cost

- **Ask the owner before each paid run.** `codex/exec-auto` asks with a desktop Allow/Deny prompt, and no answer counts as no. `MULTIMODEL_APPROVE=yes` is for tests and CI only.
- **Local runs need no approval.** Use `multimodel/local-run`, or `multimodel/desk ollama` for the desktop's bigger GPU.
- **Standard speed only.** Codex's Fast speed (`service_tier = "priority"`) uses more of the plan. The desktop app's Fast switch writes it to `~/.codex/config.toml`, where every `codex exec` picks it up. `codex/exec-auto` passes `-c service_tier="default"` on each run and names the speed in its prompt. Never pass `service_tier=priority`.
- **The classifier picks the effort**, never the config default. `codex/exec-auto` does this with `codex/policy.cjs`. Pass an explicit `-c model_reasoning_effort=...` only for a stated reason.

## Visibility

Start every run through `codex/exec-auto` or `multimodel/local-run`, so the Claude banners show it while it runs. Set `MULTIMODEL_TASK` to a short label, such as `reviewing 0.14.1`.

## A review round

1. Claude finishes the version, and its tests pass.
2. `git worktree add ../review-<version> <version>`
3. `MULTIMODEL_TASK="reviewing <version>" codex/exec-auto -C ../review-<version> -s read-only "Review git diff <previous>..<version> only. List real problems with file and line. End with SHIP or HOLD and the reasons."`
4. Claude checks each finding before acting on it.
5. `git worktree remove ../review-<version>`
