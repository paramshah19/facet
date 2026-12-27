// The MCP server: the tools the agent sees. Each one calls Facet through FacetClient.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  BoardError,
  SHAPE_TYPES,
  STICKY_COLOR_NAMES,
  addConnectors,
  addSections,
  addShapes,
  addStickies,
  deleteNodes,
  summarize,
  updateNode,
} from './board';
import { FacetClient, FacetError } from './client';

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };

const ok = (value: unknown): Result => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });
const fail = (err: unknown): Result => {
  const message =
    err instanceof FacetError || err instanceof BoardError ? err.message : `Something went wrong: ${err instanceof Error ? err.message : String(err)}`;
  return { content: [{ type: 'text', text: message }], isError: true };
};

async function run(fn: () => Promise<unknown>): Promise<Result> {
  try {
    return ok(await fn());
  } catch (err) {
    return fail(err);
  }
}

const fileId = z.string().min(1).describe('Board id, from list_boards or create_board');
const pageId = z.string().optional().describe('Page id. Leave out for the first page.');
const color = z
  .string()
  .optional()
  .describe(`A colour name (${STICKY_COLOR_NAMES.join(', ')}) or a hex like #ffe299`);
const section = z.string().optional().describe('Id of a section to put this inside. Then x and y are measured from the section top-left.');
const shapeType = z.enum(SHAPE_TYPES);

