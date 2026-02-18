# Web Forms Server

A lightweight Express server that provides Enketo-compatible API endpoints for integrating Web Forms with Ona Data.

## Quick Start

```bash
# Install dependencies
cd packages/web-forms/src/demo/server && npm install

# Build the SPA (from repo root)
yarn build:demo --filter=@getodk/web-forms

# Run the server (from repo root)
OPENROSA_SERVER_URL=https://stage-api.ona.io \
OPENROSA_SERVER_HOST=stage-api.ona.io \
DIST_DIR=packages/web-forms/dist-demo \
PORT=8080 \
node packages/web-forms/src/demo/server/index.mjs
```

## Environment Variables

All environment variables are optional for local development. In production (K8s), set them via secrets/configmaps.

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `8080` | Port to listen on |
| `OPENROSA_SERVER_URL` | `https://stage-api.ona.io` | Target OpenRosa server for the reverse proxy |
| `OPENROSA_SERVER_HOST` | Derived from `OPENROSA_SERVER_URL` | `Host` header sent to the OpenRosa server |
| `BASE_URL` | _(auto-detected from request)_ | Public base URL for generated links (e.g. `https://webforms.example.com`) |
| `DIST_DIR` | `../dist-demo` (relative to server) | Path to the built SPA files |

## Authentication

The server does not manage authentication itself. Instead, it forwards the per-user `__enketo` cookie from the browser to the OpenRosa server via the `/ona-api/` reverse proxy.

The `__enketo` cookie is a JWT (signed with a shared secret, HS256) containing the user's API token. It is set by Zebra/Ona Data on the Web Forms domain. Ona Data's `EnketoTokenAuthentication` decodes the JWT to authenticate the user. This enables access to private forms without any static credentials in the server config.

## API Endpoints

### `POST /api/v2/survey`

Returns a URL to open a new form in Web Forms.

Zebra-compatible alias: `POST /api_v2/survey/all`

Accepts both `application/json` and `application/x-www-form-urlencoded`.

**Request:**

```json
{
  "server_url": "https://stage-api.ona.io/bob",
  "form_id": "my_form"
}
```

**Response:**

```json
{
  "url": "https://webforms.example.com/#/form?server_url=https%3A%2F%2Fstage-api.ona.io%2Fbob",
  "offline_url": "...",
  "preview_url": "...",
  "single_once_url": "..."
}
```

All four URL fields point to the same URL (Web Forms has no separate offline/preview modes).

### `POST /api/v2/instance`

Caches instance data for editing and returns an edit URL. Cached entries expire after 24 hours.

Zebra-compatible alias: `POST /api_v2/instance`

Accepts both `application/json` and `application/x-www-form-urlencoded` (including bracket-notation attachments like `instance_attachments[photo.jpg]=url`).

**Request:**

```json
{
  "server_url": "https://stage-api.ona.io/bob",
  "form_id": "my_form",
  "instance": "<data><name>Jane</name></data>",
  "instance_id": "uuid:abc-123",
  "instance_attachments": {
    "photo.jpg": "https://stage-api.ona.io/bob/attachments/photo.jpg"
  },
  "return_url": "https://ona.io/bob/forms/my_form"
}
```

**Response:**

```json
{
  "edit_url": "https://webforms.example.com/#/form?server_url=https%3A%2F%2Fstage-api.ona.io%2Fbob&instance_id=<cache-id>"
}
```

### `GET /api/v2/instance/:cacheId`

Retrieves cached instance data. Used internally by the Web Forms client.

**Response:**

```json
{
  "instance": "<data><name>Jane</name></data>",
  "instanceId": "uuid:abc-123",
  "instanceAttachments": {
    "photo.jpg": "https://stage-api.ona.io/bob/attachments/photo.jpg"
  },
  "returnUrl": "https://ona.io/bob/forms/my_form",
  "serverUrl": "https://stage-api.ona.io/bob"
}
```

Returns `404` if the cache entry does not exist or has expired.

### `/ona-api/*`

Reverse proxy to the OpenRosa server. Strips the `/ona-api` prefix and forwards the request with the configured `Host` header. The `__enketo` JWT cookie is forwarded from the browser request to authenticate with Ona Data on behalf of the user.

