import { voiceAvatarStyle } from "./voice-avatar.js";

export function Icon({ name, size = 18, strokeWidth = 1.8, label }) {
  const paths = {
    menu: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M8 9h8M8 15h5" /></>,
    waveform: <><path d="M4 12h2M8 8v8M12 5v14M16 8v8M20 10v4" /><path d="M3 12h18" opacity=".38" /></>,
    voices: <><circle cx="8" cy="8" r="3" /><circle cx="16" cy="8" r="3" /><circle cx="8" cy="16" r="3" /><circle cx="16" cy="16" r="3" /></>,
    history: <><path d="M4 12a8 8 0 1 0 2.34-5.66" /><path d="M4 5v5h5" /><path d="M12 8v5l3 2" /></>,
    code: <><path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 4l-4 16" /></>,
    settings: <><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z" /><path d="m19.4 15 .1.1a1.8 1.8 0 1 1-2.55 2.55l-.1-.1a1.8 1.8 0 0 0-3.06 1.27v.28a1.8 1.8 0 1 1-3.6 0v-.15a1.8 1.8 0 0 0-3.06-1.28l-.1.1a1.8 1.8 0 1 1-2.55-2.55l.1-.1A1.8 1.8 0 0 0 3.3 12H3a1.8 1.8 0 1 1 0-3.6h.15a1.8 1.8 0 0 0 1.28-3.06l-.1-.1a1.8 1.8 0 1 1 2.55-2.55l.1.1A1.8 1.8 0 0 0 10.03 1.5h.17a1.8 1.8 0 1 1 3.6 0v.15a1.8 1.8 0 0 0 3.06 1.28l.1-.1a1.8 1.8 0 1 1 2.55 2.55l-.1.1A1.8 1.8 0 0 0 20.7 8.5H21a1.8 1.8 0 1 1 0 3.6h-.15A1.8 1.8 0 0 0 19.4 15Z" transform="scale(.82) translate(2.2 2.2)" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>,
    chevron: <path d="m9 5 7 7-7 7" />,
    chevronDown: <path d="m6 9 6 6 6-6" />,
    arrowLeft: <><path d="M19 12H5" /><path d="m11 18-6-6 6-6" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    play: <path d="m9 6 10 6-10 6Z" />,
    pause: <><path d="M8 6v12M16 6v12" /></>,
    more: <><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" /></>,
    download: <><path d="M12 4v11M8 11l4 4 4-4" /><path d="M5 20h14" /></>,
    refresh: <><path d="M20 11a8 8 0 0 0-14.7-4L4 9" /><path d="M4 4v5h5" /><path d="M4 13a8 8 0 0 0 14.7 4L20 15" /><path d="M20 20v-5h-5" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
    sliders: <><path d="M4 6h16M4 12h16M4 18h16" /><circle cx="8" cy="6" r="2" /><circle cx="15" cy="12" r="2" /><circle cx="11" cy="18" r="2" /></>,
    copy: <><rect x="8" y="8" width="11" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    upload: <><path d="M12 15V4M8 8l4-4 4 4" /><path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" /></>,
    microphone: <><rect x="8" y="3" width="8" height="13" rx="4" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" /></>,
    pronunciation: <><path d="M4 5h16M4 12h9M4 19h6" /><path d="m16 13 2 6 2-6M16.8 17h2.4" /></>,
    edit: <><path d="m4 16-.8 4.8L8 20l10.6-10.6-4-4Z" /><path d="m13.2 6.8 4 4M19 3l2 2" /></>,
    trash: <><path d="M4 7h16M10 11v6M14 11v6" /><path d="M6 7l1 14h10l1-14M9 7V4h6v3" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    spark: <><path d="m12 3 1.2 5.8L19 10l-5.8 1.2L12 17l-1.2-5.8L5 10l5.8-1.2Z" /></>,
    sort: <><path d="M5 7h14M7 12h10M10 17h4" /><path d="m17 4 3 3-3 3" /></>,
    archive: <><path d="M4 7h16v13H4z" /><path d="M4 7 6 4h12l2 3M9 11h6M10 15h4" /></>,
  };

  return (
    <svg
      aria-hidden={label ? undefined : "true"}
      aria-label={label}
      className="icon"
      fill="none"
      height={size}
      role={label ? "img" : undefined}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={strokeWidth}
      viewBox="0 0 24 24"
      width={size}
    >
      {paths[name] || paths.spark}
    </svg>
  );
}

export function VoiceAvatar({ voice, size = "medium" }) {
  return (
    <span aria-hidden="true" className={`voice-avatar avatar-${size}`} style={voiceAvatarStyle(voice)}>
      <span />
    </span>
  );
}

export function Spinner({ dark = false }) {
  return <span aria-hidden="true" className={"spinner" + (dark ? " spinner-dark" : "")} />;
}
