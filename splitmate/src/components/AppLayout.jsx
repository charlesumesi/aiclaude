import { Link, Outlet } from 'react-router-dom'
import AccountMenu from './AccountMenu.jsx'
import Logo from './Logo.jsx'
import ErrorBoundary from './ErrorBoundary.jsx'

// Logo on the left; everything else (Profile, Reports, Sign out) lives in the
// account menu on the right.
export default function AppLayout() {
  return (
    <div className="min-h-screen bg-page">
      <header className="navbar">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-3 px-4 sm:gap-4 sm:px-6">
          <Link to="/dashboard" className="shrink-0">
            <Logo />
          </Link>
          <AccountMenu />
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
