# deezer playlists

a read-only playlist import plugin for sonarium. paste a public deezer playlist
link and get its track list as a local playlist.

- reads the public api at `api.deezer.com/playlist/<id>`. no oauth, no account,
  no api key
- keeps titles, artists, durations and the playlist cover
- skips tracks deezer marks unreadable, plus entries without an id or title
- follows `next` pagination, capped at 1000 tracks
- tracks are metadata only: sonarium matches them against your streaming
  providers when you play the playlist
- contacts only `api.deezer.com`, through `api.Http.fetch`

## install

install **deezer playlists** from the sonarium plugin store. the playlists
provider shows up in the playlist import flow; paste a link there.

## supported links

```text
https://www.deezer.com/playlist/<id>
https://deezer.com/playlist/<id>
https://www.deezer.com/<locale>/playlist/<id>
```

query strings such as `?utm_source=deezer` are fine. share links, other hosts
and links to tracks, albums, artists or profiles are rejected.

## development

```sh
node --test
node scripts/live-import.mjs [playlist-url]
```

plain esm, no build step. the entry point is `index.js`. the live script is not
part of the test suite; it imports a real playlist through a fake `api.Http`
that calls global `fetch`.

## notes

deezer's public api has no stability guarantee and can change without notice.
the import is read-only: the plugin never writes to deezer and never asks for a
login. a playlist longer than 1000 tracks is truncated at that cap.

## privacy

the plugin sends only the playlist id to deezer, as part of the api url. it
does not send a user id, device id, library contents or listening history.

## trademarks

deezer is a trademark of deezer s.a. this plugin is not affiliated with or
endorsed by deezer.

## license

AGPL-3.0-only.
