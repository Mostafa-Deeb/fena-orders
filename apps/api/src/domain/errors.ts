/** A business-rule violation. Mapped to HTTP 4xx by the error middleware. */
export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus = 422,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new DomainError('not_found', `${what} not found`, 404);
export const notImplemented = (what: string) => new DomainError('not_implemented', `TODO: ${what}`, 501);
