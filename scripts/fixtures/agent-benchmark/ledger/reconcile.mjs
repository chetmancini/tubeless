import { parse } from "./parse.mjs";

export function reconcile(sources) {
  const totals = {};
  for (const source of sources) {
    for (const row of parse(source)) {
      totals[row.account] = (totals[row.account] ?? 0) + row.cents;
    }
  }
  return totals;
}
