import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { stripVTControlCharacters } from 'node:util'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const cliPath = path.join(__dirname, '..', 'bin', 'flatlog.js')

function runCli (args = [], opts = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [cliPath, ...args], {
      cwd: opts.cwd || path.join(__dirname, '..'),
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    proc.stdout.on('data', (d) => { stdout += d })
    proc.stderr.on('data', (d) => { stderr += d })
    proc.on('close', (code, signal) => {
      resolve({ code, signal, stdout, stderr })
    })
    proc.on('error', reject)
  })
}

function tmpTestDir (prefix) {
  const dir = path.join(tmpdir(), `flatlog-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const VALID_CHANGELOG = `# Test Changelog

## 1.0.0 - 2024-01-01
- Initial release
`

const CHANGELOG_WITH_PLACEHOLDER = `# Test Changelog

## X.X.X - YYYY-MM-DD
- Added: Setup layout configuration tracking bounds.

## 1.0.0 - 2024-01-01
- Initial release
`

describe('config schema validation', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('config') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('warns on unknown config key and still validates successfully', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ bulletSigns: '-' }))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /Unknown config key "bulletSigns"/)
  })

  it('warns on wrong-type config value and falls back to default', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ maxLineLength: 'wide' }))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /maxLineLength.*expects number/)
  })

  it('accepts valid config overrides without warnings', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ maxLineLength: 80 }))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert(!result.stderr.includes('Warning'))
  })

  it('falls back to defaults on malformed JSON and still validates', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), '{ not valid json')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /\.flatlogrc\.json is invalid/)
  })

  it('warns and falls back when versionPattern is missing required tokens', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ versionPattern: '## version - YYYY-MM-DD' }))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /must contain "\{\{version\}\}"\. Using default/)
  })

  it('applies a versionPattern without a date instead of falling back', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ versionPattern: '## {{version}}' }))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(stripVTControlCharacters(result.stdout + result.stderr), /Invalid version header/)
    assert.doesNotMatch(result.stderr, /Using default/)
  })

  it('warns and falls back when allowedPrefixes is empty', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ allowedPrefixes: [] }))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /cannot be empty/)
  })

  it('warns and falls back when titlePattern is not a valid regex', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ titlePattern: '[unterminated' }))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /not a valid regular expression/)
  })
})

describe('flatlog init', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('init') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('creates CHANGELOG.md and exits 0', async () => {
    const result = await runCli(['init'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert(fs.existsSync(path.join(testDir, 'CHANGELOG.md')))
  })

  it('created file contains title line', async () => {
    await runCli(['init'], { cwd: testDir })
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.match(content, /^# .*Changelog/m)
  })

  it('created file has no unreleased block and validates without warnings', async () => {
    await runCli(['init'], { cwd: testDir })
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.doesNotMatch(content, /## X\.X\.X - YYYY-MM-DD/)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stderr, '')
  })

  it('next works on a freshly created file', async () => {
    await runCli(['init'], { cwd: testDir })
    const result = await runCli(['next'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('created file contains initial release header with today\'s local date', async () => {
    await runCli(['init'], { cwd: testDir })
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    const now = new Date()
    const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    assert(content.includes(`## 1.0.0 - ${localDate}`))
  })

  it('exits 1 if CHANGELOG.md already exists', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), 'existing')
    const result = await runCli(['init'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /already exists/)
  })

  it('creates custom filename when specified', async () => {
    const result = await runCli(['init', '--file', 'CHANGES.md'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert(fs.existsSync(path.join(testDir, 'CHANGES.md')))
    assert(!fs.existsSync(path.join(testDir, 'CHANGELOG.md')))
  })

  it('uses the given version and the file validates', async () => {
    const result = await runCli(['init', '0.1.0'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.match(content, /^## 0\.1\.0 - \d{4}-\d{2}-\d{2}$/m)
    const validation = await runCli(['validate', '0.1.0'], { cwd: testDir })
    assert.strictEqual(validation.code, 0, validation.stderr)
  })

  it('keeps a numeric version as written', async () => {
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ versionScheme: 'numeric' }))
    const result = await runCli(['init', '1.10'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.match(content, /^## 1\.10 - /m)
  })

  for (const [titlePattern, title] of [['^# Release Notes$', '# Release Notes'], ['^== Changelog ==$', '== Changelog =='], ['^# Change', '# Changelog'], ['Changelog$', '# Changelog'], ['^# Notes \\d+$', null]]) {
    it(`titlePattern "${titlePattern}" gives ${title ? `the title "${title}"` : 'an error'}`, async () => {
      fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ titlePattern }))
      const result = await runCli(['init'], { cwd: testDir })
      if (!title) {
        assert.strictEqual(result.code, 1)
        assert(!fs.existsSync(path.join(testDir, 'CHANGELOG.md')))
        return
      }
      assert.strictEqual(result.code, 0, result.stderr)
      const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
      assert(content.startsWith(`${title}\n\n## 1.0.0 - `))
      const validation = await runCli(['validate'], { cwd: testDir })
      assert.strictEqual(validation.code, 0, validation.stderr)
    })
  }

  it('--unreleased writes only the title and an empty unreleased block', async () => {
    const result = await runCli(['init', '--unreleased'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    const file = path.join(testDir, 'CHANGELOG.md')
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '# Changelog\n\n## X.X.X - YYYY-MM-DD\n')
    const validation = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(validation.code, 0)
    assert.match(validation.stderr, /Unreleased block is empty/)
    await runCli(['bullet', 'Added: First feature'], { cwd: testDir })
    const release = await runCli(['release', '0.1.0', '--date', '2026-01-05'], { cwd: testDir })
    assert.strictEqual(release.code, 0, release.stderr)
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '# Changelog\n\n## 0.1.0 - 2026-01-05\n\n- Added: First feature\n')
  })

  it('--unreleased cannot be combined with a version', async () => {
    const result = await runCli(['init', '0.1.0', '--unreleased'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /--unreleased.*cannot be combined with a version/)
    assert(!fs.existsSync(path.join(testDir, 'CHANGELOG.md')))
  })

  it('reports a missing directory', async () => {
    const result = await runCli(['init', '--file', 'docs/CHANGELOG.md'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.strictEqual(result.stderr, 'Error: Directory "docs" does not exist.\n')
  })

  for (const version of ['junk', '1.0', '']) {
    it(`rejects invalid version "${version}" and creates nothing`, async () => {
      const result = await runCli(['init', version], { cwd: testDir })
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /Invalid version/)
      assert(!fs.existsSync(path.join(testDir, 'CHANGELOG.md')))
    })
  }
})

describe('flatlog validate', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('validate') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('exits 0 for valid changelog', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('exits 1 when file not found', async () => {
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
  })

  it('exits 0 for changelog with placeholder', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('--json outputs valid JSON on success', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, true)
    assert(Array.isArray(parsed.errors))
    assert(Array.isArray(parsed.warnings))
  })

  it('--json reports releasesChecked and topmostVersion', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.metadata.releasesChecked, 1)
    assert.strictEqual(parsed.metadata.topmostVersion, '1.0.0')
  })

  it('--json reports errors for invalid file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), 'not a valid changelog\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.length > 0)
  })

  it('--json reports file not found error', async () => {
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /not found/.test(e.message)))
  })

  it('exits 1 for indented bullet items', async () => {
    const indented = '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n  - Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), indented)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /[Ii]ndent/.test(e.message)))
  })

  it('exits 1 for duplicate version entries', async () => {
    const duped = '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Initial release\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), duped)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /[Dd]uplicate|more than once/.test(e.message)))
    assert.strictEqual(parsed.metadata.releasesChecked, 1)
  })

  it('exits 1 for out-of-order versions', async () => {
    const outOfOrder = '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Initial release\n\n## 2.0.0 - 2024-06-01\n- Added: Something new.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), outOfOrder)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /out of order/.test(e.message)))
  })

  it('exits 1 for an invalid calendar date', async () => {
    const badDate = '# Test Changelog\n\n## 1.0.0 - 2024-13-45\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), badDate)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /[Ii]nvalid date/.test(e.message)))
  })

  it('exits 0 for a valid calendar date', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, true)
    assert(!parsed.errors.some(e => /calendar/.test(e.message)))
  })

  it('warns when date order contradicts version order', async () => {
    const hotfix = '# Test Changelog\n\n## 1.1.0 - 2024-06-01\n- Added: Feature.\n\n## 1.0.1 - 2024-06-15\n- Fixed: Hotfix.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), hotfix)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, true)
    assert(parsed.warnings.some(w => /newer than/.test(w.message)))
  })

  it('does not warn when date order matches version order', async () => {
    const ordered = '# Test Changelog\n\n## 2.0.0 - 2024-06-01\n- Added: Feature.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), ordered)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, true)
    assert(!parsed.warnings.some(w => /newer than/.test(w.message)))
  })

  it('--quiet suppresses output on success', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--quiet'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.trim(), '')
    assert.strictEqual(result.stderr.trim(), '')
  })

  it('--quiet still prints errors on failure', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), 'not a valid changelog\n')
    const result = await runCli(['validate', '--quiet'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert(result.stderr.length > 0)
  })

  it('--quiet still prints warnings on success', async () => {
    const hotfix = '# Test Changelog\n\n## 1.1.0 - 2024-06-01\n- Added: Feature.\n\n## 1.0.1 - 2024-06-15\n- Fixed: Hotfix.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), hotfix)
    const result = await runCli(['validate', '--quiet'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert(result.stderr.length > 0)
    assert.strictEqual(result.stdout.trim(), '')
  })

  it('exits 1 for unexpected content', async () => {
    const stray = '# Test Changelog\n\nStray text here.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), stray)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => /Unexpected content/.test(e.message)))
  })

  it('exits 1 for a bullet before any version header', async () => {
    const orphan = '# Test Changelog\n\n- Added: Orphan bullet.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), orphan)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => /before any version header/.test(e.message)))
  })

  it('exits 1 when the target path is not a file', async () => {
    fs.mkdirSync(path.join(testDir, 'CHANGELOG.md'))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /is not a file/)
  })

  it('validates a changelog using CRLF line endings', async () => {
    const crlf = '# Test Changelog\r\n\r\n## 1.0.0 - 2024-01-01\r\n- Initial release\r\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), crlf)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })
})

describe('flatlog bullet', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('bullet') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('exits 1 if changelog does not exist', async () => {
    const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /does not exist/)
  })

  it('exits 1 if no bullet text given', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['bullet'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Bullet text required/)
  })

  it('exits 1 if prefix is invalid', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['bullet', 'Blah: typo'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Invalid prefix/)
  })

  it('exits 0 on success', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('inserts placeholder block when none exists', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    await runCli(['bullet', 'Changed: Something'], { cwd: testDir })
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.match(content, /## X\.X\.X - YYYY-MM-DD/)
  })

  it('inserts correct bullet text under existing placeholder', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    const lines = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8').split('\n')
    const placeholderIdx = lines.findIndex(l => l.includes('X.X.X'))
    assert.strictEqual(lines[placeholderIdx + 2], '- Fixed: Typo')
  })

  it('preserves existing release entries after inserting', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    await runCli(['bullet', 'Added: New thing'], { cwd: testDir })
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.match(content, /## 1\.0\.0 - 2024-01-01/)
    assert.match(content, /Initial release/)
  })

  it('warns about a long line but still adds the bullet', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const text = `Added: ${'Long '.repeat(40).trim()}`
    const result = await runCli(['bullet', text], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /CHANGELOG\.md:4: warning: Line too long \(208 chars, max 120\)\./)
    const lines = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8').split('\n')
    assert.strictEqual(lines[3], `- ${text}`)
  })

  it('does not warn about a line within the limit', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['bullet', 'Added: Short'], { cwd: testDir })
    assert.doesNotMatch(result.stderr, /Line too long/)
  })
})

describe('flatlog release', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('release') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('exits 1 if no version argument given', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Version argument required/)
  })

  it('exits 1 if file not found', async () => {
    const result = await runCli(['release', '1.1.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /not found/)
  })

  it('exits 1 if no placeholder exists', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['release', '2.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /No unreleased block found/)
  })

  it('exits 1 if version already exists', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '1.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /already exists/)
  })

  it('exits 0 and prints new header on success', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '2.1.0'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /✔.*Released 2\.1\.0/)
    assert.match(result.stdout, /## 2\.1\.0 - \d{4}-\d{2}-\d{2}/)
  })

  it('replaces placeholder with versioned header in file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    await runCli(['release', '2.1.0'], { cwd: testDir })
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.doesNotMatch(content, /X\.X\.X/)
    assert.match(content, /## 2\.1\.0 - \d{4}-\d{2}-\d{2}/)
  })

  it('preserves existing bullets after promotion', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    await runCli(['release', '2.1.0'], { cwd: testDir })
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.match(content, /Setup layout configuration tracking bounds/)
    assert.match(content, /## 1\.0\.0 - 2024-01-01/)
    assert.match(content, /Initial release/)
  })

  it('--dry-run prints modified content without writing file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '2.1.0', '--dry-run'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /## 2\.1\.0 - \d{4}-\d{2}-\d{2}/)
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.match(content, /## X\.X\.X - YYYY-MM-DD/)
  })
  it('refuses when the placeholder sits below a release', async () => {
    const misplaced = '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Initial release\n\n## X.X.X - YYYY-MM-DD\n- Added: Pending.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), misplaced)
    const result = await runCli(['release', '2.1.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Unreleased block must be at the top/)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), misplaced)
  })

  it('refuses to release an empty placeholder', async () => {
    const empty = '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), empty)
    const result = await runCli(['release', '2.1.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Unreleased block is empty/)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), empty)
  })
})

describe('flatlog CRLF preservation', () => {
  let testDir
  const CRLF_CHANGELOG = '# Test Changelog\r\n\r\n## X.X.X - YYYY-MM-DD\r\n- Added: Pending.\r\n\r\n## 1.0.0 - 2024-01-01\r\n- Initial release\r\n'

  beforeEach(() => { testDir = tmpTestDir('crlf') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  const assertCrlf = (content) => {
    assert(content.includes('\r\n'))
    assert(!/[^\r]\n/.test(content))
  }

  it('bullet preserves \\r\\n', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CRLF_CHANGELOG)
    await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    assertCrlf(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'))
  })

  it('release preserves \\r\\n', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CRLF_CHANGELOG)
    await runCli(['release', '2.1.0'], { cwd: testDir })
    assertCrlf(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'))
  })

  it('next preserves \\r\\n', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\r\n\r\n## 1.0.0 - 2024-01-01\r\n- Initial release\r\n')
    await runCli(['next'], { cwd: testDir })
    assertCrlf(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'))
  })

  it('validate --fix preserves \\r\\n', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\r\n\r\n## 1.0.0 - 2024-01-01\r\n- Fixed: A.\r\n- Added: B.\r\n')
    await runCli(['validate', '--fix'], { cwd: testDir })
    assertCrlf(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'))
  })

  it('--dry-run output of bullet preserves \\r\\n', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CRLF_CHANGELOG)
    const result = await runCli(['bullet', 'Fixed: Typo', '--dry-run'], { cwd: testDir })
    assertCrlf(result.stdout)
  })
})

