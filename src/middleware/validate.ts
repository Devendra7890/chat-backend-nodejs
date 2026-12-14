import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";
import { AppError } from "../errors/AppError.js";

function validationError(result: {
  error: { issues: { path: PropertyKey[]; message: string }[] };
}): AppError {
  return new AppError(400, "VALIDATION_ERROR", "Invalid request data", {
    issues: result.error.issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      message: issue.message,
    })),
  });
}

export function validateBody<T>(schema: ZodType<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      next(validationError(result));
      return;
    }

    req.body = result.data;
    next();
  };
}

export function validateParams<T>(schema: ZodType<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.params);

    if (!result.success) {
      next(validationError(result));
      return;
    }

    req.params = result.data as Request["params"];
    next();
  };
}

export function validateQuery<T>(schema: ZodType<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.query);

    if (!result.success) {
      next(validationError(result));
      return;
    }

    // Express 5 query is read-only; keep the coerced/validated value on locals.
    res.locals.validatedQuery = result.data;
    next();
  };
}
