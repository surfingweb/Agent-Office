// One small stroke icon set for the whole panel (24×24, 1.8px lines, currentColor), so no emoji
// or icon font is needed. Decorative by default: buttons carry their own aria-label.
const P = {
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16z M10 20.5a2 2 0 0 0 4 0',
  bellOff: 'M6 16V11a6 6 0 0 1 9.5-4.9 M18 11v5l1.5 2H8 M10 20.5a2 2 0 0 0 4 0 M4 4l16 16',
  gear: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z M19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7.4 7.4 0 0 1-2 1.2L14.8 21h-4l-.3-2.4a7.4 7.4 0 0 1-2-1.2l-1.9.7-2-3.4 1.6-1.2a7.6 7.6 0 0 1 0-2.4L4.6 9.3l2-3.4 1.9.7a7.4 7.4 0 0 1 2-1.2L10.8 3h4l.3 2.4a7.4 7.4 0 0 1 2 1.2l1.9-.7 2 3.4-1.6 1.2a7.6 7.6 0 0 1 0 2.4z',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6 M12 17h.01',
  panelClose: 'M4 5h16v14H4z M15 5v14 M8 10l2 2-2 2',
  panelOpen: 'M4 5h16v14H4z M15 5v14 M11 10l-2 2 2 2',
  sun: 'M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  record: 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  stop: 'M7 7h10v10H7z',
  download: 'M12 4v11 M7.5 10.5L12 15l4.5-4.5 M5 19h14',
  upload: 'M12 15V4 M7.5 8.5L12 4l4.5 4.5 M5 19h14',
  grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  chime: 'M12 3v2 M8 9a4 4 0 0 1 8 0v4l2 3H6l2-3V9z M10.5 19a1.5 1.5 0 0 0 3 0 M19 5.5l1.5-1 M5 5.5l-1.5-1',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2',
  hand: 'M8 13V6.5a1.5 1.5 0 0 1 3 0V12 M11 11V4.5a1.5 1.5 0 0 1 3 0V11 M14 11V6a1.5 1.5 0 0 1 3 0v7 M17 10.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.5a6 6 0 0 1-4.6-2.2L4.5 14.6a1.5 1.5 0 0 1 2.3-1.9L8 14',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z M15.5 15.5L20 20',
  pause: 'M8 5v14 M16 5v14',
  play: 'M7 5l12 7-12 7V5z',
  target: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M12 2v3 M12 19v3 M2 12h3 M19 12h3',
  follow: 'M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  x: 'M6 6l12 12 M18 6L6 18',
  docker: 'M3 12.5h16c.6-1.6 1.7-2.4 2.5-2.6-.5-1-1.5-1.4-2.4-1.3-.4-1.2-1.3-1.9-1.3-1.9s-1 .8-1 2.6H3v3.2z M5 12.5V10h2.4v2.5 M7.4 12.5V10h2.4v2.5 M9.8 12.5V10h2.4v2.5 M12.2 12.5V10h2.4v2.5 M9.8 10V7.5h2.4V10 M3.5 12.5c.5 4 3.3 6.5 7.5 6.5 4.6 0 7.5-2.6 8.6-6.5',
  terminal: 'M4 5h16v14H4z M7.5 9.5l3 2.5-3 2.5 M12.5 15h4',
  file: 'M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5L14 3z M14 3v4.5h4.5',
  service: 'M4 6.5h16v4H4z M4 13.5h16v4H4z M7.5 8.5h.01 M7.5 15.5h.01',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M2.5 20a6.5 6.5 0 0 1 13 0 M16 4.3a3.5 3.5 0 0 1 0 6.4 M18 14.2a6.5 6.5 0 0 1 3.5 5.8',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01',
  briefcase: 'M3.5 8h17v11h-17z M9 8V5.5h6V8 M3.5 13h17',
  sparkle: 'M12 3l1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6L12 3z M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2z',
  alert: 'M12 4l9 16H3l9-16z M12 10v4.5 M12 17.5h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  play2: 'M5.5 4.5l13 7.5-13 7.5v-15z',
  overview: 'M3 7l9-4 9 4-9 4-9-4z M3 12l9 4 9-4 M3 17l9 4 9-4',
  chevron: 'M9 6l6 6-6 6',
  trash: 'M4.5 7h15 M9.5 7V4.5h5V7 M6.5 7l1 13h9l1-13',
};

export default function Icon({ name, size = 16, className = '', title }) {
  const d = P[name];
  if (!d) return null;
  return (
    <svg className={`ico ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      <path d={d} />
    </svg>
  );
}
