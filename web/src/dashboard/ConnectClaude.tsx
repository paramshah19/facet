// Settings card: connect Facet to an AI agent. Creates a connection key and shows the ready-to-paste setup (once).
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import type { ApiKeyInfo, CreateKeyResponse, McpSetup } from '@facet/shared';
import { api } from '../app/api';
import { errorMessage, useToast } from './toast';

/** `claude mcp add ...` for Claude Code. Quotes values so paths with spaces work in PowerShell and bash. */
export function claudeCodeCommand(setup: McpSetup): string {
  const q = (s: string) => `"${s.replace(/"/g, '\\"')}"`;
  return `claude mcp add facet --scope user --env FACET_URL=${setup.env.FACET_URL} --env FACET_KEY=${setup.env.FACET_KEY} -- ${setup.command} ${setup.args.map(q).join(' ')}`;
}

/** The mcpServers block used by Claude Desktop, Cursor and other MCP apps. */
export function claudeDesktopConfig(setup: McpSetup): string {
  return JSON.stringify({ mcpServers: { facet: { command: setup.command, args: setup.args, env: setup.env } } }, null, 2);
}

function when(ms: number | null): string {
  return ms ? new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never';
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy. Select the text and copy it yourself.');
    }
  }
  return (
    <div className="dash-code">
      <div className="dash-code__head">
        <span>{label}</span>
        <button type="button" className="dash-btn dash-btn--sm dash-btn--ghost" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="dash-code__body" tabIndex={0}>
        {text}
      </pre>
    </div>
  );
}

export default function ConnectClaude() {
  const toast = useToast();
  const [keys, setKeys] = useState<ApiKeyInfo[] | null>(null);
  const [name, setName] = useState('My agent');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<CreateKeyResponse | null>(null);
  const ids = { name: useId(), err: useId() };

  const load = useCallback(async () => {
    try {
      setKeys((await api.get<{ keys: ApiKeyInfo[] }>('/keys')).keys);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    const v = name.trim();
    if (!v) return setError('Give the key a name.');
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<CreateKeyResponse>('/keys', { name: v });
      setFresh(res);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(k: ApiKeyInfo) {
    if (!window.confirm(`Revoke "${k.name}"? Anything using this key will stop working straight away.`)) return;
    try {
      await api.delete(`/keys/${encodeURIComponent(k.id)}`);
      if (fresh?.key.id === k.id) setFresh(null);
      await load();
      toast.show('Key revoked');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <section className="dash-card" aria-labelledby="set-claude">
      <div className="dash-card__head">
        <h2 id="set-claude" className="dash-card__title">
          Connect an agent
        </h2>
        <p className="dash-card__desc">
          Let your AI agent read and edit your boards: add sticky notes, shapes and arrows, and tidy things up. It can only see what you can see. Before every
          change Facet saves a version called “Before agent edit”, so you can undo it from version history.
        </p>
      </div>

      {fresh && (
        <div className="dash-keynew" role="status">
          <p className="dash-keynew__warn">
            <strong>Copy this now.</strong> Facet only keeps a scrambled copy of the key, so it cannot be shown again. If you lose it, revoke it and make a new one.
          </p>
          <CopyBlock label="Claude Code: paste this in a terminal" text={claudeCodeCommand(fresh.setup)} />
          <CopyBlock label="Claude Desktop, Cursor and other MCP apps: add this to the MCP config, then restart the app" text={claudeDesktopConfig(fresh.setup)} />
          <p className="dash-card__desc">
            Then ask your agent: “Use facet_status to check the Facet connection.” Facet needs to be open for your agent to reach it.
          </p>
          <button type="button" className="dash-btn dash-btn--sm" onClick={() => setFresh(null)}>
            I’ve copied it
          </button>
        </div>
      )}

      <form onSubmit={create} noValidate className="dash-form">
        <div className="dash-field">
          <label className="dash-field__label" htmlFor={ids.name}>
            Key name
          </label>
          <input
            id={ids.name}
            className="dash-input"
            value={name}
            maxLength={60}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? ids.err : undefined}
            onChange={(e) => setName(e.target.value)}
          />
          {error && (
            <p id={ids.err} className="dash-field__error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="dash-form__actions">
          <button type="submit" className="dash-btn dash-btn--primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create connection key'}
          </button>
        </div>
      </form>

      {keys && keys.length > 0 && (
        <ul className="dash-keys" aria-label="Your connection keys">
          {keys.map((k) => (
            <li key={k.id} className="dash-keys__row">
              <div>
                <div className="dash-keys__name">{k.name}</div>
                <div className="dash-keys__meta">
                  {k.prefix}… · created {when(k.createdAt)} · last used {when(k.lastUsedAt)}
                </div>
              </div>
              <button type="button" className="dash-btn dash-btn--sm dash-btn--danger" onClick={() => void revoke(k)}>
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
