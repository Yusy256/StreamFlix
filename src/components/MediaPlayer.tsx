import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
  Sparkles,
  Subtitles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  MediaCaption,
  MediaCaptionsResponse,
  MediaDetail,
  MediaEpisodesResponse,
  MediaItem,
  MediaSeason,
  MediaStream,
  MediaStreamsResponse,
} from '../types/media';
import {
  formatClockTime,
  formatDuration,
  getCatalogCaptions,
  getCatalogDetail,
  getCatalogEpisodes,
  getCatalogStatus,
  getCatalogStreams,
  isSafeHttpsUrl,
} from '../services/catalog';
import {
  getOriginalCaptions,
  getOriginalDetail,
  getOriginalSeasons,
  getOriginalStreams,
} from '../services/original';
import { useFirebase } from '../contexts/FirebaseContext';
import { usePreferences } from '../contexts/PreferencesContext';

interface MediaPlayerProps {
  initialItem: MediaItem;
  initialSeason?: number;
  initialEpisode?: number;
  onBack: () => void;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const AUDIO_BOOST_STORAGE_KEY = 'cinesrc_audio_boost';
const AUDIO_BOOST_OPTIONS = [
  { value: 1, label: '100% Normal' },
  { value: 1.5, label: '150% Boost' },
  { value: 2, label: '200% Boost' },
  { value: 2.5, label: '250% Boost' },
  { value: 3, label: '300% Loud' },
  { value: 4, label: '400% Max' },
];

function readSavedAudioBoost(): number {
  try {
    const raw = window.localStorage.getItem(AUDIO_BOOST_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (AUDIO_BOOST_OPTIONS.some((o) => o.value === parsed)) return parsed;
  } catch {
    // Ignore storage errors
  }
  return 1.5;
}

export const MediaPlayer: React.FC<MediaPlayerProps> = ({
  initialItem,
  initialSeason = 1,
  initialEpisode = 1,
  onBack,
}) => {
  const { user, watchlistIds, toggleWatchlist, getProgressFor, recordProgress } = useFirebase();
  const {
    prefs,
    updatePref,
    recordHistoryItem,
    isEpisodeWatched,
    markEpisodeWatched,
    toggleEpisodeWatched,
    getWatchedCountForSeries,
  } = usePreferences();

  const [activeSubjectId, setActiveSubjectId] = useState(initialItem.subject_id);
  const [activeDetailPath, setActiveDetailPath] = useState(
    initialItem.detail_path || initialItem.subject_id
  );
  const [detail, setDetail] = useState<MediaDetail | null>(null);
  const [seasons, setSeasons] = useState<MediaSeason[]>([]);

  const isOriginalCatalog = useMemo(() => {
    if (initialItem.catalog === 'original') return true;
    const dp = initialItem.detail_path || '';
    // Translated YOCINEMA IDs are 24-char MongoDB hex ObjectIds; Axis detailPaths are slugs (e.g. oppenheimer-Akh5Nrwl7o)
    if (dp && !/^[0-9a-fA-F]{24}$/.test(dp) && !/^\d{5,30}$/.test(dp)) return true;
    return false;
  }, [initialItem.catalog, initialItem.detail_path]);

  const realSeasons = useMemo(
    () => seasons.filter((s) => s.season >= 1 && s.episode_count >= 1),
    [seasons]
  );

  const isLikelySeries =
    (detail?.subject_type ?? initialItem.subject_type) === 2 || realSeasons.length > 0;

  const [season, setSeason] = useState(
    initialItem.subject_type === 2 ? Math.max(1, initialSeason) : 0
  );
  const [episode, setEpisode] = useState(
    initialItem.subject_type === 2 ? Math.max(1, initialEpisode) : 0
  );

  const [streamsPayload, setStreamsPayload] = useState<MediaStreamsResponse | null>(null);
  const [captionsPayload, setCaptionsPayload] = useState<MediaCaptionsResponse | null>(null);
  const [selectedStreamUrl, setSelectedStreamUrl] = useState<string>('');
  const [selectedCaptionUrl, setSelectedCaptionUrl] = useState<string>('off');

  const [loadingMeta, setLoadingMeta] = useState(true);
  const [loadingStreams, setLoadingStreams] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [videoPlaybackError, setVideoPlaybackError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Custom cinema player state
  const [isPlaying, setIsPlaying] = useState(false);
  const [videoLoading, setVideoLoading] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [audioBoost, setAudioBoost] = useState<number>(() =>
    typeof window !== 'undefined' ? readSavedAudioBoost() : 1.5
  );
  const [isMuted, setIsMuted] = useState(false);
  const [corsDisabledUrls, setCorsDisabledUrls] = useState<Set<string>>(() => new Set());
  const [watermarkDownloadAvailable, setWatermarkDownloadAvailable] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(prefs.defaultPlaybackSpeed);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const autoPlayNext = prefs.autoPlayNext;
  const setAutoPlayNext = useCallback(
    (value: boolean) => updatePref('autoPlayNext', value),
    [updatePref]
  );
  const ambientGlow = prefs.ambientGlow;
  const toggleAmbientGlow = useCallback(
    () => updatePref('ambientGlow', !prefs.ambientGlow),
    [prefs.ambientGlow, updatePref]
  );
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);
  const [resumedBanner, setResumedBanner] = useState<number | null>(null);
  const [ambientUsesVideo, setAmbientUsesVideo] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ambientCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const connectedVideoElRef = useRef<HTMLVideoElement | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastSavedAtRef = useRef<number>(0);
  const resumedForKeyRef = useRef<string>('');
  const markedCompleteForKeyRef = useRef<string>('');
  const autoPlayedUrlRef = useRef<string>('');

  const effectiveSeason = isLikelySeries ? Math.max(1, season) : 0;
  const effectiveEpisode = isLikelySeries ? Math.max(1, episode) : 0;

  useEffect(() => {
    setActiveSubjectId(initialItem.subject_id);
    setActiveDetailPath(initialItem.detail_path || initialItem.subject_id);
    setSeason(initialItem.subject_type === 2 ? Math.max(1, initialSeason) : 0);
    setEpisode(initialItem.subject_type === 2 ? Math.max(1, initialEpisode) : 0);
    setNextCountdown(null);
    setResumedBanner(null);
    resumedForKeyRef.current = '';
    markedCompleteForKeyRef.current = '';
    autoPlayedUrlRef.current = '';
  }, [initialItem.subject_id, initialItem.detail_path, initialItem.subject_type, initialSeason, initialEpisode]);

  useEffect(() => {
    const controller = new AbortController();
    getCatalogStatus(controller.signal)
      .then((status) => setWatermarkDownloadAvailable(Boolean(status.watermarkDownloadAvailable)))
      .catch(() => setWatermarkDownloadAvailable(false));
    return () => controller.abort();
  }, []);

  const copyText = useCallback(async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      setCopiedKey(null);
    }
  }, []);

