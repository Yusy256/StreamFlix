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
  MovieBoxCaption,
  MovieBoxCaptionsResponse,
  MovieBoxDetail,
  MovieBoxEpisodesResponse,
  MovieBoxItem,
  MovieBoxSeason,
  MovieBoxStream,
  MovieBoxStreamsResponse,
} from '../types/media';
import {
  formatClockTime,
  formatDuration,
  getDownloadVideoUrl,
  getMovieBoxCaptions,
  getMovieBoxDetail,
  getMovieBoxEpisodes,
  getMovieBoxStreams,
  getProxiedVideoUrl,
  getSubtitleVttUrl,
  isSafeHttpsUrl,
} from '../services/moviebox';
import { useFirebase } from '../contexts/FirebaseContext';
import { usePreferences } from '../contexts/PreferencesContext';

interface MovieBoxPlayerProps {
  initialItem: MovieBoxItem;
  initialSeason?: number;
  initialEpisode?: number;
  onBack: () => void;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

export const MovieBoxPlayer: React.FC<MovieBoxPlayerProps> = ({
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
  const [detail, setDetail] = useState<MovieBoxDetail | null>(null);
  const [episodesPayload, setEpisodesPayload] = useState<MovieBoxEpisodesResponse | null>(null);
  const [seasons, setSeasons] = useState<MovieBoxSeason[]>([]);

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

  const [streamsPayload, setStreamsPayload] = useState<MovieBoxStreamsResponse | null>(null);
  const [captionsPayload, setCaptionsPayload] = useState<MovieBoxCaptionsResponse | null>(null);
  const [selectedStreamUrl, setSelectedStreamUrl] = useState<string>('');
  const [selectedCaptionUrl, setSelectedCaptionUrl] = useState<string>('off');
  const [subtitleOffset, setSubtitleOffset] = useState<number>(0);

  const [loadingMeta, setLoadingMeta] = useState(true);
  const [loadingStreams, setLoadingStreams] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [videoPlaybackError, setVideoPlaybackError] = useState<string | null>(null);
  const [videoErrorStatus, setVideoErrorStatus] = useState<number | null>(null);
  const [streamRefreshTick, setStreamRefreshTick] = useState(0);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Custom cinema player state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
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
  const hideTimerRef = useRef<number | null>(null);
  const lastSavedAtRef = useRef<number>(0);
  const resumedForKeyRef = useRef<string>('');
  const markedCompleteForKeyRef = useRef<string>('');
  const errorProbeAbortRef = useRef<AbortController | null>(null);

  const effectiveSeason = isLikelySeries ? Math.max(1, season) : 0;
  const effectiveEpisode = isLikelySeries ? Math.max(1, episode) : 0;

  useEffect(() => {
    setActiveSubjectId(initialItem.subject_id);
    setSeason(initialItem.subject_type === 2 ? Math.max(1, initialSeason) : 0);
    setEpisode(initialItem.subject_type === 2 ? Math.max(1, initialEpisode) : 0);
    setNextCountdown(null);
    setResumedBanner(null);
    resumedForKeyRef.current = '';
    markedCompleteForKeyRef.current = '';
  }, [initialItem.subject_id, initialItem.subject_type, initialSeason, initialEpisode]);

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
    setEpisodesPayload(null);

    Promise.all([
      getMovieBoxDetail(activeSubjectId, controller.signal),
      getMovieBoxEpisodes(activeSubjectId, controller.signal).catch(() => null),
    ])
      .then(([detailData, epData]) => {
        setDetail(detailData);
        if (epData && Array.isArray(epData.seasons)) {
          const validSeasons = epData.seasons.filter((s) => s.season >= 1 && s.episode_count >= 1);
          setEpisodesPayload(epData);
          setSeasons(validSeasons);
          if (detailData.subject_type === 2 || validSeasons.length > 0) {
            const firstSeason = validSeasons[0]?.season ?? 1;
            setSeason((prev) => (prev > 0 ? prev : firstSeason));
            setEpisode((prev) => (prev > 0 ? prev : 1));
          } else {
            setSeason(0);
            setEpisode(0);
          }
        } else if (detailData.subject_type === 2) {
          setSeason((prev) => (prev > 0 ? prev : 1));
          setEpisode((prev) => (prev > 0 ? prev : 1));
        } else {
          setSeason(0);
          setEpisode(0);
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
  }, [activeSubjectId]);

  // Resolve streams & captions
  useEffect(() => {
    const controller = new AbortController();
    const detailPath =
      detail?.subject_id === activeSubjectId && detail?.detail_path
        ? detail.detail_path
        : activeSubjectId === initialItem.subject_id
        ? initialItem.detail_path || ''
        : '';

    if (loadingMeta && (initialItem.subject_type === 0 || !detailPath)) {
      return () => controller.abort();
    }

    errorProbeAbortRef.current?.abort();
    setLoadingStreams(true);
    setStreamError(null);
    setVideoPlaybackError(null);
    setVideoErrorStatus(null);
    setSelectedStreamUrl('');
    setStreamsPayload(null);
    setCaptionsPayload(null);
    setNextCountdown(null);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setIsPlaying(false);

    Promise.all([
      getMovieBoxStreams(activeSubjectId, effectiveSeason, effectiveEpisode, detailPath, controller.signal),
      getMovieBoxCaptions(activeSubjectId, effectiveSeason, effectiveEpisode, undefined, controller.signal).catch(
        () => ({
          subject_id: activeSubjectId,
          season: effectiveSeason,
          episode: effectiveEpisode,
          count: 0,
          captions: [],
        })
      ),
    ])
      .then(([streamData, capData]) => {
        setStreamsPayload(streamData);
        setCaptionsPayload(capData);

        const playableMp4s = streamData.streams.filter(
          (s) => s.format.toUpperCase() === 'MP4' && !s.is_stub && isSafeHttpsUrl(s.url)
        );
        const h264Mp4s = playableMp4s.filter(
          (s) => !s.codec || !/(hevc|h265|x265)/i.test(s.codec)
        );
        const preferredQualityNum =
          prefs.defaultQuality !== 'auto' ? Number(prefs.defaultQuality) : null;
        const preferred =
          (preferredQualityNum
            ? h264Mp4s.find((s) => s.quality_value === preferredQualityNum) ||
              playableMp4s.find((s) => s.quality_value === preferredQualityNum)
            : null) ||
          h264Mp4s.find((s) => s.quality_value === 1080) ||
          h264Mp4s.find((s) => s.quality_value === 720) ||
          h264Mp4s.find((s) => s.quality_value > 0 && s.quality_value <= 1080) ||
          h264Mp4s[0] ||
          playableMp4s[0] ||
          null;
        setSelectedStreamUrl(preferred ? preferred.url : '');

        if (prefs.defaultSubtitleLang === 'off') {
          setSelectedCaptionUrl('off');
        } else {
          const targetLang = prefs.defaultSubtitleLang.toLowerCase();
          const langNames: Record<string, string> = {
            en: 'english',
            ar: 'arabic',
            es: 'spanish',
            fr: 'french',
            hi: 'hindi',
            id: 'indonesian',
          };
          const matchName = langNames[targetLang] || targetLang;
          const matchedCap = capData.captions.find(
            (c) =>
              c.code.toLowerCase().startsWith(targetLang) ||
              c.language.toLowerCase().includes(matchName)
          );
          setSelectedCaptionUrl(matchedCap ? matchedCap.url : 'off');
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setStreamError(err instanceof Error ? err.message : 'Unable to resolve streams.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingStreams(false);
      });

    return () => {
      controller.abort();
      errorProbeAbortRef.current?.abort();
    };
  }, [
    activeSubjectId,
    effectiveSeason,
    effectiveEpisode,
    initialItem.detail_path,
    initialItem.subject_id,
    initialItem.subject_type,
    loadingMeta,
    prefs.defaultQuality,
    prefs.defaultSubtitleLang,
    streamRefreshTick,
  ]);

  // Save progress on unmount
  useEffect(() => {
    return () => {
      persistProgressNow();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const streams: MovieBoxStream[] = streamsPayload?.streams ?? [];
  const captions: MovieBoxCaption[] = captionsPayload?.captions ?? [];

  const activeStream = useMemo(
    () => streams.find((s) => s.url === selectedStreamUrl) || null,
    [streams, selectedStreamUrl]
  );

  const safeVideoUrl = activeStream ? isSafeHttpsUrl(activeStream.url) : null;
  const isDashSelected =
    activeStream?.format.toUpperCase() === 'DASH' || Boolean(safeVideoUrl?.includes('.mpd'));
  const playbackVideoUrl = safeVideoUrl && !isDashSelected ? getProxiedVideoUrl(safeVideoUrl) : null;

  const downloadFilename = useMemo(() => {
    const baseTitle = (detail?.title || initialItem.title || 'moviebox').replace(/[^a-zA-Z0-9._\- ]+/g, '');
    const epTag = isLikelySeries ? `-S${effectiveSeason}E${effectiveEpisode}` : '';
    const qTag = activeStream?.quality ? `-${activeStream.quality.replace(/[^a-zA-Z0-9]+/g, '')}` : '';
    return `${baseTitle}${epTag}${qTag}.mp4`;
  }, [detail?.title, initialItem.title, isLikelySeries, effectiveSeason, effectiveEpisode, activeStream?.quality]);

  const subtitleTrackUrl = useMemo(() => {
    if (selectedCaptionUrl === 'off') return null;
    const safeCap = isSafeHttpsUrl(selectedCaptionUrl);
    if (!safeCap) return null;
    return getSubtitleVttUrl(safeCap, subtitleOffset);
  }, [selectedCaptionUrl, subtitleOffset]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const tracks = videoEl.textTracks;
    for (let i = 0; i < tracks.length; i += 1) {
      tracks[i].mode = subtitleTrackUrl ? 'showing' : 'disabled';
    }
  }, [subtitleTrackUrl, playbackVideoUrl]);

  // Keep playbackRate synced
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
  }, [playbackRate, playbackVideoUrl]);

  // Fullscreen listener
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

  // Countdown timer for auto-play next episode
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

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, []);

  const seekBy = useCallback((delta: number) => {
    const el = videoRef.current;
    if (!el || !Number.isFinite(el.duration)) return;
    el.currentTime = Math.max(0, Math.min(el.duration, el.currentTime + delta));
    revealControls();
  }, [revealControls]);

  const toggleMute = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setIsMuted(el.muted);
  }, []);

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

  // Keyboard shortcuts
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
  const isSaved = watchlistIds.has(activeSubjectId);

  // Record title visit in Watch History once loaded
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
    displayTitle,
    isLikelySeries,
    effectiveSeason,
    effectiveEpisode,
    displayCover,
    initialItem.detail_path,
    displayYear,
    displayRating,
    recordHistoryItem,
  ]);

