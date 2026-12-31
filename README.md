# flatlog

The Customizable, Flat Changelog Utility Belt.

[![npm version](https://img.shields.io/npm/v/@nilambar/flatlog)](https://www.npmjs.com/package/@nilambar/flatlog)
[![CI](https://github.com/ernilambar/flatlog/actions/workflows/ci.yml/badge.svg)](https://github.com/ernilambar/flatlog/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/ernilambar/flatlog)](LICENSE)

## Installation

```bash
npm install -g @nilambar/flatlog
```

Or run without installing:

```bash
npx @nilambar/flatlog init
```

## Usage

```bash
flatlog init                         # Generate CHANGELOG.md starting at 1.0.0
flatlog init <version>               # Same, starting at <version>
flatlog init --unreleased            # Start with an empty unreleased block and no release
flatlog bullet "Fixed: Typo"         # Insert a bullet item under the active placeholder
flatlog release <version>            # Promote placeholder to a versioned release header
flatlog release patch                # Same, bumping the topmost version (also minor, major)
flatlog release 1.2.0 --date 2026-01-31  # Use this date instead of today
flatlog next                         # Add a new unreleased block (use this after a release)
flatlog validate                     # Audit changelog structure
flatlog validate <version>           # Also enforce topmost version matches <version>
flatlog validate --json              # Output results as JSON
flatlog validate --fix               # Reorder bullets by prefix group, then validate
flatlog get-version                  # Print the topmost released version
flatlog get-version --stable         # Same, but ignore prereleases
flatlog get-release-notes            # Print bullet items for the latest release
flatlog get-release-notes --stable   # Print bullet items for the latest stable release
flatlog get-release-notes <version>  # Print bullet items for a specific version
flatlog get-release-notes --unreleased  # Print bullet items of the unreleased block
flatlog --version, -v                # Print flatlog version
flatlog --help, -h                   # Show usage help
```

### Typical workflow

```bash
flatlog next                         # Start tracking the next version
flatlog bullet "Added: New feature"  # Add entries as you work
flatlog release 1.2.0                # Promote the unreleased block when ready
flatlog validate 1.2.0               # CI gate before publishing: fails on any unreleased block
```

Run `flatlog next` only after the release is tagged and published. An unreleased block, even an empty one, makes `validate <version>` fail.

By default all commands target `CHANGELOG.md`. Use `--file` / `-f` to target a different file.

`init` writes a `1.0.0` release dated today with `- Initial release`. For a project that has not shipped yet, `flatlog init --unreleased` writes only the title and an empty unreleased block; add bullets, then `flatlog release <version>` for the first release.

`release` warns, and still releases, when the release date is older than the topmost release's date.

### Bump keywords

`release major|minor|patch` bumps the topmost release by SemVer rules and keeps its `v` prefix: `1.2.3` → `1.3.0` with `minor`, `v1.2.3` → `v1.2.4` with `patch`. A prerelease only drops its suffix when the keyword's part is already bumped: `1.2.3-rc.1` → `1.2.3` with `patch`, `1.3.0` with `minor`, `2.0.0` with `major`, and `2.0.0-rc.1` → `2.0.0` with any keyword. Build metadata is dropped. Keywords need `versionScheme` `semver` and at least one release; otherwise give the version.

### Require a changelog entry in CI

`get-release-notes --unreleased` exits `1` when there is no unreleased block or it has no bullets, so it doubles as a pull request check:

```bash
flatlog get-release-notes --unreleased > /dev/null
```

Arguments that start with a dash need `--` before them.

## Exit codes

All commands exit `0` on success and `1` on failure.

| Command             | Exits `1` when                                                                                                                                                                                                                                                                                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init`              | `<version>` is invalid or combined with `--unreleased`, the target file already exists, its directory does not exist, `titlePattern` rules out every title `init` can write, or the file cannot be written                                                                                                                               |
| `bullet`            | the file is missing or fails validation, no bullet text is given, the text spans more than one line, or the text breaks a bullet rule (prefix, spacing, capitalization)                                                                                                                                                                  |
| `release`           | the file is missing or fails validation, `<version>` is invalid, already listed, or older than the current release, the unreleased block is missing or empty, a bump keyword is used with `versionScheme` `numeric` or no release, the topmost version cannot be bumped, or `--date` is invalid or used with a dateless `versionPattern` |
| `next`              | the file is missing or fails validation, or an unreleased block already exists                                                                                                                                                                                                                                                           |
| `validate`          | any validation error is found                                                                                                                                                                                                                                                                                                            |
| `get-version`       | the file fails validation, no released version exists, or no stable release exists with `--stable`                                                                                                                                                                                                                                       |
| `get-release-notes` | the file fails validation, the requested version (or any release) is not found, or with `--unreleased` the unreleased block is missing or empty                                                                                                                                                                                          |
| any                 | no command is given, the command or an option is unknown, a recognized option is not supported by the command, an unexpected argument is given, `--file`, `--config` or `--date` has no value or is given twice, or the `--config` file does not exist or is not valid JSON                                                              |

Output is colored only when both stdout and stderr are terminals, and never when `NO_COLOR` is set.

A changelog must be valid UTF-8. A file that is not fails `validate` with `Not valid UTF-8.`, and no other command reads or writes it. Write commands keep each existing line's ending (LF or CRLF) and give new lines CRLF if the file has any CRLF line, LF otherwise.

Warnings (line too long, a bullet repeated in one block, a date newer than a later version's when `versionPattern` has a date, an empty unreleased block) are printed by `validate` but never change the exit code, and never block other commands.

## JSON output

`flatlog validate --json` prints a machine-readable report to stdout.

```json
{
  "success": true,
  "errors": [],
  "warnings": [],
  "metadata": {
    "releasesChecked": 2,
    "topmostVersion": "1.0.4"
  }
}
```

Failures use the same shape with `success: false` and populated `errors`:

```json
{
  "success": false,
  "errors": [
    {
      "line": 7,
      "message": "Invalid prefix. Allowed: Added:, Changed:, Fixed:"
    }
  ],
  "warnings": [
    { "line": 12, "message": "Line too long (135 chars, max 120)." }
  ],
  "metadata": { "releasesChecked": 2, "topmostVersion": "1.0.4" }
}
```

Each entry in `errors` and `warnings` carries a `line` (1-based; `0` for file-level issues) and a `message`. When the target file does not exist, the JSON output contains only `success`, `errors`, and `warnings` — no `metadata`.

## Version format

Versions follow strict [SemVer 2.0.0](https://semver.org/): `X.Y.Z`, with an optional `v` prefix, an optional prerelease suffix (e.g. `v1.2.3-beta.1`), and optional build metadata (e.g. `1.2.3+build.1`). Invalid versions — leading zeros, `_`, or empty identifiers — are rejected.

Ordering is SemVer precedence: newest release first, and prerelease identifiers compared per spec (`1.0.0-beta.10` is newer than `1.0.0-beta.2`). A `v` prefix is ignored for comparison, so `v1.0.0` and `1.0.0` are the same release. `release` refuses a version older than the topmost release, so a prerelease cannot be added once its stable version is listed (`1.0.0-rc.1` after `1.0.0`). Output commands (`get-version`, `validate --json`) preserve the version exactly as written in the changelog, including build metadata.

By default `get-version` and `get-release-notes` select the **topmost** release — prereleases included, so you always get the release you just cut. Pass `--stable` to select the highest non-prerelease release instead (`get-version --stable` exits `1` if the changelog has only prereleases).

### Numeric versions

Set `versionScheme` to `"numeric"` for projects versioned with dotted numbers that are not SemVer, such as `29.0`, `1.7.2` or `2.0.5.3`:

```json
{
  "versionScheme": "numeric"
}
```

- A version is two or more dot-separated whole numbers. Leading zeros (`1.07`, `2026.09.01`), single numbers (`5`, `20260901`), tags (`1.0-beta1`), a `v` prefix, `+build` and `_` are rejected. An unpadded date such as `2026.9.1` is accepted.
- Versions compare segment by segment as integers (`29.0` is newer than `3.0`, `1.10` newer than `1.9`). When one version is a prefix of the other, the longer is newer: `1.0` and `1.0.0` are different releases, and `1.0.0` comes first.
- There are no prereleases, so `--stable` selects the topmost release.
- Every header in the file must follow the scheme. One old entry such as `1.0-beta1`, `1.08` or `5` anywhere in the changelog means the file cannot use it.
- Any value other than `"semver"` (default) or `"numeric"` is an error (exit `1`), not a warning.

## Configuration

Copy the shipped `.flatlogrc.json` example into your project root, then customize any defaults:

```json
{
  "$schema": "https://raw.githubusercontent.com/ernilambar/flatlog/main/flatlogrc.schema.json",
  "titlePattern": "^# .*Changelog$",
  "versionPattern": "## {{version}} - YYYY-MM-DD",
  "bulletSign": "- ",
  "allowedPrefixes": ["Added:", "Changed:", "Fixed:"],
  "initialReleaseText": "Initial release",
  "maxLineLength": 120,
  "enforcePrefixOrder": true,
  "enforceCapitalization": true,
  "versionScheme": "semver"
}
```

`$schema` is optional. It points editors at the shipped `flatlogrc.schema.json` for autocomplete and type checks, and flatlog ignores it.

Use `--config <file>` to load a different config file. A `--config` file that is missing or not valid JSON is an error (exit `1`); without `--config`, a missing `.flatlogrc.json` just means defaults and an invalid one is a warning.

`init` writes the title `# Changelog`. When `titlePattern` is plain text between `^` and `$`, such as `^# Release Notes$`, it writes that text instead. A pattern that is neither plain text nor a match for `# Changelog` makes `init` exit `1`; create the file by hand.

`versionPattern` must contain `{{version}}`. `YYYY-MM-DD` is optional: leave it out for dateless headers such as `## 1.2.0`. One changelog uses one header style, so dated and dateless headers cannot be mixed. A pattern with a partial date token, such as `YYYY-MM-D` or `yyyy-mm-dd`, or one that repeats `{{version}}` or `YYYY-MM-DD`, is an error (exit `1`) on every command.

> **Behavior change:** a `versionPattern` without `YYYY-MM-DD` used to be ignored with a warning, and the dated default was used. It now applies as written, so a dated changelog under such a config fails until the config or the headers are fixed.

`enforcePrefixOrder` (default `true`) makes `validate` require bullets within each block to be grouped in `allowedPrefixes` order (`Added:` → `Changed:` → `Fixed:` by default); `bullet` inserts each entry at the end of its group. When it is `false`, `bullet` adds each entry at the end of the unreleased block. Run `flatlog validate --fix` to reorder bullets automatically; other errors still need manual fixes.

`enforceCapitalization` (default `true`) makes `validate` and `bullet` reject a bullet whose first word after the prefix starts with a lowercase letter and has no capital (`- Fixed: crash on launch`, `- Fixed: v2 API`). Words with a capital anywhere pass (`iOS`, `macOS`, `jQuery`), as do words that start with a digit or symbol (`404`, `3rd-party`, `--dry-run`), non-Latin scripts and text in backticks. Write lowercase names in backticks (``- Fixed: `npm ci` fails``), or turn the rule off:

```json
{
  "enforceCapitalization": false
}
```

### Changelog section inside a larger file

`sectionEndPattern` (no default) scopes flatlog to one section of a larger file, such as the `== Changelog ==` section of a WordPress `readme.txt`. The section starts at the first line matching `titlePattern` and ends before the next line matching `sectionEndPattern`, or at the end of the file. Everything outside the section is ignored and written back byte for byte. Inside it, every rule above applies unchanged.

```json
{
  "titlePattern": "^== Changelog ==$",
  "versionPattern": "= {{version}} - YYYY-MM-DD =",
  "bulletSign": "* ",
  "sectionEndPattern": "^== .+ ==$"
}
```

```bash
flatlog validate --file readme.txt
flatlog bullet --file readme.txt "Added: Support PHP 8.4"
flatlog release --file readme.txt 1.3.0
```

For dateless headers such as `= 1.2.3 =`, use `"versionPattern": "= {{version}} ="`.

- One changelog uses one header style. A readme that mixes dated and dateless headers must be made consistent first. A version like `1.9.2.1` needs `"versionScheme": "numeric"`.
- The title and the end heading must not be indented.
- `init` does not add the section to an existing file. Add the title line (`== Changelog ==`) by hand, then use `bullet`.
- Only the title, release headers, bullets and blank lines belong inside the section. Move notes like `See changelog.txt for older versions.` out of it.
- Reported line numbers are lines of the whole file.
- An invalid `sectionEndPattern`, or an invalid `titlePattern` while `sectionEndPattern` is set, is an error (exit `1`), not a warning.
- To manage both a `CHANGELOG.md` and a `readme.txt` in one repo, keep the readme settings in a second file and pass it with `--config`: `flatlog validate --config readme.flatlogrc.json --file readme.txt`.

## Upgrading from 2.x

3.0.0 is stricter. A changelog that passed `validate` on 2.x can fail with no edit. Run `flatlog validate` after upgrading and fix what it reports:

| Now an error                                                             | Fix                                                                            |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| A release with no bullets                                                | Add entries or remove the header                                               |
| `- Initial release` in any release but the oldest                        | Replace it with prefixed bullets                                               |
| A tab or extra spaces after the prefix (`- Fixed:\tfoo`)                 | Use exactly one space                                                          |
| A lowercase first word (`- Fixed: crash on launch`)                      | Capitalize it, put names in backticks, or set `"enforceCapitalization": false` |
| An extra argument (`flatlog validate 1.0.0 extra`, unquoted bullet text) | Remove it; quote bullet text                                                   |
| `--stable` together with a version on `get-release-notes`                | Pass one or the other                                                          |
| `--file` with no value                                                   | Give the file name                                                             |

Commands that were lenient now refuse a changelog with validation errors: `bullet`, `release` and `next` won't write to it, and `get-version` and `get-release-notes` won't read from it. An empty unreleased block is now a warning on `validate`.

Other changes: `init` no longer writes an unreleased block and prints `Created CHANGELOG.md.`, so update scripts that parse its output. A `maxLineLength` that is not a positive whole number now falls back to the default with a warning.

## AI agents

Point your AI agent at [CHANGELOG_GUIDE.md](CHANGELOG_GUIDE.md) (also shipped in `node_modules/@nilambar/flatlog/`) before it writes changelog entries — it documents the format `flatlog validate` enforces, with a worked example and an error-to-fix table.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 [Nilambar Sharma](https://www.nilambar.net)
