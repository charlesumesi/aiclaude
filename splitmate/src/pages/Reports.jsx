import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import * as storage from '../data/storage.js'
import { useAsyncData } from '../hooks/useAsyncData.js'
import { CATEGORIES } from '../utils/categories.js'
import { formatMoney } from '../utils/money.js'
import {
  DEFAULT_PERIOD,
  PERIODS,
  bucketRows,
  buildReportRows,
  filterReportRows,
  formatReportDate,
  localToday,
  monthYearLabel,
  periodRange,
  sortReportRows,
  summarise,
} from '../utils/reports.js'
import { downloadReport } from '../utils/reportExport.js'
import MonthlyBarChart from '../components/MonthlyBarChart.jsx'
import { useDocumentTitle } from '../hooks/useDocumentTitle.js'

const PAGE_SIZE = 25

async function loadReports(user) {
  const groups = await storage.getGroupsForUser(user.id)
  // One batched read for every group's expenses (settlements are not spending).
  const byGroup = await storage.getBalanceDataForGroups(groups)
  const rows = buildReportRows(groups, byGroup, storage.normaliseEmail(user.email))
  return { groups, rows }
}

// Group dropdown options, A→Z, with the creation month added to repeated names.
function groupOptions(groups) {
  const counts = new Map()
  for (const g of groups) counts.set(g.name, (counts.get(g.name) ?? 0) + 1)
  return [...groups]
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''),
    )
    .map((g) => ({
      id: g.id,
      label: counts.get(g.name) > 1 ? `${g.name} (${monthYearLabel(g.createdAt)})` : g.name,
    }))
}

function DownloadIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 2.5v8m0 0L4.75 7.25M8 10.5l3.25-3.25M2.75 13.25h10.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function NoteIcon({ notes }) {
  return (
    <span title={notes} className="ml-1.5 inline-flex shrink-0 align-middle text-ink-3">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M3.5 2.5h6l3 3v8h-9zM9.5 2.5v3h3M5.5 8.5h5M5.5 11h3.5"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
      <span className="sr-only">Notes: {notes}</span>
    </span>
  )
}

function SummaryCard({ label, value, detail }) {
  return (
    <div className="card px-5 py-3">
      <p className="text-sm text-ink-2">{label}</p>
      <p className="amount mt-1 text-xl text-ink">{value}</p>
      {detail && <p className="mt-0.5 text-xs text-ink-3">{detail}</p>}
    </div>
  )
}

function Select({ id, label, value, onChange, disabled, children }) {
  return (
    <div className="min-w-0 sm:max-w-56 sm:flex-1">
      <label htmlFor={id} className="label">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="input disabled:cursor-not-allowed disabled:opacity-60"
      >
        {children}
      </select>
    </div>
  )
}

// The arrow goes on the outer side (left for right-aligned columns) so the
// label lines up with the figures below it.
function SortHeader({ label, sortKey, sort, onSort, alignRight = false, className = '' }) {
  const active = sort.key === sortKey
  const ariaSort = active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'
  const arrow = (
    <span aria-hidden="true" className={active ? '' : 'invisible'}>
      {sort.dir === 'asc' ? '▴' : '▾'}
    </span>
  )
  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={`py-2 font-medium ${alignRight ? 'text-right' : ''} ${className}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 rounded hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${active ? 'text-ink' : ''}`}
      >
        {alignRight && arrow}
        {label}
        {!alignRight && arrow}
      </button>
    </th>
  )
}

function ReportSkeleton() {
  const block = 'animate-pulse rounded-lg bg-settled-bg'
  return (
    <div aria-hidden="true" className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`${block} h-24`} />
        ))}
      </div>
      <div className={`${block} h-56`} />
      <div className={`${block} h-48`} />
    </div>
  )
}

function EmptyCard({ title, body, action }) {
  return (
    <div className="card py-12 text-center">
      <p className="text-base text-ink">{title}</p>
      <p className="mt-1 text-sm text-ink-2">{body}</p>
      <div className="mt-5">{action}</div>
    </div>
  )
}

