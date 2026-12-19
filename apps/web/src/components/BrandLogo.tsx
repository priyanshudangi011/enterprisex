import React from 'react';

export function BrandLogo({ size = 32, showText = true }: { size?: number; showText?: boolean }) {
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-label="EnterpriseX logo">
        <defs>
          <linearGradient id="exGrad" x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
            <stop stopColor="#14B8A6" />
            <stop offset="1" stopColor="#0F766E" />
          </linearGradient>
        </defs>
        <rect width="40" height="40" rx="10" fill="#0B1220" stroke="#203354" strokeWidth="1.5" />
        <path d="M10 12H24L20 17H14.5V23H20L24 28H10V12Z" fill="url(#exGrad)" />
        <path d="M22 12L31 20L22 28L18.5 24.5L23.2 20L18.5 15.5L22 12Z" fill="#2DD4BF" fillOpacity="0.9" />
      </svg>
      {showText && (
        <div className="flex flex-col leading-none">
          <span className="font-bold tracking-tight text-base">
            Enterprise<span className="text-tealx-500">X</span>
          </span>
          <span className="text-[10px] uppercase tracking-widest text-slate-400">ERP Cloud</span>
        </div>
      )}
    </div>
  );
}
