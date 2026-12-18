# ADR-13: The web app keeps sign-in tokens on the server side

**Status:** Accepted, 2026-12-18.

## Decision
The Next.js web app signs people in with the authorisation code flow and PKCE (`openid-client`) and stores the identity provider's access and refresh tokens in an encrypted, httpOnly, SameSite=Lax cookie (A256GCM, key derived from `SESSION_SECRET`). Browser JavaScript never sees a token. Pages and Server Actions call the API from the server with the user's access token and the workspace in `X-Org-Id`. A request proxy (`src/proxy.ts`) refreshes the access token shortly before it expires and sends people without a session to sign-in.

## Why
* Tokens out of reach of browser scripts, so cross-site scripting cannot steal them.
* One origin for the browser; the API needs no browser CORS in production.
* Server Actions give working forms without a client-side API layer.

## Consequences
* `SESSION_SECRET` must be set and kept secret; rotating it signs everyone out.
* Sign-out is a POST (links cannot sign people out) and also ends the Keycloak session.
* Document downloads go through `/files/<workspace>/<document>`, which forwards to the API; the API checks access and logs it.
