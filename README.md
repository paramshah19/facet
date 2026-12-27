# Facet

A free, self-hosted whiteboard and design tool, modelled on FigJam and Figma. Everything runs on your own computer; nothing is uploaded anywhere.

## Use it as an app (Windows)

```
npm install
npm run app:install
```

This builds the Facet desktop app (`desktop/out/Facet-win32-x64/Facet.exe`, an Electron window, no browser needed) and adds **Facet** to the Start Menu, so you can type "Facet" into Windows search to open it. Opening it:

1. starts the Facet server quietly in the background on http://localhost:3001 (it builds the web app first if needed), then
2. opens Facet in its own app window. Closing the window stops the server it started.

If a Facet server is already running on :3001 (for example `npm run dev`), the app uses it and leaves it running.

- **Data:** `data/` in this folder (`facet.db` plus uploaded images). Back up that folder to back up everything.
- **Logs:** `%LOCALAPPDATA%\Facet\desktop-server.log`.
- **Desktop shortcut too:** `powershell -ExecutionPolicy Bypass -File launcher\install.ps1 -Desktop`
- **Remove the shortcuts:** `npm run app:uninstall`
- **After pulling new code:** run `npm run build`, then reopen Facet. After changing `desktop/`, run `npm run package --prefix desktop`.
- **No Electron?** If `desktop/out` doesn't exist, the shortcut falls back to `launcher/facet.vbs`, which opens Facet in a Chrome or Edge app window.

## Connect an AI agent

Let any agent that supports MCP (the Model Context Protocol) read and edit your boards: sticky notes, shapes, sections and arrows.

1. Open Facet > **Settings** > **Connect an agent** > **Create connection key**.
2. Copy the setup it shows: the Claude Code command, or the `mcpServers` JSON block used by Claude Desktop, Cursor and many other MCP apps. If your agent uses a different config format, enter the same command, arguments and environment values. The key is shown once.
3. Keep Facet open. Ask your agent: "Use facet_status to check the Facet connection."

Your agent can only see what you can see. Before every change Facet saves a version called "Before agent edit", so you can undo from version history. Revoke a key in the same Settings card. The MCP server is in `mcp/` (tools: `facet_status`, `list_boards`, `get_board`, `create_board`, `add_stickies`, `add_shapes`, `add_sections`, `add_connectors`, `update_item`, `delete_items`). To try things without touching your real boards: `node scripts/test-server.mjs` (port 3111, throwaway data).

## Develop

```
npm run dev        # server on :3001, web on :5173 with hot reload
npm test           # unit tests (Vitest)
npm run test:e2e   # browser tests (Playwright)
```

Architecture and API: `docs/ARCHITECTURE.md`, `docs/API.md`.

## License

MIT. See [LICENSE](LICENSE).

Not affiliated with or endorsed by Figma. Figma and FigJam are trademarks of Figma, Inc.
