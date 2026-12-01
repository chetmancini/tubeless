/** Stable prefix shared by persisted execution paths and transport validation. */
export function executionJournalPrefix(key: string): readonly string[] {
  return ["v1", "execution", key];
}
