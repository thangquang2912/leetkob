import pino, { type DestinationStream, type Logger } from 'pino';

export type ServiceName = 'leetkob-api' | 'leetkob-worker';

export interface SafeErrorInfo {
  readonly errorType: string;
  readonly httpStatus?: number;
}

// Defense-in-depth redaction: callers must still avoid passing secrets, source code, prompts, or
// usernames into log objects in the first place.
const REDACT_PATHS: string[] = [
  'authorization',
  'Authorization',
  'cookie',
  'password',
  'passwordHash',
  'token',
  'apiKey',
  'api_key',
  'GEMINI_API_KEY',
  'sourceCode',
  'source_code',
  'prompt',
  'rawResponse',
  'raw_response',
  'username',
  'studentUsername',
  'req.headers.authorization',
  'req.headers.cookie',
  'headers.authorization',
  'headers.cookie',
  'body.password',
  'body.sourceCode',
  'body.username',
  '*.authorization',
  '*.password',
  '*.apiKey',
  '*.sourceCode',
  '*.prompt',
  '*.username'
];

export function createServiceLogger(service: ServiceName, destination?: DestinationStream): Logger {
  const options: pino.LoggerOptions = {
    level: process.env['LOG_LEVEL']?.trim() || 'info',
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label })
    },
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]'
    }
  };

  return destination ? pino(options, destination) : pino(options);
}

/**
 * Extracts only the error class name and, when present, a 3-digit HTTP status code.
 * Never returns raw error messages because provider errors (such as Gemini HTTP errors)
 * may echo parts of the request, prompt, or submitted code.
 */
export function safeErrorInfo(err: unknown): SafeErrorInfo {
  if (!(err instanceof Error)) {
    return { errorType: typeof err };
  }

  const errorType = err.name !== '' ? err.name : 'Error';
  const match = /\b(?:HTTP|status)\s+(\d{3})\b/i.exec(err.message);
  if (match?.[1] !== undefined) {
    const status = Number(match[1]);
    if (Number.isInteger(status) && status >= 100 && status <= 599) {
      return { errorType, httpStatus: status };
    }
  }
  return { errorType };
}
