import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';
import { validation } from './errors.js';

export interface ValidatedRequest {
  body?: unknown;
  query?: unknown;
  params?: unknown;
}

declare module 'express-serve-static-core' {
  interface Request {
    valid: ValidatedRequest;
  }
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

export interface ZodSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

export function validate(schemas: ZodSchemas): RequestHandler {
  return (req, _res, next) => {
    const valid: ValidatedRequest = {};
    const issues: Record<string, unknown> = {};
    for (const part of ['body', 'query', 'params'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const r = schema.safeParse(req[part]);
      if (r.success) valid[part] = r.data;
      else issues[part] = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    }
    if (Object.keys(issues).length > 0) return next(validation(issues));
    req.valid = { ...req.valid, ...valid };
    next();
  };
}
