import { verifyAuthToken } from "../lib/auth.js";
import { AppError } from "../lib/errors.js";

function extractBearerToken(headerValue) {
  if (!headerValue) return null;
  const parts = headerValue.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer") {
    return null;
  }
  return parts[1] || null;
}

export function requireAuth(req, _res, next) {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    next(new AppError(401, "Authentication required", "UNAUTHORIZED"));
    return;
  }

  try {
    req.user = verifyAuthToken(token);
    next();
  } catch (err) {
    next(err);
  }
}

export function optionalAuth(req, _res, next) {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    next();
    return;
  }

  try {
    req.user = verifyAuthToken(token);
  } catch {
    // Ignore invalid optional tokens; protected routes use requireAuth.
  }
  next();
}

export function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      next(new AppError(401, "Authentication required", "UNAUTHORIZED"));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(new AppError(403, "Insufficient permissions", "FORBIDDEN"));
      return;
    }
    next();
  };
}
