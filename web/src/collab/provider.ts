// Realtime sync client for one open file. Framework free (the React hook lives in index.tsx).
//
// - y-protocols sync + awareness over a WebSocket, with jittered exponential backoff reconnects.
// - Remote updates are applied with the provider as transaction origin, so they are never undoable and
//   never flagged as local edits.
// - "Saved" means persisted: after local edits the provider sends an ack request and waits for the
//   server's ack. While the socket is down, dirty edits are pushed over HTTP (`PUT /content`, a merge)
//   so they survive a blocked WebSocket or a closed tab, and the socket catches up when it returns.
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { syncPath, type Role } from '@facet/shared';
import { FATAL_CLOSE_CODES, MSG_ACK, MSG_AWARENESS, MSG_ROLE, MSG_SYNC, encodeAckRequest } from './protocol';

export interface ProviderStatus {
  /** Socket open. */
  connected: boolean;
  /** Initial state exchange with the server finished (this connection). */
  synced: boolean;
  role: Role | null;
  /** Local edits not yet confirmed as stored. */
  dirty: boolean;
  /** Set when the server refused us for good (access removed, not signed in, file gone). */
  fatal: number | null;
}

export interface ProviderOptions {
  url?: string;
  WebSocketImpl?: typeof WebSocket;
  /** Reconnect delay bounds in ms. */
  backoff?: { min: number; max: number };
  /** Delay between a local edit and the ack request. */
  ackDelayMs?: number;
  /** While disconnected with unsaved edits, push them over HTTP after this long. 0 disables. */
  httpFallbackMs?: number;
  /** Performs the HTTP save of a Yjs update (defaults to PUT /api/files/:id/content). */
  httpSave?: (fileId: string, update: Uint8Array, keepalive: boolean) => Promise<void>;
}

