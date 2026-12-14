// The app's data layer. All app data lives in Supabase (Postgres); this is the
// only module that reads or writes it. The rest of the app sees the same
// camelCase shapes and async functions it always has.
//
// Tables: profiles (one per auth user), groups, group_members, expenses,
// expense_splits, settlements. Row Level Security on the server decides what the
// signed-in user may see: only groups they're an active member of, and those
// groups' members, expenses, splits and settlements.
//
// Money is always integer pence. Group members are identified by their
// (lowercased) email, because pending members don't have a user id yet.

import { supabase } from '../lib/supabase.js'

export function normaliseEmail(email) {
  return String(email ?? '')
    .trim()
    .toLowerCase()
}

// ---------- helpers ----------

// Supabase returns { data, error }; turn errors into thrown Errors so callers
// can keep using try/catch.
function check({ data, error }, message) {
  if (error) {
    const err = new Error(message ? `${message}: ${error.message}` : error.message)
    err.code = error.code
    throw err
  }
  return data
}

const GROUP_FIELDS =
  'id, name, budget, created_by, created_at, is_deleted, deleted_at, deleted_by,' +
  ' group_members(email, user_id, status, created_at, profiles(name, avatar_path))'

const EXPENSE_FIELDS =
  'id, group_id, description, notes, amount, date, paid_by, category, split_type,' +
  ' created_by, created_at, is_deleted, deleted_at, deleted_by,' +
  ' expense_splits(email, amount)'

// Members come back in the order they were added (creator first). The email
// tiebreak keeps the order stable for rows added in the same instant.
function byJoinOrder(a, b) {
  return (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.email.localeCompare(b.email)
}

const PROFILE_FIELDS = 'id, name, email, created_at, avatar_path'

// Profile photos live in the public Supabase Storage bucket "avatars", at
// <userId>/<random uuid>.<ext>. profiles.avatar_path holds the current one.
const AVATAR_BUCKET = 'avatars'
export const AVATAR_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024

function avatarUrl(path) {
  return path ? supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl : null
}

function toUser(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: row.created_at,
    avatarUrl: avatarUrl(row.avatar_path),
  }
}

function toGroup(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    // Total trip budget in pence, or null for none. Set in Create Group or Group Settings.
    budget: row.budget ?? null,
    createdBy: row.created_by,
    createdAt: row.created_at,
    isDeleted: row.is_deleted,
    deletedAt: row.deleted_at,
    deletedBy: row.deleted_by,
    // Active and pending members both; the UI decides how to show each.
    members: [...(row.group_members ?? [])].sort(byJoinOrder).map((m) => ({
      email: m.email,
      userId: m.user_id,
      status: m.status,
      name: m.profiles?.name ?? null,
      // Profile photo URL, or null (no photo, or pending with no account).
      avatarUrl: avatarUrl(m.profiles?.avatar_path),
    })),
  }
}

function toExpense(row, memberOrder = []) {
  const position = (email) => {
    const i = memberOrder.indexOf(email)
    return i === -1 ? Infinity : i
  }
  return {
    id: row.id,
    groupId: row.group_id,
    description: row.description,
    notes: row.notes ?? '',
    amount: row.amount,
    date: row.date,
    paidBy: row.paid_by,
    category: row.category,
    splitType: row.split_type,
    splits: [...(row.expense_splits ?? [])]
      .sort((a, b) => position(a.email) - position(b.email))
      .map((s) => ({ email: s.email, amount: s.amount })),
    createdBy: row.created_by,
    createdAt: row.created_at,
    isDeleted: row.is_deleted,
    deletedAt: row.deleted_at,
    deletedBy: row.deleted_by,
  }
}

async function currentUserEmail() {
  const { data } = await supabase.auth.getSession()
  return normaliseEmail(data.session?.user?.email)
}

