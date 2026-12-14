import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import * as storage from '../data/storage.js'
import { useAsyncData } from '../hooks/useAsyncData.js'
import { computeNetBalances, settleDebts } from '../utils/balances.js'
import { formatMoney } from '../utils/money.js'
import { memberLabel, memberLabelByEmail } from '../utils/members.js'
import { categoryOf } from '../utils/categories.js'
import { downloadGroupHistory } from '../utils/groupExport.js'
import { budgetStatus } from '../utils/budget.js'
import AddExpenseModal from '../components/AddExpenseModal.jsx'
import ExpenseDetailModal from '../components/ExpenseDetailModal.jsx'
import Avatar, { DEFAULT_AVATAR } from '../components/Avatar.jsx'
import MemberBadge from '../components/MemberBadge.jsx'
import { useDocumentTitle } from '../hooks/useDocumentTitle.js'

async function loadGroup(groupId, userId) {
  const group = await storage.getGroup(groupId)
  // Only active members can see a group.
  if (!group || !group.members.some((m) => m.userId === userId && m.status === 'active')) {
    return null
  }
  const [expenses, recorded] = await Promise.all([
    storage.getExpenses(groupId),
    storage.getSettlements(groupId),
  ])
  return { group, expenses, recorded }
}

function formatDate(iso) {
  if (!iso) return ''
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

// Keyed by group and user so modal and Settle Up state start fresh when either changes.
export default function GroupDetail() {
  const { id } = useParams()
  const { user } = useAuth()
  return <GroupDetailPage key={`${id}:${user.id}`} />
}

function GroupDetailPage() {
  const { id } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()
  const { data, loading, error, reload } = useAsyncData(() => loadGroup(id, user.id), [id, user.id])
  useDocumentTitle(data?.group?.name)
  const [showAdd, setShowAdd] = useState(false)
  const closeModal = useCallback(() => setShowAdd(false), [])
  const [viewing, setViewing] = useState(null)
  const closeDetail = useCallback(() => setViewing(null), [])
  // Settle Up: key of the payment being saved, and the last failure (by key).
  const [settling, setSettling] = useState(null)
  // Set synchronously so a second click before React re-renders can't record a duplicate.
  const settlingRef = useRef(false)
  // After a payment is saved, the guard stays on until the reloaded data arrives,
  // so the paid suggestion can't be clicked again while it is still on screen.
  useEffect(() => {
    settlingRef.current = false
    setSettling(null)
  }, [data])
  const [settleError, setSettleError] = useState(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState(null)

  if (loading) return <p className="text-sm text-ink-3">Loading…</p>
  if (error) return <p className="text-sm text-danger">Couldn’t load this group: {error.message}</p>
  if (!data) {
    return (
      <div className="card py-12 text-center">
        <p className="text-sm text-ink-3">
          This group doesn’t exist, or you’re not a member of it.
        </p>
        <Link to="/dashboard" className="link mt-3 inline-block text-sm">
          Back to dashboard
        </Link>
      </div>
    )
  }

  const { group, expenses, recorded } = data
  const me = storage.normaliseEmail(user.email)
  const label = (email) => memberLabelByEmail(group.members, email, me)
  // Mid-sentence form: "for you" rather than "for You".
  const inline = (email) => (email === me ? 'you' : label(email))
  const pendingCount = group.members.filter((m) => m.status === 'pending').length

  // "Split equally between all 4", "Split unevenly between 3 of 5", "Just for Bob".
  function splitSummary(e) {
    const n = e.splits?.length ?? 0
    if (n === 0) return 'Not split'
    if (n === 1) return `Just for ${inline(e.splits[0].email)}`
    const how = e.splitType === 'manual' ? 'Split unevenly' : 'Split equally'
    const total = group.members.length
    return n === total ? `${how} between all ${n}` : `${how} between ${n} of ${total}`
  }

  const sortedExpenses = [...expenses].sort(
    (a, b) =>
      (b.date ?? '').localeCompare(a.date ?? '') ||
      (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
  )

  const net = computeNetBalances(
    group.members.map((m) => m.email),
    expenses,
    recorded,
  )
  const settlements = settleDebts(net)
  // Payments involving the current user come first.
  const mine = settlements.filter((s) => s.from === me || s.to === me)
  const others = settlements.filter((s) => s.from !== me && s.to !== me)

  const modalMembers = group.members.map((m) => ({
    email: m.email,
    label: memberLabel(m, me) + (m.status === 'pending' ? ' (pending)' : ''),
  }))

  async function handleAddExpense(expense) {
    await storage.addExpense({ ...expense, groupId: group.id, createdBy: user.id })
    setShowAdd(false)
    reload()
  }

  // Records a suggested payment the current user is part of as paid. Balances
  // are recalculated with it on reload, so the payment drops out of the list.
  async function handleSettleUp(s) {
    const key = `${s.from}-${s.to}`
    const text =
      s.from === me
        ? `Record that you paid ${label(s.to)} ${formatMoney(s.amount)}?`
        : `Record that ${label(s.from)} paid you ${formatMoney(s.amount)}?`
    if (settlingRef.current) return
    if (!window.confirm(text)) return
    settlingRef.current = true
    setSettling(key)
    setSettleError(null)
    try {
      await storage.recordSettlement({
        groupId: group.id,
        from: s.from,
        to: s.to,
        amount: s.amount,
        createdBy: user.id,
      })
    } catch (err) {
      setSettleError({ key, message: err.message })
      settlingRef.current = false
      setSettling(null)
      return
    }
    // Leave the guard on: the effect on `data` clears it once the reload lands.
    reload()
  }

  const canExport = expenses.some((e) => !e.isDeleted)
  // null when the group has no budget.
  const budget = budgetStatus(group.budget, expenses)

  async function handleExport() {
    if (!canExport || exporting) return
    setExporting(true)
    setExportError(null)
    try {
      await downloadGroupHistory(group.id, group.name)
    } catch (err) {
      setExportError(err.message)
    } finally {
      setExporting(false)
    }
  }

  async function handleDelete(expense) {
    if (!window.confirm(`Delete “${expense.description}”?`)) return
    try {
      await storage.softDeleteExpense(expense.id, user.id)
    } catch (err) {
      window.alert(`Couldn’t delete this expense: ${err.message}`)
    }
    reload()
  }

  async function handleDeleteGroup() {
    const count = expenses.length
    const ok = window.confirm(
      `Delete the group “${group.name}”` +
        (count ? ` and its ${count} expense${count === 1 ? '' : 's'}` : '') +
        '? It will disappear for every member.',
    )
    if (!ok) return
    try {
      await storage.softDeleteGroup(group.id, user.id)
    } catch (err) {
      window.alert(`Couldn’t delete this group: ${err.message}`)
      return
    }
    navigate('/dashboard', { replace: true })
  }

  return (
    <div className="space-y-8">
      <div>
        <Link to="/dashboard" className="text-sm text-ink-2 transition-colors hover:text-ink">
          ← Back to dashboard
        </Link>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
          <h1 className="min-w-0 truncate text-xl text-ink">{group.name}</h1>
          <div className="flex flex-wrap items-center gap-3">
            {user.id === group.createdBy && (
              <Link to={`/group/${group.id}/settings`} className="btn btn-secondary">
                Settings
              </Link>
            )}
            <span title={canExport ? undefined : 'No expenses to export yet'}>
              <button
                type="button"
                onClick={handleExport}
                disabled={exporting}
                aria-disabled={!canExport || undefined}
                aria-describedby={canExport ? undefined : 'export-unavailable'}
                className="btn btn-secondary aria-disabled:cursor-not-allowed aria-disabled:bg-surface aria-disabled:opacity-60"
              >
                {exporting ? 'Exporting…' : 'Export history'}
              </button>
              {!canExport && (
                <span id="export-unavailable" className="sr-only">
                  No expenses to export yet
                </span>
              )}
            </span>
            <button onClick={() => setShowAdd(true)} className="btn btn-primary">
              Add expense
            </button>
          </div>
        </div>
        {exportError && (
          <p role="alert" className="mt-2 text-xs text-danger">
            Couldn’t export the history: {exportError}
          </p>
        )}
        <p className="mt-1 text-xs text-ink-3">
          {group.createdAt && `Created ${formatDate(group.createdAt)} · `}
          {expenses.length} {expenses.length === 1 ? 'expense' : 'expenses'}
        </p>
        {budget && <BudgetProgress status={budget} />}
      </div>

      {/* Wide screens: expenses lead on the left; balances, then members, support on the right.
          Narrow screens stack in DOM order: expenses, balances, members. */}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-10 gap-y-10 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section aria-labelledby="expenses-title">
          <h2 id="expenses-title" className="section-title">
            Expenses <span className="font-normal text-ink-3">{sortedExpenses.length}</span>
          </h2>
          {sortedExpenses.length === 0 ? (
            <div className="card py-12 text-center">
              <p className="text-base font-medium text-ink">No expenses yet</p>
              <p className="mt-1 text-sm text-ink-2">
                Add what someone paid for, and Splitmate works out who owes whom.
              </p>
              <button onClick={() => setShowAdd(true)} className="btn btn-primary mt-5">
                Add the first expense
              </button>
            </div>
          ) : (
            <ul className="space-y-3">
              {sortedExpenses.map((e) => {
                const myShare = e.splits?.find((s) => s.email === me)?.amount
                return (
                  <li key={e.id} className="card relative p-0 transition-colors hover:border-ink-3">
                    <button
                      type="button"
                      onClick={() => setViewing(e)}
                      className="block w-full rounded-xl px-5 py-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                      aria-label={`${e.description}, ${formatMoney(e.amount)}. See how it’s shared`}
                    >
                      <span className="flex items-baseline justify-between gap-4">
                        <span className="min-w-0 truncate text-lg font-semibold text-ink">
                          {e.description}
                        </span>
                        <span className="amount shrink-0 text-xl text-ink">
                          {formatMoney(e.amount)}
                        </span>
                      </span>
                      <span className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-sm text-ink-2">
                        <span className="min-w-0 sm:truncate">
                          {label(e.paidBy)} paid · {splitSummary(e)}
                        </span>
                        {myShare != null && (
                          <span className="shrink-0">
                            Your share{' '}
                            <span className="amount text-ink">{formatMoney(myShare)}</span>
                          </span>
                        )}
                      </span>
                      <span className="mt-2 flex min-w-0 items-center gap-2 pr-16 text-xs text-ink-3">
                        <span className="badge shrink-0 bg-settled-bg text-settled">
                          {categoryOf(e)}
                        </span>
                        <span className="shrink-0">{formatDate(e.date)}</span>
                        {e.notes && (
                          <span className="min-w-0 truncate" title={e.notes}>
                            · {e.notes}
                          </span>
                        )}
                      </span>
                    </button>
                    <button
                      onClick={() => handleDelete(e)}
                      className="absolute bottom-2.5 right-3 rounded-md px-2 py-1 text-xs text-ink-3 transition-colors hover:bg-neg-bg hover:text-danger focus-visible:outline-2 focus-visible:outline-primary"
                      aria-label={`Delete ${e.description}`}
                    >
                      Delete
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <div className="space-y-8">
          <section aria-labelledby="balances-title">
            <h2 id="balances-title" className="section-title">
              Balances
            </h2>
            {settlements.length === 0 ? (
              <div className="card flex items-center justify-between gap-4">
                <p className="text-sm text-ink-2">Nobody owes anybody.</p>
                <span className="pill pill-settled">All settled</span>
              </div>
            ) : (
              <div className="space-y-3">
                {mine.length === 0 && (
                  <div className="card flex items-center justify-between gap-4 py-4">
                    <p className="text-sm text-ink-2">You don’t owe anyone, and no one owes you.</p>
                    <span className="pill pill-settled shrink-0">All settled</span>
                  </div>
                )}
                {mine.map((s) => {
                  const iOwe = s.from === me
                  const other = iOwe ? s.to : s.from
                  const otherMember = group.members.find((m) => m.email === other)
                  const key = `${s.from}-${s.to}`
                  const saving = settling === key
                  const failed = settleError?.key === key ? settleError.message : null
                  return (
                    <div
                      key={key}
                      className={`rounded-xl px-4 py-4 ${iOwe ? 'bg-neg-bg text-neg' : 'bg-pos-bg text-pos'}`}
                    >
                      <div className="flex items-center gap-3">
                        <Avatar name={otherMember?.name} email={other} />
                        <p className="min-w-0 flex-1 text-base font-semibold">
                          {iOwe ? `You owe ${label(other)}` : `${label(other)} owes you`}
                        </p>
                        <p className="amount shrink-0 text-2xl font-extrabold">
                          {formatMoney(s.amount)}
                        </p>
                      </div>
                      <div className="mt-3 flex items-center justify-end gap-3">
                        {failed && (
                          <p role="alert" className="mr-auto text-xs text-danger">
                            Couldn’t settle up: {failed}
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={() => handleSettleUp(s)}
                          disabled={settling !== null}
                          className="btn btn-secondary px-3 py-1.5 text-sm"
                          aria-label={
                            iOwe
                              ? `Settle up: you pay ${label(s.to)} ${formatMoney(s.amount)}`
                              : `Settle up: ${label(s.from)} pays you ${formatMoney(s.amount)}`
                          }
                        >
                          {saving ? 'Saving…' : 'Settle up'}
                        </button>
                      </div>
                    </div>
                  )
                })}
                {others.length > 0 && (
                  <div className="card py-3">
                    <p className="text-xs text-ink-3">Between others</p>
                    <ul className="mt-1 divide-y divide-line">
                      {others.map((s) => (
                        <li
                          key={`${s.from}-${s.to}`}
                          className="flex items-center justify-between gap-4 py-2 text-sm text-ink-2"
                        >
                          <span className="min-w-0">
                            {label(s.from)} owes {label(s.to)}
                          </span>
                          <span className="amount shrink-0">{formatMoney(s.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>

          <section aria-labelledby="members-title">
            <div className="mb-3 flex items-baseline justify-between gap-4">
              <h2 id="members-title" className="section-title mb-0">
                Members <span className="font-normal text-ink-3">{group.members.length}</span>
              </h2>
              {pendingCount > 0 && (
                <p className="text-xs text-ink-3">
                  {group.members.length - pendingCount} active · {pendingCount} pending
                </p>
              )}
            </div>
            <ul className="card divide-y divide-line px-4 py-1">
              {group.members.map((m) => {
                const pending = m.status === 'pending'
                return (
                  <li key={m.email} className="flex items-center gap-3 py-2.5">
                    <Avatar
                      name={m.name}
                      email={m.email}
                      src={m.avatarUrl}
                      fallbackSrc={DEFAULT_AVATAR}
                      className={`bg-surface ${pending ? 'opacity-60' : ''}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`truncate text-sm font-medium ${pending ? 'text-ink-2' : 'text-ink'}`}
                      >
                        {m.name ?? m.email}
                        {m.email === me && <span className="font-normal text-ink-3"> (you)</span>}
                      </p>
                      {(pending || (m.userId && m.userId === group.createdBy)) && (
                        <p className="truncate text-xs text-ink-3">
                          {pending ? 'Invited, hasn’t signed up yet' : 'Created the group'}
                        </p>
                      )}
                    </div>
                    <MemberBadge status={m.status} />
                  </li>
                )
              })}
            </ul>
          </section>
        </div>
      </div>

      <div className="border-t border-line pt-6">
        <button onClick={handleDeleteGroup} className="btn btn-danger">
          Delete group
        </button>
      </div>

      {viewing && (
        <ExpenseDetailModal
          expense={viewing}
          members={group.members}
          currentEmail={me}
          dateText={formatDate(viewing.date)}
          onClose={closeDetail}
        />
      )}

      {showAdd && (
        <AddExpenseModal
          members={modalMembers}
          currentEmail={me}
          budget={group.budget}
          expenses={expenses}
          onSave={handleAddExpense}
          onClose={closeModal}
        />
      )}
    </div>
  )
}

// "£12,400 of £20,000 spent · £7,600 left" with a bar underneath. Over budget,
// the over figure and the bar turn red; the text says so, so it isn't colour alone.
function BudgetProgress({ status }) {
  const { budget, spent, remaining, over, percent } = status
  const isOver = over > 0
  const text = `${formatMoney(spent)} of ${formatMoney(budget)} spent · ${
    isOver ? `${formatMoney(over)} over budget` : `${formatMoney(remaining)} left`
  }`
  return (
    <div className="mt-3 max-w-md">
      <p className="text-sm text-ink-2">
        <span className="tabular-nums">
          {formatMoney(spent)} of {formatMoney(budget)} spent
        </span>{' '}
        ·{' '}
        {isOver ? (
          <span className="font-semibold tabular-nums text-neg">
            {formatMoney(over)} over budget
          </span>
        ) : (
          <span className="tabular-nums">{formatMoney(remaining)} left</span>
        )}
      </p>
      <div
        role="progressbar"
        aria-label="Trip budget"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(Math.min(percent, 100))}
        aria-valuetext={text}
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-line"
      >
        <div
          className={`h-full rounded-full ${isOver ? 'bg-neg' : 'bg-primary'}`}
          style={{ width: `${Math.min(percent, 100)}%` }}
        />
      </div>
    </div>
  )
}
