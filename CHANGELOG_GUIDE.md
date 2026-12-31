# Changelog Guide (for AI agents)

This project's `CHANGELOG.md` is checked by [flatlog](https://github.com/ernilambar/flatlog) — `flatlog validate` (often run in CI or a pre-commit hook). Follow this guide before adding or editing entries so validation passes on the first try.

`flatlog bullet`, `release` and `next` refuse to change a file that fails validation. If one of them fails, run `flatlog validate` and fix the errors it lists before retrying.

Dates in version headers and the `Invalid date` error apply only when `versionPattern` includes `YYYY-MM-DD`. The rest of this guide describes the default dated pattern.

## 0. Check for project overrides first

If a `.flatlogrc.json` exists in the repo root, its values override the defaults below — read it first and follow it instead. Only fall back to the defaults in this guide if no `.flatlogrc.json` is present.

## 1. Default rules

| Rule | Default |
|---|---|
| Title line (must appear exactly once, at the top) | matches `^# .*Changelog$`, e.g. `# Changelog` |
| Version header format | `## X.Y.Z - YYYY-MM-DD` (strict SemVer 2.0.0; optional `v` prefix, prerelease, build metadata). With `versionScheme: "numeric"`: two or more dot-separated numbers without leading zeros, e.g. `2.0.5.3` |
| Version order | newest first by SemVer precedence (numeric: segment by segment, `1.0.0` newer than `1.0`), no duplicates |
| Unreleased block (if any) | must be the topmost block, using literal placeholder `## X.X.X - YYYY-MM-DD` |
| Bullet prefix | line starts with `- ` followed by one of `Added:`, `Changed:`, `Fixed:`, then exactly one space |
| Bullet text | first word after the prefix must not start with a lowercase letter unless it has a capital: `Crash`, `iOS`, `3rd-party` and `` `npm` `` pass, `crash`, `npm` and `v2` fail (disable with `enforceCapitalization: false`) |
| Bullet order | within a block, group bullets in `allowedPrefixes` order: `Added:` → `Changed:` → `Fixed:` (disable with `enforcePrefixOrder: false`) |
| Initial release | only the oldest (bottom) release may use the line `- Initial release` |
| Release entries | every release needs at least one bullet; an empty unreleased block is a warning |
| Bullets | flat — never indented, never nested |
| Version headers | flat — never indented |
| Blank line after a header | optional — both styles pass; match the blocks already in the file |
| Line length | ≤ 120 characters (warning, not a hard error) |
| Duplicate bullets | a bullet repeated within one block is a warning; the same bullet in different blocks is fine |
| Extra content | anything that isn't the title, a version header, the placeholder, or a bullet fails validation |

## 2. Valid example (default config)

Published state, no unreleased work pending:

```md
# Changelog

## 1.1.0 - 2026-02-10

- Added: Support for custom output directory
- Fixed: Crash when config file is missing

## 1.0.0 - 2026-01-05

- Initial release
```

With an active unreleased block (topmost, literal placeholder text — not a real date):

```md
# Changelog

## X.X.X - YYYY-MM-DD

- Added: `--dry-run` flag to preview changes

## 1.1.0 - 2026-02-10

- Added: Support for custom output directory
- Fixed: Crash when config file is missing

## 1.0.0 - 2026-01-05

- Initial release
```

## 3. Common validation errors and fixes

| Error message | Fix |
|---|---|
| `File must start with a valid title.` | First non-blank line must match the title pattern. |
| `Not valid UTF-8.` | Re-save the file as UTF-8 (e.g. convert from Latin-1). |
| `Title not found.` | The file is empty, or (with `sectionEndPattern`) no line matches `titlePattern`. Add the title. |
| `Invalid version header. Expected "..."` | A line starts like a version header but does not match `versionPattern`. Fix the version (strict SemVer, or numeric with `versionScheme: "numeric"`) and the `YYYY-MM-DD` date. |
| `Bullet text is empty.` | A bullet has a prefix but no text after it, e.g. `- Fixed:`. Add the text or remove the line. |
| `Duplicate title found.` | Only one title line allowed. |
| `Unreleased block must be at the top of the changelog.` | Move the `## X.X.X - YYYY-MM-DD` block above all versioned headers. |
| `Invalid date: ...` | Use a real, parseable `YYYY-MM-DD` date in version headers. |
| `Version X is listed more than once.` | Remove or merge the duplicate version header. |
| `Release X has no entries.` | Every release needs at least one bullet. Add entries or remove the empty header. |
| `Version X is out of order (should come before Y).` | Sort version headers newest to oldest. |
| `Bullet found before any version header.` | Bullets must sit under a version header (or the unreleased placeholder), never above it. |
| `Use exactly one space after the prefix.` | Replace the tab or extra spaces after the prefix with a single space. |
| `Invalid prefix. Allowed: ...` | Start the bullet with one of the allowed prefixes, or use the exact initial-release text for the first release. |
| `"Initial release" is allowed only in the oldest release.` | Use the initial-release line only in the bottom release. Give newer releases normal prefixed bullets. |
| `Bullet text must not start with a lowercase word.` | Capitalize the first word after the prefix, or wrap a lowercase name in backticks (`` `npm` ``). |
| `Bullet "X" is out of order.` | Run `flatlog validate --fix`, or move the bullet into its prefix group so each block reads `Added:` → `Changed:` → `Fixed:`. |
| `Indented bullets are not allowed. Use flat lists only.` | Remove leading whitespace/tabs before `- `. |
| `Indented version headers are not allowed. Use flat headers only.` | Remove leading whitespace before `##`. |
| `Unexpected content.` | Delete stray lines — only the title, version headers, the placeholder, and bullets are allowed. |
| `Unreleased block is empty.` | Add bullets to the `## X.X.X - YYYY-MM-DD` block or remove it (warning only; `validate <version>` fails on any unreleased block). |
| `Unreleased block found. Run "flatlog release <version>" before publishing.` | `validate <version>` was run while the unreleased block is still on top. Release it first. |
| `Version mismatch: expected X but changelog has Y.` | The topmost release is not the version passed to `validate <version>`. Fix the header or the argument. |
| `Line too long (N chars, max 120).` | Shorten the bullet text (warning only, won't fail validation on its own). |
| `Duplicate bullet.` | Remove the repeated bullet from the block (warning only, won't fail validation on its own). |

## 4. Pre-flight checklist

Before running `flatlog validate`:

- [ ] Checked for `.flatlogrc.json` and used its config, if present
- [ ] Title line present once, at the top
- [ ] Unreleased block (if any) is topmost
- [ ] Version headers are newest-first, unique, with valid dates
- [ ] Every bullet starts with `- ` + an allowed prefix + exactly one space (or is the initial-release line)
- [ ] The first word after the prefix does not start with a lowercase letter, unless it has a capital (put lowercase names in backticks)
- [ ] Every release has at least one bullet
- [ ] `- Initial release` appears only in the oldest release
- [ ] Bullets within each block are grouped `Added:` → `Changed:` → `Fixed:`
- [ ] No indented bullets or version headers, no stray lines
