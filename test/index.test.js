import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import plugin from '../index.js';

const fixture = JSON.parse(
  await readFile(new URL('./fixtures/playlist.json', import.meta.url), 'utf8'),
);
const pageTwo = JSON.parse(
  await readFile(
    new URL('./fixtures/playlist-page-2.json', import.meta.url),
    'utf8',
  ),
);

const playlistUrl = 'https://www.deezer.com/playlist/908622995';

const fakeApi = (responseFor) => {
  const calls = [];
  let provider;
  const handler =
    typeof responseFor === 'function' ? responseFor : () => responseFor;
  const api = {
    Http: {
      fetch: async (url) => {
        calls.push(String(url));
        const result = handler(String(url));
        if (result instanceof Response) {
          return result;
        }
        if (result && typeof result === 'object' && 'body' in result) {
          const body =
            typeof result.body === 'string'
              ? result.body
              : JSON.stringify(result.body);
          return new Response(body, { status: result.status ?? 200 });
        }
        return new Response(
          typeof result === 'string' ? result : JSON.stringify(result),
        );
      },
    },
    Providers: {
      register: (value) => {
        provider = value;
      },
      unregister: () => true,
    },
    Logger: { info: () => {} },
  };
  return { api, calls, provider: () => provider };
};

const enabledProvider = (responseFor) => {
  const fake = fakeApi(responseFor);
  plugin.onEnable(fake.api);
  return { ...fake, provider: fake.provider() };
};

test('registers a playlists provider', () => {
  const { provider } = enabledProvider(fixture);
  assert.equal(provider.id, 'deezer-playlist');
  assert.equal(provider.kind, 'playlists');
  assert.equal(provider.name, 'Deezer Playlists');
  assert.equal(typeof provider.fetchPlaylistByUrl, 'function');
});

test('matches only deezer playlist urls', () => {
  const { provider } = enabledProvider(fixture);
  const accepted = [
    playlistUrl,
    'https://deezer.com/playlist/908622995',
    'https://www.deezer.com/en/playlist/908622995',
    'https://www.deezer.com/fr/playlist/908622995?utm_source=deezer',
    'https://deezer.com/en-us/playlist/908622995#tracks',
    `  ${playlistUrl}  `,
  ];
  const rejected = [
    'http://www.deezer.com/playlist/908622995',
    'https://www.deezer.com/track/116348632',
    'https://www.deezer.com/album/12047956',
    'https://www.deezer.com/artist/1',
    'https://www.deezer.com/profile/123',
    'https://link.deezer.com/s/abc123',
    'https://www.deezer.com/en/playlist/abc',
    'https://www.deezer.com/playlist/',
    'https://www.deezer.com/en/playlist/908622995/extra',
    'https://www.deezer.com/playlist/908622995/',
    'https://example.com/playlist/908622995',
    'deezer:playlist:908622995',
    '',
  ];
  for (const url of accepted) {
    assert.equal(provider.matchesUrl(url), true, url);
  }
  for (const url of rejected) {
    assert.equal(provider.matchesUrl(url), false, url);
  }
});

