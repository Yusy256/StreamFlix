export type MediaType = 'movie' | 'series';

export type CatalogSort = 'RECOMMEND' | 'HOTTEST' | 'LATEST' | 'RATING';

export interface MediaItem {
  subject_id: string;
  title: string;
  type: 'Movie' | 'Series' | 'Other';
  subject_type: number;
  release_date: string | null;
  year: string | null;
  imdb_rating: string | null;
  genre: string | null;
  country: string | null;
  cover: string | null;
  banner_image?: string | null;
  detail_path: string | null;
  language: string | null;
  vj_name?: string | null;
  duration: number | null;
  catalog?: 'translated' | 'original';
}

export interface MediaDub {
  subject_id: string;
  lang_name: string;
  language: string | null;
}

export interface MediaDetail {
  subject_id: string;
  title: string;
  subject_type: number;
  type: 'Movie' | 'Series';
  description: string | null;
  release_date: string | null;
  duration: number | null;
  imdb_rating: string | null;
  genre: string | null;
  country: string | null;
  language: string | null;
  vj_name?: string | null;
  cover: string | null;
  banner_image?: string | null;
  detail_path: string;
  dubs: MediaDub[];
}

export interface MediaEpisodeMeta {
  episode: number;
  title: string;
  duration: number | null;
  still: string | null;
}

export interface MediaSeason {
  season: number;
  episode_count: number;
  resolutions: unknown[];
  episodes?: MediaEpisodeMeta[];
}

export interface MediaEpisodesResponse {
  subject_id: string;
  seasons: MediaSeason[];
}

export interface MediaStream {
  source: string;
  format: string;
  quality: string;
  quality_value: number;
  resolution_tag: string;
  url: string;
  download_url?: string | null;
  size_mb: number;
  codec: string | null;
  duration_sec: number | null;
  is_stub: boolean;
}

export interface MediaStreamsResponse {
  subject_id: string;
  season: number;
  episode: number;
  count: number;
  streams: MediaStream[];
  requiresApiKey?: boolean;
  message?: string;
}

export interface MediaCaption {
  id: string;
  language: string;
  code: string;
  url: string;
  size: number | null;
}

export interface MediaCaptionsResponse {
  subject_id: string;
  season: number;
  episode: number;
  count: number;
  captions: MediaCaption[];
}

export interface MediaSuggestion {
  title: string;
  slug: string | null;
  subject_id: string;
  type: 'Movie' | 'Series' | null;
}

export interface MediaHomeSection {
  title: string;
  items: MediaItem[];
}

export interface MediaHomeResponse {
  banners: MediaItem[];
  sections: MediaHomeSection[];
  mode?: 'authenticated' | 'public';
  hasApiKey?: boolean;
}

export interface MediaCatalogResponse {
  page: number;
  per_page: number;
  total: number;
  items: MediaItem[];
}

export interface MediaSearchResponse {
  query: string;
  page: number;
  count: number;
  results: MediaItem[];
}

export interface MediaFacetsResponse {
  genres: string[];
  vjs: string[];
  types: string[];
}

export interface MediaStatusResponse {
  ok: boolean;
  connected?: boolean;
  provider?: string;
  mode?: 'authenticated' | 'public';
  hasApiKey?: boolean;
  watermarkDownloadAvailable?: boolean;
  error?: string;
}
