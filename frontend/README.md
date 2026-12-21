# Front end

The React, Vite and TypeScript application lives here.

Use [the API contract](../contract/API.md) to understand what data the back end will send and receive. The [sample response](../contract/sample.json) can serve as example data during development.

## Run locally

From the frontend folder:

```sh
npm install
npm run dev
```

Open the local URL that Vite prints in the terminal. To check the TypeScript code and build the production files, run `npm run build`.

## Preview

Enter a request of up to 5,000 characters and select Analyze, or select Try a sample. Both actions currently display the shared bakery example and label it Sample data.

Select a point in the results to highlight its exact evidence in the original request. Missing points have no evidence quote.

The sample analysis function is in `src/brief.ts`. Replace that function with the real API call when the backend is ready.
