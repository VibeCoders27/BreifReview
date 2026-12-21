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
| 500 | ANALYSIS_FAILED | The server could not complete the operation |

Error messages should be short, readable and suitable for displaying to the user.
