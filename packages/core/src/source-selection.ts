import type {
  BackupFormat,
  FileSelectionMode,
  ProfileConfig,
  ScheduleConfig,
  SourceGroupConfig,
} from './types.js';

export interface SourceSelection {
  mode: FileSelectionMode;
  useDefaultExcludes: boolean;
  excludeDirectories: string[];
  excludeFileNames: string[];
}

/** Plain copies include every regular file unless exclusions were explicitly chosen. */
export function resolveSourceSelection(
  profile: ProfileConfig,
  group: SourceGroupConfig,
  effectiveFormat: BackupFormat = group.format,
  schedule?: ScheduleConfig,
): SourceSelection {
  const jobMode = schedule?.fileSelectionOverride;
  const override = jobMode && jobMode !== 'inherit';
  const legacyDefaultExcludes = group.useDefaultExcludes ?? effectiveFormat !== 'plain-copy';
  const mode = override
    ? jobMode
    : (group.fileSelection ??
      (legacyDefaultExcludes
        ? 'development'
        : group.excludeDirectories.length || group.excludeFileNames.length
          ? 'custom'
          : 'all'));
  const useDefaultExcludes = mode === 'development';
  const directories = override ? (schedule?.excludeDirectoriesOverride ?? []) : group.excludeDirectories;
  const filenames = override ? (schedule?.excludeFileNamesOverride ?? []) : group.excludeFileNames;
  return {
    mode,
    useDefaultExcludes,
    excludeDirectories: [
      ...(useDefaultExcludes ? profile.defaultExcludeDirectories : []),
      ...(mode === 'all' ? [] : directories),
    ],
    excludeFileNames: [
      ...(useDefaultExcludes ? profile.defaultExcludeFileNames : []),
      ...(mode === 'all' ? [] : filenames),
    ],
  };
}

export function validateFileSelection(
  mode: unknown,
  directories: unknown,
  filenames: unknown,
  allowInherit = false,
): string[] {
  const issues: string[] = [];
  if (
    mode !== undefined &&
    !['all', 'development', 'custom', ...(allowInherit ? ['inherit'] : [])].includes(String(mode))
  ) {
    issues.push('Choose a valid file selection.');
  }
  if (mode === 'all' || (allowInherit && mode === 'inherit')) return issues;
  for (const patterns of [directories, filenames]) {
    if (patterns === undefined) continue;
    if (
      !Array.isArray(patterns) ||
      patterns.some(
        (pattern) =>
          typeof pattern !== 'string' ||
          !pattern.trim() ||
          /[\\/\r\n\t\0]/.test(pattern) ||
          (pattern.includes('*') && (!pattern.startsWith('*.') || pattern.slice(1).includes('*'))),
      )
    ) {
      issues.push(
        'Exclusions accept folder or file names and *.extension patterns, one per line. Paths and recursive globs are unsupported.',
      );
    }
  }
  return issues;
}
