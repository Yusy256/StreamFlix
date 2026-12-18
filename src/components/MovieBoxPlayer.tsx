import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Copy,
  Loader2,
  Subtitles,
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
  formatDuration,
  getMovieBoxCaptions,
  getMovieBoxDetail,
  getMovieBoxEpisodes,
  getMovieBoxStreams,
  getProxiedVideoUrl,
  getSubtitleVttUrl,
  isSafeHttpsUrl,
} from '../services/moviebox';

interface MovieBoxPlayerProps {
  initialItem: MovieBoxItem;
  initialSeason?: number;
  initialEpisode?: number;
  onBack: () => void;
}

type JsonTab = 'stream' | 'captions' | 'detail' | 'episodes';

export const MovieBoxPlayer: React.FC<MovieBoxPlayerProps> = ({
  initialItem,
  initialSeason = 1,
  initialEpisode = 1,
  onBack,
}) => {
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

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showJson, setShowJson] = useState(false);
  const [jsonTab, setJsonTab] = useState<JsonTab>('stream');

  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    setActiveSubjectId(initialItem.subject_id);
    setSeason(initialItem.subject_type === 2 ? Math.max(1, initialSeason) : 0);
    setEpisode(initialItem.subject_type === 2 ? Math.max(1, initialEpisode) : 0);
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

  // Load detail & episodes when subjectId changes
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

  // Resolve streams & captions whenever active subject/season/episode changes
  useEffect(() => {
    const controller = new AbortController();
    const targetSe = isLikelySeries ? Math.max(1, season) : 0;
    const targetEp = isLikelySeries ? Math.max(1, episode) : 0;
    const detailPath =
      detail?.subject_id === activeSubjectId && detail?.detail_path
        ? detail.detail_path
        : activeSubjectId === initialItem.subject_id
        ? initialItem.detail_path || ''
        : '';

    // Avoid firing premature stream fetch when we don't yet know series vs movie or detail_path
    if (loadingMeta && (initialItem.subject_type === 0 || !detailPath)) {
      return () => controller.abort();
    }

    setLoadingStreams(true);
    setStreamError(null);
    setVideoPlaybackError(null);
    setSelectedStreamUrl('');
    setStreamsPayload(null);
    setCaptionsPayload(null);

    Promise.all([
      getMovieBoxStreams(activeSubjectId, targetSe, targetEp, detailPath, controller.signal),
      getMovieBoxCaptions(activeSubjectId, targetSe, targetEp, undefined, controller.signal).catch(
        () => ({
          subject_id: activeSubjectId,
          season: targetSe,
          episode: targetEp,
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
        // Prefer 1080p or 720p H.264 for broadest hardware decoding compatibility over 4K
        const preferred =
          h264Mp4s.find((s) => s.quality_value === 1080) ||
          h264Mp4s.find((s) => s.quality_value === 720) ||
          h264Mp4s.find((s) => s.quality_value > 0 && s.quality_value <= 1080) ||
          h264Mp4s[0] ||
          playableMp4s[0] ||
          null;
        setSelectedStreamUrl(preferred ? preferred.url : '');

        const englishCap = capData.captions.find(
          (c) =>
            c.code.toLowerCase().startsWith('en') ||
            c.language.toLowerCase().includes('english')
        );
        setSelectedCaptionUrl(englishCap ? englishCap.url : 'off');
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setStreamError(err instanceof Error ? err.message : 'Unable to resolve streams.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingStreams(false);
      });

    return () => controller.abort();
  }, [
    activeSubjectId,
    season,
    episode,
    isLikelySeries,
    initialItem.detail_path,
    initialItem.subject_id,
    initialItem.subject_type,
    loadingMeta,
  ]);

  const streams: MovieBoxStream[] = streamsPayload?.streams ?? [];
  const captions: MovieBoxCaption[] = captionsPayload?.captions ?? [];

  const activeStream = useMemo(
    () => streams.find((s) => s.url === selectedStreamUrl) || null,
    [streams, selectedStreamUrl]
  );

  const safeVideoUrl = activeStream ? isSafeHttpsUrl(activeStream.url) : null;
  const isDashSelected = activeStream?.format.toUpperCase() === 'DASH' || Boolean(safeVideoUrl?.includes('.mpd'));
  const playbackVideoUrl = safeVideoUrl && !isDashSelected ? getProxiedVideoUrl(safeVideoUrl) : null;

  const subtitleTrackUrl = useMemo(() => {
    if (selectedCaptionUrl === 'off') return null;
    const safeCap = isSafeHttpsUrl(selectedCaptionUrl);
    if (!safeCap) return null;
    return getSubtitleVttUrl(safeCap, subtitleOffset);
  }, [selectedCaptionUrl, subtitleOffset]);

  // Force browser <track> showing when subtitle selection updates
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const tracks = videoEl.textTracks;
    for (let i = 0; i < tracks.length; i += 1) {
      tracks[i].mode = subtitleTrackUrl ? 'showing' : 'disabled';
    }
  }, [subtitleTrackUrl, safeVideoUrl]);

  const currentSeasonObj = useMemo(
    () => seasons.find((s) => s.season === season) || seasons[0] || null,
    [seasons, season]
  );

  const episodeNumbers = useMemo(() => {
    const count = currentSeasonObj?.episode_count ?? 0;
    return Array.from({ length: Math.min(count, 200) }, (_, idx) => idx + 1);
  }, [currentSeasonObj]);

  const goPrevEpisode = () => {
    if (episode > 1) {
      setEpisode(episode - 1);
    } else if (seasons.length > 0) {
      const idx = seasons.findIndex((s) => s.season === season);
      if (idx > 0) {
        const prevSeason = seasons[idx - 1];
        setSeason(prevSeason.season);
        setEpisode(prevSeason.episode_count);
      }
    }
  };

  const goNextEpisode = () => {
    const maxEp = currentSeasonObj?.episode_count ?? episode;
    if (episode < maxEp) {
      setEpisode(episode + 1);
    } else if (seasons.length > 0) {
      const idx = seasons.findIndex((s) => s.season === season);
      if (idx >= 0 && idx < seasons.length - 1) {
        setSeason(seasons[idx + 1].season);
        setEpisode(1);
      }
    }
  };

  const displayTitle = detail?.title || initialItem.title;
  const displayCover = isSafeHttpsUrl(detail?.cover || initialItem.cover);
  const displayYear = detail?.release_date
    ? detail.release_date.slice(0, 4)
    : initialItem.year;
  const displayRating = detail?.imdb_rating || initialItem.imdb_rating;
  const displayDuration = formatDuration(detail?.duration ?? initialItem.duration);
  const displayGenre = detail?.genre || initialItem.genre;
  const displayCountry = detail?.country || initialItem.country;

  const activeJsonPayload = useMemo(() => {
    switch (jsonTab) {
      case 'stream':
        return streamsPayload;
      case 'captions':
        return captionsPayload;
      case 'detail':
        return detail;
      case 'episodes':
        return episodesPayload;
      default:
        return streamsPayload;
    }
  }, [jsonTab, streamsPayload, captionsPayload, detail, episodesPayload]);

  const formattedJson = useMemo(() => {
    if (!activeJsonPayload) return 'No data loaded for this endpoint yet.';
    try {
      return JSON.stringify(activeJsonPayload, null, 2);
    } catch {
      return 'Unable to format JSON response.';
    }
  }, [activeJsonPayload]);

  const metaParts: string[] = [];
  if (isLikelySeries) {
    metaParts.push(`Series · S${season} E${episode}`);
  } else {
    metaParts.push('Movie');
  }
  if (displayYear) metaParts.push(displayYear);
  if (displayDuration) metaParts.push(displayDuration);
  if (displayRating && displayRating !== '0') metaParts.push(`IMDb ${displayRating}`);
  if (displayCountry) metaParts.push(displayCountry);

  return (
    <div className="mx-auto max-w-[1360px] px-4 pb-16 pt-6 sm:px-6 lg:px-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-zinc-400 transition-colors hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Catalog
        </button>

        <div className="flex items-center gap-3 font-mono text-xs text-zinc-500">
          <span>ID: {activeSubjectId}</span>
          <button
            type="button"
            onClick={() => copyText(activeSubjectId, 'subjectId')}
            className="inline-flex items-center gap-1 rounded border border-white/10 px-2 py-1 text-zinc-300 transition-colors hover:border-white/25 hover:text-white"
          >
            {copiedKey === 'subjectId' ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                Copy ID
              </>
            )}
          </button>
        </div>
      </div>

      {/* Video Player Stage */}
      <div className="overflow-hidden rounded-xl bg-black ring-1 ring-white/10">
        <div className="relative aspect-video w-full bg-black">
          {loadingStreams ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#0C0E13] text-zinc-400">
              <Loader2 className="h-7 w-7 animate-spin text-indigo-400" />
              <p className="text-sm">
                Resolving 1080p streams{isLikelySeries ? ` for S${season} E${episode}` : ''}...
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
                Try switching audio dubs or inspect the raw JSON response below.
              </p>
            </div>
          ) : isDashSelected ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-[#0C0E13] px-6 text-center">
              <div className="space-y-1.5">
                <p className="font-display text-lg font-semibold text-white">
                  DASH Adaptive Manifest Selected
                </p>
                <p className="max-w-lg text-sm text-zinc-400">
                  Native HTML5 video plays direct MP4 URLs directly. Switch to an MP4 stream below
                  for in-browser playback, or copy the decoded DASH manifest URL for an external
                  DASH player.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => copyText(safeVideoUrl, 'dashUrl')}
                  className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-500"
                >
                  {copiedKey === 'dashUrl' ? (
                    <>
                      <Check className="h-4 w-4" />
                      Copied MPD URL
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      Copy Manifest URL
                    </>
                  )}
                </button>
              </div>
              <p className="max-w-xl break-all font-mono text-[11px] text-zinc-500">
                {safeVideoUrl}
              </p>
            </div>
          ) : (
            <video
              key={playbackVideoUrl || 'empty'}
              ref={videoRef}
              src={playbackVideoUrl ?? undefined}
              poster={displayCover ?? undefined}
              controls
              playsInline
              preload="metadata"
              onError={(e) => {
                const mediaErr = e.currentTarget.error;
                const codeLabels: Record<number, string> = {
                  1: 'Aborted',
                  2: 'Network error',
                  3: 'Decode error',
                  4: 'Source not supported',
                };
                const detailMsg = mediaErr
                  ? `${codeLabels[mediaErr.code] || `Error ${mediaErr.code}`}${mediaErr.message ? `: ${mediaErr.message}` : ''}`
                  : 'Unknown media error';
                setVideoPlaybackError(
                  `Video playback failed (${detailMsg}). Try switching to 720p/480p or refreshing the title.`
                );
              }}
              className="h-full w-full bg-black object-contain"
            >
              {subtitleTrackUrl && (
                <track
                  key={subtitleTrackUrl}
                  kind="subtitles"
                  src={subtitleTrackUrl}
                  label={
                    captions.find((c) => c.url === selectedCaptionUrl)?.language || 'Subtitles'
                  }
                  srcLang={
                    captions.find((c) => c.url === selectedCaptionUrl)?.code || 'en'
                  }
                  default
                />
              )}
            </video>
          )}
        </div>

        {videoPlaybackError && playbackVideoUrl && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-500/20 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>{videoPlaybackError}</span>
            </div>
            {safeVideoUrl && (
              <button
                type="button"
                onClick={() => copyText(safeVideoUrl, 'errUrl')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded border border-amber-400/30 bg-black/30 px-2.5 py-1 font-medium text-amber-100 hover:bg-black/50"
              >
                {copiedKey === 'errUrl' ? 'Copied URL' : 'Copy Stream URL'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Controls Bar */}
      <div className="mt-4 grid gap-3 rounded-xl bg-[#0F1116] p-4 ring-1 ring-white/10 lg:grid-cols-[1fr_auto] lg:items-center">
        <div className="flex flex-wrap items-center gap-3">
          {/* Quality / Source selector */}
          <label className="flex items-center gap-2 text-xs text-zinc-400">
            <span className="font-medium text-zinc-300">Stream</span>
            <select
              value={selectedStreamUrl}
              onChange={(e) => {
                setVideoPlaybackError(null);
                setSelectedStreamUrl(e.target.value);
              }}
              disabled={streams.length === 0}
              className="max-w-[300px] rounded-lg border border-white/10 bg-[#171A22] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
            >
              {streams.length === 0 ? (
                <option value="">No streams</option>
              ) : (
                streams.map((st, idx) => (
                  <option key={`${st.url}-${idx}`} value={st.url}>
                    {st.quality} · {st.format}
                    {st.size_mb > 0 ? ` · ${st.size_mb} MB` : ''}
                    {st.codec ? ` · ${st.codec}` : ''}
                    {st.is_stub ? ' [Stub]' : ''}
                  </option>
                ))
              )}
            </select>
          </label>

          {/* Subtitle selector */}
          <label className="flex items-center gap-2 text-xs text-zinc-400">
            <Subtitles className="h-3.5 w-3.5 text-zinc-400" />
            <span className="font-medium text-zinc-300">Subtitles</span>
            <select
              value={selectedCaptionUrl}
              onChange={(e) => setSelectedCaptionUrl(e.target.value)}
              className="max-w-[200px] rounded-lg border border-white/10 bg-[#171A22] px-3 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="off">Off ({captions.length} available)</option>
              {captions.map((cap) => (
                <option key={cap.id + cap.url} value={cap.url}>
                  {cap.language}
                  {cap.code ? ` (${cap.code})` : ''}
                </option>
              ))}
            </select>
          </label>

          {/* Subtitle offset */}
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
              <span className="min-w-[38px] text-center tabular-nums">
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

          {/* Audio Dubs */}
          {detail && detail.dubs.length > 1 && (
            <label className="flex items-center gap-2 text-xs text-zinc-400">
              <span className="font-medium text-zinc-300">Dub</span>
              <select
                value={activeSubjectId}
                onChange={(e) => setActiveSubjectId(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#171A22] px-3 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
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
          {safeVideoUrl && (
            <button
              type="button"
              onClick={() => copyText(safeVideoUrl, 'streamUrl')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#171A22] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white"
            >
              {copiedKey === 'streamUrl' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied URL
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Stream URL
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowJson((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#171A22] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white"
          >
            <Code2 className="h-3.5 w-3.5" />
            Raw JSON
            {showJson ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Inline Metadata & Episode Selector */}
      <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            {displayTitle}
          </h1>
          <p className="mt-2 font-mono text-xs tabular-nums text-zinc-400">
            {metaParts.join(' · ')}
          </p>
          {displayGenre && (
            <p className="mt-2 text-xs text-zinc-500">{displayGenre}</p>
          )}
          {metaError && (
            <p className="mt-4 text-sm text-amber-400">{metaError}</p>
          )}
          {detail?.description && (
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-zinc-300">
              {detail.description}
            </p>
          )}

          {activeStream && activeStream.is_stub && (
            <div className="mt-5 rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-200">
              Warning: MovieBox returned a small {activeStream.size_mb} MB clip from{' '}
              <span className="font-mono">{activeStream.source}</span>, which appears to be a stub
              placeholder rather than the full video.
            </div>
          )}

          {/* Raw JSON Inspector */}
          {showJson && (
            <div className="mt-6 overflow-hidden rounded-xl border border-white/10 bg-[#0B0D12]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5">
                <div className="flex items-center gap-4 text-xs font-medium">
                  {(['stream', 'captions', 'detail', 'episodes'] as JsonTab[]).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setJsonTab(tab)}
                      className={`pb-0.5 capitalize transition-colors ${
                        jsonTab === tab
                          ? 'border-b-2 border-indigo-500 text-white'
                          : 'text-zinc-500 hover:text-zinc-300'
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => copyText(formattedJson, 'rawJson')}
                  className="inline-flex items-center gap-1 rounded border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:border-white/25 hover:text-white"
                >
                  {copiedKey === 'rawJson' ? 'Copied' : 'Copy JSON'}
                </button>
              </div>
              <pre className="max-h-[380px] overflow-auto p-4 font-mono text-[11px] leading-relaxed text-zinc-300">
                {formattedJson}
              </pre>
            </div>
          )}
        </div>

        {/* TV Series Season & Episode Picker */}
        {isLikelySeries && seasons.length > 0 && (
          <aside className="rounded-xl bg-[#0F1116] p-4 ring-1 ring-white/10">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-white">Episodes</h2>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={goPrevEpisode}
                  disabled={season === seasons[0]?.season && episode <= 1}
                  className="rounded p-1 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-30"
                  aria-label="Previous episode"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={goNextEpisode}
                  disabled={
                    season === seasons[seasons.length - 1]?.season &&
                    episode >= (currentSeasonObj?.episode_count ?? episode)
                  }
                  className="rounded p-1 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-30"
                  aria-label="Next episode"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mb-3 flex flex-wrap gap-1.5 border-b border-white/10 pb-3">
              {seasons.map((s) => (
                <button
                  key={s.season}
                  type="button"
                  onClick={() => {
                    setSeason(s.season);
                    setEpisode(1);
                  }}
                  className={`rounded-md px-2.5 py-1 font-mono text-xs transition-colors ${
                    season === s.season
                      ? 'bg-indigo-600 text-white'
                      : 'bg-[#171A22] text-zinc-400 hover:text-white'
                  }`}
                >
                  S{s.season}
                </button>
              ))}
            </div>

            <div className="grid max-h-[300px] grid-cols-5 gap-1.5 overflow-y-auto pr-1">
              {episodeNumbers.map((epNum) => (
                <button
                  key={epNum}
                  type="button"
                  onClick={() => setEpisode(epNum)}
                  className={`rounded-md py-2 font-mono text-xs tabular-nums transition-colors ${
                    episode === epNum
                      ? 'bg-indigo-600 font-semibold text-white'
                      : 'bg-[#171A22] text-zinc-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {epNum}
                </button>
              ))}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
