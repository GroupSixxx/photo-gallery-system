import { config } from '../config';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/**
 * Redact credential-bearing keys (including shareToken and tokenHash) before logs
 * are serialized.
 */
const SENSITIVE_KEY_PATTERN =
  /pass(word)?|token|secret|authorization|cookie|hash|jwt|email|sharetoken/i;

function redactSensitiveString(value: string): string {
  return value
    .replace(/((?:postgres(?:ql)?|amqps?|redis):\/\/)[^@\s/]+@/gi, '$1[REDACTED]@')
    .replace(
      /\b(authorization|password|passwd|secret|token|credential)s?\s*[:=]\s*[^\s,;'"]+/gi,
      '$1=[REDACTED]',
    )
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/g, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[REDACTED_JWT]');
}

export function redactSensitive(value: unknown, depth = 0): unknown {
  if (depth > 5) {
    return '[Truncated]';
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactSensitiveString(value);
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSensitiveString(value.message),
      stack: value.stack ? redactSensitiveString(value.stack) : undefined,
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, depth + 1));
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      result[key] = SENSITIVE_KEY_PATTERN.test(key)
        ? '[REDACTED]'
        : redactSensitive(entry, depth + 1);
    }
    return result;
  }
  return value;
}

function emit(level: LogLevel, message: string, context?: Record<string, unknown>): void {
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[config.LOG_LEVEL]) {
    return;
  }

  const record = {
    time: new Date().toISOString(),
    level,
    service: 'sharing-service',
    message,
    ...(context ? (redactSensitive(context) as Record<string, unknown>) : {}),
  };

  const line = JSON.stringify(record);
  if (level === 'error' || level === 'warn') {
    process.stderr.write(`${line}\n`);
  } else {
    process.stdout.write(`${line}\n`);
  }
}

export const logger = {
  debug: (message: string, context?: Record<string, unknown>) => emit('debug', message, context),
  info: (message: string, context?: Record<string, unknown>) => emit('info', message, context),
  warn: (message: string, context?: Record<string, unknown>) => emit('warn', message, context),
  error: (message: string, context?: Record<string, unknown>) => emit('error', message, context),
};
