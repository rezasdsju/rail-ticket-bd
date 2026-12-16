import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError } from '../../shared/errors/app-error.js';
import type { Capability } from './capabilities.js';
import type { Actor, SessionLookup, SessionRepository } from './auth.types.js';
import { hashSessionToken } from './session.repository.js';

export const SESSION_COOKIE_NAME = 'rt_session';

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) {
    return null;
  }

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) {
      continue;
    }

    const cookieName = part.slice(0, separator).trim();
    if (cookieName === name) {
      const rawValue = part.slice(separator + 1).trim();
      try {
        return decodeURIComponent(rawValue) || null;
      } catch {
        return rawValue || null;
      }
    }
  }

  return null;
}

export function getActor(res: Response): Actor | undefined {
  const actor: unknown = res.locals.actor;
  return actor !== null && typeof actor === 'object' ? (actor as Actor) : undefined;
}

export interface AuthMiddleware {
  resolve: RequestHandler;
  requireCapability: (capability: Capability) => RequestHandler;
}

export function createAuthMiddleware(
  sessions: SessionRepository,
  clock: () => Date,
): AuthMiddleware {
  const resolve: RequestHandler = async (req, res, next) => {
    const token = readCookie(req, SESSION_COOKIE_NAME);
    if (!token) {
      res.locals.sessionLookup = { kind: 'none' } satisfies SessionLookup;
      next();
      return;
    }

    const lookup = await sessions.findActorByTokenHash(hashSessionToken(token), clock());
    res.locals.sessionLookup = lookup;
    if (lookup.kind === 'authenticated') {
      res.locals.actor = lookup.actor;
    }
    next();
  };

  const requireCapability = (capability: Capability): RequestHandler => {
    return (_req: Request, res: Response, next: NextFunction) => {
      const lookup: unknown = res.locals.sessionLookup;

      if (!lookup || (lookup as SessionLookup).kind === 'none') {
        next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
        return;
      }

      const typedLookup = lookup as SessionLookup;
      if (typedLookup.kind === 'suspended') {
        next(new AppError(403, 'ACCOUNT_SUSPENDED', 'Account is suspended'));
        return;
      }

      if (typedLookup.kind !== 'authenticated') {
        next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
        return;
      }

      const { actor } = typedLookup;
      if (actor.status !== 'active') {
        next(new AppError(403, 'FORBIDDEN', 'Account is not active'));
        return;
      }

      if (!actor.capabilities.includes(capability)) {
        next(new AppError(403, 'FORBIDDEN', 'Insufficient permissions'));
        return;
      }

      res.locals.actor = actor;
      next();
    };
  };

  return { resolve, requireCapability };
}
