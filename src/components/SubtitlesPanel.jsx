import { Icon, Spinner } from "../ui.jsx";
import { SUBTITLE_FORMATS } from "../../shared/subtitles.js";
import { PanelTabs } from "./InspectorPanels.jsx";

export function SubtitlesPanel({ audioAvailable, isCreatingSubtitles, onCreateSubtitles, onDownloadSubtitle, onPanelChange, onSubtitleEnabled, onSubtitleSettings, subtitleData, subtitleEnabled, subtitleError, subtitlePreview, subtitleRenderState, subtitleSettings }) {
  return (
    <div className="settings-panel subtitles-panel">
      <PanelTabs active="subtitles" onChange={onPanelChange} />

      <div className="setting-heading">
        <span className="setting-label">Subtitle output</span>
        <span className="mono-value">{subtitleEnabled ? "ON" : "OFF"}</span>
      </div>
      <label className="switch-row subtitles-toggle-row">
        <span><strong>Create with voice</strong><small>Whisper adds timestamps after OmniVoice · off is faster.</small></span>
        <input checked={subtitleEnabled} onChange={(event) => onSubtitleEnabled(event.target.checked)} type="checkbox" />
        <span aria-hidden="true" className="switch-track" />
      </label>

      <div className="subtitle-options">
        <p aria-live="polite" className="subtitle-status">
          {subtitleData?.status === "ready"
            ? `${subtitleData.cues?.length || 0} cues ready from ${subtitleData.provider || "Whisper"}.`
            : subtitleData?.status === "error"
              ? (subtitleError || subtitleData.message || "Whisper could not create subtitles.")
              : subtitleEnabled
                ? "Subtitles will be created with the next voice, or create them now from the current WAV."
                : audioAvailable
                  ? "Create subtitles now from the current WAV, or enable automatic creation for the next voice."
                  : "Enable this before generating a voice when you need subtitles."}
        </p>
        <div className="subtitle-control-grid">
          <label className="subtitle-control"><span>Export format</span><select onChange={(event) => onSubtitleSettings({ format: event.target.value })} value={subtitleSettings.format}>{SUBTITLE_FORMATS.map((format) => <option key={format.value} value={format.value}>{format.label}</option>)}</select></label>
          <label className="subtitle-control"><span>Words / cue</span><select onChange={(event) => onSubtitleSettings({ wordsPerCue: Number(event.target.value) })} value={subtitleSettings.wordsPerCue}>{[8, 10, 12, 15, 18].map((value) => <option key={value} value={value}>{value} words</option>)}</select></label>
          <label className="subtitle-control"><span>Characters / cue</span><select onChange={(event) => onSubtitleSettings({ maxCharactersPerCue: Number(event.target.value) })} value={subtitleSettings.maxCharactersPerCue}>{[42, 60, 84, 100].map((value) => <option key={value} value={value}>{value} chars</option>)}</select></label>
          <label className="subtitle-control"><span>Max duration</span><select onChange={(event) => onSubtitleSettings({ maxDurationMs: Number(event.target.value) })} value={subtitleSettings.maxDurationMs}>{[4000, 6000, 7000, 10000].map((value) => <option key={value} value={value}>{value / 1000}s</option>)}</select></label>
          <label className="subtitle-control"><span>Split after pause</span><select onChange={(event) => onSubtitleSettings({ pauseThresholdMs: Number(event.target.value) })} value={subtitleSettings.pauseThresholdMs}>{[500, 700, 1000, 1500].map((value) => <option key={value} value={value}>{value / 1000}s</option>)}</select></label>
          <label className="subtitle-control"><span>Max lines</span><select onChange={(event) => onSubtitleSettings({ maxLines: Number(event.target.value) })} value={subtitleSettings.maxLines}>{[1, 2].map((value) => <option key={value} value={value}>{value} line{value === 1 ? "" : "s"}</option>)}</select></label>
        </div>
        <button className="primary-pill subtitle-create-button" disabled={!audioAvailable || isCreatingSubtitles} onClick={onCreateSubtitles} type="button">
          {isCreatingSubtitles ? <Spinner /> : <Icon name={subtitleData?.status === "ready" ? "refresh" : "plus"} size={15} />}
          {isCreatingSubtitles ? "Creating subtitles…" : subtitleData?.status === "ready" ? "Regenerate subtitles" : "Create subtitles from current voice"}
        </button>
        {subtitleData?.status === "ready" ? (
          <>
            <div className="subtitle-preview-heading"><span className="setting-label">Preview</span>{subtitleRenderState === "rendering" && <span className="subtitle-rendering"><Spinner dark />Updating…</span>}</div>
            <pre aria-label="Subtitle preview" className="subtitle-preview">{subtitlePreview}</pre>
            <div className="subtitle-downloads" aria-label="Download subtitle formats">
              {SUBTITLE_FORMATS.map((format) => <button className={subtitleSettings.format === format.value ? "subtitle-download subtitle-download-active" : "subtitle-download"} key={format.value} onClick={() => onDownloadSubtitle(format.value)} type="button"><Icon name="download" size={14} />{format.value.toUpperCase()}</button>)}
            </div>
          </>
        ) : subtitleData?.status === "error" ? (
          <p aria-live="assertive" className="subtitle-error" role="alert">{subtitleError || subtitleData.message}</p>
        ) : (
          <p className="subtitle-empty">{audioAvailable ? "Create subtitles from the current WAV to preview and download them." : "Create or select a voice to enable subtitle creation."}</p>
        )}
      </div>
    </div>
  );
}
