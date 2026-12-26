// Editor-specific inline SVG icons (16×16 grid, stroke = currentColor).
import type { NodeType } from '@facet/shared';
import type { ReactNode, SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: P & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconMove = (p: P) => (
  <Svg {...p}>
    <path d="M3.5 2.5l9 4.2-3.9 1.2-1.6 3.8z" fill="currentColor" fillOpacity={0.15} />
  </Svg>
);
export const IconScale = (p: P) => (
  <Svg {...p}>
    <rect x="2.5" y="7.5" width="6" height="6" rx="0.5" />
    <path d="M7 2.5h6.5V9M13.5 2.5 8.5 7.5" />
  </Svg>
);
export const IconHand = (p: P) => (
  <Svg {...p}>
    <path d="M5 8.5V4a1 1 0 0 1 2 0v3.5V3a1 1 0 0 1 2 0v4.5V4a1 1 0 0 1 2 0v5c0 2.6-1.6 4.5-4 4.5-1.7 0-2.6-.8-3.5-2.2L2.4 8.6a1 1 0 0 1 1.6-1.2z" />
  </Svg>
);
export const IconFrame = (p: P) => (
  <Svg {...p}>
    <path d="M5 1.5v13M11 1.5v13M1.5 5h13M1.5 11h13" />
  </Svg>
);
export const IconRect = (p: P) => (
  <Svg {...p}>
    <rect x="2.5" y="3.5" width="11" height="9" rx="1" />
  </Svg>
);
export const IconEllipse = (p: P) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="5.5" />
  </Svg>
);
export const IconLine = (p: P) => (
  <Svg {...p}>
    <path d="M3 13 13 3" />
  </Svg>
);
export const IconArrow = (p: P) => (
  <Svg {...p}>
    <path d="M3 13 13 3M7.5 3H13v5.5" />
  </Svg>
);
export const IconPolygon = (p: P) => (
  <Svg {...p}>
    <path d="M8 2.5 14 13H2z" />
  </Svg>
);
export const IconStarShape = (p: P) => (
  <Svg {...p}>
    <path d="M8 1.8l1.8 4 4.3.4-3.3 2.9 1 4.3L8 11.1l-3.8 2.3 1-4.3L1.9 6.2l4.3-.4z" />
  </Svg>
);
export const IconPen = (p: P) => (
  <Svg {...p}>
    <path d="M8 1.5 12.5 7 9.5 14h-3l-3-7z" />
    <circle cx="8" cy="8.5" r="1" />
    <path d="M8 1.5v6" />
  </Svg>
);
export const IconPencil = (p: P) => (
  <Svg {...p}>
    <path d="M10.5 2.5l3 3-8 8H2.5v-3z" />
    <path d="M9 4l3 3" />
  </Svg>
);
export const IconText = (p: P) => (
  <Svg {...p}>
    <path d="M3 3.5h10M8 3.5v10M6 13.5h4" />
  </Svg>
);
export const IconImage = (p: P) => (
  <Svg {...p}>
    <rect x="2" y="2.5" width="12" height="11" rx="1" />
    <circle cx="5.5" cy="6" r="1.2" />
    <path d="M2.5 12l3.5-3.5 2.5 2.5 2-2 3 3" />
  </Svg>
);
export const IconComment = (p: P) => (
  <Svg {...p}>
    <path d="M2.5 13.5V8a5.5 5.5 0 1 1 5.5 5.5z" />
  </Svg>
);
export const IconGroup = (p: P) => (
  <Svg {...p}>
    <path d="M2.5 5V2.5H5M11 2.5h2.5V5M13.5 11v2.5H11M5 13.5H2.5V11" />
  </Svg>
);
export const IconVector = (p: P) => (
  <Svg {...p}>
    <path d="M3 12C4 6 9 9 13 3" />
    <rect x="1.8" y="10.8" width="2.4" height="2.4" />
    <rect x="11.8" y="1.8" width="2.4" height="2.4" />
  </Svg>
);
export const IconComponent = (p: P) => (
  <Svg {...p}>
    <path d="M8 1.8 10.2 4 8 6.2 5.8 4zM8 9.8 10.2 12 8 14.2 5.8 12zM4 5.8 6.2 8 4 10.2 1.8 8zM12 5.8 14.2 8 12 10.2 9.8 8z" />
  </Svg>
);
export const IconInstance = (p: P) => (
  <Svg {...p}>
    <path d="M8 2 14 8 8 14 2 8z" />
  </Svg>
);
export const IconPage = (p: P) => (
  <Svg {...p}>
    <path d="M4 1.5h5.5L12.5 4.5v10h-8.5z" />
    <path d="M9.5 1.5v3h3" />
  </Svg>
);
export const IconMenu = (p: P) => (
  <Svg {...p}>
    <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
  </Svg>
);
export const IconPlay = (p: P) => (
  <Svg {...p}>
    <path d="M5 3l8 5-8 5z" fill="currentColor" fillOpacity={0.2} />
  </Svg>
);
export const IconCheck = (p: P) => (
  <Svg {...p}>
    <path d="M3 8.5 6.5 12 13 4.5" />
  </Svg>
);
export const IconBack = (p: P) => (
  <Svg {...p}>
    <path d="M10 3.5 5.5 8l4.5 4.5" />
  </Svg>
);
export const IconChevron = (p: P) => (
  <Svg {...p}>
    <path d="M6 4l4 4-4 4" />
  </Svg>
);
export const IconCaretDown = (p: P) => (
  <Svg {...p}>
    <path d="M4.5 6.5 8 10l3.5-3.5" />
  </Svg>
);

export function NodeTypeIcon({ type, ...p }: P & { type: NodeType }) {
  switch (type) {
    case 'frame':
      return <IconFrame {...p} />;
    case 'group':
      return <IconGroup {...p} />;
    case 'rectangle':
      return <IconRect {...p} />;
    case 'ellipse':
      return <IconEllipse {...p} />;
    case 'line':
      return <IconLine {...p} />;
    case 'polygon':
      return <IconPolygon {...p} />;
    case 'star':
      return <IconStarShape {...p} />;
    case 'vector':
      return <IconVector {...p} />;
    case 'text':
      return <IconText {...p} />;
    case 'component':
      return <IconComponent {...p} />;
    case 'instance':
      return <IconInstance {...p} />;
    default:
      return <IconPage {...p} />;
  }
}
