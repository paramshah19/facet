// Facet document model. This is the single source of truth for what a design file contains.
// Every node is stored flat in a Yjs map keyed by id; hierarchy is parentId + fractional `index`.
// Coordinates: x/y are relative to the parent's top-left (pages are the origin for top-level nodes).
// Rotation is in degrees, clockwise, around the node's center.

export type NodeType =
  | 'document'
  | 'page'
  | 'frame'
  | 'group'
  | 'rectangle'
  | 'ellipse'
  | 'line'
  | 'polygon'
  | 'star'
  | 'vector'
  | 'text'
  | 'component'
  | 'instance'
  // ---- whiteboard (FigJam-style boards) ----
  | 'sticky'
  | 'shape'
  | 'connector'
  | 'section';

/** Node types that can hold children. */
export const CONTAINER_TYPES: ReadonlySet<NodeType> = new Set([
  'document',
  'page',
  'frame',
  'group',
  'component',
  'instance',
  'section',
]);

/** Node types that behave like frames (clip, auto-layout, prototype destinations). */
export const FRAME_LIKE_TYPES: ReadonlySet<NodeType> = new Set(['frame', 'component', 'instance']);

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';

/** Hex color, always `#rrggbb` lowercase. Alpha lives in the separate `opacity` fields. */
export type Hex = string;

export interface ColorStop {
  position: number; // 0..1
  color: Hex;
  opacity: number; // 0..1
}

export interface SolidPaint {
  type: 'solid';
  color: Hex;
  opacity: number;
  visible: boolean;
}

export interface GradientPaint {
  type: 'linear' | 'radial' | 'angular';
  stops: ColorStop[];
  /** Linear/angular: direction in degrees, 0 = left→right, 90 = top→bottom. */
  angle: number;
  opacity: number;
  visible: boolean;
}

export interface ImagePaint {
  type: 'image';
  assetId: string;
  scaleMode: 'fill' | 'fit' | 'tile' | 'stretch';
  opacity: number;
  visible: boolean;
}

export type Paint = SolidPaint | GradientPaint | ImagePaint;

export interface Effect {
  type: 'drop-shadow' | 'inner-shadow' | 'layer-blur' | 'background-blur';
  visible: boolean;
  color: Hex; // shadows only
  opacity: number; // shadows only
  x: number;
  y: number;
  blur: number;
  spread: number;
}

export type ConstraintH = 'left' | 'right' | 'left-right' | 'center' | 'scale';
export type ConstraintV = 'top' | 'bottom' | 'top-bottom' | 'center' | 'scale';

export interface AutoLayout {
  mode: 'none' | 'horizontal' | 'vertical';
  gap: number;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  /** Main-axis distribution. */
  justify: 'start' | 'center' | 'end' | 'space-between';
  /** Cross-axis alignment. */
  align: 'start' | 'center' | 'end' | 'stretch';
  wrap: boolean;
}

export type SizingMode = 'fixed' | 'hug' | 'fill';

export type InteractionTrigger = 'click' | 'hover' | 'press' | 'after-delay';
export type InteractionAction = 'navigate' | 'back' | 'open-overlay' | 'close-overlay' | 'open-url' | 'scroll-to';
export type TransitionType =
  | 'instant'
  | 'dissolve'
  | 'slide-left'
  | 'slide-right'
  | 'slide-up'
  | 'slide-down'
  | 'push-left'
  | 'push-right'
  | 'smart-animate';

export interface Interaction {
  id: string;
  trigger: InteractionTrigger;
  delayMs: number; // used by after-delay
  action: InteractionAction;
  destinationId: string | null; // frame id for navigate/open-overlay/scroll-to
  url: string | null; // for open-url
  transition: { type: TransitionType; durationMs: number; easing: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' };
}

export interface ExportSetting {
  format: 'png' | 'jpg' | 'svg' | 'pdf';
  /** Raster scale (0.5–4). Ignored by SVG/PDF. */
  scale: number;
  /** Appended to the file name, e.g. "@2x". */
  suffix: string;
}

export interface TextStyleProps {
  fontFamily: string;
  fontSize: number;
  fontWeight: number; // 100..900
  italic: boolean;
  /** Line height in px; 0 means "auto" (1.2 × fontSize). */
  lineHeight: number;
  letterSpacing: number; // px
  textAlign: 'left' | 'center' | 'right' | 'justify';
  verticalAlign: 'top' | 'middle' | 'bottom';
  textDecoration: 'none' | 'underline' | 'strikethrough';
  textCase: 'none' | 'upper' | 'lower' | 'title';
}

/**
 * A single node. One interface for every type keeps the store, renderer and panels simple:
 * type-specific fields are optional and documented by the type they belong to.
 */
export interface SceneNode {
  id: string;
  type: NodeType;
  name: string;
  parentId: string | null; // null only for the document root
  /** Fractional index string; siblings are sorted by it ascending (back → front). */
  index: string;

  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;

  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;

  fills: Paint[];
  strokes: Paint[];
  strokeWidth: number;
  strokeAlign: 'inside' | 'center' | 'outside';
  strokeDash: number[]; // empty = solid
  strokeCap: 'butt' | 'round' | 'square';
  strokeJoin: 'miter' | 'round' | 'bevel';
  effects: Effect[];

  /** Uniform radius, or per-corner [topLeft, topRight, bottomRight, bottomLeft] when `cornerRadii` set. */
  cornerRadius: number;
  cornerRadii: [number, number, number, number] | null;

  constraints: { horizontal: ConstraintH; vertical: ConstraintV };