export default function Reports() {
  useDocumentTitle('Reports')
  const { user } = useAuth()
  const { data, loading, error, reload } = useAsyncData(() => loadReports(user), [user.id])
  const [params, setParams] = useSearchParams()
  const [sort, setSort] = useState({ key: 'date', dir: 'desc' })
  const [shown, setShown] = useState(PAGE_SIZE)
  const [bucket, setBucket] = useState(null) // chart bar picked to narrow the table
  const today = localToday()

  // Filters live in the URL; anything unknown falls back to the default.
  const periodParam = params.get('period')
  const period = PERIODS.some((p) => p.key === periodParam) ? periodParam : DEFAULT_PERIOD
  const groupParam = params.get('group')
  const groupId = data?.groups.some((g) => g.id === groupParam) ? groupParam : ''
  const categoryParam = params.get('category')
  const category = CATEGORIES.includes(categoryParam) ? categoryParam : ''

  function setFilter(name, value, fallback = '') {
    const next = new URLSearchParams(params)
    if (!value || value === fallback) next.delete(name)
    else next.set(name, value)
    setParams(next, { replace: true })
    setShown(PAGE_SIZE)
    setBucket(null)
  }

  function resetFilters() {
    setParams(new URLSearchParams(), { replace: true })
    setShown(PAGE_SIZE)
    setBucket(null)
  }

  const report = useMemo(() => {
    if (!data) return null
    const range = periodRange(period, today, data.rows)
    const rows = filterReportRows(data.rows, { ...range, groupId, category })
    return { range, rows, totals: summarise(rows, range), buckets: bucketRows(rows, range) }
  }, [data, period, groupId, category, today])

  const tableRows = useMemo(() => {
    if (!report) return []
    const rows = bucket
      ? report.rows.filter((r) => r.date && r.date >= bucket.from && r.date <= bucket.to)
      : report.rows
    return sortReportRows(rows, sort)
  }, [report, bucket, sort])

  const options = useMemo(() => (data ? groupOptions(data.groups) : []), [data])

  function handleSort(key) {
    setSort((s) =>
      s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' },
    )
  }

  const canExport = Boolean(report?.rows.length)
  const exportHint = loading
    ? 'Loading your expenses'
    : error
      ? 'Your expenses couldn’t be loaded'
      : 'No expenses to export for these filters'

  function handleDownload() {
    if (!canExport) return
    const groupName = data.groups.find((g) => g.id === groupId)?.name
    downloadReport(report.rows, report.range, groupName, category)
  }

  const hasGroups = Boolean(data?.groups.length)
  const hasAnyRows = Boolean(data?.rows.length)
  const showFilters = loading || (hasGroups && hasAnyRows)

  return (
    <div className="space-y-4">
      <div>
        <Link to="/dashboard" className="text-sm text-ink-2 transition-colors hover:text-ink">
          ← Back to dashboard
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl text-ink">Reports</h1>
            <p className="text-sm text-ink-2">Your spending across all your groups</p>
          </div>
          <span title={canExport ? undefined : exportHint}>
            <button
              type="button"
              onClick={handleDownload}
              aria-disabled={!canExport || undefined}
              aria-describedby={canExport ? undefined : 'download-unavailable'}
              className="btn btn-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-primary"
            >
              <DownloadIcon />
              Download CSV
            </button>
            {!canExport && (
              <span id="download-unavailable" className="sr-only">
                {exportHint}
              </span>
            )}
          </span>
        </div>
      </div>

      {showFilters && (
        <div className="grid gap-3 sm:flex sm:gap-4">
          <Select
            id="report-period"
            label="Period"
            value={period}
            disabled={loading}
            onChange={(v) => setFilter('period', v, DEFAULT_PERIOD)}
          >
            {PERIODS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </Select>
          <Select
            id="report-group"
            label="Group"
            value={groupId}
            disabled={loading}
            onChange={(v) => setFilter('group', v)}
          >
            <option value="">All groups</option>
            {options.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </Select>
          <Select
            id="report-category"
            label="Category"
            value={category}
            disabled={loading}
            onChange={(v) => setFilter('category', v)}
          >
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>
      )}

      {loading ? (
        <ReportSkeleton />
      ) : error ? (
        <div className="card py-10 text-center">
          <p role="alert" className="text-sm text-ink">
            Couldn’t load your reports.
          </p>
          <button type="button" onClick={reload} className="btn btn-secondary mt-4">
            Try again
          </button>
        </div>
      ) : !hasGroups ? (
        <EmptyCard
          title="No reports yet"
          body="Create a group and add an expense to see your spending here."
          action={
            <Link to="/group/new" className="btn btn-primary">
              Create a group
            </Link>
          }
        />
      ) : !hasAnyRows ? (
        <EmptyCard
          title="Nothing to report yet"
          body="Expenses you pay for or share in will appear here."
          action={
            <Link to="/dashboard" className="link text-sm">
              Go to your dashboard
            </Link>
          }
        />
      ) : (
        <ReportBody
          report={report}
          tableRows={tableRows}
          bucket={bucket}
          setBucket={(b) => {
            setBucket(b)
            setShown(PAGE_SIZE)
          }}
          sort={sort}
          onSort={handleSort}
          shown={shown}
          onShowMore={() => setShown((n) => n + PAGE_SIZE)}
          onReset={resetFilters}
          today={today}
        />
      )}
    </div>
  )
}

function ReportBody({
  report,
  tableRows,
  bucket,
  setBucket,
  sort,
  onSort,
  shown,
  onShowMore,
  onReset,
  today,
}) {
  const { totals, buckets, range } = report
  const empty = totals.count === 0
  const visible = tableRows.slice(0, shown)

  const peak = buckets.reduce((best, b) => (b.yourShare > (best?.yourShare ?? 0) ? b : best), null)
  const span = buckets.length
    ? `${buckets[0].longLabel} to ${buckets.at(-1).longLabel}`
    : 'this period'
  const chartSummary = peak
    ? `Your share by ${buckets[0].key.includes('Q') ? 'quarter' : 'month'}, ${span}, highest ${formatMoney(peak.yourShare)} in ${peak.longLabel}`
    : `Your share by month, ${span}: no expenses`

  return (
    <>
      <p aria-live="polite" className="sr-only">
        {totals.count} {totals.count === 1 ? 'expense' : 'expenses'}, your share{' '}
        {formatMoney(totals.yourShare)}
      </p>

      <section className="grid gap-4 sm:grid-cols-3" aria-label="Totals">
        <SummaryCard
          label="Your share"
          value={formatMoney(totals.yourShare)}
          detail={`Avg ${formatMoney(totals.monthlyAverage)} / month`}
        />
        <SummaryCard
          label="You paid"
          value={formatMoney(totals.youPaid)}
          detail={`across ${totals.groupCount} ${totals.groupCount === 1 ? 'group' : 'groups'}`}
        />
        <SummaryCard label="Expenses" value={totals.count} />
      </section>

      <section className="card pb-3">
        <h2 className="section-title mb-1">
          Your share by {buckets[0]?.key.includes('Q') ? 'quarter' : 'month'}
        </h2>
        <div className="relative">
          <MonthlyBarChart
            buckets={buckets}
            summary={chartSummary}
            selectedKey={bucket?.key}
            onSelect={setBucket}
          />
          {empty && (
            <p className="absolute inset-0 flex items-center justify-center pb-6 pl-12 text-sm text-ink-3">
              No expenses in this period
            </p>
          )}
        </div>
      </section>

      <section className="card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="section-title mb-0">Expenses</h2>
          {bucket && (
            <button
              type="button"
              onClick={() => setBucket(null)}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-page px-3 py-1 text-xs font-medium text-ink hover:border-ink-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              {bucket.longLabel}
              <span aria-hidden="true">✕</span>
              <span className="sr-only">(clear month filter)</span>
            </button>
          )}
        </div>

        {empty ? (
          <div className="py-8 text-center">
            <p className="text-sm text-ink-2">No expenses match these filters.</p>
            <button type="button" onClick={onReset} className="link mt-2 text-sm">
              Reset filters
            </button>
          </div>
        ) : (
          <>
            {/* md and up: a real table. */}
            <table className="hidden w-full table-fixed text-sm md:table">
              <caption className="sr-only">
                Your expenses from {range.from} to {range.to}
              </caption>
              <thead className="border-b border-line text-left text-xs text-ink-2">
                <tr>
                  <SortHeader
                    label="Date"
                    sortKey="date"
                    sort={sort}
                    onSort={onSort}
                    className="w-28"
                  />
                  <th scope="col" className="w-36 py-2 font-medium">
                    Group
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Description
                  </th>
                  <th scope="col" className="w-32 py-2 font-medium">
                    Category
                  </th>
                  <SortHeader
                    label="Amount"
                    sortKey="amount"
                    sort={sort}
                    onSort={onSort}
                    alignRight
                    className="w-24"
                  />
                  <th scope="col" className="w-32 py-2 pl-4 font-medium">
                    Paid by
                  </th>
                  <SortHeader
                    label="Your share"
                    sortKey="yourShare"
                    sort={sort}
                    onSort={onSort}
                    alignRight
                    className="w-28"
                  />
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.id} className="border-b border-line last:border-0">
                    <td className="py-2.5 whitespace-nowrap text-ink-2">
                      {formatReportDate(r.date, today)}
                    </td>
                    <td className="truncate py-2.5 pr-3">
                      <Link to={`/group/${r.groupId}`} className="link" title={r.groupName}>
                        {r.groupName}
                      </Link>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex min-w-0 items-center">
                        <span className="truncate text-ink" title={r.description}>
                          {r.description}
                        </span>
                        {r.notes && <NoteIcon notes={r.notes} />}
                      </div>
                    </td>
                    <td className="truncate py-2.5 pr-3 text-ink-2">{r.category}</td>
                    <td className="amount py-2.5 text-right text-ink-2">{formatMoney(r.amount)}</td>
                    <td className="truncate py-2.5 pl-4 text-ink-2" title={r.paidByName}>
                      {r.paidByMe ? 'You' : r.paidByName}
                    </td>
                    <td className="amount py-2.5 text-right text-ink">
                      {r.inSplit ? (
                        formatMoney(r.yourShare)
                      ) : (
                        <span title="You paid but aren’t in the split">
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">Not in the split</span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Below md: compact rows, no sideways scrolling. */}
            <ul className="divide-y divide-line md:hidden">
              {visible.map((r) => (
                <li key={r.id} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-ink">
                      {r.description}
                      {r.notes && <NoteIcon notes={r.notes} />}
                    </p>
                    <p className="truncate text-xs text-ink-2">
                      {formatReportDate(r.date, today)} · {r.category} ·{' '}
                      <Link to={`/group/${r.groupId}`} className="link">
                        {r.groupName}
                      </Link>
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="amount text-sm text-ink">
                      {r.inSplit ? formatMoney(r.yourShare) : '—'}
                    </p>
                    <p className="text-xs text-ink-3">
                      {r.paidByMe ? 'You paid' : `${r.paidByName} paid`} {formatMoney(r.amount)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-xs text-ink-2">
              {tableRows.length > shown && (
                <button type="button" onClick={onShowMore} className="btn btn-secondary">
                  Show {Math.min(PAGE_SIZE, tableRows.length - shown)} more
                </button>
              )}
              <span>
                Showing {visible.length} of {tableRows.length}
              </span>
            </div>
          </>
        )}
      </section>
    </>
  )
}
