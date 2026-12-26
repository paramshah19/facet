// Command registry: the one place menus, context menus, the shortcut handler and the toolbar look
// up actions. Any workstream registers its own commands (e.g. from its runtime component or module
// top level) instead of editing another team's UI. The editor-engine workstream owns this file.

export type CommandGroup = 'edit' | 'object' | 'arrange' | 'view' | 'text' | 'component' | 'layout' | 'file' | 'plugin';

export interface Command {
  id: string;
  label: string;
  group: CommandGroup;
  /**
   * Shortcut in the form 'Mod+Shift+K', 'Alt+A', 'Delete', 'Shift+A', '['. `Mod` = Ctrl on
   * Windows/Linux, Cmd on macOS. Matching is case-insensitive on the key.
   */
  shortcut?: string;
  /** Extra shortcuts that trigger the same command (not shown in menus), e.g. 'Backspace'. */
  altShortcuts?: string[];
  /** Keep out of menus (still reachable by shortcut), e.g. nudge commands. */
  hidden?: boolean;
  /** Show in the canvas context menu when enabled. */
  contextMenu?: boolean;
  enabled?: () => boolean;
  run: () => void | Promise<void>;
}

const commands = new Map<string, Command>();
const listeners = new Set<() => void>();

export function registerCommand(cmd: Command): () => void {
  commands.set(cmd.id, cmd);
  listeners.forEach((l) => l());
  return () => {
    if (commands.get(cmd.id) === cmd) commands.delete(cmd.id);
    listeners.forEach((l) => l());
  };
}

export function registerCommands(cmds: Command[]): () => void {
  const offs = cmds.map(registerCommand);
  return () => offs.forEach((o) => o());
}

export function getCommand(id: string): Command | undefined {
  return commands.get(id);
}

export function listCommands(): Command[] {
  return [...commands.values()];
}

export function runCommand(id: string): boolean {
  const cmd = commands.get(id);
  if (!cmd || (cmd.enabled && !cmd.enabled())) return false;
  void cmd.run();
  return true;
}

export function onCommandsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

const CODE_KEYS: Record<string, string> = {
  bracketleft: '[',
  bracketright: ']',
  equal: '=',
  minus: '-',
  backslash: '\\',
  slash: '/',
  period: '.',
  comma: ',',
  semicolon: ';',
  quote: "'",
  backquote: '`',
};

/** True when a keyboard event matches a shortcut string. */
export function matchesShortcut(e: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut.split('+');
  let key = parts.pop()!.toLowerCase();
  if (key === '' && shortcut.endsWith('+')) key = '+';
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mods.has('mod') !== mod) return false;
  if (mods.has('shift') !== e.shiftKey) return false;
  if (mods.has('alt') !== e.altKey) return false;
  const k = (e.key ?? '').toLowerCase();
  const code = (e.code ?? '').toLowerCase();
  if (key === 'space') return code === 'space';
  if (k === key) return true;
  if (code === `key${key}` || code === `digit${key}` || code === `numpad${key}`) return true;
  if (CODE_KEYS[code] === key) return true;
  if (key === '=' && (k === '+' || code === 'numpadadd')) return true;
  if (key === '-' && (k === '_' || code === 'numpadsubtract')) return true;
  return false;
}

/** All shortcuts of a command (primary first). */
export function commandShortcuts(cmd: Command): string[] {
  return [...(cmd.shortcut ? [cmd.shortcut] : []), ...(cmd.altShortcuts ?? [])];
}

/** Human label for a shortcut on the current platform, e.g. '⌘⇧K' or 'Ctrl+Shift+K'. */
export function formatShortcut(shortcut: string): string {
  if (!isMac) return shortcut.replace('Mod', 'Ctrl');
  return shortcut
    .replace('Mod+', '⌘')
    .replace('Shift+', '⇧')
    .replace('Alt+', '⌥');
}
