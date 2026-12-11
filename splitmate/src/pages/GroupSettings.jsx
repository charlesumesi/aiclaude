import { useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import * as storage from '../data/storage.js'
import { useAsyncData } from '../hooks/useAsyncData.js'
import Avatar from '../components/Avatar.jsx'
import MemberBadge from '../components/MemberBadge.jsx'
import { useDocumentTitle } from '../hooks/useDocumentTitle.js'

async function loadGroup(groupId, userId) {
  const group = await storage.getGroup(groupId)
  // Only active members can see a group.
  if (!group || !group.members.some((m) => m.userId === userId && m.status === 'active')) {
    return null
  }
  return group
}

// Rename form. It stays mounted across reloads, so it can say "Saved".
function RenameForm({ group, onSaved }) {
  const [name, setName] = useState(group.name)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const trimmed = name.trim()

  async function handleSubmit(e) {
    e.preventDefault()
    setSaved(false)
    if (!trimmed) return setError('Please give the group a name')
    setError('')
    setSaving(true)
    try {
      await storage.renameGroup(group.id, trimmed)
      setSaving(false)
      setName(trimmed)
      setSaved(true)
      onSaved()
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card space-y-4 px-5 py-5 sm:px-8 sm:py-7" noValidate>
      <div>
        <label htmlFor="group-name" className="label">
          Group name
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            id="group-name"
            className="input"
            value={name}
            maxLength={100}
            aria-invalid={error ? true : undefined}
            aria-describedby="group-name-status"
            onChange={(e) => {
              setName(e.target.value)
              setSaved(false)
            }}
          />
          <button
            type="submit"
            disabled={saving || !trimmed || trimmed === group.name}
            className="btn btn-primary shrink-0"
          >
            Save name
          </button>
        </div>
        <p id="group-name-status" aria-live="polite" className="mt-1.5 text-sm">
          {error && <span className="text-danger">{error}</span>}
          {saved && !error && <span className="text-ink-3">Saved</span>}
        </p>
      </div>
    </form>
  )
}

export default function GroupSettings() {
  useDocumentTitle('Group Settings')
  const { id } = useParams()
  const { user } = useAuth()
  const {
    data: group,
    loading,
    error,
    reload,
  } = useAsyncData(() => loadGroup(id, user.id), [id, user.id])
  // Per-member error messages, keyed by email.
  const [memberErrors, setMemberErrors] = useState({})
  const [removing, setRemoving] = useState(null)

  if (loading) return <p className="text-sm text-ink-3">Loading…</p>
  if (error) return <p className="text-sm text-danger">Couldn’t load this group: {error.message}</p>
  if (!group) {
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
  // Only the group's creator manages its settings.
  if (group.createdBy !== user.id) return <Navigate to={`/group/${group.id}`} replace />

  const me = storage.normaliseEmail(user.email)

  async function handleRemove(member) {
    const who = member.name ?? member.email
    if (!window.confirm(`Remove ${who} from “${group.name}”?`)) return
    setMemberErrors((prev) => ({ ...prev, [member.email]: '' }))
    setRemoving(member.email)
    try {
      await storage.removeGroupMember(group.id, member.email)
    } catch (err) {
      setMemberErrors((prev) => ({ ...prev, [member.email]: err.message }))
      setRemoving(null)
      return
    }
    setRemoving(null)
    reload()
  }

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <Link
          to={`/group/${group.id}`}
          className="text-sm text-ink-2 transition-colors hover:text-ink"
        >
          ← Back to {group.name}
        </Link>
        <h1 className="mt-3 text-xl text-ink">Group settings</h1>
      </div>

      <section aria-labelledby="rename-heading">
        <h2 id="rename-heading" className="section-title">
          Name
        </h2>
        <RenameForm key={group.id} group={group} onSaved={reload} />
      </section>

      <section aria-labelledby="members-heading">
        <h2 id="members-heading" className="section-title">
          Members <span className="font-normal text-ink-3">{group.members.length}</span>
        </h2>
        <ul className="card divide-y divide-line">
          {group.members.map((m) => {
            const isAdmin = m.userId === group.createdBy
            const memberError = memberErrors[m.email]
            const errorId = `member-error-${m.email}`
            return (
              <li key={m.email} className="px-4 py-3 sm:px-5">
                <div className="flex items-center gap-3">
                  <Avatar name={m.name} email={m.email} />
                  <span className="min-w-0 flex-1 truncate text-sm text-ink">
                    {m.email === me ? (
                      <>
                        {m.name} <span className="text-ink-3">(you)</span>
                      </>
                    ) : (
                      (m.name ?? m.email)
                    )}
                    {m.name && (
                      <span className="ml-2 hidden text-xs text-ink-3 sm:inline">{m.email}</span>
                    )}
                  </span>
                  {isAdmin ? (
                    <span className="badge bg-settled-bg text-settled">admin</span>
                  ) : (
                    <>
                      <MemberBadge status={m.status} />
                      <button
                        type="button"
                        onClick={() => handleRemove(m)}
                        disabled={removing === m.email}
                        className="-mr-2 shrink-0 rounded-md px-2 py-1 text-xs text-ink-3 transition-colors hover:bg-neg-bg hover:text-danger disabled:opacity-50"
                        aria-label={`Remove ${m.name ?? m.email}`}
                        aria-describedby={memberError ? errorId : undefined}
                      >
                        Remove
                      </button>
                    </>
                  )}
                </div>
                {!isAdmin && (
                  <p id={errorId} aria-live="polite" className="text-sm text-danger">
                    {memberError ? <span className="mt-1.5 block">{memberError}</span> : null}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
        <p className="mt-2 text-xs text-ink-3">
          Members who paid for or share in an expense, or who have settled up, can’t be removed.
        </p>
      </section>
    </div>
  )
}
