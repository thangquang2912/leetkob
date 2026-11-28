import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Principal, TokenVerifier } from '../types.js';

export function extractBearerToken(
  authorizationHeader: string | string[] | undefined
): string | undefined {
  if (typeof authorizationHeader !== 'string') {
    return undefined;
  }
  const trimmed = authorizationHeader.trim();
  const match = /^Bearer\s+(\S+)$/.exec(trimmed);
  if (!match || !match[1]) {
    return undefined;
  }
  return match[1];
}

export function createMapTokenVerifier(tokenMap: ReadonlyMap<string, Principal>): TokenVerifier {
  return (token: string): Principal | undefined => {
    return tokenMap.get(token);
  };
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) {
    return false;
  }
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }
  const actualBuf = scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

export function generateSessionToken(): string {
  return randomBytes(32).toString('hex');
}
