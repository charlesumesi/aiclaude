// PostToolUse hook: runs the project's Prettier on each file Claude writes or edits.
// Files Prettier doesn't handle are skipped (--ignore-unknown).
// Errors are swallowed and it always exits 0, so formatting can never block a change.
const { spawnSync } = require('child_process')
const path = require('path')

let input = ''
process.stdin.on('data', (chunk) => (input += chunk))
process.stdin.on('end', () => {
  try {
    const data = JSON.parse(input)
    const file = data?.tool_response?.filePath || data?.tool_input?.file_path
    if (!file) return
    const dir = process.env.CLAUDE_PROJECT_DIR || path.resolve(__dirname, '..', '..')
    const bin = path.join(dir, 'node_modules', 'prettier', 'bin', 'prettier.cjs')
    spawnSync(process.execPath, [bin, '--write', '--ignore-unknown', file], {
      cwd: dir,
      stdio: 'ignore',
      timeout: 20000,
    })
  } catch {
    // ignore: never fail the tool call
  }
})
