// Board chrome icons: inline SVG, 24x24, colour from currentColor (default rgba(0,0,0,.898)).
import type { ReactNode, SVGProps } from 'react';
import type { BoardShapeType } from '@facet/shared';

type P = SVGProps<SVGSVGElement> & { size?: number };

function Ico({ size = 24, children, outline = false, ...rest }: P & { children: ReactNode; outline?: boolean }) {
  const o = outline
    ? { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
    : { fill: 'currentColor' };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" {...o} {...rest}>
      {children}
    </svg>
  );
}

export const IconSelect = (p: P) => (
  <Ico outline {...p}>
    <path d="M6 4.5 18.5 11l-5.4 1.7-2.2 5.3z" />
  </Ico>
);
export const IconHand = (p: P) => (
  <Ico outline {...p}>
    <path d="M9 12V6.6a1.2 1.2 0 0 1 2.4 0V10M11.4 9.6V5.4a1.2 1.2 0 0 1 2.4 0V10M13.8 10V6.3a1.2 1.2 0 0 1 2.4 0v5.2M16.2 9.8a1.2 1.2 0 0 1 2.4 0v4c0 3.3-2.2 5.7-5.4 5.7-2 0-3.2-.8-4.2-2.2l-3.4-4.7a1.3 1.3 0 0 1 2-1.6L9 13.6" />
  </Ico>
);
export const IconText = (p: P) => (
  <Ico outline {...p}>
    <path d="M5.5 6h13M12 6v12.5M9.5 18.5h5" />
  </Ico>
);
export const IconSection = (p: P) => (
  <Ico outline {...p}>
    <rect x="4.5" y="4.5" width="15" height="15" rx="2" />
    <path d="M4.5 9h6.5V4.5" />
  </Ico>
);
export const IconTable = (p: P) => (
  <Ico outline {...p}>
    <rect x="4" y="5.5" width="16" height="13" rx="1.5" />
    <path d="M4 10h16M4 14.2h16M9.5 5.5v13M14.6 5.5v13" />
  </Ico>
);
export const IconStamp = (p: P) => (
  <Ico outline {...p}>
    <path d="M9.2 12.5c1.7-.9 2-2.700 1.500-4.200a2.100 2.100 0 1 1 2.600 0c-.5 1.500-.2 3.300 1.500 4.200z" />
    <path d="M6.500 12.500h11v2.800h-11zM6 18.500h12" />
  </Ico>
);
export const IconComment = (p: P) => (
  <Ico outline {...p}>
    <path d="M12 4.500c4.100 0 7.500 3 7.500 6.800 0 3.800-3.400 6.800-7.500 6.800-1 0-1.900-.2-2.800-.5L5 19.500l1.200-3.400c-1.200-1.100-1.700-2.900-1.700-4.800C4.500 7.500 7.900 4.500 12 4.500z" />
  </Ico>
);
export const IconActions = (p: P) => (
  <Ico outline {...p}>
    <circle cx="7.500" cy="7.500" r="2.600" />
    <rect x="13.200" y="4.900" width="5.200" height="5.200" rx="1" />
    <rect x="4.900" y="13.200" width="5.200" height="5.200" rx="1" />
    <path d="M15.800 13.200v5.200M13.200 15.800h5.200" />
  </Ico>
);
export const IconPlus = (p: P) => (
  <Ico outline {...p}>
    <path d="M12 6v12M6 12h12" />
  </Ico>
);
export const IconMinus = (p: P) => (
  <Ico outline {...p}>
    <path d="M6 12h12" />
  </Ico>
);
export const IconHelp = (p: P) => (
  <Ico outline {...p}>
    <path d="M9.600 9.500a2.500 2.500 0 1 1 3.600 2.200c-.8.400-1.200.9-1.200 1.800M12 16.300v.2" />
  </Ico>
);
export const IconPages = (p: P) => (
  <Ico outline {...p}>
    <rect x="8.500" y="8.500" width="10" height="10" rx="2" />
    <path d="M15.500 8.500V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6.500a2 2 0 0 0 2 2h1.500" />
  </Ico>
);
export const IconPanels = (p: P) => (
  <Ico outline {...p}>
    <rect x="4" y="5" width="16" height="14" rx="2" />
    <path d="M4 9.500h16M10 9.500V19" />
  </Ico>
);
export const IconSun = (p: P) => (
  <Ico outline {...p}>
    <circle cx="12" cy="12" r="3.500" />
    <path d="M12 4v1.500M12 18.500V20M20 12h-1.500M5.500 12H4M17.660 6.340l-1.060 1.060M7.400 16.600l-1.060 1.060M17.660 17.660l-1.060-1.060M7.400 7.400 6.340 6.340" />
  </Ico>
);
export const IconMoon = (p: P) => (
  <Ico outline {...p}>
    <path d="M18.500 13.800A7 7 0 0 1 10.200 5.500a7 7 0 1 0 8.300 8.300z" />
  </Ico>
);
export const IconChevronDown = ({ size = 10, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.300" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...p}>
    <path d="M2 3.700 5 6.500 8 3.700" />
  </svg>
);

/* ---- drawer glyphs (wider than 24, partly clipped by the toolbar edge like FigJam) ---- */

export const GlyphMarker = () => (
  <svg width="48" height="40" viewBox="0 0 48 40" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="jam-pen" x1="0" y1="0" x2="0" y2="1">
        <stop className="jam-pen-top" offset="0" stopColor="#d9d9d9" />
        <stop className="jam-pen-bottom" offset="1" stopColor="#ffffff" />
      </linearGradient>
    </defs>
    <path className="jam-pen-body" d="M16 40V23.500L24 5l8 18.500V40z" fill="url(#jam-pen)" stroke="#cfcfcf" strokeWidth="1" />
    <path className="jam-pen-tip" d="M24 5l3.600 8.400h-7.200z" fill="#1e1e1e" />
  </svg>
);
export const GlyphSticky = () => (
  <svg width="64" height="40" viewBox="0 0 64 40" aria-hidden="true" focusable="false">
    <path d="M17 12.500h30a1.500 1.500 0 0 1 1.500 1.500v26H15.500V18z" fill="#ffe299" />
    <path d="M17 12.500 15.500 18H21a1.500 1.500 0 0 0 1.500-1.500z" fill="#f5c94c" />
    <path d="M15.500 40V18" stroke="#f0c860" strokeWidth="0.800" />
  </svg>
);
export const GlyphShapes = () => (
  <svg width="64" height="40" viewBox="0 0 64 40" aria-hidden="true" focusable="false" fill="none" stroke="#757575" strokeWidth="1.500">
    <rect x="12.500" y="12.500" width="14" height="14" rx="1.500" fill="#f5f5f5" />
    <path d="M40 22c0-5 3-8 8-8" strokeLinecap="round" />
    <path d="m46.200 11.400 2.400 2.600-2.600 2.400" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="44" cy="34" r="7" fill="#fff" />
  </svg>
);

/* ---- contextual toolbar glyphs (white on dark) ---- */

export const IconBold = (p: P) => (
  <Ico {...p}>
    <path d="M8 5.500h4.800a3.200 3.200 0 0 1 1.800 5.800 3.400 3.400 0 0 1-1.200 6.200H8zm2.300 2.200v2.900h2.300a1.450 1.450 0 0 0 0-2.900zm0 5v3h2.700a1.500 1.500 0 0 0 0-3z" fillRule="evenodd" />
  </Ico>
);
export const IconStrike = (p: P) => (
  <Ico outline {...p}>
    <path d="M5 12h14M15.500 8c-.4-1.400-1.800-2.200-3.600-2.200-2 0-3.400 1-3.400 2.500 0 1.300 1 2 3.400 2.500M8.500 16c.5 1.500 2 2.300 3.800 2.300 2.100 0 3.500-1 3.500-2.600" />
  </Ico>
);
export const IconLink = (p: P) => (
  <Ico outline {...p}>
    <path d="M10.500 13.500a3 3 0 0 0 4.200 0l3-3a3 3 0 0 0-4.200-4.200l-.9.900M13.500 10.500a3 3 0 0 0-4.200 0l-3 3a3 3 0 0 0 4.200 4.200l.9-.9" />
  </Ico>
);
export const IconList = (p: P) => (
  <Ico {...p}>
    <circle cx="6.500" cy="7" r="1.300" />
    <circle cx="6.500" cy="12" r="1.300" />
    <circle cx="6.500" cy="17" r="1.300" />
    <path d="M10.500 6.200h8v1.600h-8zM10.500 11.200h8v1.600h-8zM10.500 16.200h8v1.600h-8z" />
  </Ico>
);
export const IconAlign = (p: P) => (
  <Ico {...p}>
    <path d="M5 6.200h14v1.600H5zM5 10.700h9v1.600H5zM5 15.200h14v1.600H5z" />
  </Ico>
);
export const IconAa = (p: P) => (
  <Ico {...p}>
    <path d="M4 17.500 8 7h1.700l4 10.500H12l-1-2.800H6.700l-1 2.800zm3.200-4.300h3.200L8.800 9zM17 17.700c-1.800 0-2.900-1-2.900-2.400 0-1.500 1.200-2.300 3.200-2.300h1.400v-.4c0-.9-.5-1.400-1.500-1.400-.8 0-1.300.3-1.500.9l-1.300-.4c.4-1.200 1.500-1.900 2.900-1.900 1.800 0 2.800.9 2.800 2.600v4.700h-1.400l-.1-.8c-.5.600-1.200 1.100-2.200 1.100zm.4-1.200c1 0 1.600-.7 1.600-1.600v-.1h-1.300c-1 0-1.500.4-1.500 1 0 .5.5.7 1.200.7z" fillRule="evenodd" />
  </Ico>
);
export const IconShapeSwap = (p: P) => (
  <Ico outline {...p}>
    <rect x="4.500" y="4.500" width="9" height="9" rx="1.500" />
    <circle cx="14.500" cy="14.500" r="5" />
  </Ico>
);
export const IconStrokeStyle = (p: P) => (
  <Ico {...p}>
    <path d="M5 6h14v1H5zM5 10h14v2H5zM5 15h14v3H5z" />
  </Ico>
);
export const IconLineDash = (p: P) => (
  <Ico {...p}>
    <path d="M5 11.200h14v1.600H5z" />
  </Ico>
);
export const IconLineDashed = (p: P) => (
  <Ico {...p}>
    <path d="M4 11.200h4v1.600H4zM10 11.200h4v1.600h-4zM16 11.200h4v1.600h-4z" />
  </Ico>
);
export const IconLineStraight = (p: P) => (
  <Ico outline {...p}>
    <path d="M5 18 19 6" />
  </Ico>
);
export const IconLineElbow = (p: P) => (
  <Ico outline {...p}>
    <path d="M5 17.500h6.500v-11H19" />
  </Ico>
);
export const IconLineCurved = (p: P) => (
  <Ico outline {...p}>
    <path d="M5 17.500c7 0 7-11 14-11" />
  </Ico>
);
export const IconEyeOpen = (p: P) => (
  <Ico outline {...p}>
    <path d="M3.500 12s3-5.500 8.500-5.500S20.500 12 20.500 12 17.500 17.500 12 17.500 3.500 12 3.500 12z" />
    <circle cx="12" cy="12" r="2.500" />
  </Ico>
);
export const IconEyeOff = (p: P) => (
  <Ico outline {...p}>
    <path d="M4 4l16 16M9.800 6.800c.7-.2 1.400-.3 2.200-.3 5.500 0 8.500 5.500 8.500 5.500s-.9 1.700-2.600 3.200M6.700 8.700C4.700 10.200 3.500 12 3.500 12s3 5.500 8.500 5.500c1.200 0 2.200-.2 3.100-.6" />
  </Ico>
);
export const IconLock = (p: P) => (
  <Ico outline {...p}>
    <rect x="6" y="11" width="12" height="8.500" rx="1.800" />
    <path d="M8.500 11V8.500a3.500 3.500 0 0 1 7 0V11" />
  </Ico>
);
export const IconUnlock = (p: P) => (
  <Ico outline {...p}>
    <rect x="6" y="11" width="12" height="8.500" rx="1.800" />
    <path d="M8.500 11V8.500a3.500 3.500 0 0 1 6.800-1.200" />
  </Ico>
);
export const IconFit = (p: P) => (
  <Ico outline {...p}>
    <path d="M13 5.500h5.500V11M11 18.500H5.500V13M18.500 5.500 13 11M5.500 18.500 11 13" />
  </Ico>
);
export const IconRename = (p: P) => (
  <Ico outline {...p}>
    <path d="M5 8.500V7a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v1.500M12 6v12M9.500 18h5" />
  </Ico>
);
export const IconAuthor = (p: P) => (
  <Ico outline {...p}>
    <path d="M6 16.500c2-.5 3-2.500 3.500-5s1.500-3.500 3-3.500c2 0 1.500 3-.5 5.500s-1 3 1 3c1.500 0 2-1 3-2.500" />
  </Ico>
);
export const IconCheck = (p: P) => (
  <Ico outline {...p}>
    <path d="m6 12.500 4 4 8-9" />
  </Ico>
);
export const IconBack = (p: P) => (
  <Ico outline {...p}>
    <path d="M14.500 6 8.500 12l6 6" />
  </Ico>
);

/* ---- connector end caps (20 wide) ---- */

export function CapGlyph({ cap, flip = false }: { cap: 'none' | 'arrow' | 'triangle' | 'circle' | 'diamond'; flip?: boolean }) {
  return (
    <svg width="28" height="20" viewBox="0 0 28 20" fill="none" stroke="currentColor" strokeWidth="1.500" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M3 10h16" />
      {cap === 'arrow' && <path d="m17 5.500 5 4.500-5 4.500" />}
      {cap === 'triangle' && <path d="m17 5.500 6 4.500-6 4.500z" fill="currentColor" />}
      {cap === 'circle' && <circle cx="21" cy="10" r="3.200" fill="currentColor" />}
      {cap === 'diamond' && <path d="m18 10 3.500-3.500L25 10l-3.500 3.500z" fill="currentColor" />}
    </svg>
  );
}

/* ---- shape library glyphs (outlines, 24x24) ---- */

const SHAPE_PATHS: Record<BoardShapeType, ReactNode> = {
  square: <rect x="5" y="5" width="14" height="14" rx="1" />,
  rounded: <rect x="4.500" y="6" width="15" height="12" rx="4" />,
  ellipse: <circle cx="12" cy="12" r="7" />,
  diamond: <path d="m12 4.500 7.500 7.500-7.500 7.500L4.500 12z" />,
  triangle: <path d="m12 5 7.500 14h-15z" />,
  'triangle-down': <path d="m12 19-7.500-14h15z" />,
  parallelogram: <path d="M8 6.500h11l-3 11H5z" />,
  'parallelogram-left': <path d="M5 6.500h11l3 11H8z" />,
  trapezoid: <path d="M8 6.500h8l3.500 11h-15z" />,
  hexagon: <path d="m8.500 5.500h7l4 6.500-4 6.500h-7l-4-6.500z" />,
  pentagon: <path d="m12 4.500 7.500 5.500-2.900 9h-9.200L4.500 10z" />,
  octagon: <path d="M9 4.500h6l4.500 4.500v6L15 19.500H9L4.500 15V9z" />,
  star: <path d="m12 4.500 2.300 4.900 5.300.7-3.900 3.700 1 5.300-4.700-2.600-4.700 2.600 1-5.300-3.900-3.700 5.300-.7z" />,
  cylinder: (
    <>
      <ellipse cx="12" cy="7" rx="6.500" ry="2.500" />
      <path d="M5.500 7v10c0 1.400 2.900 2.500 6.500 2.500s6.500-1.100 6.500-2.500V7" />
    </>
  ),
  document: <path d="M5.500 5.500h13v11.500c-2.200-1.600-4.300-1.600-6.500 0s-4.300 1.600-6.500 0z" />,
  chevron: <path d="M5 6.500h9l5 5.500-5 5.500H5l5-5.500z" />,
  'arrow-right': <path d="M4.500 9.500h9V6l6 6-6 6v-3.500h-9z" />,
  'arrow-left': <path d="M19.500 9.500h-9V6l-6 6 6 6v-3.500h9z" />,
  plus: <path d="M9.500 4.500h5v5h5v5h-5v5h-5v-5h-5v-5h5z" />,
  speech: <path d="M5 5.500h14v10h-7l-4 3.500v-3.500H5z" />,
};

export function ShapeGlyph({ type, size = 20 }: { type: BoardShapeType; size?: number }) {
  return (
    <Ico outline size={size}>
      {SHAPE_PATHS[type]}
    </Ico>
  );
}

export const SHAPE_LABELS: Record<BoardShapeType, string> = {
  square: 'Square',
  rounded: 'Rounded square',
  ellipse: 'Circle',
  diamond: 'Diamond',
  triangle: 'Triangle',
  'triangle-down': 'Inverted triangle',
  parallelogram: 'Parallelogram (right)',
  'parallelogram-left': 'Parallelogram (left)',
  trapezoid: 'Trapezoid',
  hexagon: 'Hexagon',
  pentagon: 'Pentagon',
  octagon: 'Octagon',
  star: 'Star',
  cylinder: 'Cylinder',
  document: 'Document',
  chevron: 'Chevron',
  'arrow-right': 'Arrow right',
  'arrow-left': 'Arrow left',
  plus: 'Plus',
  speech: 'Speech bubble',
};

export const ALL_SHAPES = Object.keys(SHAPE_PATHS) as BoardShapeType[];
