// The sync provider of the open editor (one per editor page), for UI that must wait for "saved".
import type { SyncProvider } from './provider';

let current: SyncProvider | null = null;

export function setProvider(p: SyncProvider | null): void {
  current = p;
}
export function getProvider(): SyncProvider | null {
  return current;
}