// Adds members one request at a time so each gets its own created_at, which
// is what keeps member order (and so who gets leftover pennies in an equal
// split) the same as the order they were added in. A database trigger sets
// user_id and active/pending from whether the email has an account.
async function insertMembers(groupId, emails) {
  for (const email of emails) {
    check(
      await supabase.from('group_members').insert({ group_id: groupId, email }),
      `Couldn't add ${email}`,
    )
  }
}

// ---------- users ----------

export async function getUserById(id) {
  const res = await supabase
    .from('profiles')
    .select(PROFILE_FIELDS)
    .eq('id', id)
    .maybeSingle()
  return toUser(check(res))
}

// Only finds people the current user can see: themselves and anyone they
// already share a group with. Anyone else is shown as pending when added to a
// new group, and the database marks them active on save if they have an account.
export async function findUserByEmail(email) {
  const res = await supabase
    .from('profiles')
    .select(PROFILE_FIELDS)
    .eq('email', normaliseEmail(email))
    .maybeSingle()
  return toUser(check(res))
}

// Called by AuthContext after every sign-in. The profile row is created by a
// database trigger when the account is made; this just reads it back in the
// app's user shape, falling back to what the auth user carries.
export async function syncAuthUser({ id, email, name }) {
  const profile = await getUserById(id).catch(() => null)
  if (profile) return profile
  return {
    id,
    email: normaliseEmail(email),
    name: name || normaliseEmail(email).split('@')[0],
    avatarUrl: null,
  }
}

// ---------- profile ----------

function codedError(message, code) {
  const err = new Error(message)
  err.code = code
  return err
}

async function updateProfile(userId, changes) {
  const row = check(
    await supabase.from('profiles').update(changes).eq('id', userId).select(PROFILE_FIELDS).single(),
  )
  return toUser(row)
}

async function currentAvatarPath(userId) {
  const row = check(
    await supabase.from('profiles').select('avatar_path').eq('id', userId).single(),
  )
  return row.avatar_path
}

// Old files are deleted after the profile points elsewhere. A failed delete
// only leaves a harmless orphan, so errors are ignored.
async function deleteAvatarFile(path) {
  if (!path) return
  await supabase.storage
    .from(AVATAR_BUCKET)
    .remove([path])
    .catch(() => {})
}

// The email can never change here: only name and avatar_path are updatable.
export async function updateProfileName(userId, name) {
  const trimmed = String(name ?? '').trim()
  if (!trimmed) throw new Error('Please enter your name')
  if (trimmed.length > 50) throw new Error('Name must be 50 characters or fewer')
  return updateProfile(userId, { name: trimmed })
}

export async function uploadAvatar(userId, file) {
  const ext = AVATAR_TYPES[file?.type]
  if (!ext) throw codedError('Please choose a JPG, PNG or WebP image', 'avatar_type')
  if (file.size > AVATAR_MAX_BYTES) {
    throw codedError('That image is over 2 MB. Please choose a smaller one', 'avatar_size')
  }

  const oldPath = await currentAvatarPath(userId)
  const path = `${userId}/${crypto.randomUUID()}.${ext}`
  check(
    await supabase.storage.from(AVATAR_BUCKET).upload(path, file, {
      contentType: file.type,
      upsert: false,
      // Safe to cache for a year: every upload gets a new file name.
      cacheControl: '31536000',
    }),
  )

  let updated
  try {
    updated = await updateProfile(userId, { avatar_path: path })
  } catch (err) {
    await deleteAvatarFile(path)
    throw err
  }
  await deleteAvatarFile(oldPath)
  return updated
}

export async function removeAvatar(userId) {
  const oldPath = await currentAvatarPath(userId)
  const updated = await updateProfile(userId, { avatar_path: null })
  await deleteAvatarFile(oldPath)
  return updated
}

// ---------- groups ----------

