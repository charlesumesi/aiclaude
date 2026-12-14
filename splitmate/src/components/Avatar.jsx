import { useState } from 'react'

// Shown for the signed-in user's own picture when they have no photo.
export const DEFAULT_AVATAR = '/default-avatar.png'

// Initials from a name ("Rahul Shah" -> "RS") or, for pending members, an email ("eva@x.com" -> "E").
function initials(name, email) {
  if (name) {
    const parts = name.trim().split(/\s+/)
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
  }
  return (email?.[0] ?? '?').toUpperCase()
}

// src: a photo URL. If it's missing or fails to load, fallbackSrc is shown
// when given, else initials (what every other caller gets).
export default function Avatar({ name, email, src, fallbackSrc, className = '' }) {
  // Remembers which src failed, so a new src gets a fresh try.
  const [failedSrc, setFailedSrc] = useState(null)
  const photo = src && src !== failedSrc ? src : null
  const image = photo ?? fallbackSrc

  if (image) {
    return (
      <img
        src={image}
        alt=""
        aria-hidden
        className={`avatar object-cover ${className}`}
        onError={photo ? () => setFailedSrc(photo) : undefined}
      />
    )
  }
  return (
    <span className={`avatar ${className}`} aria-hidden>
      {initials(name, email)}
    </span>
  )
}
