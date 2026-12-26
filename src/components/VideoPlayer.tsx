import React, { useEffect, useRef, useState, useCallback } from 'react';
import Hls from 'hls.js';
import {
  Activity,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatDuration } from '../utils/format';
import { api } from '../api/tauri';

interface VideoPlayerProps {
  playlistUrl: string | null;
  isVod?: boolean;
  initialPosition?: number;
  lowLatency?: boolean;
  mutedByDefault?: boolean;
  compact?: boolean;
  shieldLabel?: string;
  onProgress?: (currentTime: number, duration: number) => void;
  onReloadRequest?: () => void;
}

interface QualityOption {
  index: number;
  label: string;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  playlistUrl,
  isVod = false,
  initialPosition = 0,
  lowLatency = true,
  mutedByDefault = false,
  compact = false,
  shieldLabel,
  onProgress,
  onReloadRequest,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const controlsTimerRef = useRef<number | null>(null);
  const restoredPositionRef = useRef<boolean>(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(mutedByDefault);
  const [volume, setVolume] = useState(0.85);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [currentLevel, setCurrentLevel] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [controlsPinned, setControlsPinned] = useState(false);
  const [volumeHud, setVolumeHud] = useState<string | null>(null);
  const [stats, setStats] = useState({ resolution: '-', bitrateKbps: 0, latencySec: 0, dropped: 0 });

  const flashControls = useCallback(() => {
    setControlsPinned(true);
    if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = window.setTimeout(() => setControlsPinned(false), 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    };
  }, []);

  const flashVolumeHud = useCallback((vol: number, muted: boolean) => {
    setVolumeHud(muted ? 'Muted' : `${Math.round(vol * 100)}%`);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => setVolumeHud(null), 900);
  }, []);