// Groups the user is an active member of, with all members (active and pending).
export async function getGroupsForUser(userId) {
  const mine = check(
    await supabase
      .from('group_members')
      .select('group_id')
      .eq('user_id', userId)
      .eq('status', 'active'),
  )
  const ids = mine.map((m) => m.group_id)
  if (!ids.length) return []

  const rows = check(
    await supabase.from('groups').select(GROUP_FIELDS).in('id', ids).eq('is_deleted', false),
  )
  return rows.map(toGroup)
}

export async function getGroup(id) {
  const res = await supabase
    .from('groups')
    .select(GROUP_FIELDS)
    .eq('id', id)
    .eq('is_deleted', false)
    .maybeSingle()
  // An invalid id (not a uuid) is the same as a missing group.
  if (res.error?.code === '22P02') return null
  return toGroup(check(res))
}

// budget: optional total in pence (a positive integer), or null for none.
export async function createGroup({ name, creatorId, memberEmails, budget = null }) {
  const creator = await getUserById(creatorId)
  if (!creator) throw new Error('Creator not found')

  const emails = [creator.email, ...memberEmails.map(normaliseEmail)]
  const unique = [...new Set(emails.filter(Boolean))]

  const group = check(
    await supabase
      .from('groups')
      .insert({ name: name.trim(), created_by: creatorId, budget })
      .select('id')
      .single(),
    "Couldn't create the group",
  )

  try {
    await insertMembers(group.id, unique)
  } catch (err) {
    // Rows are never removed, so hide the half-made group instead.
    await softDeleteGroup(group.id, creatorId).catch(() => {})
    throw err
  }

  return getGroup(group.id)
}

// Never removes the row, only flags it.
export async function softDeleteGroup(groupId, deletedBy) {
  const rows = check(
    await supabase
      .from('groups')
      .update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: deletedBy })
      .eq('id', groupId)
      .select('id'),
  )
  if (!rows.length) throw new Error('Group not found')
}

// ---------- group settings ----------
//
// Only the group's creator may rename it, change its budget or remove members. The database
// enforces that (a trigger on groups, and the remove_group_member function);
// the UI just doesn't offer these to anyone else.

export async function renameGroup(groupId, name) {
  const trimmed = String(name ?? '').trim()
  if (!trimmed) throw new Error('Please give the group a name')
  const rows = check(
    await supabase.from('groups').update({ name: trimmed }).eq('id', groupId).select('id'),
    "Couldn't rename the group",
  )
  if (!rows.length) throw new Error('Group not found')
  return getGroup(groupId)
}

// budget: total in pence (a positive integer), or null to remove the budget.
// The database refuses it unless the caller is the group's creator.
export async function setGroupBudget(groupId, budget) {
  if (budget !== null && !(Number.isSafeInteger(budget) && budget > 0)) {
    throw new Error('Enter an amount above £0, or leave it blank for no budget.')
  }
  const rows = check(
    await supabase.from('groups').update({ budget }).eq('id', groupId).select('id'),
    "Couldn't save the budget",
  )
  if (!rows.length) throw new Error('Group not found')
  return getGroup(groupId)
}

// Refused by the database if the member paid for, shares in, or is part of a
// settlement in any of the group's expenses.
export async function removeGroupMember(groupId, email) {
  const { error } = await supabase.rpc('remove_group_member', {
    p_group_id: groupId,
    p_email: normaliseEmail(email),
  })
  if (error?.hint === 'member_has_expenses' || error?.message?.includes('existing expenses')) {
    const err = new Error('Cannot remove — member has existing expenses.')
    err.code = 'member_has_expenses'
    throw err
  }
  check({ error }, "Couldn't remove this member")
}

// ---------- expenses ----------

// Never returns soft-deleted expenses.
export async function getExpenses(groupId) {
  const [expenses, members] = await Promise.all([
    supabase
      .from('expenses')
      .select(EXPENSE_FIELDS)
      .eq('group_id', groupId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: true }),
    supabase.from('group_members').select('email, created_at').eq('group_id', groupId),
  ])
  const order = check(members)
    .sort(byJoinOrder)
    .map((m) => m.email)
  return check(expenses).map((row) => toExpense(row, order))
}

