export type MediaType = 'movie' | 'series';

export type CatalogSort = 'RECOMMEND' | 'HOTTEST' | 'LATEST' | 'RATING';

export interface MovieBoxItem {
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
  duration: number | null;
}

export interface MovieBoxDub {
  subject_id: string;
  lang_name: string;
  language: string | null;
}

export interface MovieBoxDetail {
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
  cover: string | null;
  detail_path: string;
  dubs: MovieBoxDub[];
}

export interface MovieBoxSeason {
  season: number;
  episode_count: number;
  resolutions: unknown[];
}

export interface MovieBoxEpisodesResponse {
  subject_id: string;
  seasons: MovieBoxSeason[];
}

export interface MovieBoxStream {
  source: string;
  format: string;
  quality: string;
  quality_value: number;
  resolution_tag: string;
  url: string;
  size_mb: number;
  codec: string | null;
  duration_sec: number | null;
  is_stub: boolean;
  decoded_policy_url?: string | null;
  has_sign_cookie?: boolean;
}

export interface MovieBoxStreamsResponse {
  subject_id: string;
  season: number;
  episode: number;
  count: number;
  streams: MovieBoxStream[];
}

export interface MovieBoxCaption {
  id: string;
  language: string;
  code: string;
  url: string;
  size: number | null;
}

export interface MovieBoxCaptionsResponse {
  subject_id: string;
  season: number;
  episode: number;
  count: number;
  captions: MovieBoxCaption[];
}

export interface MovieBoxSuggestion {
  title: string;
  slug: string | null;
  subject_id: string;
  type: 'Movie' | 'Series' | null;
}

export interface MovieBoxHomeSection {
  title: string;
  items: MovieBoxItem[];
}

export interface MovieBoxHomeResponse {
  banners: MovieBoxItem[];
  sections: MovieBoxHomeSection[];
}

export interface MovieBoxCatalogResponse {
  page: number;
  per_page: number;
  total: number;
  items: MovieBoxItem[];
}

export interface MovieBoxSearchResponse {
  query: string;
  page: number;
  count: number;
  results: MovieBoxItem[];
}

export interface MovieBoxStatusResponse {
  ok: boolean;
  version?: string;
  error?: string;
}
