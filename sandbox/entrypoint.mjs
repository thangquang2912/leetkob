import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const COMPILE_OUTPUT_BYTES = 8192;
const COMPILE_WALL_MS = 12_000;

async function readRequest() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) throw new Error('Sandbox request exceeds size limit.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function collectProcess(command, args, input, outputLimitBytes, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const started = performance.now();
    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let cause = null;

    const timer =
      timeoutMs === null
        ? null
        : setTimeout(() => {
            cause = 'wall';
            child.kill('SIGKILL');
          }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > outputLimitBytes) {
        cause = 'output';
        child.kill('SIGKILL');
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes > outputLimitBytes) {
        cause = 'output';
        child.kill('SIGKILL');
        return;
      }
      stderr.push(chunk);
    });
    child.on('error', (error) => {
      if (timer !== null) clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      if (timer !== null) clearTimeout(timer);
      resolve({
        code,
        signal,
        cause,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        timeMs: Math.round(performance.now() - started)
      });
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}

function normalizedOutput(value) {
  return value.replaceAll('\r\n', '\n').trimEnd();
}

function emit(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function main() {
  const request = await readRequest();
  if (typeof request.sourceCode !== 'string' || !Array.isArray(request.tests)) {
    throw new Error('Invalid sandbox request.');
  }
  await writeFile('/work/main.cpp', request.sourceCode, { mode: 0o600 });

  const compile = await collectProcess(
    '/usr/bin/prlimit',
    [
      '--cpu=10:12',
      '--',
      '/usr/bin/g++',
      '-std=c++17',
      '-O2',
      '-pipe',
      '/work/main.cpp',
      '-o',
      '/work/main'
    ],
    '',
    COMPILE_OUTPUT_BYTES,
    COMPILE_WALL_MS
  );
  if (compile.code !== 0 || compile.cause !== null) {
    emit({
      result: {
        verdict: 'CE',
        compileOutput: (compile.stdout + compile.stderr).slice(0, COMPILE_OUTPUT_BYTES),
        testResults: []
      },
      cause: 'compile',
      observedOutput: ''
    });
    return;
  }

  const testResults = [];
  let firstObservedOutput = '';
  for (const test of request.tests) {
    const cpuSeconds = Math.max(1, Math.ceil(request.cpuTimeLimitMs / 1000));
    const memoryBytes = request.memoryLimitMb * 1024 * 1024;
    const run = await collectProcess(
      '/usr/bin/prlimit',
      [`--cpu=${cpuSeconds}:${cpuSeconds + 1}`, `--as=${memoryBytes}`, '--', '/work/main'],
      test.input,
      request.outputLimitBytes,
      null
    );

    let verdict = 'AC';
    let cause = 'none';
    if (run.cause === 'output') {
      verdict = 'RE';
      cause = 'output';
    } else if (run.signal === 'SIGXCPU' || run.signal === 'SIGKILL') {
      verdict = 'TLE';
      cause = 'cpu';
    } else if (run.stderr.includes('std::bad_alloc')) {
      verdict = 'MLE';
      cause = 'memory';
    } else if (run.code !== 0) {
      verdict = 'RE';
      cause = 'runtime';
    } else if (normalizedOutput(run.stdout) !== normalizedOutput(test.expectedOutput)) {
      verdict = 'WA';
      cause = 'wrong_answer';
    }
    testResults.push({ testIndex: test.testIndex, verdict, timeMs: run.timeMs });
    if (verdict !== 'AC') {
      emit({ result: { verdict, testResults }, cause, observedOutput: run.stdout });
      return;
    }
    if (testResults.length === 1) {
      firstObservedOutput = run.stdout;
    }
  }

  emit({
    result: { verdict: 'AC', testResults },
    cause: 'none',
    observedOutput: firstObservedOutput
  });
}

main().catch((error) => {
  emit({
    result: { verdict: 'RE', testResults: [] },
    cause: 'runtime',
    observedOutput: '',
    error: error instanceof Error ? error.message : 'Unknown sandbox runner error.'
  });
  process.exitCode = 1;
});
