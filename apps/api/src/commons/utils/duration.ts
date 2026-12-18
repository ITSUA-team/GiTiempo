import { DomainError } from '../errors/domain-error';

const DURATION_PATTERN = /^(\d+)\s*([smhd]?)$/i;

const UNIT_MULTIPLIER_SECONDS: Record<string, number> = {
  '': 1,
  s: 1,
  m: 60,
  h: 3_600,
  d: 86_400,
};

/**
 * Parses `"15m"`, `"7d"`, `"3600s"`, or a bare number of seconds into
 * seconds. Any other shape fails fast with a 500 `invalid_duration_config`
 * DomainError, so a bad config value cannot pass silently; pass the config
 * key as `source` to name it in the error message.
 */
export function parseDurationToSeconds(value: string, source?: string): number {
  const match = DURATION_PATTERN.exec(value.trim());
  if (!match) {
    throw DomainError.internal(
      'invalid_duration_config',
      `Invalid duration: "${value}"${source ? ` for ${source}` : ''}`,
    );
  }
  const amount = Number.parseInt(match[1]!, 10);
  const unit = match[2]?.toLowerCase() ?? '';
  return amount * UNIT_MULTIPLIER_SECONDS[unit]!;
}

export function parseDurationToMs(value: string, source?: string): number {
  return parseDurationToSeconds(value, source) * 1_000;
}