  // ---- frame-like (frame, component, instance) ----
  clipContent?: boolean;
  layout?: AutoLayout;
  sizingH?: SizingMode;
  sizingV?: SizingMode;

  // ---- as a child of an auto-layout parent ----
  /** 'absolute' children ignore the parent's auto-layout. */
  layoutPositioning?: 'auto' | 'absolute';
  /** Overrides parent's cross-axis align for this child. */
  layoutAlignSelf?: 'inherit' | 'stretch';
  /** 1 = fill remaining main-axis space. */
  layoutGrow?: 0 | 1;

  // ---- polygon / star ----
  pointCount?: number;
  innerRadius?: number; // star, 0..1

  // ---- vector ----
  /** SVG path data in a coordinate space of `pathWidth × pathHeight`; scaled to width/height on render. */
  path?: string;
  pathWidth?: number;
  pathHeight?: number;
  windingRule?: 'nonzero' | 'evenodd';

  // ---- line / open vector end caps (added by editor engine, 2026-10-26) ----
  /** Decoration at the start / end point of a line. Missing = 'none'. */
  arrowStart?: 'none' | 'arrow' | 'triangle' | 'circle' | 'diamond';
  arrowEnd?: 'none' | 'arrow' | 'triangle' | 'circle' | 'diamond';

  // ---- text ----
  characters?: string;
  textStyle?: TextStyleProps;
  /** 'width' = auto width (single line grows), 'height' = fixed width / auto height, 'none' = fixed box. */
  textAutoResize?: 'width' | 'height' | 'none';
  /** Optional link to a shared text style in the styles map. */
  textStyleId?: string | null;
  fillStyleId?: string | null;
  /** Optional link to a shared fill-kind style applied to strokes (design tools, additive). */
  strokeStyleId?: string | null;
  /** Optional link to a shared effect style (design tools, additive). */
  effectStyleId?: string | null;

  // ---- export (design tools, additive) ----
  /** Export presets shown in the Export section; empty/missing = none configured. */
  exportSettings?: ExportSetting[];

  // ---- whiteboard: shape (type 'shape') ----
  /** Geometry of a whiteboard shape; its label is `characters` drawn centered inside. */
  shapeType?: BoardShapeType;

  // ---- whiteboard: sticky (type 'sticky') ----
  /** Name shown at the bottom of a sticky note (empty = hidden). Text is `characters`, color is `fills[0]`. */
  authorName?: string;

  // ---- whiteboard: connector (type 'connector') ----
  /** Ends of a connector. Attached ends follow their node; x/y are page coordinates for free ends. */
  connectorStart?: ConnectorEnd;
  connectorEnd?: ConnectorEnd;
  lineType?: 'straight' | 'elbow' | 'curved';
  /** Label text is `characters`; position along the path, 0..1 (default 0.5). */
  labelPosition?: number;

  // ---- whiteboard: section (type 'section') ----
  /** Section contents hidden from view (only the title tab and outline show). */
  contentsHidden?: boolean;

  // ---- component / instance ----
  /** On instances: id of the component node it was created from. */
  componentId?: string;
  /** On nodes inside an instance: id of the corresponding node inside the master component. */
  masterNodeId?: string;
  /** On nodes inside an instance (and the instance itself): property keys the user overrode. */
  overrides?: string[];
  /** On components: description shown in the assets panel. */
  description?: string;

  // ---- prototyping ----
  interactions?: Interaction[];

  // ---- page ----
  /** Page background color. */
  backgroundColor?: Hex;
  /** Page: frame id where prototype preview starts. */
  flowStartId?: string | null;
}

/** Shared (named) style stored in the doc's `styles` map. */
export interface SharedStyle {
  id: string;
  kind: 'fill' | 'text' | 'effect';
  name: string;
  fills?: Paint[];
  textStyle?: TextStyleProps;
  effects?: Effect[];
}

/** Comment pins live in the doc so they sync in real time. Replies have a parentId. */
export interface Comment {
  id: string;
  parentId: string | null; // null = thread root
  pageId: string;
  /** Pinned to a node (coords relative to node) or the page (coords in page space). */
  nodeId: string | null;
  x: number;
  y: number;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: number;
  editedAt: number | null;
  resolved: boolean;
}

export interface DocumentMeta {
  schemaVersion: number;
}

/** Plain-JSON form of a whole document (used for import/export, tests, duplication). */
export interface DocumentJSON {
  meta: DocumentMeta;
  nodes: Record<string, SceneNode>;
  styles: Record<string, SharedStyle>;
  comments: Record<string, Comment>;
}

export const SCHEMA_VERSION = 1;
export const ROOT_ID = 'root';

/** Whiteboard shape library (FigJam-style). */
export type BoardShapeType =
  | 'square'
  | 'rounded'
  | 'ellipse'
  | 'diamond'
  | 'triangle'
  | 'triangle-down'
  | 'parallelogram'
  | 'parallelogram-left'
  | 'trapezoid'
  | 'hexagon'
  | 'pentagon'
  | 'octagon'
  | 'star'
  | 'cylinder'
  | 'document'
  | 'chevron'
  | 'arrow-right'
  | 'arrow-left'
  | 'plus'
  | 'speech';

/** One end of a connector. When `nodeId` is set the end is glued to that node's side (or nearest point for 'auto'). */
export interface ConnectorEnd {
  nodeId: string | null;
  side: 'auto' | 'top' | 'right' | 'bottom' | 'left';
  /** Page coordinates; for attached ends this is a cache of the last resolved point. */
  x: number;
  y: number;
}
