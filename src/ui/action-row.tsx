const paths = {
  tools: 'M14.5 6.5a5 5 0 0 0-6.4 6.3l-5 5a2 2 0 0 0 2.8 2.8l5-5a5 5 0 0 0 6.5-6.4l-2.8 2.7-2.7-2.7 2.6-2.7Z',
  settings: 'M3 7h6m4 0h8M3 17h10m4 0h4M13 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm4 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 6.5V12l3.5 2',
  vault: 'M5 3.5h12.5A2.5 2.5 0 0 1 20 6v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a1.5 1.5 0 0 1 1-1.5ZM8 4v16.5M11 9h5m-5 4h3',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18',
  cloud: 'M7 18.5h10.2a4.3 4.3 0 1 0-.7-8.5A6.1 6.1 0 0 0 5 9.4a4.7 4.7 0 0 0 2 9.1Z',
  shield: 'M12 3 20 6v5.7c0 4.2-3 7.2-8 9.3-5-2.1-8-5.1-8-9.3V6l8-3Zm-3.2 8.9 2.2 2.2 4.4-4.5',
  lock: 'M6.5 10h11a1.5 1.5 0 0 1 1.5 1.5v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7A1.5 1.5 0 0 1 6.5 10Zm2 0V7a3.5 3.5 0 0 1 7 0v3M12 14v2.5',
  download: 'M12 3.5v11m-4.5-4.3L12 15l4.5-4.8M4 15.5v3A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-3',
  restore: 'M3.5 5v5h5m-4.4-.5a8 8 0 1 1 .9 7.4M12 7.5V12l3 2',
  import: 'M9.5 4H18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9.5M3 12h11m-4-4 4 4-4 4',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3.5 12h17M12 3c4.3 5.2 4.3 12.8 0 18-4.3-5.2-4.3-12.8 0-18Z',
  back: 'M19.5 12H4.5m6-6-6 6 6 6',
  search: 'M16.8 10.8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Zm-1.9 4.6 5 5',
  pin: 'M7 12a4.5 4.5 0 1 1 3.7 2L7 17.8H5v2.7H2.5v-4l4.5-4.5Zm5.7-3.1h.1',
  fill: 'M3 12h12m-4.4-4.5L15 12l-4.4 4.5M17 5h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2',
  close: 'm6.5 6.5 11 11m0-11-11 11',
  plus: 'M12 5v14M5 12h14',
  star: 'm12 3 2.8 5.7 6.3.9-4.5 4.4 1 6.3-5.6-3-5.6 3 1-6.3-4.5-4.4 6.3-.9Z',
  trash: 'M4.5 6h15M9 6V3.5h6V6M6.5 6l1 14h9l1-14M10 10v6m4-6v6',
  copy: 'M9 8.5h10.2a1.3 1.3 0 0 1 1.3 1.3v9.4a1.3 1.3 0 0 1-1.3 1.3H9a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 9 8.5ZM5 16.5h-.2A1.3 1.3 0 0 1 3.5 15V4.8a1.3 1.3 0 0 1 1.3-1.3H15a1.3 1.3 0 0 1 1.5 1.3v.3',
  external: 'M13.5 4H20v6.5M20 4l-9.5 9.5M10 5.5H6a2 2 0 0 0-2 2V18a2 2 0 0 0 2 2h10.5a2 2 0 0 0 2-2v-4',
  eye: 'M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Zm12 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
  eyeOff: 'm3.5 3.5 17 17M9 6a10 10 0 0 1 3-.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-3 3.9M6.4 7.4A17 17 0 0 0 2.5 12s3.5 6.5 9.5 6.5a11 11 0 0 0 5-1.2',
  note: 'M5 5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5Zm9-2v5h5M9 12h6m-6 4h4',
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg class="glyph" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>;
}

export function AccountMark({ value }: { value: string }) {
  const initial = Array.from(value.trim())[0];
  return <span class="account-initial" aria-hidden="true" data-tone={(initial?.codePointAt(0) ?? 0) % 3}>
    {initial?.toLocaleUpperCase() || <Icon name="vault" />}
  </span>;
}

export function ActionRow({ icon, title, detail, onClick, disabled }: {
  icon: keyof typeof paths;
  title: string;
  detail: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return <button type="button" class="action-row" onClick={onClick} disabled={disabled}>
    <Icon name={icon} />
    <span class="action-text"><strong>{title}</strong><small>{detail}</small></span>
    <span class="chevron" aria-hidden="true" />
  </button>;
}
