# Free-tier hosting

## Current deployment

- Public app: https://documind-three-fawn.vercel.app
- API: https://documind-api-w1o3.onrender.com
- Source branch: `hosting/free-deployment`, PR #1.
- Render service: `srv-dc75cou8bjmc73f4oadg`, Free compute, Virginia.
- Atlas: `documind-free`, Free cluster, AWS US East, database `documind`.
- Atlas network access is restricted to Render outbound ranges `74.220.49.0/24` and `74.220.57.0/24`.
- Local app processes are not needed for the hosted app.

Render Free sleeps after 15 minutes without requests. The next request can take about one minute while the API starts. Free quotas apply; no paid resources or upgrades are required.

## API configuration

Build from the repository root with `cd server && npm ci --include=dev && npm run build`.
Start with `cd server && npm start`. Use Node 24, `NODE_ENV=production`, and `APP_MODE=api`.
Health endpoint: `/v1/api/health-check`.

Keep `MONGODB_URL`, independent `ACCESS_JWT_SECRET` and `REFRESH_JWT_SECRET`, and provider keys in Render environment settings. Never commit them. The database user has read/write access only to `documind`.

| Variable | Value |
| --- | --- |
| `MONGODB_NAME` | `documind` |
| `ACCESS_JWT_EXPIRES_IN` | `1d` |
| `REFRESH_JWT_EXPIRES_IN` | `30d` |
| `MEDIA_STORAGE` | `mongodb` |
| `PUBLIC_SITE_URL` | `https://documind-three-fawn.vercel.app` |
| `GROQ_VISION_MODEL_ID` | `qwen/qwen3.8-27b` |
| `GOOGLE_MEDIA_MODEL_ID` | `gemini-3.5-flash-lite` |

Set `GROQ_API_KEY` using a Groq Free account for text and image chat.
For PDF, audio, and video analysis, add `GOOGLE_API_KEY` from a Gemini Free-tier project with billing disabled.
The API automatically selects Gemini for conversations containing binary non-image attachments.
Text attachments are converted to prompt text. Supported analysis formats depend on the selected model; uploading a file alone does not guarantee that a model can interpret its format.
Other provider adapters require their own keys; do not enable paid billing to satisfy a free-only deployment.

## Private uploads

`MEDIA_STORAGE=mongodb` stores files in Atlas GridFS, so AWS S3 is unnecessary.
Downloads require both authentication and file ownership. The server reads the owner's file bytes directly when calling an AI provider.
The file limit is 25 MB; the application checks a 128 MB media allowance to leave space for accounts and conversation history in Atlas Free.
Provider input and request-size limits can be smaller. Text inputs are limited to the first 60,000 characters per attachment.
To use the original S3 storage path instead, configure its existing AWS variables and change `MEDIA_STORAGE`.

## Frontend configuration

Vercel root directory: `client`; framework: Next.js; Node 24.

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | `/v1` |
| `API_SERVER_URL` | `https://documind-api-w1o3.onrender.com` |
| `NEXT_PUBLIC_SITE_URL` | `https://documind-three-fawn.vercel.app` |

Next.js proxies `/v1/api/*` to Render so browser requests and secure login cookies stay on the frontend origin.
Redeploy Vercel after changing these build-time values. Production deployment protection is disabled so visitors do not need a Vercel account.

The initial Vercel release was uploaded from the prepared branch because Vercel's GitHub integration was not installed. Install and connect that integration before relying on automatic frontend deployments. The Render service reads the same branch; verify a new deploy appears after a push, or deploy the latest commit from its dashboard.

## Verification

Test the anonymous landing and sign-in pages, protected chat redirect, API health, registration, secure-cookie sign-in, conversation persistence and search, ownership isolation, schedule completion, private upload integrity, sign-out, and streamed AI responses.
The deployment smoke test exercised these live flows. Groq text and image analysis passed. Gemini PDF, speech audio, and video analysis also passed: each identified a verification phrase supplied only inside the attachment. Repeat attachment tests after changing provider keys or models.

Google OAuth remains a separate integration; the current sign-in screen uses email and password. It is not enabled by setting a Gemini API key.

## Official documentation

- https://vercel.com/docs/plans/hobby
- https://render.com/docs/free
- https://www.mongodb.com/docs/atlas/tutorial/deploy-free-tier-cluster/
- https://console.groq.com/docs/vision
- https://aistudio.google.com/docs/models/gemini-3.5-flash-lite
