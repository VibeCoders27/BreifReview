# Front end

The React, Vite and TypeScript application lives here.

Use [the API contract](../contract/API.md) to understand what data the back end sends and receives.

## Run locally

Start the backend as described in its [README](../backend/README.md). From the frontend folder, copy `.env.example` to `.env` if it is missing. The default backend address is `http://127.0.0.1:8000`. For real sign-in, also set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env` and restart Vite. Use the publishable key from the same Supabase project as FastAPI.

Then run:

```sh
npm install
npm run dev
```

Open `http://localhost:5173` (the backend allows this origin by default). To check the TypeScript code and build the production files, run `npm run build`.

## Using BriefReady

Type a request of up to 5,000 characters, add up to five sources, or do both. Use **Upload files** for PDFs with selectable text, .docx, .eml, or .txt, or use **Paste text**. Files are read in the browser, and email attachments are ignored. The app keeps drafts in memory while you sign in and choose a project.

Select a point to highlight its exact evidence in the original request, source, or client reply. The Brief view has a source switcher when the brief contains additional sources. Select a referenced contradiction quote to jump to its evidence. Missing points have no evidence quote.

Use the globe in the header to switch the interface between English, Hindi, and Marathi. A new analysis uses the selected language. Existing briefs and later replies keep the saved brief language, and source text and quotes stay as supplied.

Add a client reply and select Update brief to send the current brief and reply to the backend. The displayed changes, questions and checklist refresh while preserving applicable manual edits.

## Projects and versions

Sign in to reach Projects. Choose a folder or select New project. Save brief records your edits, checklist ticks and question changes together. A successful client reply saves a version automatically when a project is selected.

Version history opens saved briefs for reading. Restore this version makes the selected content current and keeps the earlier saves. If another tab saved changes first, BriefReady lets you choose which version to keep.

## Try projects before the backend is ready

Set `VITE_USE_SAMPLE_PROJECTS=true` in `.env` and restart the development server. Sign in with `baker@example.test` and the sample password `sample-bakery` for the bakery project, or sign up using made-up details for an empty account. Sample accounts and projects live in this tab's memory and reset on refresh. Analyzing with sources shows a single **Uploaded file** example adapted from the [contract example](../contract/sample-multisource.json). Request-only analysis and Update brief use FastAPI. Set the flag back to `false` and restart to use real accounts and projects. Production builds always use the real services.

Analysis calls are in `src/api.ts`, project and version calls are in `src/projects.ts`, and Supabase session access is in `src/auth.ts`.
