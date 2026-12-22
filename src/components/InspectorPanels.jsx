import { Icon, VoiceAvatar } from "../ui.jsx";
import { formatTime, speakerArchiveDownloadName } from "../speech-utils.js";

export function AudioDock({ currentTime, duration, item, onPlay, onSeek, onSkip, playing }) {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  return (
    <div className="audio-dock" aria-label="Audio player">
      <div className="audio-dock-copy"><strong>{item.text || item.title}</strong><span>{item.voiceName || "VoiceNgon voice"}</span></div>
      <div className="audio-dock-player">
        <div className="audio-transport"><button aria-label="Skip back 10 seconds" onClick={() => onSkip(-10)} type="button">10</button><button aria-label={playing ? "Pause" : "Play"} onClick={onPlay} type="button"><Icon name={playing ? "pause" : "play"} size={19} /></button><button aria-label="Skip forward 10 seconds" onClick={() => onSkip(10)} type="button">10</button></div>
        <div className="audio-progress"><span>{formatTime(currentTime)}</span><input aria-label="Audio position" max={safeDuration || 1} min="0" onChange={(event) => onSeek(Number(event.target.value))} step="0.01" type="range" value={Math.min(currentTime, safeDuration || 1)} /><span>{formatTime(safeDuration)}</span></div>
      </div>
      <div className="audio-dock-actions">{item.speakerArchiveUrl && <a aria-label="Download separate speaker WAV files as ZIP" download={speakerArchiveDownloadName(item)} href={item.speakerArchiveUrl} title="Download separate speaker WAV files (.zip)"><Icon name="archive" size={17} /></a>}<a aria-label="Download audio" download href={item.audioUrl}><Icon name="download" size={17} /></a><Icon name="chevronDown" size={15} /></div>
    </div>
  );
}

