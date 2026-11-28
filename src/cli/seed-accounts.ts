import { pathToFileURL } from 'node:url';
import { loadDotEnvIfPresent, loadSeedConfig } from '../config/env.js';
import { SqliteStore } from '../db/sqlite-store.js';
import { hashPassword } from '../utils/auth.js';

export interface SeededAccountsSummary {
  readonly classAId: string;
  readonly classBId: string;
  readonly adminId: string;
  readonly ta1Id: string;
  readonly ta2Id: string;
  readonly student1Id: string;
  readonly student2Id: string;
}

function ensureClass(store: SqliteStore, name: string): string {
  const existing = store.getClassByName(name);
  if (existing) {
    return existing.classId;
  }
  return store.createClass({ name }).classId;
}

function ensureUser(
  store: SqliteStore,
  username: string,
  role: 'admin' | 'ta' | 'student',
  displayName: string,
  password: string
): string {
  const existing = store.getUserByUsername(username);
  if (existing) {
    return existing.userId;
  }
  return store.createUser({
    username,
    passwordHash: hashPassword(password),
    role,
    displayName
  }).userId;
}

/**
 * Idempotently creates the 5 PA#3 test accounts across 2 classes without seeding any lab.
 * - 1 admin (`admin`)
 * - 2 TAs in different classes (`ta1` in CSC13114-A, `ta2` in CSC13114-B)
 * - 2 students in the first TA's class (`student1`, `student2` in CSC13114-A)
 */
export function seedTestAccounts(
  store: SqliteStore,
  password: string = loadSeedConfig().seedPassword
): SeededAccountsSummary {
  const classAId = ensureClass(store, 'CSC13114-A');
  const classBId = ensureClass(store, 'CSC13114-B');

  const adminId = ensureUser(store, 'admin', 'admin', 'LeeTKOB Admin', password);
  const ta1Id = ensureUser(store, 'ta1', 'ta', 'TA Class A', password);
  const ta2Id = ensureUser(store, 'ta2', 'ta', 'TA Class B', password);
  const student1Id = ensureUser(store, 'student1', 'student', 'Student 1 (Class A)', password);
  const student2Id = ensureUser(store, 'student2', 'student', 'Student 2 (Class A)', password);

  store.addClassMember(classAId, ta1Id, 'ta');
  store.addClassMember(classBId, ta2Id, 'ta');
  store.addClassMember(classAId, student1Id, 'student');
  store.addClassMember(classAId, student2Id, 'student');

  return { classAId, classBId, adminId, ta1Id, ta2Id, student1Id, student2Id };
}

function runCli(): void {
  loadDotEnvIfPresent();
  const config = loadSeedConfig();
  const store = new SqliteStore(config.sqliteDbPath);
  try {
    const summary = seedTestAccounts(store, config.seedPassword);
    console.log(JSON.stringify({ seeded: true, dbPath: config.sqliteDbPath, ...summary }, null, 2));
  } finally {
    store.close();
  }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runCli();
}