// expense: { groupId, description, notes (string, '' if none), amount (pence),
//            date ('YYYY-MM-DD'), paidBy (member email), category,
//            splits: [{ email, amount (pence) }], splitType ('equal' | 'manual'), createdBy }
export async function addExpense(expense) {
  // Balances assume the splits add up to the total, so never store one that doesn't.
  const splits = expense.splits ?? []
  const validShares = splits.every((s) => Number.isInteger(s.amount) && s.amount > 0)
  const sum = splits.reduce((total, s) => total + s.amount, 0)
  if (!splits.length || !validShares || sum !== expense.amount) {
    throw new Error("The split amounts don't add up to the total")
  }

  const row = check(
    await supabase
      .from('expenses')
      .insert({
        group_id: expense.groupId,
        description: expense.description.trim(),
        notes: typeof expense.notes === 'string' ? expense.notes.trim() : '',
        amount: expense.amount,
        date: expense.date,
        paid_by: normaliseEmail(expense.paidBy),
        category: expense.category ?? null,
        split_type: expense.splitType,
        created_by: expense.createdBy,
      })
      .select('id')
      .single(),
    "Couldn't save the expense",
  )

  const splitRes = await supabase.from('expense_splits').insert(
    splits.map((s) => ({
      expense_id: row.id,
      group_id: expense.groupId,
      email: normaliseEmail(s.email),
      amount: s.amount,
    })),
  )
  if (splitRes.error) {
    // An expense without its splits would break balances; hide it.
    await softDeleteExpense(row.id, expense.createdBy).catch(() => {})
    check(splitRes, "Couldn't save the expense")
  }

  const saved = check(
    await supabase.from('expenses').select(EXPENSE_FIELDS).eq('id', row.id).single(),
  )
  return toExpense(
    saved,
    splits.map((s) => normaliseEmail(s.email)),
  )
}

// Never removes the row, only flags it.
export async function softDeleteExpense(expenseId, deletedBy) {
  const rows = check(
    await supabase
      .from('expenses')
      .update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: deletedBy })
      .eq('id', expenseId)
      .select(EXPENSE_FIELDS),
  )
  if (!rows.length) throw new Error('Expense not found')
  return toExpense(rows[0])
}

// ---------- settlements ----------
//
// A settlement records that `from` paid `to` an amount (pence) to settle up.
// Balances add it back in (computeNetBalances), so the matching suggested
// payment disappears. RLS only lets someone record a settlement they are part of.

const SETTLEMENT_FIELDS =
  'id, group_id, from_email, to_email, amount, created_by, created_at,' +
  ' is_deleted, deleted_at, deleted_by'

function toSettlement(row) {
  return {
    id: row.id,
    groupId: row.group_id,
    from: row.from_email,
    to: row.to_email,
    amount: row.amount,
    createdBy: row.created_by,
    createdAt: row.created_at,
    isDeleted: row.is_deleted,
    deletedAt: row.deleted_at,
    deletedBy: row.deleted_by,
  }
}

// Never returns soft-deleted settlements.
export async function getSettlements(groupId) {
  const rows = check(
    await supabase
      .from('settlements')
      .select(SETTLEMENT_FIELDS)
      .eq('group_id', groupId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: true }),
  )
  return rows.map(toSettlement)
}

// ---------- several groups at once ----------

// Supabase caps each response (1000 rows by default), so batched reads page
// through with .range() rather than risk silently cut-off results.
const PAGE_SIZE = 1000

async function selectAllPages(buildQuery) {
  const all = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = check(await buildQuery().range(from, from + PAGE_SIZE - 1))
    all.push(...page)
    if (page.length < PAGE_SIZE) return all
  }
}

