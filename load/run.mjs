// LeeTKOB load test: 80 students submit to one new lab within 10 seconds, then the script waits for
// every result and reports what happened. Node 24, no dependencies. See load/README.md.
//
//   BASE_URL          https://leetkob.site                    (required)
//   TA_USER           load-ta                                 (default)
//   TA_PASSWORD       from ACCESS.md                          (required)
//   STUDENT_PREFIX    load-student-                           (default; students are <prefix>01..80)
//   STUDENT_PASSWORD  from ACCESS.md                          (required)
//   STUDENTS          80                                      (default)
//   LAB_ID            reuse this lab instead of creating one  (optional)
//   TIMEOUT_MIN       14                                      (default; hard stop while waiting)
//
// Every submission carries an Idempotency-Key. A 429, a 5xx or a network error is retried with the
// same key, so a retry can never make a second submission for a student.

import { randomUUID } from 'node:crypto';

const env = (name, fallback) => {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (fallback !== undefined) return fallback;
  console.error(`Missing environment variable ${name}. See load/README.md.`);
  process.exit(2);
};

const BASE_URL = env('BASE_URL').replace(/\/+$/, '');
const TA_USER = env('TA_USER', 'load-ta');
const TA_PASSWORD = env('TA_PASSWORD');
const STUDENT_PREFIX = env('STUDENT_PREFIX', 'load-student-');
const STUDENT_PASSWORD = env('STUDENT_PASSWORD');
const STUDENTS = Number(env('STUDENTS', '80'));
const LAB_ID = process.env.LAB_ID?.trim() || undefined;
const TIMEOUT_MS = Number(env('TIMEOUT_MIN', '14')) * 60_000;
const POLL_MS = 2_000;
const MAX_ATTEMPTS = 6;
const REQUEST_TIMEOUT_MS = 30_000;

const RUN_ID = randomUUID().slice(0, 8);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const iso = (ms) => new Date(ms).toISOString();
const log = (message) => console.log(`[${new Date().toISOString()}] ${message}`);

/** One HTTP call. Returns { status, body, headers }, with status 0 for a network error. */
async function request(method, path, { token, body, headers = {} } = {}) {
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    const text = await res.text();
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed, headers: res.headers };
  } catch (err) {
    return {
      status: 0,
      body: String(err?.cause?.code ?? err?.name ?? err),
      headers: new Headers()
    };
  }
}

const retryable = (status) => status === 0 || status === 429 || status >= 500;

/** Retries 429, 5xx and network errors with backoff; `attempts` records every status seen. */
async function withRetry(call) {
  const attempts = [];
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const res = await call();
    attempts.push(res.status);
    if (!retryable(res.status)) return { ...res, attempts };
    const after = Number(res.headers.get('retry-after'));
    await sleep(Number.isFinite(after) && after > 0 ? after * 1000 : 500 * 2 ** i);
  }
  return { status: attempts.at(-1), body: undefined, attempts };
}

async function login(username, password) {
  const res = await withRetry(() =>
    request('POST', '/auth/login', { body: { username, password } })
  );
  if (res.status !== 200 || !res.body?.token) {
    throw new Error(`Login failed for ${username}: HTTP ${res.status}`);
  }
  return res.body.token;
}

// Four kinds of solution, so the run exercises the judge, the hard rule and the model:
// merge sort (passes everything), std::sort (breaks C1), insertion sort (breaks C2), wrong output.
const SOLUTIONS = [
  `#include <iostream>
#include <vector>
using namespace std;
void mergeSort(vector<long long>& a, int lo, int hi) {
  if (hi - lo < 2) return;
  int mid = (lo + hi) / 2;
  mergeSort(a, lo, mid);
  mergeSort(a, mid, hi);
  vector<long long> t;
  int i = lo, j = mid;
  while (i < mid || j < hi) {
    if (j >= hi || (i < mid && a[i] <= a[j])) t.push_back(a[i++]);
    else t.push_back(a[j++]);
  }
  for (int k = lo; k < hi; k++) a[k] = t[k - lo];
}
int main() {
  int n; cin >> n;
  vector<long long> a(n);
  for (auto& x : a) cin >> x;
  mergeSort(a, 0, n);
  for (int i = 0; i < n; i++) cout << a[i] << (i + 1 < n ? ' ' : '\\n');
}
`,
  `#include <algorithm>
#include <iostream>
#include <vector>
using namespace std;
int main() {
  int n; cin >> n;
  vector<long long> a(n);
  for (auto& x : a) cin >> x;
  std::sort(a.begin(), a.end());
  for (int i = 0; i < n; i++) cout << a[i] << (i + 1 < n ? ' ' : '\\n');
}
`,
  `#include <iostream>
#include <vector>
using namespace std;
int main() {
  int n; cin >> n;
  vector<long long> a(n);
  for (auto& x : a) cin >> x;
  for (int i = 1; i < n; i++)
    for (int j = i; j > 0 && a[j - 1] > a[j]; j--) swap(a[j - 1], a[j]);
  for (int i = 0; i < n; i++) cout << a[i] << (i + 1 < n ? ' ' : '\\n');
}
`,
  `#include <iostream>
using namespace std;
int main() {
  int n; cin >> n;
  long long x;
  for (int i = 0; i < n; i++) { cin >> x; cout << x << (i + 1 < n ? ' ' : '\\n'); }
}
`
];

