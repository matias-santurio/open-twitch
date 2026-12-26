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
  const [statusNote, setStatusNote] = useState<string>('Waiting for Twitch authorization...');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [checkingNow, setCheckingNow] = useState(false);
  const [copied, setCopied] = useState(false);

  const pollTimerRef = useRef<number | null>(null);
  const deviceCodeRef = useRef<string | null>(null);
  const intervalMsRef = useRef<number>(5000);
  const inFlightRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const scheduleNextPoll = useCallback(
    (delayMs: number, runPoll: () => void) => {
      stopPolling();
      pollTimerRef.current = window.setTimeout(runPoll, delayMs);
    },
    [stopPolling],
  );

  const pollOnce = useCallback(
    async (manual = false) => {
      const deviceCode = deviceCodeRef.current;
      if (!deviceCode || !mountedRef.current) return;

      // On Android, background apps have network access paused by the OS.
      // Don't fail the session while hidden — wait until the user returns.
      if (!manual && document.hidden) {
        scheduleNextPoll(intervalMsRef.current, () => {
          void pollOnce(false);
        });
        return;
      }

      if (inFlightRef.current) return;
      inFlightRef.current = true;
      if (manual) setCheckingNow(true);

      try {
        const res = await api.pollTwitchLogin(deviceCode);
        if (!mountedRef.current || deviceCodeRef.current !== deviceCode) return;

        if (res.status === 'authorized' && res.account) {
          stopPolling();
          deviceCodeRef.current = null;
          onLoggedIn(res.account);
          return;
        }
        if (res.status === 'expired') {
          stopPolling();
          deviceCodeRef.current = null;
          setStatus('expired');
          setErrorMsg(
            res.message || 'Activation code expired. Generate a new code to try again.',
          );
          return;
        }
        if (res.status === 'error') {
          stopPolling();
          deviceCodeRef.current = null;
          setStatus('error');
          setErrorMsg(res.message || 'Authentication failed.');
          return;
        }
        if (res.status === 'network_error') {
          // Keep the same device code alive and retry cleanly when online/foregrounded
          setStatusNote('Reconnecting to Twitch...');
          scheduleNextPoll(2500, () => {
            void pollOnce(false);
          });
          return;
        }
        if (res.status === 'slow_down') {
          intervalMsRef.current = Math.min(intervalMsRef.current + 2000, 12000);
        }

        setStatusNote('Waiting for Twitch authorization...');
        scheduleNextPoll(intervalMsRef.current, () => {
          void pollOnce(false);
        });
      } catch {
        if (!mountedRef.current || deviceCodeRef.current !== deviceCode) return;
        // Transient error (e.g. Android resumed from background) — keep polling with same code
        setStatusNote('Reconnecting to Twitch...');
        scheduleNextPoll(2500, () => {
          void pollOnce(false);
        });
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current && manual) setCheckingNow(false);
      }
    },
    [onLoggedIn, scheduleNextPoll, stopPolling],
  );

  const beginFlow = useCallback(async () => {
    stopPolling();
    deviceCodeRef.current = null;
    setStatus('loading');
    setStatusNote('Waiting for Twitch authorization...');
    setErrorMsg(null);
    setSession(null);

    try {
      const started = await api.startTwitchLogin();
      if (!mountedRef.current) return;
      deviceCodeRef.current = started.deviceCode;
      setSession(started);
      setStatus('waiting');
      intervalMsRef.current = Math.max(started.interval || 5, 3) * 1000;
      scheduleNextPoll(intervalMsRef.current, () => {
        void pollOnce(false);
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setStatus('error');
      setErrorMsg(String(err));
    }
  }, [pollOnce, scheduleNextPoll, stopPolling]);

  useEffect(() => {
    mountedRef.current = true;
    beginFlow();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onForeground = () => {
      if (!document.hidden && deviceCodeRef.current) {
        stopPolling();
        // Slight delay lets Android restore network interfaces after app switch
        scheduleNextPoll(350, () => {
          void pollOnce(false);
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('visibilitychange', onForeground);
    window.addEventListener('focus', onForeground);
    return () => {
      mountedRef.current = false;
      deviceCodeRef.current = null;
      stopPolling();
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onForeground);
      window.removeEventListener('focus', onForeground);
    };
  }, [beginFlow, onClose, pollOnce, scheduleNextPoll, stopPolling]);

  const handleCopy = async () => {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.userCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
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
          Connect your Twitch account to see your live followed channels, follow/unfollow channels,
          send messages in live chat, and view your Drops inventory. Authorization happens on Twitch
          — OpenTwitch never sees your password.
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
            <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center', lineHeight: 1.45 }}>
              After tapping <strong>Authorize</strong> on Twitch, switch back here (ignore any blank
              Twitch app redirect) — sign-in finishes automatically.
            </div>
            <div className="device-auth-waiting">
              <div className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />
              <span>{statusNote}</span>
            </div>
            <button
              className="btn-secondary"
              style={{ fontSize: 12, padding: '5px 10px' }}
              onClick={() => void pollOnce(true)}
              disabled={checkingNow}
            >
              <RefreshCw size={12} /> {checkingNow ? 'Checking...' : "I've authorized — Check now"}
            </button>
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
            Scopes: <code>user:read:follows</code>, <code>user_follows_edit</code>, and{' '}
            <code>user:write:chat</code>. Your token is stored only on this device and is never sent
            to HLS playback proxies.
          </span>
        </div>
      </div>
    </div>
  );
};
