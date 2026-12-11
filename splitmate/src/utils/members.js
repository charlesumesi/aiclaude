// Display helpers for group members.

import { normaliseEmail } from '../data/storage.js'

// "You" for the current user, their name if registered, otherwise their email.
export function memberLabel(member, currentEmail) {
  if (member.email === normaliseEmail(currentEmail)) return 'You'
  return member.name ?? member.email
}

export function memberLabelByEmail(members, email, currentEmail) {
  const target = normaliseEmail(email)
  const member = members.find((m) => m.email === target)
  return member ? memberLabel(member, currentEmail) : email
}
