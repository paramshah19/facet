// Mirror of server/src/collab/protocol.ts (wire format of /api/files/:fileId/sync). Keep both in sync.
//   0 sync, 1 awareness (y-protocols); 100 ack-request (client), 101 ack (server), 102 role (server).
import * as encoding from 'lib0/encoding';

export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
export const MSG_ACK_REQUEST = 100;
export const MSG_ACK = 101;
export const MSG_ROLE = 102;

/** Close codes after which retrying cannot help. */
export const CLOSE_UNAUTHORIZED = 4401;
export const CLOSE_FORBIDDEN = 4403;
export const CLOSE_NOT_FOUND = 4404;
export const FATAL_CLOSE_CODES: ReadonlySet<number> = new Set([CLOSE_UNAUTHORIZED, CLOSE_FORBIDDEN, CLOSE_NOT_FOUND]);

export function encodeAckRequest(seq: number): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, MSG_ACK_REQUEST);
  encoding.writeVarUint(e, seq);
  return encoding.toUint8Array(e);
}