  const metaParts: string[] = [];
  if (isLikelySeries) {
    metaParts.push(`Series · S${effectiveSeason} E${effectiveEpisode}`);
  } else {
    metaParts.push('Movie');
  }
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
      // Cross-origin tainted video frame — fall back to poster glow
      setAmbientUsesVideo(false);
      return false;
    }
  }, []);

  // Reset live video sampling flag when stream changes
  useEffect(() => {
    setAmbientUsesVideo(false);
  }, [playbackVideoUrl]);

  // Continuously sample ambient colors from the active video stream while playing
  useEffect(() => {
    if (!ambientGlow || isFullscreen || videoPlaybackError || !playbackVideoUrl) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!isPlaying || prefersReducedMotion) {
      // Draw a single representative frame when paused or reduced-motion is preferred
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
  }, [ambientGlow, isPlaying, isFullscreen, videoPlaybackError, playbackVideoUrl, drawAmbientFrame]);

  return (
    <div className="mx-auto max-w-[1360px] overflow-x-clip px-4 pb-16 pt-6 sm:px-6 lg:px-8">
      <div className="relative z-10 mb-4 flex flex-wrap items-center justify-between gap-3">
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
                type: isLikelySeries ? 'Series' : 'Movie',
                subject_type: isLikelySeries ? 2 : 1,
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
                : 'border-white/10 bg-[#101319] text-zinc-200 hover:border-white/25 hover:text-white'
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
                : 'border-white/10 bg-[#101319] text-zinc-400 hover:border-white/25 hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Ambient</span>
          </button>

          <button
            type="button"
            onClick={() => copyText(activeSubjectId, 'subjectId')}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#101319] px-2.5 py-1.5 font-mono text-[11px] text-zinc-400 transition-colors hover:border-white/25 hover:text-white"
          >
            {copiedKey === 'subjectId' ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                Copied ID
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                {activeSubjectId}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Custom Dark Cinema Video Stage with Dynamic Ambient Glow */}
      <div className="relative">
        {/* Ambient Glow Layer (samples live video frames, falls back to blurred poster) */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -inset-x-4 -inset-y-5 z-0 overflow-visible rounded-[2rem] transition-opacity duration-700 sm:-inset-x-10 sm:-inset-y-8 ${
            ambientGlow && !isFullscreen ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {displayCover && (
            <img
              src={displayCover}
              alt=""
              className={`absolute inset-0 h-full w-full scale-105 rounded-[2rem] object-cover blur-[64px] saturate-[1.8] brightness-110 transition-opacity duration-700 sm:blur-[88px] ${
                ambientUsesVideo && !videoPlaybackError ? 'opacity-0' : 'opacity-45'
              }`}
            />
          )}
          <canvas
            ref={ambientCanvasRef}
            width={48}
            height={27}
            className={`h-full w-full scale-105 rounded-[2rem] blur-[56px] saturate-[1.85] brightness-125 transition-opacity duration-700 sm:blur-[84px] ${
              ambientUsesVideo && !videoPlaybackError ? 'opacity-60' : 'opacity-0'
            }`}
          />
          {!displayCover && !ambientUsesVideo && (
            <div className="absolute inset-4 rounded-[2rem] bg-amber-500/20 blur-[80px]" />
          )}
        </div>

        <div
          ref={stageRef}
          onMouseMove={revealControls}
          onMouseLeave={() => isPlaying && setControlsVisible(false)}
          className="group relative z-10 overflow-hidden rounded-xl bg-black ring-1 ring-white/10"
        >
        <div className="relative aspect-video w-full bg-black">
          {loadingStreams ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#0C0E13] text-zinc-400">
              <Loader2 className="h-7 w-7 animate-spin text-amber-400" />
              <p className="text-sm">
                Resolving streams{isLikelySeries ? ` for S${effectiveSeason} E${effectiveEpisode}` : ''}...
              </p>
            </div>
          ) : streamError ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#0C0E13] px-6 text-center">
              <AlertTriangle className="h-7 w-7 text-amber-400" />
              <p className="max-w-md text-sm text-zinc-200">{streamError}</p>
            </div>
          ) : !safeVideoUrl ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#0C0E13] px-6 text-center">
              <p className="text-sm font-medium text-zinc-200">
                No playable stream returned for this selection.
              </p>
              <p className="text-xs text-zinc-500">
                Try switching audio dubs or another episode.
              </p>
            </div>
          ) : isDashSelected ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-[#0C0E13] px-6 text-center">
              <div className="space-y-1.5">
                <p className="font-display text-lg font-semibold text-white">
                  DASH Adaptive Manifest Selected
                </p>
                <p className="max-w-lg text-sm text-zinc-400">
                  Switch to an MP4 stream for built-in playback, or copy the decoded DASH manifest URL
                  for an external player.
                </p>
              </div>
              <button
                type="button"
                onClick={() => copyText(safeVideoUrl, 'dashUrl')}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-[#08090B] hover:bg-amber-400"
              >
                {copiedKey === 'dashUrl' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copiedKey === 'dashUrl' ? 'Copied Manifest URL' : 'Copy Manifest URL'}
              </button>
            </div>
          ) : (
            <>
              <video
                key={playbackVideoUrl || 'empty'}
                ref={videoRef}
                src={playbackVideoUrl ?? undefined}
                poster={displayCover ?? undefined}
                playsInline
                preload="metadata"
                onClick={togglePlay}
                onDoubleClick={() => void toggleFullscreen()}
                onPlay={() => {
                  setIsPlaying(true);
                  setNextCountdown(null);
                }}
                onPause={() => {
                  setIsPlaying(false);
                  persistProgressNow();
                }}
                onLoadedMetadata={(e) => {
                  const el = e.currentTarget;
                  setDuration(Number.isFinite(el.duration) ? el.duration : 0);
                  el.volume = volume;
                  el.muted = isMuted;
                  el.playbackRate = playbackRate;

                  // Auto-resume from cloud progress once per item+episode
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
                }}
                onLoadedData={() => {
                  if (ambientGlow) drawAmbientFrame(false);
                }}
                onSeeked={() => {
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
                onError={(e) => {
                  const mediaErr = e.currentTarget.error;
                  const codeLabels: Record<number, string> = {
                    1: 'Aborted',
                    2: 'Network error',
                    3: 'Decode error',
                    4: 'Source not supported',
                  };
                  const fallbackDetail = mediaErr
                    ? `${codeLabels[mediaErr.code] || `Error ${mediaErr.code}`}${mediaErr.message ? `: ${mediaErr.message}` : ''}`
                    : 'Unknown media error';

                  if (!playbackVideoUrl) {
                    setVideoErrorStatus(null);
                    setVideoPlaybackError(
                      `Video playback failed (${fallbackDetail}). Try switching quality or refreshing the title.`
                    );
                    return;
                  }

                  errorProbeAbortRef.current?.abort();
                  const probeController = new AbortController();
                  errorProbeAbortRef.current = probeController;

                  setVideoPlaybackError('Checking why the stream failed to load...');
                  void fetch(playbackVideoUrl, {
                    method: 'GET',
                    headers: { Range: 'bytes=0-0' },
                    signal: probeController.signal,
                  })
                    .then(async (resp) => {
                      if (probeController.signal.aborted) return;
                      if (!resp.ok && resp.status !== 206) {
                        setVideoErrorStatus(resp.status);
                        let serverMsg = '';
                        const ct = resp.headers.get('content-type') || '';
                        if (ct.includes('application/json')) {
                          const data = (await resp.json().catch(() => null)) as {
                            error?: string;
                          } | null;
                          if (data?.error) serverMsg = data.error;
                        }
                        if (serverMsg) {
                          setVideoPlaybackError(serverMsg);
                        } else if (resp.status === 426 || resp.status === 428) {
                          setVideoPlaybackError(
                            `MovieBox's video CDN blocked this server's request (HTTP ${resp.status} Forbidden). Copy the stream link to open it externally with the MovieBox Referer, or run this app from a non-datacenter network.`
                          );
                        } else {
                          setVideoPlaybackError(
                            `Video proxy returned HTTP ${resp.status}. Try refreshing the title, switching quality, or copying the stream link.`
                          );
                        }
                        return;
                      }
                      // Server returned valid media bytes, so this is genuinely a client codec/decode issue.
                      resp.body?.cancel().catch(() => {});
                      setVideoErrorStatus(null);
                      setVideoPlaybackError(
                        `Browser could not decode this video (${fallbackDetail}). Try switching to a different quality (H.264 MP4).`
                      );
                    })
                    .catch(() => {
                      if (probeController.signal.aborted) return;
                      setVideoErrorStatus(null);
                      setVideoPlaybackError(
                        `Video playback failed (${fallbackDetail}). Try switching quality or refreshing the title.`
                      );
                    });
                }}
                className="h-full w-full cursor-pointer bg-black object-contain"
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

              {/* Playback Error Overlay inside Video Stage */}
              {videoPlaybackError && (
                <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0C0E13]/95 px-6 text-center backdrop-blur-sm">
                  <div className="max-w-lg space-y-4">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
                      <AlertTriangle className="h-6 w-6" />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="font-display text-lg font-semibold text-white">
                        {videoErrorStatus === 426 || videoErrorStatus === 428
                          ? `Stream Blocked by Upstream CDN (HTTP ${videoErrorStatus})`
                          : videoErrorStatus
                          ? `Stream Unavailable (HTTP ${videoErrorStatus})`
                          : 'Playback Error'}
                      </h3>
                      <p className="text-sm leading-relaxed text-zinc-300">{videoPlaybackError}</p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      {safeVideoUrl && (
                        <button
                          type="button"
                          onClick={() => copyText(safeVideoUrl, 'errUrlOverlay')}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#08090B] transition-colors hover:bg-amber-400"
                        >
                          {copiedKey === 'errUrlOverlay' ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              Copied Stream Link
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Copy Stream Link
                            </>
                          )}
                        </button>
                      )}
                      {(() => {
                        const altMp4 = streams.find(
                          (s) =>
                            s.format.toUpperCase() === 'MP4' &&
                            !s.is_stub &&
                            s.url !== selectedStreamUrl &&
                            isSafeHttpsUrl(s.url)
                        );
                        if (!altMp4) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              errorProbeAbortRef.current?.abort();
                              setVideoPlaybackError(null);
                              setVideoErrorStatus(null);
                              setSelectedStreamUrl(altMp4.url);
                            }}
                            className="rounded-lg border border-white/15 bg-[#171A22] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/30 hover:text-white"
                          >
                            Try {altMp4.quality}
                          </button>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => {
                          errorProbeAbortRef.current?.abort();
                          setVideoPlaybackError(null);
                          setVideoErrorStatus(null);
                          setStreamRefreshTick((v) => v + 1);
                        }}
                        className="rounded-lg border border-white/15 bg-[#171A22] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/30 hover:text-white"
                      >
                        Refresh Streams
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Center Play Indicator when paused */}
              {!isPlaying && nextCountdown === null && !videoPlaybackError && (
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label="Play video"
                  className="absolute inset-0 flex items-center justify-center bg-black/20 transition-opacity hover:bg-black/30"
                >
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/95 text-[#08090B] shadow-2xl transition-transform hover:scale-105">
                    <Play className="ml-1 h-7 w-7 fill-current" />
                  </span>
                </button>
              )}

              {/* Resume Toast */}
              {resumedBanner !== null && (
                <div className="absolute left-4 top-4 z-20 flex items-center gap-3 rounded-lg border border-white/15 bg-black/80 px-3.5 py-2 text-xs text-zinc-100 backdrop-blur-md">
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

              {/* Auto-Play Next Episode Countdown Overlay */}
              {nextCountdown !== null && nextEpisodeTarget && (
                <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 px-6 backdrop-blur-sm">
                  <div className="max-w-sm space-y-4 rounded-xl border border-white/15 bg-[#101319] p-6 text-center shadow-2xl">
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
                        className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-[#08090B] hover:bg-zinc-200"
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

              {/* Custom Controls Overlay */}
              <div
                className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-4 pb-3 pt-10 transition-opacity duration-200 ${
                  controlsVisible || !isPlaying ? 'opacity-100' : 'pointer-events-none opacity-0'
                }`}
              >
                {/* Scrub Bar */}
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

                {/* Control Buttons Row */}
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
                          setVolume(v);
                          setIsMuted(v === 0);
                          if (videoRef.current) {
                            videoRef.current.volume = v;
                            videoRef.current.muted = v === 0;
                          }
                        }}
                        aria-label="Volume"
                        className="hidden h-1 w-16 cursor-pointer accent-amber-500 sm:block"
                      />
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
                        <option key={sp} value={sp} className="bg-[#11141B]">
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

      {/* Controls Bar: Quality, Subtitles, Dubs, Download, Copy URL */}
      <div className="relative z-10 mt-4 grid gap-3 rounded-xl bg-[#0F1116] p-4 ring-1 ring-white/10 lg:grid-cols-[1fr_auto] lg:items-center">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-zinc-400">
            <span className="font-medium text-zinc-300">Quality</span>
            <select
              value={selectedStreamUrl}
              onChange={(e) => {
                errorProbeAbortRef.current?.abort();
                setVideoPlaybackError(null);
                setVideoErrorStatus(null);
                setSelectedStreamUrl(e.target.value);
              }}
              disabled={streams.length === 0}
              className="max-w-[270px] rounded-lg border border-white/10 bg-[#171A22] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none disabled:opacity-50"
            >
              {streams.length === 0 ? (
                <option value="">No streams</option>
              ) : (
                streams.map((st, idx) => (
                  <option key={`${st.url}-${idx}`} value={st.url}>
                    {st.quality} · {st.format}
                    {st.size_mb > 0 ? ` · ${st.size_mb} MB` : ''}
                    {st.is_stub ? ' [Stub]' : ''}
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
              className="max-w-[180px] rounded-lg border border-white/10 bg-[#171A22] px-3 py-1.5 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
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

          {selectedCaptionUrl !== 'off' && (
            <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#171A22] px-2 py-1 font-mono text-[11px] text-zinc-300">
              <span className="text-zinc-500">Sync</span>
              <button
                type="button"
                onClick={() => setSubtitleOffset((v) => Math.max(-15, Math.round((v - 0.5) * 10) / 10))}
                className="rounded px-1.5 py-0.5 hover:bg-white/10"
              >
                -
              </button>
              <span className="min-w-[36px] text-center tabular-nums">
                {subtitleOffset > 0 ? `+${subtitleOffset}s` : `${subtitleOffset}s`}
              </span>
              <button
                type="button"
                onClick={() => setSubtitleOffset((v) => Math.min(15, Math.round((v + 0.5) * 10) / 10))}
                className="rounded px-1.5 py-0.5 hover:bg-white/10"
              >
                +
              </button>
            </div>
          )}

          {detail && detail.dubs.length > 1 && (
            <label className="flex items-center gap-2 text-xs text-zinc-400">
              <span className="font-medium text-zinc-300">Audio</span>
              <select
                value={activeSubjectId}
                onChange={(e) => {
                  persistProgressNow();
                  setActiveSubjectId(e.target.value);
                }}
                className="rounded-lg border border-white/10 bg-[#171A22] px-3 py-1.5 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
              >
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
          {safeVideoUrl && !isDashSelected && (
            <a
              href={getDownloadVideoUrl(safeVideoUrl, downloadFilename)}
              download={downloadFilename}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-[#08090B] transition-colors hover:bg-amber-400"
            >
              <Download className="h-3.5 w-3.5" />
              Download MP4
            </a>
          )}
          {safeVideoUrl && (
            <button
              type="button"
              onClick={() => copyText(safeVideoUrl, 'streamUrl')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#171A22] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white"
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
      <div className={`relative z-10 mt-6 grid gap-8 ${isLikelySeries && realSeasons.length > 0 ? 'lg:grid-cols-[1fr_360px]' : ''}`}>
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

          {!user && (
            <p className="mt-4 text-xs text-zinc-500">
              Sign in with Google to sync resume timestamps and My List across devices.
            </p>
          )}
        </div>

        {isLikelySeries && realSeasons.length > 0 && (
          <aside className="rounded-xl bg-[#0F1116] p-4 ring-1 ring-white/10">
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

            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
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
                        ? 'bg-amber-500 font-semibold text-[#08090B]'
                        : 'bg-[#171A22] text-zinc-400 hover:text-white'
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
                    : 'bg-[#171A22] text-zinc-400 hover:text-white'
                }`}
              >
                <CheckCircle2 className="h-3 w-3" />
                {isEpisodeWatched(activeSubjectId, effectiveSeason, effectiveEpisode)
                  ? `S${effectiveSeason}E${effectiveEpisode} Watched`
                  : `Mark watched`}
              </button>
            </div>

            <div className="grid max-h-[300px] grid-cols-5 gap-1.5 overflow-y-auto pr-1">
              {episodeNumbers.map((epNum) => {
                const watched = isEpisodeWatched(activeSubjectId, effectiveSeason, epNum);
                const isActive = effectiveEpisode === epNum;
                return (
                  <button
                    key={epNum}
                    type="button"
                    onClick={() => {
                      persistProgressNow();
                      setEpisode(epNum);
                    }}
                    aria-label={`Episode ${epNum}${watched ? ' (watched)' : ''}`}
                    className={`relative rounded-md py-2 font-mono text-xs tabular-nums transition-colors ${
                      isActive
                        ? 'bg-amber-500 font-semibold text-[#08090B]'
                        : watched
                        ? 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/30 hover:bg-amber-500/25'
                        : 'bg-[#171A22] text-zinc-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {epNum}
                    {watched && (
                      <Check
                        className={`absolute right-1 top-1 h-2.5 w-2.5 stroke-[3] ${
                          isActive ? 'text-[#08090B]' : 'text-amber-400'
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
  );
};