// Non-deleted expenses and settlements for several groups in two queries
// (instead of a few per group). `groups` are app groups from getGroupsForUser,
// whose members give the split order. Returns Map(groupId -> { expenses, settlements }),
// each list oldest first, the same as getExpenses / getSettlements.
export async function getBalanceDataForGroups(groups) {
  const result = new Map(groups.map((g) => [g.id, { expenses: [], settlements: [] }]))
  const ids = [...result.keys()]
  if (!ids.length) return result

  const [expenseRows, settlementRows] = await Promise.all([
    selectAllPages(() =>
      supabase
        .from('expenses')
        .select(EXPENSE_FIELDS)
        .in('group_id', ids)
        .eq('is_deleted', false)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true }),
    ),
    selectAllPages(() =>
      supabase
        .from('settlements')
        .select(SETTLEMENT_FIELDS)
        .in('group_id', ids)
        .eq('is_deleted', false)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true }),
    ),
  ])

  const memberOrder = new Map(groups.map((g) => [g.id, g.members.map((m) => m.email)]))
  for (const row of expenseRows) {
    result.get(row.group_id)?.expenses.push(toExpense(row, memberOrder.get(row.group_id)))
  }
  for (const row of settlementRows) {
    result.get(row.group_id)?.settlements.push(toSettlement(row))
  }
  return result
}

// settlement: { groupId, from (payer email), to (receiver email), amount (pence), createdBy }
export async function recordSettlement({ groupId, from, to, amount, createdBy }) {
  const fromEmail = normaliseEmail(from)
  const toEmail = normaliseEmail(to)
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error('A settlement must be a positive amount')
  }
  if (!fromEmail || !toEmail || fromEmail === toEmail) {
    throw new Error('A settlement needs two different people')
  }
  const row = check(
    await supabase
      .from('settlements')
      .insert({
        group_id: groupId,
        from_email: fromEmail,
        to_email: toEmail,
        amount,
        created_by: createdBy,
      })
      .select(SETTLEMENT_FIELDS)
      .single(),
    "Couldn't record the settlement",
  )
  return toSettlement(row)
}

// ---------- moving groups via a file ----------
//
// Group files made by older, browser-only copies of Splitmate can be loaded
// into Supabase, and groups can still be saved to a file. The file format is
// unchanged: { app, version, users, groups, expenses } with members and splits
// inline.

export async function exportGroups(groupIds) {
  const ids = [...new Set(groupIds)]
  if (!ids.length) return { app: 'splitmate', version: 1, users: [], groups: [], expenses: [] }

  const [groupRows, expenseRows] = await Promise.all([
    supabase.from('groups').select(GROUP_FIELDS).in('id', ids).eq('is_deleted', false),
    supabase
      .from('expenses')
      .select(EXPENSE_FIELDS)
      .in('group_id', ids)
      .order('created_at', { ascending: true }),
  ])
  const groups = check(groupRows).map(toGroup)
  const expenses = check(expenseRows).map((row) => toExpense(row))

  const userIds = new Set([
    ...groups.flatMap((g) => [g.createdBy, ...g.members.map((m) => m.userId)]),
    ...expenses.flatMap((e) => [e.createdBy, e.deletedBy]),
  ])
  userIds.delete(null)
  userIds.delete(undefined)
  // Only id, name and email go in the file.
  const users = userIds.size
    ? check(
        await supabase
          .from('profiles')
          .select('id, name, email')
          .in('id', [...userIds]),
      )
    : []

  return {
    app: 'splitmate',
    version: 1,
    users,
    // Member names are looked up fresh on load, so they aren't saved.
    groups: groups.map((g) => ({ ...g, members: g.members.map(({ name: _n, avatarUrl: _a, ...m }) => m) })),
    expenses,
  }
}

