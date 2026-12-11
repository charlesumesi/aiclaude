// Group budget figures. Pure functions, all amounts in integer pence.
//
// What counts toward the budget is the group's total spending: the full
// amount of every non-deleted expense, whoever paid and whoever is in the
// split, whatever its date. Settlements aren't spending, so they're ignored.

// Returns null when the group has no budget, otherwise
// { budget, spent, remaining, over, percent }. "Over" means strictly more
// than the budget; spending exactly the budget leaves £0 and isn't over.
// percent is spent / budget * 100, not capped (the UI caps the bar).
export function budgetStatus(budget, expenses) {
  if (!budget || budget <= 0) return null
  const spent = (expenses ?? []).reduce((sum, e) => (e.isDeleted ? sum : sum + e.amount), 0)
  return {
    budget,
    spent,
    remaining: Math.max(budget - spent, 0),
    over: Math.max(spent - budget, 0),
    percent: (spent / budget) * 100,
  }
}

// The same figures as if an expense of newAmount (pence) had been added.
export function budgetAfter(budget, expenses, newAmount) {
  return budgetStatus(budget, [...(expenses ?? []), { amount: newAmount, isDeleted: false }])
}