describe('flatlog bullet --dry-run', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('bullet-dry') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('prints modified content without writing file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['bullet', 'Fixed: Typo', '--dry-run'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /- Fixed: Typo/)
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert(!content.includes('Fixed: Typo'))
  })

  it('prints a large changelog in full when stdout is a pipe', async () => {
    const bullets = Array.from({ length: 6000 }, (_, i) => `- Added: Entry number ${i} with enough text to pass the pipe buffer`)
    const changelog = `# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n${bullets.join('\n')}\n`
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), changelog)
    const result = await runCli(['bullet', 'Fixed: Typo', '--dry-run'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.length, changelog.length + '- Fixed: Typo\n'.length)
  })
})

describe('flatlog next', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('next') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('exits 1 if changelog does not exist', async () => {
    const result = await runCli(['next'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /not found/)
  })

  it('exits 1 if an unreleased block already exists', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['next'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /already exists/)
  })

  it('exits 0 and inserts an unreleased block after the title', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['next'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    const lines = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8').split('\n')
    const titleIdx = lines.findIndex(l => /^# /.test(l))
    assert.strictEqual(lines[titleIdx + 1], '')
    assert.match(lines[titleIdx + 2], /## X\.X\.X - YYYY-MM-DD/)
  })

  it('preserves existing release entries', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    await runCli(['next'], { cwd: testDir })
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.match(content, /## 1\.0\.0 - 2024-01-01/)
    assert.match(content, /Initial release/)
  })

  it('--dry-run prints modified content without writing file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['next', '--dry-run'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /## X\.X\.X - YYYY-MM-DD/)
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert(!content.includes('X.X.X'))
  })
})

describe('flatlog get-version', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('version') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('prints topmost version and exits 0', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.trim(), '1.0.0')
  })

  it('returns the highest (topmost) version from multi-release changelog', async () => {
    const multi = '# Test Changelog\n\n## 2.0.0 - 2024-06-01\n- Added: New feature.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), multi)
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.trim(), '2.0.0')
  })

  it('exits 1 when no stable version exists', async () => {
    const placeholderOnly = '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: Setup.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), placeholderOnly)
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
  })

  it('exits 1 when file not found', async () => {
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
  })
})

describe('flatlog validate <version>', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('validate-version') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('exits 0 when topmost version matches given version', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '1.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('exits 1 when topmost version does not match given version', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '2.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /[Mm]ismatch/)
  })

  it('exits 1 when placeholder is present and a version is given', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['validate', '1.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /[Uu]nreleased/)
  })

  it('exits 1 when an empty placeholder is present and a version is given', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
    const result = await runCli(['validate', '1.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Unreleased block found\./)
  })

  it('--json reports version mismatch in errors', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '9.9.9', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /mismatch/.test(e.message)))
  })

  it('exits 1 for an invalid version argument', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', 'not-a-version'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Invalid version "not-a-version"/)
  })

  it('--json reports an invalid version argument', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', 'not-a-version', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /Invalid version/.test(e.message)))
  })
})

describe('flatlog unknown command', () => {
  it('exits 1 with error message for unknown command', async () => {
    const result = await runCli(['foobar'])
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Unknown command/)
  })
})

describe('flatlog --help and --version', () => {
  it('--help exits 0 and prints usage', async () => {
    const result = await runCli(['--help'])
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Usage: flatlog/)
  })

  it('-h alias exits 0 and prints usage', async () => {
    const result = await runCli(['-h'])
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Usage: flatlog/)
  })

  it('help command exits 0 and prints usage', async () => {
    const result = await runCli(['help'])
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Usage: flatlog/)
  })

  it('--version exits 0 and prints a semver', async () => {
    const result = await runCli(['--version'])
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+$/)
  })

  it('-v alias exits 0 and prints a semver', async () => {
    const result = await runCli(['-v'])
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+$/)
  })
})

describe('flatlog unknown option', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('unknown-option') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('exits 1 with an error for an unknown flag', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--bogus'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Unknown option "--bogus"/)
  })
})

describe('flatlog --file / -f', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('file-flag') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('validate --file targets the given file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGES.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--file', 'CHANGES.md'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('validate -f targets the given file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGES.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '-f', 'CHANGES.md'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('exits 1 when the given file is missing', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--file', 'CHANGES.md'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /CHANGES\.md" not found/)
  })

  it('bullet writes to the given file and leaves the default untouched', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGES.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['bullet', 'Fixed: Typo', '--file', 'CHANGES.md'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    const content = fs.readFileSync(path.join(testDir, 'CHANGES.md'), 'utf8')
    assert(content.includes('- Fixed: Typo'))
    assert(!fs.existsSync(path.join(testDir, 'CHANGELOG.md')))
  })

  it('release writes to the file selected by -f', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGES.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '2.0.0', '-f', 'CHANGES.md'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    const content = fs.readFileSync(path.join(testDir, 'CHANGES.md'), 'utf8')
    assert.match(content, /## 2\.0\.0 - \d{4}-\d{2}-\d{2}/)
    assert(!fs.existsSync(path.join(testDir, 'CHANGELOG.md')))
  })

  it('next writes to the file selected by --file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGES.md'), VALID_CHANGELOG)
    const result = await runCli(['next', '--file', 'CHANGES.md'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    const content = fs.readFileSync(path.join(testDir, 'CHANGES.md'), 'utf8')
    assert(content.includes('## X.X.X - YYYY-MM-DD'))
    assert(!fs.existsSync(path.join(testDir, 'CHANGELOG.md')))
  })

  it('get-version reads from the file selected by --file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGES.md'), VALID_CHANGELOG)
    const result = await runCli(['get-version', '--file', 'CHANGES.md'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.trim(), '1.0.0')
  })

  it('get-release-notes reads from the file selected by --file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGES.md'), VALID_CHANGELOG)
    const result = await runCli(['get-release-notes', '--file', 'CHANGES.md'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Initial release/)
  })
})

describe('flatlog release semver validation', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('release-semver') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('exits 1 for non-semver version argument', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', 'not-a-version'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /[Ii]nvalid version/)
  })

  it('exits 1 for partial semver like "1.0"', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '1.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Invalid version "1\.0"/)
  })

  it('exits 0 for valid semver', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '1.1.0'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })
})

describe('flatlog get-release-notes', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('notes') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('prints release notes for latest version', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['get-release-notes'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Initial release/)
  })

  it('prints only notes for topmost version in multi-release changelog', async () => {
    const multi = '# Test Changelog\n\n## 2.0.0 - 2024-06-01\n- Added: New feature.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), multi)
    const result = await runCli(['get-release-notes'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /New feature/)
    assert(!result.stdout.includes('Initial release'))
  })

  it('exits 1 when no stable version found', async () => {
    const placeholderOnly = '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: Setup.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), placeholderOnly)
    const result = await runCli(['get-release-notes'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
  })

  it('exits 1 when file not found', async () => {
    const result = await runCli(['get-release-notes'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
  })

  it('prints notes for a specific version argument', async () => {
    const multi = '# Test Changelog\n\n## 2.0.0 - 2024-06-01\n- Added: New feature.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), multi)
    const result = await runCli(['get-release-notes', '1.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Initial release/)
    assert(!result.stdout.includes('New feature'))
  })

  it('exits 1 when specified version is not found', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['get-release-notes', '9.9.9'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
  })

  it('skips the placeholder and prints notes for the topmost release', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['get-release-notes'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Initial release/)
    assert(!result.stdout.includes('Setup layout configuration tracking bounds'))
  })
})

describe('flatlog date-first versionPattern', () => {
  let testDir

  const DATE_FIRST_CHANGELOG = `# Test Changelog

2026-07-23 - version 2.0.4
- Fixed: Something.
`

  const DATE_FIRST_WITH_PLACEHOLDER = `# Test Changelog

YYYY-MM-DD - version X.X.X
- Added: Setup.

2026-07-23 - version 2.0.4
- Fixed: Something.
`

  beforeEach(() => {
    testDir = tmpTestDir('date-first')
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ versionPattern: 'YYYY-MM-DD - version {{version}}' }))
  })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('validate exits 0 when date placeholder comes before version placeholder', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), DATE_FIRST_CHANGELOG)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('validate reports invalid date, not invalid version, for a bad calendar date', async () => {
    const badDate = '# Test Changelog\n\n2024-13-45 - version 2.0.4\n- Fixed: Something.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), badDate)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /Invalid date: 2024-13-45/.test(e.message)))
  })

  it('get-version prints the version, not the date', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), DATE_FIRST_CHANGELOG)
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.trim(), '2.0.4')
  })

  it('get-release-notes returns the correct release body', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), DATE_FIRST_CHANGELOG)
    const result = await runCli(['get-release-notes'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Fixed: Something/)
  })

  it('release exits 1 when the version already exists', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), DATE_FIRST_WITH_PLACEHOLDER)
    const result = await runCli(['release', '2.0.4'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /already exists/)
  })
})

describe('flatlog semver handling', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('semver') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('exits 0 for correctly ordered prereleases', async () => {
    const ordered = '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Added: Final.\n\n## 1.0.0-beta.10 - 2023-12-01\n- Added: B10.\n\n## 1.0.0-beta.2 - 2023-11-01\n- Added: B2.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), ordered)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('exits 1 for out-of-order prereleases', async () => {
    const bad = '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Added: Final.\n\n## 1.0.0-beta.2 - 2023-12-01\n- Added: B2.\n\n## 1.0.0-beta.10 - 2023-11-01\n- Added: B10.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), bad)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /out of order/.test(e.message)))
  })

  it('exits 1 for out-of-order numeric prerelease identifiers', async () => {
    const bad = '# Test Changelog\n\n## 1.0.0-2 - 2024-01-01\n- Added: Two.\n\n## 1.0.0-10 - 2023-12-01\n- Added: Ten.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), bad)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /out of order/.test(e.message)))
  })

  it('treats v-prefixed and plain versions as duplicates', async () => {
    const duped = '# Test Changelog\n\n## v1.0.0 - 2024-06-01\n- Added: One.\n\n## 1.0.0 - 2024-01-01\n- Added: One again.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), duped)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /more than once/.test(e.message)))
    assert.strictEqual(parsed.metadata.releasesChecked, 1)
  })

  it('validate <version> matches ignoring the v prefix', async () => {
    const vPrefixed = '# Test Changelog\n\n## v2.0.0 - 2024-06-01\n- Added: Two.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), vPrefixed)
    const result = await runCli(['validate', '2.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('exits 1 for a version header with leading zeros (strict semver)', async () => {
    const leadingZero = '# Test Changelog\n\n## 01.0.0 - 2024-01-01\n- Added: One.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), leadingZero)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /Invalid version header/.test(e.message)))
  })

  it('exits 0 for a hyphenated prerelease identifier in a header', async () => {
    const hyphenated = '# Test Changelog\n\n## 1.0.0-alpha-1 - 2024-01-01\n- Added: One.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), hyphenated)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('exits 0 for build metadata in a header', async () => {
    const withBuild = '# Test Changelog\n\n## 1.0.0+build.1 - 2024-01-01\n- Added: One.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), withBuild)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('get-version preserves the raw v-prefixed version', async () => {
    const vPrefixed = '# Test Changelog\n\n## v2.0.0 - 2024-06-01\n- Added: Two.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), vPrefixed)
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.trim(), 'v2.0.0')
  })

  it('release rejects leading-zero versions', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '01.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Invalid version "01\.0\.0"/)
  })

  it('release rejects a version with surrounding whitespace', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', ' 1.1.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Invalid version " 1\.1\.0"/)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), CHANGELOG_WITH_PLACEHOLDER)
  })

  it('release accepts a hyphenated prerelease identifier', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '1.1.0-alpha-1'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.match(content, /## 1\.1\.0-alpha-1 - \d{4}-\d{2}-\d{2}/)
  })

  it('get-release-notes finds a v-prefixed release by its plain version', async () => {
    const vPrefixed = '# Test Changelog\n\n## v2.0.0 - 2024-06-01\n- Added: Two.\n\n## 1.0.0 - 2024-01-01\n- Added: One.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), vPrefixed)
    const result = await runCli(['get-release-notes', '2.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Added: Two\./)
    assert(!result.stdout.includes('Added: One.'))
  })
})

describe('flatlog ordering and indentation guards', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('guards') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('release rejects a version older than the current release', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '0.9.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /older than the current release 1\.0\.0/)
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.match(content, /## X\.X\.X - YYYY-MM-DD/)
  })

  it('release still accepts a version newer than the current release', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '2.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('release of a prerelease newer than the current release is allowed', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '2.0.0-beta.1'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('exits 1 for a single-space indented bullet', async () => {
    const sneaky = '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n - Added: Sneaky\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), sneaky)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /[Ii]ndented bullets/.test(e.message)))
  })

  it('exits 1 for an indented version header', async () => {
    const indentedHeader = '# Test Changelog\n\n  ## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), indentedHeader)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /[Ii]ndented version headers/.test(e.message)))
  })

  it('exits 1 for an indented unreleased placeholder', async () => {
    const indentedPlaceholder = '# Test Changelog\n\n  ## X.X.X - YYYY-MM-DD\n- Added: Wip.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), indentedPlaceholder)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /[Ii]ndented version headers/.test(e.message)))
  })
})

