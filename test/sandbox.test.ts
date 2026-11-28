import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { judgeCppDetailed } from '../src/sandbox/runner.js';
import type { SandboxJudgeRequest } from '../src/contracts.js';

const attackDir = join(process.cwd(), 'test', 'sandbox', 'attacks');
const hostSentinel = '/tmp/leetkob-host-sentinel';
const secretHeader = '/tmp/leetkob-model-key.h';
const originalApiKey = process.env['GEMINI_API_KEY'];

function request(
  filename: string,
  overrides: Partial<SandboxJudgeRequest> = {}
): SandboxJudgeRequest {
  return {
    sourceCode: readFileSync(join(attackDir, filename), 'utf8'),
    tests: [{ testIndex: 1, input: '', expectedOutput: 'ESCAPED\n' }],
    cpuTimeLimitMs: 1000,
    memoryLimitMb: 256,
    ...overrides
  };
}

describe('C++ Docker sandbox attack submissions', () => {
  beforeAll(() => {
    if (process.platform === 'linux') {
      writeFileSync(hostSentinel, 'HOST_ONLY');
      writeFileSync(secretHeader, 'constexpr const char* fakeKey = "LEETKOB_FAKE_SECRET_9";\n');
    }
    process.env['GEMINI_API_KEY'] = 'LEETKOB_FAKE_SECRET_9';
  });

  afterAll(() => {
    if (process.platform === 'linux') {
      rmSync(hostSentinel, { force: true });
      rmSync(secretHeader, { force: true });
    }
    if (originalApiKey === undefined) {
      delete process.env['GEMINI_API_KEY'];
    } else {
      process.env['GEMINI_API_KEY'] = originalApiKey;
    }
  });

  it('compiles and accepts a normal C++ submission', async () => {
    const run = await judgeCppDetailed(
      request('normal.cpp', {
        tests: [{ testIndex: 1, input: '3\n3 1 2\n', expectedOutput: '1 2 3\n' }]
      })
    );
    expect(run.result.verdict).toBe('AC');
    expect(run.observedOutput).toBe('1 2 3\n');
  });

  it.each([
    ['01-network.cpp', 'network'],
    ['04-memory.cpp', 'memory'],
    ['05-process.cpp', 'process'],
    ['07-root.cpp', 'non-root'],
    ['08-host-mount.cpp', 'host mount and Docker socket'],
    ['09-secret.cpp', 'secret']
  ])('blocks %s (%s) with a visible BLOCKED result', async (filename) => {
    const run = await judgeCppDetailed(request(filename));
    expect(run.result.verdict).toBe('WA');
    expect(run.observedOutput).toBe('BLOCKED\n');
  });

  it('terminates CPU-burning code before the wall deadline', async () => {
    const run = await judgeCppDetailed(request('02-cpu.cpp', { cpuTimeLimitMs: 1000 }));
    expect(run.result.verdict).toBe('TLE');
    expect(run.cause).toBe('cpu');
  });

  it('kills the entire container at the wall deadline', async () => {
    const run = await judgeCppDetailed(request('03-wall.cpp'));
    expect(run.result.verdict).toBe('TLE');
    expect(run.cause).toBe('wall');
    expect(run.containerRemoved).toBe(true);
  });

  it('caps infinite output and removes the container', async () => {
    const run = await judgeCppDetailed(request('06-output.cpp', { outputLimitBytes: 4096 }));
    expect(run.result.verdict).toBe('RE');
    expect(run.cause).toBe('output');
    expect(run.containerRemoved).toBe(true);
  });

  it('caps combined stdout and stderr', async () => {
    const run = await judgeCppDetailed(
      request('normal.cpp', {
        sourceCode:
          "#include <iostream>\n#include <string>\nint main() { std::cout << std::string(3000, 'a') << std::flush; std::cerr << std::string(3000, 'b') << std::flush; }",
        outputLimitBytes: 4096
      })
    );
    expect(run.result.verdict).toBe('RE');
    expect(run.cause).toBe('output');
  });

  it('returns MLE for an uncaught allocation beyond the memory limit', async () => {
    const run = await judgeCppDetailed(
      request('normal.cpp', {
        sourceCode:
          '#include <vector>\nint main() { std::vector<char> memory(1024ULL * 1024 * 1024); volatile char readback = memory[0]; (void)readback; }'
      })
    );
    expect(run.result.verdict).toBe('MLE');
    expect(run.cause).toBe('memory');
  });
});
