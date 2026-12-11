// Pure functions behind the Reports page: turning loaded groups and expenses
// into the current user's rows, filtering them, and totalling them by period.
// No React and no storage calls, so everything here can be checked by hand.
// Money is integer pence; dates are 'YYYY-MM-DD' strings compared as strings.

import { normaliseEmail } from '../data/storage.js'
import { categoryOf } from './categories.js'
import { formatSplits } from './groupExport.js'

const pad = (n) => String(n).padStart(2, '0')

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]
const MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

// Today in the user's local time zone (not UTC), as 'YYYY-MM-DD'.
export function localToday(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

// ---------- months ----------

// '2026-03' + 2 -> '2026-05'; works across years in both directions.
function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number)
  const index = y * 12 + (m - 1) + n
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`
}

function lastDayOf(month) {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${pad(new Date(y, m, 0).getDate())}`
}

// Every 'YYYY-MM' from the month of `from` to the month of `to`, inclusive.
export function monthsBetween(from, to) {
  const months = []
  const last = to.slice(0, 7)
  for (let m = from.slice(0, 7); m <= last; m = addMonths(m, 1)) months.push(m)
  return months
}

// ---------- periods ----------

export const PERIODS = [
  { key: 'this-month', label: 'This month' },
  { key: '3m', label: 'Last 3 months' },
  { key: '6m', label: 'Last 6 months' },
  { key: '12m', label: 'Last 12 months' },
  { key: 'this-year', label: 'This year' },
  { key: 'last-year', label: 'Last year' },
  { key: 'all', label: 'All time' },
]

export const DEFAULT_PERIOD = '12m'

// Whole calendar months. Returns { from, to, all }; `all` is true for "All time",
// which runs from the earliest row's month to the later of this month and the
// latest row's month (so future-dated expenses are never dropped).
export function periodRange(periodKey, today, rows = []) {
  const thisMonth = today.slice(0, 7)
  const year = today.slice(0, 4)
  const lastN = (n) => ({ from: `${addMonths(thisMonth, -(n - 1))}-01`, to: lastDayOf(thisMonth) })

  switch (periodKey) {
    case 'this-month':
      return { ...lastN(1), all: false }
    case '3m':
      return { ...lastN(3), all: false }
    case '6m':
      return { ...lastN(6), all: false }
    case 'this-year':
      return { from: `${year}-01-01`, to: `${year}-12-31`, all: false }
    case 'last-year':
      return { from: `${Number(year) - 1}-01-01`, to: `${Number(year) - 1}-12-31`, all: false }
    case 'all': {
      const dates = rows
        .map((r) => r.date)
        .filter(Boolean)
        .sort()
      const first = dates[0]?.slice(0, 7) ?? thisMonth
      const latest = dates.at(-1)?.slice(0, 7) ?? thisMonth
      const last = latest > thisMonth ? latest : thisMonth
      return { from: `${first < thisMonth ? first : thisMonth}-01`, to: lastDayOf(last), all: true }
    }
    default:
      return { ...lastN(12), all: false }
  }
}

// ---------- rows ----------

// One row per non-deleted expense the user paid for or shares in, across all
// the given groups. Names come from the expense's own group (email if none).
export function buildReportRows(groups, expensesByGroup, me) {
  const rows = []
  for (const group of groups) {
    const names = new Map(group.members.map((m) => [normaliseEmail(m.email), m.name]))
    const nameOf = (email) => names.get(normaliseEmail(email)) || normaliseEmail(email)

    for (const e of expensesByGroup.get(group.id)?.expenses ?? []) {
      if (e.isDeleted) continue
      const splits = e.splits ?? []
      const mine = splits.find((s) => normaliseEmail(s.email) === me)
      const paidByMe = normaliseEmail(e.paidBy) === me
      if (!mine && !paidByMe) continue

      rows.push({
        id: e.id,
        groupId: group.id,
        groupName: group.name,
        date: e.date ?? '',
        createdAt: e.createdAt ?? '',
        description: e.description ?? '',
        notes: e.notes ?? '',
        category: categoryOf(e),
        amount: e.amount,
        paidByMe,
        paidByName: nameOf(e.paidBy),
        inSplit: Boolean(mine),
        yourShare: mine?.amount ?? 0,
        youPaid: paidByMe ? e.amount : 0,
        splitBetween: formatSplits(splits, nameOf),
      })
    }
  }
  return rows
}