const LAB = {
  title: `Load test ${RUN_ID}`,
  statement:
    'Read n and then n integers. Print them in ascending order on one line, separated by spaces.',
  deadline: null,
  cpuTimeLimitMs: 1000,
  memoryLimitMb: 256,
  tests: [
    { testIndex: 1, input: '5\n3 1 4 1 5\n', expectedOutput: '1 1 3 4 5\n' },
    { testIndex: 2, input: '1\n42\n', expectedOutput: '42\n' },
    { testIndex: 3, input: '6\n-2 7 0 -9 7 3\n', expectedOutput: '-9 -2 0 3 7 7\n' }
  ],
  constraints: [
    { id: 'C1', text: 'Do not use `std::sort`.', deduction: 2 },
    {
      id: 'C2',
      text: 'Sort with a recursive merge sort that you write yourself.',
      deduction: 4
    }
  ]
};

const percentile = (sorted, p) =>
  sorted.length === 0
    ? null
    : sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
const seconds = (ms) => (ms === null ? null : Math.round(ms / 10) / 100);

async function main() {
  log(`Run ${RUN_ID} against ${BASE_URL}, ${STUDENTS} students`);
  const version = await request('GET', '/version');
  log(`Server version: ${JSON.stringify(version.body)}`);

  // 1. The TA makes a new lab, so this run never mixes with an earlier one.
  const taToken = await login(TA_USER, TA_PASSWORD);
  let labId = LAB_ID;
  if (!labId) {
    const classes = await request('GET', '/classes', { token: taToken });
    const cls = classes.body?.classes?.[0];
    if (!cls) throw new Error(`${TA_USER} is in no class (HTTP ${classes.status})`);
    const created = await request('POST', '/labs', {
      token: taToken,
      body: { classId: cls.classId, ...LAB }
    });
    if (created.status !== 201) {
      throw new Error(
        `Creating the lab failed: HTTP ${created.status} ${JSON.stringify(created.body)}`
      );
    }
    labId = created.body.labId;
  }
  log(`Lab ${labId}`);

  // 2. Every student logs in before the burst, so the burst is only submissions.
  const students = Array.from(
    { length: STUDENTS },
    (_, i) => `${STUDENT_PREFIX}${String(i + 1).padStart(2, '0')}`
  );
  const tokens = new Map();
  for (let i = 0; i < students.length; i += 10) {
    const batch = students.slice(i, i + 10);
    const got = await Promise.all(batch.map((u) => login(u, STUDENT_PASSWORD)));
    batch.forEach((u, k) => tokens.set(u, got[k]));
  }
  log(`${tokens.size} students logged in`);

  // 3. The burst: all submissions start at once, none waits for another.
  const burstStart = Date.now();
  const sent = await Promise.all(
    students.map(async (username, i) => {
      const key = `${RUN_ID}-${username}`;
      const firstSentAt = Date.now();
      const res = await withRetry(() =>
        request('POST', `/labs/${labId}/submissions`, {
          token: tokens.get(username),
          headers: { 'idempotency-key': key },
          body: { sourceCode: `// ${username}\n${SOLUTIONS[i % SOLUTIONS.length]}` }
        })
      );
      return {
        username,
        firstSentAt,
        answeredAt: Date.now(),
        status: res.status,
        attempts: res.attempts,
        submissionId: res.status === 202 ? res.body?.submissionId : undefined
      };
    })
  );
  const firstSend = Math.min(...sent.map((s) => s.firstSentAt));
  const lastSend = Math.max(...sent.map((s) => s.firstSentAt));
  const accepted = sent.filter((s) => s.submissionId);
  log(
    `Sent ${sent.length} in ${seconds(lastSend - firstSend)} s ` +
      `(first ${iso(firstSend)}, last ${iso(lastSend)}); ${accepted.length} accepted`
  );

  // 4. Wait for every accepted submission to reach judged or error, reading the TA's list.
  const wanted = new Set(accepted.map((s) => s.submissionId));
  const deadline = burstStart + TIMEOUT_MS;
  let rows = [];
  for (;;) {
    const res = await request('GET', `/labs/${labId}/submissions`, { token: taToken });
    if (res.status === 200) rows = res.body.submissions;
    const pending = rows.filter(
      (r) => wanted.has(r.submissionId) && r.status !== 'judged' && r.status !== 'error'
    );
    const seen = rows.filter((r) => wanted.has(r.submissionId)).length;
    const done = seen - pending.length;
    log(`Results: ${done}/${wanted.size} final`);
    if (seen === wanted.size && pending.length === 0) break;
    if (Date.now() > deadline) {
      log(`Hard stop after ${TIMEOUT_MS / 60_000} min with ${wanted.size - done} not final`);
      break;
    }
    await sleep(POLL_MS);
  }
  const waitEnd = Date.now();

  // 5. The report.
  const mine = rows.filter((r) => wanted.has(r.submissionId));
  const judged = mine.filter((r) => r.status === 'judged');
  const errored = mine.filter((r) => r.status === 'error');
  const latencies = judged
    .filter((r) => r.judgedAt)
    .map((r) => Date.parse(r.judgedAt) - Date.parse(r.submittedAt))
    .sort((a, b) => a - b);
  const lastJudged = Math.max(0, ...judged.map((r) => Date.parse(r.judgedAt ?? '') || 0));
  const perStudent = new Map();
  for (const r of rows)
    perStudent.set(r.studentUsername, (perStudent.get(r.studentUsername) ?? 0) + 1);
  const duplicates = [...perStudent.values()].filter((n) => n > 1).length;

  const failedByStatus = {};
  for (const s of sent.filter((x) => !x.submissionId)) {
    failedByStatus[s.status] = (failedByStatus[s.status] ?? 0) + 1;
  }
  const retriedStatuses = {};
  for (const s of sent) {
    for (const status of s.attempts.slice(0, -1)) {
      retriedStatuses[status] = (retriedStatuses[status] ?? 0) + 1;
    }
  }
  const stats = (await request('GET', `/labs/${labId}/stats`, { token: taToken })).body;

  const report = {
    runId: RUN_ID,
    baseUrl: BASE_URL,
    serverVersion: version.body,
    labId,
    students: STUDENTS,
    send: {
      first: iso(firstSend),
      last: iso(lastSend),
      windowSeconds: seconds(lastSend - firstSend),
      slowestAnswerSeconds: seconds(Math.max(...sent.map((s) => s.answeredAt - s.firstSentAt)))
    },
    accepted: accepted.length,
    failedByStatus,
    retriedStatuses,
    final: judged.length + errored.length,
    judged: judged.length,
    error: errored.length,
    notFinal: wanted.size - judged.length - errored.length,
    duplicates: {
      studentsWithMoreThanOne: duplicates,
      submissionsInLab: rows.length
    },
    submitToResultSeconds: {
      p50: seconds(percentile(latencies, 50)),
      p95: seconds(percentile(latencies, 95)),
      max: seconds(latencies.at(-1) ?? null)
    },
    queueDrainSeconds: lastJudged ? seconds(lastJudged - firstSend) : null,
    waitedSeconds: seconds(waitEnd - burstStart),
    model: stats?.model ?? null,
    verdicts: stats?.verdicts ?? null
  };

  const r = report;
  console.log(`
==================== LeeTKOB load test ${r.runId} ====================
URL / version        ${r.baseUrl}  ${r.serverVersion?.commit?.slice(0, 7) ?? '?'} ${r.serverVersion?.tag ?? ''}
Lab                  ${r.labId}
Sent                 ${r.students} submissions from ${r.students} accounts in ${r.send.windowSeconds} s
                     first ${r.send.first}, last ${r.send.last}
Accepted (202)       ${r.accepted}
Failed, by status    ${JSON.stringify(r.failedByStatus)}
Retried, by status   ${JSON.stringify(r.retriedStatuses)}
Final result         ${r.final}   (judged ${r.judged}, error ${r.error}, not final ${r.notFinal})
Duplicates           ${r.duplicates.studentsWithMoreThanOne} students with more than one submission (${r.duplicates.submissionsInLab} in the lab)
Submit -> result     p50 ${r.submitToResultSeconds.p50} s, p95 ${r.submitToResultSeconds.p95} s, max ${r.submitToResultSeconds.max} s
Queue drained        ${r.queueDrainSeconds} s after the first submission
Model                ${r.model ? `${r.model.submissions} submissions reached the model, ${r.model.calls} calls (${r.model.failedCalls} failed), $${r.model.costUsd.toFixed(4)}` : 'stats unavailable'}
Verdicts             ${JSON.stringify(r.verdicts)}
=======================================================================`);
  console.log('JSON ' + JSON.stringify(report));

  const ok =
    r.accepted === STUDENTS && r.notFinal === 0 && r.duplicates.studentsWithMoreThanOne === 0;
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error(`Load test failed: ${err.message}`);
  process.exit(2);
});
