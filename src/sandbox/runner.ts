import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { SandboxJudgeRequest, SandboxJudgeResult } from '../contracts.js';

const DEFAULT_IMAGE = 'leetkob-sandbox:pa3';
const DEFAULT_OUTPUT_LIMIT = 64 * 1024;
const DOCKER_OUTPUT_LIMIT = 256 * 1024;
const COMPILE_WALL_MS = 12_000;

type Cause = 'none' | 'compile' | 'cpu' | 'wall' | 'memory' | 'output' | 'runtime' | 'wrong_answer';

interface WireResult {
  readonly result: SandboxJudgeResult;
  readonly cause: Cause;
  readonly observedOutput: string;
}

export interface DetailedJudgeResult extends WireResult {
  readonly containerRemoved: boolean;
}

interface CommandResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function dockerEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    'PATH',
    'Path',
    'SystemRoot',
    'HOME',
    'USERPROFILE',
    'APPDATA',
    'DOCKER_HOST',
    'DOCKER_CONFIG'
  ]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

function dockerCommand(args: readonly string[]): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { env: dockerEnvironment(), windowsHide: true });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        code,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8')
      });
    });
  });
}

function validRequest(request: SandboxJudgeRequest): void {
  if (
    !Number.isInteger(request.cpuTimeLimitMs) ||
    request.cpuTimeLimitMs < 1 ||
    !Number.isInteger(request.memoryLimitMb) ||
    request.memoryLimitMb < 64 ||
    request.tests.length === 0 ||
    (request.outputLimitBytes !== undefined &&
      (!Number.isInteger(request.outputLimitBytes) || request.outputLimitBytes < 1))
  ) {
    throw new Error('Invalid sandbox limits or empty test set.');
  }
}

function dockerRunArgs(request: SandboxJudgeRequest, name: string): string[] {
  const containerMemoryMb = Math.max(512, request.memoryLimitMb + 256);
  const memory = `${String(containerMemoryMb)}m`;
  return [
    'run',
    '--pull',
    'never',
    '-i',
    '--name',
    name,
    '--network',
    'none',
    '--user',
    '10001:10001',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--pids-limit',
    '32',
    '--cpus',
    '1',
    '--memory',
    memory,
    '--memory-swap',
    memory,
    '--ulimit',
    'cpu=15:16',
    '--ulimit',
    'fsize=16777216:16777216',
    '--tmpfs',
    '/work:rw,exec,nosuid,nodev,size=64m,uid=10001,gid=10001,mode=0700',
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,noexec,size=32m,uid=10001,gid=10001,mode=0700',
    '--label',
    'leetkob.sandbox=1',
    process.env['SANDBOX_IMAGE']?.trim() || DEFAULT_IMAGE
  ];
}

function parseWireResult(stdout: string): WireResult | undefined {
  try {
    const value: unknown = JSON.parse(stdout.trim());
    if (
      typeof value !== 'object' ||
      value === null ||
      !('result' in value) ||
      !('cause' in value) ||
      !('observedOutput' in value)
    )
      return undefined;
    return value as WireResult;
  } catch {
    return undefined;
  }
}

export async function judgeCppDetailed(request: SandboxJudgeRequest): Promise<DetailedJudgeResult> {
  validRequest(request);
  const name = `leetkob-sandbox-${randomUUID()}`;
  const outputLimitBytes = request.outputLimitBytes ?? DEFAULT_OUTPUT_LIMIT;
  const wallLimitMs =
    COMPILE_WALL_MS + request.tests.length * Math.max(4000, request.cpuTimeLimitMs * 3);
  const payload = JSON.stringify({ ...request, outputLimitBytes });
  const state = { wallExpired: false, dockerOutputExceeded: false };
  let outcome: WireResult | undefined;
  let containerRemoved = false;

  try {
    const run = await new Promise<CommandResult>((resolve, reject) => {
      const child = spawn('docker', dockerRunArgs(request, name), {
        env: dockerEnvironment(),
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let outputBytes = 0;
      const timer = setTimeout(() => {
        state.wallExpired = true;
        void dockerCommand(['kill', name]).catch(() => undefined);
      }, wallLimitMs);
      child.stdout.on('data', (chunk: Buffer) => {
        outputBytes += chunk.length;
        if (outputBytes > DOCKER_OUTPUT_LIMIT && !state.dockerOutputExceeded) {
          state.dockerOutputExceeded = true;
          void dockerCommand(['kill', name]).catch(() => undefined);
          return;
        }
        if (!state.dockerOutputExceeded) stdout.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        outputBytes += chunk.length;
        if (outputBytes > DOCKER_OUTPUT_LIMIT && !state.dockerOutputExceeded) {
          state.dockerOutputExceeded = true;
          void dockerCommand(['kill', name]).catch(() => undefined);
          return;
        }
        if (!state.dockerOutputExceeded) stderr.push(chunk);
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({
          code,
          stdout: Buffer.concat(stdout).toString('utf8'),
          stderr: Buffer.concat(stderr).toString('utf8')
        });
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end(payload);
    });

    if (state.wallExpired) {
      outcome = {
        result: { verdict: 'TLE', testResults: [] },
        cause: 'wall',
        observedOutput: ''
      };
    } else if (state.dockerOutputExceeded) {
      outcome = {
        result: { verdict: 'RE', testResults: [] },
        cause: 'output',
        observedOutput: ''
      };
    } else {
      outcome = parseWireResult(run.stdout);
      if (outcome === undefined) {
        const inspect = await dockerCommand(['inspect', '--format', '{{json .State}}', name]);
        if (inspect.code === 0 && inspect.stdout.includes('"OOMKilled":true')) {
          outcome = {
            result: { verdict: 'MLE', testResults: [] },
            cause: 'memory',
            observedOutput: ''
          };
        } else if (run.code !== 0) {
          throw new Error(`Docker sandbox failed: ${run.stderr.slice(0, 1000)}`);
        } else {
          outcome = {
            result: { verdict: 'RE', testResults: [] },
            cause: 'runtime',
            observedOutput: ''
          };
        }
      }
    }
  } finally {
    await dockerCommand(['rm', '-f', name]).catch(() => undefined);
    const inspection = await dockerCommand(['inspect', name]).catch(() => undefined);
    containerRemoved = inspection !== undefined && inspection.code !== 0;
  }
  return { ...outcome, containerRemoved };
}

export async function judgeCpp(request: SandboxJudgeRequest): Promise<SandboxJudgeResult> {
  return (await judgeCppDetailed(request)).result;
}
