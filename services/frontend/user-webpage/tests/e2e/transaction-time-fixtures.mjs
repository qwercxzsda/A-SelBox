export function timestampedTransaction(row) {
  return { ...row, posted_at: row.posted_at ?? `${row.posted_date}T12:00:00.000000Z` };
}
