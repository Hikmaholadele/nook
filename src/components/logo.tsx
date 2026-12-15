export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
      <rect width="512" height="512" rx="112" fill="var(--accent)" />
      <path d="M136 384V208a120 120 0 0 1 240 0v176" fill="none" stroke="var(--bg)" strokeWidth="44" strokeLinecap="round" />
      <path d="M200 384v-88a56 56 0 0 1 112 0v88" fill="none" stroke="var(--bg)" strokeOpacity=".55" strokeWidth="36" strokeLinecap="round" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="inline-flex items-center gap-2 text-lg font-semibold tracking-tight">
      <LogoMark />
      Nook
    </span>
  );
}