describe('flatlog --stable', () => {
  let testDir

  const MIXED = '# Test Changelog\n\n## 3.0.0-beta.1 - 2024-07-01\n- Added: Beta feature.\n\n## 2.5.0 - 2024-06-01\n- Added: Stable feature.\n'
  const PRERELEASE_ONLY = '# Test Changelog\n\n## 1.0.0-rc.1 - 2024-01-01\n- Added: Only prerelease.\n'

  beforeEach(() => { testDir = tmpTestDir('stable') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('get-version returns the topmost version (including prerelease) by default', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), MIXED)
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.trim(), '3.0.0-beta.1')
  })

  it('get-version --stable returns the highest non-prerelease', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), MIXED)
    const result = await runCli(['get-version', '--stable'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.trim(), '2.5.0')
  })

  it('get-version --stable exits 1 when only prereleases exist', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), PRERELEASE_ONLY)
    const result = await runCli(['get-version', '--stable'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
  })

  it('get-release-notes returns the topmost release notes by default', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), MIXED)
    const result = await runCli(['get-release-notes'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Beta feature\./)
    assert(!result.stdout.includes('Stable feature.'))
  })

  it('get-release-notes --stable returns the stable release notes', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), MIXED)
    const result = await runCli(['get-release-notes', '--stable'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Stable feature\./)
    assert(!result.stdout.includes('Beta feature.'))
  })

  it('get-version preserves build metadata as written', async () => {
    const withBuild = '# Test Changelog\n\n## 1.2.3+build.5 - 2024-01-01\n- Added: One.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), withBuild)
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.trim(), '1.2.3+build.5')
  })

  it('--stable is a recognized flag (not an unknown option)', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), MIXED)
    const result = await runCli(['get-version', '--stable'], { cwd: testDir })
    assert(!/Unknown option/.test(result.stderr))
  })
})

describe('flatlog option scoping and argument errors', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('scoping') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('get-release-notes reports an invalid version argument', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['get-release-notes', 'not-a-version'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Invalid version "not-a-version"/)
  })

  it('rejects --json on get-version', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['get-version', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /--json.*not supported by the "get-version" command/)
  })

  it('rejects --quiet on get-version', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['get-version', '--quiet'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /--quiet.*not supported by the "get-version" command/)
  })

  it('rejects --stable on validate', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--stable'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /--stable.*not supported by the "validate" command/)
  })

  it('rejects --dry-run on validate', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--dry-run'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /--dry-run.*not supported by the "validate" command/)
  })

  it('exits 1 with a hint when no command is given', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli([], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /No command given/)
  })

  it('exits 1 when only a flag is given (no implicit validate)', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /No command given/)
  })
})

describe('flatlog enforcePrefixOrder', () => {
  let testDir

  const JUMBLED = `# Test Changelog

## 2.0.0 - 2024-06-01
- Fixed: A fix.
- Added: A feature.
- Changed: A tweak.

## 1.0.0 - 2024-01-01
- Initial release
`

  const ORDERED = `# Test Changelog

## 2.0.0 - 2024-06-01
- Added: A feature.
- Changed: A tweak.
- Fixed: A fix.

## 1.0.0 - 2024-01-01
- Initial release
`

  const enableOrder = () => fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ enforcePrefixOrder: true }))

  beforeEach(() => { testDir = tmpTestDir('prefix-order') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  const disableOrder = () => fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ enforcePrefixOrder: false }))

  it('enforces bullet order by default', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), JUMBLED)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
  })

  it('bullet appends in the order added when disabled', async () => {
    disableOrder()
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    for (const text of ['Fixed: First', 'Added: Second', 'Fixed: Third']) {
      const result = await runCli(['bullet', text], { cwd: testDir })
      assert.strictEqual(result.code, 0, result.stderr)
    }
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert(content.includes('## X.X.X - YYYY-MM-DD\n- Fixed: First\n- Added: Second\n- Fixed: Third\n\n## 1.0.0'))
  })

  it('ignores bullet order when disabled', async () => {
    disableOrder()
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), JUMBLED)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('accepts grouped bullets when enabled', async () => {
    enableOrder()
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), ORDERED)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('rejects a jumbled block when enabled', async () => {
    enableOrder()
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), JUMBLED)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => /Bullet "Added:" is out of order/.test(e.message)))
  })

  it('flags every bullet that trails a later group', async () => {
    enableOrder()
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), JUMBLED)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.errors.filter(e => /out of order/.test(e.message)).length, 2)
  })

  it('resets the expectation at each block boundary', async () => {
    enableOrder()
    const twoBlocks = '# Test Changelog\n\n## 2.0.0 - 2024-06-01\n- Fixed: Only a fix.\n\n## 1.0.0 - 2024-01-01\n- Added: Only a feature.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), twoBlocks)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('applies to the unreleased placeholder block', async () => {
    enableOrder()
    const placeholderJumbled = '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Fixed: A fix.\n- Added: A feature.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), placeholderJumbled)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.success, false)
    assert(parsed.errors.some(e => /out of order/.test(e.message)))
  })

  it('exempts the initial-release line', async () => {
    enableOrder()
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('follows the order of allowedPrefixes', async () => {
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ enforcePrefixOrder: true, allowedPrefixes: ['Fixed:', 'Added:'] }))
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Fixed: A fix.\n- Added: A feature.\n')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('warns and keeps the default when the value is not a boolean', async () => {
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ enforcePrefixOrder: 'yes' }))
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), JUMBLED)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /enforcePrefixOrder.*expects boolean/)
  })

  it('bullet inserts at the end of its prefix group when enabled', async () => {
    enableOrder()
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: First.\n- Fixed: A fix.\n\n## 1.0.0 - 2024-01-01\n- Added: Old.\n')
    await runCli(['bullet', 'Fixed: Another fix.'], { cwd: testDir })
    await runCli(['bullet', 'Added: Second.'], { cwd: testDir })
    await runCli(['bullet', 'Changed: A tweak.'], { cwd: testDir })
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.strictEqual(content, '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: First.\n- Added: Second.\n- Changed: A tweak.\n- Fixed: A fix.\n- Fixed: Another fix.\n\n## 1.0.0 - 2024-01-01\n- Added: Old.\n')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('bullet inserts directly under the placeholder when no earlier group exists', async () => {
    enableOrder()
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Fixed: A fix.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
    await runCli(['bullet', 'Added: A feature.'], { cwd: testDir })
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.match(content, /## X\.X\.X - YYYY-MM-DD\n- Added: A feature\.\n- Fixed: A fix\.\n/)
  })
})

describe('flatlog validate --fix', () => {
  let testDir
  const changelogPath = () => path.join(testDir, 'CHANGELOG.md')

  beforeEach(() => { testDir = tmpTestDir('fix') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('reorders bullets in every block and exits 0', async () => {
    fs.writeFileSync(changelogPath(), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Fixed: C.\n- Added: D.\n\n## 1.0.0 - 2024-01-01\n- Fixed: A.\n- Changed: B.\n')
    const result = await runCli(['validate', '--fix'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /Bullet order fixed/)
    assert.strictEqual(fs.readFileSync(changelogPath(), 'utf8'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: D.\n- Fixed: C.\n\n## 1.0.0 - 2024-01-01\n- Changed: B.\n- Fixed: A.\n')
  })

  it('keeps the original order within a prefix group', async () => {
    fs.writeFileSync(changelogPath(), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Fixed: First.\n- Added: X.\n- Fixed: Second.\n')
    await runCli(['validate', '--fix'], { cwd: testDir })
    assert.strictEqual(fs.readFileSync(changelogPath(), 'utf8'), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Added: X.\n- Fixed: First.\n- Fixed: Second.\n')
  })

  it('leaves invalid, indented and blank lines in place and still reports them', async () => {
    fs.writeFileSync(changelogPath(), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Fixed: A.\n- Bogus: b.\n\n- Added: C.\n  - Added: Nested.\n')
    const result = await runCli(['validate', '--fix', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.strictEqual(fs.readFileSync(changelogPath(), 'utf8'), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Fixed: A.\n- Bogus: b.\n\n- Added: C.\n  - Added: Nested.\n')
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.filter(e => /out of order/.test(e.message)).length === 1)
    assert(parsed.errors.some(e => /Invalid prefix/.test(e.message)))
    assert(parsed.errors.some(e => /Indented bullets/.test(e.message)))
  })

  it('does not write when already ordered', async () => {
    fs.writeFileSync(changelogPath(), VALID_CHANGELOG)
    const before = fs.statSync(changelogPath()).mtimeMs
    const result = await runCli(['validate', '--fix'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.doesNotMatch(result.stdout, /Bullet order fixed/)
    assert.strictEqual(fs.statSync(changelogPath()).mtimeMs, before)
  })

  it('is a no-op when enforcePrefixOrder is disabled', async () => {
    const jumbled = '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Fixed: A.\n- Added: B.\n'
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ enforcePrefixOrder: false }))
    fs.writeFileSync(changelogPath(), jumbled)
    const result = await runCli(['validate', '--fix'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(fs.readFileSync(changelogPath(), 'utf8'), jumbled)
  })

  it('keeps --json output pure JSON', async () => {
    fs.writeFileSync(changelogPath(), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Fixed: A.\n- Added: B.\n')
    const result = await runCli(['validate', '--fix', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(JSON.parse(result.stdout).success, true)
  })

  it('does not sort across a malformed header', async () => {
    fs.writeFileSync(changelogPath(), '# Test Changelog\n\n## 2.0.0 - 2024-06-01\n- Fixed: A.\n\n## 1.0 - 2024-01-01\n- Added: B.\n')
    await runCli(['validate', '--fix'], { cwd: testDir })
    const content = fs.readFileSync(changelogPath(), 'utf8')
    assert.match(content, /## 2\.0\.0 - 2024-06-01\n- Fixed: A\.\n\n## 1\.0 - 2024-01-01\n- Added: B\./)
  })

  it('does not sort across an indented header', async () => {
    fs.writeFileSync(changelogPath(), '# Test Changelog\n\n## 2.0.0 - 2024-06-01\n- Fixed: A.\n\n  ## 1.0.0 - 2024-01-01\n- Added: B.\n')
    await runCli(['validate', '--fix'], { cwd: testDir })
    const content = fs.readFileSync(changelogPath(), 'utf8')
    assert.match(content, /## 2\.0\.0 - 2024-06-01\n- Fixed: A\.\n\n {2}## 1\.0\.0 - 2024-01-01\n- Added: B\./)
  })

  it('rejects --fix on other commands', async () => {
    fs.writeFileSync(changelogPath(), VALID_CHANGELOG)
    const result = await runCli(['get-version', '--fix'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /--fix.*not supported by the "get-version" command/)
  })
})

describe('flatlog validate title and release gates', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('title-gate') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('exits 1 when the file starts with a version header', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '## 1.0.0 - 2024-01-01\n- Initial release\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => /File must start with a valid title\./.test(e.message)))
  })

  it('exits 1 for a 0-byte file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => /Title not found\./.test(e.message)))
  })

  it('exits 1 when the title appears after a release header', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '## 1.0.0 - 2024-01-01\n- Initial release\n\n# Test Changelog\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => /File must start with a valid title\./.test(e.message)))
    assert(!parsed.errors.some(e => /Title not found\.|Duplicate title found\./.test(e.message)))
  })

  it('reports only the start-of-file error when the title is missing', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '## 1.0.0 - 2024-01-01\n- Initial release\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.errors.length, 1)
    assert.match(parsed.errors[0].message, /File must start with a valid title\./)
  })

  it('does not treat a bullet containing the title pattern as a title', async () => {
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ titlePattern: 'Changelog' }))
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Added: Changelog in a bullet.\n')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('still reports a duplicate title lower in the file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Initial release\n\n# Test Changelog\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => /Duplicate title found\./.test(e.message)))
  })

  it('exits 1 with a mismatch when a version is expected but no releases exist', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n')
    const result = await runCli(['validate', '1.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /no releases/)
  })
})

describe('flatlog calendar dates', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('calendar') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  for (const date of ['2024-02-30', '2023-02-29', '2024-04-31']) {
    it(`rejects the impossible date ${date}`, async () => {
      fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), `# Test Changelog\n\n## 1.0.0 - ${date}\n- Initial release\n`)
      const result = await runCli(['validate', '--json'], { cwd: testDir })
      assert.strictEqual(result.code, 1)
      const parsed = JSON.parse(result.stdout)
      assert(parsed.errors.some(e => /Invalid date/.test(e.message)))
    })
  }

  it('accepts the leap day 2024-02-29', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 1.0.0 - 2024-02-29\n- Initial release\n')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })
})

describe('flatlog bullet text guards', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('bullet-text') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('rejects a bullet with an empty body and leaves the file unchanged', async () => {
    const original = '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: Existing.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), original)
    const result = await runCli(['bullet', 'Fixed: '], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Bullet text is empty\./)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), original)
  })

  it('trims surrounding whitespace from the bullet text', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: Existing.\n')
    const result = await runCli(['bullet', '  Fixed: X  '], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), /\n- Fixed: X\n/)
  })

  it('validate reports an empty bullet body distinctly', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Fixed: \n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => /Bullet text is empty\./.test(e.message)))
  })
})

describe('flatlog write commands refuse invalid files', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('write-guard') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('bullet rejects text containing a line break', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['bullet', 'Fixed:\n## 0.0.1 - 2020-01-01'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Bullet text must be a single line\./)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), CHANGELOG_WITH_PLACEHOLDER)
  })

  it('bullet refuses a file without a title', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), 'hello\n')
    const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /File must start with a valid title\./)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), 'hello\n')
  })

  it('bullet refuses when the unreleased block sits below a release', async () => {
    const misplaced = '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Initial release\n\n## X.X.X - YYYY-MM-DD\n- Added: Pending.\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), misplaced)
    const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Unreleased block must be at the top/)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), misplaced)
  })

  it('release refuses a file with validation errors', async () => {
    const broken = '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Bogus: x\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), broken)
    const result = await runCli(['release', '2.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Invalid prefix/)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), broken)
  })

  it('next refuses a file with validation errors', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), 'hello\n')
    const result = await runCli(['next'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /is invalid/)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), 'hello\n')
  })
})

