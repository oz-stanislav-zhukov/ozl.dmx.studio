# Studio accounts

Small Node 24 service behind `ny27.ozliginus.com/api/studio/v1`. It listens on
loopback only, uses its own SQLite file and has no dependencies. NY27 forwards
the route in `server/studioAccounts.js`.

Studio seals settings, the show, NY27 keys and the console SSH key on the
computer (AES-256-GCM; the key is wrapped by a scrypt key from the password and
by a recovery code). The server stores ciphertext, a login proof, the profile
(login, nickname, name, avatar) and device names.

Covers and keys of played tracks live in `covers` (by title and artist); the key only
colours the drawn cover on the site.

The account also keeps a play history in plain form: title, artist, start and
how long a track really played (30 seconds or more), grouped into sets.
`GET /people/:nickname` shows it with the nickname, name and avatar, but only
while the owner keeps the page open. The sign-in name is never shown.

- Run: `STUDIO_DATA_DIR=/abs/path STUDIO_PORT=4180 node index.js`
- One-time registration code: `STUDIO_DATA_DIR=/abs/path node invite.js [days]`
- Tests: `node --test test/*.test.js`
- The site's nginx accepts about 16 KB per request, so larger bodies come in
  pieces through `POST /parts`. The last 20 versions per account are kept.
