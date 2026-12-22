# BriefReady API contract

All request and response bodies use JSON (`application/json`).

## POST /analyze

Analyze a client's project request.

Request body:

```json
{
  "request": "client message"
}
```

Successful response (HTTP 200):

```json
{
  "brief": {
    "originalRequest": "client message",
    "replies": [],
    "points": [],
    "checklist": [],
    "questions": [],
    "contradictions": []
  }
}
```

The [sample response](sample.json) contains an example brief with an empty reply history.

## POST /update

Update the current brief using the client's answer.

Request body:

```json
{
  "brief": {
    "originalRequest": "client message",
    "replies": [],
    "points": [],
    "checklist": [],
    "questions": [],
    "contradictions": []
  },
  "reply": "client's answer"
}
```

Successful response (HTTP 200):

```json
{
  "brief": {
    "originalRequest": "client message",
    "replies": ["client's answer"],
    "points": [],
    "checklist": [],
    "questions": [],
    "contradictions": []
  },
  "changes": [
    {
      "pointId": "p1",
      "oldValue": "To be confirmed",
      "newValue": "Friday"
    }
  ]
}
```

The original request stays the same. Append the submitted reply exactly as received to the end of `replies` on every successful update, preserving all earlier replies in order. If a point has `editedByUser: true`, preserve the entire point during updates. Update the remaining points using evidence from the reply and keep their IDs stable. Refresh the checklist, questions and contradictions to reflect the updated brief. Report changed point values in `changes`; if no values changed, return an empty list.

## Brief object

| Field | Type | Meaning |
| --- | --- | --- |
| originalRequest | string | Original client request, preserved exactly |
| replies | string[] | Every client reply in submission order, starting empty in `/analyze` |
| points | Point[] | Extracted and unresolved project information |
| checklist | ChecklistItem[] | Action items linked to confirmed points only |
| questions | Question[] | Questions to clarify the brief |
| contradictions | Contradiction[] | Conflicting statements requiring clarification |

### Point

| Field | Type | Meaning |
| --- | --- | --- |
| id | string | Unique point ID within the brief |
| category | string | `deliverable`, `feature`, `constraint`, `date`, `responsibility`, `content`, `budget`, `approval`, or `other` |
| title | string | Short human-readable label |
| value | string | Supported detail, or `To be confirmed` |
| status | string | `confirmed`, `unclear`, or `missing` |
| quote | string or null | Exact source text, or null when missing |
| quoteStart | integer or null | Start position of the quote |
| quoteEnd | integer or null | End position of the quote (exclusive) |
| isVagueTerm | boolean | Whether the quoted wording includes a vague term |
| quoteSource | string or null | `request`, `reply`, or null when missing |
| replyIndex | integer or null | Zero-based index of the reply containing the quote, or null for other quote sources |
| editedByUser | boolean | Whether a user has manually edited this point |

### ChecklistItem

| Field | Type | Meaning |
| --- | --- | --- |
| id | string | Unique checklist item ID |
| text | string | Action based on a confirmed point |
| pointId | string | ID of the confirmed point |

### Question

| Field | Type | Meaning |
| --- | --- | --- |
| id | string | Unique question ID |
| text | string | Clear question for the client |
| pointId | string | ID of the point being clarified |
| priority | positive integer | Importance, with 1 being the most important |

### Contradiction

| Field | Type | Meaning |
| --- | --- | --- |
| id | string | Unique contradiction ID |
| explanation | string | Description of the conflicting requirements |
| quotes | string[] | Exact client wording that demonstrates the conflict |
| pointIds | string[] | IDs of the affected points |
| question | string | Question that would resolve the conflict |

## Evidence and status rules

- `confirmed`: The client explicitly supplied the detail and it is sufficiently clear and consistent.
- `unclear`: The client mentioned the detail, but its meaning is vague, ambiguous or contradicted. Use `To be confirmed` for unresolved values and keep the exact evidence quote.
- `missing`: The client supplied no evidence for the detail. Set `value` to `To be confirmed` and `quote`, `quoteStart`, `quoteEnd`, `quoteSource` and `replyIndex` to null.
- Checklist items may reference confirmed points only. Ask questions about unclear or missing points and record conflicts in `contradictions`.
- Never convert an assumption into a confirmed detail. Preserve user edits as manual input.
- Initially, every point has `editedByUser: false`. Client wording such as "ASAP" or "simple" may require clarification and should be marked `isVagueTerm: true`.
- When the user edits a point, the front end sets `editedByUser` to `true` and preserves all other fields except the field the user explicitly edits. The screen displays the label **Edited by you** to identify the displayed point as manual input, even if its original status was `confirmed`.

