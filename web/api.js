/**
 * IMAGINE Photo Organizer - API & Data Normalization Module
 * Pure Vanilla JavaScript (Offline-ready, no dependencies)
 */

import { t, getLocaleCode, getMonthName as i18nGetMonthName } from './i18n.js';

export const API_TOKEN_STORAGE_KEY = 'imagine_api_token';

export function getApiToken() {
  try {
    return localStorage.getItem(API_TOKEN_STORAGE_KEY) || '';
  } catch (_) {
    return '';
  }
}

export function setApiToken(token) {
  const value = typeof token === 'string' ? token.trim() : '';
  try {
    if (value) {
      localStorage.setItem(API_TOKEN_STORAGE_KEY, value);
    } else {
      localStorage.removeItem(API_TOKEN_STORAGE_KEY);
    }
  } catch (_) {
    // A browser may disable storage; requests will simply be sent without a token.
  }
  return value;
}

export function clearApiToken() {
  setApiToken('');
}

export function getAuthHeaders() {
  const token = getApiToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function parseJsonResponse(res) {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text || !text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    const err = new Error(`Invalid JSON response (${res.status} ${res.statusText}): ${text.slice(0, 100)}`);
    err.status = res.status;
    throw err;
  }
}

export const api = {
  async get(endpoint, params = {}, options = {}) {
    const url = new URL(endpoint, window.location.origin);
    Object.keys(params).forEach(k => {
      const val = params[k];
      if (val !== undefined && val !== null && val !== '') {
        if (Array.isArray(val)) {
          val.forEach(item => {
            if (item !== undefined && item !== null && item !== '') {
              url.searchParams.append(k, item);
            }
          });
        } else {
          url.searchParams.append(k, val);
        }
      }
    });
    const fetchOpts = { headers: getAuthHeaders() };
    if (options && options.signal) {
      fetchOpts.signal = options.signal;
    }
    const res = await fetch(url.toString(), fetchOpts);
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      const error = new Error(err.error || 'Request failed');
      error.status = res.status;
      error.statusText = res.statusText;
      throw error;
    }
    return parseJsonResponse(res);
  },

  async post(endpoint, data = {}, options = {}) {
    const fetchOpts = {
      method: 'POST',
      headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    };
    if (options && options.signal) {
      fetchOpts.signal = options.signal;
    }
    const res = await fetch(endpoint, fetchOpts);
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      const error = new Error(err.error || 'Request failed');
      error.status = res.status;
      error.statusText = res.statusText;
      throw error;
    }
    return parseJsonResponse(res);
  },

  async del(endpoint, data = null, options = {}) {
    const fetchOpts = { method: 'DELETE', headers: getAuthHeaders() };
    if (options && options.signal) {
      fetchOpts.signal = options.signal;
    }
    if (data !== null && data !== undefined) {
      fetchOpts.headers = { ...getAuthHeaders(), 'Content-Type': 'application/json' };
      fetchOpts.body = JSON.stringify(data);
    }
    const res = await fetch(endpoint, fetchOpts);
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      const error = new Error(err.error || 'Delete failed');
      error.status = res.status;
      error.statusText = res.statusText;
      throw error;
    }
    return parseJsonResponse(res);
  }
};

