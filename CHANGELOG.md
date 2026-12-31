# Changelog

## 3.4.0 - 2027-01-01

- Changed: `init` writes a blank line between the release header and its first bullet
- Changed: `bullet` follows the blank-line style of the changelog, and writes a blank line when it has no bullets
- Fixed: `bullet` no longer splits the list when a blank line follows the unreleased header

## 3.3.0 - 2026-12-31

- Added: `init` accepts a version to start from instead of `1.0.0`
- Added: `validate` and `bullet` warn about a bullet repeated in one block
- Added: `init --unreleased` starts with an empty unreleased block and no release
- Changed: `bullet` warns about a line over `maxLineLength`
- Changed: `bullet` appends instead of prepending when `enforcePrefixOrder` is `false`
- Changed: `init` writes the title from a plain-text `titlePattern` instead of failing

## 3.2.0 - 2026-12-17

- Added: `release` accepts `major`, `minor` and `patch` to bump the topmost version
- Added: `get-release-notes --unreleased` prints pending entries and fails when there are none
- Added: `--config` option to load a config file other than `.flatlogrc.json`
- Added: JSON Schema for `.flatlogrc.json`
- Changed: Output is colored only in a terminal and never when `NO_COLOR` is set

## 3.1.0 - 2026-12-12

- Added: `sectionEndPattern` config key to manage a changelog section inside a file like WordPress `readme.txt`
- Added: `versionScheme` config key; `numeric` accepts dotted versions like `29.0` and `2.0.5.3`
- Added: Optional date in version headers when `versionPattern` omits `YYYY-MM-DD`
- Changed: A `versionPattern` with a partial date token is a config error
- Changed: A `versionPattern` without `YYYY-MM-DD` now applies instead of falling back to the default
- Fixed: Write commands keep mixed line endings instead of converting every line to CRLF
- Fixed: A file that is not valid UTF-8 is rejected instead of being corrupted on write

## 3.0.0 - 2026-12-11

- Added: `validate` warns about an empty unreleased block
- Changed: `validate` reports a release with no bullets as an error
- Changed: `get-version` and `get-release-notes` refuse a changelog that fails validation
- Changed: Bullet text must not start with a lowercase word (disable with `enforceCapitalization: false`)
- Changed: `- Initial release` is accepted only in the oldest release
- Changed: Bullets require exactly one space after the prefix
- Changed: `init` prints `Created CHANGELOG.md.`
- Changed: `init` no longer adds an empty unreleased block
- Changed: Unexpected arguments exit with an error
- Changed: `get-release-notes` rejects `--stable` together with a version
- Fixed: `bullet` rejects text that contains a line break
- Fixed: `bullet`, `release` and `next` refuse to modify a changelog that fails validation
- Fixed: `maxLineLength` accepts only positive whole numbers
- Fixed: `--file` without a value exits with an error instead of using `CHANGELOG.md`
- Fixed: `--dry-run` prints a large changelog in full when piped
- Fixed: `bullet` and `next` keep a blank line before the next release header
- Fixed: `validate v1.0.0` prints `checked v1.0.0` instead of `checked vv1.0.0`
- Fixed: `release` rejects a version with surrounding whitespace instead of writing an invalid header

## 2.1.0 - 2026-12-05

- Changed: `validate` requires a title, rejects empty files, and fails `validate <version>` with no releases
- Fixed: `validate --fix` no longer moves bullets across release blocks
- Fixed: `release` refuses an empty or misplaced unreleased block
- Fixed: Write commands preserve CRLF line endings
- Fixed: Impossible dates such as `2024-02-30` are rejected

## 2.0.1 - 2026-10-16

- Added: `enforcePrefixOrder` option to require grouped bullet order
- Added: `validate --fix` to reorder bullets automatically
- Changed: `bullet` inserts each entry at the end of its prefix group

## 2.0.0 - 2026-09-12

- Added: `--stable` flag for `get-version` and `get-release-notes`
- Changed: Version validation now follows SemVer 2.0.0 strictly
- Changed: Invalid versions are now rejected
- Changed: `release` rejects a version older than the current release
- Changed: Running `flatlog` with no command now exits with an error instead of implicitly validating
- Fixed: `v`-prefixed and unprefixed versions are treated as the same release

## 1.0.4 - 2026-08-02

- Fixed: Version/date swap when `versionPattern` places the date before `{{version}}`

## 1.0.3 - 2026-08-02

- Added: `--help`/`-h` and `--version`/`-v` short aliases
- Added: Error when target changelog path exists but is not a file
- Added: `CHANGELOG_GUIDE.md` reference for AI agents writing changelog entries
- Changed: `validate` accepts a positional `<version>`
- Changed: Unknown CLI flags now exit with an error

## 1.0.2 - 2026-07-13

- Added: Accept `v` prefix and prerelease suffix in version headers
- Added: Support `--dry-run` for `next` command

## 1.0.1 - 2026-06-10

- Added: `next command` to open a new unreleased
- Fixed: Simplified error and warning messages

## 1.0.0 - 2026-06-10

- Initial release
