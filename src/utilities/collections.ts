/** First-seen unique values that appear more than once, sorted for stable messages. */
export function duplicateValues(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      duplicates.add(value);
    }
    seen.add(value);
  }
  return [...duplicates].sort((left, right) => left.localeCompare(right));
}

/** Preserve an already ordered array without invoking the sort. */
export function sortIfUnordered<T>(items: T[], compare: (left: T, right: T) => number): T[] {
  for (let index = 1; index < items.length; index++) {
    if (compare(items[index - 1], items[index]) > 0) return items.sort(compare);
  }
  return items;
}
