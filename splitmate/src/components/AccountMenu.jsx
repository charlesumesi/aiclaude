import { useEffect, useId, useRef, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import Avatar, { DEFAULT_AVATAR } from './Avatar.jsx'
import SignOutIcon from './SignOutIcon.jsx'

// The navbar's account menu: avatar, name and a chevron open a dropdown with
// Profile, Reports and Sign out. Keyboard follows the WAI-ARIA menu button
// pattern: Enter/Space/ArrowDown open on the first item, ArrowUp on the last,
// arrows/Home/End move, Escape closes and returns focus, Tab closes.

function Icon({ children }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  )
}

const ProfileIcon = () => (
  <Icon>
    <circle cx="8" cy="5.5" r="2.75" />
    <path d="M2.75 13.5c.6-2.4 2.7-4 5.25-4s4.65 1.6 5.25 4" />
  </Icon>
)

const ReportsIcon = () => (
  <Icon>
    <path d="M2.5 13.5h11" />
    <path d="M4.5 11V8M8 11V4.5M11.5 11V7" />
  </Icon>
)

const ChevronIcon = ({ open }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
    className={`shrink-0 text-ink-2 transition-transform duration-150 ease-out ${open ? 'rotate-180' : ''}`}
  >
    <path d="m4 6 4 4 4-4" />
  </svg>
)

const ITEMS = [
  { to: '/profile', label: 'Profile', icon: ProfileIcon },
  { to: '/reports', label: 'Reports', icon: ReportsIcon },
]

const itemClass =
  'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm outline-none transition-colors focus-visible:bg-page hover:bg-page'

export default function AccountMenu() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)
  const buttonRef = useRef(null)
  const itemRefs = useRef([])
  // Which item to focus once the menu has rendered: 'first', 'last' or null.
  const focusOnOpen = useRef(null)
  const menuId = useId()

  // Close whenever the route changes (an item was followed, or Back was pressed).
  useEffect(() => {
    setOpen(false)
  }, [location.pathname])

  // Click or tap outside closes, without stealing focus from where it lands.
  // Escape closes from anywhere (e.g. after opening with the mouse, when
  // focus is still on the button).
  useEffect(() => {
    if (!open) return
    function onPointerDown(e) {
      if (!rootRef.current?.contains(e.target)) setOpen(false)
    }
    function onKeyDown(e) {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setOpen(false)
      buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useEffect(() => {
    if (!open || !focusOnOpen.current) return
    const items = itemRefs.current.filter(Boolean)
    const target = focusOnOpen.current === 'last' ? items[items.length - 1] : items[0]
    target?.focus()
    focusOnOpen.current = null
  }, [open])

  function openMenu(focus) {
    if (open) {
      // Already open (e.g. by mouse): just move focus into it.
      const items = itemRefs.current.filter(Boolean)
      if (focus) (focus === 'last' ? items[items.length - 1] : items[0])?.focus()
      return
    }
    focusOnOpen.current = focus
    setOpen(true)
  }

  function closeMenu({ returnFocus = true } = {}) {
    setOpen(false)
    if (returnFocus) buttonRef.current?.focus()
  }

  function onButtonKeyDown(e) {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      openMenu('first')
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      openMenu('last')
    }
  }

  function onMenuKeyDown(e) {
    const items = itemRefs.current.filter(Boolean)
    const i = items.indexOf(document.activeElement)
    const move = (n) => {
      e.preventDefault()
      items[(n + items.length) % items.length]?.focus()
    }
    if (e.key === 'ArrowDown') move(i + 1)
    else if (e.key === 'ArrowUp') move(i - 1)
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(items.length - 1)
    else if (e.key === 'Tab') closeMenu({ returnFocus: false })
    // Escape is handled by the document listener above.
  }

  async function handleLogout() {
    setOpen(false)
    await logout()
    navigate('/')
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? closeMenu({ returnFocus: false }) : openMenu(null))}
        onKeyDown={onButtonKeyDown}
        className={`flex min-w-0 items-center gap-2 rounded-lg border py-1 pr-1.5 pl-1 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
          open ? 'border-line bg-page' : 'border-transparent hover:border-line hover:bg-page'
        }`}
      >
        <Avatar
          name={user?.name}
          email={user?.email}
          src={user?.avatarUrl}
          fallbackSrc={DEFAULT_AVATAR}
          className="h-7 w-7 border border-line bg-surface text-xs"
        />
        <span className="sr-only">Account menu,</span>
        <span className="hidden max-w-40 truncate font-medium text-ink sm:inline">
          {user?.name}
        </span>
        <ChevronIcon open={open} />
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Account"
          onKeyDown={onMenuKeyDown}
          className="menu-pop absolute top-full right-0 z-50 mt-2 w-64 origin-top-right rounded-xl border border-line bg-surface p-1.5 shadow-[0_2px_8px_rgb(28_25_23/0.08)]"
        >
          {/* Who's signed in: not an item, so arrows skip it. */}
          <div className="flex items-center gap-3 px-3 pt-2 pb-3" role="none">
            <Avatar
              name={user?.name}
              email={user?.email}
              src={user?.avatarUrl}
              fallbackSrc={DEFAULT_AVATAR}
              className="h-9 w-9 border border-line bg-surface text-sm"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-ink">{user?.name}</p>
              <p className="truncate text-xs text-ink-2" title={user?.email}>
                {user?.email}
              </p>
            </div>
          </div>
          <div className="mx-1.5 border-t border-line" role="none" />
          <div className="py-1" role="none">
            {ITEMS.map(({ to, label, icon: ItemIcon }, idx) => (
              <NavLink
                key={to}
                to={to}
                role="menuitem"
                tabIndex={-1}
                ref={(el) => (itemRefs.current[idx] = el)}
                onClick={() => setOpen(false)}
                className={({ isActive }) =>
                  `${itemClass} ${isActive ? 'font-medium text-primary' : 'text-ink'}`
                }
              >
                {({ isActive }) => (
                  <>
                    <span className={isActive ? 'text-primary' : 'text-ink-2'}>
                      <ItemIcon />
                    </span>
                    {label}
                  </>
                )}
              </NavLink>
            ))}
          </div>
          <div className="mx-1.5 border-t border-line" role="none" />
          <div className="pt-1" role="none">
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              ref={(el) => (itemRefs.current[ITEMS.length] = el)}
              onClick={handleLogout}
              className={`${itemClass} text-ink`}
            >
              <span className="text-ink-2">
                <SignOutIcon />
              </span>
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
