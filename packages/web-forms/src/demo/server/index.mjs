import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = process.env.PORT || 8080;
const OPENROSA_SERVER_URL = process.env.OPENROSA_SERVER_URL || 'https://stage-api.ona.io';
const OPENROSA_SERVER_HOST = process.env.OPENROSA_SERVER_HOST || new URL(OPENROSA_SERVER_URL).host;
const BASE_URL = process.env.BASE_URL || '';

// ---------------------------------------------------------------------------
// In-memory instance cache (24h TTL)
// ---------------------------------------------------------------------------
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const instanceCache = new Map();

function cacheSet(id, data) {
	instanceCache.set(id, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

function cacheGet(id) {
	const entry = instanceCache.get(id);

	if (!entry) {
		return undefined;
	}

	if (Date.now() > entry.expiresAt) {
		instanceCache.delete(id);

		return undefined;
	}

	return entry.data;
}

// Periodic cleanup every hour
setInterval(() => {
	const now = Date.now();

	for (const [id, entry] of instanceCache) {
		if (now > entry.expiresAt) {
			instanceCache.delete(id);
		}
	}
}, 60 * 60 * 1000);

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------
const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ---------------------------------------------------------------------------
// Enketo-compatible API endpoints
// ---------------------------------------------------------------------------

// POST /api/v2/survey — new form URL
// Also aliased as /api_v2/survey/all for Zebra compatibility
function handleSurvey(req, res) {
	const { server_url, form_id } = req.body;

	if (!server_url) {
		return res.status(400).json({ error: 'server_url is required' });
	}

	const baseUrl = BASE_URL || `${req.protocol}://${req.get('host')}`;
	const url = `${baseUrl}/#/form?server_url=${encodeURIComponent(server_url)}`;

	console.log(`[survey] form_id=${form_id} → ${url}`);

	return res.json({
		url,
		offline_url: url,
		preview_url: url,
		single_once_url: url,
	});
}

app.post('/api/v2/survey', handleSurvey);
app.post('/api_v2/survey/all', handleSurvey);

// POST /api/v2/instance — cache instance data for editing
// Also aliased as /api_v2/instance for Zebra compatibility
function handleInstance(req, res) {
	const {
		server_url,
		form_id,
		instance,
		instance_id,
		instance_attachments,
		return_url,
	} = req.body;

	if (!server_url || !instance) {
		return res.status(400).json({ error: 'server_url and instance are required' });
	}

	const cacheId = crypto.randomUUID();

	cacheSet(cacheId, {
		instance,
		instanceId: instance_id,
		instanceAttachments: instance_attachments || {},
		returnUrl: return_url || '',
		serverUrl: server_url,
	});

	const baseUrl = BASE_URL || `${req.protocol}://${req.get('host')}`;
	const editUrl = `${baseUrl}/#/form?server_url=${encodeURIComponent(server_url)}&instance_id=${encodeURIComponent(cacheId)}`;

	console.log(`[instance] form_id=${form_id} instance_id=${instance_id} cache=${cacheId}`);

	return res.json({ edit_url: editUrl });
}

app.post('/api/v2/instance', handleInstance);
app.post('/api_v2/instance', handleInstance);

// GET /api/v2/instance/:cacheId — retrieve cached instance data
app.get('/api/v2/instance/:cacheId', (req, res) => {
	const data = cacheGet(req.params.cacheId);

	if (!data) {
		return res.status(404).json({ error: 'Instance not found or expired' });
	}

	return res.json(data);
});

// ---------------------------------------------------------------------------
// Reverse proxy: /ona-api/* → OpenRosa server
// ---------------------------------------------------------------------------
app.use(
	'/ona-api',
	createProxyMiddleware({
		target: OPENROSA_SERVER_URL,
		changeOrigin: true,
		pathRewrite: { '^/ona-api': '' },
		on: {
			proxyReq(proxyReq, req) {
				proxyReq.setHeader('Host', OPENROSA_SERVER_HOST);

				// Forward the per-user __enketo JWT cookie from the browser.
				// Zebra sets this cookie on the Web Forms domain so the proxy
				// can authenticate with Ona Data on behalf of each user.
				const cookies = req.headers.cookie || '';
				const enketoCookie = cookies.split(';')
					.map((c) => c.trim())
					.find((c) => c.startsWith('__enketo='));

				if (enketoCookie) {
					proxyReq.setHeader('Cookie', enketoCookie);
				}
			},
		},
	})
);

// ---------------------------------------------------------------------------
// Static files + SPA fallback
// ---------------------------------------------------------------------------
const distDir = process.env.DIST_DIR
	? path.resolve(process.env.DIST_DIR)
	: path.resolve(__dirname, '..', 'dist-demo');

app.use(express.static(distDir));

// SPA fallback — only for paths that don't look like file requests.
// Requests with file extensions (e.g. .js, .css, .png) that weren't matched
// by express.static should 404, not receive index.html (which causes MIME
// type errors for module scripts).
app.get('*', (req, res) => {
	if (path.extname(req.path)) {
		return res.status(404).end();
	}

	return res.sendFile(path.join(distDir, 'index.html'));
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
app.listen(PORT, () => {
	console.log(`web-forms server listening on port ${PORT}`);
	console.log(`  OpenRosa proxy → ${OPENROSA_SERVER_URL} (Host: ${OPENROSA_SERVER_HOST})`);
	console.log(`  Static files   → ${distDir}`);
});
