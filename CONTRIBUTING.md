# Contributing

Bug reports and pull requests are welcome via the [issue tracker](https://github.com/ernilambar/flatlog/issues).

## Setup

Requires Node.js >= 22.

```bash
npm ci
```

There is no build step. The CLI entry point is `bin/flatlog.js` (CommonJS).

## Commands

```bash
npm run lint    # lint with eslint (neostandard)
npm run format  # auto-fix lint issues
npm test        # run tests with node --test
```

## Code style

- CommonJS only: `require()` / `module.exports`.
- Standard JS style: 2-space indent, no semicolons, single quotes, no trailing commas.
- Keep CLI argument parsing in `bin/flatlog.js`.
- Validation rules go in `auditLines()`, so every command picks them up.

## Changelog

Add an entry to `CHANGELOG.md` under the unreleased block for any user-facing change. Follow [CHANGELOG_GUIDE.md](CHANGELOG_GUIDE.md); CI runs `flatlog validate` on it.

```bash
node bin/flatlog.js bullet "Fixed: Short description"
```

## Pull requests

`npm run lint` and `npm test` must both pass. Add tests in `test/` for new behavior.
