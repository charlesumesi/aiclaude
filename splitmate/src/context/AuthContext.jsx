import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import * as storage from '../data/storage.js'

// All auth logic lives here. Pages use useAuth() and never touch sessions
// or passwords themselves. Accounts and sessions are handled by Supabase Auth;
// the Supabase client keeps the session in localStorage, so it survives
// closing and reopening the browser.

const AuthContext = createContext(null)

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Turn a Supabase auth user into the { id, name, email, createdAt } shape the
// app has always used, and make sure local group data knows about them.
async function toAppUser(authUser) {
  if (!authUser) return null
  return storage.syncAuthUser({
    id: authUser.id,
    email: authUser.email,
    name: authUser.user_metadata?.name,
  })
}

function friendlyError(error) {
  switch (error?.code) {
    case 'invalid_credentials':
      return new Error('Incorrect email or password')
    case 'user_already_exists':
    case 'email_exists':
      return new Error('An account with this email already exists')
    case 'email_not_confirmed':
      return new Error('Please confirm your email before signing in')
    case 'weak_password':
      return new Error('Please choose a stronger password')
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return new Error('Too many attempts, please wait a moment and try again')
    default:
      return new Error(error?.message || 'Something went wrong, please try again')
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false

    // Fires once on load with the stored session (INITIAL_SESSION), then on
    // every sign-in, sign-out and token refresh, including from other tabs.
    // The callback must not await Supabase calls itself, so the work runs
    // outside it.
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setTimeout(async () => {
        const appUser = await toAppUser(session?.user ?? null)
        if (cancelled) return
        setUser((prev) =>
          prev?.id === appUser?.id && prev?.name === appUser?.name ? prev : appUser,
        )
        setLoading(false)
      }, 0)
    })

    return () => {
      cancelled = true
      data.subscription.unsubscribe()
    }
  }, [])

  const login = useCallback(async (email, password) => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: storage.normaliseEmail(email),
      password,
    })
    if (error) throw friendlyError(error)
    const loggedIn = await toAppUser(data.user)
    setUser(loggedIn)
    return loggedIn
  }, [])

  const register = useCallback(async (name, email, password) => {
    if (!name.trim()) throw new Error('Please enter your name')
    if (!EMAIL_RE.test(email.trim())) throw new Error('Please enter a valid email')
    if (password.length < 6) throw new Error('Password must be at least 6 characters')
    const { data, error } = await supabase.auth.signUp({
      email: storage.normaliseEmail(email),
      password,
      options: { data: { name: name.trim() } },
    })
    if (error) throw friendlyError(error)
    // With email confirmation on, Supabase returns no session (and, for an
    // email that's already registered, a user with no identities).
    if (data.user && data.user.identities?.length === 0) {
      throw new Error('An account with this email already exists')
    }
    if (!data.session) {
      throw new Error('Check your email to confirm your account, then sign in')
    }
    const created = await toAppUser(data.user)
    setUser(created)
    return created
  }, [])

  const logout = useCallback(async () => {
    await supabase.auth.signOut()
    setUser(null)
  }, [])

  const value = useMemo(
    () => ({ user, loading, login, register, logout }),
    [user, loading, login, register, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
