# AGENTS.md

## Overview

flatlog is a customizable flat changelog CLI utility written in Node.js (CommonJS). It manages CHANGELOG.md files with strict structural validation, supporting commands like `init`, `bullet`, `release`, `next`, and `validate`.

## Setup

```bash
npm ci
```

Requires Node.js >= 22.

## Commands

```bash
npm run lint        # Lint with eslint (neostandard config)
npm run format      # Auto-fix lint issues
npm test            # Run tests with node --test
```

There is no build step (plain Node.js, no compilation) and no type checker (plain JS, not TypeScript).

## Conventions

- **CommonJS only** — use `require()` / `module.exports`, never `import` / `export`.
- **2-space indentation** in all files (enforced by neostandard for `.js`).
- **Standard JS style** — no semicolons, single quotes, no trailing commas.
- **Entry point** is `bin/flatlog.js`; keep CLI argument parsing there.
- **Validation** lives in one place, `auditLines()`. Every command except `init` and `validate` calls `refuseIfInvalid()` first, so a new rule there applies to all commands.
- **Versions** go through the `scheme` object selected by `versionScheme` (`semver` or `numeric`). Call `sameVersion()` and `compareVersions()`, never `scheme.compare` directly: it throws on headers the scheme cannot parse.
- **File I/O** goes through `readTarget()` and `joinLines()`. With `sectionEndPattern` set, `readTarget()` returns only the section's lines and `joinLines()` re-adds the untouched text around it, so commands never handle the rest of the file.
- **Configuration** is loaded from `.flatlogrc.json` if present, or from `--config <file>` (so argv is parsed before config) — never hardcode defaults that users can override. Keep `flatlogrc.schema.json` in sync with `configSchema`.
- **Changelog entries** — read `CHANGELOG_GUIDE.md` before editing `CHANGELOG.md`.

## Quality Gate

Run and verify exit code 0 before declaring any task complete:

```bash
npm run lint
npm test
```

All code must pass `eslint` with zero errors before shipping.
