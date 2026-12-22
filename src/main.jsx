import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import ElevenWorkspace, { DEFAULT_VOICE_ID, readSpeechDraft } from "./ElevenWorkspace.jsx";
import { Icon } from "./ui.jsx";
import { installAccessibility } from "./a11y.js";
import { requestJson } from "./api.js";
import "./styles.css";
import { APP_PATHS, getInitialAppLocation, getVoiceHistoryPath, parseAppLocation } from "./routes.js";
import { VoicesView } from "./views/VoicesView.jsx";
import { PronunciationView } from "./views/PronunciationView.jsx";
import { HistoryView } from "./views/HistoryView.jsx";
import { ApiView } from "./views/ApiView.jsx";

const NAV_GROUPS = [
  {
    label: null,
    items: [
      { key: "speech", view: "speech", activeView: "speech", label: "Text to Speech", icon: "waveform" },
      { key: "voices", view: "voices", activeView: "voices", label: "Voice Library", icon: "voices" },
      { key: "pronunciations", view: "pronunciations", activeView: "pronunciations", label: "Pronunciation Library", icon: "pronunciation" },
      { key: "generation-history", view: "history", activeView: "history", label: "Generation History", icon: "history" },
      { key: "api", view: "api", activeView: "api", label: "API & Agent", icon: "code", topbarOnly: true },
    ],
  },
];

const VIEW_META = {
  speech: { title: "Text to Speech", subtitle: "Local speech synthesis" },
  voices: { title: "Voices", subtitle: "Presets and local voice clones" },
  history: { title: "Assets", subtitle: "Generated audio files" },
  api: { title: "Developers", subtitle: "API and Agent protocol" },
  pronunciations: { title: "Pronunciation Library", subtitle: "Language-specific reading rules" },
};