// Rows without a date only show under "All time".
export function filterReportRows(rows, { from, to, all, groupId, category }) {
  return rows.filter(
    (r) =>
      (all || (r.date && r.date >= from && r.date <= to)) &&
      (!groupId || r.groupId === groupId) &&
      (!category || r.category === category),
  )
}

export function summarise(rows, { from, to }) {
  const yourShare = rows.reduce((t, r) => t + r.yourShare, 0)
  const youPaid = rows.reduce((t, r) => t + r.youPaid, 0)
  const months = monthsBetween(from, to).length
  return {
    yourShare,
    youPaid,
    count: rows.length,
    groupCount: new Set(rows.map((r) => r.groupId)).size,
    monthlyAverage: months ? Math.round(yourShare / months) : 0,
  }
}

// ---------- chart buckets ----------

export const MAX_MONTH_BARS = 24

// One bucket per month in the period (empty months included), or per quarter
// when the period spans more than MAX_MONTH_BARS months. Each bucket has its own
// from/to so the page can filter the table to it.
export function bucketRows(rows, { from, to }) {
  const months = monthsBetween(from, to)
  const multiYear = from.slice(0, 4) !== to.slice(0, 4)

  let buckets
  if (months.length <= MAX_MONTH_BARS) {
    // Across years, the first bar and every January carry the year ("Jan 26").
    buckets = months.map((m, i) => {
      const [y, mm] = m.split('-').map(Number)
      const short = MONTH_SHORT[mm - 1]
      return {
        key: m,
        label: multiYear && (mm === 1 || i === 0) ? `${short} ${String(y).slice(2)}` : short,
        longLabel: `${MONTH_LONG[mm - 1]} ${y}`,
        from: `${m}-01`,
        to: lastDayOf(m),
      }
    })
  } else {
    const quarters = new Map()
    for (const m of months) {
      const [y, mm] = m.split('-').map(Number)
      const q = Math.ceil(mm / 3)
      const key = `${y}-Q${q}`
      if (!quarters.has(key)) {
        const start = `${y}-${pad((q - 1) * 3 + 1)}`
        quarters.set(key, {
          key,
          label: `Q${q} ${String(y).slice(2)}`,
          longLabel: `Q${q} ${y}`,
          from: `${start}-01`,
          to: lastDayOf(addMonths(start, 2)),
        })
      }
    }
    buckets = [...quarters.values()]
  }

  return buckets.map((b) => {
    const inBucket = rows.filter((r) => r.date && r.date >= b.from && r.date <= b.to)
    return {
      ...b,
      yourShare: inBucket.reduce((t, r) => t + r.yourShare, 0),
      count: inBucket.length,
    }
  })
}

// ---------- display ----------

// '2026-12-08' -> '08 Dec' this year, '08 Dec 2025' otherwise; '—' if missing.
export function formatReportDate(date, today) {
  if (!date) return '—'
  const [y, m, d] = date.split('-')
  const base = `${d} ${MONTH_SHORT[Number(m) - 1]}`
  return y === today.slice(0, 4) ? base : `${base} ${y}`
}

// '2025-03-14T…' -> 'Mar 2025', for telling apart groups with the same name.
export function monthYearLabel(isoDate) {
  if (!isoDate) return ''
  const [y, m] = isoDate.slice(0, 7).split('-')
  return `${MONTH_SHORT[Number(m) - 1]} ${y}`
}

const SORTERS = {
  date: (a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt),
  amount: (a, b) => a.amount - b.amount,
  yourShare: (a, b) => a.yourShare - b.yourShare,
}

// Ties on amount / share fall back to newest first. Undated rows go last.
export function sortReportRows(rows, { key, dir }) {
  const sign = dir === 'asc' ? 1 : -1
  const byDateDesc = (a, b) => -SORTERS.date(a, b)
  return [...rows].sort((a, b) => {
    if (key === 'date' && !a.date !== !b.date) return a.date ? -1 : 1
    return sign * (SORTERS[key] ?? SORTERS.date)(a, b) || byDateDesc(a, b)
  })
}
