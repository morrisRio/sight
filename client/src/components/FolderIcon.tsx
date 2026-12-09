interface FolderIconProps {
  cloud?: boolean;
  size: number;
}

export function FolderIcon({ cloud = false, size }: FolderIconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
      {cloud && (
        <g
          fill="none"
          stroke="var(--bg-dark)"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="13.3" r="4.1" strokeWidth="1.25" />
          <ellipse cx="12" cy="13.3" rx="1.85" ry="4.1" strokeWidth="1.05" />
          <line x1="8" y1="13.3" x2="16" y2="13.3" strokeWidth="1.05" />
          <path d="M8.7 11.2c1 .55 2.1.85 3.3.85s2.3-.3 3.3-.85" strokeWidth="0.95" />
          <path d="M8.7 15.4c1-.55 2.1-.85 3.3-.85s2.3.3 3.3.85" strokeWidth="0.95" />
        </g>
      )}
    </svg>
  );
}
