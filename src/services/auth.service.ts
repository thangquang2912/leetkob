import type { ClassRecord, SqliteStore } from '../db/sqlite-store.js';
import type { Principal, UserRole } from '../types.js';
import { generateSessionToken, verifyPassword } from '../utils/auth.js';
import { asRecord, readNonEmptyString } from '../utils/validation.js';
import type { ServiceResult } from './types.js';

export interface LoginPayload {
  readonly token: string;
  readonly user: {
    readonly userId: string;
    readonly username: string;
    readonly displayName: string;
    readonly role: UserRole;
    readonly classIds: readonly string[];
  };
}

export interface UserProfilePayload {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
  readonly role: UserRole;
  readonly classIds: readonly string[];
  readonly classes: readonly ClassRecord[];
}

export function loginUser(store: SqliteStore, rawBody: unknown): ServiceResult<LoginPayload> {
  const body = asRecord(rawBody);
  const username = body ? readNonEmptyString(body, 'username') : undefined;
  const password = body ? readNonEmptyString(body, 'password') : undefined;
  if (!username || !password) {
    return {
      ok: false,
      slug: 'invalid-request',
      detail: "Fields 'username' and 'password' are required."
    };
  }

  const user = store.getUserByUsername(username.trim());
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return {
      ok: false,
      slug: 'invalid-credentials',
      detail: 'Invalid username or password.'
    };
  }

  const token = generateSessionToken();
  store.createSession(user.userId, token);
  const principal = store.getPrincipalByToken(token);

  return {
    ok: true,
    data: {
      token,
      user: {
        userId: user.userId,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        classIds: principal?.classIds ?? []
      }
    }
  };
}

export function getUserProfile(
  principal: Principal,
  fullStore: SqliteStore | undefined
): UserProfilePayload {
  const user = fullStore?.getUserById(principal.userId);
  const classes = fullStore ? fullStore.listClassesForUser(principal.userId, principal.role) : [];
  return {
    userId: principal.userId,
    username: user?.username ?? principal.userId,
    displayName: user?.displayName ?? principal.userId,
    role: principal.role,
    classIds: principal.classIds,
    classes
  };
}