describe('flatlog empty releases', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('empty-release') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('reports a release with no bullets between two releases', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 2.0.0 - 2024-02-01\n- Fixed: X\n\n## 1.1.0 - 2024-01-15\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert.deepStrictEqual(parsed.errors, [{ line: 6, message: 'Release 1.1.0 has no entries.' }])
  })

  it('reports the last release when it has no bullets', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /CHANGELOG\.md:3: error: Release 1\.0\.0 has no entries\./)
  })

  it('does not report an empty unreleased block as an empty release', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
  })

  it('reports only the indentation error when a release has only indented bullets', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n  - Initial release\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => /Indented bullets/.test(e.message)))
    assert(!parsed.errors.some(e => /has no entries/.test(e.message)))
  })

  it('bullet refuses a changelog with an empty release', async () => {
    const original = '# Test Changelog\n\n## 1.1.0 - 2024-01-15\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), original)
    const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Release 1\.1\.0 has no entries\./)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), original)
  })
})

describe('flatlog read commands refuse invalid files', () => {
  let testDir
  const BOGUS = '# Test Changelog\n\n## 1.1.0 - 2024-02-01\n- Bogus: x\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'

  beforeEach(() => { testDir = tmpTestDir('read-guard') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('get-version refuses a file with validation errors', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), BOGUS)
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.strictEqual(result.stdout, '')
    assert.match(result.stderr, /CHANGELOG\.md:4: error: Invalid prefix/)
    assert.match(result.stderr, /is invalid/)
  })

  it('get-release-notes refuses a file with validation errors', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), BOGUS)
    const result = await runCli(['get-release-notes', '1.1.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.strictEqual(result.stdout, '')
    assert.match(result.stderr, /Invalid prefix/)
  })

  it('get-release-notes refuses even when the broken line is in another release', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), BOGUS)
    const result = await runCli(['get-release-notes', '1.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.strictEqual(result.stdout, '')
  })

  it('warnings do not block get-version', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), `# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Fixed: ${'X'.repeat(130)}\n`)
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.trim(), '1.0.0')
  })

  it('an unreleased block does not block get-release-notes', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['get-release-notes'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stdout.trim(), '- Initial release')
  })
})

describe('flatlog enforceCapitalization', () => {
  let testDir
  const withBullet = (bullet) => `# Test Changelog\n\n## 1.0.0 - 2024-01-01\n${bullet}\n`

  beforeEach(() => { testDir = tmpTestDir('capitalization') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  for (const bullet of ['- Fixed: Crash on launch', '- Fixed: iOS crash', '- Fixed: macOS build', '- Fixed: jQuery conflict', '- Fixed: `npm ci` fails', '- Fixed: 404 errors', '- Fixed: सुधार', '- Fixed: 3rd-party hooks', '- Fixed: --dry-run output', '- Fixed: (regression) crash']) {
    it(`passes ${bullet}`, async () => {
      fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), withBullet(bullet))
      const result = await runCli(['validate'], { cwd: testDir })
      assert.strictEqual(result.code, 0, result.stderr)
    })
  }

  for (const bullet of ['- Fixed: crash on launch', '- Fixed: npm ci fails', '- Fixed: été update', '- Fixed: v2 API removed', '- Fixed: e.g. typo']) {
    it(`fails ${bullet}`, async () => {
      fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), withBullet(bullet))
      const result = await runCli(['validate', '--json'], { cwd: testDir })
      assert.strictEqual(result.code, 1)
      const parsed = JSON.parse(result.stdout)
      assert.deepStrictEqual(parsed.errors, [{ line: 4, message: 'Bullet text must not start with a lowercase word.' }])
    })
  }

  it('bullet rejects lowercase text and leaves the file unchanged', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['bullet', 'Fixed: typo'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Bullet text must not start with a lowercase word\./)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), CHANGELOG_WITH_PLACEHOLDER)
  })

  it('false allows lowercase text in validate and bullet', async () => {
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ enforceCapitalization: false }))
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), withBullet('- Fixed: crash on launch'))
    const validate = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(validate.code, 0, validate.stderr)
    const bullet = await runCli(['bullet', 'Fixed: typo'], { cwd: testDir })
    assert.strictEqual(bullet.code, 0, bullet.stderr)
  })

  it('a non-boolean value warns and keeps the rule on', async () => {
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ enforceCapitalization: 'no' }))
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), withBullet('- Fixed: crash on launch'))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Config "enforceCapitalization" expects boolean, got string/)
  })
})

describe('flatlog initial release placement', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('initial-release') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('rejects the initial-release bullet in a newer release', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 2.0.0 - 2024-02-01\n- Initial release\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert.deepStrictEqual(parsed.errors, [{ line: 4, message: '"Initial release" is allowed only in the oldest release.' }])
  })

  it('rejects the initial-release bullet in the unreleased block when releases exist', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Initial release\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => e.line === 4 && /allowed only in the oldest release/.test(e.message)))
  })

  it('accepts the initial-release bullet in an unreleased block with no releases', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Initial release\n')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
  })

  it('uses the configured initialReleaseText in the message', async () => {
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ initialReleaseText: 'First version' }))
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 2.0.0 - 2024-02-01\n- First version\n\n## 1.0.0 - 2024-01-01\n- First version\n')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /CHANGELOG\.md:4: error: "First version" is allowed only in the oldest release\./)
  })
})

describe('flatlog prefix spacing', () => {
  let testDir
  const withBullet = (bullet) => `# Test Changelog\n\n## 1.0.0 - 2024-01-01\n${bullet}\n`

  beforeEach(() => { testDir = tmpTestDir('prefix-spacing') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  for (const [name, bullet] of [['a tab', '- Fixed:\tCrash'], ['two spaces', '- Fixed:  Crash'], ['a space and a tab', '- Fixed: \tCrash']]) {
    it(`validate rejects ${name} after the prefix`, async () => {
      fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), withBullet(bullet))
      const result = await runCli(['validate', '--json'], { cwd: testDir })
      assert.strictEqual(result.code, 1)
      const parsed = JSON.parse(result.stdout)
      assert.deepStrictEqual(parsed.errors, [{ line: 4, message: 'Use exactly one space after the prefix.' }])
    })
  }

  it('validate still reports a missing space as an invalid prefix', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), withBullet('- Fixed:Crash'))
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => /Invalid prefix/.test(e.message)))
  })

  it('bullet rejects a tab after the prefix and leaves the file unchanged', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['bullet', 'Fixed:\tCrash'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Use exactly one space after the prefix\./)
    assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), CHANGELOG_WITH_PLACEHOLDER)
  })
})

describe('flatlog empty unreleased block', () => {
  let testDir
  const EMPTY_PLACEHOLDER = '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'

  beforeEach(() => { testDir = tmpTestDir('empty-placeholder') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('validate warns and still exits 0', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), EMPTY_PLACEHOLDER)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    const parsed = JSON.parse(result.stdout)
    assert.deepStrictEqual(parsed.errors, [])
    assert.deepStrictEqual(parsed.warnings, [{ line: 3, message: 'Unreleased block is empty.' }])
  })

  it('validate warns about an empty unreleased block at the end of the file', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /CHANGELOG\.md:3: warning: Unreleased block is empty\./)
  })

  it('validate does not warn when the unreleased block has bullets', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const parsed = JSON.parse(result.stdout)
    assert.deepStrictEqual(parsed.warnings, [])
  })

  it('the warning does not block bullet', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), EMPTY_PLACEHOLDER)
    const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
  })
})

describe('flatlog small fixes', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('small-fixes') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  for (const value of [-5, 0, 80.5]) {
    it(`warns on maxLineLength ${value} and uses the default`, async () => {
      fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ maxLineLength: value }))
      fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
      const result = await runCli(['validate'], { cwd: testDir })
      assert.strictEqual(result.code, 0)
      assert.match(result.stderr, /Config "maxLineLength" must be a positive whole number\. Using default\./)
      assert.doesNotMatch(result.stderr, /Line too long/)
    })
  }

  for (const args of [['validate', '--file'], ['validate', '-f'], ['validate', '--file='], ['init', '--file'], ['validate', '--file', '--json']]) {
    it(`${args.join(' ')} exits 1 with a missing-value error`, async () => {
      fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
      const result = await runCli(args, { cwd: testDir })
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /Option "--file" requires a value\./)
    })
  }

  it('init prints the created file name', async () => {
    const result = await runCli(['init'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(stripVTControlCharacters(result.stdout), '✔ Created CHANGELOG.md.\n')
  })

  it('init with --file prints the given file name', async () => {
    const result = await runCli(['init', '--file', 'CHANGES.md'], { cwd: testDir })
    assert.match(result.stdout, /Created CHANGES\.md\./)
  })
})

describe('flatlog config and CLI crash guards', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('guards-config') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('warns and falls back when allowedPrefixes has a non-string entry', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ allowedPrefixes: ['Added:', 5] }))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /allowedPrefixes.*non-empty strings/)
    assert.doesNotMatch(result.stderr, /at Object|TypeError/)
  })

  it('warns and falls back when bulletSign is empty', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ bulletSign: '' }))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /bulletSign.*cannot be empty/)
  })

  it('rejects a repeated --file on validate', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--file', 'a.md', '--file', 'b.md'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /--file.*more than once/)
    assert.doesNotMatch(result.stderr, /TypeError|at /)
  })

  it('rejects a repeated --file on init', async () => {
    const result = await runCli(['init', '--file', 'a.md', '--file', 'b.md'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /--file.*more than once/)
    assert(!fs.existsSync(path.join(testDir, 'a.md')))
  })

  it('init refuses when titlePattern does not match the default title', async () => {
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ titlePattern: '^# (Changes|History)$' }))
    const result = await runCli(['init'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /titlePattern.*does not match/)
    assert(!fs.existsSync(path.join(testDir, 'CHANGELOG.md')))
  })
})

describe('flatlog diagnostics', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('diagnostics') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('reports exactly one error for a malformed header followed by a bullet', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 1.0 - 2024-01-01\n- Added: One.\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert.strictEqual(parsed.errors.length, 1)
    assert.match(parsed.errors[0].message, /Invalid version header/)
  })

  it('still checks version order across a malformed header', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 2.0.0 - 2024-02-01\n- Added: Two.\n\n## 1.0 - 2024-01-15\n- Added: One.\n\n## 3.0.0 - 2024-01-01\n- Added: Three.\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    const parsed = JSON.parse(result.stdout)
    assert(parsed.errors.some(e => /Version 3\.0\.0 is out of order \(should come before 2\.0\.0\)\./.test(e.message)))
  })

  it('get-version writes a message to stderr and nothing to stdout when there are no releases', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n')
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /No releases found/)
    assert.strictEqual(result.stdout, '')
  })

  it('get-release-notes names the missing version on stderr', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['get-release-notes', '9.9.9'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Version 9\.9\.9 not found/)
    assert.strictEqual(result.stdout, '')
  })

  it('get-version --stable reports when no stable release exists', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## 1.0.0-rc.1 - 2024-01-01\n- Added: Only prerelease.\n')
    const result = await runCli(['get-version', '--stable'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /No stable release found/)
  })

  it('help mentions -- for bullet text', async () => {
    const result = await runCli(['--help'])
    assert.match(result.stdout, /Use -- before/)
  })
})

