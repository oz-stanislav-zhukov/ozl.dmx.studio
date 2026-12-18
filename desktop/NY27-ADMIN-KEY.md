# NY27 admin key (Windows Studio)

In the Windows app, open **Settings → NY27 access → Song request admin key**.
Create a separate key in NY27 admin after signing in with your existing password.
Paste it in Studio and choose **Save and sign in**. The password, OBS stream key
and Now Playing publisher key are separate; none can be used here.

Studio checks the key with NY27 before saving it. The key is never displayed
again. It is encrypted using Electron safeStorage backed by Windows under the
current Studio profile and never included in the bridge config or logs. If OS
protection is unavailable, Studio does not save it. The browser and macOS
continue to open the ordinary password login.

The main process sends the key only to the fixed HTTPS NY27 Studio-session
endpoint, without redirects. The response must confirm the orders scope and
issue a new host-only, Secure, HttpOnly, SameSite=Strict Studio cookie. The
remote admin window has no preload and uses an isolated in-memory session.
Opening it after restarting Studio restores sign-in from the saved key.
An unaccepted key does not replace the previously saved key.

**Remove from this PC** forgets the protected copy and ends the dedicated
Studio session. If NY27 is offline, Studio can still remove the local key and
cookie. This does not change the password, sign out its separate session or
revoke the key on other computers. Revoke a device key in NY27 admin.

## Offline verification

- `node --test desktop/test/ny27-admin-key.test.cjs`
- Compile the web app into a unique temporary `dist` and prepare an empty
  `profile` alongside it. Use an `ozl-ny27-key-qa-<hex>` directory directly
  under the OS temp directory.
- Generate a synthetic local TLS certificate/key as `fixture-cert.pem` and
  `fixture-key.pem` in that directory, without installing a certificate.
  Set `OZL_NY27_ADMIN_QA` to the directory and run the pinned Windows
  Electron executable with `desktop/test/ny27-admin-electron-smoke.cjs`.
  The fixture uses only loopback and trusts just the generated certificate in
  that isolated test session. It does not use a production key or endpoint.

The NY27 backend must support the dedicated Studio session exchange and key
management. This feature alone does not deploy or enable those routes.
