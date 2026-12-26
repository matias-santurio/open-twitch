import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, LogIn, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { api } from '../api/tauri';
import type { AuthAccount, DeviceAuthStart } from '../types';

interface LoginModalProps {
  onClose: () => void;
  onLoggedIn: (account: AuthAccount) => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({ onClose, onLoggedIn }) => {
  const [session, setSession] = useState<DeviceAuthStart | null>(null);
  const [status, setStatus] = useState<'loading' | 'waiting' | 'expired' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const pollTimerRef = useRef<number | null>(null);
  const intervalMsRef = useRef<number>(5000);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const beginFlow = useCallback(async () => {
    stopPolling();
    setStatus('loading');
    setErrorMsg(null);
    setSession(null);

    try {
      const started = await api.startTwitchLogin();
      setSession(started);
      setStatus('waiting');
      intervalMsRef.current = Math.max(started.interval || 5, 3) * 1000;

      const schedulePoll = (deviceCode: string) => {
        pollTimerRef.current = window.setTimeout(async () => {
          try {
            const res = await api.pollTwitchLogin(deviceCode);
            if (res.status === 'authorized' && res.account) {
              stopPolling();
              onLoggedIn(res.account);
              return;
            }
            if (res.status === 'expired') {
              stopPolling();
              setStatus('expired');
              setErrorMsg(res.message || 'Activation code expired. Generate a new code to try again.');
              return;
            }
            if (res.status === 'error') {
              stopPolling();
              setStatus('error');
              setErrorMsg(res.message || 'Authentication failed.');
              return;
            }
            if (res.status === 'slow_down') {
              intervalMsRef.current = Math.min(intervalMsRef.current + 2000, 12000);
            }
            schedulePoll(deviceCode);
          } catch (err) {
            setStatus('error');
            setErrorMsg(String(err));
          }
        }, intervalMsRef.current);
      };

      schedulePoll(started.deviceCode);
    } catch (err) {
      setStatus('error');
      setErrorMsg(String(err));
    }
  }, [onLoggedIn, stopPolling]);

  useEffect(() => {
    beginFlow();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      stopPolling();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [beginFlow, onClose, stopPolling]);

  const handleCopy = async () => {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.userCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback for restricted clipboard contexts
      setCopied(false);
    }
  };

  const handleOpenBrowser = () => {
    if (!session) return;
    api.openExternalUrl(session.verificationUriComplete || session.verificationUri);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <LogIn size={18} color="var(--accent-hover)" />
            <h2 style={{ fontSize: 16, fontWeight: 700 }}>Sign in to Twitch</h2>
          </div>
          <button className="btn-icon" onClick={onClose} title="Close">
            <X size={18} />
          </button>
        </div>

        <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          Connect your Twitch account to see your live followed channels and follow or unfollow
          channels directly. Authorization happens on Twitch — OpenTwitch never sees your password.
        </p>

        {status === 'loading' && (
          <div className="empty-state" style={{ padding: '28px 12px' }}>
            <div className="spinner" />
            <div>Requesting activation code from Twitch...</div>
          </div>
        )}

        {session && status === 'waiting' && (
          <div className="device-auth-box">
            <div style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Activation Code
            </div>
            <div className="device-code-display" onClick={handleCopy} title="Click to copy code">
              {session.userCode}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button className="btn-primary" onClick={handleOpenBrowser}>
                <ExternalLink size={14} /> Open twitch.tv/activate
              </button>
              <button className="btn-secondary" onClick={handleCopy}>
                {copied ? <Check size={14} color="var(--success)" /> : <Copy size={14} />}
                {copied ? 'Copied!' : 'Copy Code'}
              </button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
              Or visit <code style={{ color: 'var(--text-primary)' }}>twitch.tv/activate</code> on any device and enter the code above.
            </div>
            <div className="device-auth-waiting">
              <div className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />
              <span>Waiting for Twitch authorization...</span>
            </div>
          </div>
        )}

        {(status === 'expired' || status === 'error') && (
          <div className="device-auth-box" style={{ borderColor: 'rgba(235, 4, 0, 0.4)' }}>
            <div style={{ color: '#ff8a8a', fontSize: 13, textAlign: 'center' }}>
              {errorMsg || 'Could not complete Twitch sign-in.'}
            </div>
            <button className="btn-primary" onClick={beginFlow}>
              <RefreshCw size={14} /> Generate New Code
            </button>
          </div>
        )}

        <div className="modal-privacy-note">
          <ShieldCheck size={14} color="var(--success)" style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            Scopes: <code>user:read:follows</code> and <code>user_follows_edit</code>. Your token
            is stored only on this device and is never sent to HLS playback proxies.
          </span>
        </div>
      </div>
    </div>
  );
};
