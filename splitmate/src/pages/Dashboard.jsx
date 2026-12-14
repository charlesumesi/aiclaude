import { useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import * as storage from '../data/storage.js'
import { useAsyncData } from '../hooks/useAsyncData.js'
import { computeNetBalances } from '../utils/balances.js'
import { formatMoney } from '../utils/money.js'
import { budgetStatus } from '../utils/budget.js'
import Avatar from '../components/Avatar.jsx'
import { useDocumentTitle } from '../hooks/useDocumentTitle.js'

async function loadDashboard(user) {
  const groups = await storage.getGroupsForUser(user.id)
  // One batched read for every group's expenses and settlements, not a few per group.
  const byGroup = await storage.getBalanceDataForGroups(groups)
  const me = storage.normaliseEmail(user.email)
  const withBalances = groups.map((group) => {
    const { expenses, settlements } = byGroup.get(group.id)
    const net = computeNetBalances(
      group.members.map((m) => m.email),
      expenses,
      settlements,
    )
    return {
      ...group,
      myBalance: net.get(me) ?? 0,
      // Settled = everyone is even. A group with no expenses has nothing settled yet, so it stays Active.
      settled: expenses.length > 0 && [...net.values()].every((n) => n === 0),
      budgetStatus: budgetStatus(group.budget, expenses),
    }
  })
  return withBalances.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
}

// Pill states what the number means; the number itself is the big figure next to it.
function GroupBalance({ amount }) {
  if (amount === 0) return <span className="pill pill-settled">All settled</span>
  const owed = amount > 0
  return (
    <div className="flex flex-col items-end gap-1.5">
      <span className={`pill ${owed ? 'pill-pos' : 'pill-neg'}`}>
        {owed ? 'You’re owed' : 'You owe'}
      </span>
      <span className={`amount text-xl font-extrabold ${owed ? 'text-pos' : 'text-neg'}`}>
        {formatMoney(amount)}
      </span>
    </div>
  )
}

function SummaryCard({ label, amount, tone, prefix = '' }) {
  const colour = { pos: 'text-pos', neg: 'text-neg', none: 'text-ink' }[tone]
  return (
    <div className="card px-6 py-6">
      <p className="text-xs text-ink-2">{label}</p>
      <p className={`amount mt-2 text-2xl font-extrabold ${colour}`}>
        {prefix}
        {formatMoney(amount)}
      </p>
    </div>
  )
}

// A short budget summary; the balance stays the main figure on the card.
function BudgetLine({ status }) {
  if (status.over > 0) {
    return (
      <p className="mt-2 text-xs font-semibold tabular-nums text-neg">
        {formatMoney(status.over)} over budget
      </p>
    )
  }
  return (
    <p className="mt-2 text-xs tabular-nums text-ink-3">
      {/* floor, so "100%" only shows when the budget is fully spent */}
      {Math.floor(status.percent)}% of {formatMoney(status.budget)} budget
    </p>
  )
}

function MemberStack({ members }) {
  const shown = members.slice(0, 4)
  return (
    <span className="flex -space-x-1.5">
      {shown.map((m) => (
        <Avatar key={m.email} name={m.name} email={m.email} className="ring-2 ring-surface" />
      ))}
    </span>
  )
}

const TABS = [
  { key: 'active', label: 'Active', empty: 'No groups with balances to settle.' },
  {
    key: 'settled',
    label: 'Settled',
    empty: 'No settled groups yet. A group moves here once everyone is even.',
  },
]

// WAI-ARIA tabs with automatic activation: arrows, Home and End move and select.
function GroupTabs({ selected, counts, onSelect }) {
  const refs = useRef({})
  function onKeyDown(e) {
    const i = TABS.findIndex((t) => t.key === selected)
    const next = {
      ArrowRight: (i + 1) % TABS.length,
      ArrowLeft: (i - 1 + TABS.length) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    }[e.key]
    if (next === undefined) return
    e.preventDefault()
    onSelect(TABS[next].key)
    refs.current[TABS[next].key]?.focus()
  }
  return (
    <div
      role="tablist"
      aria-label="Your groups"
      className="flex gap-6 border-b border-line"
      onKeyDown={onKeyDown}
    >
      {TABS.map((t) => {
        const isSelected = t.key === selected
        return (
          <button
            key={t.key}
            ref={(el) => (refs.current[t.key] = el)}
            type="button"
            role="tab"
            id={`groups-tab-${t.key}`}
            aria-selected={isSelected}
            aria-controls="groups-panel"
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onSelect(t.key)}
            className={`-mb-px border-b-2 pb-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              isSelected
                ? 'border-primary text-primary'
                : 'border-transparent text-ink-2 hover:text-ink'
            }`}
          >
            {t.label} <span className="tabular-nums">({counts[t.key]})</span>
          </button>
        )
      })}
    </div>
  )
}

