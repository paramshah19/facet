// Creates the Episode 1 visuals board in a running Facet using a connection key.
// Usage: FACET_URL=http://127.0.0.1:3001 FACET_KEY=fk_... node node_modules/tsx/dist/cli.mjs mcp/examples/run-episode-1-board.ts
import { FacetClient } from '../src/client';
import { buildEpisode1Board } from './episode-1-board';

const key = process.env.FACET_KEY;
if (!key) throw new Error('Set FACET_KEY (Facet > Settings > Connect to Claude).');
const client = new FacetClient(process.env.FACET_URL ?? 'http://127.0.0.1:3001', key);
const file = await client.createBoard(process.env.BOARD_NAME ?? 'Episode 1 visuals: AI explained from zero');
const result = await client.edit(file.id, (doc) => buildEpisode1Board(doc));
console.log(`BOARD ${file.id} ${JSON.stringify(result)}`);
