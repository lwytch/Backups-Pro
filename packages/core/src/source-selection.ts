import type { BackupFormat, ProfileConfig, SourceGroupConfig } from './types.js';

export interface SourceSelection {
  useDefaultExcludes: boolean;
  excludeDirectories: string[];
  excludeFileNames: string[];
}

/** Plain copies include every regular file unless exclusions were explicitly chosen. */
export function resolveSourceSelection(
  profile: ProfileConfig,
  group: SourceGroupConfig,
  effectiveFormat: BackupFormat = group.format,
): SourceSelection {
  const useDefaultExcludes = group.useDefaultExcludes ?? effectiveFormat !== 'plain-copy';
  return {
    useDefaultExcludes,
    excludeDirectories: [
      ...(useDefaultExcludes ? profile.defaultExcludeDirectories : []),
      ...group.excludeDirectories,
    ],
    excludeFileNames: [
      ...(useDefaultExcludes ? profile.defaultExcludeFileNames : []),
      ...group.excludeFileNames,
    ],
  };
}
