import fs from 'fs';
import path from 'path';
import type { AppConfig } from '../config.js';
import type { Logger } from '../logger.js';

export interface MediaRecord {
  id: string;
  title: string;
  type: 'movie' | 'series';
  kind: 'direct' | 'hls';
  description?: string;
  posterUrl?: string;
  streamUrl: string;
  allowDownload?: boolean;
}

export interface PublicMediaItem {
  id: string;
  title: string;
  type: 'movie' | 'series';
  kind: 'direct' | 'hls';
  description?: string;
  posterUrl?: string;
  allowDownload: boolean;
}

export class MediaProviderService {
  private readonly catalogFile: string;
  private localCatalog: MediaRecord[] = [];

  constructor(private readonly config: AppConfig, private readonly logger: Logger) {
    fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
    this.catalogFile = path.resolve(config.dataDir, 'catalog.json');
    if (!this.catalogFile.startsWith(path.resolve(config.dataDir) + path.sep)) {
      throw new Error('Invalid DATA_DIR path.');
    }
    this.loadLocalCatalog();
  }

  private loadLocalCatalog(): void {
    if (!fs.existsSync(this.catalogFile)) {
      this.localCatalog = [];
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.catalogFile, 'utf8')) as unknown;
      if (!Array.isArray(parsed)) return;
      this.localCatalog = parsed.filter(
        (item): item is MediaRecord =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof (item as MediaRecord).id === 'string' &&
              typeof (item as MediaRecord).title === 'string' &&
              typeof (item as MediaRecord).streamUrl === 'string'
          )
      );
    } catch (err) {
      this.logger.warn('failed_to_load_catalog_json', { error: err });
      this.localCatalog = [];
    }
  }

  private toPublic(item: MediaRecord): PublicMediaItem {
    // Strip upstream streamUrl from public catalog responses so raw URLs remain server-side
    return {
      id: item.id,
      title: item.title,
      type: item.type === 'series' ? 'series' : 'movie',
      kind: item.kind === 'hls' ? 'hls' : 'direct',
      description: item.description,
      posterUrl: item.posterUrl,
      allowDownload: Boolean(item.allowDownload),
    };
  }

  async listCatalog(): Promise<PublicMediaItem[]> {
    if (this.config.providerBaseUrl) {
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (this.config.providerApiKey) {
          headers.Authorization = `Bearer ${this.config.providerApiKey}`;
        }
        const resp = await fetch(`${this.config.providerBaseUrl}/catalog`, {
          headers,
          signal: AbortSignal.timeout(this.config.upstreamTimeoutMs),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { items?: MediaRecord[] };
          if (Array.isArray(data.items)) {
            return data.items.map((item) => this.toPublic(item));
          }
        }
      } catch (err) {
        this.logger.warn('provider_catalog_fetch_failed', { error: err });
      }
    }
    return this.localCatalog.map((item) => this.toPublic(item));
  }

  async resolveMedia(mediaId: string): Promise<MediaRecord | null> {
    if (!/^[a-zA-Z0-9._-]{1,100}$/.test(mediaId)) return null;

    if (this.config.providerBaseUrl) {
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (this.config.providerApiKey) {
          headers.Authorization = `Bearer ${this.config.providerApiKey}`;
        }
        const resp = await fetch(
          `${this.config.providerBaseUrl}/media/${encodeURIComponent(mediaId)}`,
          {
            headers,
            signal: AbortSignal.timeout(this.config.upstreamTimeoutMs),
          }
        );
        if (resp.ok) {
          const item = (await resp.json()) as MediaRecord;
          if (item && typeof item.streamUrl === 'string' && item.streamUrl.startsWith('https://')) {
            return item;
          }
        }
      } catch (err) {
        this.logger.warn('provider_media_resolve_failed', { mediaId, error: err });
      }
    }

    return this.localCatalog.find((item) => item.id === mediaId) ?? null;
  }

  toPublicItem(record: MediaRecord): PublicMediaItem {
    return this.toPublic(record);
  }
}
