# BriefReady

BriefReady turns a client's project request into an editable project brief. Every confirmed detail must be supported by the client's words. Unclear and missing information becomes a question for the client.

## Project structure

| Folder | Purpose |
| --- | --- |
| [frontend](frontend/) | React, Vite and TypeScript front end |
| [backend](backend/) | Python, FastAPI and Groq back end |
| [contract](contract/) | Shared API specification and example response |

## Working together

1. Read the [API contract](contract/API.md) before writing front-end or back-end code.
2. Use the [sample response](contract/sample.json) to understand the brief format.
3. Agree on any changes to the API contract together before implementing them.
4. Keep API keys and local environment files out of Git.

This is the initial project setup. Application code and dependencies will be added when development begins.
