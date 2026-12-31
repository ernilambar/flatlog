#!/usr/bin/env node

/**
 * flatlog - The Customizable, Flat Changelog Utility Belt
 * Commands:
 * - init [<version>|--unreleased]            : Generates CHANGELOG.md.
 * - bullet "<Prefix: text>"                  : Inserts a bullet item, creating an unreleased block if needed.
 * - release <version|major|minor|patch> [--date <YYYY-MM-DD>] : Promotes the unreleased placeholder to a versioned release header.
 * - next                                     : Adds a fresh unreleased block after a release.
 * - validate [<version>] [--json] [--quiet] [--fix] : Audits structural integrity, layout conventions, and rules.
 * - get-version                              : Prints the topmost release version (--stable skips prereleases).
 * - get-release-notes [<version>|--unreleased] : Isolates markdown bullet content for a release.
 * Every command accepts --file <file> and --config <file>.
 */

const fs = require('fs')
const path = require('path')
const { isUtf8 } = require('buffer')
const minimist = require('minimist')
const semver = require('semver')

// 1. Core Default Configuration Matrix
const defaultConfig = {
  titlePattern: '^# .*Changelog$',
  versionPattern: '## {{version}} - YYYY-MM-DD',
  bulletSign: '- ',
  allowedPrefixes: ['Added:', 'Changed:', 'Fixed:'],
  initialReleaseText: 'Initial release',
  maxLineLength: 120,
  enforcePrefixOrder: true,
  enforceCapitalization: true,
  versionScheme: 'semver'
}

// 2. Load Configuration Overrides if Present
const configSchema = {
  titlePattern: 'string',
  versionPattern: 'string',
  bulletSign: 'string',
  allowedPrefixes: 'array',
  initialReleaseText: 'string',
  maxLineLength: 'number',
  enforcePrefixOrder: 'boolean',
  enforceCapitalization: 'boolean',
  sectionEndPattern: 'string',
  versionScheme: 'string'
}

// Piped stdout is asynchronous on some platforms, so process.exit() can cut off large output.
// Make it blocking so every write is flushed before the process exits.
if (process.stdout._handle && typeof process.stdout._handle.setBlocking === 'function') {
  process.stdout._handle.setBlocking(true)
}

// Color only when both streams are terminals, and never when NO_COLOR is set (https://no-color.org).
const useColor = !process.env.NO_COLOR && process.stdout.isTTY && process.stderr.isTTY
const RED = useColor ? '\x1b[31m' : ''
const GREEN = useColor ? '\x1b[32m' : ''
const YELLOW = useColor ? '\x1b[33m' : ''
const RESET = useColor ? '\x1b[0m' : ''

const isValidRegex = (value) => {
  if (typeof value !== 'string' || value.length === 0) return false
  try {
    RegExp(value)
    return true
  } catch (e) {
    return false
  }
}

// 3. Process CLI Parameters (parsed before config so --config can pick the file)
const stringFlags = ['file', 'config', 'date']
const argv = minimist(process.argv.slice(2), {
  boolean: ['json', 'quiet', 'dry-run', 'help', 'version', 'stable', 'fix', 'unreleased'],
  string: stringFlags,
  alias: { f: 'file', h: 'help', v: 'version' }
})

let config = { ...defaultConfig }
// Reported after --help and --version are handled, so a broken config never blocks them.
let configError = null
const hasConfigFlag = typeof argv.config === 'string' && argv.config !== ''
const configName = hasConfigFlag ? argv.config : '.flatlogrc.json'
const configPath = path.resolve(process.cwd(), configName)
if (hasConfigFlag && !fs.existsSync(configPath)) {
  configError = `Config file "${configName}" not found.`
} else if (fs.existsSync(configPath)) {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    const validated = {}
    let titlePatternRejected = null
    for (const [key, value] of Object.entries(raw)) {
      // Editor hint for flatlogrc.schema.json; not a setting.
      if (key === '$schema') continue
      // No fallback: the fallback is unscoped mode, and --fix writes before validation.
      if (key === 'sectionEndPattern' && !isValidRegex(value)) {
        configError = 'Config "sectionEndPattern" must be a valid regular expression.'
        break
      }
      // No fallback: a typo falling back to semver would report every numeric header as invalid.
      if (key === 'versionScheme' && !['semver', 'numeric'].includes(value)) {
        configError = 'Config "versionScheme" must be "semver" or "numeric".'
        break
      }
      // No fallback: a mistyped date token would be treated as dateless and written as literal text.
      if (key === 'versionPattern' && typeof value === 'string' && /[ymd]{2,4}[-/.][ymd]{1,4}/i.test(value) && !value.includes('YYYY-MM-DD')) {
        configError = 'Config "versionPattern" must contain "YYYY-MM-DD" or no date.'
        break
      }
      // No fallback: only the first of each token is filled in, so the rest would be written as literal text.
      if (key === 'versionPattern' && typeof value === 'string' && ['{{version}}', 'YYYY-MM-DD'].some(token => value.split(token).length > 2)) {
        configError = 'Config "versionPattern" must contain "{{version}}" and "YYYY-MM-DD" only once.'
        break
      }
      if (!(key in configSchema)) {
        console.warn(`${YELLOW}Warning: Unknown config key "${key}". Ignored.${RESET}`)
        continue
      }
      const expected = configSchema[key]
      const actual = Array.isArray(value) ? 'array' : typeof value
      if (actual !== expected) {
        const message = `Warning: Config "${key}" expects ${expected}, got ${actual}. Using default.`
        if (key === 'titlePattern') titlePatternRejected = message
        else console.warn(`${YELLOW}${message}${RESET}`)
        continue
      }
      if (key === 'allowedPrefixes' && value.length === 0) {
        console.warn(`${YELLOW}Warning: Config "allowedPrefixes" cannot be empty. Using default.${RESET}`)
        continue
      }
      if (key === 'allowedPrefixes' && !value.every(v => typeof v === 'string' && v.length > 0)) {
        console.warn(`${YELLOW}Warning: Config "allowedPrefixes" must contain only non-empty strings. Using default.${RESET}`)
        continue
      }
      if (['bulletSign', 'titlePattern', 'versionPattern', 'initialReleaseText'].includes(key) && value.length === 0) {
        const message = `Warning: Config "${key}" cannot be empty. Using default.`
        if (key === 'titlePattern') titlePatternRejected = message
        else console.warn(`${YELLOW}${message}${RESET}`)
        continue
      }
      if (key === 'maxLineLength' && (!Number.isInteger(value) || value <= 0)) {
        console.warn(`${YELLOW}Warning: Config "maxLineLength" must be a positive whole number. Using default.${RESET}`)
        continue
      }
      if (key === 'versionPattern' && !value.includes('{{version}}')) {
        console.warn(`${YELLOW}Warning: Config "versionPattern" must contain "{{version}}". Using default.${RESET}`)
        continue
      }
      if (key === 'titlePattern' && !isValidRegex(value)) {
        titlePatternRejected = 'Warning: Config "titlePattern" is not a valid regular expression. Using default.'
        continue
      }
      validated[key] = value
    }
    // In section mode the default title could match a heading elsewhere and scope the wrong lines.
    if (!configError && titlePatternRejected && validated.sectionEndPattern) {
      configError = 'Config "titlePattern" must be a valid regular expression.'
    }
    if (!configError && titlePatternRejected) console.warn(`${YELLOW}${titlePatternRejected}${RESET}`)
    config = { ...defaultConfig, ...validated }
  } catch (e) {
    // No fallback for a file the user asked for: defaults would check the target against the wrong rules.
    if (hasConfigFlag) configError = `Config file "${configName}" is invalid.`
    else console.warn(`${YELLOW}Warning: ${configName} is invalid. Using defaults.${RESET}`)
  }
}

