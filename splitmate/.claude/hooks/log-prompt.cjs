// UserPromptSubmit hook: appends every prompt the user submits to .claude/prompt-history.log.
// Format: [YYYY-MM-DD HH:MM:SS] session:<first 8 chars of session id> | <prompt>
// (local time; extra lines of a multi-line prompt are indented)
// Always exits 0 and prints nothing, so logging can never block or alter a prompt.
const fs = require('fs')
const path = require('path')

let input = ''
process.stdin.on('data', (chunk) => (input += chunk))
process.stdin.on('end', () => {
  try {
    const data = JSON.parse(input)
    const prompt = data?.prompt
    if (!prompt) return
    const session = String(data?.session_id || 'unknown').slice(0, 8)
    const d = new Date()
    const p = (n) => String(n).padStart(2, '0')
    const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
    const text = prompt.replace(/\r?\n/g, '\n    ')
    const dir = process.env.CLAUDE_PROJECT_DIR || path.resolve(__dirname, '..', '..')
    fs.appendFileSync(
      path.join(dir, '.claude', 'prompt-history.log'),
      `[${stamp}] session:${session} | ${text}\n`,
    )
  } catch {
    // never block the prompt
  }
})
