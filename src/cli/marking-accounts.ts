import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadDotEnvIfPresent, loadSeedConfig } from '../config/env.js';
import { SqliteStore } from '../db/sqlite-store.js';
import type { UserRole } from '../types.js';
import { hashPassword } from '../utils/auth.js';

const MARKING_CLASS = 'PA5 Marking';

const MARKING_ACCOUNTS: ReadonlyArray<{
  readonly username: string;
  readonly role: UserRole;
  readonly displayName: string;
}> = [
  { username: 'marker-admin', role: 'admin', displayName: 'Marking Admin' },
  { username: 'marker-ta', role: 'ta', displayName: 'Marking TA' },
  { username: 'marker-student1', role: 'student', displayName: 'Marking Student 1' },
  { username: 'marker-student2', role: 'student', displayName: 'Marking Student 2' }
];

/** Created by seed-accounts. PA3.md published their default password. */
const DEMO_USERNAMES = ['admin', 'ta1', 'ta2', 'student1', 'student2'];

export interface MarkingCredential {
  readonly username: string;
  readonly role: UserRole;
  readonly password: string;
}

function randomPassword(): string {
  return randomBytes(15).toString('base64url');
}

/**
 * Creates the accounts for marking in a class of their own, each with a random password. Running
 * it again sets new passwords, because only their hashes are stored and lost ones are gone.
 */
export function createMarkingAccounts(store: SqliteStore): readonly MarkingCredential[] {
  const classId = (
    store.getClassByName(MARKING_CLASS) ?? store.createClass({ name: MARKING_CLASS })
  ).classId;
  return MARKING_ACCOUNTS.map(({ username, role, displayName }) => {
    const password = randomPassword();
    const passwordHash = hashPassword(password);
    const existing = store.getUserByUsername(username);
    if (existing) {
      store.resetPassword(existing.userId, passwordHash);
    }
    const { userId } = existing ?? store.createUser({ username, passwordHash, role, displayName });
    if (role !== 'admin') {
      store.addClassMember(classId, userId, role);
    }
    return { username, role, password };
  });
}

/** Replaces the demo accounts' passwords with ones nobody knows. Their labs and marks stay. */
export function lockDemoAccounts(store: SqliteStore): readonly string[] {
  return DEMO_USERNAMES.filter((username) => {
    const user = store.getUserByUsername(username);
    if (user) {
      store.resetPassword(user.userId, hashPassword(randomPassword()));
    }
    return user !== undefined;
  });
}

function runCli(): void {
  loadDotEnvIfPresent();
  const store = new SqliteStore(loadSeedConfig().sqliteDbPath);
  try {
    if (process.argv.includes('--lock-demo')) {
      console.log(`Locked: ${lockDemoAccounts(store).join(', ') || 'none found'}`);
      return;
    }
    const rows = createMarkingAccounts(store).map(
      (a) => `| ${a.role} | \`${a.username}\` | \`${a.password}\` |`
    );
    console.log(['| Role | Username | Password |', '| --- | --- | --- |', ...rows].join('\n'));
  } finally {
    store.close();
  }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runCli();
}
