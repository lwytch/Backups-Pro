import React from 'react';
import type { DestinationType, PlatformOS } from '@backup-bridge/core';

export const BackupBridgeLogo: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg viewBox="0 0 36 36" fill="none" className={className} aria-label="Backup Bridge">
    <rect width="36" height="36" rx="9" fill="#0f172a" stroke="#1e293b" strokeWidth="1.5" />
    <path d="M6 23 C11 13, 25 13, 30 23" stroke="#38bdf8" strokeWidth="2.8" strokeLinecap="round" />
    <path d="M10.5 23 L10.5 27.5 M18 15.5 L18 27.5 M25.5 23 L25.5 27.5" stroke="#34d399" strokeWidth="2.3" strokeLinecap="round" />
    <circle cx="18" cy="10.5" r="2.6" fill="#38bdf8" />
  </svg>
);

export const GoogleDriveLogo: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="Google Drive">
    <path d="M8.5 3.5h7l6 10.5h-7L8.5 3.5z" fill="#FBBC04" />
    <path d="M2.5 14l6-10.5 3.5 6-6 10.5L2.5 14z" fill="#34A853" />
    <path d="M6 20h12l3.5-6h-12L6 20z" fill="#4285F4" />
  </svg>
);

export const OneDrivePersonalLogo: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="OneDrive Personal">
    <path d="M9.6 8.2a5.2 5.2 0 0 1 9.5 2.1A3.6 3.6 0 0 1 18.5 17H6.6a4.2 4.2 0 0 1-.8-8.3A5.2 5.2 0 0 1 9.6 8.2z" fill="#0364B8" />
    <path d="M14.4 10.2a4.6 4.6 0 0 1 4.7.1A3.6 3.6 0 0 1 18.5 17H11l3.4-6.8z" fill="#28A8EA" />
    <path d="M6.6 17h11.9a3.4 3.4 0 0 0 1.4-.3l-5.6-3.4-7.7 3.7z" fill="#1490DF" />
  </svg>
);

export const OneDriveBusinessLogo: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="OneDrive for Business">
    <path d="M9.6 7.5a5.1 5.1 0 0 1 9.4 2.1 3.5 3.5 0 0 1-.6 6.7H6.6a4.1 4.1 0 0 1-.8-8.1 5.1 5.1 0 0 1 3.8-.7z" fill="#0F4C81" />
    <path d="M14.2 9.5a4.5 4.5 0 0 1 4.8.1 3.5 3.5 0 0 1-.6 6.7h-7.2l3-6.8z" fill="#0078D4" />
    <rect x="13.5" y="13.5" width="8.5" height="7" rx="1.6" fill="#0ea5e9" stroke="#0a0c10" strokeWidth="1" />
    <path d="M16 15.8h3.5M16 18.2h2.2" stroke="#ffffff" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

export const ICloudLogo: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="iCloud Drive">
    <path
      d="M7.2 18.5h10.2a4.1 4.1 0 0 0 .8-8.1A5.6 5.6 0 0 0 7.4 8.9a4.5 4.5 0 0 0-.2 9.6z"
      fill="#38BDF8"
      fillOpacity="0.22"
      stroke="#38BDF8"
      strokeWidth="1.75"
      strokeLinejoin="round"
    />
  </svg>
);

export const NordLockerLogo: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="NordLocker">
    <path
      d="M12 2.5L4.5 5.8v5.5c0 4.8 3.2 9 7.5 10.2 4.3-1.2 7.5-5.4 7.5-10.2V5.8L12 2.5z"
      fill="#4687FF"
      fillOpacity="0.2"
      stroke="#4687FF"
      strokeWidth="1.7"
      strokeLinejoin="round"
    />
    <rect x="9" y="11" width="6" height="4.8" rx="1.2" fill="#4687FF" />
    <path d="M10.2 11V9.5a1.8 1.8 0 0 1 3.6 0V11" stroke="#93C5FD" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

export const DropboxLogo: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="Dropbox">
    <path d="M7 4l5 3.3L7 10.6 2 7.3 7 4zm10 0l5 3.3-5 3.3-5-3.3L17 4zM2 13.9l5-3.3 5 3.3-5 3.3-5-3.3zm15-3.3l5 3.3-5 3.3-5-3.3 5-3.3zM7 18.6l5-3.3 5 3.3-5 3.2-5-3.2z" fill="#0061FF" />
  </svg>
);

export const ExternalDriveLogo: React.FC<{ className?: string; connected?: boolean }> = ({
  className = 'w-6 h-6',
  connected = true,
}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="External USB Drive">
    <rect x="3" y="6" width="18" height="12" rx="2.5" fill={connected ? '#10b981' : '#64748b'} fillOpacity="0.18" stroke={connected ? '#34d399' : '#64748b'} strokeWidth="1.7" />
    <path d="M6 14.5h6" stroke={connected ? '#34d399' : '#94a3b8'} strokeWidth="1.6" strokeLinecap="round" />
    <circle cx="17.5" cy="14.5" r="1.4" fill={connected ? '#34d399' : '#f59e0b'} />
  </svg>
);

export const LocalFolderLogo: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-label="Local Folder / NAS">
    <path d="M3.5 6.5A2 2 0 0 1 5.5 4.5h4.2l2 2.2h6.8a2 2 0 0 1 2 2v8.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-11z" fill="#a78bfa" fillOpacity="0.18" stroke="#a78bfa" strokeWidth="1.6" />
  </svg>
);

export const ProviderLogo: React.FC<{ type: DestinationType; className?: string; connected?: boolean }> = ({
  type,
  className = 'w-6 h-6',
  connected = true,
}) => {
  switch (type) {
    case 'google-drive':
      return <GoogleDriveLogo className={className} />;
    case 'onedrive-personal':
      return <OneDrivePersonalLogo className={className} />;
    case 'onedrive-business':
      return <OneDriveBusinessLogo className={className} />;
    case 'icloud':
      return <ICloudLogo className={className} />;
    case 'nordlocker':
      return <NordLockerLogo className={className} />;
    case 'dropbox':
      return <DropboxLogo className={className} />;
    case 'external-drive':
      return <ExternalDriveLogo className={className} connected={connected} />;
    default:
      return <LocalFolderLogo className={className} />;
  }
};

export const OsLogo: React.FC<{ os: PlatformOS; className?: string }> = ({ os, className = 'w-4 h-4' }) => {
  if (os === 'windows') {
    return (
      <svg viewBox="0 0 16 16" fill="currentColor" className={`${className} text-bb-info`} aria-label="Windows">
        <path d="M1 2.5L7.3 1.6v5.9H1V2.5zm7.2-1L15 0.6v6.9H8.2V1.5zM1 8.4h6.3v5.9L1 13.4V8.4zm7.2 0H15v6.9l-6.8-.9V8.4z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" className={`${className} text-bb-warning`} aria-label="Linux">
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5 10.5L7.5 8 5 5.5M8.5 10.5h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};