// Adds what isn't already here; never overwrites. User ids in the file are
// from wherever it was made, so people are matched by email. Accounts are
// never created from a file: members without an account join as pending and
// become active when they register. Groups and expenses are added as the
// current user, who must be one of the group's members to load it.
export async function importGroups(data) {
  if (data?.app !== 'splitmate' || !Array.isArray(data.groups)) {
    throw new Error("That file isn't a Splitmate group file")
  }
  const me = await currentUserEmail()
  const emailByOldId = new Map((data.users ?? []).map((u) => [u.id, normaliseEmail(u.email)]))

  // Groups the user can already see aren't added again.
  const fileGroupIds = data.groups.map((g) => g.id).filter(Boolean)
  const visible = new Set(
    fileGroupIds.length
      ? check(await supabase.from('groups').select('id').in('id', fileGroupIds)).map((g) => g.id)
      : [],
  )

  const added = []
  for (const g of data.groups) {
    if (visible.has(g.id)) continue
    const emails = [...new Set((g.members ?? []).map((m) => normaliseEmail(m.email)))]
    if (!emails.includes(me)) continue

    const res = await supabase
      .from('groups')
      .insert({
        id: g.id,
        name: g.name,
        created_at: g.createdAt,
        // Older files have no budget; anything that isn't a positive whole number is dropped.
        budget: Number.isSafeInteger(g.budget) && g.budget > 0 ? g.budget : null,
      })
      .select('id')
      .single()
    // 23505: the id already exists but belongs to a group this user isn't in.
    if (res.error?.code === '23505') continue
    check(res, `Couldn't add "${g.name}"`)

    // The user goes first so they're a member before adding everyone else.
    await insertMembers(g.id, [me, ...emails.filter((e) => e !== me)])
    visible.add(g.id)
    added.push(g.name)
  }

  // Only expenses for groups the user can now see, and not already present.
  const candidates = (data.expenses ?? []).filter((e) => visible.has(e.groupId))
  const existing = new Set(
    candidates.length
      ? check(
          await supabase
            .from('expenses')
            .select('id')
            .in(
              'id',
              candidates.map((e) => e.id),
            ),
        ).map((e) => e.id)
      : [],
  )

  // deleted_by must point at a real profile; map the file's ids via email.
  const deleterEmails = [
    ...new Set(candidates.map((e) => emailByOldId.get(e.deletedBy)).filter(Boolean)),
  ]
  const profileIdByEmail = new Map(
    deleterEmails.length
      ? check(await supabase.from('profiles').select('id, email').in('email', deleterEmails)).map(
          (p) => [p.email, p.id],
        )
      : [],
  )

  let newExpenses = 0
  for (const e of candidates) {
    if (existing.has(e.id)) continue
    const splits = e.splits ?? []
    const sum = splits.reduce((total, s) => total + s.amount, 0)
    if (!splits.length || sum !== e.amount) continue

    const res = await supabase.from('expenses').insert({
      id: e.id,
      group_id: e.groupId,
      description: e.description,
      notes: e.notes ?? '',
      amount: e.amount,
      date: e.date,
      paid_by: normaliseEmail(e.paidBy),
      category: e.category ?? null,
      split_type: e.splitType ?? 'manual',
      created_at: e.createdAt,
      is_deleted: !!e.isDeleted,
      deleted_at: e.isDeleted ? (e.deletedAt ?? new Date().toISOString()) : null,
      deleted_by: e.isDeleted
        ? (profileIdByEmail.get(emailByOldId.get(e.deletedBy)) ?? null)
        : null,
    })
    if (res.error?.code === '23505') continue
    check(res, `Couldn't add "${e.description}"`)

    const splitRes = await supabase.from('expense_splits').insert(
      splits.map((s) => ({
        expense_id: e.id,
        group_id: e.groupId,
        email: normaliseEmail(s.email),
        amount: s.amount,
      })),
    )
    if (splitRes.error) {
      await supabase
        .from('expenses')
        .update({ is_deleted: true, deleted_at: new Date().toISOString() })
        .eq('id', e.id)
      check(splitRes, `Couldn't add "${e.description}"`)
    }
    newExpenses++
  }

  return { groups: added, expenses: newExpenses }
}
