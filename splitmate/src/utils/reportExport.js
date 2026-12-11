// CSV for the Reports page: the report rows that match the current filters,
// oldest first. Same format as the group history export (see csv.js).

import { penceToInput } from './money.js'
import { downloadCsv, slugify } from './csv.js'

export const REPORT_COLUMNS = [
  'Date',
  'Group',
  'Description',
  'Category',
  'Amount',
  'Paid By',
  'Your Share',
  'You Paid',
  'Split Between',
  'Notes',
]

// Undated rows (only possible in old imported data) go last.
export function reportCsvRows(rows) {
  return [...rows]
    .sort(
      (a, b) =>
        !a.date - !b.date || a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt),
    )
    .map((r) => [
      r.date,
      r.groupName,
      r.description,
      r.category,
      penceToInput(r.amount),
      r.paidByName,
      penceToInput(r.yourShare),
      penceToInput(r.youPaid),
      r.splitBetween,
      r.notes,
    ])
}

// splitmate-report-2026-01-01-to-2026-12-31[-lisbon-trip][-food-drinks].csv
export function reportFilename({ from, to }, groupName, category) {
  const parts = ['splitmate-report', from, 'to', to]
  if (groupName) parts.push(slugify(groupName) || 'group')
  if (category) parts.push(slugify(category))
  return `${parts.join('-')}.csv`
}

export function downloadReport(rows, range, groupName, category) {
  downloadCsv(reportFilename(range, groupName, category), REPORT_COLUMNS, reportCsvRows(rows))
}
