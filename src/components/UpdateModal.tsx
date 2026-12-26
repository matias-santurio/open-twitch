import React, { useState } from 'react';
import { CheckCircle2, Download, ExternalLink, ShieldCheck, X } from 'lucide-react';
import { api } from '../api/tauri';
import type { UpdateInfo } from '../types';

interface UpdateModalProps {
  update: UpdateInfo;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({ update, onClose }) => {
  const [phase, setPhase] = useState<'ready' | 'downloading' | 'permission' | 'launched' | 'error'>('ready');
  const [downloadedApkPath, setDownloadedApkPath] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const launchAndroidApk = (path: string) => {
    const res = api.installAndroidApk(path);
    if (res === 'LAUNCHED') {
      setPhase('launched');
      setMessage('Android update prompt opened — tap Update to install.');
    } else if (res === 'PERMISSION_REQUIRED') {
      setPhase('permission');
      setMessage(
        'Enable "Allow from this source" in Android Settings, then come back and tap Install Downloaded APK.',
      );
    } else {
      setPhase('error');
      setMessage(res.replace(/^ERROR:/, '') || 'Could not launch Android installer.');
    }
  };

  const handleInstall = async () => {
    if (downloadedApkPath && update.platform === 'android') {
      launchAndroidApk(downloadedApkPath);
      return;
    }

    if (!update.assetUrl || !update.assetName || !update.canInstallInApp) {
      await api.openExternalUrl(update.assetUrl || update.releaseUrl);
      return;
    }

    setPhase('downloading');
    setMessage(null);
    try {
      const saved = await api.downloadAndInstallUpdate(update.assetUrl, update.assetName);
      if (saved.platform === 'android') {
        setDownloadedApkPath(saved.filePath);
        launchAndroidApk(saved.filePath);
      } else if (saved.launched) {
        setPhase('launched');
        setMessage('Installer downloaded and launched — follow the prompt to finish updating.');
      } else {
        setPhase('launched');
        setMessage(`Update downloaded to ${saved.filePath}`);
      }
    } catch (err) {
      setPhase('error');
      setMessage(String(err));
    }
  };

  const sizeText = formatBytes(update.assetSize);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Download size={18} color="var(--success)" />
            <h2 style={{ fontSize: 16, fontWeight: 700 }}>
              Update Available · v{update.latestVersion}
            </h2>
          </div>
          <button className="btn-icon" onClick={onClose} title="Close">
            <X size={18} />
          </button>
        </div>

        <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
          Current version: <strong>v{update.currentVersion}</strong> → Latest:{' '}
          <strong style={{ color: 'var(--success)' }}>v{update.latestVersion}</strong>
          {sizeText ? ` (${sizeText})` : ''}
        </div>

        {update.releaseNotes && (
          <div className="update-notes-box">{update.releaseNotes}</div>
        )}

        {phase === 'downloading' && (
          <div className="device-auth-box" style={{ padding: '20px 14px' }}>
            <div className="spinner" />
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Downloading {update.assetName || `v${update.latestVersion}`} from GitHub...
            </div>
          </div>
        )}

        {phase === 'launched' && (
          <div className="device-auth-box" style={{ borderColor: 'rgba(0, 219, 132, 0.35)' }}>
            <CheckCircle2 size={24} color="var(--success)" />
            <div style={{ fontSize: 13, textAlign: 'center', color: 'var(--text-primary)' }}>
              {message}
            </div>
          </div>
        )}

        {(phase === 'permission' || phase === 'error') && message && (
          <div
            className="device-auth-box"
            style={{
              borderColor:
                phase === 'permission' ? 'rgba(255, 179, 0, 0.45)' : 'rgba(235, 4, 0, 0.45)',
            }}
          >
            <div
              style={{
                fontSize: 13,
                textAlign: 'center',
                color: phase === 'permission' ? '#ffd573' : '#ff8a8a',
              }}
            >
              {message}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button
            className="btn-secondary"
            onClick={() => api.openExternalUrl(update.releaseUrl)}
          >
            <ExternalLink size={14} /> Release Page
          </button>
          <button
            className="btn-primary"
            onClick={() => void handleInstall()}
            disabled={phase === 'downloading'}
          >
            <Download size={14} />
            {downloadedApkPath
              ? 'Install Downloaded APK'
              : update.canInstallInApp
                ? 'Download & Install'
                : 'Download Update'}
          </button>
        </div>

        <div className="modal-privacy-note">
          <ShieldCheck size={14} color="var(--success)" style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            Downloads strictly over HTTPS from official{' '}
            <code>github.com/matias-santurio/open-twitch</code> Releases.
          </span>
        </div>
      </div>
    </div>
  );
};