export function createFacetMcpServer(client: FacetClient): McpServer {
  const server = new McpServer(
    { name: 'facet', version: '0.1.0' },
    {
      instructions:
        'Facet is a whiteboard app (like FigJam). Use list_boards to find a board, get_board to read it, and the add_/update_/delete_ tools to change it. ' +
        'Every change saves a "Before agent edit" version first, so the owner can undo it from version history. Coordinates are in page pixels; ' +
        'a sticky note is 240x240 and a default shape is 160x100. Leave x and y out to have new items placed in a tidy grid below what is already there.',
    },
  );

  server.registerTool(
    'facet_status',
    {
      title: 'Check the Facet connection',
      description: 'Checks that Facet is running and the connection key works. Returns who the agent is signed in as.',
      annotations: { readOnlyHint: true },
    },
    () => run(async () => ({ connected: true, url: client.baseUrl, user: (await client.me()).email })),
  );

  server.registerTool(
    'list_boards',
    {
      title: 'List boards',
      description: 'Lists whiteboards you can open, newest first. Optionally filter by name.',
      inputSchema: { query: z.string().optional().describe('Part of the board name') },
      annotations: { readOnlyHint: true },
    },
    ({ query }) =>
      run(async () =>
        (await client.listBoards(query)).map((f) => ({ id: f.id, name: f.name, role: f.role, updatedAt: new Date(f.updatedAt).toISOString() })),
      ),
  );

  server.registerTool(
    'get_board',
    {
      title: 'Read a board',
      description:
        'Returns everything on a board page: stickies, shapes, sections and connectors, each with id, text, position, size and colour. Connectors list the ids they join.',
      inputSchema: { fileId, pageId },
      annotations: { readOnlyHint: true },
    },
    ({ fileId: id, pageId: pid }) => run(() => client.read(id, (doc, file) => ({ board: file.name, ...summarize(doc, pid) }))),
  );

  server.registerTool(
    'create_board',
    {
      title: 'Create a board',
      description: 'Creates a new empty whiteboard in your Drafts (or in the project you name) and returns its id.',
      inputSchema: { name: z.string().min(1).max(100), projectId: z.string().optional() },
      annotations: { destructiveHint: false },
    },
    ({ name, projectId }) =>
      run(async () => {
        const f = await client.createBoard(name, projectId);
        return { id: f.id, name: f.name };
      }),
  );

  server.registerTool(
    'add_stickies',
    {
      title: 'Add sticky notes',
      description: 'Adds one or more sticky notes. Leave x and y out to auto-place them in a grid.',
      inputSchema: {
        fileId,
        pageId,
        items: z
          .array(z.object({ text: z.string(), color, x: z.number().optional(), y: z.number().optional(), section }))
          .min(1)
          .max(100),
      },
    },
    ({ fileId: id, pageId: pid, items }) => run(() => client.edit(id, (doc) => ({ created: addStickies(doc, pid, items) }))),
  );

  server.registerTool(
    'add_shapes',
    {
      title: 'Add shapes',
      description: 'Adds shapes (boxes, diamonds, ellipses...) with an optional label. Leave x and y out to auto-place them.',
      inputSchema: {
        fileId,
        pageId,
        items: z
          .array(
            z.object({
              text: z.string().optional(),
              shapeType: shapeType.optional(),
              color,
              x: z.number().optional(),
              y: z.number().optional(),
              width: z.number().optional(),
              height: z.number().optional(),
              section,
            }),
          )
          .min(1)
          .max(100),
      },
    },
    ({ fileId: id, pageId: pid, items }) => run(() => client.edit(id, (doc) => ({ created: addShapes(doc, pid, items) }))),
  );

  server.registerTool(
    'add_sections',
    {
      title: 'Add sections',
      description: 'Adds titled sections (labelled frames) to group things. Sections stack below existing ones unless you give a position.',
      inputSchema: {
        fileId,
        pageId,
        items: z
          .array(z.object({ title: z.string(), x: z.number().optional(), y: z.number().optional(), width: z.number().optional(), height: z.number().optional() }))
          .min(1)
          .max(50),
      },
    },
    ({ fileId: id, pageId: pid, items }) => run(() => client.edit(id, (doc) => ({ created: addSections(doc, pid, items) }))),
  );

  server.registerTool(
    'add_connectors',
    {
      title: 'Connect items with arrows',
      description: 'Draws arrows between sticky notes or shapes, by id. The arrows stay attached when the items move. By default each end attaches to the side facing the other item; use fromSide/toSide (with lineType elbow) to route a loop around other items.',
      inputSchema: {
        fileId,
        pageId,
        items: z
          .array(
            z.object({
              from: z.string().describe('Id of the item the arrow starts at'),
              to: z.string().describe('Id of the item the arrow points to'),
              label: z.string().optional(),
              lineType: z.enum(['straight', 'elbow', 'curved']).optional(),
              arrow: z.boolean().optional().describe('false for a plain line with no arrowhead'),
              fromSide: z.enum(['top', 'right', 'bottom', 'left']).optional().describe('Side of the start item to leave from. Leave out to pick the side facing the other item.'),
              toSide: z.enum(['top', 'right', 'bottom', 'left']).optional().describe('Side of the end item to arrive at. Use with elbow lines to route around other items.'),
            }),
          )
          .min(1)
          .max(100),
      },
    },
    ({ fileId: id, pageId: pid, items }) => run(() => client.edit(id, (doc) => ({ created: addConnectors(doc, pid, items) }))),
  );

  server.registerTool(
    'update_item',
    {
      title: 'Change an item',
      description: 'Changes the text, colour, position, size or shape of one sticky note, shape or section (use "title" for a section).',
      inputSchema: {
        fileId,
        itemId: z.string(),
        text: z.string().optional(),
        title: z.string().optional(),
        color,
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        shapeType: shapeType.optional(),
      },
    },
    ({ fileId: id, itemId, ...patch }) => run(() => client.edit(id, (doc) => ({ updated: updateNode(doc, itemId, patch) }))),
  );

  server.registerTool(
    'delete_items',
    {
      title: 'Delete items',
      description:
        'Deletes stickies, shapes, sections or connectors by id. Deleting a section also deletes what is inside it, and arrows attached to a deleted item go too. The owner can undo from version history.',
      inputSchema: { fileId, ids: z.array(z.string()).min(1).max(100) },
      annotations: { destructiveHint: true },
    },
    ({ fileId: id, ids }) => run(() => client.edit(id, (doc) => deleteNodes(doc, ids))),
  );

  return server;
}
