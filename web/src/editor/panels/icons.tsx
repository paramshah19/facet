// Design-tools icons (16×16 grid, stroke = currentColor).
import type { ReactNode, SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

function I({ size = 16, children, ...rest }: P & { children: ReactNode }) {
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

const make = (children: ReactNode) => (p: P) => <I {...p}>{children}</I>;

export const IcAlignLeft = make(<><path d="M2.5 2v12" /><rect x="5" y="4" width="8" height="3" rx=".5" /><rect x="5" y="9" width="5" height="3" rx=".5" /></>);
export const IcAlignHCenter = make(<><path d="M8 2v12" /><rect x="3" y="4" width="10" height="3" rx=".5" /><rect x="5" y="9" width="6" height="3" rx=".5" /></>);
export const IcAlignRight = make(<><path d="M13.5 2v12" /><rect x="3" y="4" width="8" height="3" rx=".5" /><rect x="6" y="9" width="5" height="3" rx=".5" /></>);
export const IcAlignTop = make(<><path d="M2 2.5h12" /><rect x="4" y="5" width="3" height="8" rx=".5" /><rect x="9" y="5" width="3" height="5" rx=".5" /></>);
export const IcAlignVCenter = make(<><path d="M2 8h12" /><rect x="4" y="3" width="3" height="10" rx=".5" /><rect x="9" y="5" width="3" height="6" rx=".5" /></>);
export const IcAlignBottom = make(<><path d="M2 13.5h12" /><rect x="4" y="3" width="3" height="8" rx=".5" /><rect x="9" y="6" width="3" height="5" rx=".5" /></>);
export const IcDistH = make(<><path d="M2.5 2v12M13.5 2v12" /><rect x="6" y="5" width="4" height="6" rx=".5" /></>);
export const IcDistV = make(<><path d="M2 2.5h12M2 13.5h12" /><rect x="5" y="6" width="6" height="4" rx=".5" /></>);
export const IcLink = make(<><path d="M6.5 9.5l3-3" /><path d="M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 0 1 4.5 9l1-1" /></>);
export const IcUnlink = make(<><path d="M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 0 1 4.5 9l1-1M3 3l1.5 1.5M13 13l-1.5-1.5" /></>);
export const IcRotate = make(<><path d="M12.5 8A4.5 4.5 0 1 1 8 3.5h2.5" /><path d="M9 1.8l1.7 1.7L9 5.2" /></>);
export const IcRadius = make(<path d="M3 13V8a5 5 0 0 1 5-5h5" />);
export const IcCorners = make(<><path d="M3 6V4.5A1.5 1.5 0 0 1 4.5 3H6M10 3h1.5A1.5 1.5 0 0 1 13 4.5V6M13 10v1.5a1.5 1.5 0 0 1-1.5 1.5H10M6 13H4.5A1.5 1.5 0 0 1 3 11.5V10" /></>);
export const IcFlipH = make(<><path d="M8 2v12" strokeDasharray="1.5 1.5" /><path d="M6 4.5L2.5 11.5H6zM10 4.5l3.5 7H10z" /></>);
export const IcFlipV = make(<><path d="M2 8h12" strokeDasharray="1.5 1.5" /><path d="M4.5 6L11.5 2.5V6zM4.5 10l7 3.5V10z" /></>);
export const IcMinus = make(<path d="M3.5 8h9" />);
export const IcPlus = make(<path d="M8 3.5v9M3.5 8h9" />);
export const IcEye = make(<><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" /></>);
export const IcEyeOff = make(<path d="M2 2l12 12M6.5 4A6.6 6.6 0 0 1 8 3.5C12 3.5 14.5 8 14.5 8a11 11 0 0 1-1.8 2.3M10 11.9A5.6 5.6 0 0 1 8 12.5C4 12.5 1.5 8 1.5 8A11.5 11.5 0 0 1 4 5" />);
export const IcArrowRight = make(<path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5" />);
export const IcArrowDown = make(<path d="M8 3v10M4.5 9.5 8 13l3.5-3.5" />);
export const IcWrap = make(<><path d="M2.5 4.5h11M2.5 8h8.5a2 2 0 0 1 0 4H8" /><path d="M9.5 10.5 8 12l1.5 1.5" /></>);
export const IcStyles = make(<><circle cx="5" cy="5" r="1.6" /><circle cx="11" cy="5" r="1.6" /><circle cx="5" cy="11" r="1.6" /><circle cx="11" cy="11" r="1.6" /></>);
export const IcDetach = make(<><path d="M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 0 1 4.5 9l1-1" /><path d="M10 10l2.5 2.5M6 6 3.5 3.5" /></>);
export const IcComponent = make(<path d="M8 1.8 10.2 4 8 6.2 5.8 4zM12 5.8 14.2 8 12 10.2 9.8 8zM4 5.8 6.2 8 4 10.2 1.8 8zM8 9.8l2.2 2.2L8 14.2 5.8 12z" />);
export const IcInstance = make(<path d="M8 2l6 6-6 6-6-6z" />);
export const IcEyedropper = make(<><path d="M10.5 2.5a1.8 1.8 0 0 1 2.5 2.5l-1.6 1.6.7.7-1.1 1.1-3.4-3.4 1.1-1.1.7.7z" /><path d="M8 6.5 3.2 11.3 2.5 13.5l2.2-.7L9.5 8" /></>);
export const IcImage = make(<><rect x="2.5" y="3" width="11" height="10" rx="1.2" /><circle cx="6" cy="6.5" r="1.2" /><path d="m3 12 3.5-3.5 2.5 2.5 1.5-1.5L13 12" /></>);
export const IcTextLeft = make(<path d="M3 4h10M3 7h7M3 10h10M3 13h6" />);
export const IcTextCenter = make(<path d="M3 4h10M4.5 7h7M3 10h10M5 13h6" />);
export const IcTextRight = make(<path d="M3 4h10M6 7h7M3 10h10M7 13h6" />);
export const IcTextJustify = make(<path d="M3 4h10M3 7h10M3 10h10M3 13h10" />);
export const IcVTop = make(<><path d="M3 2.5h10" /><path d="M8 13V5.5M5.5 8 8 5.5 10.5 8" /></>);
export const IcVMiddle = make(<><path d="M3 8h10" /><path d="M8 2v3.5M6.5 4 8 5.5 9.5 4M8 14v-3.5M6.5 12 8 10.5 9.5 12" /></>);
export const IcVBottom = make(<><path d="M3 13.5h10" /><path d="M8 3v7.5M5.5 8 8 10.5 10.5 8" /></>);
export const IcClip = make(<><rect x="3" y="3" width="10" height="10" rx="1" strokeDasharray="2 1.5" /><path d="M6 6h7v7" /></>);
export const IcTarget = make(<><circle cx="8" cy="8" r="5" /><circle cx="8" cy="8" r="1.5" /></>);
export const IcGap = make(<><path d="M3 3v10M13 3v10" /><path d="M6 8h4M6 6.5 4.8 8 6 9.5M10 6.5 11.2 8 10 9.5" /></>);
export const IcPadding = make(<><rect x="2.5" y="2.5" width="11" height="11" rx="1" /><rect x="5.5" y="5.5" width="5" height="5" rx=".5" strokeDasharray="1.5 1" /></>);
export const IcReset = make(<><path d="M3.5 8a4.5 4.5 0 1 0 1.5-3.4" /><path d="M3 2.5v3h3" /></>);
export const IcGoTo = make(<><path d="M9 3h4v4" /><path d="M13 3 7 9" /><path d="M11 9.5V13H3V5h3.5" /></>);
export const IcTrash = make(<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />);
export const IcSearch = make(<><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5 14 14" /></>);
export const IcExport = make(<><path d="M8 10V2.5M5 5.5 8 2.5l3 3" /><path d="M3 9v4h10V9" /></>);
export const IcChevron = make(<path d="M4 6l4 4 4-4" />);
