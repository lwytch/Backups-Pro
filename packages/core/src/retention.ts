import type { DestinationConfig, RetentionPolicy, ScheduleConfig, SourceGroupConfig } from './types.js';

export function formatRetentionPolicy(policy: RetentionPolicy): string {
  const cap = policy.maxTotalGb && policy.maxTotalGb > 0 ? ` · max ${policy.maxTotalGb} GB` : '';
  switch (policy.mode) {
    case 'count':
      return `Keep last ${policy.keepCount}${cap}`;
    case 'gfs':
      return `GFS ${policy.daily}d / ${policy.weekly}w / ${policy.monthly}m${cap}`;
    case 'days':
      return `Keep ${policy.maxAgeDays} day${policy.maxAgeDays === 1 ? '' : 's'}${cap}`;
    case 'forever':
      return `Keep forever${cap}`;
  }
}

export function resolveEffectiveRetention(
  dest: Pick<DestinationConfig, 'retention'>,
  group?: Pick<SourceGroupConfig, 'retentionOverride'>,
  schedule?: Pick<ScheduleConfig, 'retentionOverride'>
): { policy: RetentionPolicy; source: 'schedule' | 'group' | 'destination' } {
  if (schedule?.retentionOverride) {
    return { policy: schedule.retentionOverride, source: 'schedule' };
  }
  if (group?.retentionOverride) {
    return { policy: group.retentionOverride, source: 'group' };
  }
  return { policy: dest.retention, source: 'destination' };
}

export function validateRetentionPolicy(policy: RetentionPolicy | undefined, context: string): string[] {
  if (!policy) return [];
  const issues: string[] = [];
  if (
    policy.maxTotalGb !== undefined &&
    (!Number.isFinite(policy.maxTotalGb) || policy.maxTotalGb < 0 || policy.maxTotalGb > 100_000)
  ) {
    issues.push(`${context}: maxTotalGb must be between 0 and 100000.`);
  }
  switch (policy.mode) {
    case 'count':
      if (!Number.isInteger(policy.keepCount) || policy.keepCount < 1 || policy.keepCount > 365) {
        issues.push(`${context}: keepCount must be an integer between 1 and 365.`);
      }
      break;
    case 'gfs':
      if (!Number.isInteger(policy.daily) || policy.daily < 1 || policy.daily > 90) {
        issues.push(`${context}: GFS daily count must be between 1 and 90.`);
      }
      if (!Number.isInteger(policy.weekly) || policy.weekly < 0 || policy.weekly > 52) {
        issues.push(`${context}: GFS weekly count must be between 0 and 52.`);
      }
      if (!Number.isInteger(policy.monthly) || policy.monthly < 0 || policy.monthly > 60) {
        issues.push(`${context}: GFS monthly count must be between 0 and 60.`);
      }
      break;
    case 'days':
      if (!Number.isInteger(policy.maxAgeDays) || policy.maxAgeDays < 1 || policy.maxAgeDays > 3650) {
        issues.push(`${context}: maxAgeDays must be an integer between 1 and 3650.`);
      }
      break;
    case 'forever':
      break;
    default:
      issues.push(`${context}: unsupported retention mode.`);
  }
  return issues;
}