describe('flatlog unexpected arguments', () => {
  let testDir

  beforeEach(() => {
    testDir = tmpTestDir('extra-args')
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
  })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  for (const args of [['validate', '1.0.0', 'junk'], ['next', 'junk'], ['get-version', 'junk'], ['get-release-notes', '1.0.0', 'junk'], ['release', '1.1.0', 'junk'], ['bullet', 'Fixed:', 'Typo'], ['init', '1.0.0', 'junk', '--file', 'NEW.md']]) {
    it(`${args.join(' ')} exits 1 and changes nothing`, async () => {
      const result = await runCli(args, { cwd: testDir })
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /Unexpected argument "(junk|Typo)"/)
      assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), VALID_CHANGELOG)
      assert(!fs.existsSync(path.join(testDir, 'NEW.md')))
    })
  }

  it('get-release-notes rejects --stable with a version', async () => {
    const result = await runCli(['get-release-notes', '1.0.0', '--stable'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /"--stable" cannot be combined with a version/)
  })

  it('validate <version> prints the version as given', async () => {
    const result = await runCli(['validate', 'v1.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /checked v1\.0\.0\)/)
  })
})

describe('flatlog block spacing', () => {
  let testDir
  const tight = '# Test Changelog\n## 1.0.0 - 2024-01-01\n- Initial release\n'

  beforeEach(() => {
    testDir = tmpTestDir('spacing')
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), tight)
  })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('bullet leaves a blank line before the next release when the title has none after it', async () => {
    const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.strictEqual(content, '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Fixed: Typo\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
  })

  it('next leaves a blank line before the next release when the title has none after it', async () => {
    const result = await runCli(['next'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.strictEqual(content, '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
  })

  it('bullet adds no extra blank line when one already follows the title', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.strictEqual(content, '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Fixed: Typo\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
  })
})

describe('flatlog byte preservation', () => {
  let testDir
  const changelogPath = () => path.join(testDir, 'CHANGELOG.md')
  const writeBytes = (bytes) => fs.writeFileSync(changelogPath(), Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'utf8'))
  const readBytes = () => fs.readFileSync(changelogPath())

  // Mixed endings: title and placeholder use CRLF, everything else LF.
  const MIXED = '# Test Changelog\r\n\n## X.X.X - YYYY-MM-DD\r\n- Fixed: B.\n- Added: A.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
  const MIXED_RELEASED = '# Test Changelog\r\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
  // Latin-1 "é" (0xE9) is not valid UTF-8.
  const latin1 = (text) => Buffer.from(text.replace('é', 'é'), 'latin1')
  const INVALID_PLACEHOLDER = latin1('# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Fixed: Café.\n- Added: A.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')

  beforeEach(() => { testDir = tmpTestDir('bytes') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  describe('line endings', () => {
    it('bullet keeps mixed terminators and inserts with CRLF', async () => {
      writeBytes('# Test Changelog\r\n\n## X.X.X - YYYY-MM-DD\r\n- Added: A.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
      const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
      assert.strictEqual(result.code, 0)
      assert.deepStrictEqual(readBytes(), Buffer.from('# Test Changelog\r\n\n## X.X.X - YYYY-MM-DD\r\n- Added: A.\n- Fixed: Typo\r\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'))
    })

    it('release keeps mixed terminators', async () => {
      writeBytes('# Test Changelog\r\n\n## X.X.X - YYYY-MM-DD\r\n- Added: A.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
      const result = await runCli(['release', '1.1.0'], { cwd: testDir })
      assert.strictEqual(result.code, 0)
      const out = readBytes().toString('utf8')
      assert.match(out, /^# Test Changelog\r\n\n## 1\.1\.0 - \d{4}-\d{2}-\d{2}\r\n- Added: A\.\n\n## 1\.0\.0 - 2024-01-01\n- Initial release\n$/)
    })

    it('next keeps mixed terminators and inserts with CRLF', async () => {
      writeBytes(MIXED_RELEASED)
      const result = await runCli(['next'], { cwd: testDir })
      assert.strictEqual(result.code, 0)
      assert.deepStrictEqual(readBytes(), Buffer.from('# Test Changelog\r\n\r\n## X.X.X - YYYY-MM-DD\r\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'))
    })

    it('validate --fix keeps mixed terminators in their line slots', async () => {
      writeBytes(MIXED)
      const result = await runCli(['validate', '--fix'], { cwd: testDir })
      assert.strictEqual(result.code, 0)
      assert.deepStrictEqual(readBytes(), Buffer.from('# Test Changelog\r\n\n## X.X.X - YYYY-MM-DD\r\n- Added: A.\n- Fixed: B.\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'))
    })

    it('bullet appended after a last line without newline keeps no trailing newline', async () => {
      writeBytes('# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: A.')
      const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
      assert.strictEqual(result.code, 0)
      assert.deepStrictEqual(readBytes(), Buffer.from('# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: A.\n- Fixed: Typo'))
    })

    it('release keeps a missing trailing newline missing', async () => {
      writeBytes('# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: A.')
      await runCli(['release', '1.0.0'], { cwd: testDir })
      assert(!readBytes().toString('utf8').endsWith('\n'))
    })

    it('refuses a CR-only file and leaves bytes unchanged', async () => {
      const original = '# Test Changelog\r\r## X.X.X - YYYY-MM-DD\r- Added: A.\r'
      writeBytes(original)
      const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
      assert.strictEqual(result.code, 1)
      assert.deepStrictEqual(readBytes(), Buffer.from(original))
    })

    const ordered = MIXED.replace('- Fixed: B.\n- Added: A.', '- Added: A.\n- Fixed: B.')
    for (const [label, text] of [['LF', ordered.replaceAll('\r\n', '\n')], ['CRLF', ordered.replace(/\r?\n/g, '\r\n')], ['mixed', ordered]]) {
      it(`--dry-run output equals the written bytes (${label})`, async () => {
        for (const args of [['bullet', 'Fixed: Typo'], ['release', '2.0.0']]) {
          writeBytes(text)
          const dry = await runCli([...args, '--dry-run'], { cwd: testDir })
          assert.strictEqual(dry.code, 0)
          await runCli(args, { cwd: testDir })
          assert.strictEqual(dry.stdout, readBytes().toString('utf8'))
        }
      })
    }
  })

  describe('encoding', () => {
    it('validate reports invalid UTF-8', async () => {
      writeBytes(INVALID_PLACEHOLDER)
      const result = await runCli(['validate'], { cwd: testDir })
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /Not valid UTF-8\./)
    })

    it('validate --json reports invalid UTF-8 in errors', async () => {
      writeBytes(INVALID_PLACEHOLDER)
      const result = await runCli(['validate', '--json'], { cwd: testDir })
      assert.strictEqual(result.code, 1)
      const report = JSON.parse(result.stdout)
      assert(report.errors.some(e => e.message === 'Not valid UTF-8.'))
    })

    for (const args of [['bullet', 'Fixed: Typo'], ['release', '2.0.0'], ['validate', '--fix'], ['get-version'], ['get-release-notes']]) {
      it(`${args.join(' ')} refuses invalid UTF-8 and leaves bytes unchanged`, async () => {
        writeBytes(INVALID_PLACEHOLDER)
        const result = await runCli(args, { cwd: testDir })
        assert.strictEqual(result.code, 1)
        assert.match(result.stderr, /Not valid UTF-8\./)
        assert.deepStrictEqual(readBytes(), INVALID_PLACEHOLDER)
      })
    }

    it('next refuses invalid UTF-8 and leaves bytes unchanged', async () => {
      const original = latin1('# Test Changelog\n\n## 1.0.0 - 2024-01-01\n- Added: Café.\n')
      writeBytes(original)
      const result = await runCli(['next'], { cwd: testDir })
      assert.strictEqual(result.code, 1)
      assert.deepStrictEqual(readBytes(), original)
    })

    it('preserves a UTF-8 BOM', async () => {
      writeBytes('﻿# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: A.\n')
      const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
      assert.strictEqual(result.code, 0)
      assert.deepStrictEqual(readBytes().subarray(0, 3), Buffer.from([0xEF, 0xBB, 0xBF]))
    })

    it('preserves multi-byte UTF-8 text', async () => {
      const original = '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: Café 🚀 नेपाली.\n'
      writeBytes(original)
      await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
      assert.deepStrictEqual(readBytes(), Buffer.from(original + '- Fixed: Typo\n'))
    })
  })

  describe('general', () => {
    it('preserves trailing whitespace and tabs on untouched lines', async () => {
      writeBytes('# Test Changelog \t\n\n## X.X.X - YYYY-MM-DD\n- Added: A. \t\n')
      await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
      assert.deepStrictEqual(readBytes(), Buffer.from('# Test Changelog \t\n\n## X.X.X - YYYY-MM-DD\n- Added: A. \t\n- Fixed: Typo\n'))
    })

    it('refused commands leave bytes unchanged', async () => {
      const original = '# Test Changelog\r\n\n## X.X.X - YYYY-MM-DD\n- Bogus: A.\n'
      writeBytes(original)
      for (const args of [['bullet', 'Fixed: Typo'], ['release', '1.0.0'], ['next']]) {
        const result = await runCli(args, { cwd: testDir })
        assert.strictEqual(result.code, 1)
        assert.deepStrictEqual(readBytes(), Buffer.from(original))
      }
    })

    it('read-only commands never modify the file', async () => {
      writeBytes(MIXED_RELEASED)
      const before = fs.statSync(changelogPath()).mtimeMs
      for (const args of [['validate'], ['get-version'], ['get-release-notes']]) {
        const result = await runCli(args, { cwd: testDir })
        assert.strictEqual(result.code, 0)
      }
      assert.deepStrictEqual(readBytes(), Buffer.from(MIXED_RELEASED))
      assert.strictEqual(fs.statSync(changelogPath()).mtimeMs, before)
    })
  })
})

describe('flatlog sectionEndPattern', () => {
  let testDir
  const WP_CONFIG = {
    titlePattern: '^== Changelog ==$',
    versionPattern: '= {{version}} - YYYY-MM-DD =',
    bulletSign: '* ',
    sectionEndPattern: '^== .+ =='
  }
  const HEAD = '=== My Plugin ===\nStable tag: 1.2.0\n\n== Description ==\nText untouched by flatlog.\n* Fixed: B.\n* Added: A.\n\n'
  const TAIL = '== Upgrade Notice ==\n= 1.2.0 - 2026-12-01 =\n= 1.2.0 - 2026-12-01 =\nNot parsed by flatlog.\n'
  const SECTION = '== Changelog ==\n\n= X.X.X - YYYY-MM-DD =\n* Added: Support PHP 8.4\n\n= 1.2.0 - 2026-12-01 =\n* Fixed: Typo in settings\n\n'
  const README = HEAD + SECTION + TAIL
  const readmePath = () => path.join(testDir, 'readme.txt')
  const writeConfig = (overrides = {}) => fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ ...WP_CONFIG, ...overrides }))
  const writeBytes = (text) => fs.writeFileSync(readmePath(), Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8'))
  const readBytes = () => fs.readFileSync(readmePath())
  const run = (args) => runCli([...args, '--file', 'readme.txt'], { cwd: testDir })

  beforeEach(() => {
    testDir = tmpTestDir('section')
    writeConfig()
  })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  describe('commands', () => {
    it('validate passes and ignores content before and after the section', async () => {
      writeBytes(README)
      const result = await run(['validate'])
      assert.strictEqual(result.code, 0, result.stderr)
    })

    it('bullet inserts inside the section only', async () => {
      writeBytes(README)
      const result = await run(['bullet', 'Fixed: Crash'])
      assert.strictEqual(result.code, 0, result.stderr)
      assert.deepStrictEqual(readBytes(), Buffer.from(HEAD + SECTION.replace('* Added: Support PHP 8.4\n', '* Added: Support PHP 8.4\n* Fixed: Crash\n') + TAIL))
    })

    it('release promotes the placeholder inside the section only', async () => {
      writeBytes(README)
      const result = await run(['release', '1.3.0'])
      assert.strictEqual(result.code, 0, result.stderr)
      const out = readBytes().toString('utf8')
      assert(out.startsWith(HEAD))
      assert(out.endsWith(TAIL))
      assert.match(out, /\n= 1\.3\.0 - \d{4}-\d{2}-\d{2} =\n\* Added: Support PHP 8\.4\n/)
    })

    it('next adds an unreleased block after the title', async () => {
      const released = SECTION.replace('= X.X.X - YYYY-MM-DD =\n* Added: Support PHP 8.4\n\n', '')
      writeBytes(HEAD + released + TAIL)
      const result = await run(['next'])
      assert.strictEqual(result.code, 0, result.stderr)
      assert.deepStrictEqual(readBytes(), Buffer.from(HEAD + released.replace('== Changelog ==\n', '== Changelog ==\n\n= X.X.X - YYYY-MM-DD =\n') + TAIL))
    })

    it('get-version and get-release-notes read the section', async () => {
      writeBytes(README.replace('= X.X.X - YYYY-MM-DD =\n* Added: Support PHP 8.4\n\n', ''))
      const version = await run(['get-version'])
      assert.strictEqual(version.stdout.trim(), '1.2.0')
      const notes = await run(['get-release-notes'])
      assert.strictEqual(notes.code, 0, notes.stderr)
      assert.match(notes.stdout, /Typo in settings/)
    })

    it('--dry-run prints the whole file and writes nothing', async () => {
      writeBytes(README)
      const result = await run(['bullet', 'Fixed: Crash', '--dry-run'])
      assert.strictEqual(result.code, 0)
      assert(result.stdout.startsWith(HEAD))
      assert(result.stdout.endsWith(TAIL))
      assert.deepStrictEqual(readBytes(), Buffer.from(README))
    })

    it('validate --fix reorders the section and leaves a prefixed list outside untouched', async () => {
      const unordered = SECTION.replace('* Added: Support PHP 8.4\n', '* Fixed: Z.\n* Added: Support PHP 8.4\n')
      writeBytes(HEAD + unordered + TAIL)
      const result = await run(['validate', '--fix'])
      assert.strictEqual(result.code, 0, result.stderr)
      assert.deepStrictEqual(readBytes(), Buffer.from(HEAD + SECTION.replace('* Added: Support PHP 8.4\n', '* Added: Support PHP 8.4\n* Fixed: Z.\n') + TAIL))
    })
  })

  describe('safety', () => {
    const unorderedOutside = HEAD + SECTION + TAIL

    it('validate --fix writes nothing when the sectionEndPattern key is misspelled', async () => {
      const { sectionEndPattern, ...rest } = WP_CONFIG
      fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ ...rest, sectionEndpattern: sectionEndPattern }))
      writeBytes(unorderedOutside)
      const result = await run(['validate', '--fix'])
      assert.strictEqual(result.code, 1)
      assert.doesNotMatch(result.stdout, /Bullet order fixed/)
      assert.deepStrictEqual(readBytes(), Buffer.from(unorderedOutside))
    })

    it('validate --fix writes nothing when .flatlogrc.json is not valid JSON', async () => {
      fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), '{"titlePattern": "^== Changelog ==$",}')
      const dashed = unorderedOutside.replaceAll('* ', '- ')
      writeBytes(dashed)
      const result = await run(['validate', '--fix'])
      assert.strictEqual(result.code, 1)
      assert.doesNotMatch(result.stdout, /Bullet order fixed/)
      assert.deepStrictEqual(readBytes(), Buffer.from(dashed))
    })

    it('ignores an indented title sample before the section', async () => {
      const head = HEAD + 'Add this heading:\n\n    == Changelog ==\n\n'
      writeBytes(head + SECTION + TAIL)
      const result = await run(['validate'])
      assert.strictEqual(result.code, 0, result.stderr)
    })

    it('ignores an indented title sample after the section', async () => {
      writeBytes(README + '\n    == Changelog ==\n')
      const result = await run(['validate'])
      assert.strictEqual(result.code, 0, result.stderr)
    })

    it('--help and --version still work with an invalid sectionEndPattern', async () => {
      writeConfig({ sectionEndPattern: '(' })
      const help = await run(['--help'])
      assert.strictEqual(help.code, 0)
      assert.match(help.stdout, /Usage: flatlog/)
      const version = await run(['--version'])
      assert.strictEqual(version.code, 0)
      const validate = await run(['validate'])
      assert.strictEqual(validate.code, 1)
      assert.match(validate.stderr, /Config "sectionEndPattern" must be a valid regular expression\./)
    })
  })

  describe('errors', () => {
    it('reports absolute line numbers', async () => {
      writeBytes(HEAD + SECTION.replace('* Added: Support PHP 8.4', '* Bogus: A.') + TAIL)
      const result = await run(['validate'])
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /readme\.txt:12: error: Invalid prefix/)
      const json = JSON.parse((await run(['validate', '--json'])).stdout)
      assert(json.errors.some(e => e.line === 12))
    })

    it('reports free text inside the section and bullet refuses', async () => {
      writeBytes(HEAD + SECTION + 'See changelog.txt for older versions.\n\n' + TAIL)
      const result = await run(['validate'])
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /readme\.txt:17: error: Unexpected content\./)
      assert.strictEqual((await run(['bullet', 'Fixed: Crash'])).code, 1)
    })

    it('version mismatch prints without a line number', async () => {
      writeBytes(README.replace('= X.X.X - YYYY-MM-DD =\n* Added: Support PHP 8.4\n\n', ''))
      const result = await run(['validate', '9.9.9'])
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /readme\.txt: error: Version mismatch/)
    })

    it('reports a missing title without a line number', async () => {
      writeBytes(HEAD + TAIL)
      const result = await run(['validate'])
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /readme\.txt: error: Title not found\./)
    })

    it('reports a duplicate title after the section', async () => {
      const original = README + '\n== Changelog ==\n* Added: X.\n'
      writeBytes(original)
      const result = await run(['validate'])
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /readme\.txt:22: error: Duplicate title found\./)
      const json = JSON.parse((await run(['validate', '--json'])).stdout)
      assert(json.errors.some(e => e.line === 22 && e.message === 'Duplicate title found.'))
      for (const args of [['bullet', 'Fixed: Crash'], ['release', '1.3.0'], ['next'], ['get-version'], ['get-release-notes']]) {
        const refused = await run(args)
        assert.strictEqual(refused.code, 1, args.join(' '))
        assert.deepStrictEqual(readBytes(), Buffer.from(original))
      }
    })

    it('refuses bytes that are not valid UTF-8 outside the section', async () => {
      const original = Buffer.from(README.replace('Text untouched', 'Café text'), 'latin1')
      writeBytes(original)
      for (const args of [['bullet', 'Fixed: Crash'], ['release', '1.3.0'], ['validate', '--fix']]) {
        const result = await run(args)
        assert.strictEqual(result.code, 1)
        assert.match(result.stderr, /Not valid UTF-8\./)
        assert.deepStrictEqual(readBytes(), original)
      }
    })
  })

  describe('config', () => {
    for (const [label, value] of [['invalid', '[unterminated'], ['empty', ''], ['non-string', 5]]) {
      it(`${label} sectionEndPattern exits 1 for every command`, async () => {
        writeBytes(README.replace('* Added: Support PHP 8.4\n', '* Fixed: Z.\n* Added: Support PHP 8.4\n'))
        writeConfig({ sectionEndPattern: value })
        for (const args of [['validate'], ['validate', '--fix'], ['bullet', 'Fixed: Crash'], ['release', '1.3.0'], ['next'], ['get-version'], ['get-release-notes'], ['init']]) {
          const result = await run(args)
          assert.strictEqual(result.code, 1, args.join(' '))
          assert.match(result.stderr, /Config "sectionEndPattern" must be a valid regular expression\./)
        }
        assert.deepStrictEqual(readBytes(), Buffer.from(README.replace('* Added: Support PHP 8.4\n', '* Fixed: Z.\n* Added: Support PHP 8.4\n')))
      })
    }

    it('invalid titlePattern is a hard error in section mode, whichever key comes first', async () => {
      writeBytes(README)
      for (const raw of [{ titlePattern: '[bad', sectionEndPattern: '^== .+ ==' }, { sectionEndPattern: '^== .+ ==', titlePattern: '[bad' }]) {
        fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify(raw))
        const result = await run(['validate'])
        assert.strictEqual(result.code, 1)
        assert.match(result.stderr, /Error: Config "titlePattern" must be a valid regular expression\./)
      }
    })
  })

  describe('section placement', () => {
    it('handles the changelog as the last section (ends at EOF)', async () => {
      writeBytes(HEAD + SECTION)
      const result = await run(['bullet', 'Fixed: Crash'])
      assert.strictEqual(result.code, 0, result.stderr)
      assert.deepStrictEqual(readBytes(), Buffer.from(HEAD + SECTION.replace('PHP 8.4\n', 'PHP 8.4\n* Fixed: Crash\n')))
    })

    it('handles the changelog as the first section', async () => {
      writeBytes(SECTION + TAIL)
      assert.strictEqual((await run(['validate'])).code, 0)
    })

    it('handles trailing whitespace on the title and end heading', async () => {
      writeBytes(HEAD + SECTION.replace('== Changelog ==', '== Changelog ==  ') + TAIL.replace('== Upgrade Notice ==', '== Upgrade Notice == '))
      const result = await run(['validate'])
      assert.strictEqual(result.code, 0, result.stderr)
    })
  })

  describe('line endings', () => {
    const crlf = (text) => text.replace(/\n/g, '\r\n')

    it('preserves a CRLF file byte for byte', async () => {
      writeBytes(crlf(README))
      await run(['bullet', 'Fixed: Crash'])
      assert.deepStrictEqual(readBytes(), Buffer.from(crlf(HEAD + SECTION.replace('PHP 8.4\n', 'PHP 8.4\n* Fixed: Crash\n') + TAIL)))
    })

    it('keeps LF head and tail around a CRLF section', async () => {
      writeBytes(HEAD + crlf(SECTION) + TAIL)
      await run(['bullet', 'Fixed: Crash'])
      assert.deepStrictEqual(readBytes(), Buffer.from(HEAD + crlf(SECTION.replace('PHP 8.4\n', 'PHP 8.4\n* Fixed: Crash\n')) + TAIL))
    })

    it('inserts LF lines into an LF section inside a CRLF file', async () => {
      writeBytes(crlf(HEAD) + SECTION + crlf(TAIL))
      await run(['bullet', 'Fixed: Crash'])
      assert.deepStrictEqual(readBytes(), Buffer.from(crlf(HEAD) + SECTION.replace('PHP 8.4\n', 'PHP 8.4\n* Fixed: Crash\n') + crlf(TAIL)))
    })

    it('keeps mixed endings outside the section', async () => {
      const head = HEAD.replace('Stable tag: 1.2.0\n', 'Stable tag: 1.2.0\r\n')
      const tail = TAIL.replace('Not parsed by flatlog.\n', 'Not parsed by flatlog.\r\n')
      writeBytes(head + SECTION + tail)
      const result = await run(['bullet', 'Fixed: Crash'])
      assert.strictEqual(result.code, 0, result.stderr)
      assert.deepStrictEqual(readBytes(), Buffer.from(head + SECTION.replace('PHP 8.4\n', 'PHP 8.4\n* Fixed: Crash\n') + tail))
    })

    it('uses the file ending for a title-only section at EOF', async () => {
      writeBytes(crlf(HEAD) + '== Changelog ==')
      const result = await run(['bullet', 'Added: First'])
      assert.strictEqual(result.code, 0, result.stderr)
      assert.deepStrictEqual(readBytes(), Buffer.from(crlf(HEAD) + '== Changelog ==\r\n\r\n= X.X.X - YYYY-MM-DD =\r\n\r\n* Added: First'))
    })

    it('uses the file ending when the title is directly followed by the end heading', async () => {
      writeBytes(crlf(HEAD + '== Changelog ==\n' + TAIL))
      const next = await run(['next'])
      assert.strictEqual(next.code, 0, next.stderr)
      const bullet = await run(['bullet', 'Added: First'])
      assert.strictEqual(bullet.code, 0, bullet.stderr)
      assert.deepStrictEqual(readBytes(), Buffer.from(crlf(HEAD + '== Changelog ==\n\n= X.X.X - YYYY-MM-DD =\n\n* Added: First\n' + TAIL)))
    })
  })
})