  const persistProgressNow = useCallback(
    (overridePos?: number, overrideDur?: number) => {
      if (!user) return;
      const el = videoRef.current;
      const pos = overridePos ?? el?.currentTime ?? 0;
      const dur = overrideDur ?? el?.duration ?? 0;
      if (!Number.isFinite(pos) || pos < 5) return;
      lastSavedAtRef.current = Date.now();
      void recordProgress({
        subjectId: activeSubjectId,
        title: detail?.title || initialItem.title,
        subjectType: isLikelySeries ? 2 : 1,
        season: effectiveSeason,
        episode: effectiveEpisode,
        positionSec: pos,
        durationSec: Number.isFinite(dur) ? dur : 0,
        cover: detail?.cover || initialItem.cover,
        detailPath:
          (detail?.subject_id === activeSubjectId ? detail?.detail_path : null) ||
          initialItem.detail_path,
        year: detail?.release_date ? detail.release_date.slice(0, 4) : initialItem.year,
        imdbRating: detail?.imdb_rating || initialItem.imdb_rating,
      });
    },
    [
      user,
      recordProgress,
      activeSubjectId,
      detail,
      initialItem,
      isLikelySeries,
      effectiveSeason,
      effectiveEpisode,
    ]
  );

  // Load detail & episodes
  useEffect(() => {
    const controller = new AbortController();
    setLoadingMeta(true);
    setMetaError(null);
    setDetail(null);
    setSeasons([]);

    const detailReq = isOriginalCatalog
      ? getOriginalDetail(activeDetailPath, controller.signal)
      : getCatalogDetail(activeSubjectId, controller.signal);

    const seasonsReq = isOriginalCatalog
      ? getOriginalSeasons(activeDetailPath, controller.signal).catch(
          (): MediaEpisodesResponse => ({ subject_id: activeDetailPath, seasons: [] })
        )
      : getCatalogEpisodes(activeSubjectId, controller.signal).catch(
          (): MediaEpisodesResponse => ({ subject_id: activeSubjectId, seasons: [] })
        );

    Promise.all([detailReq, seasonsReq])
      .then(([detailData, epData]) => {
        setDetail(detailData);
        const validSeasons = (epData.seasons || []).filter((s) => s.season >= 1 && s.episode_count >= 1);
        setSeasons(validSeasons);
        if (detailData.subject_type === 2 || validSeasons.length > 0) {
          const firstSeason = validSeasons[0]?.season ?? 1;
          setSeason((prev) => (prev > 0 ? prev : firstSeason));
          setEpisode((prev) => (prev > 0 ? prev : 1));
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setMetaError(err instanceof Error ? err.message : 'Unable to load title details.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingMeta(false);
      });

    return () => controller.abort();
  }, [activeSubjectId, activeDetailPath, isOriginalCatalog]);

  // Resolve streams (and non-blocking captions for original catalog)
  useEffect(() => {
    const controller = new AbortController();
    const detailPath = activeDetailPath || initialItem.detail_path || '';

    setLoadingStreams(true);
    setStreamError(null);
    setVideoPlaybackError(null);
    setSelectedStreamUrl('');
    setStreamsPayload(null);
    setCaptionsPayload(null);
    setSelectedCaptionUrl('off');
    setNextCountdown(null);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setIsPlaying(false);

    const streamPromise = isOriginalCatalog
      ? getOriginalStreams(
          detailPath,
          isLikelySeries,
          Math.max(1, effectiveSeason),
          Math.max(1, effectiveEpisode),
          controller.signal
        )
      : getCatalogStreams(
          activeSubjectId,
          effectiveSeason,
          effectiveEpisode,
          detailPath,
          controller.signal
        );

    streamPromise
      .then((streamData) => {
        if (controller.signal.aborted) return;
        setStreamsPayload(streamData);

        const playable = streamData.streams.filter((s) => !s.is_stub && isSafeHttpsUrl(s.url));
        let preferred: MediaStream | null = null;
        if (prefs.defaultQuality !== 'auto') {
          const targetNum = Number(prefs.defaultQuality);
          preferred = playable.find((s) => s.quality_value === targetNum) || null;
        }
        if (!preferred && isOriginalCatalog) {
          // Prefer 720p on Auto so playback starts quickly on upstream bandwidth limits
          const sortedAsc = [...playable].sort((a, b) => a.quality_value - b.quality_value);
          preferred =
            playable.find((s) => s.quality_value === 720) ||
            [...sortedAsc].reverse().find((s) => s.quality_value > 0 && s.quality_value < 720) ||
            sortedAsc.find((s) => s.quality_value > 720 && s.quality_value <= 1080) ||
            playable[0] ||
            null;
        }
        if (!preferred) {
          preferred = playable[0] || null;
        }
        setSelectedStreamUrl(preferred ? preferred.url : '');
        setLoadingStreams(false);

        // Fetch captions after stream resolves so playback is never blocked
        const capPromise = isOriginalCatalog
          ? getOriginalCaptions(
              detailPath,
              isLikelySeries,
              effectiveSeason,
              effectiveEpisode,
              controller.signal
            )
          : getCatalogCaptions(
              activeSubjectId,
              effectiveSeason,
              effectiveEpisode,
              undefined,
              controller.signal
            );

        capPromise
          .then((capData) => {
            if (controller.signal.aborted) return;
            setCaptionsPayload(capData);
            if (prefs.defaultSubtitleLang === 'off') {
              setSelectedCaptionUrl('off');
            } else {
              const targetLang = prefs.defaultSubtitleLang.toLowerCase();
              const matchedCap =
                capData.captions.find((c) => c.code.toLowerCase().startsWith(targetLang)) ||
                (isOriginalCatalog
                  ? capData.captions.find(
                      (c) =>
                        c.code.toLowerCase() === 'en' ||
                        c.language.toLowerCase() === 'english'
                    )
                  : undefined);
              setSelectedCaptionUrl(matchedCap ? matchedCap.url : 'off');
            }
          })
          .catch(() => {
            // Optional captions — ignore failure and play without subtitles
          });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setStreamError(err instanceof Error ? err.message : 'Unable to resolve streams.');
        setLoadingStreams(false);
      });

    return () => controller.abort();
  }, [
    activeSubjectId,
    activeDetailPath,
    isOriginalCatalog,
    isLikelySeries,
    effectiveSeason,
    effectiveEpisode,
    initialItem.detail_path,
    prefs.defaultQuality,
    prefs.defaultSubtitleLang,
  ]);

  // Save progress on unmount
  useEffect(() => {
    return () => {
      persistProgressNow();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const streams: MediaStream[] = streamsPayload?.streams ?? [];
  const captions: MediaCaption[] = captionsPayload?.captions ?? [];

  const activeStream = useMemo(
    () => streams.find((s) => s.url === selectedStreamUrl) || null,
    [streams, selectedStreamUrl]
  );

  const safeVideoUrl = activeStream ? isSafeHttpsUrl(activeStream.url) : null;
  const isHlsStream = Boolean(
    safeVideoUrl &&
      (/\.m3u8(\?|$)/i.test(safeVideoUrl) || activeStream?.format?.toUpperCase() === 'HLS')
  );
  const subtitleTrackUrl = useMemo(() => {
    if (selectedCaptionUrl === 'off') return null;
    return isSafeHttpsUrl(selectedCaptionUrl);
  }, [selectedCaptionUrl]);

  useEffect(() => {
    setVideoLoading(Boolean(safeVideoUrl));
  }, [safeVideoUrl]);

  // Attach hls.js lazily only when playing an HLS (.m3u8) manifest
  useEffect(() => {
    if (!isHlsStream || !safeVideoUrl) return;
    const videoEl = videoRef.current;
    if (!videoEl) return;

    let destroyed = false;
    let hlsInstance: { destroy: () => void } | null = null;

    void import('hls.js')
      .then(({ default: Hls }) => {
        if (destroyed) return;
        if (Hls.isSupported()) {
          const hls = new Hls({
            startLevel: -1,
            enableWorker: true,
            maxBufferLength: 30,
          });
          hlsInstance = hls;
          hls.loadSource(safeVideoUrl);
          hls.attachMedia(videoEl);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (autoPlayedUrlRef.current !== safeVideoUrl) {
              autoPlayedUrlRef.current = safeVideoUrl;
              void videoEl.play().catch(() => {});
            }
          });
          hls.on(Hls.Events.ERROR, (_evt, data) => {
            if (!data.fatal) return;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              hls.startLoad();
            } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
            } else {
              setVideoPlaybackError('This HLS stream could not be played.');
              hls.destroy();
            }
          });
        } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
          videoEl.src = safeVideoUrl;
        } else {
          setVideoPlaybackError('HLS playback is not supported in this browser.');
        }
      })
      .catch(() => {
        if (!destroyed) setVideoPlaybackError('Failed to load HLS playback engine.');
      });

    return () => {
      destroyed = true;
      if (hlsInstance) hlsInstance.destroy();
    };
  }, [isHlsStream, safeVideoUrl]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const tracks = videoEl.textTracks;
    for (let i = 0; i < tracks.length; i += 1) {
      tracks[i].mode = subtitleTrackUrl ? 'showing' : 'disabled';
    }
  }, [subtitleTrackUrl, safeVideoUrl]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
  }, [playbackRate, safeVideoUrl]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const currentSeasonObj = useMemo(
    () => realSeasons.find((s) => s.season === effectiveSeason) || realSeasons[0] || null,
    [realSeasons, effectiveSeason]
  );

  const nextEpisodeTarget = useMemo(() => {
    if (!isLikelySeries || realSeasons.length === 0) return null;
    const maxEp = currentSeasonObj?.episode_count ?? effectiveEpisode;
    if (effectiveEpisode < maxEp) {
      return { season: effectiveSeason, episode: effectiveEpisode + 1 };
    }
    const idx = realSeasons.findIndex((s) => s.season === effectiveSeason);
    if (idx >= 0 && idx < realSeasons.length - 1) {
      return { season: realSeasons[idx + 1].season, episode: 1 };
    }
    return null;
  }, [isLikelySeries, realSeasons, currentSeasonObj, effectiveSeason, effectiveEpisode]);

  const hasPrevEpisode = useMemo(() => {
    if (!isLikelySeries || realSeasons.length === 0) return false;
    return !(effectiveSeason === realSeasons[0]?.season && effectiveEpisode <= 1);
  }, [isLikelySeries, realSeasons, effectiveSeason, effectiveEpisode]);

  const goPrevEpisode = useCallback(() => {
    persistProgressNow();
    setNextCountdown(null);
    if (effectiveEpisode > 1) {
      setEpisode(effectiveEpisode - 1);
    } else if (realSeasons.length > 0) {
      const idx = realSeasons.findIndex((s) => s.season === effectiveSeason);
      if (idx > 0) {
        const prevSeason = realSeasons[idx - 1];
        setSeason(prevSeason.season);
        setEpisode(prevSeason.episode_count);
      }
    }
  }, [persistProgressNow, effectiveEpisode, effectiveSeason, realSeasons]);

  const goNextEpisode = useCallback(() => {
    if (!nextEpisodeTarget) return;
    persistProgressNow();
    setNextCountdown(null);
    setSeason(nextEpisodeTarget.season);
    setEpisode(nextEpisodeTarget.episode);
  }, [nextEpisodeTarget, persistProgressNow]);

  useEffect(() => {
    if (nextCountdown === null) return;
    if (nextCountdown <= 0) {
      goNextEpisode();
      return;
    }
    const t = window.setTimeout(() => setNextCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [nextCountdown, goNextEpisode]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (isPlaying) {
      hideTimerRef.current = window.setTimeout(() => setControlsVisible(false), 3000);
    }
  }, [isPlaying]);

  useEffect(() => {
    if (!isPlaying) {
      setControlsVisible(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    } else {
      revealControls();
    }
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [isPlaying, revealControls]);

  const useCorsForVideo = Boolean(safeVideoUrl && !corsDisabledUrls.has(safeVideoUrl));

  const syncAudioGain = useCallback(
    (el: HTMLVideoElement | null, nextVolume: number, nextBoost: number, nextMuted: boolean) => {
      if (!el) return;
      const gainNode = gainNodeRef.current;
      const isConnected = connectedVideoElRef.current === el && Boolean(gainNode);
      if (isConnected && gainNode && audioCtxRef.current?.state === 'running') {
        el.volume = 1;
        el.muted = nextMuted;
        const target = nextMuted ? 0 : nextVolume * nextBoost;
        gainNode.gain.setTargetAtTime(target, audioCtxRef.current.currentTime, 0.02);
      } else {
        el.volume = Math.max(0, Math.min(1, nextVolume));
        el.muted = nextMuted;
      }
    },
    []
  );

  const ensureAudioBoostGraph = useCallback(
    async (
      nextVolume = volume,
      nextBoost = audioBoost,
      nextMuted = isMuted,
      allowCreate = false
    ) => {
      const el = videoRef.current;
      if (!el || !useCorsForVideo) {
        syncAudioGain(el, nextVolume, nextBoost, nextMuted);
        return;
      }
      if (!allowCreate && nextBoost <= 1 && !audioCtxRef.current) {
        syncAudioGain(el, nextVolume, nextBoost, nextMuted);
        return;
      }
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;

        let ctx = audioCtxRef.current;
        if (!ctx || ctx.state === 'closed') {
          ctx = new AudioCtx();
          const compressor = ctx.createDynamicsCompressor();
          compressor.threshold.value = -18;
          compressor.knee.value = 24;
          compressor.ratio.value = 6;
          compressor.attack.value = 0.005;
          compressor.release.value = 0.15;

          const gain = ctx.createGain();
          compressor.connect(gain);
          gain.connect(ctx.destination);

          audioCtxRef.current = ctx;
          compressorRef.current = compressor;
          gainNodeRef.current = gain;
        }

        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        // Only attach MediaElementSource when AudioContext is genuinely running so browsers never mute the video
        if (ctx.state !== 'running' || !compressorRef.current || !gainNodeRef.current) {
          syncAudioGain(el, nextVolume, nextBoost, nextMuted);
          return;
        }

        if (connectedVideoElRef.current !== el) {
          try {
            sourceNodeRef.current?.disconnect();
          } catch {
            // Ignore disconnect errors
          }
          const source = ctx.createMediaElementSource(el);
          source.connect(compressorRef.current);
          sourceNodeRef.current = source;
          connectedVideoElRef.current = el;
        }

        syncAudioGain(el, nextVolume, nextBoost, nextMuted);
      } catch {
        syncAudioGain(el, nextVolume, nextBoost, nextMuted);
      }
    },
    [audioBoost, isMuted, syncAudioGain, useCorsForVideo, volume]
  );

  // Sync live volume/boost/mute updates
  useEffect(() => {
    try {
      window.localStorage.setItem(AUDIO_BOOST_STORAGE_KEY, String(audioBoost));
    } catch {
      // Ignore storage errors
    }
    syncAudioGain(videoRef.current, volume, audioBoost, isMuted);
  }, [volume, audioBoost, isMuted, syncAudioGain]);

  // Unlock & attach Web Audio boost on first user interaction whenever boost > 100%
  useEffect(() => {
    if (!safeVideoUrl || !useCorsForVideo || audioBoost <= 1) return;
    const onGesture = () => {
      void ensureAudioBoostGraph(volume, audioBoost, isMuted, true);
    };
    window.addEventListener('pointerdown', onGesture, { passive: true });
    window.addEventListener('keydown', onGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
  }, [safeVideoUrl, useCorsForVideo, audioBoost, volume, isMuted, ensureAudioBoostGraph]);

  // Close AudioContext cleanly on unmount
  useEffect(() => {
    return () => {
      try {
        sourceNodeRef.current?.disconnect();
      } catch {
        // Ignore
      }
      connectedVideoElRef.current = null;
      sourceNodeRef.current = null;
      compressorRef.current = null;
      gainNodeRef.current = null;
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx && ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    };
  }, []);

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (audioBoost > 1) {
      void ensureAudioBoostGraph(volume, audioBoost, isMuted, true);
    }
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [audioBoost, ensureAudioBoostGraph, isMuted, volume]);

  const seekBy = useCallback(
    (delta: number) => {
      const el = videoRef.current;
      if (!el || !Number.isFinite(el.duration)) return;
      el.currentTime = Math.max(0, Math.min(el.duration, el.currentTime + delta));
      revealControls();
    },
    [revealControls]
  );

  const toggleMute = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    const nextMuted = !isMuted;
    el.muted = nextMuted;
    setIsMuted(nextMuted);
    syncAudioGain(el, volume, audioBoost, nextMuted);
  }, [audioBoost, isMuted, syncAudioGain, volume]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await stageRef.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  }, []);

  const togglePip = useCallback(async () => {
    const el = videoRef.current;
    if (!el || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await el.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP errors
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekBy(10);
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, seekBy, toggleMute, toggleFullscreen]);

  const episodeNumbers = useMemo(() => {
    const count = currentSeasonObj?.episode_count ?? 0;
    return Array.from({ length: Math.min(count, 200) }, (_, idx) => idx + 1);
  }, [currentSeasonObj]);

  const displayTitle = detail?.title || initialItem.title;
  const displayCover = isSafeHttpsUrl(detail?.cover || initialItem.cover);
  const displayYear = detail?.release_date ? detail.release_date.slice(0, 4) : initialItem.year;
  const displayRating = detail?.imdb_rating || initialItem.imdb_rating;
  const displayDuration = formatDuration(detail?.duration ?? initialItem.duration);
  const displayGenre = detail?.genre || initialItem.genre;
  const displayCountry = detail?.country || initialItem.country;
  const displayVjName = detail?.vj_name || initialItem.vj_name || null;
  const isSaved = watchlistIds.has(activeSubjectId);

  useEffect(() => {
    if (!activeSubjectId || (!detail && loadingMeta)) return;
    recordHistoryItem({
      subjectId: activeSubjectId,
      title: displayTitle,
      type: isLikelySeries ? 'Series' : 'Movie',
      subjectType: isLikelySeries ? 2 : 1,
      season: effectiveSeason,
      episode: effectiveEpisode,
      cover: displayCover,
      detailPath:
        (detail?.subject_id === activeSubjectId ? detail?.detail_path : null) ||
        initialItem.detail_path,
      year: displayYear,
      imdbRating: displayRating,
      completed: false,
    });
  }, [
    activeSubjectId,
    detail,
    loadingMeta,
    isLikelySeries,
    displayTitle,
    effectiveSeason,
    effectiveEpisode,
    displayCover,
    initialItem.detail_path,
    displayYear,
    displayRating,
    recordHistoryItem,
  ]);

  const metaParts: string[] = [
    isLikelySeries ? `Series · S${effectiveSeason} E${effectiveEpisode}` : 'Movie',
  ];
  if (displayVjName) metaParts.push(`VJ ${displayVjName}`);
  if (displayYear) metaParts.push(displayYear);
  if (displayDuration) metaParts.push(displayDuration);
  if (displayRating && displayRating !== '0') metaParts.push(`IMDb ${displayRating}`);
  if (displayCountry) metaParts.push(displayCountry);

  const progressPct = duration > 0 ? (currentTime / duration) * 100 : 0;
  const bufferedPct = duration > 0 ? (bufferedEnd / duration) * 100 : 0;

  // Sample a single frame from the active video into the ambient glow canvas
  const drawAmbientFrame = useCallback((blend = false) => {
    const canvas = ambientCanvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return false;
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return false;
    try {
      ctx.globalAlpha = blend ? 0.22 : 1;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
      setAmbientUsesVideo(true);
      return true;
    } catch {
      setAmbientUsesVideo(false);
      return false;
    }
  }, []);

  useEffect(() => {
    setAmbientUsesVideo(false);
  }, [safeVideoUrl]);

  useEffect(() => {
    if (!ambientGlow || isFullscreen || videoPlaybackError || !safeVideoUrl) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!isPlaying || prefersReducedMotion) {
      drawAmbientFrame(false);
      return;
    }

    let rafId = 0;
    let lastDrawAt = 0;
    let active = true;

    const tick = (now: number) => {
      if (!active) return;
      if (now - lastDrawAt >= 160) {
        lastDrawAt = now;
        drawAmbientFrame(true);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    drawAmbientFrame(true);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
    };
  }, [ambientGlow, isPlaying, isFullscreen, videoPlaybackError, safeVideoUrl, drawAmbientFrame]);

  return (
    <div className="w-full overflow-x-clip pb-16 pt-4">
      <div className="relative z-10 mb-3 flex w-full flex-wrap items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={() => {
            persistProgressNow();
            onBack();
          }}
          className="inline-flex items-center gap-2 text-sm font-medium text-zinc-400 transition-colors hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              void toggleWatchlist({
                subject_id: activeSubjectId,
                title: displayTitle,
                type: 'Series',
                subject_type: 2,
                release_date: detail?.release_date ?? initialItem.release_date,
                year: displayYear,
                imdb_rating: displayRating,
                genre: displayGenre,
                country: displayCountry,
                cover: displayCover,
                detail_path:
                  (detail?.subject_id === activeSubjectId ? detail?.detail_path : null) ||
                  initialItem.detail_path,
                language: detail?.language ?? initialItem.language,
                duration: detail?.duration ?? initialItem.duration,
              })
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              isSaved
                ? 'border-amber-500/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                : 'border-white/[0.08] bg-[#0D0F14] text-zinc-200 hover:border-white/20 hover:text-white'
            }`}
          >
            {isSaved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
            {isSaved ? 'In My List' : user ? 'Add to My List' : 'Sign in to Save'}
          </button>

          <button
            type="button"
            onClick={toggleAmbientGlow}
            aria-pressed={ambientGlow}
            title={ambientGlow ? 'Turn off ambient glow' : 'Turn on ambient glow'}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              ambientGlow
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                : 'border-white/[0.08] bg-[#0D0F14] text-zinc-400 hover:border-white/20 hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Ambient</span>
          </button>
        </div>
      </div>

      {/* Full-Width Edge-to-Edge Cinema Video Stage with Dynamic Ambient Glow */}
      <div className="relative w-full">
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 -inset-y-6 z-0 overflow-visible transition-opacity duration-700 ${
            ambientGlow && !isFullscreen ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {displayCover && (
            <img
              src={displayCover}
              alt=""
              className={`absolute inset-0 h-full w-full scale-105 object-cover blur-[64px] saturate-[1.8] brightness-110 transition-opacity duration-700 sm:blur-[88px] ${
                ambientUsesVideo && !videoPlaybackError ? 'opacity-0' : 'opacity-45'
              }`}
            />
          )}
          <canvas
            ref={ambientCanvasRef}
            width={48}
            height={27}
            className={`h-full w-full scale-105 blur-[56px] saturate-[1.85] brightness-125 transition-opacity duration-700 sm:blur-[84px] ${
              ambientUsesVideo && !videoPlaybackError ? 'opacity-60' : 'opacity-0'
            }`}
          />
          {!displayCover && !ambientUsesVideo && (
            <div className="absolute inset-4 bg-amber-500/20 blur-[80px]" />
          )}
        </div>

        <div
          ref={stageRef}
          onMouseMove={revealControls}
          onMouseLeave={() => isPlaying && setControlsVisible(false)}
          className="group relative z-10 w-full overflow-hidden bg-black"
        >
          <div
            className={`relative w-full bg-black ${
              isFullscreen ? 'h-screen' : 'aspect-video max-h-[82vh]'
            }`}
          >
            {loadingStreams ? (
              <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#060709] text-zinc-400">
                <Loader2 className="h-7 w-7 animate-spin text-amber-400" />
                <p className="text-sm">Loading streams...</p>
              </div>
            ) : streamError ? (
              <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#060709] px-6 text-center">
                <AlertTriangle className="h-7 w-7 text-amber-400" />
                <p className="max-w-md text-sm text-zinc-200">{streamError}</p>
              </div>
            ) : !safeVideoUrl ? (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#060709] px-6 text-center">
                {displayCover && (
                  <img
                    src={displayCover}
                    alt={displayTitle}
                    referrerPolicy="no-referrer"
                    className="mb-2 h-28 w-20 rounded-md object-cover opacity-80 ring-1 ring-white/15"
                  />
                )}
                <p className="text-sm font-medium text-zinc-200">
                  {streamsPayload?.requiresApiKey
                    ? 'Preview mode — API key needed for playback'
                    : 'No stream available for this title.'}
                </p>
                <p className="max-w-md text-xs text-zinc-500">
                  {streamsPayload?.message ||
                    'Add YOCINEMA_API_KEY in server secrets to stream full movies and episodes.'}
                </p>
              </div>
            ) : (
              <>
                <video
                  key={`${safeVideoUrl}:${useCorsForVideo ? 'cors' : 'nocors'}`}
                  ref={videoRef}
                  src={isHlsStream ? undefined : safeVideoUrl}
                  crossOrigin={useCorsForVideo ? 'anonymous' : undefined}
                  poster={displayCover ?? undefined}
                  playsInline
                  autoPlay
                  preload="auto"
                  onClick={togglePlay}
                  onDoubleClick={() => void toggleFullscreen()}
                  onPlay={() => {
                    setIsPlaying(true);
                    setNextCountdown(null);
                    if (audioCtxRef.current?.state === 'running' && audioBoost > 1) {
                      void ensureAudioBoostGraph(volume, audioBoost, isMuted, false);
                    }
                  }}
                  onPlaying={() => {
                    setVideoLoading(false);
                    setIsPlaying(true);
                  }}
                  onPause={() => {
                    setIsPlaying(false);
                    persistProgressNow();
                  }}
                  onLoadStart={() => {
                    setVideoLoading(true);
                  }}
                  onWaiting={() => {
                    setVideoLoading(true);
                  }}
                  onSeeking={() => {
                    setVideoLoading(true);
                  }}
                  onLoadedMetadata={(e) => {
                    const el = e.currentTarget;
                    setDuration(Number.isFinite(el.duration) ? el.duration : 0);
                    syncAudioGain(el, volume, audioBoost, isMuted);
                    el.playbackRate = playbackRate;

                    const key = `${activeSubjectId}:${effectiveSeason}:${effectiveEpisode}`;
                    if (resumedForKeyRef.current !== key) {
                      resumedForKeyRef.current = key;
                      const saved = getProgressFor(activeSubjectId);
                      if (
                        saved &&
                        !saved.completed &&
                        saved.season === effectiveSeason &&
                        saved.episode === effectiveEpisode &&
                        saved.positionSec > 10 &&
                        (!Number.isFinite(el.duration) || saved.positionSec < el.duration * 0.95)
                      ) {
                        el.currentTime = saved.positionSec;
                        setCurrentTime(saved.positionSec);
                        setResumedBanner(saved.positionSec);
                        window.setTimeout(() => setResumedBanner(null), 6500);
                      }
                    }

                    if (autoPlayedUrlRef.current !== safeVideoUrl) {
                      autoPlayedUrlRef.current = safeVideoUrl;
                      void el.play().catch(() => {
                        // Browser blocked unmuted autoplay; user can click play manually
                      });
                    }
                  }}
                  onCanPlay={(e) => {
                    setVideoLoading(false);
                    if (autoPlayedUrlRef.current !== safeVideoUrl) {
                      autoPlayedUrlRef.current = safeVideoUrl;
                      void e.currentTarget.play().catch(() => {});
                    }
                  }}
                  onLoadedData={() => {
                    if (ambientGlow) drawAmbientFrame(false);
                  }}
                  onSeeked={() => {
                    setVideoLoading(false);
                    if (ambientGlow) drawAmbientFrame(false);
                  }}
                  onTimeUpdate={(e) => {
                    const el = e.currentTarget;
                    setCurrentTime(el.currentTime);
                    if (el.buffered.length > 0) {
                      setBufferedEnd(el.buffered.end(el.buffered.length - 1));
                    }
                    if (Date.now() - lastSavedAtRef.current > 15000) {
                      persistProgressNow(el.currentTime, el.duration);
                    }
                    if (Number.isFinite(el.duration) && el.duration > 0 && el.currentTime / el.duration >= 0.9) {
                      const completeKey = `${activeSubjectId}:${effectiveSeason}:${effectiveEpisode}`;
                      if (markedCompleteForKeyRef.current !== completeKey) {
                        markedCompleteForKeyRef.current = completeKey;
                        if (isLikelySeries) {
                          markEpisodeWatched(activeSubjectId, effectiveSeason, effectiveEpisode);
                        }
                        recordHistoryItem({
                          subjectId: activeSubjectId,
                          title: displayTitle,
                          type: isLikelySeries ? 'Series' : 'Movie',
                          subjectType: isLikelySeries ? 2 : 1,
                          season: effectiveSeason,
                          episode: effectiveEpisode,
                          cover: displayCover,
                          detailPath:
                            (detail?.subject_id === activeSubjectId ? detail?.detail_path : null) ||
                            initialItem.detail_path,
                          year: displayYear,
                          imdbRating: displayRating,
                          completed: true,
                        });
                      }
                    }
                  }}
                  onEnded={() => {
                    setIsPlaying(false);
                    persistProgressNow(duration, duration);
                    markedCompleteForKeyRef.current = `${activeSubjectId}:${effectiveSeason}:${effectiveEpisode}`;
                    if (isLikelySeries) {
                      markEpisodeWatched(activeSubjectId, effectiveSeason, effectiveEpisode);
                    }
                    recordHistoryItem({
                      subjectId: activeSubjectId,
                      title: displayTitle,
                      type: isLikelySeries ? 'Series' : 'Movie',
                      subjectType: isLikelySeries ? 2 : 1,
                      season: effectiveSeason,
                      episode: effectiveEpisode,
                      cover: displayCover,
                      detailPath:
                        (detail?.subject_id === activeSubjectId ? detail?.detail_path : null) ||
                        initialItem.detail_path,
                      year: displayYear,
                      imdbRating: displayRating,
                      completed: true,
                    });
                    if (autoPlayNext && nextEpisodeTarget) {
                      setNextCountdown(8);
                    }
                  }}
                  onError={() => {
                    if (useCorsForVideo && safeVideoUrl) {
                      setCorsDisabledUrls((prev) => {
                        const next = new Set(prev);
                        next.add(safeVideoUrl);
                        return next;
                      });
                      setVideoPlaybackError(null);
                      return;
                    }
                    setVideoLoading(false);
                    setVideoPlaybackError('Unable to play this media stream.');
                  }}
                  className={`h-full w-full cursor-pointer bg-black ${
                    isFullscreen ? 'object-contain' : 'object-cover'
                  }`}
                >
                  {subtitleTrackUrl && (
                    <track
                      key={subtitleTrackUrl}
                      kind="subtitles"
                      src={subtitleTrackUrl}
                      label={captions.find((c) => c.url === selectedCaptionUrl)?.language || 'Subtitles'}
                      srcLang={captions.find((c) => c.url === selectedCaptionUrl)?.code || 'en'}
                      default
                    />
                  )}
                </video>

                {/* Embedded MovieStream logo bug (top-right, visible in fullscreen too) */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-3 z-20 select-none rounded-md bg-white/90 px-2 py-1 shadow-lg ring-1 ring-black/10 backdrop-blur-sm sm:right-4 sm:top-4 sm:px-2.5"
                >
                  <img
                    src="/assets/aistudio/MovieStream_Watch_Stream_Enjoy_Logo_cadd16dd.png"
                    alt="MovieStream"
                    className="h-5 w-auto object-contain sm:h-6 md:h-7"
                  />
                </div>

                {videoPlaybackError && (
                  <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#060709]/95 px-6 text-center backdrop-blur-sm">
                    <div className="max-w-lg space-y-3">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
                        <AlertTriangle className="h-6 w-6" />
                      </div>
                      <h3 className="font-display text-lg font-semibold text-white">Playback Error</h3>
                      <p className="text-sm leading-relaxed text-zinc-300">{videoPlaybackError}</p>
                    </div>
                  </div>
                )}

                {videoLoading && !videoPlaybackError && (
                  <div
                    aria-label="Loading video"
                    className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/30"
                  >
                    <Loader2 className="h-10 w-10 animate-spin text-amber-400" />
                  </div>
                )}

                {!isPlaying && !videoLoading && nextCountdown === null && !videoPlaybackError && (
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label="Play video"
                    className="absolute inset-0 flex items-center justify-center bg-black/20 transition-opacity hover:bg-black/30"
                  >
                    <span className="flex h-16 w-16 items-center justify-center rounded-full bg-amber-500/95 text-[#060709] shadow-2xl shadow-amber-500/25 transition-transform hover:scale-105 hover:bg-amber-400">
                      <Play className="ml-1 h-7 w-7 fill-current" />
                    </span>
                  </button>
                )}

                {resumedBanner !== null && (
                  <div className="absolute left-4 top-4 z-20 flex items-center gap-3 rounded-lg border border-white/10 bg-[#060709]/80 px-3.5 py-2 text-xs text-zinc-100 backdrop-blur-md">
                    <span>Resumed at {formatClockTime(resumedBanner)}</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (videoRef.current) {
                          videoRef.current.currentTime = 0;
                          setCurrentTime(0);
                        }
                        setResumedBanner(null);
                      }}
                      className="font-medium text-amber-400 hover:text-amber-300"
                    >
                      Start over
                    </button>
                  </div>
                )}

                {nextCountdown !== null && nextEpisodeTarget && (
                  <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 px-6 backdrop-blur-sm">
                    <div className="max-w-sm space-y-4 rounded-xl border border-white/10 bg-[#0D0F14]/95 p-6 text-center shadow-2xl backdrop-blur-xl">
                      <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-zinc-400">
                        Up next in {nextCountdown}s
                      </p>
                      <h3 className="font-display text-lg font-semibold text-white">
                        Season {nextEpisodeTarget.season}, Episode {nextEpisodeTarget.episode}
                      </h3>
                      <div className="flex items-center justify-center gap-2.5">
                        <button
                          type="button"
                          onClick={goNextEpisode}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#060709] hover:bg-amber-400"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          Play Next Now
                        </button>
                        <button
                          type="button"
                          onClick={() => setNextCountdown(null)}
                          className="rounded-lg border border-white/15 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div
                  className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-4 pb-3 pt-10 transition-opacity duration-200 ${
                    controlsVisible || !isPlaying ? 'opacity-100' : 'pointer-events-none opacity-0'
                  }`}
                >
                  <div className="relative mb-2.5 flex h-4 cursor-pointer items-center">
                    <div className="h-1 w-full overflow-hidden rounded-full bg-white/20">
                      <div
                        className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/30"
                        style={{ width: `${bufferedPct}%` }}
                      />
                      <div
                        className="relative h-full rounded-full bg-amber-500"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={duration || 100}
                      step={0.5}
                      value={currentTime}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        if (videoRef.current) videoRef.current.currentTime = next;
                        setCurrentTime(next);
                      }}
                      aria-label="Seek timeline"
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-zinc-100">
                    <div className="flex items-center gap-2 sm:gap-3">
                      <button
                        type="button"
                        onClick={togglePlay}
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                        className="rounded p-1 hover:bg-white/10"
                      >
                        {isPlaying ? <Pause className="h-4.5 w-4.5" /> : <Play className="h-4.5 w-4.5 fill-current" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => seekBy(-10)}
                        aria-label="Back 10 seconds"
                        className="rounded p-1 text-zinc-300 hover:bg-white/10 hover:text-white"
                      >
                        <RotateCcw className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => seekBy(10)}
                        aria-label="Forward 10 seconds"
                        className="rounded p-1 text-zinc-300 hover:bg-white/10 hover:text-white"
                      >
                        <RotateCw className="h-4 w-4" />
                      </button>
                      {nextEpisodeTarget && (
                        <button
                          type="button"
                          onClick={goNextEpisode}
                          aria-label="Next episode"
                          className="rounded p-1 text-zinc-300 hover:bg-white/10 hover:text-white"
                        >
                          <SkipForward className="h-4 w-4" />
                        </button>
                      )}

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={toggleMute}
                          aria-label={isMuted ? 'Unmute' : 'Mute'}
                          className="rounded p-1 text-zinc-300 hover:bg-white/10 hover:text-white"
                        >
                          {isMuted || volume === 0 ? (
                            <VolumeX className="h-4 w-4" />
                          ) : (
                            <Volume2 className="h-4 w-4" />
                          )}
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={isMuted ? 0 : volume}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            const nextMuted = v === 0;
                            setVolume(v);
                            setIsMuted(nextMuted);
                            syncAudioGain(videoRef.current, v, audioBoost, nextMuted);
                            if (audioBoost > 1 && !nextMuted) {
                              void ensureAudioBoostGraph(v, audioBoost, nextMuted, true);
                            }
                          }}
                          aria-label="Volume"
                          className="hidden h-1 w-16 cursor-pointer accent-amber-500 sm:block"
                        />
                        {!isMuted && volume > 0 && (
                          <span
                            className={`hidden font-mono text-[10px] tabular-nums sm:inline ${
                              audioBoost > 1 ? 'text-amber-400' : 'text-zinc-400'
                            }`}
                          >
                            {Math.round(volume * audioBoost * 100)}%
                          </span>
                        )}
                      </div>

                      <span className="font-mono text-[11px] tabular-nums text-zinc-300">
                        {formatClockTime(currentTime)} / {formatClockTime(duration)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={playbackRate}
                        onChange={(e) => setPlaybackRate(Number(e.target.value))}
                        aria-label="Playback speed"
                        className="rounded bg-white/10 px-1.5 py-1 font-mono text-[11px] text-zinc-100 focus:outline-none"
                      >
                        {SPEEDS.map((sp) => (
                          <option key={sp} value={sp} className="bg-[#0D0F14]">
                            {sp}x
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void togglePip()}
                        aria-label="Picture in picture"
                        className="hidden rounded p-1 text-zinc-300 hover:bg-white/10 hover:text-white sm:inline-flex"
                      >
                        <PictureInPicture2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleFullscreen()}
                        aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                        className="rounded p-1 text-zinc-300 hover:bg-white/10 hover:text-white"
                      >
                        {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="relative z-10 w-full px-4 sm:px-6 lg:px-8">
      {/* Controls Bar */}
      <div className="relative z-10 mt-4 grid gap-3 rounded-xl bg-[#0D0F14]/90 p-4 backdrop-blur-md lg:grid-cols-[1fr_auto] lg:items-center">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-zinc-400">
            <span className="font-medium text-zinc-300">Quality</span>
            <select
              value={selectedStreamUrl}
              onChange={(e) => {
                setVideoPlaybackError(null);
                setSelectedStreamUrl(e.target.value);
              }}
              disabled={streams.length === 0}
              className="max-w-[270px] rounded-lg border border-white/[0.08] bg-[#141720] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-400/60 focus:outline-none disabled:opacity-50"
            >
              {streams.length === 0 ? (
                <option value="">No streams</option>
              ) : (
                streams.map((st, idx) => (
                  <option key={`${st.url}-${idx}`} value={st.url}>
                    {st.quality} · {st.format}
                    {st.size_mb > 0
                      ? st.size_mb >= 1024
                        ? ` · ${(st.size_mb / 1024).toFixed(1)} GB`
                        : ` · ${Math.round(st.size_mb)} MB`
                      : ''}
                  </option>
                ))
              )}
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-400">
            <Subtitles className="h-3.5 w-3.5 text-zinc-400" />
            <select
              value={selectedCaptionUrl}
              onChange={(e) => setSelectedCaptionUrl(e.target.value)}
              className="max-w-[180px] rounded-lg border border-white/[0.08] bg-[#141720] px-3 py-1.5 text-xs text-zinc-100 focus:border-amber-400/60 focus:outline-none"
            >
              <option value="off">Subtitles Off ({captions.length})</option>
              {captions.map((cap) => (
                <option key={cap.id + cap.url} value={cap.url}>
                  {cap.language}
                  {cap.code ? ` (${cap.code})` : ''}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-400">
            <Volume2 className={`h-3.5 w-3.5 ${audioBoost > 1 ? 'text-amber-400' : 'text-zinc-400'}`} />
            <span className="font-medium text-zinc-300">Sound</span>
            <select
              value={String(audioBoost)}
              onChange={(e) => {
                const nextBoost = Number(e.target.value);
                setAudioBoost(nextBoost);
                setIsMuted(false);
                void ensureAudioBoostGraph(volume, nextBoost, false, true);
              }}
              aria-label="Sound boost"
              className="rounded-lg border border-white/[0.08] bg-[#141720] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-400/60 focus:outline-none"
            >
              {AUDIO_BOOST_OPTIONS.map((opt) => (
                <option key={opt.value} value={String(opt.value)}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {isOriginalCatalog && detail && detail.dubs && detail.dubs.length > 0 && (
            <label className="flex items-center gap-2 text-xs text-zinc-400">
              <Volume2 className="h-3.5 w-3.5 text-zinc-400" />
              <select
                value={activeDetailPath}
                onChange={(e) => {
                  persistProgressNow();
                  setVideoPlaybackError(null);
                  setActiveDetailPath(e.target.value);
                }}
                aria-label="Audio track"
                className="max-w-[180px] rounded-lg border border-white/[0.08] bg-[#141720] px-3 py-1.5 text-xs text-zinc-100 focus:border-amber-400/60 focus:outline-none"
              >
                {!detail.dubs.some(
                  (d) => d.subject_id === (initialItem.detail_path || initialItem.subject_id)
                ) && (
                  <option value={initialItem.detail_path || initialItem.subject_id}>
                    Original Audio
                  </option>
                )}
                {detail.dubs.map((dub) => (
                  <option key={dub.subject_id} value={dub.subject_id}>
                    {dub.lang_name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {safeVideoUrl && (() => {
            const directDownloadUrl = isSafeHttpsUrl(activeStream?.download_url) || safeVideoUrl;
            const fileBase = isLikelySeries
              ? `${displayTitle}-S${String(effectiveSeason).padStart(2, '0')}E${String(effectiveEpisode).padStart(2, '0')}-MovieStream`
              : `${displayTitle}-MovieStream`;
            const downloadHref = watermarkDownloadAvailable
              ? `/api/catalog/download-watermarked?url=${encodeURIComponent(directDownloadUrl)}&title=${encodeURIComponent(fileBase)}`
              : directDownloadUrl;
            return (
              <a
                href={downloadHref}
                download
                title={
                  watermarkDownloadAvailable
                    ? 'Download video with MovieStream logo embedded'
                    : 'Download video'
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-[#060709] shadow-md shadow-amber-500/20 transition-colors hover:bg-amber-400"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </a>
            );
          })()}
          {safeVideoUrl && (
            <button
              type="button"
              onClick={() => copyText(safeVideoUrl, 'streamUrl')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#141720] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:text-white"
            >
              {copiedKey === 'streamUrl' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied Link
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Link
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Metadata & Episode Picker */}
      <div className={`relative z-10 mt-6 grid gap-8 ${realSeasons.length > 0 ? 'lg:grid-cols-[1fr_360px]' : ''}`}>
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            {displayTitle}
          </h1>
          <p className="mt-2 font-mono text-xs tabular-nums text-zinc-400">
            {metaParts.join(' · ')}
          </p>
          {displayGenre && <p className="mt-2 text-xs text-zinc-500">{displayGenre}</p>}
          {metaError && <p className="mt-4 text-sm text-amber-400">{metaError}</p>}
          {detail?.description && (
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-zinc-300">
              {detail.description}
            </p>
          )}
        </div>

        {realSeasons.length > 0 && (
          <aside className="rounded-xl bg-[#0D0F14]/90 p-4 backdrop-blur-md">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <h2 className="font-display text-sm font-semibold text-white">Episodes</h2>
                {getWatchedCountForSeries(activeSubjectId) > 0 && (
                  <span className="font-mono text-[10px] tabular-nums text-amber-400">
                    {getWatchedCountForSeries(activeSubjectId)} watched
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                  <input
                    type="checkbox"
                    checked={autoPlayNext}
                    onChange={(e) => setAutoPlayNext(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-amber-500"
                  />
                  Auto-next
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={goPrevEpisode}
                    disabled={!hasPrevEpisode}
                    className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-30"
                    aria-label="Previous episode"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={goNextEpisode}
                    disabled={!nextEpisodeTarget}
                    className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-30"
                    aria-label="Next episode"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
              <div className="flex flex-wrap gap-1.5">
                {realSeasons.map((s) => (
                  <button
                    key={s.season}
                    type="button"
                    onClick={() => {
                      persistProgressNow();
                      setSeason(s.season);
                      setEpisode(1);
                    }}
                    className={`rounded-md px-2.5 py-1 font-mono text-xs transition-colors ${
                      effectiveSeason === s.season
                        ? 'bg-amber-500 font-semibold text-[#060709]'
                        : 'bg-[#141720] text-zinc-400 hover:text-white'
                    }`}
                  >
                    S{s.season}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => toggleEpisodeWatched(activeSubjectId, effectiveSeason, effectiveEpisode)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  isEpisodeWatched(activeSubjectId, effectiveSeason, effectiveEpisode)
                    ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                    : 'bg-[#141720] text-zinc-400 hover:text-white'
                }`}
              >
                <CheckCircle2 className="h-3 w-3" />
                {isEpisodeWatched(activeSubjectId, effectiveSeason, effectiveEpisode)
                  ? `S${effectiveSeason}E${effectiveEpisode} Watched`
                  : 'Mark watched'}
              </button>
            </div>

            <div className="grid max-h-[300px] grid-cols-5 gap-1.5 overflow-y-auto pr-1">
              {episodeNumbers.map((epNum) => {
                const watched = isEpisodeWatched(activeSubjectId, effectiveSeason, epNum);
                const isActive = effectiveEpisode === epNum;
                const epMeta = currentSeasonObj?.episodes?.find((e) => e.episode === epNum);
                const epTitle = epMeta?.title ? ` · ${epMeta.title}` : '';
                return (
                  <button
                    key={epNum}
                    type="button"
                    onClick={() => {
                      persistProgressNow();
                      setEpisode(epNum);
                    }}
                    title={`Episode ${epNum}${epTitle}`}
                    aria-label={`Episode ${epNum}${epTitle}${watched ? ' (watched)' : ''}`}
                    className={`relative rounded-md py-2 font-mono text-xs tabular-nums transition-colors ${
                      isActive
                        ? 'bg-amber-500 font-semibold text-[#060709]'
                        : watched
                        ? 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/30 hover:bg-amber-500/25'
                        : 'bg-[#141720] text-zinc-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {epNum}
                    {watched && (
                      <Check
                        className={`absolute right-1 top-1 h-2.5 w-2.5 stroke-[3] ${
                          isActive ? 'text-[#060709]' : 'text-amber-400'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </aside>
        )}
      </div>
      </div>
    </div>
  );
};
