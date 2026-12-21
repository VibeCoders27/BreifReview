# Front end

The React, Vite and TypeScript application lives here.

Use [the API contract](../contract/API.md) to understand what data the back end sends and receives.

## Run locally

Start the backend as described in its [README](../backend/README.md). From the frontend folder, copy `.env.example` to `.env` if it is missing. The default backend address is `http://127.0.0.1:8000`. The only frontend environment variable is `VITE_API_BASE_URL`.

Then run:

```sh
npm install
npm run dev
```

Open `http://localhost:5173` (the backend allows this origin by default). To check the TypeScript code and build the production files, run `npm run build`.

## Using BriefReady

Enter a request of up to 5,000 characters and select Analyze. Try a sample fills the request box with the bakery example.

Select a point to highlight its exact evidence in the original request or the corresponding client reply. Missing points have no evidence quote.

Add a client reply and select Update brief to send the current brief and reply to the backend. The displayed changes, questions and checklist refresh while preserving applicable manual edits.

The API calls are in `src/api.ts`. The frontend never needs the Groq API key.
