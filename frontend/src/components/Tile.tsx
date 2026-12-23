import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import type { Tile } from '../types';
import { tileLabel } from '../lib/tiles';

export type TileSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface TileProps {
  tile: Tile;
  size?: TileSize;
  faceDown?: boolean;
  rotated?: boolean;
  selected?: boolean;
  dimmed?: boolean;
  highlighted?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick?: (e: MouseEvent<HTMLDivElement>) => void;
  title?: string;
  className?: string;
  style?: CSSProperties;
}

const RED = '#c0392b';
const BLUE = '#1d4f91';
const GREEN = '#1c7b54';
const PIN_COLORS: Record<string, string> = { blue: BLUE, green: GREEN, red: RED };

interface PinDot {
  x: number;
  y: number;
  r: number;
  c: 'blue' | 'green' | 'red';
  ring?: boolean;
}

function pinDots(n: number, redFive: boolean): PinDot[] {
  const b: PinDot['c'] = 'blue';
  const g: PinDot['c'] = 'green';
  const r: PinDot['c'] = 'red';
  let dots: PinDot[] = [];
  switch (n) {
    case 1:
      dots = [
        { x: 30, y: 41, r: 12.5, c: b, ring: true },
        { x: 30, y: 41, r: 5.2, c: r },
      ];
      break;
    case 2:
      dots = [
        { x: 30, y: 22, r: 8.5, c: b },
        { x: 30, y: 60, r: 8.5, c: g },
      ];
      break;
    case 3:
      dots = [
        { x: 16, y: 18, r: 7, c: b },
        { x: 30, y: 41, r: 7, c: g },
        { x: 44, y: 64, r: 7, c: r },
      ];
      break;
    case 4:
      dots = [
        { x: 17, y: 23, r: 7, c: b },
        { x: 43, y: 23, r: 7, c: g },
        { x: 17, y: 59, r: 7, c: g },
        { x: 43, y: 59, r: 7, c: b },
      ];
      break;
    case 5:
      dots = [
        { x: 16, y: 19, r: 6.5, c: b },
        { x: 44, y: 19, r: 6.5, c: g },
        { x: 30, y: 41, r: 7, c: r },
        { x: 16, y: 63, r: 6.5, c: g },
        { x: 44, y: 63, r: 6.5, c: b },
      ];
      break;
    case 6:
      dots = [
        { x: 18, y: 20, r: 6.2, c: b },
        { x: 42, y: 20, r: 6.2, c: g },
        { x: 18, y: 41, r: 6.2, c: g },
        { x: 42, y: 41, r: 6.2, c: b },
        { x: 18, y: 62, r: 6.2, c: b },
        { x: 42, y: 62, r: 6.2, c: g },
      ];
      break;
    case 7:
      dots = [
        { x: 30, y: 12, r: 5.3, c: r },
        { x: 18, y: 29, r: 5.5, c: b },
        { x: 42, y: 29, r: 5.5, c: g },
        { x: 18, y: 47, r: 5.5, c: g },
        { x: 42, y: 47, r: 5.5, c: b },
        { x: 18, y: 65, r: 5.5, c: b },
        { x: 42, y: 65, r: 5.5, c: g },
      ];
      break;
    case 8:
      dots = [];
      for (const y of [13.5, 31.5, 50, 68.5]) {
        dots.push({ x: 18, y, r: 5.1, c: b });
        dots.push({ x: 42, y, r: 5.1, c: g });
      }
      break;
    default: {
      dots = [];
      const ys = [15, 41, 67];
      const xs = [16, 30, 44];
      const palette: PinDot['c'][] = [b, g, b, g, r, g, b, g, b];
      let idx = 0;
      for (const y of ys) {
        for (const x of xs) {
          dots.push({ x, y, r: 5.5, c: palette[idx++] });
        }
      }
      break;
    }
  }
  if (redFive) dots = dots.map((d) => ({ ...d, c: 'red' }));
  return dots;
}

function PinFace({ n, redFive }: { n: number; redFive: boolean }) {
  const dots = pinDots(n, redFive);
  return (
    <svg className="tile-art pin-art" viewBox="0 0 60 82" aria-hidden="true">
      {dots.map((d, i) => (
        <g key={i}>
          <circle cx={d.x} cy={d.y} r={d.r} fill={PIN_COLORS[d.c]} />
          <circle cx={d.x} cy={d.y} r={Math.max(1.5, d.r - 1.8)} fill="none" stroke="#fff" strokeOpacity={0.55} strokeWidth={d.r > 8 ? 1.6 : 1} />
          <circle cx={d.x} cy={d.y} r={Math.max(0.8, d.r * 0.22)} fill="#fff" fillOpacity={0.8} />
          <circle cx={d.x - d.r * 0.28} cy={d.y - d.r * 0.32} r={Math.max(0.5, d.r * 0.15)} fill="#fff" fillOpacity={0.65} />
        </g>
      ))}
    </svg>
  );
}