describe('flatlog versionScheme numeric', () => {
  let testDir
  const NUMERIC_PAIRS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'numeric-compare.json'), 'utf8')).pairs
  const writeConfig = (raw) => fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify(raw))
  const writeLog = (text) => fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), text)
  const run = (args) => runCli(args, { cwd: testDir })
  // Releases are listed newest first; the oldest gets the initial-release bullet.
  const log = (versions, { placeholder = false } = {}) => '# Changelog\n\n' +
    (placeholder ? '## X.X.X - YYYY-MM-DD\n- Added: Next\n\n' : '') +
    versions.map((v, i) => `## ${v} - 2024-01-01\n${i === versions.length - 1 ? '- Initial release' : `- Added: Notes for ${v}`}\n`).join('\n')

  beforeEach(() => {
    testDir = tmpTestDir('numeric')
    writeConfig({ versionScheme: 'numeric' })
  })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  describe('compare', () => {
    // release <a> with topmost <b> exposes the sign of compare(a, b).
    const releaseOver = async (a, b) => {
      writeLog(log([b], { placeholder: true }))
      return run(['release', a])
    }
    const assertSign = (result, sign, label) => {
      if (sign === 0) assert.match(result.stderr, /already exists/, label)
      else if (sign < 0) assert.match(result.stderr, /is older than the current release/, label)
      else assert.strictEqual(result.code, 0, `${label}: ${result.stderr}`)
      if (sign !== 1) assert.strictEqual(result.code, 1, label)
    }
    for (const [a, b, expected] of NUMERIC_PAIRS) {
      it(`${a} vs ${b} is ${expected}, and reversed is ${-expected}`, async () => {
        assertSign(await releaseOver(a, b), expected, `${a} over ${b}`)
        assertSign(await releaseOver(b, a), -expected, `${b} over ${a}`)
      })
    }
  })

  describe('rejection', () => {
    const REJECTED = ['20260901', '5', '1.07', '01.2', '2026.09.01', '1.0-beta1', '1.0.0-beta.1', 'v1.0', '1.0+1', '1.0_1', '1..0', '1.0.', '.1.0', ' 1.0']
    for (const version of REJECTED) {
      it(`refuses ${JSON.stringify(version)} as an argument and in a header`, async () => {
        writeLog(log(['1.0'], { placeholder: true }))
        const release = await run(['release', version])
        assert.strictEqual(release.code, 1)
        assert.match(release.stderr, /Invalid version .*two or more dot-separated numbers/)

        writeLog(log(['1.0']))
        for (const args of [['validate', version], ['get-release-notes', version]]) {
          const result = await run(args)
          assert.strictEqual(result.code, 1, args.join(' '))
          assert.match(result.stderr, /Invalid version /, args.join(' '))
        }

        if (version.trim() !== version) return
        writeLog(log([version, '1.0']))
        const validate = await run(['validate'])
        assert.strictEqual(validate.code, 1)
        assert.match(validate.stderr, /Invalid version header\. .*Version format: two or more dot-separated numbers/)
      })
    }

    it('accepts 2026.9.1, 0.1 and 0.0', async () => {
      writeLog(log(['2026.9.1', '0.1', '0.0']))
      const result = await run(['validate'])
      assert.strictEqual(result.code, 0, result.stderr)
    })
  })

  describe('commands', () => {
    it('validate passes 29.0, 2.0.5.3 and 1.7.2 in order', async () => {
      writeLog(log(['29.0', '2.0.5.3', '1.7.2']))
      const result = await run(['validate'])
      assert.strictEqual(result.code, 0, result.stderr)
      assert.match(result.stdout, /Valid \(3 releases\)/)
    })

    it('validate reports a duplicate at the bottom of a long history', async () => {
      const versions = Array.from({ length: 300 }, (_, i) => `1.${300 - i}`)
      writeLog(log([...versions, '1.300']))
      const result = await run(['validate'])
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /Version 1\.300 is listed more than once/)
      assert.strictEqual(result.stderr.match(/more than once/g).length, 1)
    })

    it('validate reports a duplicate 2.0.5.3, but not 1.0.0 above 1.0', async () => {
      writeLog(log(['2.0.5.3', '2.0.5.3']))
      const dup = await run(['validate'])
      assert.strictEqual(dup.code, 1)
      assert.match(dup.stderr, /Version 2\.0\.5\.3 is listed more than once/)

      writeLog(log(['1.0.0', '1.0']))
      const distinct = await run(['validate'])
      assert.strictEqual(distinct.code, 0, distinct.stderr)
    })

    for (const [top, below] of [['1.9', '1.10'], ['1.0', '1.0.0']]) {
      it(`validate reports ${below} below ${top} as out of order`, async () => {
        writeLog(log([top, below]))
        const result = await run(['validate'])
        assert.strictEqual(result.code, 1)
        assert.match(result.stderr, new RegExp(`Version ${below.replaceAll('.', '\\.')} is out of order`))
      })
    }

    for (const [expected, topmost] of [['2.0.5.4', '2.0.5.3'], ['1.0', '1.0.0']]) {
      it(`validate ${expected} reports a mismatch against topmost ${topmost}`, async () => {
        writeLog(log([topmost]))
        const result = await run(['validate', expected])
        assert.strictEqual(result.code, 1)
        assert.match(result.stderr, /Version mismatch/)
      })
    }

    it('release refuses a duplicate', async () => {
      writeLog(log(['2.0.5.3'], { placeholder: true }))
      const result = await run(['release', '2.0.5.3'])
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /already exists/)
    })

    it('release writes a numeric header', async () => {
      writeLog(log(['2.0.5.3'], { placeholder: true }))
      const result = await run(['release', '2.0.5.4'])
      assert.strictEqual(result.code, 0, result.stderr)
      assert.match(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), /^## 2\.0\.5\.4 - \d{4}-\d{2}-\d{2}$/m)
      const validate = await run(['validate', '2.0.5.4'])
      assert.strictEqual(validate.code, 0, validate.stderr)
    })

    it('get-release-notes 2.0.5.3 returns its own block', async () => {
      writeLog(log(['2.0.5.4', '2.0.5.3', '1.0']))
      const result = await run(['get-release-notes', '2.0.5.3'])
      assert.strictEqual(result.code, 0, result.stderr)
      assert.strictEqual(result.stdout, '- Added: Notes for 2.0.5.3\n')
    })

    it('--stable returns the topmost release', async () => {
      writeLog(log(['2.0.5.4', '1.0']))
      const version = await run(['get-version', '--stable'])
      assert.strictEqual(version.stdout, '2.0.5.4\n')
      const notes = await run(['get-release-notes', '--stable'])
      assert.strictEqual(notes.stdout, '- Added: Notes for 2.0.5.4\n')
    })

    it('works with sectionEndPattern', async () => {
      writeConfig({
        versionScheme: 'numeric',
        titlePattern: '^== Changelog ==$',
        versionPattern: '= {{version}} - YYYY-MM-DD =',
        bulletSign: '* ',
        sectionEndPattern: '^== .+ =='
      })
      fs.writeFileSync(path.join(testDir, 'readme.txt'), '=== Plugin ===\n\n== Changelog ==\n\n= X.X.X - YYYY-MM-DD =\n* Added: New\n\n= 2.0.5.3 - 2026-12-01 =\n* Fixed: Typo\n\n= 1.0 - 2026-01-01 =\n* Initial release\n\n== Upgrade Notice ==\nText.\n')
      const release = await run(['release', '2.0.5.4', '--file', 'readme.txt'])
      assert.strictEqual(release.code, 0, release.stderr)
      const version = await run(['get-version', '--file', 'readme.txt'])
      assert.strictEqual(version.stdout, '2.0.5.4\n')
    })
  })

  describe('config', () => {
    it('defaults to semver when versionScheme is absent', async () => {
      fs.rmSync(path.join(testDir, '.flatlogrc.json'))
      writeLog(log(['2.0.5.3']))
      const result = await run(['validate'])
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /Invalid version header/)
    })

    for (const value of ['numbers', 'Numeric', '', 1]) {
      it(`versionScheme ${JSON.stringify(value)} exits 1 for every command`, async () => {
        writeConfig({ versionScheme: value })
        writeLog(log(['1.0.0'], { placeholder: true }))
        for (const args of [['validate'], ['bullet', 'Fixed: Crash'], ['release', '1.1.0'], ['next'], ['get-version'], ['get-release-notes'], ['init']]) {
          const result = await run(args)
          assert.strictEqual(result.code, 1, args.join(' '))
          assert.match(result.stderr, /Config "versionScheme" must be "semver" or "numeric"\./, args.join(' '))
        }
        for (const flag of ['--help', '--version']) {
          const result = await run([flag])
          assert.strictEqual(result.code, 0, flag)
        }
      })
    }
  })
})