const knownFlags = new Set(['_', 'json', 'quiet', 'dry-run', 'help', 'version', 'stable', 'fix', 'unreleased', ...stringFlags, 'f', 'h', 'v'])
const unknownFlag = Object.keys(argv).find(key => !knownFlags.has(key))
if (unknownFlag) {
  console.error(`${RED}Error: Unknown option "--${unknownFlag}". Run "flatlog --help" for usage.${RESET}`)
  process.exit(1)
}

for (const flag of stringFlags) {
  if (Array.isArray(argv[flag])) {
    console.error(`${RED}Error: Option "--${flag}" given more than once.${RESET}`)
    process.exit(1)
  }

  if (argv[flag] === '') {
    console.error(`${RED}Error: Option "--${flag}" requires a value.${RESET}`)
    process.exit(1)
  }
}

// Derive positional args from raw argv so numeric-looking values are not coerced by minimist
const positionals = []
const rawArgs = process.argv.slice(2)
for (let i = 0; i < rawArgs.length; i++) {
  const arg = rawArgs[i]
  if (arg === '--') {
    positionals.push(...rawArgs.slice(i + 1))
    break
  }
  if (arg === '--file' || arg === '-f' || arg === '--config' || arg === '--date') {
    i++
    continue
  }
  if (arg.startsWith('-')) continue
  positionals.push(arg)
}

const positionalArgs = positionals
const command = positionalArgs[0]

const isJsonMode = argv.json
const isQuiet = argv.quiet
const isDryRun = argv['dry-run']

if (argv.version) {
  const pkg = require('../package.json')
  console.log(pkg.version)
  process.exit(0)
}

if (argv.help || command === 'help') {
  console.log(`
Usage: flatlog <command> [options]

Commands:
  init [<version>]       Create a new changelog starting at <version>
                          (default: 1.0.0)
  init --unreleased      Create a new changelog with an empty unreleased block
                          and no release
  bullet "<Prefix: text>" Insert a bullet item (e.g. "Fixed: Typo"). Use -- before
                          text that starts with a dash
  release <version>      Promote placeholder to a versioned release header
  release major|minor|patch
                          Same, bumping the topmost version (semver only)
  next                   Add a new unreleased block (use this after a release)
  validate [<version>]   Validate changelog structure. If <version> is given,
                          also enforce the topmost version matches it
  get-version            Print the topmost released version
  get-release-notes      Print bullet notes for the latest release
  get-release-notes <v>  Print bullet notes for a specific version
  get-release-notes --unreleased
                          Print bullet notes of the unreleased block

Options:
  --file, -f <file>      Target changelog file (default: CHANGELOG.md)
  --config <file>        Config file (default: .flatlogrc.json)
  --json                 Output results as JSON (validate only)
  --quiet                Suppress output on success (validate only)
  --fix                  Reorder bullets by prefix group before validating (validate only)
  --dry-run              Preview changes without writing (bullet, release, next)
  --date <YYYY-MM-DD>    Release date instead of today (release only)
  --stable               With get-version/get-release-notes, ignore prereleases
  --unreleased           With get-release-notes, print notes of the unreleased
                          block; exits 1 if missing or empty. With init, start
                          with an empty unreleased block
  --version, -v          Print flatlog version
  --help, -h             Show this help message
`.trim())
  process.exit(0)
}

if (configError) {
  console.error(`${RED}Error: ${configError}${RESET}`)
  process.exit(1)
}

// --- INTELLIGENT COMPILER ENGINE FOR VERSION PLACEHOLDERS ---
const now = new Date()
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
const escapeRegex = (str) => str.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')
const isValidDate = (str) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str)
  if (!match) return false
  const [, y, m, d] = match.map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}
const detectEol = (text) => text.includes('\r\n') ? '\r\n' : '\n'
const joinRaw = (lines, eols) => lines.map((line, i) => line + (eols[i] ?? '')).join('')
// Rebuilds the whole file: the untouched text around the section plus the (possibly edited) section.
const joinLines = (lines, eols) => sectionHead + joinRaw(lines, eols) + sectionTail

// Strict SemVer 2.0.0 token (optional leading "v") used to match version headers.
// Every inner group is non-capturing so header capture-group indices stay stable.
const semverNumericId = '0|[1-9]\\d*'
const semverPrereleaseId = '(?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*)'
const semverBuildId = '[0-9a-zA-Z-]+'
const semverVersionPart = `v?(?:${semverNumericId})\\.(?:${semverNumericId})\\.(?:${semverNumericId})(?:-(?:${semverPrereleaseId})(?:\\.(?:${semverPrereleaseId}))*)?(?:\\+(?:${semverBuildId})(?:\\.(?:${semverBuildId}))*)?`