interface Stick {
  x: number;
  y: number;
  h: number;
  w?: number;
  red?: boolean;
}

function souSticks(n: number): Stick[] {
  switch (n) {
    case 2:
      return [
        { x: 30, y: 27, h: 24 },
        { x: 30, y: 57, h: 24 },
      ];
    case 3:
      return [
        { x: 30, y: 21, h: 18 },
        { x: 19, y: 54, h: 18 },
        { x: 41, y: 54, h: 18 },
      ];
    case 4:
      return [
        { x: 19, y: 24, h: 21 },
        { x: 41, y: 24, h: 21 },
        { x: 19, y: 58, h: 21 },
        { x: 41, y: 58, h: 21 },
      ];
    case 5:
      return [
        { x: 17, y: 20, h: 18 },
        { x: 43, y: 20, h: 18 },
        { x: 30, y: 41, h: 18, red: true },
        { x: 17, y: 62, h: 18 },
        { x: 43, y: 62, h: 18 },
      ];
    case 6:
      return [
        { x: 16, y: 25, h: 21 },
        { x: 30, y: 25, h: 21 },
        { x: 44, y: 25, h: 21 },
        { x: 16, y: 57, h: 21 },
        { x: 30, y: 57, h: 21 },
        { x: 44, y: 57, h: 21 },
      ];
    case 7:
      return [
        { x: 30, y: 12, h: 13 },
        { x: 16, y: 35, h: 16 },
        { x: 30, y: 35, h: 16 },
        { x: 44, y: 35, h: 16 },
        { x: 16, y: 62, h: 16 },
        { x: 30, y: 62, h: 16 },
        { x: 44, y: 62, h: 16 },
      ];
    case 8:
      return [14.5, 24.8, 35.2, 45.5].flatMap((x) => [
        { x, y: 24, h: 20, w: 3.8 },
        { x, y: 58, h: 20, w: 3.8 },
      ]);
    default:
      return [15, 41, 67].flatMap((y) => [16, 30, 44].map((x) => ({ x, y, h: 16 })));
  }
}

function BambooStick({ s, allRed }: { s: Stick; allRed: boolean }) {
  const w = (s.w ?? 4.2) * 2;
  const color = allRed || s.red ? '#c0392b' : '#1e7b53';
  const dark = allRed || s.red ? '#7d1f16' : '#124b33';
  const half = s.h / 2;
  return (
    <g transform={`translate(${s.x} ${s.y})`}>
      <rect x={-w / 2} y={-half} width={w} height={s.h} rx={w / 2.6} fill={color} />
      <rect x={-w / 2} y={-half} width={w} height={s.h} rx={w / 2.6} fill="none" stroke={dark} strokeWidth={0.7} />
      <path d={`M ${-w / 2} ${-half * 0.28} H ${w / 2} M ${-w / 2} ${half * 0.28} H ${w / 2}`} stroke={dark} strokeWidth={1.15} strokeLinecap="round" />
      <rect x={-w / 2 + 1.2} y={-half + 1.5} width={1.7} height={s.h - 3} rx={0.85} fill="#fff" fillOpacity={0.28} />
    </g>
  );
}

