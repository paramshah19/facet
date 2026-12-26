# Facet HTTP API

Types: `shared/src/api.ts`. All routes are under `/api`. JSON in/out unless noted.
Errors: status 4xx/5xx with `{ "error": { "code": "not_found", "message": "File not found" } }`.
Auth: httpOnly cookie `facet_session` (SameSite=Lax). All routes except signup/login/health require it (401 `unauthorized`).
State-changing requests must send `content-type: application/json` (or octet-stream / multipart where noted) — this blocks simple cross-site form posts.

## Health
- `GET /api/health` → `{ ok: true }`

## Auth
- `POST /api/auth/signup` `SignupBody` → `{ user }` (sets cookie; creates personal team + "Drafts" project). 409 `email_taken`. Password ≥ 8 chars.
- `POST /api/auth/login` `LoginBody` → `{ user }`. 401 `invalid_credentials`.
- `POST /api/auth/logout` → 204
- `GET /api/auth/me` → `{ user }`
- `PATCH /api/auth/me` `UpdateMeBody` → `{ user }` (password change needs currentPassword)

## Connection keys (for Claude / MCP)
Keys let a tool act as you. Create and revoke them in the app (Settings > Connect to Claude). Only a browser session can manage keys: a key itself gets 403 here.
- `GET /api/keys` → `{ keys: ApiKeyInfo[] }` (name, prefix, createdAt, lastUsedAt; never the secret)
- `POST /api/keys` `{ name }` → `{ key, secret, setup }`. `secret` (`fk_...`) is shown once; only a hash is stored. `setup` is the command to start the MCP server. Max 10 keys per user (400 `too_many_keys`).
- `DELETE /api/keys/:keyId` → 204 (404 if it is not yours). The key stops working immediately.
- Using a key: send `Authorization: Bearer fk_...` on any `/api` request. It has the same file permissions as its owner, and the same write rate limit.

## Teams
- `GET /api/teams` → `{ teams: Team[] }` (personal team first)
- `POST /api/teams` `CreateTeamBody` → `{ team }` (creator is owner)
- `PATCH /api/teams/:teamId` `{ name }` → `{ team }` (owner/editor)
- `DELETE /api/teams/:teamId` → 204 (owner, not personal)
- `GET /api/teams/:teamId/members` → `{ members: TeamMember[] }`
- `POST /api/teams/:teamId/members` `AddMemberBody` → `{ member }` (owner; user must already have an account → 404 `user_not_found`)
- `PATCH /api/teams/:teamId/members/:userId` `{ role }` → `{ member }` (owner)
- `DELETE /api/teams/:teamId/members/:userId` → 204 (owner, or self to leave)

## Projects (folders)
- `GET /api/teams/:teamId/projects` → `{ projects: Project[] }`
- `POST /api/projects` `CreateProjectBody` → `{ project }`
- `PATCH /api/projects/:projectId` `{ name }` → `{ project }`
- `DELETE /api/projects/:projectId` → 204 (moves its files to trash; Drafts cannot be deleted → 400 `drafts_project`). Restoring one of its files restores the project.

## Files
- `GET /api/files?projectId=&teamId=&q=&starred=1&recent=1&trash=1&sharedWithMe=1&sort=updated|name|created` → `{ files: FileMeta[] }`
  - `recent=1`: files the user opened, newest first (limit 50). `q`: case-insensitive name search across everything the user can access.
  - Trashed files only appear with `trash=1` (files you can edit via team or direct share). Link access does not apply to trashed files.
  - `sharedWithMe=1`: accessible files outside your teams (direct shares, plus link files you have opened).
- `POST /api/files` `CreateFileBody` → `{ file }` (name defaults to "Untitled"; content initialised server-side to an empty FacetDoc with one page)
- `GET /api/files/:fileId` → `{ file }` (also records lastOpenedAt)
- `PATCH /api/files/:fileId` `UpdateFileBody` → `{ file }` (starred is per-user; move needs editor rights on both projects)
- `DELETE /api/files/:fileId` → 204 (soft delete → trash). `DELETE /api/files/:fileId?permanent=1` → hard delete (must already be in trash).
- `POST /api/files/:fileId/restore` → `{ file }`
- `POST /api/files/:fileId/duplicate` → `{ file }` ("<name> (copy)", same project; if you cannot edit that project, e.g. a viewer of a shared file, the copy goes to your Drafts)

### Content
- `GET /api/files/:fileId/content` → `application/octet-stream` Yjs update (full state)
- `PUT /api/files/:fileId/content` body `application/octet-stream` Yjs update → `{ ok: true, updatedAt }`. Server MERGES into stored state (never overwrites). Editor role required. Max 50 MB.
- `PUT /api/files/:fileId/content/live` body `application/octet-stream` Yjs update → `{ ok: true, updatedAt }`. Like PUT content, but if the file is open in someone's window the update is applied to the live room, so they see it right away (used by the Claude connection). Editor role required.
- `PUT /api/files/:fileId/thumbnail` body `image/png` → 204. `GET /api/files/:fileId/thumbnail` → png (404 when none).

### Versions (history)
- `GET /api/files/:fileId/versions` → `{ versions: Version[] }` newest first
- `POST /api/files/:fileId/versions` `CreateVersionBody` → `{ version }` (snapshot of current content)
- `GET /api/files/:fileId/versions/:versionId/content` → octet-stream
- `POST /api/files/:fileId/versions/:versionId/restore` → `{ ok: true }`. Implemented as: auto-save a "Before restore" version, then apply a Yjs update that turns the live doc into the snapshot (so connected clients converge).
- Server creates an `auto` version at most every 30 minutes while a file is being edited.

### Sharing & permissions
- Effective role = max(team role, file share role, link access if linkAccess != none: view→viewer, edit→editor). Owner of team = owner.
- `GET /api/files/:fileId/shares` → `{ shares: FileShare[], linkAccess }`
- `POST /api/files/:fileId/shares` `ShareFileBody` → `{ share }` (editor+; target must have an account → 404 `user_not_found`)
- `DELETE /api/files/:fileId/shares/:userId` → 204 (editor+, or yourself to leave)
- Link sharing: `PATCH /api/files/:fileId { linkAccess }`. Anyone signed in with the link `/file/:id` gets that role.

### Assets
- `POST /api/files/:fileId/assets` multipart field `file` (png/jpeg/gif/webp/svg, ≤ 20 MB) → `{ asset: Asset }`. Editor role.
- `GET /api/assets/:assetId` → the bytes with correct content-type, long cache. Access: anyone with view access to the asset's file.

## Realtime (owned by collaboration workstream)
- `GET /api/files/:fileId/sync` WebSocket upgrade, cookie-authenticated. Standard y-protocols messages: sync (0) and awareness (1). Viewers' updates are rejected (read-only). Server keeps one in-memory Y.Doc per open file and persists merged state to the same storage used by `/content` (debounced ≤ 2 s, and on last disconnect).
- Extra messages (mirrored in `server/src/collab/protocol.ts` and `web/src/collab/protocol.ts`): `100` ack-request (client, varUint seq), `101` ack (server: everything sent before that request is stored), `102` role (server, varString; sent on connect and when the role changes).
- Close codes: `4401` not signed in, `4403` access removed, `4404` no such file (clients do not retry these), `1001` server restarting (clients reconnect with jittered backoff), `1009` message too big.
- `POST /api/files/:fileId/sync/flush` → `{ ok: true }`: persists the open room's pending edits immediately. Call it before creating/restoring a version.
- Role changes are enforced on the next write (≥ 5 s after the last check) and on every 30 s heartbeat sweep.
