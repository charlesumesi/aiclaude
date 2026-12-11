// Turns a group's expense history into plain rows for a spreadsheet.
// Amounts are decimal strings with no currency symbol ("12.50"); people are
// shown by name, or by email for pending members who have no name yet.

import { getGroup, getExpenses, normaliseEmail } from '../data/storage.js'
import { categoryOf } from './categories.js'
import { penceToInput } from './money.js'
import { downloadCsv, slugify } from './csv.js'

export const EXPORT_COLUMNS = [
  'Date',
  'Description',
  'Category',
  'Amount',
  'Paid By',
  'Split Between',
  'Notes',
]

// "Alice (6.25); Bob (6.25)", in the splits' order.
export function formatSplits(splits, nameOf) {
  return splits.map((s) => `${nameOf(s.email)} (${penceToInput(s.amount)})`).join('; ')
}

export async function exportGroupHistory(groupId) {
  const [group, expenses] = await Promise.all([getGroup(groupId), getExpenses(groupId)])
  if (!group) throw new Error('Group not found')

  const names = new Map(group.members.map((m) => [normaliseEmail(m.email), m.name]))
  const nameOf = (email) => names.get(normaliseEmail(email)) || normaliseEmail(email)

  const rows = expenses
    .filter((e) => !e.isDeleted)
    .sort(
      (a, b) =>
        (a.date ?? '').localeCompare(b.date ?? '') ||
        (a.createdAt ?? '').localeCompare(b.createdAt ?? ''),
    )
    .map((e) => [
      e.date ?? '',
      e.description ?? '',
      categoryOf(e),
      penceToInput(e.amount),
      nameOf(e.paidBy),
      formatSplits(e.splits ?? [], nameOf),
      e.notes ?? '',
    ])

  return { columns: [...EXPORT_COLUMNS], rows }
}

export function historyFilename(groupName) {
  return `splitmate-${slugify(groupName) || 'group'}-history.csv`
}

export async function downloadGroupHistory(groupId, groupName) {
  const { columns, rows } = await exportGroupHistory(groupId)
  downloadCsv(historyFilename(groupName), columns, rows)
}
