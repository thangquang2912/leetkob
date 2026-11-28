import type { ClassRecord, SqliteStore } from '../db/sqlite-store.js';
import type { Principal } from '../types.js';
import { asRecord, readNonEmptyString } from '../utils/validation.js';
import type { ServiceResult } from './types.js';

export interface ClassMemberResult {
  readonly classId: string;
  readonly userId: string;
  readonly username: string;
  readonly role: 'ta' | 'student';
}

export function listClassesForPrincipal(
  store: SqliteStore,
  principal: Principal
): readonly ClassRecord[] {
  return store.listClassesForUser(principal.userId, principal.role);
}

export function createClassForAdmin(
  store: SqliteStore,
  rawBody: unknown
): ServiceResult<ClassRecord> {
  const body = asRecord(rawBody);
  const name = body ? readNonEmptyString(body, 'name') : undefined;
  if (!body || !name) {
    return { ok: false, slug: 'invalid-request', detail: "Field 'name' is required." };
  }
  const inviteCode =
    typeof body['inviteCode'] === 'string' && body['inviteCode'].trim().length > 0
      ? body['inviteCode'].trim()
      : null;

  return { ok: true, data: store.createClass({ name: name.trim(), inviteCode }) };
}

export function addMemberToClass(
  store: SqliteStore,
  principal: Principal,
  classId: string,
  rawBody: unknown
): ServiceResult<ClassMemberResult> {
  const cls = store.getClassById(classId);
  if (!cls || (principal.role === 'ta' && !principal.classIds.includes(cls.classId))) {
    return { ok: false, slug: 'class-not-found', detail: `Class '${classId}' was not found.` };
  }

  const body = asRecord(rawBody);
  const rawMemberRole = body ? readNonEmptyString(body, 'role') : undefined;
  if (!body || (rawMemberRole !== 'ta' && rawMemberRole !== 'student')) {
    return {
      ok: false,
      slug: 'invalid-request',
      detail: "Field 'role' must be 'ta' or 'student'."
    };
  }
  if (principal.role === 'ta' && rawMemberRole !== 'student') {
    return {
      ok: false,
      slug: 'role-forbidden',
      detail: 'TAs may only add students to their assigned class.'
    };
  }

  const username = readNonEmptyString(body, 'username');
  const userId = readNonEmptyString(body, 'userId');
  const targetUser = username
    ? store.getUserByUsername(username.trim())
    : userId
      ? store.getUserById(userId.trim())
      : undefined;
  if (!targetUser) {
    return { ok: false, slug: 'invalid-request', detail: 'Target user was not found.' };
  }

  store.addClassMember(cls.classId, targetUser.userId, rawMemberRole);
  return {
    ok: true,
    data: {
      classId: cls.classId,
      userId: targetUser.userId,
      username: targetUser.username,
      role: rawMemberRole
    }
  };
}
