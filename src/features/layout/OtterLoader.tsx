import { useId, type CSSProperties } from "react";
import "./OtterLoader.css";

const DROPLETS = [
  { dx: -14, r: 2.5 },
  { dx: -6, r: 2 },
  { dx: 5, r: 2.5 },
  { dx: 13, r: 2 },
];

const wave = (y: number) => `M-40 ${y}${" q10 -5 20 0 t20 0".repeat(7)}`;

export function OtterLoader({ className }: { className?: string }) {
  const id = useId();
  const water = `url(#${id}-water)`;
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden>
      <defs>
        <linearGradient id={`${id}-sides`}>
          <stop offset="0" stopColor="white" stopOpacity="0" />
          <stop offset="0.25" stopColor="white" />
          <stop offset="0.75" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}-depth`} x2="0" y2="1">
          <stop offset="0.6" stopColor="white" />
          <stop offset="1" stopColor="black" />
        </linearGradient>
        <mask id={`${id}-fade-depth`}>
          <rect width="200" height="200" fill={`url(#${id}-depth)`} />
        </mask>
        <mask id={`${id}-water`}>
          <rect width="200" height="200" fill={`url(#${id}-sides)`} mask={`url(#${id}-fade-depth)`} />
        </mask>
        <clipPath id={`${id}-air`}>
          <rect width="200" height="152" />
        </clipPath>
      </defs>

      <g mask={water}>
        <path d={`${wave(150)} V200 H-40z`} fill="#5A9FDB" opacity="0.35" className="otter-wave-back" />
      </g>

      <g clipPath={`url(#${id}-air)`}>
        <g className="otter-leap">
          <g transform="translate(55 95) scale(0.45)">
            <Otter />
          </g>
        </g>
      </g>

      <Splash x={62} className="otter-splash-out" />
      <Splash x={140} className="otter-splash-in" />

      <g mask={water}>
        <g className="otter-wave-front">
          <path d={`${wave(152)} V200 H-40z`} fill="#8CCBFA" />
          <path d={wave(152)} fill="none" stroke="#4385C5" strokeWidth="3" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}

function Splash({ x, className }: { x: number; className: string }) {
  return (
    <g className={className}>
      <ellipse cx={x} cy={152} rx={16} ry={3} fill="none" stroke="#4385C5" strokeWidth="2" className="otter-ripple" />
      {DROPLETS.map(({ dx, r }) => (
        <circle
          key={dx}
          cx={x}
          cy={148}
          r={r}
          fill="#8CCBFA"
          stroke="#4385C5"
          strokeWidth="1"
          className="otter-droplet"
          style={{ "--dx": `${dx}px` } as CSSProperties}
        />
      ))}
    </g>
  );
}

function Otter() {
  return (
    <>
      <g fill="#8A5A3B">
        <circle cx="58" cy="60" r="10" />
        <circle cx="142" cy="60" r="10" />
      </g>
      <g fill="#E9A877">
        <circle cx="58" cy="60" r="4.5" />
        <circle cx="142" cy="60" r="4.5" />
      </g>
      <ellipse cx="100" cy="146" rx="56" ry="44" fill="#9C6644" />
      <ellipse cx="100" cy="150" rx="36" ry="30" fill="#F3D3B3" />
      <ellipse cx="100" cy="82" rx="50" ry="44" fill="#A8714B" />
      <ellipse cx="100" cy="98" rx="30" ry="21" fill="#FBE6D2" />
      <g fill="#F6B783" opacity="0.8">
        <ellipse cx="70" cy="96" rx="7" ry="4.5" />
        <ellipse cx="130" cy="96" rx="7" ry="4.5" />
      </g>
      <g fill="none" stroke="#1F2D55" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M73 76q8-9 16 0" />
        <path d="M111 76q8-9 16 0" />
        <path d="M100 95v3M90 99q5 6 10 0q5 6 10 0" />
      </g>
      <ellipse cx="100" cy="90" rx="7.5" ry="5.5" fill="#3B2418" />
      <g stroke="#6B4430" strokeWidth="2" strokeLinecap="round" opacity="0.7">
        <path d="M60 94l-18-3M60 101l-17 3" />
        <path d="M140 94l18-3M140 101l17 3" />
      </g>
      <g stroke="#4385C5" strokeWidth="3.5" strokeLinejoin="round">
        <path d="M76 126v26a24 7 0 0 0 48 0v-26" fill="#FFFFFF" />
        <path d="M76 139a24 7 0 0 0 48 0" fill="none" />
        <ellipse cx="100" cy="126" rx="24" ry="7" fill="#DCEFFE" />
      </g>
      <g fill="#6B4430">
        <ellipse cx="74" cy="142" rx="10" ry="13" transform="rotate(-15 74 142)" />
        <ellipse cx="126" cy="142" rx="10" ry="13" transform="rotate(15 126 142)" />
      </g>
    </>
  );
}
