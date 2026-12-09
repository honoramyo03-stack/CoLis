import React from 'react';
import { Agency, Checkpoint, ParcelStatus } from '../types/logistics';

interface CorridorMapSvgProps {
  originCity?: string;
  destinationCity?: string;
  currentCheckpoint?: string;
  status?: ParcelStatus;
  progress?: number;
  checkpoints?: Checkpoint[];
  agencies?: Agency[];
}

export function CorridorMapSvg({
  currentCheckpoint,
  status,
  progress = 0,
  checkpoints = [],
  agencies = [],
}: CorridorMapSvgProps) {
  const activeCheckpoints = checkpoints.filter((c) => c.isActive !== false);
  const nodes =
    activeCheckpoints.length > 0
      ? [...activeCheckpoints]
          .sort((a, b) => a.order - b.order)
          .map((c) => ({
            id: c.id,
            city: c.city || c.name,
            sub: c.subtitle || c.name,
            name: c.name,
          }))
      : agencies
          .filter((a) => a.isActive !== false && !a.isBlocked)
          .sort((a, b) => (a.corridorOrder || 1) - (b.corridorOrder || 1))
          .map((a) => ({
            id: a.id,
            city: a.city,
            sub: a.name,
            name: a.name,
          }));

  if (nodes.length === 0) {
    return (
      <div className="border border-dashed border-slate-200 rounded-xl p-5 text-center text-xs text-slate-500">
        Aucun point de contrôle configuré pour le moment. L&apos;administration peut en ajouter dans l&apos;espace dédié.
      </div>
    );
  }

  const clamped = Math.max(0, Math.min(100, progress));
  const viewWidth = Math.max(700, nodes.length * 165);
  const startX = nodes.length === 1 ? viewWidth / 2 : 80;
  const endX = nodes.length === 1 ? viewWidth / 2 : viewWidth - 80;
  const span = Math.max(1, endX - startX);

  const normalizedCp = (currentCheckpoint || '').trim().toLowerCase();
  const matchedIndex = normalizedCp
    ? nodes.findIndex(
        (n) =>
          n.name.toLowerCase() === normalizedCp ||
          n.city.toLowerCase() === normalizedCp ||
          normalizedCp.includes(n.city.toLowerCase()) ||
          n.name.toLowerCase().includes(normalizedCp)
      )
    : -1;

  const progressIndex =
    nodes.length > 1 && clamped > 0
      ? Math.min(nodes.length - 1, Math.round((clamped / 100) * (nodes.length - 1)))
      : clamped > 0
      ? 0
      : -1;

  const activeIndex = matchedIndex >= 0 ? matchedIndex : progressIndex;
  const effectiveRatio =
    nodes.length <= 1
      ? clamped > 0
        ? 1
        : 0
      : activeIndex >= 0
      ? Math.max(clamped / 100, activeIndex / (nodes.length - 1))
      : clamped / 100;
  const fillWidth = span * Math.max(0, Math.min(1, effectiveRatio));

  const isAlert = status === 'signale_perdu' || status === 'annule';
  const isDelayed = status === 'en_retard';
  const strokeColor = isAlert ? '#DC2626' : isDelayed ? '#D97706' : '#047857';

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${viewWidth} 136`}
        className="w-full min-w-[540px] h-auto"
        role="img"
        aria-label="Points de contrôle du suivi colis"
      >
        {nodes.length > 1 && (
          <line
            x1={startX}
            y1={46}
            x2={endX}
            y2={46}
            stroke="#E2E8F0"
            strokeWidth={6}
            strokeLinecap="round"
          />
        )}
        {nodes.length > 1 && clamped > 0 && (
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

        {nodes.map((cp, index) => {
          const x =
            nodes.length === 1
              ? startX
              : startX + (span * index) / (nodes.length - 1);
          const reached = activeIndex >= 0 ? index <= activeIndex : false;
          const isCurrent = activeIndex === index && clamped > 0;

          return (
            <g key={cp.id}>
              <circle
                cx={x}
                cy={46}
                r={isCurrent ? 12 : 9}
                fill={reached ? strokeColor : '#FFFFFF'}
                stroke={reached ? strokeColor : '#94A3B8'}
                strokeWidth={3}
              />
              {isCurrent && (
                <circle
                  cx={x}
                  cy={46}
                  r={18}
                  fill="none"
                  stroke={strokeColor}
                  strokeOpacity={0.25}
                  strokeWidth={2}
                />
              )}
              <text
                x={x}
                y={82}
                textAnchor="middle"
                fontFamily="Plus Jakarta Sans, sans-serif"
                fontSize="12.5"
                fontWeight={isCurrent || reached ? '700' : '600'}
                fill="#0F172A"
              >
                {cp.city.slice(0, 22)}
              </text>
              <text
                x={x}
                y={100}
                textAnchor="middle"
                fontFamily="DM Sans, sans-serif"
                fontSize="10.5"
                fill="#64748B"
              >
                {cp.sub.slice(0, 26)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
