import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadDotEnvIfPresent, loadSeedConfig } from '../config/env.js';
import { SqliteStore } from '../db/sqlite-store.js';
import type { UserRole } from '../types.js';
import { hashPassword } from '../utils/auth.js';

export const LOAD_CLASS = 'PA5 Load Test';
export const LOAD_TA = 'load-ta';
export const LOAD_STUDENT_PREFIX = 'load-student-';
export const LOAD_STUDENT_COUNT = 80;

export interface LoadAccounts {
  readonly taUsername: string;
  readonly taPassword: string;
  readonly studentUsernames: readonly string[];
  /** Every load student has this password, so the load script needs one value for all of them. */
  readonly studentPassword: string;
}

export function loadStudentUsername(index: number): string {
  return `${LOAD_STUDENT_PREFIX}${String(index).padStart(2, '0')}`;
}

function randomPassword(): string {
  return randomBytes(15).toString('base64url');
}

/**
 * Creates the load-test TA and students in a class of their own, so a load test never touches the
 * marking accounts. Running it again sets new passwords and ends the old sessions.
 */
export function createLoadAccounts(
  store: SqliteStore,
  studentCount: number = LOAD_STUDENT_COUNT
): LoadAccounts {
  const classId = (store.getClassByName(LOAD_CLASS) ?? store.createClass({ name: LOAD_CLASS }))
    .classId;

  const upsert = (username: string, role: UserRole, displayName: string, password: string) => {
    const passwordHash = hashPassword(password);
    const existing = store.getUserByUsername(username);
    if (existing) {
      store.resetPassword(existing.userId, passwordHash);
    }
    const { userId } = existing ?? store.createUser({ username, passwordHash, role, displayName });
    if (role !== 'admin') {
      store.addClassMember(classId, userId, role);
    }
  };

  const taPassword = randomPassword();
  upsert(LOAD_TA, 'ta', 'Load Test TA', taPassword);

  const studentPassword = randomPassword();
  const studentUsernames: string[] = [];
  for (let i = 1; i <= studentCount; i++) {
    const username = loadStudentUsername(i);
    upsert(username, 'student', `Load Student ${String(i)}`, studentPassword);
    studentUsernames.push(username);
  }

  return { taUsername: LOAD_TA, taPassword, studentUsernames, studentPassword };
}

function runCli(): void {
  loadDotEnvIfPresent();
  const store = new SqliteStore(loadSeedConfig().sqliteDbPath);
  try {
    const accounts = createLoadAccounts(store);
    const first = accounts.studentUsernames[0] ?? '';
    const last = accounts.studentUsernames.at(-1) ?? '';
    console.log(
      [
        `Class: ${LOAD_CLASS}`,
        `TA_USER=${accounts.taUsername}`,
        `TA_PASSWORD=${accounts.taPassword}`,
        `STUDENT_PREFIX=${LOAD_STUDENT_PREFIX}   (${first} … ${last})`,
        `STUDENT_PASSWORD=${accounts.studentPassword}`
      ].join('\n')
    );
  } finally {
    store.close();
  }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runCli();
}