describe('flatlog semver identity without normalizeVersion', () => {
  let testDir
  const writeLog = (text) => fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), text)
  const run = (args) => runCli(args, { cwd: testDir })

  beforeEach(() => { testDir = tmpTestDir('semver-identity') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  for (const alias of ['v1.0.0', '1.0.0+build.1']) {
    it(`${alias} is the same release as 1.0.0`, async () => {
      writeLog(CHANGELOG_WITH_PLACEHOLDER)
      const release = await run(['release', alias])
      assert.strictEqual(release.code, 1)
      assert.match(release.stderr, /already exists/)

      writeLog(VALID_CHANGELOG)
      const validate = await run(['validate', alias])
      assert.strictEqual(validate.code, 0, validate.stderr)
      const notes = await run(['get-release-notes', alias])
      assert.strictEqual(notes.code, 0, notes.stderr)
      assert.strictEqual(notes.stdout, '- Initial release\n')
    })
  }

  it('an oversized header crashes nothing, is skipped by --stable, and does not break ordering', async () => {
    writeLog('# Changelog\n\n## 99999999999999999999.0.0 - 2026-01-02\n- Added: Big\n\n## 1.0.0 - 2026-01-01\n- Initial release\n')
    const validate = await run(['validate'])
    assert.strictEqual(validate.code, 0, validate.stderr)
    const version = await run(['get-version'])
    assert.strictEqual(version.stdout, '99999999999999999999.0.0\n')
    const stable = await run(['get-version', '--stable'])
    assert.strictEqual(stable.stdout, '1.0.0\n')
    const notes = await run(['get-release-notes'])
    assert.strictEqual(notes.stdout, '- Added: Big\n')
    for (const result of [validate, version, stable, notes]) assert.doesNotMatch(result.stderr, /TypeError|Invalid major version/)
  })

  it('a header after an invalid header line is not out of order', async () => {
    writeLog('# Changelog\n\n## bad - 2026-01-02\n- Added: X\n\n## 1.0.0 - 2026-01-01\n- Initial release\n')
    const result = await run(['validate'])
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Invalid version header\. .*Version format: X\.Y\.Z /)
    assert.doesNotMatch(result.stderr, /out of order/)
  })

  it('a header that differs only by build metadata is a duplicate', async () => {
    writeLog('# Changelog\n\n## 1.0.0+build.1 - 2026-01-02\n- Added: X\n\n## 1.0.0 - 2026-01-01\n- Initial release\n')
    const result = await run(['validate'])
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Version 1\.0\.0 is listed more than once/)
  })

  it('oversized headers are duplicates only when written identically', async () => {
    const big = (a, b) => `# Changelog\n\n## ${a} - 2026-01-03\n- Added: A\n\n## ${b} - 2026-01-02\n- Added: B\n\n## 1.0.0 - 2026-01-01\n- Initial release\n`
    writeLog(big('99999999999999999999.0.0', '99999999999999999998.0.0'))
    const different = await run(['validate'])
    assert.strictEqual(different.code, 0, different.stderr)

    writeLog(big('99999999999999999999.0.0', '99999999999999999999.0.0'))
    const identical = await run(['validate'])
    assert.strictEqual(identical.code, 1)
    assert.match(identical.stderr, /listed more than once/)
  })
})

describe('flatlog dateless versionPattern', () => {
  let testDir

  const DATELESS = `# Test Changelog

## 1.2.0
- Fixed: Something.

## 1.1.0-beta.1
- Added: Beta feature.

## 1.0.0
- Initial release
`

  const DATELESS_WITH_PLACEHOLDER = `# Test Changelog

## X.X.X
- Added: New feature.

## 1.0.0
- Initial release
`

  const changelogPath = () => path.join(testDir, 'CHANGELOG.md')
  const writeChangelog = (text) => fs.writeFileSync(changelogPath(), text)
  const readChangelog = () => fs.readFileSync(changelogPath(), 'utf8')
  const writeConfig = (config) => fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify(config))
  const output = (result) => stripVTControlCharacters(result.stdout + result.stderr)

  beforeEach(() => {
    testDir = tmpTestDir('dateless')
    writeConfig({ versionPattern: '## {{version}}' })
  })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('init writes a header with no date', async () => {
    const result = await runCli(['init'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.strictEqual(readChangelog(), '# Changelog\n\n## 1.0.0\n\n- Initial release\n')
  })

  it('next writes a dateless placeholder', async () => {
    writeChangelog(VALID_CHANGELOG.replace(' - 2024-01-01', ''))
    const result = await runCli(['next'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.match(readChangelog(), /\n## X\.X\.X\n/)
  })

  it('release writes a header with no date', async () => {
    writeChangelog(DATELESS_WITH_PLACEHOLDER)
    const result = await runCli(['release', '1.2.0'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.strictEqual(readChangelog(), DATELESS_WITH_PLACEHOLDER.replace('## X.X.X', '## 1.2.0'))
  })

  it('release refuses a duplicate version', async () => {
    writeChangelog(DATELESS_WITH_PLACEHOLDER)
    const result = await runCli(['release', '1.0.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(output(result), /already exists/)
    assert.strictEqual(readChangelog(), DATELESS_WITH_PLACEHOLDER)
  })

  it('release refuses a version older than the topmost release', async () => {
    writeChangelog(DATELESS_WITH_PLACEHOLDER)
    const result = await runCli(['release', '0.9.0'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.strictEqual(readChangelog(), DATELESS_WITH_PLACEHOLDER)
  })

  it('get-version prints the topmost version', async () => {
    writeChangelog(DATELESS.replace('## 1.2.0\n- Fixed: Something.\n\n', ''))
    const result = await runCli(['get-version'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.strictEqual(result.stdout.trim(), '1.1.0-beta.1')
    const stable = await runCli(['get-version', '--stable'], { cwd: testDir })
    assert.strictEqual(stable.code, 0, stable.stderr)
    assert.strictEqual(stable.stdout.trim(), '1.0.0')
  })

  it('get-release-notes prints the latest and a given release', async () => {
    writeChangelog(DATELESS)
    const latest = await runCli(['get-release-notes'], { cwd: testDir })
    assert.strictEqual(latest.code, 0, latest.stderr)
    assert.strictEqual(latest.stdout.trim(), '- Fixed: Something.')
    const given = await runCli(['get-release-notes', '1.1.0-beta.1'], { cwd: testDir })
    assert.strictEqual(given.code, 0, given.stderr)
    assert.strictEqual(given.stdout.trim(), '- Added: Beta feature.')
  })

  it('validate passes on a dateless changelog', async () => {
    writeChangelog(DATELESS)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
  })

  it('validate catches out-of-order, duplicate and empty releases', async () => {
    writeChangelog('# Test Changelog\n\n## 1.0.0\n- Fixed: A.\n\n## 1.1.0\n- Fixed: B.\n\n## 1.1.0\n\n## 0.9.0\n- Initial release\n')
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    const messages = JSON.parse(result.stdout).errors.map(e => e.message)
    assert.strictEqual(result.code, 1)
    assert(messages.some(m => /1\.1\.0 is out of order/.test(m)), messages.join('\n'))
    assert(messages.some(m => /1\.1\.0 is listed more than once/.test(m)), messages.join('\n'))
    assert(messages.some(m => /1\.1\.0 has no entries/.test(m)), messages.join('\n'))
  })

  it('validate rejects a dated header', async () => {
    writeChangelog(VALID_CHANGELOG)
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(output(result), /Invalid version header/)
  })

  it('section mode works end to end and leaves text outside the section unchanged', async () => {
    writeConfig({
      titlePattern: '^== Changelog ==$',
      sectionEndPattern: '^== .+ ==$',
      versionPattern: '= {{version}} =',
      bulletSign: '* ',
      versionScheme: 'numeric'
    })
    const head = '=== My Plugin ===\nStable tag: 1.2\n\n== Description ==\nText.\n\n'
    const tail = '== Upgrade Notice ==\n= 1.2 =\nNot parsed.\n'
    const readme = path.join(testDir, 'readme.txt')
    fs.writeFileSync(readme, head + '== Changelog ==\n\n= 1.2 =\n* Fixed: Typo.\n\n' + tail)
    const run = (args) => runCli([...args, '--file', 'readme.txt'], { cwd: testDir })

    for (const args of [['validate'], ['next'], ['bullet', 'Added: Feature'], ['release', '1.3']]) {
      const result = await run(args)
      assert.strictEqual(result.code, 0, `${args.join(' ')}: ${result.stderr}`)
    }
    assert.strictEqual(fs.readFileSync(readme, 'utf8'), head + '== Changelog ==\n\n= 1.3 =\n* Added: Feature\n\n= 1.2 =\n* Fixed: Typo.\n\n' + tail)
    const version = await run(['get-version'])
    assert.strictEqual(version.stdout.trim(), '1.3')
  })

  for (const pattern of ['## {{version}} - YYYY-MM-D', '## {{version}} - yyyy-mm-dd', '## {{version}} - YY-MM-DD', '## {{version}} - MM/DD/YY']) {
    it(`partial date token "${pattern}" is a config error`, async () => {
      writeChangelog(VALID_CHANGELOG)
      writeConfig({ versionPattern: pattern })
      const result = await runCli(['get-version'], { cwd: testDir })
      assert.strictEqual(result.code, 1)
      assert.match(output(result), /Config "versionPattern" must contain "YYYY-MM-DD" or no date\./)
      assert.strictEqual((await runCli(['--help'], { cwd: testDir })).code, 0)
      assert.strictEqual((await runCli(['--version'], { cwd: testDir })).code, 0)
    })
  }

  it('accepts a dateless pattern with a word like "added"', async () => {
    writeConfig({ versionPattern: '## {{version}} (added)' })
    writeChangelog('# Test Changelog\n\n## 1.0.0 (added)\n- Initial release\n')
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
  })
})

describe('flatlog versionPattern repeated tokens', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('repeat') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  for (const pattern of ['## {{version}} ({{version}}) - YYYY-MM-DD', '## {{version}} - YYYY-MM-DD (YYYY-MM-DD)']) {
    it(`exits 1 on "${pattern}"`, async () => {
      fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
      fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ versionPattern: pattern }))
      const result = await runCli(['validate'], { cwd: testDir })
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /Config "versionPattern" must contain "\{\{version\}\}" and "YYYY-MM-DD" only once/)
    })
  }
})

describe('flatlog color output', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('color') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('emits no color codes when output is not a terminal', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const ok = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(ok.stdout, '✔ Valid (1 release)\n')
    const failed = await runCli(['validate', '--file', 'missing.md'], { cwd: testDir })
    assert.strictEqual(failed.stderr, 'Error: "missing.md" not found.\n')
  })
})

describe('flatlog release bump keywords', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('bump') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  const changelogWith = (version) => `# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: Feature\n\n## ${version} - 2024-01-01\n- Initial release\n`

  for (const [from, type, to] of [
    ['1.2.3', 'patch', '1.2.4'],
    ['1.2.3', 'minor', '1.3.0'],
    ['1.2.3', 'major', '2.0.0'],
    ['v1.2.3', 'minor', 'v1.3.0'],
    ['2.0.0-rc.1', 'major', '2.0.0'],
    ['2.0.0-rc.1', 'patch', '2.0.0'],
    ['1.2.3-rc.1', 'patch', '1.2.3'],
    ['1.2.3-rc.1', 'minor', '1.3.0'],
    ['1.2.3-rc.1', 'major', '2.0.0'],
    ['1.2.3+build.5', 'patch', '1.2.4']
  ]) {
    it(`${type} bumps ${from} to ${to}`, async () => {
      fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), changelogWith(from))
      const result = await runCli(['release', type], { cwd: testDir })
      assert.strictEqual(result.code, 0, result.stderr)
      const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
      assert.match(content, new RegExp(`^## ${to.replace(/[.+]/g, '\\$&')} - \\d{4}-\\d{2}-\\d{2}$`, 'm'))
    })
  }

  it('exits 1 when there is no release to bump from', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: Feature\n')
    const result = await runCli(['release', 'minor'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /No release to bump from/)
  })

  it('exits 1 without writing when the topmost version cannot be bumped', async () => {
    const file = path.join(testDir, 'CHANGELOG.md')
    fs.writeFileSync(file, changelogWith('99999999999999999999.0.0'))
    const result = await runCli(['release', 'patch'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Cannot bump version 99999999999999999999\.0\.0/)
    assert.strictEqual(fs.readFileSync(file, 'utf8'), changelogWith('99999999999999999999.0.0'))
  })

  it('exits 1 under versionScheme numeric', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), changelogWith('1.2'))
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ versionScheme: 'numeric' }))
    const result = await runCli(['release', 'patch'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /"patch" requires versionScheme "semver"/)
  })

  it('works with --dry-run without writing', async () => {
    const file = path.join(testDir, 'CHANGELOG.md')
    fs.writeFileSync(file, changelogWith('1.2.3'))
    const result = await runCli(['release', 'patch', '--dry-run'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /## 1\.2\.4 - /)
    assert.strictEqual(fs.readFileSync(file, 'utf8'), changelogWith('1.2.3'))
  })
})

