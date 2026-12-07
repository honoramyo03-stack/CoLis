import React from 'react';
import { ParcelStatus } from '../types/logistics';

interface CorridorMapSvgProps {
  originCity?: string;
  destinationCity?: string;
  status?: ParcelStatus;
  progress?: number;
}

const CHECKPOINTS = [
  { id: 'antananarivo', city: 'Antananarivo', sub: 'Hub Ambodivona · PK 0', x: 70 },
  { id: 'toamasina', city: 'Toamasina', sub: 'Hub Portuaire · PK 355', x: 255 },
  { id: 'soanierana_ivongo', city: 'Soanierana-Ivongo', sub: 'Relais Est · PK 520', x: 445 },
  { id: 'mananara_nord', city: 'Mananara Nord', sub: 'Terminus Nord · PK 685', x: 630 },
];

export function CorridorMapSvg({ status, progress = 0 }: CorridorMapSvgProps) {
  const clamped = Math.max(0, Math.min(100, progress));
  const startX = 70;
  const endX = 630;
  const fillWidth = ((endX - startX) * clamped) / 100;
  const isAlert = status === 'signale_perdu' || status === 'annule';
  const isDelayed = status === 'en_retard';
  const strokeColor = isAlert ? '#DC2626' : isDelayed ? '#D97706' : '#047857';

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox="0 0 700 132"
        className="w-full min-w-[540px] h-auto"
        role="img"
        aria-label="Corridor logistique Antananarivo Toamasina Mananara Nord"
      >
        <line
          x1={startX}
          y1={46}
          x2={endX}
          y2={46}
          stroke="#E2E8F0"
          strokeWidth={6}
          strokeLinecap="round"
        />
        {clamped > 0 && (
          <line
            x1={startX}
            y1={46}
            x2={startX + fillWidth}
            y2={46}
            stroke={strokeColor}
            strokeWidth={6}
            strokeLinecap="round"
          />
        )}

        {CHECKPOINTS.map((cp, index) => {
          const threshold = index * 32;
          const reached = clamped >= threshold && clamped > 0;
          const isCurrent =
            (index === 0 && clamped > 0 && clamped < 32) ||
            (index === 1 && clamped >= 32 && clamped < 64) ||
            (index === 2 && clamped >= 64 && clamped < 86) ||
            (index === 3 && clamped >= 86);

          return (
            <g key={cp.id}>
              <circle
                cx={cp.x}
                cy={46}
                r={isCurrent ? 12 : 9}
                fill={reached ? strokeColor : '#FFFFFF'}
                stroke={reached ? strokeColor : '#94A3B8'}
                strokeWidth={3}
              />
              {isCurrent && (
                <circle
                  cx={cp.x}
                  cy={46}
                  r={18}
                  fill="none"
                  stroke={strokeColor}
                  strokeOpacity={0.25}
                  strokeWidth={2}
                />
              )}
              <text
                x={cp.x}
                y={82}
                textAnchor="middle"
                fontFamily="Plus Jakarta Sans, sans-serif"
                fontSize="12.5"
                fontWeight={isCurrent || reached ? '700' : '600'}
                fill="#0F172A"
              >
                {cp.city}
              </text>
              <text
                x={cp.x}
                y={100}
                textAnchor="middle"
                fontFamily="DM Sans, sans-serif"
                fontSize="10.5"
                fill="#64748B"
              >
                {cp.sub}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
