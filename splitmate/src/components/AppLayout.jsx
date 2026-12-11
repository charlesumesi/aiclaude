import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import Logo from './Logo.jsx'
import ErrorBoundary from './ErrorBoundary.jsx'
import SignOutIcon from './SignOutIcon.jsx'

// NavLink sets aria-current="page" itself; the active page's link is orange.
function navLinkClass({ isActive }) {
  return `shrink-0 transition-colors ${isActive ? 'font-medium text-primary' : 'text-ink-3 hover:text-ink'}`
}

export default function AppLayout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  async function handleLogout() {
    await logout()
    navigate('/')
  }

  return (
    <div className="min-h-screen bg-page">
      <header className="navbar">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-3 px-4 sm:gap-4 sm:px-6">
          <Link to="/dashboard" className="shrink-0">
            <Logo />
          </Link>
          <div className="flex min-w-0 items-center gap-3 text-sm sm:gap-4">
            <NavLink to="/reports" className={navLinkClass}>
              Reports
            </NavLink>
            {/* Hidden below sm so the navbar fits a 375px phone with the Reports link. */}
            <NavLink
              to="/move-groups"
              className={(state) => `hidden sm:inline ${navLinkClass(state)}`}
            >
              Move groups
            </NavLink>
            <span className="hidden truncate text-ink-2 sm:inline">{user?.name}</span>
            {/* Icon-only below sm so the navbar fits a 375px phone; aria-label keeps the name. */}
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              className="btn shrink-0 gap-1.5 border-ink-2 bg-surface px-2.5 py-1.5 text-ink hover:border-ink hover:bg-ink hover:text-white sm:px-3"
            >
              <SignOutIcon />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-10">
        <ErrorBoundary>
          <Outlet />
        </ErrorBoundary>
      </main>
    </div>
  )
}