function App() {
  const [preferredVoiceId] = useState(() => String(readSpeechDraft().voiceId || DEFAULT_VOICE_ID));
  const [locationState, setLocationState] = useState(() => getInitialAppLocation());
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [voices, setVoices] = useState([]);
  const [selectedVoice, setSelectedVoice] = useState(null);
  const [history, setHistory] = useState([]);
  const [pronunciations, setPronunciations] = useState([]);
  const [pronunciationLibraries, setPronunciationLibraries] = useState([]);
  const [health, setHealth] = useState({
    engine: { ready: false, state: "idle", backend: "mlx", model: "mlx-community/OmniVoice-bfloat16" },
  });
  const [globalSearch, setGlobalSearch] = useState("");
  const [dataNotice, setDataNotice] = useState("");
  const [dataRetryKey, setDataRetryKey] = useState(0);
  const activeView = locationState.view;

  useEffect(() => {
    const handlePopState = () => setLocationState(parseAppLocation());
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let retryTimer;
    Promise.all([
      requestJson("/api/voices?view=library"),
      requestJson("/api/history"),
      requestJson("/api/pronunciations"),
      requestJson("/api/pronunciation-libraries"),
      requestJson("/api/health"),
    ])
      .then(([voicePayload, historyPayload, pronunciationPayload, pronunciationLibraryPayload, healthPayload]) => {
        if (cancelled) return;
        const nextVoices = voicePayload.voices || [];
        setVoices(nextVoices);
        setSelectedVoice((current) => nextVoices.find((voice) => voice.id === current?.id) || nextVoices.find((voice) => voice.id === preferredVoiceId) || nextVoices[0] || null);
        setHistory((historyPayload.history || []).filter((item) => !item.mediaType || item.mediaType === "speech"));
        setPronunciations(pronunciationPayload.pronunciations || []);
        setPronunciationLibraries(pronunciationLibraryPayload.libraries || []);
        setHealth(healthPayload);
        setDataNotice("");
      })
      .catch((error) => {
        if (!cancelled) {
          setVoices([]);
          setSelectedVoice(null);
          setDataNotice(`${error.message} Retrying…`);
          retryTimer = window.setTimeout(() => setDataRetryKey((current) => current + 1), 3000);
        }
      });

    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [dataRetryKey]);

  useEffect(() => {
    document.title = `VoiceNgon · ${VIEW_META[activeView].title}`;
  }, [activeView]);

  const navigate = (path, replace = false) => {
    const currentPath = `${window.location.pathname}${window.location.search}`;
    if (currentPath !== path) {
      window.history[replace ? "replaceState" : "pushState"]({}, "", path);
    }
    setLocationState(parseAppLocation());
    setMobileNavOpen(false);
  };

  const chooseView = (view) => navigate(APP_PATHS[view] || APP_PATHS.speech);

  const addHistoryRecord = (record) => {
    setHistory((current) => [record, ...current.filter((item) => item.id !== record.id)]);
    setHealth((current) => ({ ...current, engine: { ...current.engine, state: "ready", ready: true } }));
  };

  const replaceHistoryRecord = (previousId, record) => {
    setHistory((current) => [record, ...current.filter((item) => item.id !== previousId && item.id !== record.id)]);
    setHealth((current) => ({ ...current, engine: { ...current.engine, state: "ready", ready: true } }));
  };

  const handleVoiceAdded = (voice) => {
    setVoices((current) => [...current, voice]);
    setSelectedVoice(voice);
  };

  const handleVoiceUpdated = (voice) => {
    setVoices((current) => current.map((item) => item.id === voice.id ? voice : item));
    setSelectedVoice((current) => current?.id === voice.id ? voice : current);
  };

  const handleVoiceFavoriteChanged = (voice) => {
    setVoices((current) => current.map((item) => item.id === voice.id ? voice : item));
    setSelectedVoice((current) => current?.id === voice.id ? voice : current);
  };

  const handleVoicesRemoved = (removedIds) => {
    const removedSet = new Set(removedIds);
    setVoices((current) => current.filter((voice) => !removedSet.has(voice.id)));
    setSelectedVoice((current) => removedSet.has(current?.id) ? null : current);
  };

  return (
    <div className="app-shell">
      <Sidebar
        activeView={activeView}
        health={health}
        mobileNavOpen={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        onSelect={chooseView}
      />
      <div className="main-shell">
        <Topbar
          activeView={activeView}
          globalSearch={globalSearch}
          onMenu={() => setMobileNavOpen((current) => !current)}
          onNavigate={chooseView}
          onSearch={setGlobalSearch}
          onSearchSubmit={() => chooseView("voices")}
        />
        <main className={`main-content ${activeView === "voices" ? "main-content-library" : ""}`} id="main-content">
          {dataNotice && (
            <div className="connection-note" role="status">
              <Icon name="info" size={16} />
              <span>{dataNotice}</span>
                <button aria-label="Dismiss notice" className="icon-button icon-button-small" onClick={() => setDataNotice("")} type="button">
                <Icon name="close" size={15} />
              </button>
            </div>
          )}

          {activeView === "speech" && (
            <ElevenWorkspace
              health={health}
              history={history.filter((item) => !item.mediaType || item.mediaType === "speech")}
              onHistoryAdded={addHistoryRecord}
              onHistoryReplaced={replaceHistoryRecord}
              onOpenHistory={() => chooseView("history")}
              onOpenPronunciations={(nextLanguage, libraryId) => navigate(`${APP_PATHS.pronunciations}?language=${encodeURIComponent(nextLanguage || "vi")}${libraryId ? `&library=${encodeURIComponent(libraryId)}` : ""}`)}
              onViewVoiceHistory={(voice) => navigate(getVoiceHistoryPath(voice.id))}
              onSelectVoice={setSelectedVoice}
              pronunciationLibraries={pronunciationLibraries}
              selectedVoice={selectedVoice}
              voices={voices}
            />
          )}
          {activeView === "voices" && (
            <VoicesView
              focusedVoiceId={locationState.voiceId}
              initialQuery={globalSearch}
              onVoiceAdded={handleVoiceAdded}
              onVoiceFavoriteChanged={handleVoiceFavoriteChanged}
              onVoiceUpdated={handleVoiceUpdated}
              onVoicesRemoved={handleVoicesRemoved}
              onSelectVoice={(voice) => {
                setSelectedVoice(voice);
                chooseView("speech");
              }}
              voices={voices}
            />
          )}
          {activeView === "history" && <HistoryView history={history} onHistoryChanged={setHistory} voices={voices} voiceId={locationState.voiceHistoryId} />}
          {activeView === "api" && <ApiView health={health} />}
          {activeView === "pronunciations" && (
            <PronunciationView
              libraries={pronunciationLibraries}
              onChanged={setPronunciations}
              onLibrariesChanged={setPronunciationLibraries}
              pronunciations={pronunciations}
            />
          )}
        </main>
      </div>
    </div>
  );
}

function Sidebar({ activeView, mobileNavOpen, onClose, onSelect }) {
  return (
    <aside className={`sidebar ${mobileNavOpen ? "sidebar-open" : ""}`}>
      <div className="sidebar-topline">
        <button className="brand-button" onClick={() => onSelect("speech")} type="button">
          <span className="brand-wordmark" translate="no">VoiceNgon</span>
          <span className="brand-caption">VOICE CREATION WORKSPACE</span>
        </button>
        <button aria-label="Close menu" className="icon-button mobile-close" onClick={onClose} type="button">
          <Icon name="close" size={18} />
        </button>
      </div>

      <nav aria-label="Main navigation" className="sidebar-nav">
        {NAV_GROUPS.map((group) => (
          <div className="nav-group" key={group.label || "primary"}>
            {group.label && <p className="nav-group-label">{group.label}</p>}
            {group.items.filter((item) => !item.topbarOnly).map((item) => (
              <button
                className={`nav-link ${item.activeView === activeView ? "nav-link-active" : ""}`}
                key={item.key}
                onClick={() => onSelect(item.view)}
                type="button"
              >
                <Icon name={item.icon} size={17} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>

      <div className="sidebar-bottom">
        <button className="sidebar-platform" onClick={() => onSelect("speech")} type="button">
          <span aria-hidden="true" className="platform-mark">TL</span>
          <span className="platform-copy"><strong>TwelveCreative</strong><small>Local workspace</small></span>
          <Icon name="chevronDown" size={14} />
        </button>
      </div>
    </aside>
  );
}

function Topbar({ activeView, globalSearch, onMenu, onNavigate, onSearch, onSearchSubmit }) {
  return (
    <header className="topbar">
      <div className="topbar-context">
        <button aria-label="Open menu" className="icon-button topbar-menu" onClick={onMenu} type="button">
          <Icon name="menu" size={18} />
        </button>
        <div>
          <strong>{VIEW_META[activeView].title}</strong>
          <span>{VIEW_META[activeView].subtitle}</span>
        </div>
      </div>

      <form className="global-search" onSubmit={(event) => { event.preventDefault(); onSearchSubmit(); }}>
        <Icon name="search" size={17} />
        <input
          aria-label="Search everything"
          onChange={(event) => onSearch(event.target.value)}
          placeholder="Search everything..."
          value={globalSearch}
        />
        <kbd>⌘ K</kbd>
      </form>

      <nav aria-label="Workspace features" className="topbar-feature-nav">
        {NAV_GROUPS.flatMap((group) => group.items).filter((item) => item.topbarOnly).map((item) => {
          return (
            <button
              aria-current={item.activeView === activeView ? "page" : undefined}
              aria-label={item.label}
              className="topbar-feature-link"
              key={item.key}
              onClick={() => onNavigate(item.view)}
              title={item.label}
              type="button"
            >
              <Icon name={item.icon} size={17} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </header>
  );
}

const rootElement = document.getElementById("root");

installAccessibility();

const appRoot = window.__twelveLabsRoot || createRoot(rootElement);

window.__twelveLabsRoot = appRoot;

appRoot.render(<App />);