test('imports the playlist as a read-only playlist', async () => {
  const { provider } = enabledProvider(fixture);
  const playlist = await provider.fetchPlaylistByUrl(playlistUrl);

  assert.equal(playlist.id, '908622995');
  assert.equal(playlist.name, 'Deezer Test Playlist');
  assert.equal(playlist.isReadOnly, true);
  assert.deepEqual(playlist.origin, {
    provider: 'deezer-playlist',
    id: '908622995',
    url: playlistUrl,
  });
  assert.match(playlist.createdAtIso, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(playlist.lastModifiedIso, playlist.createdAtIso);
  assert.equal(playlist.items.length, 3);
});

test('maps titles, artists, durations and deezer ids', async () => {
  const { provider } = enabledProvider(fixture);
  const playlist = await provider.fetchPlaylistByUrl(playlistUrl);
  const [first, second] = playlist.items;

  assert.equal(first.id, 'deezer-track-116348632');
  assert.equal(first.track.title, 'Hey Jude (Remastered 2015)');
  assert.deepEqual(first.track.artists, [
    { name: 'The Beatles', roles: ['main'] },
  ]);
  assert.equal(first.track.durationMs, 429000);
  assert.deepEqual(first.track.source, {
    provider: 'deezer',
    id: '116348632',
    url: 'https://www.deezer.com/track/116348632',
  });
  assert.equal(first.addedAtIso, playlist.createdAtIso);

  assert.equal(second.track.title, 'What a Wonderful World (Remastered)');
  assert.deepEqual(second.track.artists, [
    { name: 'Louis Armstrong', roles: ['main'] },
  ]);
  assert.equal(second.track.durationMs, 140000);
});

test('skips unreadable and malformed entries', async () => {
  const { provider } = enabledProvider(fixture);
  const playlist = await provider.fetchPlaylistByUrl(playlistUrl);
  const ids = playlist.items.map((item) => item.track.source.id);

  assert.deepEqual(ids, ['116348632', '92551068', '366450991']);
});

test('carries the playlist cover art from the api', async () => {
  const { provider } = enabledProvider(fixture);
  const playlist = await provider.fetchPlaylistByUrl(playlistUrl);

  assert.equal(playlist.artwork.items.length, 5);
  assert.deepEqual(playlist.artwork.items[0], {
    url: 'https://cdn-images.dzcdn.net/images/playlist/test/1000x1000-000000-80-0-0.jpg',
    width: 1000,
    height: 1000,
    purpose: 'cover',
  });
  assert.deepEqual(playlist.artwork.items[4], {
    url: 'https://api.deezer.com/playlist/908622995/image',
    purpose: 'cover',
  });
});

test('requests the api for the extracted id', async () => {
  const { calls, provider } = enabledProvider(fixture);
  await provider.fetchPlaylistByUrl(`${playlistUrl}?utm_source=deezer`);
  assert.deepEqual(calls, ['https://api.deezer.com/playlist/908622995']);
});

test('follows next pagination', async () => {
  const nextUrl =
    'https://api.deezer.com/playlist/908622995/tracks?limit=25&index=25';
  const pageOne = structuredClone(fixture);
  pageOne.tracks.data = pageOne.tracks.data.slice(0, 2);
  pageOne.tracks.next = nextUrl;
  const { calls, provider } = enabledProvider((url) =>
    url === nextUrl ? pageTwo : pageOne,
  );

  const playlist = await provider.fetchPlaylistByUrl(playlistUrl);

  assert.deepEqual(calls, [
    'https://api.deezer.com/playlist/908622995',
    nextUrl,
  ]);
  assert.equal(playlist.items.length, 3);
  assert.equal(playlist.items[2].track.title, 'Happy Together');
});

test('stops pagination at the 1000 track cap', async () => {
  const makeTrack = (number) => ({
    id: number,
    readable: true,
    title: `Track ${number}`,
    duration: 180,
    artist: { name: 'Cap Artist' },
    type: 'track',
  });
  const makeTracks = (index) =>
    Array.from({ length: 25 }, (_, offset) =>
      makeTrack(index + offset + 1),
    );
  const makePage = (index) => ({
    ...structuredClone(fixture),
    tracks: {
      data: makeTracks(index),
      next: `https://api.deezer.com/playlist/1/tracks?limit=25&index=${index + 25}`,
    },
  });
  const { calls, provider } = enabledProvider((url) => {
    if (!url.includes('/tracks?')) {
      return makePage(0);
    }
    const index = Number(new URL(url).searchParams.get('index') ?? 0);
    return {
      data: makeTracks(index),
      next: `https://api.deezer.com/playlist/1/tracks?limit=25&index=${index + 25}`,
    };
  });

  const playlist = await provider.fetchPlaylistByUrl(
    'https://www.deezer.com/playlist/1',
  );

  assert.equal(playlist.items.length, 1000);
  assert.equal(calls.length, 40);
  assert.equal(
    calls.at(-1),
    'https://api.deezer.com/playlist/1/tracks?limit=25&index=975',
  );
});

test('rejects a non-playlist url before fetching', async () => {
  const { calls, provider } = enabledProvider(fixture);
  await assert.rejects(
    () =>
      provider.fetchPlaylistByUrl(
        'https://www.deezer.com/track/116348632',
      ),
    /Not a Deezer playlist URL/,
  );
  assert.equal(calls.length, 0);
});

test('throws on a failed api request', async () => {
  const { provider } = enabledProvider({ body: 'nope', status: 503 });
  await assert.rejects(
    () => provider.fetchPlaylistByUrl(playlistUrl),
    /Deezer playlist request failed: HTTP 503/,
  );
});

test('throws when the api response is not valid json', async () => {
  const { provider } = enabledProvider('{nope');
  await assert.rejects(
    () => provider.fetchPlaylistByUrl(playlistUrl),
    /Deezer playlist response was not valid JSON/,
  );
});

test('throws on a deezer error payload', async () => {
  const { provider } = enabledProvider({
    error: { type: 'DataException', message: 'no data', code: 800 },
  });
  await assert.rejects(
    () => provider.fetchPlaylistByUrl(playlistUrl),
    /Deezer playlist request failed: no data \(code 800\)/,
  );
});

test('throws when the payload is not a playlist', async () => {
  const { provider } = enabledProvider({
    type: 'album',
    title: 'Not a playlist',
    tracks: { data: [] },
  });
  await assert.rejects(
    () => provider.fetchPlaylistByUrl(playlistUrl),
    /Deezer API returned type "album", not a playlist/,
  );
});

test('throws when the payload has no track list', async () => {
  const { provider } = enabledProvider({ type: 'playlist', title: 'Empty' });
  await assert.rejects(
    () => provider.fetchPlaylistByUrl(playlistUrl),
    /did not contain a track list/,
  );
});

test('throws on a failed pagination request', async () => {
  const nextUrl =
    'https://api.deezer.com/playlist/908622995/tracks?limit=25&index=25';
  const pageOne = structuredClone(fixture);
  pageOne.tracks.next = nextUrl;
  const { provider } = enabledProvider((url) =>
    url === nextUrl ? { body: 'nope', status: 500 } : pageOne,
  );
  await assert.rejects(
    () => provider.fetchPlaylistByUrl(playlistUrl),
    /Deezer playlist page request failed: HTTP 500/,
  );
});

test('rejects pagination that points at another host', async () => {
  const pageOne = structuredClone(fixture);
  pageOne.tracks.next = 'https://example.com/playlist/908622995/tracks';
  const { calls, provider } = enabledProvider(pageOne);

  await assert.rejects(
    () => provider.fetchPlaylistByUrl(playlistUrl),
    /pagination returned an unexpected URL/,
  );
  assert.deepEqual(calls, ['https://api.deezer.com/playlist/908622995']);
});
