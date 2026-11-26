/** Explicit catalog matches for transport tests; UI matching is tested separately. */
export function searchValues(overrides = {}) {
  return { skus: [], amountTypes: [], marketplaces: [], sources: [], ...overrides };
}