### Quote positions

Positions are zero-based Unicode code-point offsets. The start is inclusive and the end is exclusive. The exact quote must equal the slice of the source from `quoteStart` through (but excluding) `quoteEnd`.

- When `quoteSource` is `request`, use `originalRequest` as the source and set `replyIndex` to null.
- When `quoteSource` is `reply`, use `replies[replyIndex]` as the source. `replyIndex` must be an integer between zero and the last index of `replies`. When a point receives new evidence in `/update`, set `replyIndex` to the index of the appended reply. Preserve existing evidence and its index when keeping a point from an earlier update.
- When `quoteSource` is null, set `replyIndex` to null.
- Preserve the original source text, including whitespace and punctuation. In Python, use string slicing. In JavaScript/TypeScript, use `Array.from(source).slice(start, end).join("")` to handle Unicode consistently.

All point references in the checklist, questions and contradictions must resolve to points in the brief.

## Limits and errors

Both `request` and `reply` are required, non-empty strings of at most 5,000 Unicode characters each.

Both endpoints use the same error response shape:

```json
{
  "error": {
    "code": "TEXT_TOO_LONG",
    "message": "Please use 5,000 characters or fewer."
  }
}
```

| HTTP status | Error code | Meaning |
| --- | --- | --- |
| 400 | INVALID_INPUT | Missing, blank or invalid input, including an invalid brief |
| 400 | TEXT_TOO_LONG | Request or reply exceeds 5,000 characters |
| 429 | RATE_LIMITED | Too many requests; wait for the `Retry-After` interval before retrying |
| 500 | ANALYSIS_FAILED | The server could not complete the operation |

Error messages should be short, readable and suitable for displaying to the user.

## Authentication and saved projects (planned)

Supabase Auth manages email/password sign-up, sign-in, and sign-out directly from the front end. If email confirmation is enabled, the user must complete confirmation and obtain a session before accessing saved projects.

When signed in, the front end sends the current Supabase session's **access token** to FastAPI using this header:

```http
Authorization: Bearer <access_token>
```

FastAPI verifies the token with Supabase Auth before trusting the authenticated user's ID. The token must belong to the configured Supabase project and be valid and unexpired. The front end handles passwords and refresh tokens through Supabase Auth directly. The owner ID comes from the verified user identity, never from the request body, query parameters, or user-editable metadata. Supabase's publishable API key identifies the application and is safe for the front end. The secret API key grants privileged access and stays on the back end.

Every project and version endpoint below requires a signed-in account. A missing, expired, invalid, or anonymous-user token receives HTTP 401. If the session expires, the front end can refresh it through Supabase Auth and retry, or ask the user to sign in again. Do not discard unsaved edits when authentication fails.

### Ownership and storage

- Each Supabase user can own many projects. A project belongs to exactly one user, and each saved brief version belongs to exactly one project.
- FastAPI sets the owner ID when creating a project and checks that owner ID on every list, read, update, save and delete. Version reads must check ownership of the parent project and that the version belongs to that project.
- A user requesting a project owned by another account receives the same 404 response as for a nonexistent project. The response must expose no information about another user's project or history.
- Store project data in Supabase Postgres with foreign keys linking versions to their projects and projects to their owners. Enable row-level security (RLS). Restrict table access to the back end, including denying direct project-table access to anonymous and authenticated browser clients. Supabase secret-key database operations bypass RLS, so the back end must enforce the ownership conditions even when using the secret key.
- Never log passwords, access tokens, refresh tokens or API keys. On sign-out or account change, the front end clears the previous account's project data from its workspace.

### Analysis and update flow with a project

`POST /analyze` and `POST /update` keep their existing request and response bodies. They perform analysis only, with no project ID or automatic database write.

- A signed-in user can select a project, analyze a request, and save the result using `PUT /projects/{projectId}/brief`.
- For each client reply, the front end sends the current `brief` and `reply` to `POST /update`, exactly as before. It reconciles checklist ticks and question edits with the returned brief, then saves the complete updated snapshot separately using the project save endpoint.
- Point edits, checklist ticks and question edits or removals use the same save endpoint. Each distinct successful save becomes a version, preserving the previous saved state.
- A user without a login can still analyze requests, edit briefs and submit client replies. The workspace stays in memory and nothing is saved to Supabase. Signing in enables the user to save their current unsaved brief to a project of their choice.
- Authentication is optional for `/analyze` and `/update`. If the front end supplies a login token, FastAPI validates it. The request still performs analysis only. An invalid supplied token returns HTTP 401.

## Project and saved brief objects

All project and version IDs are server-generated UUID strings. Dates are UTC ISO 8601 timestamp strings. These identifiers are separate from the IDs within a brief.

