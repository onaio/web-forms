<script setup lang="ts">
import type { EditInstanceOptions } from '@/lib/init/load-form-state';
import { POST_SUBMIT__NEW_INSTANCE } from '@/lib/constants/control-flow';
import type { HostSubmissionResultCallback } from '@/lib/submission/host-submission-result-callback';
import { xformFixturesByCategory, XFormResource } from '@getodk/common/fixtures/xforms.ts';
import type {
	ChunkedInstancePayload,
	FetchFormAttachment,
	MissingResourceBehavior,
	MonolithicInstancePayload,
	PreloadProperties,
} from '@getodk/xforms-engine';
import { constants as ENGINE_CONSTANTS } from '@getodk/xforms-engine';
import { ref } from 'vue';
import { useRoute } from 'vue-router';
import OdkWebForm from '../components/OdkWebForm.vue';
import FeedbackButton from './FeedbackButton.vue';
import { OpenRosaClient } from './lib/openrosa';

const route = useRoute();

// Server mode query params — server_url is the OpenRosa base provided by the
// Ona Data frontend. It already scopes to the correct form and differs between
// new submission and edit flows.
const serverUrl = route.query.server_url as string | undefined;
const instanceIdParam = route.query.instance_id as string | undefined;
const instanceUrl = route.query.instance_url as string | undefined;
const instanceAttachments = route.query.instance_attachments as string | undefined;
const instanceAttachmentsUrl = route.query.instance_attachments_url as string | undefined;
const returnUrl = route.query.return_url as string | undefined;

let effectiveReturnUrl = returnUrl;

const isServerMode = Boolean(serverUrl);

// Demo mode params
const categoryParam = route.params.category as string;
const formParam = route.params.form as string;

interface FormPreviewState {
	readonly formXML: string;
	readonly fetchFormAttachment: FetchFormAttachment;
	readonly missingResourceBehavior: MissingResourceBehavior;
	readonly editInstance?: EditInstanceOptions;
}

const formPreviewState = ref<FormPreviewState>();
const loadError = ref<string>();
const submitError = ref<string>();
const submitSuccess = ref(false);
const isSubmitting = ref(false);

let openRosaClient: OpenRosaClient | undefined;

if (isServerMode) {
	openRosaClient = new OpenRosaClient(serverUrl!);

	loadServerForm(openRosaClient);
} else {
	loadDemoForm();
}

async function loadServerForm(client: OpenRosaClient) {
	try {
		const [formXml, manifestFiles] = await Promise.all([
			client.fetchFormXml(),
			client.fetchManifest(),
		]);

		const fetchFormAttachment = client.createFetchFormAttachment(manifestFiles);

		let editInstance: EditInstanceOptions | undefined;

		if (instanceIdParam) {
			// Fetch cached instance data from the server (Enketo-compatible flow)
			const cacheResponse = await fetch(`/api/v2/instance/${encodeURIComponent(instanceIdParam)}`);

			if (!cacheResponse.ok) {
				throw new Error(`Failed to fetch cached instance: ${cacheResponse.status}`);
			}

			const cached = await cacheResponse.json();
			const attachmentMap: Record<string, string> = cached.instanceAttachments || {};

			editInstance = {
				resolveInstance: () => Promise.resolve(cached.instance),
				attachmentFileNames: Object.keys(attachmentMap),
				resolveAttachment: (fileName: string) => {
					const url = attachmentMap[fileName] ?? fileName;

					return client.fetchInstanceAttachment(url);
				},
			};

			// Use cached returnUrl as fallback if not in query params
			if (!returnUrl && cached.returnUrl) {
				effectiveReturnUrl = cached.returnUrl;
			}
		} else if (instanceUrl) {
			const attachmentFileNames = instanceAttachments
				? instanceAttachments.split(',').map((s) => s.trim()).filter(Boolean)
				: [];

			editInstance = {
				resolveInstance: () => client.fetchInstanceXml(instanceUrl),
				attachmentFileNames,
				resolveAttachment: (fileName: string) => {
					const url = instanceAttachmentsUrl
						? `${instanceAttachmentsUrl}/${fileName}`
						: fileName;

					return client.fetchInstanceAttachment(url);
				},
			};
		}

		formPreviewState.value = {
			formXML: formXml,
			fetchFormAttachment,
			missingResourceBehavior: ENGINE_CONSTANTS.MISSING_RESOURCE_BEHAVIOR.BLANK,
			editInstance,
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);

		// eslint-disable-next-line no-console
		console.error('Failed to load form from server', error);
		loadError.value = `Failed to load form: ${message}`;
	}
}

