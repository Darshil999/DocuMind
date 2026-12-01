# Free-tier hosting

Deploy the existing application with Vercel Hobby for the frontend, a Render
Free web service for the API, and a MongoDB Atlas Free cluster. Hosting has
usage limits; Render Free services sleep after 15 minutes without traffic.
AI provider requests and file storage have separate pricing and quotas.

## Database

Create an Atlas Free cluster and a database user scoped to the `documind`
database. Allow the Render service's outbound IP addresses in the Atlas
network access list. Use its connection string as `MONGODB_URL` in Render.
Keep the connection string out of Git and browser environment variables.
Atlas replica sets support the transactions used during registration.
Existing local MongoDB data is not transferred by deployment.

## API on Render

Connect your copy of this repository to Render and create a Blueprint using
the root `render.yaml`. It selects the Free plan and generates independent
JWT secrets. Supply the Atlas connection string and a Groq API key through
Render's environment settings. Groq is the client's default chat provider;
other selected providers need their corresponding keys as well.

The API root is the assigned `https://<service>.onrender.com` address.
Check `/v1/api/health-check` after deployment.

## Frontend on Vercel

Import the repository with **Root Directory** set to `client`, choose the
Hobby plan for personal, noncommercial use, and add these environment values:

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | `/v1` |
| `API_SERVER_URL` | The Render API origin, without `/v1` |
| `NEXT_PUBLIC_SITE_URL` | The final Vercel production URL, once assigned |

Next.js proxies `/v1/api/*` to Render. This keeps browser API requests and
authentication cookies on the frontend origin. Set these values before
building; redeploy after changing them. The frontend can also use an
absolute API URL; that setup requires `CORS_ORIGINS` on Render to include
the frontend origin, and cross-site cookie behavior must be considered.

Use the production URL for sharing and verify that it opens without a
Vercel account. Test registration, sign-in, and a streamed chat response
before sending it to anyone.

## Optional features

Text chat and email/password authentication do not require storage or Google
OAuth credentials. Media uploads need the existing AWS S3 environment values
and a publicly readable asset URL; Google sign-in needs the OAuth client IDs.
Storage clients initialize only when used, so missing optional storage values
do not prevent API startup. AI chat needs at least one configured provider.

Official documentation:

- https://vercel.com/docs/plans/hobby
- https://render.com/docs/free
- https://render.com/docs/blueprint-spec
- https://www.mongodb.com/docs/atlas/tutorial/deploy-free-tier-cluster/
