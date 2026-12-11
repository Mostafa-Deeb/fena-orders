import type { ErrorRequestHandler } from 'express';
import { z, ZodError } from 'zod';
import { DomainError } from '../domain/errors.js';

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: 'validation_error', details: z.flattenError(err) });
    return;
  }
  if (err instanceof DomainError) {
    res.status(err.httpStatus).json({ error: err.code, message: err.message });
    return;
  }
  // The request body isn't valid JSON: the client's mistake, not a server error.
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'invalid_json', message: 'The request body is not valid JSON' });
    return;
  }
  // Postgres invalid uuid -> treat as not found
  if (err?.code === '22P02') {
    res.status(404).json({ error: 'not_found', message: 'Not found' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'internal_error' });
};