const defaultUrl = (fileId: string): string => {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${syncPath(fileId)}`;
};

async function defaultHttpSave(fileId: string, update: Uint8Array, keepalive: boolean): Promise<void> {
  const res = await fetch(`/api/files/${encodeURIComponent(fileId)}/content`, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream' },
    body: update as unknown as BodyInit,
    credentials: 'same-origin',
    keepalive: keepalive && update.byteLength < 60_000,
  });
  if (!res.ok) throw new Error(`save failed: ${res.status}`);
}

function encodeAwareness(awareness: awarenessProtocol.Awareness, ids: number[]): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, MSG_AWARENESS);
  encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(awareness, ids));
  return encoding.toUint8Array(e);
}

export class SyncProvider {
  readonly awareness: awarenessProtocol.Awareness;
  status: ProviderStatus = { connected: false, synced: false, role: null, dirty: false, fatal: null };

  private ws: WebSocket | null = null;
  private listeners = new Set<(s: ProviderStatus) => void>();
  private destroyed = false;
  private attempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private ackTimer: ReturnType<typeof setTimeout> | null = null;
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by every local update. */
  private clock = 0;
  private ackedClock = 0;
  private ackSeq = 0;
  private ackClocks = new Map<number, number>();
  /** State vector at the last successful HTTP save (or load). */
  private httpSV: Uint8Array;
  private httpInflight = false;
  private readonly opts: Required<Omit<ProviderOptions, 'url' | 'WebSocketImpl'>> &
    Pick<ProviderOptions, 'url' | 'WebSocketImpl'>;
  private readonly cleanups: Array<() => void> = [];

  constructor(
    readonly ydoc: Y.Doc,
    readonly fileId: string,
    opts: ProviderOptions = {},
  ) {
    this.opts = {
      backoff: { min: 500, max: 15_000 },
      ackDelayMs: 120,
      httpFallbackMs: 4000,
      httpSave: defaultHttpSave,
      ...opts,
    };
    this.awareness = new awarenessProtocol.Awareness(ydoc);
    this.awareness.setLocalState(null);
    this.httpSV = Y.encodeStateVector(ydoc);

    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === this) return;
      this.clock++;
      this.setStatus({ dirty: true });
      this.sendSync(update);
      this.scheduleAck();
      this.scheduleFallback();
    };
    ydoc.on('update', onUpdate);
    this.cleanups.push(() => ydoc.off('update', onUpdate));

    const onAwareness = (
      { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown,
    ) => {
      if (origin === this) return;
      const changed = [...added, ...updated, ...removed].filter((id) => id === ydoc.clientID);
      if (!changed.length) return; // only our own state is ever published
      this.send(encodeAwareness(this.awareness, changed));
    };
    this.awareness.on('update', onAwareness);
    this.cleanups.push(() => this.awareness.off('update', onAwareness));

    if (typeof window !== 'undefined') {
      const onOnline = () => {
        if (!this.status.connected && !this.status.fatal) this.reconnectNow();
      };
      const onOffline = () => this.ws?.close();
      const onHide = () => {
        if (document.visibilityState === 'hidden') void this.flushHttp(true);
      };
      const onPageHide = () => void this.flushHttp(true);
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      window.addEventListener('pagehide', onPageHide);
      document.addEventListener('visibilitychange', onHide);
      this.cleanups.push(() => {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
        window.removeEventListener('pagehide', onPageHide);
        document.removeEventListener('visibilitychange', onHide);
      });
    }
  }

  onStatus(listener: (s: ProviderStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private setStatus(patch: Partial<ProviderStatus>): void {
    const next = { ...this.status, ...patch };
    if ((Object.keys(next) as Array<keyof ProviderStatus>).every((k) => next[k] === this.status[k])) return;
    this.status = next;
    for (const l of this.listeners) l(next);
  }

  // ---------------------------------------------------------------- connection

  connect(): void {
    if (this.destroyed || this.ws || this.status.fatal) return;
    const Impl = this.opts.WebSocketImpl ?? WebSocket;
    let ws: WebSocket;
    try {
      ws = new Impl(this.opts.url ?? defaultUrl(this.fileId));
    } catch {
      this.scheduleReconnect();
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempts = 0;
      this.setStatus({ connected: true, synced: false });
      // ask for what we lack; the server asks for what it lacks with its own step 1
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, MSG_SYNC);
      syncProtocol.writeSyncStep1(e, this.ydoc);
      this.send(encoding.toUint8Array(e));
      if (this.awareness.getLocalState()) this.send(encodeAwareness(this.awareness, [this.ydoc.clientID]));
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws || !(ev.data instanceof ArrayBuffer)) return;
      try {
        this.onMessage(new Uint8Array(ev.data));
      } catch (err) {
        console.warn('collab: bad message', err);
        ws.close();
      }
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      // peers we heard about are unknown now; the server resends everyone on reconnect
      const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.ydoc.clientID);
      if (others.length) awarenessProtocol.removeAwarenessStates(this.awareness, others, this);
      const fatal = FATAL_CLOSE_CODES.has(ev.code) ? ev.code : null;
      this.setStatus({ connected: false, synced: false, fatal });
      if (!this.destroyed && !fatal) this.scheduleReconnect();
      if (this.status.dirty) this.scheduleFallback();
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer) return;
    const { min, max } = this.opts.backoff;
    const base = Math.min(max, min * 2 ** this.attempts++);
    const delay = base / 2 + Math.random() * (base / 2); // jitter: never synchronised across clients
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  /** Reconnect without waiting (network came back). */
  reconnectNow(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.attempts = 0;
    this.connect();
  }

  private send(msg: Uint8Array): void {
    const ws = this.ws;
    if (ws && ws.readyState === 1) ws.send(msg);
  }

  private sendSync(update: Uint8Array): void {
    // Viewers send too: the server drops everything except updates that only touch their own comments.
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_SYNC);
    syncProtocol.writeUpdate(e, update);
    this.send(encoding.toUint8Array(e));
  }

  private onMessage(bytes: Uint8Array): void {
    const d = decoding.createDecoder(bytes);
    switch (decoding.readVarUint(d)) {
      case MSG_SYNC: {
        const e = encoding.createEncoder();
        encoding.writeVarUint(e, MSG_SYNC);
        const sub = syncProtocol.readSyncMessage(d, e, this.ydoc, this);
        if (encoding.length(e) > 1) this.send(encoding.toUint8Array(e));
        if (sub === syncProtocol.messageYjsSyncStep2 && !this.status.synced) {
          this.setStatus({ synced: true });
          if (this.status.dirty) this.requestAck();
        }
        return;
      }
      case MSG_AWARENESS:
        awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(d), this);
        return;
      case MSG_ACK: {
        const seq = decoding.readVarUint(d);
        const clock = this.ackClocks.get(seq);
        if (clock === undefined) return;
        for (const [k, c] of this.ackClocks) if (c <= clock) this.ackClocks.delete(k);
        this.markSaved(clock);
        return;
      }
      case MSG_ROLE:
        this.setStatus({ role: decoding.readVarString(d) as Role });
        return;
      default:
        return; // unknown extension: ignore
    }
  }

  // ---------------------------------------------------------------- "saved" tracking

  private markSaved(clock: number): void {
    this.ackedClock = Math.max(this.ackedClock, clock);
    if (this.ackedClock >= this.clock) {
      this.setStatus({ dirty: false });
      if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
  }

  private scheduleAck(): void {
    if (this.ackTimer) return;
    this.ackTimer = setTimeout(() => {
      this.ackTimer = null;
      this.requestAck();
    }, this.opts.ackDelayMs);
  }

  private requestAck(): void {
    if (!this.ws || this.ws.readyState !== 1 || !this.status.synced) return;
    const seq = ++this.ackSeq;
    this.ackClocks.set(seq, this.clock);
    this.send(encodeAckRequest(seq));
  }

  private scheduleFallback(): void {
    const ms = this.opts.httpFallbackMs;
    if (!ms || this.fallbackTimer || this.destroyed || this.status.role === 'viewer') return;
    this.fallbackTimer = setTimeout(() => {
      this.fallbackTimer = null;
      if (!this.status.dirty || this.destroyed) return;
      if (this.status.connected && this.status.synced) {
        // the socket is up and an ack is on its way; look again later in case it never comes
        this.requestAck();
        this.scheduleFallback();
        return;
      }
      void this.flushHttp(false).finally(() => {
        if (this.status.dirty && !this.destroyed) this.scheduleFallback();
      });
    }, ms);
  }

  /** Saves everything since the last HTTP save over HTTP. Used while disconnected and when the tab hides. */
  async flushHttp(keepalive: boolean): Promise<void> {
    if (this.httpInflight || this.status.role === 'viewer' || !this.status.dirty) return;
    if (!keepalive && this.status.connected && this.status.synced) return;
    const sv = Y.encodeStateVector(this.ydoc);
    const update = Y.encodeStateAsUpdate(this.ydoc, this.httpSV);
    if (update.byteLength <= 2) return;
    const clock = this.clock;
    this.httpInflight = true;
    try {
      await this.opts.httpSave(this.fileId, update, keepalive);
      this.httpSV = sv;
      this.markSaved(clock);
    } catch {
      /* stays dirty; retried */
    } finally {
      this.httpInflight = false;
    }
  }

  // ---------------------------------------------------------------- lifecycle

  /** True while local edits are not confirmed stored. */
  get unsaved(): boolean {
    return this.ackedClock < this.clock;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const t of [this.reconnectTimer, this.ackTimer, this.fallbackTimer]) if (t) clearTimeout(t);
    // tell peers we left (the server also does this when the socket closes)
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.ydoc.clientID], 'destroy');
    this.cleanups.forEach((c) => c());
    this.awareness.destroy();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = ws.onmessage = ws.onerror = ws.onopen = null;
      try {
        ws.close(1000);
      } catch {
        /* ignore */
      }
    }
    this.setStatus({ connected: false, synced: false });
    this.listeners.clear();
  }
}