  // Attach hls.js to video element
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playlistUrl) return;

    restoredPositionRef.current = false;
    setErrorMsg(null);
    setLoading(true);
    setQualities([]);
    setCurrentLevel(-1);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    video.muted = mutedByDefault;
    video.volume = volume;

    if (Hls.isSupported()) {
      const hls = new Hls({
        // Avoid Blob Web Workers inside Tauri WebView2 (http://tauri.localhost)
        enableWorker: false,
        lowLatencyMode: !isVod && lowLatency,
        backBufferLength: isVod ? 90 : 30,
        liveSyncDurationCount: lowLatency ? 2 : 4,
        maxBufferHole: 1.5,
      });

      hlsRef.current = hls;
      hls.loadSource(playlistUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        setLoading(false);
        setErrorMsg(null);
        const opts: QualityOption[] = data.levels.map((lvl, idx) => {
          const fps = lvl.frameRate && lvl.frameRate > 35 ? `${Math.round(lvl.frameRate)}` : '';
          const label = lvl.height
            ? `${lvl.height}p${fps}`
            : lvl.name || `${Math.round(lvl.bitrate / 1000)}k`;
          return { index: idx, label };
        });
        setQualities(opts);

        if (isVod && initialPosition > 5 && !restoredPositionRef.current) {
          restoredPositionRef.current = true;
          video.currentTime = initialPosition;
        }
        video.play().catch(() => {
          // Autoplay may require mute in WebView2 / WKWebView
          video.muted = true;
          setIsMuted(true);
          video.play().catch(() => {});
        });
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        const lvl = hls.levels[data.level];
        if (lvl) {
          setStats((prev) => ({
            ...prev,
            resolution: lvl.width && lvl.height ? `${lvl.width}x${lvl.height}` : prev.resolution,
            bitrateKbps: Math.round((lvl.bitrate || 0) / 1000),
          }));
        }
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        const httpCode = data.response?.code ? ` (HTTP ${data.response.code})` : '';
        if (!data.fatal) {
          if (data.details === 'levelEmptyError') {
            setErrorMsg(`Stream playlist empty (ad break) — retrying...`);
          }
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          setErrorMsg(`Network error: ${data.details}${httpCode}`);
          if (data.details === 'manifestLoadError' || data.details === 'manifestLoadTimeOut') {
            setLoading(false);
          } else {
            hls.startLoad();
          }
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          setErrorMsg(`Media error: ${data.details} — recovering...`);
          hls.recoverMediaError();
        } else {
          setLoading(false);
          setErrorMsg(`Playback error: ${data.details}${httpCode}`);
          hls.destroy();
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = playlistUrl;
      video.addEventListener(
        'loadedmetadata',
        () => {
          setLoading(false);
          if (isVod && initialPosition > 5) video.currentTime = initialPosition;
          video.play().catch(() => {});
        },
        { once: true },
      );
    } else {
      setLoading(false);
      setErrorMsg('HLS playback is not supported in this WebView.');
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [playlistUrl, isVod, lowLatency, mutedByDefault]);

  // Video element event listeners & stats polling
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onPlay = () => {
      setIsPlaying(true);
      setErrorMsg(null);
      setLoading(false);
    };
    const onPause = () => setIsPlaying(false);
    const onWaiting = () => setLoading(true);
    const onPlaying = () => setLoading(false);
    const onCanPlay = () => setLoading(false);
    const onTimeUpdate = () => {
      setCurrentTime(video.currentTime || 0);
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    };

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('timeupdate', onTimeUpdate);

    const progressInterval = window.setInterval(() => {
      if (onProgress && video.currentTime > 0 && !video.paused) {
        onProgress(video.currentTime, Number.isFinite(video.duration) ? video.duration : 0);
      }
      const hls = hlsRef.current;
      const qualityInfo = video.getVideoPlaybackQuality?.();
      setStats((prev) => ({
        ...prev,
        latencySec: hls && typeof hls.latency === 'number' ? Number(hls.latency.toFixed(1)) : 0,
        dropped: qualityInfo ? qualityInfo.droppedVideoFrames : prev.dropped,
      }));
    }, 5000);

    return () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('timeupdate', onTimeUpdate);
      window.clearInterval(progressInterval);
    };
  }, [onProgress]);

  const isFullscreenRef = useRef(false);
  isFullscreenRef.current = isFullscreen;

  const applyFullscreen = useCallback(async (next: boolean) => {
    setIsFullscreen(next);
    const androidBridge =
      typeof window !== 'undefined'
        ? (
            window as Window & {
              OpenTwitchAndroid?: { setFullscreen?: (enabled: boolean) => void };
            }
          ).OpenTwitchAndroid
        : undefined;

    if (androidBridge?.setFullscreen) {
      androidBridge.setFullscreen(next);
    }

    const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    if (isTauri) {
      await api.setFullscreen(next).catch(() => {});
    } else {
      const stage = stageRef.current;
      if (next && stage && !document.fullscreenElement) {
        await stage.requestFullscreen?.().catch(() => {});
      } else if (!next && document.fullscreenElement) {
        await document.exitFullscreen?.().catch(() => {});
      }
    }

    // Best-effort landscape orientation lock on mobile touch devices without native bridge
    const isTouchOnly =
      typeof window !== 'undefined' && window.matchMedia?.('(hover: none)').matches;
    if (!androidBridge?.setFullscreen && isTouchOnly && typeof screen !== 'undefined' && screen.orientation) {
      const orient = screen.orientation as ScreenOrientation & {
        lock?: (o: string) => Promise<void>;
        unlock?: () => void;
      };
      if (next) {
        orient.lock?.('landscape').catch(() => {});
      } else {
        try {
          orient.unlock?.();
        } catch {
          // Ignore if unsupported
        }
      }
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    void applyFullscreen(!isFullscreenRef.current);
  }, [applyFullscreen]);

  useEffect(() => {
    const onFsChange = () => {
      if (!('__TAURI_INTERNALS__' in window)) {
        setIsFullscreen(Boolean(document.fullscreenElement));
      }
    };
    const onExternalExitFs = () => {
      if (isFullscreenRef.current) {
        void applyFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('opentwitch:exit-fullscreen', onExternalExitFs);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('opentwitch:exit-fullscreen', onExternalExitFs);
      if (isFullscreenRef.current) {
        const androidBridge = (
          window as Window & {
            OpenTwitchAndroid?: { setFullscreen?: (enabled: boolean) => void };
          }
        ).OpenTwitchAndroid;
        androidBridge?.setFullscreen?.(false);
        if ('__TAURI_INTERNALS__' in window) {
          api.setFullscreen(false).catch(() => {});
        }
      }
    };
  }, [applyFullscreen]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, []);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const next = !v.muted;
    v.muted = next;
    setIsMuted(next);
    flashVolumeHud(v.volume, next);
  }, [flashVolumeHud]);

  const handleVolumeChange = (nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    const v = videoRef.current;
    if (!v) return;
    v.volume = clamped;
    v.muted = clamped === 0;
    setVolume(clamped);
    setIsMuted(clamped === 0);
    flashVolumeHud(clamped, clamped === 0);
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    handleVolumeChange((isMuted ? 0 : volume) + delta);
  };

  const handleQualityChange = (idx: number) => {
    setCurrentLevel(idx);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = idx;
    }
  };

  const togglePiP = async () => {
    const v = videoRef.current;
    if (!v || !('pictureInPictureEnabled' in document)) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      // Ignore if unsupported by platform WebView
    }
  };

  // Keyboard shortcuts when not typing in an input
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreenRef.current) {
        e.preventDefault();
        void applyFullscreen(false);
        return;
      }
      if (compact) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === 'm') {
        toggleMute();
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [compact, togglePlay, toggleMute, toggleFullscreen, applyFullscreen]);

  const handleVideoClick = useCallback(() => {
    const isTouchOnly =
      typeof window !== 'undefined' && window.matchMedia?.('(hover: none)').matches;
    if (isTouchOnly && !controlsPinned) {
      flashControls();
      return;
    }
    togglePlay();
  }, [controlsPinned, flashControls, togglePlay]);

  return (
    <div
      ref={stageRef}
      className={`player-stage ${!isPlaying || loading || controlsPinned ? 'controls-visible' : ''} ${isFullscreen ? 'is-fullscreen' : ''}`}
      onWheel={handleWheel}
      onTouchStart={flashControls}
      style={compact && !isFullscreen ? { height: '100%', minHeight: 0, maxHeight: 'none', aspectRatio: 'auto' } : undefined}
    >
      <video
        ref={videoRef}
        className="player-video"
        playsInline
        onClick={handleVideoClick}
        onDoubleClick={toggleFullscreen}
      />

      {volumeHud && <div className="volume-hud">{volumeHud}</div>}

      {showStats && (
        <div className="stats-overlay">
          <div>Resolution: {stats.resolution}</div>
          <div>Bitrate: {stats.bitrateKbps} kbps</div>
          {!isVod && <div>Latency: {stats.latencySec}s</div>}
          <div>Dropped frames: {stats.dropped}</div>
          <div>Shield: {shieldLabel || 'Active'}</div>
        </div>
      )}

      {(!playlistUrl || loading || errorMsg) && (
        <div className="player-center-msg">
          {(!playlistUrl || loading) && !errorMsg && <div className="spinner" />}
          {errorMsg && (
            <>
              <div style={{ color: '#ff8a8a', fontWeight: 600 }}>{errorMsg}</div>
              {onReloadRequest && (
                <button className="btn-primary" onClick={onReloadRequest}>
                  <RefreshCw size={14} /> Retry stream
                </button>
              )}
            </>
          )}
        </div>
      )}

      <div className="player-overlay">
        <div className="player-top-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {!isVod && <span className="badge-live" style={{ position: 'static' }}>LIVE</span>}
            {shieldLabel && (
              <span className="shield-pill">
                <ShieldCheck size={13} /> {shieldLabel}
              </span>
            )}
          </div>
          {!compact && (
            <button
              className="btn-icon"
              title="Stats for nerds"
              onClick={() => setShowStats((s) => !s)}
              style={{ color: showStats ? 'var(--accent-hover)' : '#fff' }}
            >
              <Activity size={16} />
            </button>
          )}
        </div>

        <div className="player-bottom-bar">
          {isVod && duration > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 11.5, minWidth: 48 }}>{formatDuration(currentTime)}</span>
              <input
                type="range"
                className="seek-slider"
                min={0}
                max={duration}
                value={currentTime}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (videoRef.current) videoRef.current.currentTime = val;
                  setCurrentTime(val);
                }}
              />
              <span style={{ fontSize: 11.5, minWidth: 48, textAlign: 'right' }}>
                {formatDuration(duration)}
              </span>
            </div>
          )}

          <div className="player-controls-row">
            <div className="player-controls-group">
              <button className="btn-icon" onClick={togglePlay} title="Play / Pause (Space)" style={{ color: '#fff' }}>
                {isPlaying ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <button className="btn-icon" onClick={toggleMute} title="Mute (M)" style={{ color: '#fff' }}>
                {isMuted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
              </button>
              <input
                type="range"
                className="volume-slider"
                min={0}
                max={1}
                step={0.02}
                value={isMuted ? 0 : volume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
              />
              {onReloadRequest && (
                <button className="btn-icon" onClick={onReloadRequest} title="Reload stream" style={{ color: '#fff' }}>
                  <RefreshCw size={15} />
                </button>
              )}
            </div>

            <div className="player-controls-group">
              {qualities.length > 0 && (
                <select
                  className="quality-select"
                  value={currentLevel}
                  onChange={(e) => handleQualityChange(Number(e.target.value))}
                  aria-label="Stream quality"
                >
                  <option value={-1}>Auto</option>
                  {qualities.map((q) => (
                    <option key={q.index} value={q.index}>
                      {q.label}
                    </option>
                  ))}
                </select>
              )}
              {!compact && (
                <button className="btn-icon" onClick={togglePiP} title="Picture-in-Picture" style={{ color: '#fff' }}>
                  <PictureInPicture2 size={16} />
                </button>
              )}
              <button className="btn-icon" onClick={toggleFullscreen} title="Fullscreen (F)" style={{ color: '#fff' }}>
                {isFullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
