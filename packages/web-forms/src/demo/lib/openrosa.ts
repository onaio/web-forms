import type { FetchFormAttachment, FetchResourceResponse } from '@getodk/xforms-engine';

const OPENROSA_HEADERS = {
	'X-OpenRosa-Version': '1.0',
};

/**
 * Rewrites an absolute server URL to go through the nginx reverse proxy.
 * e.g. `https://stage-api.ona.io/bob/formList` → `/ona-api/bob/formList`
 */
function proxyUrl(absoluteUrl: string): string {
	try {
		const url = new URL(absoluteUrl);

		return `/ona-api${url.pathname}${url.search}`;
	} catch {
		// Already a relative/proxy path
		return absoluteUrl;
	}
}

interface ManifestFile {
	readonly filename: string;
	readonly downloadUrl: string;
}

export class OpenRosaClient {
	private readonly serverProxyBase: string;

	constructor(serverUrl: string) {
		this.serverProxyBase = proxyUrl(serverUrl);
	}

	/**
	 * Fetches the formList XML from `{server_url}/formList`.
	 * The server_url already scopes to the correct form.
	 */
	private async fetchFormList(): Promise<Document> {
		const formListUrl = `${this.serverProxyBase}/formList`;
		const response = await fetch(formListUrl, { headers: OPENROSA_HEADERS });

		if (!response.ok) {
			throw new Error(`Failed to fetch formList: ${response.status} ${response.statusText}`);
		}

		const text = await response.text();

		return new DOMParser().parseFromString(text, 'text/xml');
	}

	/**
	 * Fetches the form XML.
	 * 1. GETs `{server_url}/formList` to find the downloadUrl
	 * 2. GETs the form XML from that URL
	 */
	async fetchFormXml(): Promise<string> {
		const doc = await this.fetchFormList();
		const downloadUrl = doc.querySelector('xform > downloadUrl')?.textContent;

		if (!downloadUrl) {
			throw new Error('Form not found in formList');
		}

		const formResponse = await fetch(proxyUrl(downloadUrl), { headers: OPENROSA_HEADERS });

		if (!formResponse.ok) {
			throw new Error(
				`Failed to fetch form XML: ${formResponse.status} ${formResponse.statusText}`
			);
		}

		return formResponse.text();
	}

	/**
	 * Fetches the manifest and returns media file entries.
	 */
	async fetchManifest(): Promise<ManifestFile[]> {
		const doc = await this.fetchFormList();
		const manifestUrl = doc.querySelector('xform > manifestUrl')?.textContent;

		if (!manifestUrl) {
			return [];
		}

		const manifestResponse = await fetch(proxyUrl(manifestUrl), { headers: OPENROSA_HEADERS });

		if (!manifestResponse.ok) {
			throw new Error(
				`Failed to fetch manifest: ${manifestResponse.status} ${manifestResponse.statusText}`
			);
		}

		const manifestText = await manifestResponse.text();
		const manifestDoc = new DOMParser().parseFromString(manifestText, 'text/xml');
		const mediaFiles = manifestDoc.querySelectorAll('mediaFile');
		const result: ManifestFile[] = [];

		mediaFiles.forEach((el) => {
			const filename = el.querySelector('filename')?.textContent;
			const downloadUrl = el.querySelector('downloadUrl')?.textContent;

			if (filename && downloadUrl) {
				result.push({ filename, downloadUrl: proxyUrl(downloadUrl) });
			}
		});

		return result;
	}

	/**
	 * Returns a `fetchFormAttachment` function that resolves `jr://` URLs
	 * to proxied media download URLs using the manifest.
	 */
	createFetchFormAttachment(manifestFiles: ManifestFile[]): FetchFormAttachment {
		const fileMap = new Map<string, string>();

		for (const { filename, downloadUrl } of manifestFiles) {
			fileMap.set(filename, downloadUrl);
		}

		return async (resource) => {
			// resource is a JRResourceURL like "jr://images/photo.jpg"
			const resourceStr = resource.toString();
			// Extract filename from jr:// URL — last segment after the final /
			const filename = resourceStr.split('/').pop() ?? resourceStr;

			const url = fileMap.get(filename);

			if (!url) {
				return new Response(null, { status: 404, statusText: 'Not Found' });
			}

			return fetch(url, { headers: OPENROSA_HEADERS });
		};
	}

	/**
	 * Submits a FormData instance payload to the OpenRosa /submission endpoint.
	 */
	async submitInstance(formData: FormData): Promise<Response> {
		const submissionUrl = `${this.serverProxyBase}/submission`;

		return fetch(submissionUrl, {
			method: 'POST',
			headers: OPENROSA_HEADERS,
			body: formData,
		});
	}

	/**
	 * Fetches instance XML for editing.
	 */
	async fetchInstanceXml(instanceUrl: string): Promise<string> {
		const response = await fetch(proxyUrl(instanceUrl), { headers: OPENROSA_HEADERS });

		if (!response.ok) {
			throw new Error(
				`Failed to fetch instance XML: ${response.status} ${response.statusText}`
			);
		}

		return response.text();
	}

	/**
	 * Fetches a binary attachment for editing.
	 */
	async fetchInstanceAttachment(url: string): Promise<FetchResourceResponse> {
		const response = await fetch(proxyUrl(url), { headers: OPENROSA_HEADERS });

		if (!response.ok) {
			throw new Error(
				`Failed to fetch attachment: ${response.status} ${response.statusText}`
			);
		}

		return response;
	}
}