Example: `/ona-api/bob/formList` proxies to `https://stage-api.ona.io/bob/formList`.

## Frontend Integration

The Ona Data frontend (Zebra) interacts with this server using the same endpoints it previously used with Enketo. There are two flows:

### 1. New Submission (create an instance)

The frontend wants to open a blank form for the user to fill out.

```
Frontend                          Web Forms Server                   Browser
   |                                    |                              |
   |  POST /api/v2/survey               |                              |
   |  { "server_url": "https://        |                              |
   |     stage-api.ona.io/bob",         |                              |
   |    "form_id": "my_form" }          |                              |
   | ---------------------------------->|                              |
   |                                    |                              |
   |  { "url": "https://webforms.host/ |                              |
   |     #/form?server_url=https%3A    |                              |
   |     %2F%2Fstage-api.ona.io        |                              |
   |     %2Fbob" }                      |                              |
   | <----------------------------------|                              |
   |                                    |                              |
   |  Opens the returned URL ----------------------------------------->|
   |                                    |                              |
   |                                    |  SPA loads, reads server_url |
   |                                    |  from hash, fetches form via |
   |                                    |  /ona-api/bob/formList       |
   |                                    |<-----------------------------|
```

**curl example:**

```bash
curl -X POST https://webforms.host/api/v2/survey \
  -H "Content-Type: application/json" \
  -d '{"server_url": "https://stage-api.ona.io/bob", "form_id": "my_form"}'
```

The frontend then opens the returned `url` in a browser tab or iframe.

### 2. Edit Submission (edit an existing instance)

The frontend wants to open a previously submitted instance for editing.

```
Frontend                          Web Forms Server                   Browser
   |                                    |                              |
   |  POST /api/v2/instance             |                              |
   |  { "server_url": "https://        |                              |
   |     stage-api.ona.io/bob",         |                              |
   |    "form_id": "my_form",           |                              |
   |    "instance": "<data>...</data>", |                              |
   |    "instance_id": "uuid:abc-123",  |                              |
   |    "instance_attachments": {       |                              |
   |      "photo.jpg": "https://..."   |                              |
   |    },                              |                              |
   |    "return_url": "https://ona.io/ |                              |
   |      bob/forms/my_form" }          |                              |
   | ---------------------------------->|                              |
   |                                    |  Server caches instance data |
   |                                    |  with a generated cache ID   |
   |                                    |                              |
   |  { "edit_url": "https://webforms. |                              |
   |     host/#/form?server_url=...    |                              |
   |     &instance_id=<cache-id>" }     |                              |
   | <----------------------------------|                              |
   |                                    |                              |
   |  Opens the returned edit_url ------------------------------------->|
   |                                    |                              |
   |                                    |  SPA loads, detects          |
   |                                    |  instance_id param, fetches  |
   |                                    |  GET /api/v2/instance/<id>   |
   |                                    |<-----------------------------|
   |                                    |                              |
   |                                    |  Returns cached XML +        |
   |                                    |  attachment URLs + returnUrl |
   |                                    |----------------------------->|
   |                                    |                              |
   |                                    |  SPA renders form pre-filled |
   |                                    |  with instance data.         |
   |                                    |  On submit, redirects to     |
   |                                    |  return_url.                 |
```

**curl example:**

```bash
curl -X POST https://webforms.host/api/v2/instance \
  -H "Content-Type: application/json" \
  -d '{
    "server_url": "https://stage-api.ona.io/bob",
    "form_id": "my_form",
    "instance": "<data><name>Jane</name></data>",
    "instance_id": "uuid:abc-123",
    "instance_attachments": {
      "photo.jpg": "https://stage-api.ona.io/bob/attachments/photo.jpg"
    },
    "return_url": "https://ona.io/bob/forms/my_form"
  }'
```

The frontend then opens the returned `edit_url` in a browser tab or iframe. After the user submits the edited form, the browser redirects to `return_url`.

## Docker

```bash
docker build -t web-forms .
docker run -p 8080:80 \
  -e OPENROSA_SERVER_URL=https://stage-api.ona.io \
  -e OPENROSA_SERVER_HOST=stage-api.ona.io \
  web-forms
```

In Kubernetes, set environment variables via secrets/configmaps instead of passing `-e` flags.