// Two or more dot-separated integers without leading zeros, e.g. 29.0 or 2.0.5.3.
const numericVersionPart = `(?:${semverNumericId})(?:\\.(?:${semverNumericId}))+`
const numericVersionRegex = new RegExp(`^${numericVersionPart}$`)

// No leading zeros, so a longer digit string is larger and equal lengths compare as strings.
const compareNumericSegment = (a, b) => {
  if (a.length !== b.length) return a.length < b.length ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

// All version-specific logic, selected by config.versionScheme.
const versionSchemes = {
  semver: {
    pattern: semverVersionPart,
    // semver.valid() trims input, so reject surrounding whitespace explicitly.
    isValid: (value) => value === value.trim() && semver.valid(value) !== null,
    compare: (a, b) => semver.compare(a, b),
    isPrerelease: (value) => semver.prerelease(value) !== null,
    // Canonical identity (drops "v" prefix and build metadata); the raw text when unparseable.
    key: (value) => semver.valid(value) || value,
    format: 'X.Y.Z (optionally prefixed with "v" or suffixed with prerelease, e.g. v1.2.3-beta.1)'
  },
  numeric: {
    pattern: numericVersionPart,
    isValid: (value) => numericVersionRegex.test(value),
    compare: (a, b) => {
      const as = a.split('.')
      const bs = b.split('.')
      for (let i = 0; i < Math.min(as.length, bs.length); i++) {
        const result = compareNumericSegment(as[i], bs[i])
        if (result !== 0) return result
      }
      // One is a prefix of the other: the longer is newer (1.0 < 1.0.0).
      return Math.sign(as.length - bs.length)
    },
    isPrerelease: () => false,
    // No leading zeros, so equal versions are written identically.
    key: (value) => value,
    format: 'two or more dot-separated numbers without leading zeros, e.g. 2.0.5.3'
  }
}
const scheme = versionSchemes[config.versionScheme]
const versionPart = scheme.pattern
const invalidVersionMessage = (value) => `Invalid version "${value}". Expected format: ${scheme.format}`

// Same release. Versions the scheme cannot parse are the same only when written identically.
const sameVersion = (a, b) => scheme.isValid(a) && scheme.isValid(b) ? scheme.compare(a, b) === 0 : a === b

// 0 when either side is missing or invalid, so an unparseable header never throws.
const compareVersions = (a, b) => {
  if (!a || !b || !scheme.isValid(a) || !scheme.isValid(b)) return 0
  return scheme.compare(a, b)
}

const universalToken = 'X.X.X'

// Generate the literal placeholder line (keeps YYYY-MM-DD untouched as structural text)
const livePlaceholderText = config.versionPattern.replace('{{version}}', universalToken)

const assembledInitialRelease = `${config.bulletSign}${config.initialReleaseText}`

// Compile high-fidelity regular expressions for tracking/validation loops
const escapedPattern = escapeRegex(config.versionPattern)
const compiledVersionRegex = new RegExp(`^${escapedPattern.replace('YYYY\\-MM\\-DD', '(\\d{4}-\\d{2}-\\d{2})').replace('\\{\\{version\\}\\}', `(${versionPart})`)}$`)
const hasDate = config.versionPattern.includes('YYYY-MM-DD')
const versionIsFirst = !hasDate || config.versionPattern.indexOf('{{version}}') < config.versionPattern.indexOf('YYYY-MM-DD')
const versionGroup = versionIsFirst ? 1 : 2
const dateGroup = versionIsFirst ? 2 : 1
const compiledPlaceholderRegex = new RegExp(`^${escapedPattern.replace('\\{\\{version\\}\\}', escapeRegex(universalToken))}$`)
const versionTokenIndex = Math.min(
  ...['{{version}}', 'YYYY-MM-DD'].map(token => config.versionPattern.indexOf(token)).filter(idx => idx !== -1)
)
const headerPrefix = versionTokenIndex === Infinity ? '' : config.versionPattern.slice(0, versionTokenIndex)
const INVALID_HEADER = 'invalid-header'

const titleRegex = new RegExp(config.titlePattern)
const sectionEndRegex = config.sectionEndPattern ? new RegExp(config.sectionEndPattern) : null
const prefixEscaped = config.allowedPrefixes.map(escapeRegex).join('|')
const bulletEscaped = escapeRegex(config.bulletSign)
const validationRegex = new RegExp(`^${bulletEscaped}(${prefixEscaped}) (?=\\S).*$`)

// Explain why a bullet line failed validationRegex.
const bulletErrorMessage = (line) => {
  if (config.allowedPrefixes.some(p => line === config.bulletSign + p)) return 'Bullet text is empty.'
  if (config.allowedPrefixes.some(p => line.startsWith(config.bulletSign + p) && /\s/.test(line[config.bulletSign.length + p.length]))) return 'Use exactly one space after the prefix.'
  return `Invalid prefix. Allowed: ${config.allowedPrefixes.join(', ')}`
}
const capitalizationMessage = 'Bullet text must not start with a lowercase word.'
const duplicateBulletMessage = 'Duplicate bullet.'
const lineTooLongMessage = (line) => `Line too long (${line.length} chars, max ${config.maxLineLength}).`

// A bullet fails only when the first word after the prefix starts with a lowercase letter and has no uppercase one.
// Words that start with a backtick, digit, symbol or caseless script pass.
const isLowercaseStart = (line, prefix) => {
  const firstWord = line.slice(config.bulletSign.length + prefix.length).trimStart().split(/\s/)[0]
  return /^\p{Ll}/u.test(firstWord) && !/\p{Lu}/u.test(firstWord)
}

const knownCommands = ['init', 'bullet', 'release', 'next', 'validate', 'get-version', 'get-release-notes']
if (command && !knownCommands.includes(command)) {
  console.error(`${RED}Error: Unknown command "${command}". Run "flatlog --help" for usage.${RESET}`)
  process.exit(1)
}

if (!command) {
  console.error(`${RED}Error: No command given. Run "flatlog --help" for usage.${RESET}`)
  process.exit(1)
}

// Reject positional arguments beyond what the command takes
const maxArgs = { init: 1, bullet: 1, release: 1, next: 0, validate: 1, 'get-version': 0, 'get-release-notes': 1 }
if (positionalArgs.length - 1 > maxArgs[command]) {
  console.error(`${RED}Error: Unexpected argument "${positionalArgs[maxArgs[command] + 1]}". Run "flatlog --help" for usage.${RESET}`)
  process.exit(1)
}

for (const flag of ['stable', 'unreleased']) {
  const takesFlag = command === 'get-release-notes' || (command === 'init' && flag === 'unreleased')
  if (takesFlag && argv[flag] && positionalArgs.length > 1) {
    console.error(`${RED}Error: Option "--${flag}" cannot be combined with a version.${RESET}`)
    process.exit(1)
  }
}

// Reject options that are valid but do not apply to the invoked command
const flagScope = {
  json: ['validate'],
  quiet: ['validate'],
  fix: ['validate'],
  'dry-run': ['bullet', 'release', 'next'],
  date: ['release'],
  stable: ['get-version', 'get-release-notes'],
  unreleased: ['get-release-notes', 'init']
}
for (const [flag, commands] of Object.entries(flagScope)) {
  if (argv[flag] !== undefined && argv[flag] !== false && !commands.includes(command)) {
    console.error(`${RED}Error: Option "--${flag}" is not supported by the "${command}" command.${RESET}`)
    process.exit(1)
  }
}

if (argv.stable && argv.unreleased) {
  console.error(`${RED}Error: Option "--stable" cannot be combined with "--unreleased".${RESET}`)
  process.exit(1)
}

// --- COMMAND: INIT ---
if (command === 'init') {
  const initialVersion = positionalArgs[1] ?? '1.0.0'
  if (!scheme.isValid(initialVersion)) {
    console.error(`${RED}Error: ${invalidVersionMessage(initialVersion)}${RESET}`)
    process.exit(1)
  }

  const targetFile = argv.file || 'CHANGELOG.md'
  const destinationPath = path.resolve(process.cwd(), targetFile)

  if (fs.existsSync(destinationPath)) {
    console.error(`${RED}Error: A file named "${targetFile}" already exists.${RESET}`)
    process.exit(1)
  }

  if (!fs.existsSync(path.dirname(destinationPath))) {
    console.error(`${RED}Error: Directory "${path.dirname(targetFile)}" does not exist.${RESET}`)
    process.exit(1)
  }

  // A titlePattern that is plain text between ^ and $ is the title itself.
  const literalTitle = /^\^(.+)\$$/.exec(config.titlePattern)?.[1]
  const isPlainTitle = literalTitle && literalTitle === literalTitle.trim() && !/[\\^$.*+?()[\]{}|]/.test(literalTitle)
  const initTitle = isPlainTitle ? literalTitle : '# Changelog'

  if (!titleRegex.test(initTitle)) {
    console.error(`${RED}Error: "titlePattern" does not match the default title "# Changelog". Create the file manually.${RESET}`)
    process.exit(1)
  }

  const liveInitialReleaseHeader = config.versionPattern
    .replace('{{version}}', initialVersion)
    .replace('YYYY-MM-DD', today)

  const firstBlock = argv.unreleased
    ? livePlaceholderText
    : `${liveInitialReleaseHeader}\n\n${assembledInitialRelease}`

  const boilerplate = `${initTitle}

${firstBlock}
`

  try {
    fs.writeFileSync(destinationPath, boilerplate, 'utf8')
    console.log(`${GREEN}✔${RESET} Created ${targetFile}.`)
    process.exit(0)
  } catch (error) {
    console.error(`${RED}Error: Failed to write file. ${error.message}${RESET}`)
    process.exit(1)
  }
}

// --- RESOLVE TARGET FILE FOR REMAINING ENGINE ACTIONS ---
const isExplicitCmd = ['validate', 'bullet', 'release', 'get-version', 'get-release-notes'].includes(command)
if (isExplicitCmd) {
  positionalArgs.shift()
}

const targetFile = argv.file || 'CHANGELOG.md'
const filePath = path.resolve(process.cwd(), targetFile)

if (fs.existsSync(filePath) && !fs.statSync(filePath).isFile()) {
  console.error(`${RED}Error: "${targetFile}" is not a file.${RESET}`)
  process.exit(1)
}

// Set by readTarget(); auditLines() reports it so no command writes a file it cannot read losslessly.
let invalidUtf8 = false
// Set by readTarget() when sectionEndPattern is set: the section's first line index, the untouched
// text before and after it, and the absolute line of every title after the section.
let sectionStart = 0
let sectionHead = ''
let sectionTail = ''
let tailTitleLines = []

// Returns lines without terminators, plus each terminator as read (eols[k] follows lines[k]).
// With sectionEndPattern set, returns only the section's lines.
function readTarget () {
  const buffer = fs.readFileSync(filePath)
  invalidUtf8 = !isUtf8(buffer)
  const content = buffer.toString('utf8')
  const parts = content.split(/(\r?\n)/)
  const lines = parts.filter((_, i) => i % 2 === 0)
  const eols = parts.filter((_, i) => i % 2 === 1)
  if (!sectionEndRegex) return { lines, eols, eol: detectEol(content) }

  // Headings are matched unindented, so an indented sample of one outside the section is not mistaken for it.
  let start = lines.findIndex(line => titleRegex.test(line.trimEnd()))
  if (start === -1) start = lines.length
  let end = lines.findIndex((line, i) => i > start && sectionEndRegex.test(line.trimEnd()))
  if (end === -1) end = lines.length
  // The terminator before lines[end] belongs to the tail, so the section never ends with one.
  const sectionEolEnd = end === lines.length ? eols.length : end - 1

  sectionStart = start
  sectionHead = joinRaw(lines.slice(0, start), eols.slice(0, start))
  sectionTail = end === lines.length ? '' : eols[end - 1] + joinRaw(lines.slice(end), eols.slice(end))
  tailTitleLines = []
  for (let i = end; i < lines.length; i++) {
    if (titleRegex.test(lines[i].trimEnd())) tailTitleLines.push(i + 1)
  }

  const sectionEols = eols.slice(start, sectionEolEnd)
  return {
    lines: lines.slice(start, end),
    eols: sectionEols,
    eol: sectionEols.length ? detectEol(sectionEols.join('')) : detectEol(content)
  }
}

// Insert lines at idx and give each the file's line ending.
function insertLines (lines, eols, idx, added, eol) {
  lines.splice(idx, 0, ...added)
  // Math.min covers appending after a last line with no trailing newline.
  eols.splice(Math.min(idx, eols.length), 0, ...added.map(() => eol))
}

// --- STRUCTURAL AUDIT SHARED BY VALIDATE AND WRITE COMMANDS ---
function auditLines (lines) {
  const report = { success: true, errors: [], warnings: [], metadata: { releasesChecked: 0, topmostVersion: null } }
  if (invalidUtf8) report.errors.push({ line: 0, message: 'Not valid UTF-8.' })
  let titleFound = false
  let isFirstContentLine = true
  let currentVersion = null
  let currentVersionDate = null
  let hasPlaceholder = false
  let latestStableVersion = null
  let maxBulletRank = -1
  // Bullets seen in the current block.
  let seenBullets = new Set()
  let openRelease = null
  const versionsFound = new Set()
  // The initial-release bullet is only valid in the last (oldest) block of the file.
  const oldestHeaderIdx = lines.findLastIndex(l => compiledVersionRegex.test(l.trim()) || compiledPlaceholderRegex.test(l.trim()))
  const closeRelease = () => {
    if (openRelease && openRelease.bullets === 0) {
      if (openRelease.version === null) report.warnings.push({ line: openRelease.line, message: 'Unreleased block is empty.' })
      else report.errors.push({ line: openRelease.line, message: `Release ${openRelease.version} has no entries.` })
    }
    openRelease = null
  }

  lines.forEach((rawLine, index) => {
    const lineNum = index + 1
    const line = rawLine.trim()
    if (!line) return

    if (isFirstContentLine) {
      isFirstContentLine = false
      if (titleRegex.test(line)) {
        titleFound = true
        return
      }
      report.errors.push({ line: lineNum, message: 'File must start with a valid title.' })
    }

    if (rawLine !== rawLine.trimStart()) {
      if (line.startsWith(config.bulletSign)) {
        if (openRelease) openRelease.bullets++
        report.errors.push({ line: lineNum, message: 'Indented bullets are not allowed. Use flat lists only.' })
        return
      }
      if (compiledVersionRegex.test(line) || compiledPlaceholderRegex.test(line)) {
        report.errors.push({ line: lineNum, message: 'Indented version headers are not allowed. Use flat headers only.' })
        return
      }
    }

    if (compiledPlaceholderRegex.test(line)) {
      closeRelease()
      if (versionsFound.size > 0 || currentVersion) {
        report.errors.push({ line: lineNum, message: 'Unreleased block must be at the top of the changelog.' })
      }
      openRelease = { version: null, line: lineNum, bullets: 0 }
      currentVersion = 'placeholder'
      hasPlaceholder = true
      maxBulletRank = -1
      seenBullets = new Set()
      return
    }

    if (compiledVersionRegex.test(line)) {
      const versionMatch = line.match(compiledVersionRegex)
      const extractedVersion = versionMatch[versionGroup]
      const extractedDate = versionMatch[dateGroup]
      closeRelease()
      openRelease = { version: extractedVersion, line: lineNum, bullets: 0 }
      if (!report.metadata.topmostVersion) report.metadata.topmostVersion = extractedVersion
      if (!latestStableVersion && scheme.isValid(extractedVersion) && !scheme.isPrerelease(extractedVersion)) latestStableVersion = extractedVersion

      if (hasDate && !isValidDate(extractedDate)) {
        report.errors.push({ line: lineNum, message: `Invalid date: ${extractedDate}` })
      }

      const versionKey = scheme.key(extractedVersion)
      const isDuplicate = versionsFound.has(versionKey)
      if (isDuplicate) {
        report.errors.push({ line: lineNum, message: `Version ${extractedVersion} is listed more than once.` })
      } else if (currentVersion && scheme.isValid(currentVersion)) {
        const isOlder = compareVersions(extractedVersion, currentVersion) < 0
        if (!isOlder) {
          report.errors.push({ line: lineNum, message: `Version ${extractedVersion} is out of order (should come before ${currentVersion}).` })
        }

        if (currentVersionDate && isValidDate(extractedDate) && new Date(extractedDate) > new Date(currentVersionDate)) {
          report.warnings.push({ line: lineNum, message: `Date ${extractedDate} is newer than ${currentVersionDate} but the version is older.` })
        }
      }

      currentVersion = extractedVersion
      currentVersionDate = extractedDate
      versionsFound.add(versionKey)
      maxBulletRank = -1
      seenBullets = new Set()
      return
    }

    if (line.startsWith(config.bulletSign)) {
      if (!currentVersion) {
        report.errors.push({ line: lineNum, message: 'Bullet found before any version header.' })
        return
      }
      if (openRelease) openRelease.bullets++

      const isInitialRelease = line === assembledInitialRelease
      if (isInitialRelease && index < oldestHeaderIdx) {
        report.errors.push({ line: lineNum, message: `"${config.initialReleaseText}" is allowed only in the oldest release.` })
      }
      const prefixMatch = validationRegex.exec(line)
      const isValidPrefix = prefixMatch !== null

      if (!isValidPrefix && !isInitialRelease) {
        report.errors.push({ line: lineNum, message: bulletErrorMessage(line) })
      } else if (config.enforcePrefixOrder && !isInitialRelease) {
        const rank = config.allowedPrefixes.indexOf(prefixMatch[1])
        if (rank < maxBulletRank) {
          report.errors.push({ line: lineNum, message: `Bullet "${prefixMatch[1]}" is out of order.` })
        }
        if (rank > maxBulletRank) maxBulletRank = rank
      }

      if (isValidPrefix && config.enforceCapitalization && isLowercaseStart(line, prefixMatch[1])) {
        report.errors.push({ line: lineNum, message: capitalizationMessage })
      }

      if (line.length > config.maxLineLength) {
        report.warnings.push({ line: lineNum, message: lineTooLongMessage(line) })
      }

      if (seenBullets.has(line)) report.warnings.push({ line: lineNum, message: duplicateBulletMessage })
      seenBullets.add(line)
      return
    }

    if (titleFound && titleRegex.test(line)) {
      report.errors.push({ line: lineNum, message: 'Duplicate title found.' })
    } else if (headerPrefix && line.startsWith(headerPrefix)) {
      closeRelease()
      report.errors.push({ line: lineNum, message: `Invalid version header. Expected "${config.versionPattern}". Version format: ${scheme.format}.` })
      if (!currentVersion) currentVersion = INVALID_HEADER
      maxBulletRank = -1
      seenBullets = new Set()
    } else {
      report.errors.push({ line: lineNum, message: 'Unexpected content.' })
    }
  })
  closeRelease()

  if (isFirstContentLine) {
    report.errors.push({ line: 0, message: 'Title not found.' })
  }

  // Section lines are relative; report absolute file lines. Line 0 means file-level.
  for (const entry of [...report.errors, ...report.warnings]) {
    if (entry.line > 0) entry.line += sectionStart
  }
  // A second title after the section matches sectionEndPattern and would silently end it.
  tailTitleLines.forEach(line => report.errors.push({ line, message: 'Duplicate title found.' }))

  report.metadata.releasesChecked = versionsFound.size
  return { report, hasPlaceholder, latestStableVersion, currentVersion }
}

// Refuse to modify a changelog that already fails validation.
function refuseIfInvalid (lines) {
  const { report } = auditLines(lines)
  if (report.errors.length === 0) return
  report.errors.forEach(e => console.error(`${RED}${targetFile}${e.line ? `:${e.line}` : ''}: error: ${e.message}${RESET}`))
  console.error(`${RED}Error: "${targetFile}" is invalid. Fix the errors above first.${RESET}`)
  process.exit(1)
}

// --- COMMAND: BULLET ---
if (command === 'bullet') {
  if (!fs.existsSync(filePath)) {
    console.error(`${RED}Error: "${targetFile}" does not exist. Run "flatlog init" first.${RESET}`)
    process.exit(1)
  }

  const bulletText = positionalArgs[0]
  if (!bulletText) {
    console.error(`${RED}Error: Bullet text required. Usage: flatlog bullet "Fixed: Typo"${RESET}`)
    process.exit(1)
  }

  if (/[\r\n]/.test(bulletText.trim())) {
    console.error(`${RED}Error: Bullet text must be a single line.${RESET}`)
    process.exit(1)
  }

  const bulletLine = `${config.bulletSign}${bulletText.trim()}`
  const bulletMatch = validationRegex.exec(bulletLine)
  if (!bulletMatch) {
    console.error(`${RED}Error: ${bulletErrorMessage(bulletLine)}${RESET}`)
    process.exit(1)
  }

  if (config.enforceCapitalization && isLowercaseStart(bulletLine, bulletMatch[1])) {
    console.error(`${RED}Error: ${capitalizationMessage}${RESET}`)
    process.exit(1)
  }

  const { lines: fileLines, eols, eol } = readTarget()
  refuseIfInvalid(fileLines)

  const placeholderIdx = fileLines.findIndex(line => compiledPlaceholderRegex.test(line.trim()))
  let bulletIdx
  let isDuplicate = false
  // Follow the topmost block with bullets: a blank line after its header, or none. Blank when the file has no bullets.
  const firstBulletIdx = fileLines.findIndex(line => line.startsWith(config.bulletSign))
  const isSpaced = firstBulletIdx === -1 || !fileLines[firstBulletIdx - 1]?.trim()

  if (placeholderIdx !== -1) {
    let insertIdx = placeholderIdx + 1
    let blockHasBullets = false
    const newRank = config.allowedPrefixes.indexOf(bulletMatch[1])
    for (let i = placeholderIdx + 1; i < fileLines.length; i++) {
      const line = fileLines[i].trim()
      if (compiledVersionRegex.test(line) || compiledPlaceholderRegex.test(line)) break
      if (line === bulletLine) isDuplicate = true
      // Never insert above a blank line that follows the header.
      if (!blockHasBullets && line.startsWith(config.bulletSign)) {
        blockHasBullets = true
        insertIdx = i
      }
      if (!config.enforcePrefixOrder) {
        // No groups to keep: append after the block's last bullet.
        if (line.startsWith(config.bulletSign)) insertIdx = i + 1
        continue
      }
      // Append to the end of the bullet's prefix group so the block stays ordered.
      const lineMatch = validationRegex.exec(line)
      if (lineMatch && config.allowedPrefixes.indexOf(lineMatch[1]) <= newRank) insertIdx = i + 1
    }
    const addBlank = !blockHasBullets && isSpaced
    insertLines(fileLines, eols, insertIdx, addBlank ? ['', bulletLine] : [bulletLine], eol)
    bulletIdx = addBlank ? insertIdx + 1 : insertIdx
  } else {
    const titleIdx = fileLines.findIndex(line => titleRegex.test(line.trim()))
    const injectionBlock = isSpaced ? ['', livePlaceholderText, '', bulletLine] : ['', livePlaceholderText, bulletLine]
    const targetInsertIdx = titleIdx !== -1 ? titleIdx + 1 : 0
    bulletIdx = targetInsertIdx + injectionBlock.length - 1
    // Keep a blank line between the new block and whatever follows the title.
    if (fileLines[targetInsertIdx]?.trim()) injectionBlock.push('')
    insertLines(fileLines, eols, targetInsertIdx, injectionBlock, eol)
  }

  const bulletWarnings = []
  if (bulletLine.length > config.maxLineLength) bulletWarnings.push(lineTooLongMessage(bulletLine))
  if (isDuplicate) bulletWarnings.push(duplicateBulletMessage)
  bulletWarnings.forEach(m => console.warn(`${YELLOW}${targetFile}:${bulletIdx + 1 + sectionStart}: warning: ${m}${RESET}`))

  if (isDryRun) {
    process.stdout.write(joinLines(fileLines, eols))
  } else {
    fs.writeFileSync(filePath, joinLines(fileLines, eols), 'utf8')
    console.log(`${GREEN}✔${RESET} Bullet added.`)
  }
  process.exit(0)
}

// --- COMMAND: RELEASE ---
if (command === 'release') {
  const releaseArg = positionalArgs[0]
  if (!releaseArg) {
    console.error(`${RED}Error: Version argument required. Usage: flatlog release <version>${RESET}`)
    process.exit(1)
  }

  const bumpType = ['major', 'minor', 'patch'].includes(releaseArg) ? releaseArg : null
  if (bumpType && config.versionScheme !== 'semver') {
    console.error(`${RED}Error: "${bumpType}" requires versionScheme "semver". Give the version instead.${RESET}`)
    process.exit(1)
  }

  if (!bumpType && !scheme.isValid(releaseArg)) {
    console.error(`${RED}Error: ${invalidVersionMessage(releaseArg)}${RESET}`)
    process.exit(1)
  }

  const releaseDate = argv.date ?? today
  if (argv.date !== undefined && !hasDate) {
    console.error(`${RED}Error: Option "--date" requires "YYYY-MM-DD" in versionPattern.${RESET}`)
    process.exit(1)
  }
  if (!isValidDate(releaseDate)) {
    console.error(`${RED}Error: Invalid date "${releaseDate}". Expected format: YYYY-MM-DD${RESET}`)
    process.exit(1)
  }

  if (!fs.existsSync(filePath)) {
    console.error(`${RED}Error: "${targetFile}" not found. Run "flatlog init" first.${RESET}`)
    process.exit(1)
  }

  const { lines: releaseLines, eols: releaseEols } = readTarget()
  refuseIfInvalid(releaseLines)

  const placeholderIdx = releaseLines.findIndex(line => compiledPlaceholderRegex.test(line.trim()))
  if (placeholderIdx === -1) {
    console.error(`${RED}Error: No unreleased block found. Run "flatlog next" first.${RESET}`)
    process.exit(1)
  }

  let placeholderBullets = 0
  for (let i = placeholderIdx + 1; i < releaseLines.length; i++) {
    const trimmed = releaseLines[i].trim()
    if (compiledVersionRegex.test(trimmed) || compiledPlaceholderRegex.test(trimmed)) break
    if (trimmed.startsWith(config.bulletSign)) placeholderBullets++
  }
  if (placeholderBullets === 0) {
    console.error(`${RED}Error: Unreleased block is empty. Add bullets first.${RESET}`)
    process.exit(1)
  }

  const topmostRelease = releaseLines
    .map(line => line.trim().match(compiledVersionRegex))
    .find(match => match !== null)
  const topmostVersion = topmostRelease ? topmostRelease[versionGroup] : null

  let releaseVersion = releaseArg
  if (bumpType) {
    if (!topmostVersion) {
      console.error(`${RED}Error: No release to bump from. Give the version instead.${RESET}`)
      process.exit(1)
    }
    // null when the header regex accepts a version semver cannot parse, such as an oversized number.
    const bumped = semver.inc(topmostVersion, bumpType)
    if (!bumped) {
      console.error(`${RED}Error: Cannot bump version ${topmostVersion}. Give the version instead.${RESET}`)
      process.exit(1)
    }
    // Keep the "v" prefix style of the topmost release.
    releaseVersion = (topmostVersion.startsWith('v') ? 'v' : '') + bumped
  }

  const alreadyExists = releaseLines.some(line => {
    const m = line.trim().match(compiledVersionRegex)
    return m && sameVersion(m[versionGroup], releaseVersion)
  })
  if (alreadyExists) {
    console.error(`${RED}Error: Version ${releaseVersion} already exists in "${targetFile}".${RESET}`)
    process.exit(1)
  }

  if (topmostVersion && compareVersions(releaseVersion, topmostVersion) < 0) {
    console.error(`${RED}Error: Version ${releaseVersion} is older than the current release ${topmostVersion}. Newest releases must come first.${RESET}`)
    process.exit(1)
  }

  const topmostDate = hasDate && topmostRelease ? topmostRelease[dateGroup] : null
  if (topmostDate && releaseDate < topmostDate) {
    console.warn(`${YELLOW}Warning: Date ${releaseDate} is older than the current release date ${topmostDate}.${RESET}`)
  }

  const newHeader = config.versionPattern.replace('{{version}}', releaseVersion).replace('YYYY-MM-DD', releaseDate)
  releaseLines[placeholderIdx] = newHeader
  if (isDryRun) {
    process.stdout.write(joinLines(releaseLines, releaseEols))
  } else {
    fs.writeFileSync(filePath, joinLines(releaseLines, releaseEols), 'utf8')
    console.log(`${GREEN}✔${RESET} Released ${releaseVersion}. ${newHeader}`)
  }
  process.exit(0)
}

// --- COMMAND: NEXT ---
if (command === 'next') {
  if (!fs.existsSync(filePath)) {
    console.error(`${RED}Error: "${targetFile}" not found. Run "flatlog init" first.${RESET}`)
    process.exit(1)
  }

  const { lines: nextLines, eols: nextEols, eol: nextEol } = readTarget()
  refuseIfInvalid(nextLines)

  const existingPlaceholder = nextLines.findIndex(line => compiledPlaceholderRegex.test(line.trim()))
  if (existingPlaceholder !== -1) {
    console.error(`${RED}Error: An unreleased block already exists. Use "flatlog bullet" to add entries.${RESET}`)
    process.exit(1)
  }

  const titleIdx = nextLines.findIndex(line => titleRegex.test(line.trim()))
  const insertAt = titleIdx !== -1 ? titleIdx + 1 : 0
  const nextBlock = ['', livePlaceholderText]
  // Keep a blank line between the new block and whatever follows the title.
  if (nextLines[insertAt]?.trim()) nextBlock.push('')
  insertLines(nextLines, nextEols, insertAt, nextBlock, nextEol)

  if (isDryRun) {
    process.stdout.write(joinLines(nextLines, nextEols))
  } else {
    fs.writeFileSync(filePath, joinLines(nextLines, nextEols), 'utf8')
    console.log(`${GREEN}✔${RESET} Unreleased block added.`)
  }
  process.exit(0)
}

// --- PIPELINE: DATA PARSING & ANALYTICS STREAM ENGINE ---
if (!fs.existsSync(filePath)) {
  if (isJsonMode) {
    console.log(JSON.stringify({ success: false, errors: [{ line: 0, message: `"${targetFile}" not found.` }], warnings: [] }))
  } else {
    console.error(`${RED}Error: "${targetFile}" not found.${RESET}`)
  }
  process.exit(1)
}

const expectedVersion = command === 'validate' ? (positionalArgs[0] || null) : null

if (expectedVersion && !scheme.isValid(expectedVersion)) {
  const message = invalidVersionMessage(expectedVersion)
  if (isJsonMode) {
    console.log(JSON.stringify({ success: false, errors: [{ line: 0, message }], warnings: [] }))
  } else {
    console.error(`${RED}Error: ${message}${RESET}`)
  }
  process.exit(1)
}

const { lines, eols } = readTarget()

// --fix: stable-sort each block's bullets by prefix rank, writing them back into the same line slots.
// It writes before validation, so it only touches a file that starts with the title: a config that
// fell back to defaults or lost sectionEndPattern must not reorder lists in an unrelated file.
const startsWithTitle = titleRegex.test((lines.find(line => line.trim()) || '').trim())
if (argv.fix && config.enforcePrefixOrder && !invalidUtf8 && startsWithTitle) {
  const rankOf = (line) => config.allowedPrefixes.indexOf(validationRegex.exec(line)[1])
  let slots = []
  let changed = false
  const flush = () => {
    const sorted = slots.map(i => lines[i]).sort((a, b) => rankOf(a) - rankOf(b))
    slots.forEach((lineIdx, k) => {
      if (lines[lineIdx] !== sorted[k]) changed = true
      lines[lineIdx] = sorted[k]
    })
    slots = []
  }
  lines.forEach((rawLine, i) => {
    if (!rawLine.trim()) return
    if (validationRegex.test(rawLine)) slots.push(i)
    else flush()
  })
  flush()
  if (changed) {
    fs.writeFileSync(filePath, joinLines(lines, eols), 'utf8')
    if (!isJsonMode && !isQuiet) console.log(`${GREEN}✔${RESET} Bullet order fixed.`)
  }
}

if (command !== 'validate') refuseIfInvalid(lines)

const { report, hasPlaceholder, latestStableVersion, currentVersion } = auditLines(lines)

if (expectedVersion) {
  if (hasPlaceholder) {
    report.errors.push({ line: 0, message: 'Unreleased block found. Run "flatlog release <version>" before publishing.' })
  } else if (!report.metadata.topmostVersion) {
    report.errors.push({ line: 0, message: `Version mismatch: expected ${expectedVersion} but changelog has no releases.` })
  } else if (!sameVersion(expectedVersion, report.metadata.topmostVersion)) {
    report.errors.push({ line: 0, message: `Version mismatch: expected ${expectedVersion} but changelog has ${report.metadata.topmostVersion}.` })
  }
}

if (report.errors.length > 0) report.success = false

// --- COMMAND: GET-VERSION ---
if (command === 'get-version') {
  const versionToPrint = argv.stable ? latestStableVersion : report.metadata.topmostVersion
  if (!versionToPrint) {
    console.error(`${RED}Error: ${argv.stable ? 'No stable release found.' : 'No releases found.'}${RESET}`)
    process.exit(1)
  }
  console.log(versionToPrint)
  process.exit(0)
}

// --- COMMAND: GET-RELEASE-NOTES ---
if (command === 'get-release-notes') {
  const requestedVersion = positionalArgs[0] || null
  if (requestedVersion && !scheme.isValid(requestedVersion)) {
    console.error(`${RED}Error: ${invalidVersionMessage(requestedVersion)}${RESET}`)
    process.exit(1)
  }
  const defaultVersion = argv.stable ? latestStableVersion : report.metadata.topmostVersion
  const targetVersion = requestedVersion || defaultVersion
  if (!targetVersion && !argv.unreleased) {
    console.error(`${RED}Error: ${argv.stable ? 'No stable release found.' : 'No releases found.'}${RESET}`)
    process.exit(1)
  }

  let capture = false
  let found = false
  const notes = []

  for (const rawLine of lines) {
    const line = rawLine.trim()
    const versionMatch = line.match(compiledVersionRegex)
    const isPlaceholder = compiledPlaceholderRegex.test(line)

    if (versionMatch || isPlaceholder) {
      if (capture) break
      const isTarget = argv.unreleased ? isPlaceholder : versionMatch && sameVersion(versionMatch[versionGroup], targetVersion)
      if (isTarget) {
        capture = true
        found = true
      }
      continue
    }
    if (capture && line.startsWith(config.bulletSign)) {
      notes.push(rawLine)
    }
  }

  if (argv.unreleased && !found) {
    console.error(`${RED}Error: No unreleased block found.${RESET}`)
    process.exit(1)
  }
  if (argv.unreleased && notes.length === 0) {
    console.error(`${RED}Error: Unreleased block is empty.${RESET}`)
    process.exit(1)
  }
  if (!found) {
    console.error(`${RED}Error: Version ${targetVersion} not found.${RESET}`)
    process.exit(1)
  }
  console.log(notes.join('\n'))
  process.exit(0)
}

// --- COMMAND: VALIDATE OUTPUT EMITTER (DEFAULT) ---
if (isJsonMode) {
  console.log(JSON.stringify(report))
  process.exit(report.success ? 0 : 1)
}

report.errors.forEach(e => console.error(`${RED}${targetFile}${e.line ? `:${e.line}` : ''}: error: ${e.message}${RESET}`))
report.warnings.forEach(w => console.warn(`${YELLOW}${targetFile}${w.line ? `:${w.line}` : ''}: warning: ${w.message}${RESET}`))

if (!report.success) {
  process.exit(1)
} else if (report.metadata.releasesChecked === 0 && currentVersion !== 'placeholder') {
  if (!isQuiet) console.warn(`${YELLOW}No releases found.${RESET}`)
  process.exit(0)
} else {
  if (!isQuiet) {
    let contextMeta = `${report.metadata.releasesChecked} release${report.metadata.releasesChecked !== 1 ? 's' : ''}`
    if (expectedVersion) contextMeta += `, checked ${expectedVersion}`
    console.log(`${GREEN}✔${RESET} Valid (${contextMeta})`)
  }
  process.exit(0)
}
