// HTTP API contract between web and server. Full route list: docs/API.md.
// All JSON routes live under /api. Errors are `{ error: { code, message } }` with a 4xx/5xx status.

export type Role = 'owner' | 'editor' | 'viewer';
export type LinkAccess = 'none' | 'view' | 'edit';

export interface User {
  id: string;
  email: string;
  name: string;
  avatarColor: string;
  createdAt: number;
}

export interface Team {
  id: string;
  name: string;
  /** The current user's role in this team. */
  role: Role;
  /** Personal teams hold a user's drafts and cannot be shared or deleted. */
  personal: boolean;
  createdAt: number;
}

export interface TeamMember {
  userId: string;
  email: string;
  name: string;
  avatarColor: string;
  role: Role;
}

export interface Project {
  id: string;
  teamId: string;
  name: string;
  /** Drafts project of a personal team. */
  isDrafts: boolean;
  fileCount: number;
  createdAt: number;
  updatedAt: number;
}

/** 'design' = Figma-style design file, 'board' = FigJam-style whiteboard (the default). */
export type FileKind = 'design' | 'board';

export interface FileMeta {
  id: string;
  kind: FileKind;
  projectId: string;
  teamId: string;
  name: string;
  ownerId: string;
  /** The current user's effective role on this file. */
  role: Role;
  linkAccess: LinkAccess;
  starred: boolean;
  thumbnailUrl: string | null;
  createdAt: number;
  updatedAt: number;
  /** Last time the current user opened it. */
  lastOpenedAt: number | null;
  deletedAt: number | null;
}

export interface FileShare {
  userId: string;
  email: string;
  name: string;
  role: Exclude<Role, 'owner'>;
}

export interface Version {
  id: string;
  fileId: string;
  label: string;
  /** 'auto' versions are created by the server periodically; 'named' by users. */
  kind: 'auto' | 'named';
  createdBy: string | null;
  createdByName: string | null;
  createdAt: number;
}

export interface Asset {
  id: string;
  fileId: string;
  url: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
}

export interface ApiError {
  error: { code: string; message: string };
}

// ---- request bodies ----
export interface SignupBody {
  email: string;
  name: string;
  password: string;
}
export interface LoginBody {
  email: string;
  password: string;
}
export interface UpdateMeBody {
  name?: string;
  currentPassword?: string;
  newPassword?: string;
}
export interface CreateTeamBody {
  name: string;
}
export interface AddMemberBody {
  email: string;
  role: Exclude<Role, 'owner'>;
}
export interface CreateProjectBody {
  teamId: string;
  name: string;
}
export interface CreateFileBody {
  projectId: string;
  name?: string;
  /** Defaults to 'board'. */
  kind?: FileKind;
}
export interface UpdateFileBody {
  name?: string;
  projectId?: string;
  starred?: boolean;
  linkAccess?: LinkAccess;
}
export interface ShareFileBody {
  email: string;
  role: Exclude<Role, 'owner'>;
}
export interface CreateVersionBody {
  label: string;
}

/** Query for GET /api/files */
export interface FileQuery {
  projectId?: string;
  teamId?: string;
  q?: string;
  starred?: boolean;
  recent?: boolean;
  trash?: boolean;
  sharedWithMe?: boolean;
  sort?: 'updated' | 'name' | 'created';
}

/** WebSocket path for realtime sync of one file (Yjs sync + awareness protocol). */
export function syncPath(fileId: string): string {
  return `/api/files/${encodeURIComponent(fileId)}/sync`;
}

/** Awareness state each client publishes (presence, cursors, selection). */
export interface PresenceState {
  user: { id: string; name: string; color: string };
  pageId: string | null;
  cursor: { x: number; y: number } | null; // page coordinates
  selection: string[];
  /** When following someone, their user id. */
  following?: string | null;
  viewport?: { x: number; y: number; zoom: number; width: number; height: number };
}

// ---- connection keys (let an AI agent, via the Facet MCP server, act as you) ----

export interface ApiKeyInfo {
  id: string;
  name: string;
  /** First characters of the key, to tell keys apart. The full key is shown only once, when it is created. */
  prefix: string;
  createdAt: number;
  lastUsedAt: number | null;
}
export interface CreateKeyBody {
  name: string;
}
/** How to start the Facet MCP server for this key (command + args + environment). */
export interface McpSetup {
  command: string;
  args: string[];
  env: { FACET_URL: string; FACET_KEY: string };
}
export interface CreateKeyResponse {
  key: ApiKeyInfo;
  /** The secret key. Shown once: Facet only keeps a scrambled copy. */
  secret: string;
  setup: McpSetup;
}