export default function Dashboard() {
  useDocumentTitle('Dashboard')
  const { user } = useAuth()
  const { data: groups, loading, error } = useAsyncData(() => loadDashboard(user), [user.id])
  // The tab lives in the URL (?tab=settled), so Back from a group returns to the same tab.
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = searchParams.get('tab') === 'settled' ? 'settled' : 'active'
  const selectTab = (key) =>
    setSearchParams(key === 'active' ? {} : { tab: key }, { replace: true })

  if (loading) return <p className="text-sm text-ink-3">Loading…</p>
  if (error)
    return <p className="text-sm text-danger">Couldn’t load your groups: {error.message}</p>

  const youOwe = groups.reduce((t, g) => t + Math.min(g.myBalance, 0), 0)
  const owedToYou = groups.reduce((t, g) => t + Math.max(g.myBalance, 0), 0)
  const net = owedToYou + youOwe
  const counts = {
    active: groups.filter((g) => !g.settled).length,
    settled: groups.filter((g) => g.settled).length,
  }
  const shown = groups.filter((g) => (tab === 'settled') === g.settled)

  return (
    <div className="space-y-10">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl text-ink">Hi, {user.name}</h1>
        {groups.length > 0 && (
          <Link to="/group/new" className="btn btn-primary">
            Create group
          </Link>
        )}
      </div>

      <section className="grid gap-8 sm:grid-cols-3">
        <SummaryCard label="Total you owe" amount={youOwe} tone={youOwe < 0 ? 'neg' : 'none'} />
        <SummaryCard
          label="Total owed to you"
          amount={owedToYou}
          tone={owedToYou > 0 ? 'pos' : 'none'}
        />
        <SummaryCard
          label="Net balance"
          amount={net}
          prefix={net < 0 ? '−' : net > 0 ? '+' : ''}
          tone={net > 0 ? 'pos' : net < 0 ? 'neg' : 'none'}
        />
      </section>

      <section>
        <h2 className="section-title mb-4">Your groups</h2>
        {groups.length === 0 ? (
          <div className="card py-12 text-center">
            <p className="text-sm text-ink-3">You’re not in any groups yet.</p>
            <Link to="/group/new" className="btn btn-primary mt-5">
              Create group
            </Link>
          </div>
        ) : (
          <>
            <GroupTabs selected={tab} counts={counts} onSelect={selectTab} />
            <div
              role="tabpanel"
              id="groups-panel"
              aria-labelledby={`groups-tab-${tab}`}
              className="mt-6"
            >
              {shown.length === 0 ? (
                <div className="card py-12 text-center">
                  <p className="text-sm text-ink-3">{TABS.find((t) => t.key === tab).empty}</p>
                </div>
              ) : (
                <ul className="grid grid-cols-1 gap-6 md:grid-cols-2">
                  {shown.map((g) => (
                    <li key={g.id}>
                      <Link
                        to={`/group/${g.id}`}
                        className="card flex h-full items-center justify-between gap-4 px-6 py-6 transition-colors hover:border-ink-3"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-lg text-ink">{g.name}</p>
                          <div className="mt-2 flex items-center gap-2">
                            <MemberStack members={g.members} />
                            <span className="text-sm whitespace-nowrap text-ink-2">
                              {g.members.length} {g.members.length === 1 ? 'member' : 'members'}
                            </span>
                          </div>
                          {g.budgetStatus && <BudgetLine status={g.budgetStatus} />}
                        </div>
                        <GroupBalance amount={g.myBalance} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
