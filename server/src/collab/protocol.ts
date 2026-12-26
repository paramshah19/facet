// Wire format for /api/files/:fileId/sync. Standard y-protocols messages plus three small Facet extensions.
// The web client mirrors these constants in web/src/collab/protocol.ts; keep both in sync.
//
//   0 sync       (y-protocols/sync: step1 / step2 / update)
//   1 awareness  (y-protocols/awareness update)
//   100 ack-request  client → server: varUint seq. "Tell me when everything I sent before this is persisted."
//   101 ack          server → client: varUint seq. Everything the client sent before ack-request `seq` is stored.
//   102 role         server → client: varString role ('owner' | 'editor' | 'viewer'). Sent on connect and on change.
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';

export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
export const MSG_ACK_REQUEST = 100;
export const MSG_ACK = 101;
export const MSG_ROLE = 102;

/** Close codes (4000–4999 are application defined). */
export const CLOSE_UNAUTHORIZED = 4401;
export const CLOSE_FORBIDDEN = 4403;
export const CLOSE_NOT_FOUND = 4404;
export const CLOSE_BAD_MESSAGE = 4400;
export const CLOSE_TOO_BIG = 1009;
export const CLOSE_GOING_AWAY = 1001;
export const CLOSE_INTERNAL = 1011;

export function encodeAck(seq: number): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, MSG_ACK);
  encoding.writeVarUint(e, seq);
  return encoding.toUint8Array(e);
}

export function encodeRole(role: string): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, MSG_ROLE);
  encoding.writeVarString(e, role);
  return encoding.toUint8Array(e);
}

export function encodeAwarenessMessage(update: Uint8Array): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, MSG_AWARENESS);
  encoding.writeVarUint8Array(e, update);
  return encoding.toUint8Array(e);
}

export interface AwarenessEntry {
  clientId: number;
  clock: number;
  /** Parsed JSON state; null means "this client left". */
  state: Record<string, unknown> | null;
}

/** Decodes a raw awareness update (the payload inside an awareness message). Throws on malformed input. */
export function decodeAwarenessUpdate(update: Uint8Array): AwarenessEntry[] {
  const d = decoding.createDecoder(update);
  const n = decoding.readVarUint(d);
  if (n > 10_000) throw new Error('too many awareness entries');
  const out: AwarenessEntry[] = [];
  for (let i = 0; i < n; i++) {
    const clientId = decoding.readVarUint(d);
    const clock = decoding.readVarUint(d);
    const raw = JSON.parse(decoding.readVarString(d)) as unknown;
    const state = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    out.push({ clientId, clock, state });
  }
  return out;
}

export function encodeAwarenessUpdate(entries: AwarenessEntry[]): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, entries.length);
  for (const en of entries) {
    encoding.writeVarUint(e, en.clientId);
    encoding.writeVarUint(e, en.clock);
    encoding.writeVarString(e, JSON.stringify(en.state));
  }
  return encoding.toUint8Array(e);
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Stamps the authenticated identity onto a client's presence state so nobody can show up under someone else's
 * name. Keeps the client's color when it is a valid hex color.
 */
export function stampIdentity(
  state: Record<string, unknown>,
  user: { id: string; name: string },
): Record<string, unknown> {
  const prev = state.user && typeof state.user === 'object' ? (state.user as Record<string, unknown>) : {};
  const color = typeof prev.color === 'string' && HEX.test(prev.color) ? prev.color : '#7c6cff';
  return { ...state, user: { id: user.id, name: user.name, color } };
}
