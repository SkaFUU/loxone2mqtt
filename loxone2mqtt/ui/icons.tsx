// Own icon set: 24 x 24, one stroke width, drawn for this program.
const PATHS: Record<string, string> = {
  switch: 'M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7zM16 10.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z',
  light: 'M9.5 17.5h5M10.5 20.5h3M9.5 17.5c0-2.3-3-3.3-3-7a5.5 5.5 0 0 1 11 0c0 3.7-3 4.7-3 7',
  cover: 'M4.5 4.5h15M6 4.5v12.5M18 4.5v12.5M6 8h12M6 11.500h12M6 15h12M12 15v5',
  climate: 'M10 13.6V6a2 2 0 1 1 4 0v7.600a4 4 0 1 1-4 0zM12 10v7',
  sensor: 'M4 16a8 8 0 1 1 16 0M12 16l3.500-5M4 19.500h16',
  binary: 'M12 9.800a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400zM7.500 7.500a6.400 6.400 0 0 0 0 9M16.500 7.500a6.400 6.400 0 0 1 0 9',
  button: 'M12 5a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM12 9.500a2.500 2.500 0 1 1 0 5 2.500 2.500 0 0 1 0-5z',
  scene: 'M12 4l2.200 5.300L20 10l-4.300 3.900L17 19.500 12 16.600 7 19.500l1.300-5.600L4 10l5.800-.7z',
  number: 'M4 8h9M17 8h3M4 16h3M11 16h9M15 6a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM9 14a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
  select: 'M5 6.500h14M5 12h14M5 17.500h8M16 16.500l2 2 2-2',
  text: 'M5 6.500V5h14v1.500M12 5v14M9.500 19h5',
  lock: 'M6.500 11h11v8.500h-11zM8.500 11V8a3.500 3.500 0 0 1 7 0v3M12 14.500v2',
  alarm: 'M12 4l7 2.500V12c0 4-3 6.800-7 8-4-1.200-7-4-7-8V6.500zM12 9v3.500M12 15.300v.1',
  weather: 'M8 19h9.500a3.700 3.700 0 0 0 .4-7.400 5.500 5.500 0 0 0-10.600-1A4.300 4.300 0 0 0 8 19zM5.500 7.500L4 6M9 5V3M4 11H2.500',
  other: 'M12 4l7 4v8l-7 4-7-4V8zM12 12l7-4M12 12v8M12 12L5 8',
  home: 'M4 11.500L12 5l8 6.500M6.500 10v9h11v-9M10 19v-5h4v5',
  devices: 'M4.500 5h6v6h-6zM13.500 5h6v6h-6zM4.500 14h6v5.500h-6zM13.500 14h6v5.500h-6z',
  settings: 'M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM12 3.500v3M12 17.500v3M3.500 12h3M17.500 12h3M6 6l2.100 2.100M15.900 15.900L18 18M18 6l-2.100 2.100M8.100 15.900L6 18',
  search: 'M10.500 5a5.500 5.500 0 1 1 0 11 5.500 5.500 0 0 1 0-11zM14.500 14.500L19.500 19.500',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  close: 'M6 6l12 12M18 6L6 18',
  right: 'M5 12h14M13.500 6.500L19 12l-5.500 5.500',
  left: 'M19 12H5M10.500 6.500L5 12l5.500 5.500',
  both: 'M4 9h15M15.500 5.500L19 9M20 15H5M8.500 18.500L5 15',
  chevron: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  warn: 'M12 4.500L21 19.500H3zM12 10v4.500M12 17v.1',
  info: 'M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16zM12 11v5M12 8v.1',
  clock: 'M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16zM12 8v4.500l3 1.500',
  download: 'M12 4.500v10M8 11l4 4 4-4M5 19.500h14',
  file: 'M6.500 4h7l4 4v12h-11zM13.500 4v4h4M9.500 12.500h5M9.500 16h5',
  link: 'M10 14a4 4 0 0 0 5.700 0l2.600-2.600a4 4 0 0 0-5.700-5.700L11.500 6.800M14 10a4 4 0 0 0-5.700 0l-2.600 2.600a4 4 0 0 0 5.700 5.700l1.100-1.100',
  trash: 'M5 7h14M9.500 7V4.500h5V7M7 7l.8 12.500h8.400L17 7M10.500 10.500v5.500M13.500 10.500v5.500',
  bridge: 'M5.500 5.500l13 13M18.500 5.500L14.300 9.700M9.700 14.300l-4.200 4.200',
  server: 'M5 5h14v6H5zM5 13h14v6H5zM8 8h.1M8 16h.1M12 8h4M12 16h4',
  refresh: 'M19 12a7 7 0 1 1-2.200-5.100M19 4.500V8h-3.500',
  minus: 'M6 12h12',
  play: 'M8 5.500l10 6.500-10 6.500z',
};

export function Icon({ name, size = 20, label }: { name: string; size?: number; label?: string }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"
      stroke-linecap="round" stroke-linejoin="round" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}>
      <path d={PATHS[name] ?? PATHS.other} />
    </svg>
  );
}