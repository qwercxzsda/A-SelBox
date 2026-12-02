/** An answer other than success: the HTTP status and the only code the caller receives. */
export class Refusal extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}