export function PanelTabs({ active, onChange }) {
  return (
    <div className="panel-tabs" role="tablist" aria-label="Voice workspace panels">
      {[
        ["settings", "Settings"],
        ["subtitles", "Subtitles"],
        ["history", "History"],
      ].map(([value, label]) => (
        <button
          aria-selected={active === value}
          className={active === value ? "panel-tab panel-tab-active" : "panel-tab"}
          key={value}
          onClick={() => onChange(value)}
          role="tab"
          type="button"
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function SettingsPanel({ language, normalizeText, onNormalize, onOpenPronunciations, onOpenVoices, onPanelChange, onPronunciationLibrary, onReset, onSpeed, onSteps, pronunciationLibraries, pronunciationLibraryId, selectedVoice, speed, steps }) {
  return (
    <div className="settings-panel">
      <PanelTabs active="settings" onChange={onPanelChange} />

      <div className="settings-section">
        <div className="setting-heading"><label htmlFor="selected-voice">Voice</label></div>
        <button className="setting-select voice-select" id="selected-voice" onClick={onOpenVoices} type="button">
          <VoiceAvatar size="small" voice={selectedVoice} />
          <span><strong>{selectedVoice?.name} - {selectedVoice?.descriptor}</strong></span>
          <Icon name="chevron" size={17} />
        </button>
      </div>

      <div className="settings-section stability-section">
        <div className="setting-heading"><label htmlFor="steps-range">Stability</label></div>
        <div className="range-labels range-labels-top"><span>Creative</span><span>Robust</span></div>
        <input aria-label="Stability" className="range-control" id="steps-range" max="64" min="8" onChange={(event) => onSteps(Number(event.target.value))} step="1" type="range" value={steps} />
      </div>

      <div className="settings-section compact-setting">
        <div className="setting-heading">
          <label htmlFor="language-select">Ngôn ngữ của giọng</label>
        </div>
        <select disabled id="language-select" aria-describedby="voice-language-policy" value={language}>
          <option value="vi">🇻🇳  Vietnamese</option>
          <option value="en">🇺🇸  English</option>
          <option value="zh">🇨🇳  中文</option>
          <option value="ja">🇯🇵  日本語</option>
          <option value="ko">🇰🇷  한국어</option>
          <option value="id">🇮🇩  Indonesian</option>
          <option value="fr">🇫🇷  French</option>
          <option value="de">🇩🇪  German</option>
          <option value="es">🇪🇸  Spanish</option>
          <option value="pt">🇵🇹  Portuguese</option>
          <option value="it">🇮🇹  Italian</option>
          <option value="ru">🇷🇺  Russian</option>
          <option value="ar">🇸🇦  Arabic</option>
          <option value="hi">🇮🇳  Hindi</option>
          <option value="tr">🇹🇷  Turkish</option>
          <option value="uk">🇺🇦  Ukrainian</option>
          <option value="pl">🇵🇱  Polish</option>
          <option value="nl">🇳🇱  Dutch</option>
          <option value="sv">🇸🇪  Swedish</option>
          <option value="cs">🇨🇿  Czech</option>
          <option value="da">🇩🇰  Danish</option>
          <option value="fi">🇫🇮  Finnish</option>
          <option value="el">🇬🇷  Greek</option>
          <option value="ro">🇷🇴  Romanian</option>
          <option value="hu">🇭🇺  Hungarian</option>
          <option value="no">🇳🇴  Norwegian</option>
          <option value="bg">🇧🇬  Bulgarian</option>
          <option value="ta">🇮🇳  Tamil</option>
          <option value="fil">🇵🇭  Filipino</option>
          <option value="ms">🇲🇾  Malay</option>
        </select>
        <p id="voice-language-policy" className="settings-help">Cố định theo giọng đã chọn. Mỗi speaker chỉ đọc ngôn ngữ của giọng đó; hãy nhập nội dung cùng ngôn ngữ.</p>
      </div>

      <div className="settings-section pronunciation-settings-section">
        <div className="setting-heading">
          <label htmlFor="pronunciation-library-select">Pronunciation library</label>
          <button className="settings-link" onClick={() => onOpenPronunciations(language, pronunciationLibraryId)} type="button">Manage</button>
        </div>
        <select id="pronunciation-library-select" onChange={(event) => onPronunciationLibrary(event.target.value)} value={pronunciationLibraryId}>
          <option value="">Do not use a library</option>
          {pronunciationLibraries.map((library) => (
            <option key={library.id} value={library.id}>{library.name} ({library.enabledRuleCount || 0} active)</option>
          ))}
        </select>
      </div>

      <section aria-labelledby="advanced-settings-heading" className="advanced-settings">
        <div className="advanced-settings-heading" id="advanced-settings-heading" role="heading" aria-level="3"><span>Advanced settings</span><Icon name="chevronDown" size={15} /></div>
        <div className="advanced-content">
          <div className="setting-heading"><label htmlFor="speed-range">Speed</label><span className="mono-value">{speed.toFixed(2)}×</span></div>
          <input aria-label="Speech speed" className="range-control" id="speed-range" max="1.5" min="0.5" onChange={(event) => onSpeed(Number(event.target.value))} step="0.05" type="range" value={speed} />
          <label className="switch-row">
            <span><strong>Normalize text</strong><small>Read numbers and dates more naturally.</small></span>
            <input checked={normalizeText} onChange={(event) => onNormalize(event.target.checked)} type="checkbox" />
            <span aria-hidden="true" className="switch-track" />
          </label>
        </div>
      </section>

      <button className="reset-button" onClick={onReset} type="button"><Icon name="refresh" size={15} />Reset values</button>
    </div>
  );
}

export function InspectorHistory({ history, onOpen, onPanelChange, onPlay, playingId }) {
  return (
    <section className="inspector-history inspector-history-full">
      <PanelTabs active="history" onChange={onPanelChange} />
      <div className="history-panel-heading"><div><h2>Generation history</h2><p>Your recent local OmniVoice outputs.</p></div><button onClick={onOpen} type="button">View all ↗</button></div>
      <div className="history-panel-list">
        {history.length ? history.slice(0, 8).map((item) => (
          <button className="history-panel-row" key={item.id} onClick={() => onPlay(item)} type="button"><span className="history-panel-play"><Icon name={playingId === item.id ? "pause" : "play"} size={15} /></span><span><strong>{item.title}</strong><small>{item.voiceName} · {item.duration?.toFixed?.(1) || "—"}s · WAV</small></span><Icon name="chevron" size={15} /></button>
        )) : <p className="history-mini-empty">Your first generation will appear here.</p>}
      </div>
    </section>
  );
}