function loadDemoForm() {
	let missingResourceBehavior: MissingResourceBehavior =
		ENGINE_CONSTANTS.MISSING_RESOURCE_BEHAVIOR.DEFAULT;

	let xformResource: XFormResource<'local'> | XFormResource<'remote'> | undefined;

	if (route.query.url) {
		xformResource = XFormResource.fromRemoteURL(route.query.url.toString());
		missingResourceBehavior = ENGINE_CONSTANTS.MISSING_RESOURCE_BEHAVIOR.BLANK;
	} else if (formParam) {
		xformResource = xformFixturesByCategory.get(categoryParam)?.find((fixture) => {
			return fixture.identifier === formParam;
		});
	}

	xformResource
		?.loadXML()
		.then((formXML) => {
			if (typeof formXML !== 'string') {
				throw new Error('Wrong XML Form type. Expected a string');
			}

			formPreviewState.value = {
				formXML,
				fetchFormAttachment: xformResource.fetchFormAttachment,
				missingResourceBehavior,
			};
		})
		.catch((error) => {
			// eslint-disable-next-line no-console
			console.error('Failed to load the Form XML', error);

			alert('Failed to load the Form XML');
		});
}

const handleSubmit = async (
	payload: MonolithicInstancePayload,
	clearFormCallback: HostSubmissionResultCallback
) => {
	if (isServerMode && openRosaClient) {
		isSubmitting.value = true;
		submitError.value = undefined;

		try {
			const response = await openRosaClient.submitInstance(payload.data[0]);

			if (!response.ok) {
				throw new Error(`Submission failed: ${response.status} ${response.statusText}`);
			}

			if (effectiveReturnUrl) {
				window.location.href = effectiveReturnUrl;
			} else {
				submitSuccess.value = true;
				clearFormCallback({ next: POST_SUBMIT__NEW_INSTANCE });
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);

			// eslint-disable-next-line no-console
			console.error('Submission failed', error);
			submitError.value = message;
		} finally {
			isSubmitting.value = false;
		}
	} else {
		// eslint-disable-next-line no-console
		console.log('submission payload:', payload);
		for (const value of payload.data[0].values()) {
			// eslint-disable-next-line no-console
			console.log(await value.text());
		}
		alert('Submit button was pressed');
		clearFormCallback({ next: POST_SUBMIT__NEW_INSTANCE });
	}
};

const handleSubmitChunked = (payload: ChunkedInstancePayload) => {
	// eslint-disable-next-line no-console
	console.log('CHUNKED submission payload:', payload);
};

const preloadProperties: PreloadProperties = {
	email: (route.query.email as string) || 'fake@fake.fake',
	phoneNumber: '+1235556789',
	username: (route.query.username as string) || 'nousername',
};
</script>
<template>
	<div v-if="submitSuccess" class="success-container">
		<p class="success-message">Submission successful!</p>
		<p>You can close this window.</p>
	</div>
	<div v-else-if="loadError" class="error-container">
		<p class="error-message">{{ loadError }}</p>
	</div>
	<template v-else-if="formPreviewState">
		<div v-if="submitError" class="submit-error">
			<p>{{ submitError }}</p>
			<button @click="submitError = undefined">Dismiss</button>
		</div>
		<div v-if="isSubmitting" class="submit-overlay">
			<p>Submitting...</p>
		</div>
		<OdkWebForm
			:form-xml="formPreviewState.formXML"
			:fetch-form-attachment="formPreviewState.fetchFormAttachment"
			:missing-resource-behavior="formPreviewState.missingResourceBehavior"
			:submission-max-size="Infinity"
			:preload-properties="preloadProperties"
			:track-device="true"
			:edit-instance="formPreviewState.editInstance"
			@submit="handleSubmit"
			@submit-chunked="handleSubmitChunked"
		/>
		<FeedbackButton />
	</template>
	<div v-else>
		Loading...
	</div>
</template>
<style scoped>
.success-container {
	display: flex;
	flex-direction: column;
	justify-content: center;
	align-items: center;
	height: 100vh;
	padding: 2rem;
	text-align: center;
}

.success-message {
	color: #28a745;
	font-size: 1.3rem;
	font-weight: 600;
}

.error-container {
	display: flex;
	justify-content: center;
	align-items: center;
	height: 100vh;
	padding: 2rem;
}

.error-message {
	color: #dc3545;
	font-size: 1.1rem;
}

.submit-error {
	position: fixed;
	top: 0;
	left: 0;
	right: 0;
	background: #dc3545;
	color: white;
	padding: 0.75rem 1rem;
	display: flex;
	justify-content: space-between;
	align-items: center;
	z-index: 1000;
}

.submit-error button {
	background: white;
	color: #dc3545;
	border: none;
	padding: 0.25rem 0.75rem;
	border-radius: 4px;
	cursor: pointer;
}

.submit-overlay {
	position: fixed;
	top: 0;
	left: 0;
	right: 0;
	bottom: 0;
	background: rgba(255, 255, 255, 0.8);
	display: flex;
	justify-content: center;
	align-items: center;
	z-index: 999;
	font-size: 1.2rem;
}
</style>
