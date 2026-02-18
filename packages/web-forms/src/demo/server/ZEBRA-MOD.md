# Zebra Modifications for Web Forms Server Integration

This document lists the incompatibilities between Zebra's current Enketo integration and the Web Forms server API, along with the changes needed on each side.

---

## Incompatibilities

### 1. Endpoint paths differ

| What | Zebra sends | Web Forms server expects |
|------|-------------|------------------------|
| Survey | `POST /api_v2/survey/all` | `POST /api/v2/survey` |
| Instance | `POST /api_v2/instance` | `POST /api/v2/instance` |

Zebra uses `/api_v2/` (underscore) while the Web Forms server uses `/api/v2/` (slash). The survey path also has a trailing `/all`.

**Fix (Web Forms server):** Add route aliases in `server/index.mjs` so both path styles are accepted:

```js
app.post('/api_v2/survey/all', surveyHandler);
app.post('/api_v2/instance', instanceHandler);
```

### 2. Content-Type: form-urlencoded vs JSON

Zebra uses `clj-http`'s `:form-params`, which sends `application/x-www-form-urlencoded`. The Web Forms server already has `express.urlencoded({ extended: true })`, so **this works as-is** for flat fields.

However, `instance_attachments` is an issue (see item 5 below).

### 3. Basic Auth (server-to-server)

Zebra sends HTTP Basic Authentication when calling the Enketo API:

```
Authorization: Basic <base64(enketo-api-key:)>
```

The Web Forms server currently has **no authentication** on its API endpoints. For staging this is acceptable. For production, optionally add API key validation.

### 3b. Per-user auth (`__enketo` cookie)

Zebra sets a **per-user `__enketo` cookie** on the Enketo/Web Forms domain. This cookie contains a **JWT** (signed with a shared `JWT_SECRET_KEY`, HS256) that wraps the user's API token. When Enketo (or the Web Forms proxy) makes requests to Ona Data, it forwards this cookie. Ona Data's `EnketoTokenAuthentication` (authentication.py:194-224) decodes the JWT and authenticates the user.

The Web Forms server proxy now **forwards the `__enketo` cookie from the browser** rather than using a static env var. This means each user is authenticated individually, and private forms work correctly.

### 4. Response fields for survey endpoint

| Field | Zebra expects | Web Forms returns |
|-------|--------------|-------------------|
| `offline_url` | Yes (used for webform link) | No |
| `preview_url` | Yes (used for preview mode) | No |
| `single_once_url` | Yes (displayed in modal) | No |
| `url` | No | Yes |

Zebra's `generate-enketo-urls` (datasets.clj:423-424) destructures `offline_url` and `preview_url` from the response. The `enketo-links-modal` (submit_data.cljs:213) also displays `single_once_url`.

For the edit flow, Zebra reads `edit_url` — which **matches** the Web Forms server response.

**Fix (Web Forms server):** Return Enketo-compatible field names from the survey endpoint:

```json
{
  "url": "...",
  "offline_url": "...",
  "preview_url": "...",
  "single_once_url": "..."
}
```

All four can point to the same URL since Web Forms has no separate offline/preview/single-submission modes.

### 5. Attachment format mismatch

Zebra sends attachments as flat form-urlencoded fields using bracket notation:

```
instance_attachments[photo.jpg]=https://server/path/to/photo.jpg
instance_attachments[doc.pdf]=https://server/path/to/doc.pdf
```

With `express.urlencoded({ extended: true })`, Express will parse this into a nested object:

```json
{ "instance_attachments": { "photo.jpg": "https://...", "doc.pdf": "https://..." } }
```

**This works as-is** because `extended: true` uses the `qs` library which supports bracket notation.

### 6. Zebra does not send `return_url`

Zebra handles the post-edit redirect server-side (datasets.clj:533) — it never sends `return_url` to Enketo. After editing, the user is redirected back to Zebra's own page.

Since the Web Forms server sets `returnUrl: ''` when `return_url` is absent, the SPA will call `clearFormCallback` instead of redirecting. **This is fine** — but Zebra must handle the post-submission flow differently if it opens Web Forms in a new tab.

**No immediate fix needed** — Zebra's existing redirect flow at `/enketo/` will continue to work if it opens the `edit_url` in the same window.

### 7. Zebra pre-sets Enketo's Redis cache

Before calling Enketo, Zebra calls `preset-enketo-redis-data` (datasets.clj:376-398) to write `openRosaId` and `openRosaServer` into Redis so Enketo can find the form. The Web Forms server doesn't use Redis — it receives `server_url` directly in the POST body and passes it through as a query param.

**No fix needed** — this Redis pre-seeding can be left in place (it's a no-op if Enketo Redis isn't running) or removed. The Web Forms server ignores it.

### 8. `server_url` format

Zebra constructs `server_url` pointing to its own `/enketo/<form-id>` endpoint which serves as an OpenRosa-compatible proxy:

```
https://ona.io/enketo/<form-id>                      # new submission
https://ona.io/enketo/<form-id>/<submission-id>       # editing
```

The Web Forms server passes this `server_url` through to the SPA, which uses it to call `/ona-api/<path>` (the reverse proxy). The proxy then forwards to `OPENROSA_SERVER_URL`.

**Issue:** The SPA will call `/ona-api/enketo/<form-id>/formList`, which the proxy rewrites to `https://stage-api.ona.io/enketo/<form-id>/formList`. This only works if `OPENROSA_SERVER_URL` matches the server that Zebra's `/enketo/` routes are on.

**Fix (Web Forms server or deployment):** Set `OPENROSA_SERVER_URL` to the Zebra/Ona Data server (e.g. `https://ona.io`), not the raw API server. The proxy will then correctly forward to Zebra's OpenRosa endpoints.

---

## Summary of Required Changes

### Web Forms server changes (recommended)

In `packages/web-forms/src/demo/server/index.mjs`:

1. **Add Zebra-compatible route aliases:**
   ```js
   // Zebra uses /api_v2/ (underscore) paths
   app.post('/api_v2/survey/all', surveyHandler);
   app.post('/api_v2/instance', instanceHandler);
   ```

2. **Return Enketo-compatible response fields from survey endpoint:**
   ```js
   return res.json({
     url,
     offline_url: url,
     preview_url: url,
     single_once_url: url,
   });
   ```

3. **Forward per-user `__enketo` cookie** from the browser to the OpenRosa proxy (instead of a static env var). *(Already done.)*

4. **Optional: Add API key authentication middleware for the POST endpoints.**

### Zebra changes (none required for basic flow)

Zebra should work with the Web Forms server without code changes, provided:
- The Web Forms server adds the route aliases and response fields above
- `OPENROSA_SERVER_URL` is set to the Zebra/Ona Data server host
- The `enketo-domain` config in Zebra is pointed to the Web Forms server

### Deployment checklist

- [ ] Set `enketo-domain` in Zebra config to the Web Forms server host
- [ ] Set `OPENROSA_SERVER_URL` to the Zebra/Ona Data server (e.g. `https://ona.io`)
- [ ] Set `OPENROSA_SERVER_HOST` to match (e.g. `ona.io`)
- [ ] Ensure Zebra sets the `__enketo` JWT cookie on the Web Forms server domain (same mechanism as with Enketo)
- [ ] Optionally set `ENKETO_API_KEY` for the Web Forms server to validate Zebra's Basic Auth on POST endpoints
