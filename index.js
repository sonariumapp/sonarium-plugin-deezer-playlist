// config

const PROVIDER_ID = 'deezer-playlist';
const PROVIDER_NAME = 'Deezer Playlists';
const API_BASE = 'https://api.deezer.com';
const TRACK_URL_BASE = 'https://www.deezer.com/track';
const MAX_TRACKS = 1000;

// deezer playlist links may carry a locale segment, tracking query or hash.
// only https on deezer.com with a numeric playlist id is accepted; share
// links, track/album/artist pages and other hosts are not.
const PLAYLIST_URL =
  /^https:\/\/(?:www\.)?deezer\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?playlist\/(\d+)(?:[?#][^\s]*)?$/;

const ARTWORK_SIZES = [
  ['picture_xl', 1000],
  ['picture_big', 500],
  ['picture_medium', 250],
  ['picture_small', 56],
  ['picture'],
];

// mappers

const text = (value) => (typeof value === 'string' ? value.trim() : '');

const playlistIdFromUrl = (url) => {
  const match = typeof url === 'string' ? url.trim().match(PLAYLIST_URL) : null;
  if (!match) {
    throw new Error(`Not a Deezer playlist URL: ${url}`);
  }
  return match[1];
};

const matchesUrl = (url) =>
  typeof url === 'string' && PLAYLIST_URL.test(url.trim());

const trackId = (value) => {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return String(value);
  }
  const id = text(value);
  return /^\d+$/.test(id) ? id : '';
};

const artworkFromPayload = (payload) => {
  const seen = new Set();
  const items = [];
  for (const [field, size] of ARTWORK_SIZES) {
    const url = text(payload?.[field]);
    if (!url || seen.has(url)) {
      continue;
    }
    seen.add(url);
    const artwork = { url, purpose: 'cover' };
    if (size) {
      artwork.width = size;
      artwork.height = size;
    }
    items.push(artwork);
  }
  return items.length > 0 ? { items } : undefined;
};

const mapTrackItem = (entry, addedAtIso) => {
  if (!entry || entry.readable === false) {
    return null;
  }
  if (text(entry.type) && text(entry.type) !== 'track') {
    return null;
  }
  const id = trackId(entry.id);
  const title = text(entry.title) || text(entry.title_short);
  if (!id || !title) {
    return null;
  }
  const duration = Number(entry.duration);
  const artistName = text(entry.artist?.name);
  return {
    id: `deezer-track-${id}`,
    addedAtIso,
    track: {
      title,
      artists: [{ name: artistName || 'Unknown artist', roles: ['main'] }],
      durationMs:
        Number.isFinite(duration) && duration > 0
          ? duration * 1000
          : undefined,
      source: {
        provider: 'deezer',
        id,
        url: `${TRACK_URL_BASE}/${id}`,
      },
    },
  };
};

const mapPlaylist = (payload, id, url, entries, now) => ({
  id,
  name: text(payload.title) || 'Deezer playlist',
  createdAtIso: now,
  lastModifiedIso: now,
  origin: { provider: PROVIDER_ID, id, url },
  isReadOnly: true,
  artwork: artworkFromPayload(payload),
  items: entries.map((entry) => mapTrackItem(entry, now)).filter(Boolean),
});

// payload checks

const apiErrorMessage = (error) => {
  if (!error || typeof error !== 'object') {
    return '';
  }
  const message = text(error.message);
  if (!message) {
    return '';
  }
  const code = Number(error.code);
  return Number.isFinite(code) ? `${message} (code ${code})` : message;
};

const readJson = async (response, httpMessage, jsonMessage) => {
  if (!response.ok) {
    throw new Error(`${httpMessage}: HTTP ${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(jsonMessage);
  }
};

const assertPlaylistPayload = (payload) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Deezer playlist payload was not an object');
  }
  if (payload.error) {
    const message = apiErrorMessage(payload.error);
    throw new Error(
      message
        ? `Deezer playlist request failed: ${message}`
        : 'Deezer playlist request failed: Deezer returned an error',
    );
  }
  const type = text(payload.type);
  if (type && type !== 'playlist') {
    throw new Error(`Deezer API returned type "${type}", not a playlist`);
  }
  if (!payload.tracks || !Array.isArray(payload.tracks.data)) {
    throw new Error('Deezer playlist payload did not contain a track list');
  }
};

const nextPageUrl = (value) => {
  const url = text(value);
  if (!url) {
    return '';
  }
  if (!url.startsWith(`${API_BASE}/`)) {
    throw new Error('Deezer playlist pagination returned an unexpected URL');
  }
  return url;
};

const collectTrackEntries = async (api, payload) => {
  const entries = payload.tracks.data.slice();
  let next = nextPageUrl(payload.tracks.next);
  const seen = new Set();

  while (next && entries.length < MAX_TRACKS) {
    if (seen.has(next)) {
      throw new Error('Deezer playlist pagination looped');
    }
    seen.add(next);
    const response = await api.Http.fetch(next);
    const page = await readJson(
      response,
      'Deezer playlist page request failed',
      'Deezer playlist page response was not valid JSON',
    );
    if (page?.error) {
      const message = apiErrorMessage(page.error);
      throw new Error(
        message
          ? `Deezer playlist page request failed: ${message}`
          : 'Deezer playlist page request failed: Deezer returned an error',
      );
    }
    if (!page || !Array.isArray(page.data)) {
      throw new Error('Deezer playlist page payload did not contain track data');
    }
    entries.push(...page.data);
    next = nextPageUrl(page.next);
  }

  return entries.slice(0, MAX_TRACKS);
};

// provider

const createProvider = (api) => ({
  id: PROVIDER_ID,
  kind: 'playlists',
  name: PROVIDER_NAME,
  matchesUrl,

  fetchPlaylistByUrl: async (url) => {
    const trimmed = text(url);
    const id = playlistIdFromUrl(trimmed);
    const response = await api.Http.fetch(`${API_BASE}/playlist/${id}`);
    const payload = await readJson(
      response,
      'Deezer playlist request failed',
      'Deezer playlist response was not valid JSON',
    );
    assertPlaylistPayload(payload);
    const entries = await collectTrackEntries(api, payload);
    return mapPlaylist(payload, id, trimmed, entries, new Date().toISOString());
  },
});

const plugin = {
  onEnable(api) {
    api.Providers.register(createProvider(api));
    api.Logger.info(`${PROVIDER_NAME} enabled`);
  },
  onDisable(api) {
    api.Providers.unregister(PROVIDER_ID);
    api.Logger.info(`${PROVIDER_NAME} disabled`);
  },
};

export { createProvider, matchesUrl, playlistIdFromUrl };
export default plugin;
