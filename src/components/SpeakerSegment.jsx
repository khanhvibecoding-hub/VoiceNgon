import { useCallback, useEffect, useRef } from "react";
import { Icon, Spinner, VoiceAvatar } from "../ui.jsx";
import { MAX_SPEECH_CHARACTERS } from "../../shared/speech.js";
import { resizeScriptEditor } from "../speech-utils.js";

export function SpeakerSegment({ active, editorId, generated, index, isPrimary, onChange, onPlay, onRegenerate, onRemove, onSelectVoice, playing, regenerating, segment, textareaRef, voice }) {
  const localTextAreaRef = useRef(null);

  useEffect(() => {
    const element = localTextAreaRef.current;
    if (!element) return undefined;
    const resize = () => resizeScriptEditor(element);
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [segment.text]);

  const setTextAreaRef = useCallback((element) => {
    localTextAreaRef.current = element;
    if (textareaRef) textareaRef.current = element;
    resizeScriptEditor(element);
  }, [textareaRef]);

  return (
    <section className={`speaker-segment ${isPrimary ? "speaker-segment-primary" : ""} ${active ? "speaker-segment-active" : ""}`} data-speaker-segment={segment.id}>
      <div className="speaker-segment-heading">
        <button aria-label={`Select voice for speaker ${index + 1}`} className="voice-chip" onClick={() => onSelectVoice(segment.id)} type="button">
          <VoiceAvatar size="small" voice={voice} />
          <span>{voice?.name ? `${voice.name} - ${voice.descriptor || ""}` : "Choose a voice"}</span>
        </button>
        <div className="speaker-segment-actions">
          <button
            aria-label={`${playing ? "Pause" : "Preview"} segment ${index + 1}`}
            className="speaker-segment-action"
            disabled={!generated?.audioUrl || regenerating}
            onClick={() => onPlay(segment.id, generated)}
            title={generated?.audioUrl ? "Preview only this segment" : "Generate the full speech first"}
            type="button"
          >
            <Icon name={playing ? "pause" : "play"} size={15} />
          </button>
          <button
            aria-label={`Regenerate segment ${index + 1}`}
            className="speaker-segment-action"
            disabled={!generated?.audioUrl || regenerating || !segment.text.trim()}
            onClick={() => onRegenerate(segment, generated)}
            title={generated?.audioUrl ? "Regenerate this segment and rebuild the combined WAV" : "Generate the full speech first"}
            type="button"
          >
            {regenerating ? <Spinner dark /> : <Icon name="refresh" size={15} />}
          </button>
          <button aria-label={`Remove segment ${index + 1}`} className="speaker-remove-button" onClick={() => onRemove(segment.id)} title="Remove this segment" type="button"><Icon name="close" size={16} /></button>
        </div>
      </div>
      <label className="sr-only" htmlFor={editorId}>Text to synthesize for speaker {index + 1}</label>
      <textarea
        autoFocus={isPrimary}
        className="script-editor"
        id={editorId}
        maxLength={MAX_SPEECH_CHARACTERS}
        onChange={(event) => onChange(segment.id, event.target.value, event.currentTarget)}
        placeholder="Type or paste your text here..."
        ref={setTextAreaRef}
        spellCheck="true"
        value={segment.text}
      />
    </section>
  );
}