describe('flatlog release --date', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('date') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('uses the given date in the header', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '1.1.0', '--date', '2025-03-04'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.match(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), /^## 1\.1\.0 - 2025-03-04$/m)
  })

  it('warns but releases when the date is older than the current release', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '1.1.0', '--date', '2023-12-31'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.match(result.stderr, /Warning: Date 2023-12-31 is older than the current release date 2024-01-01/)
    assert.match(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), /^## 1\.1\.0 - 2023-12-31$/m)
  })

  it('does not warn when the date equals or follows the current release', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '1.1.0', '--date', '2024-01-01'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.doesNotMatch(result.stderr, /Warning/)
  })

  it('accepts --date=value before the version', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '--date=2025-03-04', '1.1.0'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.match(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), /^## 1\.1\.0 - 2025-03-04$/m)
  })

  for (const date of ['2025-02-30', '2025-3-4', 'today']) {
    it(`rejects invalid date "${date}"`, async () => {
      fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
      const result = await runCli(['release', '1.1.0', '--date', date], { cwd: testDir })
      assert.strictEqual(result.code, 1)
      assert.match(result.stderr, /Invalid date/)
      assert.strictEqual(fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8'), CHANGELOG_WITH_PLACEHOLDER)
    })
  }

  it('rejects --date without a value', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['release', '1.1.0', '--date'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /"--date" requires a value/)
  })

  it('rejects --date with a dateless versionPattern', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X\n- Added: Feature\n\n## 1.0.0\n- Initial release\n')
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ versionPattern: '## {{version}}' }))
    const result = await runCli(['release', '1.1.0', '--date', '2025-03-04'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /"--date" requires "YYYY-MM-DD" in versionPattern/)
  })

  it('rejects --date on other commands', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--date', '2025-03-04'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /--date.*not supported by the "validate" command/)
  })
})

describe('flatlog get-release-notes --unreleased', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('unreleased') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('prints the unreleased bullets', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['get-release-notes', '--unreleased'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.strictEqual(result.stdout, '- Added: Setup layout configuration tracking bounds.\n')
  })

  it('works when there are no releases yet', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: Feature\n')
    const result = await runCli(['get-release-notes', '--unreleased'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.strictEqual(result.stdout, '- Added: Feature\n')
  })

  it('exits 1 when there is no unreleased block', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['get-release-notes', '--unreleased'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /No unreleased block found/)
  })

  it('exits 1 when the unreleased block is empty', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
    const result = await runCli(['get-release-notes', '--unreleased'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Unreleased block is empty/)
  })

  it('rejects a version argument', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['get-release-notes', '1.0.0', '--unreleased'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /"--unreleased" cannot be combined with a version/)
  })

  it('rejects --stable', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['get-release-notes', '--unreleased', '--stable'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /"--stable" cannot be combined with "--unreleased"/)
  })

  it('rejects --unreleased on other commands', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    const result = await runCli(['get-version', '--unreleased'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /--unreleased.*not supported by the "get-version" command/)
  })
})

describe('flatlog --config', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('configflag') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('loads the given config file instead of .flatlogrc.json', async () => {
    fs.writeFileSync(path.join(testDir, 'readme.txt'), '== Changelog ==\n\n= 1.0.0 =\n* Initial release\n')
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ versionPattern: '## {{version}} - YYYY-MM-DD' }))
    fs.writeFileSync(path.join(testDir, 'readme.flatlogrc.json'), JSON.stringify({
      titlePattern: '^== Changelog ==$',
      versionPattern: '= {{version}} =',
      bulletSign: '* '
    }))
    const result = await runCli(['get-version', '--config', 'readme.flatlogrc.json', '--file', 'readme.txt'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.strictEqual(result.stdout, '1.0.0\n')
  })

  it('exits 1 when the config file does not exist', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--config', 'missing.json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Config file "missing\.json" not found/)
  })

  it('exits 1 when the given file is not valid JSON', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, 'custom.json'), '{')
    const result = await runCli(['validate', '--config', 'custom.json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Config file "custom\.json" is invalid/)
  })

  it('exits 1 when the given path is a directory', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.mkdirSync(path.join(testDir, 'confdir'))
    const result = await runCli(['validate', '--config', 'confdir'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Config file "confdir" is invalid/)
  })

  it('exits 1 when .flatlogrc.json is named explicitly but missing', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const result = await runCli(['validate', '--config', '.flatlogrc.json'], { cwd: testDir })
    assert.strictEqual(result.code, 1)
    assert.match(result.stderr, /Config file "\.flatlogrc\.json" not found/)
  })

  it('rejects --config without a value or given twice', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    const empty = await runCli(['validate', '--config'], { cwd: testDir })
    assert.strictEqual(empty.code, 1)
    assert.match(empty.stderr, /"--config" requires a value/)
    const twice = await runCli(['validate', '--config', 'a.json', '--config', 'b.json'], { cwd: testDir })
    assert.strictEqual(twice.code, 1)
    assert.match(twice.stderr, /"--config" given more than once/)
  })

  it('does not treat the config value as a positional argument', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, 'custom.json'), '{}')
    const result = await runCli(['get-version', '--config', 'custom.json'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
  })
})

describe('flatlog config $schema', () => {
  let testDir

  beforeEach(() => { testDir = tmpTestDir('schema') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('accepts a $schema key without a warning', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), VALID_CHANGELOG)
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ $schema: './flatlogrc.schema.json' }))
    const result = await runCli(['validate'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.strictEqual(result.stderr, '')
  })

  it('schema lists every key the loader accepts', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'flatlogrc.schema.json'), 'utf8'))
    const shipped = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.flatlogrc.json'), 'utf8'))
    const keys = Object.keys(schema.properties).filter(k => k !== '$schema').sort()
    const expected = [...Object.keys(shipped).filter(k => k !== '$schema'), 'sectionEndPattern'].sort()
    assert.deepStrictEqual(keys, expected)
  })
})

describe('flatlog duplicate bullets', () => {
  let testDir
  const DUPLICATE = '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Fixed: Typo\n- Fixed: Typo\n\n## 1.0.0 - 2024-01-01\n- Initial release\n'
  const ACROSS_BLOCKS = '# Test Changelog\n\n## 1.1.0 - 2024-02-01\n- Fixed: Typo\n\n## 1.0.0 - 2024-01-01\n- Fixed: Typo\n'

  beforeEach(() => { testDir = tmpTestDir('duplicate-bullets') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('validate warns about a repeated bullet in a block and still exits 0', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), DUPLICATE)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    const parsed = JSON.parse(result.stdout)
    assert.deepStrictEqual(parsed.errors, [])
    assert.deepStrictEqual(parsed.warnings, [{ line: 5, message: 'Duplicate bullet.' }])
  })

  it('validate allows the same bullet in different blocks', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), ACROSS_BLOCKS)
    const result = await runCli(['validate', '--json'], { cwd: testDir })
    assert.deepStrictEqual(JSON.parse(result.stdout).warnings, [])
  })

  it('bullet warns about a repeated bullet but still adds it', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), CHANGELOG_WITH_PLACEHOLDER)
    await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /CHANGELOG\.md:\d+: warning: Duplicate bullet\./)
    const content = fs.readFileSync(path.join(testDir, 'CHANGELOG.md'), 'utf8')
    assert.strictEqual(content.split('- Fixed: Typo').length - 1, 2)
  })

  it('bullet warns with enforcePrefixOrder off', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), DUPLICATE.replace('- Fixed: Typo\n', ''))
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({ enforcePrefixOrder: false }))
    const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.match(result.stderr, /CHANGELOG\.md:5: warning: Duplicate bullet\./)
  })

  it('bullet does not warn when the same bullet is only in a release', async () => {
    fs.writeFileSync(path.join(testDir, 'CHANGELOG.md'), ACROSS_BLOCKS)
    const result = await runCli(['bullet', 'Fixed: Typo'], { cwd: testDir })
    assert.strictEqual(result.code, 0)
    assert.doesNotMatch(result.stderr, /Duplicate bullet/)
  })
})

describe('flatlog blank line after header', () => {
  let testDir
  const SPACED = '# Test Changelog\n\n## 1.0.0 - 2024-01-01\n\n- Initial release\n'
  const file = () => path.join(testDir, 'CHANGELOG.md')
  const write = (text) => fs.writeFileSync(file(), text)
  const read = () => fs.readFileSync(file(), 'utf8')
  const bullet = (text) => runCli(['bullet', text], { cwd: testDir })

  beforeEach(() => { testDir = tmpTestDir('header-blank') })
  afterEach(() => { fs.rmSync(testDir, { recursive: true }) })

  it('init writes a blank line after the header', async () => {
    const result = await runCli(['init', '--file', 'CHANGELOG.md'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.match(read(), /^# Changelog\n\n## 1\.0\.0 - \d{4}-\d{2}-\d{2}\n\n- Initial release\n$/)
  })

  it('bullet follows a spaced file with no unreleased block', async () => {
    write(SPACED)
    await bullet('Fixed: Typo')
    assert.strictEqual(read(), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n- Fixed: Typo\n\n## 1.0.0 - 2024-01-01\n\n- Initial release\n')
  })

  it('bullet follows a spaced file with an empty unreleased block', async () => {
    write(SPACED)
    await runCli(['next'], { cwd: testDir })
    await bullet('Fixed: Typo')
    assert.strictEqual(read(), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n- Fixed: Typo\n\n## 1.0.0 - 2024-01-01\n\n- Initial release\n')
  })

  it('bullet that sorts first does not split a spaced list', async () => {
    write('# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n- Fixed: Thing\n\n## 1.0.0 - 2024-01-01\n\n- Initial release\n')
    await bullet('Added: Foo')
    assert.strictEqual(read(), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n- Added: Foo\n- Fixed: Thing\n\n## 1.0.0 - 2024-01-01\n\n- Initial release\n')
  })

  it('bullet keeps a tight unreleased block tight in a spaced file', async () => {
    write('# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Fixed: Thing\n\n## 1.0.0 - 2024-01-01\n\n- Initial release\n')
    await bullet('Added: Foo')
    assert.strictEqual(read(), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Added: Foo\n- Fixed: Thing\n\n## 1.0.0 - 2024-01-01\n\n- Initial release\n')
  })

  it('bullet keeps a tight file tight', async () => {
    write(VALID_CHANGELOG)
    await runCli(['next'], { cwd: testDir })
    await bullet('Fixed: Typo')
    assert.strictEqual(read(), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n- Fixed: Typo\n\n## 1.0.0 - 2024-01-01\n- Initial release\n')
  })

  it('bullet writes a blank line when the file has no bullets', async () => {
    write('# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n')
    await bullet('Fixed: Typo')
    assert.strictEqual(read(), '# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n- Fixed: Typo\n')
  })

  it('bullet writes a blank line in a section with no bullets', async () => {
    fs.writeFileSync(path.join(testDir, '.flatlogrc.json'), JSON.stringify({
      titlePattern: '^== Changelog ==$',
      versionPattern: '= {{version}} =',
      bulletSign: '* ',
      sectionEndPattern: '^== .+ =='
    }))
    fs.writeFileSync(path.join(testDir, 'readme.txt'), '== Description ==\n* Fixed: Outside\n\n== Changelog ==\n\n== Upgrade Notice ==\n')
    const result = await runCli(['bullet', 'Fixed: Typo', '--file', 'readme.txt'], { cwd: testDir })
    assert.strictEqual(result.code, 0, result.stderr)
    assert.strictEqual(
      fs.readFileSync(path.join(testDir, 'readme.txt'), 'utf8'),
      '== Description ==\n* Fixed: Outside\n\n== Changelog ==\n\n= X.X.X =\n\n* Fixed: Typo\n\n== Upgrade Notice ==\n'
    )
  })

  it('bullet warning points at the bullet below an added blank line', async () => {
    write(SPACED)
    const long = `Fixed: ${'A'.repeat(130)}`
    const created = await bullet(long)
    assert.match(created.stderr, /CHANGELOG\.md:5: warning: Line too long/)
    write('# Test Changelog\n\n## X.X.X - YYYY-MM-DD\n\n## 1.0.0 - 2024-01-01\n\n- Initial release\n')
    const added = await bullet(long)
    assert.match(added.stderr, /CHANGELOG\.md:5: warning: Line too long/)
  })

  it('bullet adds the blank line with CRLF in a CRLF file', async () => {
    write(SPACED.replaceAll('\n', '\r\n'))
    await bullet('Fixed: Typo')
    assert.strictEqual(read(), '# Test Changelog\r\n\r\n## X.X.X - YYYY-MM-DD\r\n\r\n- Fixed: Typo\r\n\r\n## 1.0.0 - 2024-01-01\r\n\r\n- Initial release\r\n')
  })
})
