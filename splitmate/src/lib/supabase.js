import { createClient } from '@supabase/supabase-js'

// Shared Supabase client. Only AuthContext uses it for now; group and
// expense data still live in src/data/storage.js until that moves too.

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

if (!url || !key) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY in .env')
}

export const supabase = createClient(url, key, {
  auth: {
    // Keep the session in localStorage (not sessionStorage) so it survives
    // closing and reopening the browser, and refresh the token in the background.
    persistSession: true,
    storage: window.localStorage,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
})