// --- Utility Functions ---
export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function numeric(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.max(0, Math.min(Math.floor(Math.log(value) / Math.log(k)), sizes.length - 1));
  return parseFloat((value / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

export function formatDate(timestamp) {
  const ts = numeric(timestamp);
  if (ts === null || ts === 0) return t('unknown_date');
  const d = new Date(ts * 1000);
  return d.toLocaleDateString(getLocaleCode(), {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

export function formatDateTime(timestamp) {
  const ts = numeric(timestamp);
  if (ts === null || ts === 0) return t('unknown_date');
  const d = new Date(ts * 1000);
  return d.toLocaleString(getLocaleCode(), {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function formatExposureTime(sec) {
  const s = numeric(sec);
  if (s === null || s <= 0) return '';
  if (s >= 1) return s.toFixed(1) + 's';
  const fraction = Math.round(1 / s);
  return `1/${fraction}s`;
}

export function formatDuration(seconds) {
  const s = numeric(seconds);
  if (s === null || s <= 0) return '0:00';
  const totalSec = Math.round(s);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const padSec = secs < 10 ? `0${secs}` : `${secs}`;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    const padMin = remMins < 10 ? `0${remMins}` : `${remMins}`;
    return `${hrs}:${padMin}:${padSec}`;
  }
  return `${mins}:${padSec}`;
}

export function getMonthName(monthNumber) {
  return i18nGetMonthName(monthNumber);
}

export function hasValidGps(item) {
  if (!item || !item.exif || !item.exif.has_gps) return false;
  const lat = numeric(item.exif.latitude);
  const lon = numeric(item.exif.longitude);
  return lat !== null && lon !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

// --- Response Schema Validation & Normalization ---
export function normalizeExif(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const lat = numeric(raw.latitude);
  const lon = numeric(raw.longitude);
  return {
    ...raw,
    has_gps: Boolean(raw.has_gps),
    ...(lat !== null ? { latitude: lat } : {}),
    ...(lon !== null ? { longitude: lon } : {})
  };
}

export function normalizeTag(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number(raw.id);
  if (!Number.isFinite(id)) return null;
  return {
    ...raw,
    id,
    name: String(raw.name || ''),
    category: typeof raw.category === 'string' ? raw.category : 'keyword',
    parent_id: raw.parent_id != null ? Number(raw.parent_id) : null,
    media_count: Number.isFinite(Number(raw.media_count)) ? Number(raw.media_count) : 0,
    cover_media_id: raw.cover_media_id != null ? Number(raw.cover_media_id) : null,
    explicit_cover_media_id: raw.explicit_cover_media_id != null ? Number(raw.explicit_cover_media_id) : null,
    cover_hash: typeof raw.cover_hash === 'string' ? raw.cover_hash : '',
    first_date: raw.first_date != null && Number.isFinite(Number(raw.first_date)) ? Number(raw.first_date) : null,
    last_date: raw.last_date != null && Number.isFinite(Number(raw.last_date)) ? Number(raw.last_date) : null
  };
}

export function normalizeAlbum(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number(raw.id);
  if (!Number.isFinite(id)) return null;
  return {
    ...raw,
    id,
    name: String(raw.name || ''),
    description: String(raw.description || ''),
    is_smart: Boolean(raw.is_smart),
    query_json: typeof raw.query_json === 'string' ? raw.query_json : '',
    cover_media_id: raw.cover_media_id != null ? Number(raw.cover_media_id) : null,
    item_count: Number.isFinite(Number(raw.item_count)) ? Number(raw.item_count) : 0,
    created_at: Number.isFinite(Number(raw.created_at)) ? Number(raw.created_at) : 0
  };
}

export function normalizeTimelineEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const year = Number(raw.year);
  const month = Number(raw.month);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return null;
  return {
    ...raw,
    year,
    month,
    count: Number.isFinite(Number(raw.count)) ? Number(raw.count) : 0,
    event_tag_ids: Array.isArray(raw.event_tag_ids) ? raw.event_tag_ids.filter(Number.isInteger) : [],
    place_tag_ids: Array.isArray(raw.place_tag_ids) ? raw.place_tag_ids.filter(Number.isInteger) : []
  };
}

export function normalizeCatalogStats(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      total_media: 0,
      total_photos: 0,
      total_videos: 0,
      total_audio: 0,
      total_picks: 0,
      total_rejects: 0,
      total_not_rejects: 0,
      total_unrated: 0,
      total_duration: 0,
      total_size_bytes: 0,
      total_tags: 0,
      total_albums: 0,
      earliest_date: 0,
      latest_date: 0,
      total_duplicates: 0
    };
  }
  return {
    ...raw,
    total_media: Number.isFinite(Number(raw.total_media)) ? Number(raw.total_media) : 0,
    total_photos: Number.isFinite(Number(raw.total_photos)) ? Number(raw.total_photos) : 0,
    total_videos: Number.isFinite(Number(raw.total_videos)) ? Number(raw.total_videos) : 0,
    total_audio: Number.isFinite(Number(raw.total_audio)) ? Number(raw.total_audio) : 0,
    total_picks: Number.isFinite(Number(raw.total_picks)) ? Number(raw.total_picks) : 0,
    total_rejects: Number.isFinite(Number(raw.total_rejects)) ? Number(raw.total_rejects) : 0,
    total_not_rejects: Number.isFinite(Number(raw.total_not_rejects)) ? Number(raw.total_not_rejects) : 0,
    total_unrated: Number.isFinite(Number(raw.total_unrated)) ? Number(raw.total_unrated) : 0,
    total_duration: Number.isFinite(Number(raw.total_duration)) ? Number(raw.total_duration) : 0,
    total_size_bytes: Number.isFinite(Number(raw.total_size_bytes)) ? Number(raw.total_size_bytes) : 0,
    total_tags: Number.isFinite(Number(raw.total_tags)) ? Number(raw.total_tags) : 0,
    total_albums: Number.isFinite(Number(raw.total_albums)) ? Number(raw.total_albums) : 0,
    earliest_date: Number.isFinite(Number(raw.earliest_date)) ? Number(raw.earliest_date) : 0,
    latest_date: Number.isFinite(Number(raw.latest_date)) ? Number(raw.latest_date) : 0,
    total_duplicates: Number.isFinite(Number(raw.total_duplicates)) ? Number(raw.total_duplicates) : 0
  };
}

export function normalizeImportProgress(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      is_running: false,
      total_files: 0,
      processed_files: 0,
      imported_files: 0,
      skipped_files: 0,
      failed_files: 0,
      current_file: ''
    };
  }
  return {
    ...raw,
    is_running: Boolean(raw.is_running),
    total_files: Number.isFinite(Number(raw.total_files)) ? Number(raw.total_files) : 0,
    processed_files: Number.isFinite(Number(raw.processed_files)) ? Number(raw.processed_files) : 0,
    imported_files: Number.isFinite(Number(raw.imported_files)) ? Number(raw.imported_files) : 0,
    skipped_files: Number.isFinite(Number(raw.skipped_files)) ? Number(raw.skipped_files) : 0,
    failed_files: Number.isFinite(Number(raw.failed_files)) ? Number(raw.failed_files) : 0,
    current_file: String(raw.current_file || '')
  };
}

export function normalizeMediaItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number(raw.id);
  if (!Number.isFinite(id)) return null;

  const rating = Number.isInteger(raw.rating) ? (raw.rating >= 0 && raw.rating <= 5 ? raw.rating : 0) : 0;
  const flag = [-1, 0, 1].includes(raw.flag) ? raw.flag : 0;
  const exif = raw.exif && typeof raw.exif === 'object' && !Array.isArray(raw.exif) ? normalizeExif(raw.exif) : {};

  return {
    ...raw,
    id,
    media_type: typeof raw.media_type === 'string' ? raw.media_type : 'photo',
    file_name: typeof raw.file_name === 'string' ? raw.file_name : String(raw.file_name || ''),
    file_path: typeof raw.file_path === 'string' ? raw.file_path : '',
    file_size: Number.isFinite(Number(raw.file_size)) ? Number(raw.file_size) : 0,
    file_modified_time: Number.isFinite(Number(raw.file_modified_time)) ? Number(raw.file_modified_time) : 0,
    content_hash: typeof raw.content_hash === 'string' ? raw.content_hash : '',
    width: Number.isFinite(Number(raw.width)) ? Number(raw.width) : 0,
    height: Number.isFinite(Number(raw.height)) ? Number(raw.height) : 0,
    duration: Number.isFinite(Number(raw.duration)) ? Number(raw.duration) : 0,
    date_taken: Number.isFinite(Number(raw.date_taken)) ? Number(raw.date_taken) : 0,
    audio_artist: typeof raw.audio_artist === 'string' ? raw.audio_artist : '',
    audio_title: typeof raw.audio_title === 'string' ? raw.audio_title : '',
    audio_album: typeof raw.audio_album === 'string' ? raw.audio_album : '',
    audio_genre: typeof raw.audio_genre === 'string' ? raw.audio_genre : '',
    codec: typeof raw.codec === 'string' ? raw.codec : '',
    bitrate: Number.isFinite(Number(raw.bitrate)) ? Number(raw.bitrate) : 0,
    channels: Number.isFinite(Number(raw.channels)) ? Number(raw.channels) : 0,
    sample_rate: Number.isFinite(Number(raw.sample_rate)) ? Number(raw.sample_rate) : 0,
    rating,
    flag,
    exif,
    thumb_small: typeof raw.thumb_small === 'string' ? raw.thumb_small : '',
    thumb_large: typeof raw.thumb_large === 'string' ? raw.thumb_large : '',
    caption: typeof raw.caption === 'string' ? raw.caption : '',
    created_at: Number.isFinite(Number(raw.created_at)) ? Number(raw.created_at) : 0,
    updated_at: Number.isFinite(Number(raw.updated_at)) ? Number(raw.updated_at) : 0,
    _cacheBuster: raw._cacheBuster || null,
    tags: Array.isArray(raw.tags) ? raw.tags.map(normalizeTag).filter(Boolean) : []
  };
}

export function getOriginalMediaUrl(item, cacheBuster = null) {
  if (!item || !item.id) return '';
  const buster = cacheBuster !== null
    ? cacheBuster
    : (item._cacheBuster || (item.updated_at && item.created_at && item.updated_at > item.created_at ? item.updated_at : ''));
  return buster ? `/api/photos/${item.id}/original?t=${encodeURIComponent(buster)}` : `/api/photos/${item.id}/original`;
}