### Project

| Field | Type | Meaning |
| --- | --- | --- |
| id | string | Unique project ID |
| name | string | Project name |
| clientName | string or null | Optional client name |
| createdAt | string | When the project was created |
| updatedAt | string | When its metadata or saved brief last changed |
| currentVersionId | string or null | ID of the current saved brief version; null until the first save |

Project names must contain 1–120 characters after trimming whitespace. Client names may be null or 1–120 characters after trimming. The back end sets timestamps and IDs; the front end does not submit them when creating or renaming a project.

### SavedBriefVersion

| Field | Type | Meaning |
| --- | --- | --- |
| id | string | Unique version ID |
| versionNumber | positive integer | Sequential number within the project, starting at 1 |
| createdAt | string | When this snapshot was saved |
| brief | Brief | Complete existing brief, including client replies, edited point values and the current questions |
| actionState | ActionState | Saved checklist and question state |

Every version is an immutable snapshot. The project's current brief is its version referenced by `currentVersionId`. Saving a new version switches this reference while earlier versions remain available.

### ActionState

The existing `Brief` object remains unchanged. The following state is saved alongside it because it is managed by the front end.

| Field | Type | Meaning |
| --- | --- | --- |
| checkedIds | string[] | IDs of currently ticked checklist items |
| checklistReviewIds | string[] | Current checklist item IDs marked Please review |
| previousItems | PreviousChecklistItem[] | Previously ticked items that were removed or replaced and still need review |
| questionReviewIds | string[] | Current question IDs marked Please review |
| questionPreferences | QuestionPreference[] | Records of user-edited or removed questions so later updates preserve those choices |

#### PreviousChecklistItem

A `PreviousChecklistItem` has the existing `ChecklistItem` fields (`id`, `text`, `pointId`) plus `pointValueAtCheck` (string or null), which records the earlier point value associated with the tick when the item was archived.

#### QuestionPreference

A `QuestionPreference` has these fields:

| Field | Type | Meaning |
| --- | --- | --- |
| source | Question | Original or last-matched question, including its linked point and priority |
| currentId | string | ID used for the user's last matched question |
| text | string or null | User's edited wording, or null if the user removed the question |
| review | boolean | Whether the question preference needs review |

All five `ActionState` lists start empty. Ticked IDs and review IDs refer to the current checklist or questions; remove obsolete IDs from these lists before saving. Historical checklist IDs and removed-question preference IDs may be absent from the current brief. Their linked point IDs must still exist in the brief. Keep edited wording in both `brief.questions` and its preference, and leave removed questions out of `brief.questions` while retaining their preferences. This allows the front end to continue reconciling later replies after reopening a project.

## Project endpoints

All endpoints in this section use the authenticated user's projects only. The [sample-projects.json](sample-projects.json) file contains three separate example responses under `projectList` (list projects), `openedProject` (open a project), and `versionList` (list versions). These outer example labels are not included in the actual API responses.

### POST /projects

Create a project before it has a saved brief.

Request body:

```json
{
  "name": "Bakery website",
  "clientName": "Corner Bakery"
}
```

`clientName` may be omitted or null. Successful response (HTTP 201):

```json
{
  "project": {
    "id": "10000000-0000-4000-8000-000000000001",
    "name": "Bakery website",
    "clientName": "Corner Bakery",
    "createdAt": "2026-12-21T10:00:00Z",
    "updatedAt": "2026-12-21T10:00:00Z",
    "currentVersionId": null
  }
}
```

### GET /projects

List the signed-in user's projects, most recently updated first (ties sorted by project ID).

Successful response (HTTP 200): `{ "projects": Project[] }`. Return `{ "projects": [] }` if the user has no projects.

### PATCH /projects/{projectId}

Rename a project or change its optional client name.

Request body:

```json
{
  "name": "Bakery website redesign"
}
```

Accept `name`, `clientName`, or both. Omitted fields keep their existing values. An explicit null `clientName` clears it. At least one field is required. Update `updatedAt` if metadata changes; do not create a brief version just for a rename.

Successful response (HTTP 200): `{ "project": Project }`.

### DELETE /projects/{projectId}

Delete the project and all its saved brief versions after the user confirms deletion in the front end.

Successful response (HTTP 204): no response body. The deletion is atomic.

### GET /projects/{projectId}

Open a project with its latest saved brief and all state needed to restore the editor.

Successful response (HTTP 200): `{ "project": Project, "currentBrief": SavedBriefVersion | null }`.

`currentBrief` is null if nothing has been saved. Otherwise `currentBrief.id` matches `project.currentVersionId`.

