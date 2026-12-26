import type { AutoLayout, Effect, NodeType, Paint, SceneNode, TextStyleProps } from './model';

export const DEFAULT_TEXT_STYLE: TextStyleProps = {
  fontFamily: 'Inter',
  fontSize: 16,
  fontWeight: 400,
  italic: false,
  lineHeight: 0,
  letterSpacing: 0,
  textAlign: 'left',
  verticalAlign: 'top',
  textDecoration: 'none',
  textCase: 'none',
};

export const DEFAULT_AUTO_LAYOUT: AutoLayout = {
  mode: 'none',
  gap: 10,
  paddingTop: 10,
  paddingRight: 10,
  paddingBottom: 10,
  paddingLeft: 10,
  justify: 'start',
  align: 'start',
  wrap: false,
};

export function solid(color: string, opacity = 1): Paint {
  return { type: 'solid', color: color.toLowerCase(), opacity, visible: true };
}

export function dropShadow(): Effect {
  return { type: 'drop-shadow', visible: true, color: '#000000', opacity: 0.25, x: 0, y: 4, blur: 4, spread: 0 };
}

const NAMES: Record<NodeType, string> = {
  document: 'Document',
  page: 'Page',
  frame: 'Frame',
  group: 'Group',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  polygon: 'Polygon',
  star: 'Star',
  vector: 'Vector',
  text: 'Text',
  component: 'Component',
  instance: 'Instance',
  sticky: 'Sticky',
  shape: 'Shape',
  connector: 'Connector',
  section: 'Section',
};

export function defaultName(type: NodeType): string {
  return NAMES[type];
}

/** Builds a complete node with sensible defaults for its type; `init` wins over defaults. */
export function createNodeData(init: Partial<SceneNode> & { id: string; type: NodeType }): SceneNode {
  const { type } = init;
  const base: SceneNode = {
    id: init.id,
    type,
    name: defaultName(type),
    parentId: null,
    index: 'V',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    flipX: false,
    flipY: false,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    fills: [],
    strokes: [],
    strokeWidth: 1,
    strokeAlign: 'inside',
    strokeDash: [],
    strokeCap: 'butt',
    strokeJoin: 'miter',
    effects: [],
    cornerRadius: 0,
    cornerRadii: null,
    constraints: { horizontal: 'left', vertical: 'top' },
  };

  switch (type) {
    case 'rectangle':
    case 'polygon':
    case 'star':
    case 'ellipse':
      base.fills = [solid('#d9d9d9')];
      break;
    case 'vector':
      base.strokes = [solid('#000000')];
      base.strokeAlign = 'center';
      base.windingRule = 'nonzero';
      break;
    case 'line':
      base.height = 0;
      base.strokes = [solid('#000000')];
      base.strokeAlign = 'center';
      break;
    case 'frame':
    case 'component':
    case 'instance':
      base.fills = [solid('#ffffff')];
      base.clipContent = true;
      base.layout = { ...DEFAULT_AUTO_LAYOUT };
      base.sizingH = 'fixed';
      base.sizingV = 'fixed';
      break;
    case 'text':
      base.fills = [solid('#000000')];
      base.characters = '';
      base.textStyle = { ...DEFAULT_TEXT_STYLE };
      base.textAutoResize = 'width';
      base.height = 19;
      break;
    case 'page':
      base.backgroundColor = '#f5f5f5';
      base.flowStartId = null;
      break;
    // Whiteboard defaults (values observed in FigJam)
    case 'shape':
      base.width = 160;
      base.height = 100;
      base.fills = [solid('#ffffff')];
      base.strokes = [solid('#757575')];
      base.strokeWidth = 3;
      base.strokeAlign = 'center';
      base.cornerRadius = 4;
      base.shapeType = 'square';
      base.characters = '';
      base.textStyle = { ...DEFAULT_TEXT_STYLE, fontSize: 16, textAlign: 'center', verticalAlign: 'middle' };
      base.textAutoResize = 'none';
      break;
    case 'sticky':
      base.width = 240;
      base.height = 240;
      base.fills = [solid('#ffe299')];
      base.characters = '';
      base.authorName = '';
      base.textStyle = { ...DEFAULT_TEXT_STYLE, fontSize: 16, textAlign: 'left', verticalAlign: 'top' };
      base.textAutoResize = 'none';
      base.effects = [{ type: 'drop-shadow', visible: true, color: '#000000', opacity: 0.12, x: 0, y: 2, blur: 4, spread: 0 }];
      break;
    case 'connector':
      base.strokes = [solid('#757575')];
      base.strokeWidth = 3;
      base.strokeAlign = 'center';
      base.lineType = 'straight';
      base.arrowStart = 'none';
      base.arrowEnd = 'arrow';
      base.characters = '';
      base.labelPosition = 0.5;
      base.connectorStart = { nodeId: null, side: 'auto', x: 0, y: 0 };
      base.connectorEnd = { nodeId: null, side: 'auto', x: 100, y: 0 };
      base.textStyle = { ...DEFAULT_TEXT_STYLE, fontSize: 14, textAlign: 'center' };
      break;
    case 'section':
      base.width = 640;
      base.height = 260;
      base.fills = [solid('#ffffff')];
      base.strokes = [solid('#d9d9d9')];
      base.strokeWidth = 1;
      base.cornerRadius = 8;
      base.clipContent = false;
      base.contentsHidden = false;
      break;
  }
  if (type === 'polygon') base.pointCount = 3;
  if (type === 'star') {
    base.pointCount = 5;
    base.innerRadius = 0.38;
  }
  if (type === 'component') base.description = '';
  if (type === 'instance') base.overrides = [];

  return { ...base, ...init } as SceneNode;
}
