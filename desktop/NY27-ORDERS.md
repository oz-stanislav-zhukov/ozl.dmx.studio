# NY27 requests in Windows Studio

Open **Заказы NY27 / NY27 requests** in the full Windows desktop application.
Set the dedicated Studio orders key in **Settings → NY27 access** first.
The older website button is a fallback only; the native queue is not
available in a plain browser, the macOS build, or the Mac light-operator gateway.

The native view uses the official NY27 orders API. Changes are explicit:
**Played**, **Remove from queue** (reversible `canceled`), and **Return to queue**
(`queued`). History comes from server status, not from local files or the
already-playing publisher. Archive and hard delete are not native actions.
Requests archived separately on the website do not appear in the native list.

## Authorization and failure behavior

- The protected Windows key stays in the existing DPAPI vault. The renderer
  gets only the typed result, not the key, cookie, CSRF value, URL or response
  body. A separate nonpersistent orders partition never opens a window; the
  ordinary fallback window's password login cannot authorize these calls.
- A fresh official `/api/admin/session` must confirm a Studio session scoped
  to orders before a list or patch; list rows are projected to bounded order
  fields only. The fixed HTTPS origin, trusted Studio top frame, server
  revision, and CSRF are all validated.
- PATCH is sent via one verified HTTPS connection without redirects or
  replay. The Electron/Chromium network layer retried a committed PATCH in a
  socket-drop test; it is therefore intentionally limited to the read and
  session exchange paths. No arbitrary method or URL is sent by the renderer.
- If a write loses its reply, **refresh the queue**. The server may already
  have applied it. Studio does not retry and will not accept another stale
  write until the authoritative list has been read. Removing or replacing
  the local admin key cancels pending work and drops the native session; the
  existing password session is separate.

This code requires a compatible deployed NY27 site supporting the
orders-scoped Studio sessions (verified against sealed R10 offline).
It does not deploy NY27, issue a production key, sign into the live site,
or control the light, Numark, the webcast, or Now Playing.

## Offline verification

Run in the local Studio project:

~~~powershell
node --test desktop/test/ny27-orders.test.cjs desktop/test/ny27-admin-key.test.cjs
~~~

For the real Electron test use a disposable `ozl-ny27-orders-ipc-<hex>`
directory under Windows TEMP. Place the SHA-verified R10 archive as
`sealed-r10.zip` and extract it to `unpacked`. Provision a synthetic TLS
certificate with `127.0.0.1` in SAN as `fixture-cert.pem` and
`fixture-key.pem`, with no system certificate installation. Create empty
`profile` and `data` subdirectories. Optionally copy the newly built local
Studio Vue production dist to `dist` in that test directory. Set
`OZL_NY27_ORDERS_QA_STAGE` to the temporary directory and
`OZL_NY27_ORDERS_QA_NODE` to the local Node.exe; start pinned Electron 45.8.1
with `desktop/test/ny27-orders-electron-smoke.cjs`.

The test listens only on temporary loopback ports. It proves scoped login,
DPAPI, native IPC, real revision and CSRF checks, public queue privacy,
reversible removal, server conflict, a single committed PATCH with an
intentionally lost response, authoritative refresh, and revocation.