### PUT /projects/{projectId}/brief

Save a complete brief snapshot, including all committed edits and action-plan state. The first save creates version 1; later changed snapshots create the next version number.

Request body (shape shown with empty lists):

```json
{
  "baseVersionId": null,
  "brief": {
    "originalRequest": "client message",
    "replies": [],
    "points": [],
    "checklist": [],
    "questions": [],
    "contradictions": []
  },
  "actionState": {
    "checkedIds": [],
    "checklistReviewIds": [],
    "previousItems": [],
    "questionReviewIds": [],
    "questionPreferences": []
  }
}
```

`baseVersionId` is the current version ID the front end last loaded or saved. It is required and null when the front end last saw a project with no saved version. The back end validates the brief using the existing contract, including quoted evidence and point references. It accepts user-edited point values and preserves them as submitted.

Successful response (HTTP 200): `{ "project": Project, "currentBrief": SavedBriefVersion }`.

- Insert the new version and update the project's current version ID and `updatedAt` in one database transaction.
- If the submitted snapshot is identical to the current saved snapshot, return that current version without creating another version. This also makes retries of a completed save safe.
- If a different snapshot is based on an outdated version ID, return HTTP 409 with `VERSION_CONFLICT`. The front end keeps the user's unsaved work, reloads the newest version and lets the user resolve the conflict before saving.
- On any save failure, the current version and earlier versions remain intact.

### GET /projects/{projectId}/versions

List saved versions, newest first, including the current version. The front end uses `currentVersionId` to identify the current brief and the earlier entries as history.

Successful response (HTTP 200): `{ "currentVersionId": string | null, "versions": VersionSummary[] }`.

`VersionSummary` contains only `id`, `versionNumber`, and `createdAt`. Return an empty list and null current version ID when the project has no saves.

### GET /projects/{projectId}/versions/{versionId}

Open one saved version, including its historical brief, manual edits, replies, ticks and question state.

Successful response (HTTP 200): `{ "version": SavedBriefVersion }`.

Opening an earlier version is read-only and does not change the current version. If the user wants to restore its content, the front end saves that snapshot as a new version using the latest current version ID as `baseVersionId`.

## Additional errors

All project endpoints use the existing error response structure, with the following additional error codes:

| HTTP status | Error code | Meaning |
| --- | --- | --- |
| 400 | INVALID_INPUT | Invalid project metadata, brief or action state |
| 401 | UNAUTHENTICATED | Sign-in is required, or the session has expired or is invalid |
| 404 | PROJECT_NOT_FOUND | Project does not exist or belongs to another user |
| 404 | VERSION_NOT_FOUND | Version does not exist within the requested owned project |
| 409 | VERSION_CONFLICT | A newer version was saved; reload and resolve before saving |
| 500 | STORAGE_FAILED | Could not save, load, rename or delete project data |
| 503 | AUTH_UNAVAILABLE | Supabase Auth could not verify the session due to a temporary service failure |

Example response (HTTP 401):

```json
{
  "error": {
    "code": "UNAUTHENTICATED",
    "message": "Please sign in to access your saved projects."
  }
}
```

Keep error messages readable and avoid exposing database errors, tokens or internal details. The front end preserves unsaved work and offers retry or sign-in as appropriate.

## Environment variables

These are variable names for the planned integration. The real values belong in local environment files or deployment configuration.

| Location | Variable | Purpose |
| --- | --- | --- |
| Front end | `VITE_API_BASE_URL` | FastAPI URL (local default `http://127.0.0.1:8000`) |
| Front end | `VITE_SUPABASE_URL` | Supabase project URL |
| Front end | `VITE_SUPABASE_PUBLISHABLE_KEY` | Public Supabase API key used for Auth |
| Back end | `SUPABASE_URL` | Same Supabase project URL |
| Back end | `SUPABASE_SECRET_KEY` | Server-only privileged Supabase API key |
| Back end | `GROQ_API_KEY` | Existing server-only AI API key |
| Back end | `FRONTEND_ORIGIN` | Allowed frontend origin(s) for CORS |
| Back end | `APP_ENV` | Existing runtime environment setting |

The front end uses only the publishable key and the logged-in user's access token. Never place `SUPABASE_SECRET_KEY` or `GROQ_API_KEY` in a `VITE_` variable. The backend must permit the configured frontend origin and the `Authorization` header and the new GET, POST, PATCH, PUT and DELETE methods in CORS.

Supabase references: [API keys](https://supabase.com/docs/guides/getting-started/api-keys), [Auth users](https://supabase.com/docs/guides/auth/users), [JWT verification](https://supabase.com/docs/guides/auth/jwts), and [row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security).
