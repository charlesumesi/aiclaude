import { useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import { AVATAR_MAX_BYTES, AVATAR_TYPES } from '../data/storage.js'
import Avatar, { DEFAULT_AVATAR } from '../components/Avatar.jsx'
import { useDocumentTitle } from '../hooks/useDocumentTitle.js'

// The signed-in user's own account (spec: specs/profile.md). Name, password
// and photo each save on their own. The email is display-only, never an input.

const CARD = 'card px-5 py-5 sm:px-8 sm:py-7'
const NAME_MAX = 50
const PASSWORD_MIN = 6
const PASSWORD_MAX = 72

function formatJoined(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

// One status line: an error in red, or a quiet confirmation.
function StatusLine({ id, error, message, className = '' }) {
  return (
    <p id={id} aria-live="polite" className={`text-sm ${className}`}>
      {error ? (
        <span className="text-danger">{error}</span>
      ) : (
        message && <span className="text-ink-3">{message}</span>
      )}
    </p>
  )
}

function PhotoCard({ user }) {
  const { updatePhoto, removePhoto } = useAuth()
  const [busy, setBusy] = useState(null) // 'upload' | 'remove' | null
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function handleFile(e) {
    const input = e.target
    const file = input.files?.[0]
    // Reset so choosing the same file again triggers another change event.
    input.value = ''
    if (!file) return
    setError('')
    setMessage('')
    if (!AVATAR_TYPES[file.type]) return setError('Please choose a JPG, PNG or WebP image')
    if (file.size > AVATAR_MAX_BYTES) {
      return setError('That image is over 2 MB. Please choose a smaller one')
    }

    const url = URL.createObjectURL(file)
    setPreview(url)
    setBusy('upload')
    try {
      await updatePhoto(file)
      setMessage('Photo updated')
    } catch (err) {
      setError(
        err.code === 'avatar_type' || err.code === 'avatar_size'
          ? err.message
          : 'Couldn’t upload your photo. Please try again.',
      )
    } finally {
      setPreview(null)
      URL.revokeObjectURL(url)
      setBusy(null)
    }
  }

  async function handleRemove() {
    setError('')
    setMessage('')
    setBusy('remove')
    try {
      await removePhoto()
      setMessage('Photo removed')
    } catch {
      setError('Couldn’t remove your photo. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  const hasPhoto = Boolean(user.avatarUrl)
  const uploading = busy === 'upload'

  return (
    <section aria-labelledby="photo-heading" className={`${CARD} flex flex-col items-center`}>
      <h2 id="photo-heading" className="sr-only">
        Photo
      </h2>
      <div className="relative h-24 w-24 md:h-28 md:w-28">
        <Avatar
          name={user.name}
          email={user.email}
          src={user.avatarUrl}
          fallbackSrc={DEFAULT_AVATAR}
          className="h-full w-full border border-line bg-surface text-xl"
        />
        {preview && (
          <img
            src={preview}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full rounded-full border border-line bg-surface object-cover opacity-50"
          />
        )}
      </div>

      <div className="mt-5 flex w-full flex-col gap-2">
        {/* The real file input sits inside the label, so keyboard focus lands on it and the label shows the ring. */}
        <label
          className={`btn btn-secondary w-full has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary ${
            busy ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
          }`}
        >
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={Boolean(busy)}
            aria-describedby="photo-hint photo-status"
            onChange={handleFile}
          />
          {uploading ? 'Uploading…' : hasPhoto ? 'Change photo' : 'Upload photo'}
        </label>
        {hasPhoto && (
          <button
            type="button"
            onClick={handleRemove}
            disabled={Boolean(busy)}
            className="btn btn-secondary w-full text-danger"
          >
            Remove photo
          </button>
        )}
      </div>
      <p id="photo-hint" className="mt-2 text-center text-xs text-ink-3">
        JPG, PNG or WebP, up to 2 MB.
      </p>
      <StatusLine id="photo-status" error={error} message={message} className="mt-2 text-center" />
    </section>
  )
}

function NameForm({ user }) {
  const { updateName } = useAuth()
  const [name, setName] = useState(user.name ?? '')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const inputRef = useRef(null)
  const trimmed = name.trim()

  async function handleSubmit(e) {
    e.preventDefault()
    setSaved(false)
    let problem = ''
    if (!trimmed) problem = 'Please enter your name'
    else if (trimmed.length > NAME_MAX) problem = `Name must be ${NAME_MAX} characters or fewer`
    if (problem) {
      setError(problem)
      inputRef.current?.focus()
      return
    }
    setError('')
    setSaving(true)
    try {
      const updated = await updateName(trimmed)
      setName(updated.name)
      setSaved(true)
    } catch {
      setError('Couldn’t save your name. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input
          ref={inputRef}
          id="profile-name"
          className={`input ${error ? 'border-danger' : ''}`}
          autoComplete="name"
          maxLength={NAME_MAX}
          value={name}
          aria-invalid={error ? true : undefined}
          aria-describedby="profile-name-status"
          onChange={(e) => {
            setName(e.target.value)
            setError('')
            setSaved(false)
          }}
        />
        <button
          type="submit"
          disabled={saving || !trimmed || trimmed === user.name}
          className="btn btn-primary shrink-0"
        >
          Save name
        </button>
      </div>
      <StatusLine
        id="profile-name-status"
        error={error}
        message={saved ? 'Saved' : ''}
        className="mt-1.5"
      />
    </form>
  )
}

function DetailsCard({ user }) {
  const row = 'grid grid-cols-[minmax(0,1fr)] gap-1 md:grid-cols-[6rem_minmax(0,1fr)] md:gap-4'
  return (
    <section aria-labelledby="details-heading" className={CARD}>
      <h2 id="details-heading" className="sr-only">
        Details
      </h2>
      <div className="space-y-5">
        <div className={row}>
          <label htmlFor="profile-name" className="label md:mb-0 md:pt-2.5">
            Name
          </label>
          <NameForm user={user} />
        </div>
        <dl className="space-y-5">
          <div className={row}>
            <dt className="label md:mb-0">Email</dt>
            <dd className="min-w-0">
              <span className="block truncate text-sm text-ink" title={user.email}>
                {user.email}
              </span>
              <span className="mt-0.5 block text-xs text-ink-3">Your email can’t be changed.</span>
            </dd>
          </div>
          <div className={row}>
            <dt className="label md:mb-0">Joined</dt>
            <dd className="text-sm text-ink">{formatJoined(user.createdAt)}</dd>
          </div>
        </dl>
      </div>
    </section>
  )
}

const PASSWORD_FIELDS = [
  { key: 'current', id: 'current-password', label: 'Current password', auto: 'current-password' },
  { key: 'next', id: 'new-password', label: 'New password', auto: 'new-password' },
  { key: 'confirm', id: 'confirm-password', label: 'Confirm new password', auto: 'new-password' },
]

const EMPTY_PASSWORDS = { current: '', next: '', confirm: '' }

function PasswordCard() {
  const { changePassword } = useAuth()
  const [values, setValues] = useState(EMPTY_PASSWORDS)
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const refs = { current: useRef(null), next: useRef(null), confirm: useRef(null) }

  // Passwords are never trimmed: spaces count.
  function validate({ current, next, confirm }) {
    if (next.length < PASSWORD_MIN) {
      return { next: `Password must be at least ${PASSWORD_MIN} characters` }
    }
    if (next.length > PASSWORD_MAX) {
      return { next: `Password must be ${PASSWORD_MAX} characters or fewer` }
    }
    if (next === current) {
      return { next: 'Your new password must be different from your current one' }
    }
    if (confirm !== next) return { confirm: 'Passwords don’t match' }
    return null
  }

  function showFieldError(field, text) {
    setErrors({ [field]: text })
    refs[field].current?.focus()
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setMessage('')
    setFormError('')
    const problem = validate(values)
    if (problem) {
      const [field, text] = Object.entries(problem)[0]
      return showFieldError(field, text)
    }
    setErrors({})
    setSaving(true)
    try {
      await changePassword(values.current, values.next)
      setValues(EMPTY_PASSWORDS)
      setMessage('Password changed. You’ve been signed out on other devices.')
    } catch (err) {
      if (err.field === 'current') {
        setValues((v) => ({ ...v, current: '' }))
        showFieldError('current', err.message)
      } else if (err.field) {
        showFieldError(err.field, err.message)
      } else {
        setFormError(err.message || 'Something went wrong, please try again')
      }
    } finally {
      setSaving(false)
    }
  }

  const anyEmpty = !values.current || !values.next || !values.confirm

  function field({ key, id, label, auto }) {
    const error = errors[key]
    const describedBy = [`${id}-error`, key === 'next' && 'new-password-hint']
      .filter(Boolean)
      .join(' ')
    return (
      <div key={key}>
        <label htmlFor={id} className="label">
          {label}
        </label>
        <input
          ref={refs[key]}
          id={id}
          type="password"
          autoComplete={auto}
          className={`input ${error ? 'border-danger' : ''}`}
          value={values[key]}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            const value = e.target.value
            setValues((v) => ({ ...v, [key]: value }))
            setErrors((prev) => ({ ...prev, [key]: '' }))
            setMessage('')
            setFormError('')
          }}
        />
        {key === 'next' && (
          <p id="new-password-hint" className="mt-1 text-xs text-ink-3">
            At least {PASSWORD_MIN} characters.
          </p>
        )}
        <p id={`${id}-error`} aria-live="polite" className="text-sm text-danger">
          {error ? <span className="mt-1 block">{error}</span> : null}
        </p>
      </div>
    )
  }

  const [currentField, nextField, confirmField] = PASSWORD_FIELDS

  return (
    <section aria-labelledby="password-heading" className={CARD}>
      <h2 id="password-heading" className="mb-4 text-base font-medium text-ink">
        Password
      </h2>
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
          {field(currentField)}
          <div className="hidden lg:block" aria-hidden />
          {field(nextField)}
          {field(confirmField)}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <StatusLine error={formError} message={message} />
          <button
            type="submit"
            disabled={saving || anyEmpty}
            className="btn btn-primary w-full shrink-0 sm:w-auto"
          >
            Change password
          </button>
        </div>
      </form>
    </section>
  )
}

export default function Profile() {
  useDocumentTitle('Profile')
  const { user } = useAuth()
  if (!user) return null

  return (
    <div className="space-y-6">
      <h1 className="text-xl text-ink">Your profile</h1>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[260px_minmax(0,1fr)] md:items-start">
        <PhotoCard user={user} />
        <div className="max-w-2xl space-y-6">
          <DetailsCard user={user} />
          <PasswordCard />
        </div>
      </div>
    </div>
  )
}
