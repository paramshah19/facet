import { describe, expect, it } from 'vitest';
import type { McpSetup } from '@facet/shared';
import { claudeCodeCommand, claudeDesktopConfig } from './ConnectClaude';

const setup: McpSetup = {
  command: 'node',
  args: ['C:\\Users\\Some One\\app\\node_modules\\tsx\\dist\\cli.mjs', 'C:\\Users\\Some One\\app\\mcp\\src\\index.ts'],
  env: { FACET_URL: 'http://127.0.0.1:3001', FACET_KEY: 'fk_abc123' },
};

describe('connect to Claude setup text', () => {
  it('builds a Claude Code command that quotes paths with spaces and carries the key and address', () => {
    const cmd = claudeCodeCommand(setup);
    expect(cmd.startsWith('claude mcp add facet --scope user')).toBe(true);
    expect(cmd).toContain('--env FACET_KEY=fk_abc123');
    expect(cmd).toContain('--env FACET_URL=http://127.0.0.1:3001');
    expect(cmd).toContain('-- node "C:\\Users\\Some One\\app\\node_modules\\tsx\\dist\\cli.mjs" "C:\\Users\\Some One\\app\\mcp\\src\\index.ts"');
  });

  it('builds valid JSON for the Claude Desktop config with the same command, args and env', () => {
    const parsed = JSON.parse(claudeDesktopConfig(setup));
    expect(parsed).toEqual({ mcpServers: { facet: { command: 'node', args: setup.args, env: setup.env } } });
  });
});