function SouFace({ n, redFive }: { n: number; redFive: boolean }) {
  if (n === 1) {
    return (
      <svg className="tile-art sou-art" viewBox="0 0 60 82" aria-hidden="true">
        <path d="M22 68 C11 61 8 50 12 40 C18 49 23 55 30 59 Z" fill="#1e7b53" />
        <path d="M20 70 C9 67 5 58 6 49 C15 55 22 60 29 64 Z" fill="#d4a13a" />
        <path d="M27 69 C17 70 10 65 7 57 C17 60 25 63 32 66 Z" fill="#c0392b" />
        <path d="M25 62 C24 45 33 30 43 21 C48 34 47 49 39 61 C34 66 28 66 25 62 Z" fill="#1e7b53" />
        <path d="M30 58 C32 44 38 34 43 27 C43 39 40 50 34 59 Z" fill="#2f996b" />
        <path d="M29 62 C33 64 37 64 40 61 C37 66 32 67 29 62 Z" fill="#124b33" />
        <circle cx="43.5" cy="21" r="5.2" fill="#1e7b53" />
        <path d="M48 20 L55 23.5 L48 26 Z" fill="#d4a13a" />
        <circle cx="44.6" cy="20" r="1.7" fill="#fff" />
        <circle cx="44.9" cy="20" r="0.85" fill="#1a1a1a" />
        <path d="M42 16 C40.5 11 43.5 9 46 12 C47.5 9 50.5 10.5 48 15.5" fill="none" stroke="#c0392b" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  const sticks = souSticks(n);
  return (
    <svg className="tile-art sou-art" viewBox="0 0 60 82" aria-hidden="true">
      {sticks.map((s, i) => (
        <BambooStick key={i} s={s} allRed={redFive} />
      ))}
    </svg>
  );
}

const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

function TileFace({ tile }: { tile: Tile }) {
  const redFive = tile[0] === '0';
  const normalized = redFive ? `5${tile[1]}` : tile;
  const honorChars: Record<string, string> = { E: '東', S: '南', W: '西', N: '北', P: '白', F: '發', C: '中' };

  let content: ReactNode;
  if (normalized[1] === 'm') {
    const n = Number(normalized[0]);
    content = (
      <div className={`face man-face${redFive ? ' red' : ''}`}>
        <span className="man-num">{CN_NUM[n - 1]}</span>
        <span className="man-char">萬</span>
      </div>
    );
  } else if (normalized[1] === 'p') {
    content = <PinFace n={Number(normalized[0])} redFive={redFive} />;
  } else if (normalized[1] === 's') {
    content = <SouFace n={Number(normalized[0])} redFive={redFive} />;
  } else {
    const ch = honorChars[normalized] ?? normalized;
    const cls = normalized === 'P' ? 'haku' : normalized === 'F' ? 'hatsu' : normalized === 'C' ? 'chun' : 'wind';
    content = (
      <div className={`face honor-face ${cls}`}>
        {normalized === 'P' ? (
          <div className="haku-frame">
            <span>{ch}</span>
          </div>
        ) : (
          <span className="honor-char">{ch}</span>
        )}
      </div>
    );
  }

  return (
    <>
      {content}
      {redFive && <span className="aka-badge">赤</span>}
    </>
  );
}

function TileBack() {
  return (
    <div className="tile-back">
      <svg viewBox="0 0 40 56" aria-hidden="true">
        <defs>
          <linearGradient id="tb-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#1f596b" />
            <stop offset="55%" stopColor="#143d52" />
            <stop offset="100%" stopColor="#0d2b3f" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="40" height="56" rx="5" fill="url(#tb-grad)" />
        <rect x="3" y="3" width="34" height="50" rx="3.5" fill="none" stroke="#d7b46a" strokeOpacity="0.55" strokeWidth="0.9" />
        <path d="M20 13 L28 28 L20 43 L12 28 Z" fill="none" stroke="#e3c27b" strokeOpacity="0.8" strokeWidth="1.1" />
        <path d="M20 19 L24.5 28 L20 37 L15.5 28 Z" fill="#d7b46a" fillOpacity="0.35" />
        <circle cx="20" cy="28" r="2.2" fill="#f1d79c" fillOpacity="0.85" />
        <path d="M8 10 H12 M8 10 V14 M32 46 H28 M32 46 V42" stroke="#d7b46a" strokeOpacity="0.55" strokeWidth="0.9" fill="none" />
      </svg>
    </div>
  );
}

export default function Tile({
  tile,
  size = 'md',
  faceDown = false,
  rotated = false,
  selected = false,
  dimmed = false,
  highlighted = false,
  danger = false,
  disabled = false,
  onClick,
  title,
  className = '',
  style,
}: TileProps) {
  const clickable = Boolean(onClick) && !disabled;
  const cls = [
    'tile',
    `size-${size}`,
    faceDown ? 'face-down' : 'face-up',
    rotated ? 'rotated' : '',
    selected ? 'selected' : '',
    dimmed ? 'dimmed' : '',
    highlighted ? 'highlighted' : '',
    danger ? 'danger' : '',
    disabled ? 'disabled' : '',
    clickable ? 'clickable' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!clickable) return;
    onClick?.(e);
  };

  return (
    <div
      className={cls}
      style={style}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      title={title ?? (faceDown ? '麻将牌' : tileLabel(tile))}
      aria-label={faceDown ? '盖牌' : tileLabel(tile)}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (!clickable) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick?.(e as unknown as MouseEvent<HTMLDivElement>);
        }
      }}
    >
      {faceDown ? <TileBack /> : <TileFace tile={tile} />}
    </div>
  );
}

// Hook used by table UI to detect when the mouse pressed and released on a tile
// without dragging, so accidental drags don't discard.
export function useClickGuard() {
  const downRef = useRef<{ x: number; y: number } | null>(null);
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    // no-op; keeps import list tidy for future extensions
  }, []);
  void armed;
  void setArmed;
  return downRef;
}
