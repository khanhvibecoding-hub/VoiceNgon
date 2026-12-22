import { useEffect, useMemo, useRef, useState } from "react";
import { requestJson } from "./api.js";
import { Icon, Spinner } from "./ui.jsx";
import { copyText } from "./clipboard.js";
import { DEFAULT_SUBTITLE_SETTINGS, formatSubtitle, normalizeSubtitleSettings } from "../shared/subtitles.js";
import { MAX_SPEECH_CHARACTERS, DEFAULT_SYNTHESIS_CHUNK_CHARACTERS, DEFAULT_SYNTHESIS_STEPS } from "../shared/speech.js";
import { LANGUAGE_LABELS, PRIMARY_SPEAKER_ID, boundedNumber, normalizeFilterValue, parseSpeakerJson, previewTextForVoice, resizeScriptEditor, serializeSpeakerSegments, speakerArchiveDownloadName } from "./speech-utils.js";
import { SpeakerSegment } from "./components/SpeakerSegment.jsx";
import { GenerationCard } from "./components/GenerationCard.jsx";
import { AudioDock, InspectorHistory, SettingsPanel } from "./components/InspectorPanels.jsx";
import { VoicePicker } from "./components/VoicePicker.jsx";
import { SubtitlesPanel } from "./components/SubtitlesPanel.jsx";

const LEGACY_SAMPLE_TEXT =
  "Bà con nông dân cần đặc biệt chú ý, bởi chỉ một sai lầm nhỏ trong quá trình chăm sóc cây trồng cũng có thể khiến năng suất giảm đáng kể và ảnh hưởng trực tiếp.";

export const DEFAULT_VOICE_ID = "public-vi-XBDAUT8ybuJTTCoOLSUj";

const LEGACY_DEFAULT_VOICE_IDS = new Set(["public-en-UgBBYS2sOqTuMpoF3BR0"]);

export const SPEECH_DRAFT_STORAGE_KEY = "twelvelabs.speech-draft.v1";

const VARIANT_COUNT_OPTIONS = [1, 2, 4];

const DEFAULT_VARIANT_COUNT = 1;

const VARIANT_DEFAULT_REVISION = 2;

const PRONUNCIATION_LIBRARY_REVISION = 1;

export function readSpeechDraft() {
  if (typeof window === "undefined") return {};
  try {
    const rawDraft = window.sessionStorage.getItem(SPEECH_DRAFT_STORAGE_KEY);
    const draft = rawDraft ? JSON.parse(rawDraft) : {};
    if (!draft || typeof draft !== "object" || Array.isArray(draft)) return {};

    const normalized = { ...draft };
    const migratedLegacyText = normalized.text === LEGACY_SAMPLE_TEXT
      || (Array.isArray(normalized.segments) && normalized.segments[0]?.text === LEGACY_SAMPLE_TEXT);
    if (migratedLegacyText) normalized.text = "";
    if (Array.isArray(normalized.segments)) {
      normalized.segments = normalized.segments.map((segment, index) => {
        if (!segment || typeof segment !== "object" || Array.isArray(segment)) return segment;
        const nextSegment = { ...segment };
        if (index === 0 && nextSegment.text === LEGACY_SAMPLE_TEXT) {
          nextSegment.text = "";
        }
        if (index === 0 && LEGACY_DEFAULT_VOICE_IDS.has(nextSegment.voiceId)) {
          nextSegment.voiceId = DEFAULT_VOICE_ID;
        }
        return nextSegment;
      });
    }

    const migratedLegacyVoice = LEGACY_DEFAULT_VOICE_IDS.has(normalized.voiceId);
    if (migratedLegacyVoice) normalized.voiceId = DEFAULT_VOICE_ID;
    if (migratedLegacyText || migratedLegacyVoice) {
      normalized.voiceId = DEFAULT_VOICE_ID;
      normalized.language = "vi";
      normalized.languageFilterManual = false;
      normalized.voiceFilters = {
        ...(normalized.voiceFilters && typeof normalized.voiceFilters === "object" && !Array.isArray(normalized.voiceFilters) ? normalized.voiceFilters : {}),
        language: "vi",
      };
    }
    return normalized;
  } catch {
    return {};
  }
}

export default function ElevenWorkspace({ health, history, onHistoryAdded, onHistoryReplaced, onOpenHistory, onOpenPronunciations, onSelectVoice, onViewVoiceHistory, pronunciationLibraries = [], selectedVoice, voices }) {
  const [speechDraft] = useState(readSpeechDraft);
  const draftFilters = speechDraft.voiceFilters && typeof speechDraft.voiceFilters === "object" && !Array.isArray(speechDraft.voiceFilters)
    ? speechDraft.voiceFilters
    : {};
  const draftRestored = Object.keys(speechDraft).length > 0;
  const draftSegments = Array.isArray(speechDraft.segments)
    ? speechDraft.segments.filter((segment) => segment && typeof segment === "object")
    : [];
  const draftPrimarySegment = draftSegments[0];
  const [text, setText] = useState(() => typeof draftPrimarySegment?.text === "string"
    ? draftPrimarySegment.text
    : typeof speechDraft.text === "string" ? speechDraft.text : "");
  const [speakerSegments, setSpeakerSegments] = useState(() => draftSegments.slice(1).map((segment, index) => ({
    id: `speaker-${index + 2}`,
    text: typeof segment.text === "string" ? segment.text : "",
    voiceId: typeof segment.voiceId === "string" ? segment.voiceId : "",
  })));
  const [speed, setSpeed] = useState(() => boundedNumber(speechDraft.speed, 0.5, 1.5, 1));
  const [steps, setSteps] = useState(() => boundedNumber(speechDraft.steps, 8, 64, DEFAULT_SYNTHESIS_STEPS));
  const [normalizeText, setNormalizeText] = useState(() => typeof speechDraft.normalizeText === "boolean" ? speechDraft.normalizeText : true);
  const [pronunciationLibraryId, setPronunciationLibraryId] = useState(() => (
    speechDraft.pronunciationLibraryRevision === PRONUNCIATION_LIBRARY_REVISION
      ? String(speechDraft.pronunciationLibraryId || "")
      : "__auto__"
  ));
  const [variantCount, setVariantCount] = useState(() => {
    if (speechDraft.variantDefaultRevision !== VARIANT_DEFAULT_REVISION) return DEFAULT_VARIANT_COUNT;
    const restored = Number(speechDraft.variantCount);
    return VARIANT_COUNT_OPTIONS.includes(restored) ? restored : DEFAULT_VARIANT_COUNT;
  });
  const [speakerInputMode, setSpeakerInputMode] = useState(() => speechDraft.speakerInputMode === "json" ? "json" : "text");
  const [speakerJsonText, setSpeakerJsonText] = useState(() => (
    typeof speechDraft.speakerJsonText === "string"
      ? speechDraft.speakerJsonText
      : draftSegments.length ? serializeSpeakerSegments(draftSegments) : ""
  ));
  const [inspectorMode, setInspectorMode] = useState(() => ["settings", "voices", "history", "subtitles"].includes(speechDraft.inspectorMode) ? speechDraft.inspectorMode : "settings");
  const [voiceQuery, setVoiceQuery] = useState(() => typeof speechDraft.voiceQuery === "string" ? speechDraft.voiceQuery : "");
  const [voiceTab, setVoiceTab] = useState(() => speechDraft.voiceTab === "mine" ? "mine" : "explore");
  const [voiceFilters, setVoiceFilters] = useState(() => ({
    language: typeof draftFilters.language === "string" ? draftFilters.language : "vi",
    accent: typeof draftFilters.accent === "string" ? draftFilters.accent : "",
    category: typeof draftFilters.category === "string" ? draftFilters.category : "",
    gender: typeof draftFilters.gender === "string" ? draftFilters.gender : "",
    age: typeof draftFilters.age === "string" ? draftFilters.age : "",
  }));
  const [languageFilterManual, setLanguageFilterManual] = useState(() => Boolean(speechDraft.languageFilterManual));
  const [openVoiceFilter, setOpenVoiceFilter] = useState(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [previewingVoiceId, setPreviewingVoiceId] = useState(null);
  const [generationBatch, setGenerationBatch] = useState([]);
  const [activeAudio, setActiveAudio] = useState(null);
  const [regeneratingSegmentId, setRegeneratingSegmentId] = useState(null);
  const [segmentPlayingId, setSegmentPlayingId] = useState(null);
  const [subtitleEnabled, setSubtitleEnabled] = useState(() => Boolean(speechDraft.subtitleEnabled));
  const [subtitleSettings, setSubtitleSettings] = useState(() => normalizeSubtitleSettings(speechDraft.subtitleSettings));
  const [subtitleOverride, setSubtitleOverride] = useState(null);
  const [subtitleRenderState, setSubtitleRenderState] = useState("idle");
  const [subtitleRenderError, setSubtitleRenderError] = useState("");
  const [isCreatingSubtitles, setIsCreatingSubtitles] = useState(false);
  const [playingId, setPlayingId] = useState(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [notice, setNotice] = useState("");
  const [noticeAutoHide, setNoticeAutoHide] = useState(true);
  const audioRef = useRef(null);
  const generationAbortRef = useRef(null);
  const [pinnedSeeds, setPinnedSeeds] = useState({});
  const [generationProgress, setGenerationProgress] = useState(null);
  const segmentAudioRef = useRef(null);
  const textAreaRef = useRef(null);
  const speakerIdRef = useRef(draftSegments.length + 1);
  const [activeSegmentId, setActiveSegmentId] = useState(PRIMARY_SPEAKER_ID);
  const activeVoiceId = speakerSegments.find((segment) => segment.id === activeSegmentId)?.voiceId;
  const language = (activeSegmentId === PRIMARY_SPEAKER_ID ? selectedVoice : voices.find((voice) => voice.id === activeVoiceId))?.languageCode || "";
  const restoreVoiceFilterRef = useRef(draftRestored);
  const subtitleRenderRequestRef = useRef(0);

  useEffect(() => {
    const matchingLibraries = pronunciationLibraries.filter((library) => library.language === language);
    setPronunciationLibraryId((current) => {
      if (!pronunciationLibraries.length && current) return current;
      if (current !== "__auto__" && (!current || matchingLibraries.some((library) => library.id === current))) return current;
      if (current === "__auto__" && !matchingLibraries.length && !pronunciationLibraries.length) return current;
      return matchingLibraries[0]?.id || "";
    });
  }, [language, pronunciationLibraries]);

  useEffect(() => {
    if (restoreVoiceFilterRef.current) {
      restoreVoiceFilterRef.current = false;
      return;
    }
    if (!languageFilterManual && selectedVoice?.languageCode) {
      setVoiceFilters((current) => ({ ...current, language: selectedVoice.languageCode }));
    }
  }, [languageFilterManual, selectedVoice]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(SPEECH_DRAFT_STORAGE_KEY, JSON.stringify({
        version: 1,
        text,
        segments: [
          { text, voiceId: selectedVoice?.id || speechDraft.voiceId || "" },
          ...speakerSegments.map(({ text: segmentText, voiceId }) => ({ text: segmentText, voiceId })),
        ],
        speed,
        steps,
        language,
        normalizeText,
        pronunciationLibraryId: pronunciationLibraryId === "__auto__" ? "" : pronunciationLibraryId,
        pronunciationLibraryRevision: PRONUNCIATION_LIBRARY_REVISION,
        variantCount,
        variantDefaultRevision: VARIANT_DEFAULT_REVISION,
        speakerInputMode,
        speakerJsonText,
        subtitleEnabled,
        subtitleSettings,
        voiceId: selectedVoice?.id || speechDraft.voiceId || "",
        inspectorMode,
        voiceQuery,
        voiceTab,
        voiceFilters,
        languageFilterManual,
      }));
    } catch {
      // The editor remains usable when session storage is unavailable.
    }
  }, [inspectorMode, language, languageFilterManual, normalizeText, pronunciationLibraryId, selectedVoice, speakerInputMode, speakerJsonText, speakerSegments, speechDraft.voiceId, speed, steps, subtitleEnabled, subtitleSettings, text, variantCount, voiceFilters, voiceQuery, voiceTab]);

  useEffect(() => {
    if (!notice || !noticeAutoHide) return undefined;
    const timeoutId = window.setTimeout(() => {
      setNotice("");
    }, 5000);
    return () => window.clearTimeout(timeoutId);
  }, [notice, noticeAutoHide]);

  const voiceFilterOptions = useMemo(() => {
    const sortOptions = (options) => options.sort((first, second) => first.label.localeCompare(second.label, "en"));
    const uniqueOptions = (values, getLabel = (value) => value) => {
      const options = new Map();
      values.forEach((value) => {
        const normalized = String(value || "").trim();
        if (!normalized) return;
        const key = normalizeFilterValue(normalized);
        if (!options.has(key)) options.set(key, { value: normalized, label: getLabel(normalized) });
      });
      return sortOptions([...options.values()]);
    };

    return {
      language: uniqueOptions(voices.map((voice) => voice.languageCode || voice.language), (value) => LANGUAGE_LABELS[value] || value),
      accent: uniqueOptions(voices.map((voice) => voice.accent)),
      category: uniqueOptions(voices.map((voice) => voice.category), (value) => value.replace(/[_-]+/gu, " ")),
      gender: uniqueOptions(voices.map((voice) => voice.gender)),
      age: uniqueOptions(voices.map((voice) => voice.age), (value) => value.replace(/[_-]+/gu, " ")),
    };
  }, [voices]);

  const visibleVoices = useMemo(() => {
    const query = voiceQuery.trim().toLocaleLowerCase("vi-VN");
    return voices.filter((voice) => {
      if (voiceTab === "mine" && !voice.favorite) return false;
      if (voiceFilters.language && normalizeFilterValue(voice.languageCode || voice.language) !== normalizeFilterValue(voiceFilters.language)) return false;
      if (voiceFilters.accent && normalizeFilterValue(voice.accent) !== normalizeFilterValue(voiceFilters.accent)) return false;
      if (voiceFilters.category && normalizeFilterValue(voice.category) !== normalizeFilterValue(voiceFilters.category)) return false;
      if (voiceFilters.gender && normalizeFilterValue(voice.gender) !== normalizeFilterValue(voiceFilters.gender)) return false;
      if (voiceFilters.age && normalizeFilterValue(voice.age) !== normalizeFilterValue(voiceFilters.age)) return false;
      if (!query) return true;
      return [voice.name, voice.descriptor, voice.description, voice.accent, voice.language, voice.gender, voice.age, voice.category]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase("vi-VN")
        .includes(query);
    });
  }, [voiceFilters, voiceQuery, voiceTab, voices]);

  const latestHistoryBatch = useMemo(() => {
    const batches = new Map();
    for (const item of history) {
      if (!item?.batchId || !item.audioUrl) continue;
      if (!batches.has(item.batchId)) batches.set(item.batchId, []);
      batches.get(item.batchId).push(item);
    }
    for (const items of batches.values()) {
      const ordered = items
        .filter((item, index, list) => list.findIndex((candidate) => candidate.variantIndex === item.variantIndex) === index)
        .sort((first, second) => (first.variantIndex || 0) - (second.variantIndex || 0));
      if (ordered.length) return ordered.slice(0, 4);
    }
    return [];
  }, [history]);

  const generationItems = generationBatch.length ? generationBatch : latestHistoryBatch;
  const primarySegment = {
    id: PRIMARY_SPEAKER_ID,
    text,
    voiceId: selectedVoice?.id || speechDraft.voiceId || "",
  };
  const allSpeakerSegments = [primarySegment, ...speakerSegments];
  const totalTextLength = allSpeakerSegments.reduce((total, segment) => total + segment.text.length, 0);
  const synthesisChunkLimit = Number(health.speech?.maxCharactersPerChunk) || DEFAULT_SYNTHESIS_CHUNK_CHARACTERS;
  const combinedText = allSpeakerSegments.map((segment) => segment.text.trim()).filter(Boolean).join("\n\n");
  const synthesisSegments = allSpeakerSegments
    .filter((segment) => segment.text.trim())
    .map(({ id, text: segmentText, voiceId }) => ({ id, text: segmentText.trim(), voiceId }));
  const parsedJsonSegmentsForCount = useMemo(() => {
    if (speakerInputMode !== "json" || !speakerJsonText.trim()) return [];
    try {
      return parseSpeakerJson(speakerJsonText, voices);
    } catch {
      return [];
    }
  }, [speakerInputMode, speakerJsonText, voices]);
  const inputTextLength = speakerInputMode === "json"
    ? parsedJsonSegmentsForCount.reduce((total, segment) => total + segment.text.length, 0)
    : totalTextLength;
  const inputReady = speakerInputMode === "json"
    ? Boolean(speakerJsonText.trim())
    : Boolean(selectedVoice && synthesisSegments.length);
  const activeSegment = allSpeakerSegments.find((segment) => segment.id === activeSegmentId) || primarySegment;
  const activeSegmentVoice = activeSegment.id === PRIMARY_SPEAKER_ID
    ? selectedVoice
    : voices.find((voice) => voice.id === activeSegment.voiceId) || selectedVoice;

  const matchingHistory = history.find((item) => item.voiceId === selectedVoice?.id && item.text === combinedText);
  const dockAudio = activeAudio || generationItems[0] || matchingHistory || history[0] || null;
  const generatedSpeakerFor = (segment, index) => {
    const generatedSpeakers = Array.isArray(dockAudio?.speakers) ? dockAudio.speakers : [];
    return generatedSpeakers.find((speaker) => speaker.id === segment.id)
      || (generatedSpeakers.length === allSpeakerSegments.length ? generatedSpeakers[index] : null);
  };
  const activeSubtitle = subtitleOverride && subtitleOverride.audioId === dockAudio?.id
    ? subtitleOverride.data
    : dockAudio?.subtitles || null;
  const subtitlePreview = activeSubtitle?.status === "ready"
    ? formatSubtitle(activeSubtitle.cues, subtitleSettings, subtitleSettings.format)
    : "";

  useEffect(() => {
    setSubtitleOverride((current) => current && current.audioId !== dockAudio?.id ? null : current);
    setSubtitleRenderState("idle");
    setSubtitleRenderError("");
  }, [dockAudio?.id]);

  const showNotice = (message, { autoHide = true } = {}) => {
    setNotice(message);
    setNoticeAutoHide(autoHide);
  };

  const dismissNotice = () => {
    setNotice("");
  };

  const loadSpeakerSegments = (segments) => {
    const [primary, ...remaining] = segments;
    const primaryVoice = voices.find((voice) => voice.id === primary.voiceId);
    if (!primaryVoice) {
      throw new Error("Voice Library chưa sẵn sàng để nhận voiceId đầu tiên.");
    }
    onSelectVoice(primaryVoice);
    setText(primary.text);
    setSpeakerSegments(remaining.map((segment, index) => ({
      id: `speaker-${index + 2}`,
      text: segment.text,
      voiceId: segment.voiceId,
    })));
    speakerIdRef.current = segments.length + 1;
    setActiveSegmentId(PRIMARY_SPEAKER_ID);
  };

  const handleInputModeChange = (nextMode) => {
    if (nextMode === speakerInputMode) return;
    if (nextMode === "json") {
      setSpeakerJsonText(serializeSpeakerSegments(allSpeakerSegments));
      setSpeakerInputMode("json");
      return;
    }
    try {
      const parsedSegments = parseSpeakerJson(speakerJsonText, voices);
      loadSpeakerSegments(parsedSegments);
      setSpeakerInputMode("text");
      showNotice("");
    } catch (error) {
      showNotice(error.message, { autoHide: false });
    }
  };

  const handleSubtitleSettings = async (patch) => {
    const nextSettings = normalizeSubtitleSettings({ ...subtitleSettings, ...patch });
    setSubtitleSettings(nextSettings);
    if (patch.format || !activeSubtitle?.wordTimings?.length || !dockAudio?.text) return;

    const requestId = subtitleRenderRequestRef.current + 1;
    subtitleRenderRequestRef.current = requestId;
    setSubtitleRenderState("rendering");
    setSubtitleRenderError("");
    try {
      const payload = await requestJson("/api/subtitles/render", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: dockAudio.text,
          wordTimings: activeSubtitle.wordTimings,
          language: activeSubtitle.language || dockAudio.language,
          provider: activeSubtitle.provider,
          model: activeSubtitle.model,
          settings: nextSettings,
        }),
      });
      if (requestId !== subtitleRenderRequestRef.current) return;
      setSubtitleOverride({ audioId: dockAudio.id, data: payload.subtitles });
      setSubtitleRenderState("idle");
    } catch (error) {
      if (requestId !== subtitleRenderRequestRef.current) return;
      setSubtitleRenderState("error");
      setSubtitleRenderError(error.message);
    }
  };

  const handleCreateSubtitles = async () => {
    if (!dockAudio?.id || !dockAudio?.audioUrl || isCreatingSubtitles) {
      if (!dockAudio?.audioUrl) showNotice("Create or select a voice before creating subtitles.", { autoHide: false });
      return;
    }

    const previousId = dockAudio.id;
    setIsCreatingSubtitles(true);
    setSubtitleRenderState("rendering");
    setSubtitleRenderError("");
    showNotice("");
    try {
      const payload = await requestJson(`/api/history/${encodeURIComponent(previousId)}/subtitles`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ settings: subtitleSettings }),
      });
      const record = payload.record;
      if (!record?.subtitles) throw new Error("VoiceNgon did not return subtitle data.");
      setGenerationBatch((current) => current.map((item) => item.id === previousId ? record : item));
      setActiveAudio(record);
      setSubtitleOverride(null);
      setCurrentTime((current) => Math.min(current, record.duration || current));
      onHistoryReplaced?.(previousId, record);
      if (record.subtitles.status === "ready") {
        setSubtitleRenderState("idle");
        showNotice(`Created ${record.subtitles.cues?.length || 0} subtitle cues from the existing WAV.`);
      } else {
        const message = record.subtitles.message || "Whisper could not create subtitles.";
        setSubtitleRenderState("error");
        setSubtitleRenderError(message);
        showNotice(message, { autoHide: false });
      }
    } catch (error) {
      setSubtitleRenderState("error");
      setSubtitleRenderError(error.message);
      showNotice(error.message, { autoHide: false });
    } finally {
      setIsCreatingSubtitles(false);
    }
  };

  const handleDownloadSubtitle = (format) => {
    if (!activeSubtitle?.cues?.length || !dockAudio) return;
    const settings = normalizeSubtitleSettings({ ...subtitleSettings, format });
    const content = formatSubtitle(activeSubtitle.cues, settings, format);
    const blob = new Blob([content], { type: format === "json" ? "application/json;charset=utf-8" : "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const baseName = String(dockAudio.title || "voicengon-subtitles")
      .replace(/[^a-z0-9]+/giu, "-")
      .replace(/^-+|-+$/gu, "")
      .slice(0, 64) || "voicengon-subtitles";
    const link = document.createElement("a");
    link.href = url;
    link.download = `${baseName}.${format}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const handleGenerate = async () => {
    let generationSegments = synthesisSegments;
    if (speakerInputMode === "json") {
      try {
        generationSegments = parseSpeakerJson(speakerJsonText, voices);
        loadSpeakerSegments(generationSegments);
      } catch (error) {
        showNotice(error.message, { autoHide: false });
        return;
      }
    }

    const primaryVoice = speakerInputMode === "json"
      ? voices.find((voice) => voice.id === generationSegments[0]?.voiceId)
      : selectedVoice;
    if (!primaryVoice || !generationSegments.length) {
      showNotice("The voice library is still loading. Try again in a moment.", { autoHide: false });
      return;
    }
    const generationTextLength = generationSegments.reduce((total, segment) => total + segment.text.length, 0);
    if (generationTextLength > MAX_SPEECH_CHARACTERS) {
      showNotice(`Keep the combined script under ${MAX_SPEECH_CHARACTERS.toLocaleString("en-US")} characters.`, { autoHide: false });
      return;
    }
    if (generationSegments.some((segment) => !segment.voiceId)) {
      showNotice("Choose a voice for every speaker before generating.", { autoHide: false });
      return;
    }
    showNotice("");
    setIsGenerating(true);
    const controller = new AbortController();
    generationAbortRef.current = controller;
    const progressId = crypto.randomUUID();
    setGenerationProgress({ done: 0, total: 0 });
    const progressTimer = window.setInterval(async () => {
      try {
        const progress = await requestJson(`/api/synthesize/progress/${progressId}`);
        if (progress.total) setGenerationProgress({ done: progress.done, total: progress.total });
      } catch {
        // Tiến độ chỉ mang tính tham khảo.
      }
    }, 800);
    try {
      audioRef.current?.pause();
      setPlayingId(null);
      const payload = await requestJson("/api/synthesize/variants", {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          progressId,
          segments: generationSegments,
          speed,
          steps,
          normalizeText,
          pronunciationLibraryId: pronunciationLibraryId && pronunciationLibraryId !== "__auto__" ? pronunciationLibraryId : null,
          variantCount,
          subtitles: { enabled: subtitleEnabled, ...subtitleSettings },
        }),
      });
      if (!Array.isArray(payload.generations) || !payload.generations.length) {
        throw new Error("VoiceNgon did not return a generated audio file.");
      }
      setGenerationBatch(payload.generations);
      setActiveAudio(payload.generations[0]);
      setSubtitleOverride(null);
      setSubtitleRenderState("idle");
      setSubtitleRenderError("");
      setCurrentTime(0);
      setDuration(payload.generations[0].duration || 0);
      payload.generations.forEach(onHistoryAdded);
      const totalSeconds = payload.generations.reduce((sum, item) => sum + (item.duration || 0), 0);
      const appliedRules = payload.generations[0].pronunciationMatches || [];
      const pronunciationNotice = appliedRules.length
        ? ` · Applied ${appliedRules.length} pronunciation rule${appliedRules.length === 1 ? "" : "s"}`
        : "";
      const generationNotice = generationSegments.length > 1
        ? `Created ${payload.generations.length} combined WAV generation${payload.generations.length === 1 ? "" : "s"} with ${generationSegments.length} speakers`
        : `Created ${payload.generations.length} distinct WAV generation${payload.generations.length === 1 ? "" : "s"}`;
      const subtitleGenerations = payload.generations.filter((item) => item.subtitles?.status === "ready").length;
      const subtitleNotice = subtitleEnabled
        ? subtitleGenerations
          ? ` · ${subtitleGenerations} subtitle set${subtitleGenerations === 1 ? "" : "s"} ready`
          : " · Audio ready, but Whisper could not create subtitles"
        : "";
      const chunkCount = Math.max(...payload.generations.map((item) => Number(item.chunkCount || 1)), 1);
      const chunkingNotice = chunkCount > 1
        ? ` · Automatically split into ${chunkCount} parts with natural pauses`
        : "";
      showNotice(`${generationNotice} · ${totalSeconds.toFixed(1)} seconds total.${pronunciationNotice}${chunkingNotice}${subtitleNotice}`);
    } catch (error) {
      if (error.name === "AbortError") showNotice("Generation cancelled.");
      else showNotice(error.message, { autoHide: false });
    } finally {
      window.clearInterval(progressTimer);
      generationAbortRef.current = null;
      setGenerationProgress(null);
      setIsGenerating(false);
    }
  };

  const handleCancelGeneration = () => generationAbortRef.current?.abort();

  const handlePinSeed = async (item) => {
    const current = pinnedSeeds[item.voiceId] ?? voices.find((voice) => voice.id === item.voiceId)?.preferredSeed;
    const nextSeed = current === item.seed ? null : item.seed;
    try {
      await requestJson(`/api/voices/${encodeURIComponent(item.voiceId)}/preferred-seed`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seed: nextSeed }),
      });
      setPinnedSeeds((previous) => ({ ...previous, [item.voiceId]: nextSeed }));
      showNotice(nextSeed ? "Seed pinned for this voice." : "Seed unpinned.");
    } catch (error) {
      showNotice(error.message, { autoHide: false });
    }
  };

  // Phím tắt: Ctrl/Cmd+Enter để tạo giọng, Space để phát/dừng khi không đang nhập liệu.
  const shortcutRef = useRef({});
  shortcutRef.current = {
    canGenerate: !(isGenerating || !inputReady || inputTextLength > MAX_SPEECH_CHARACTERS),
    generate: handleGenerate,
    play: dockAudio ? () => handlePlayback(dockAudio) : null,
  };
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        if (shortcutRef.current.canGenerate) {
          event.preventDefault();
          shortcutRef.current.generate();
        }
        return;
      }
      if (event.key === " " && !event.ctrlKey && !event.metaKey && !event.altKey && shortcutRef.current.play) {
        const target = event.target;
        if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/u.test(target.tagName))) return;
        event.preventDefault();
        shortcutRef.current.play();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const assignVoiceToActiveSegment = (voice) => {
    if (!voice) return;
    if (activeSegmentId === PRIMARY_SPEAKER_ID) {
      onSelectVoice(voice);
      return;
    }
    setSpeakerSegments((current) => current.map((segment) => segment.id === activeSegmentId
      ? { ...segment, voiceId: voice.id }
      : segment));
  };

  const handlePreview = async (voice) => {
    const cachedPreviewUrl = String(voice?.previewUrl || "").trim();
    if (cachedPreviewUrl) {
      showNotice("");
      setPreviewingVoiceId(voice.id);
      const record = {
        id: `preview-${voice.id}`,
        title: `${voice.name} preview`,
        text: previewTextForVoice(voice),
        voiceId: voice.id,
        voiceName: voice.name,
        language: voice.languageCode || "auto",
        duration: Number(voice.previewDurationSeconds || 0),
        audioUrl: cachedPreviewUrl,
        provider: "local-preview",
      };
      try {
        setActiveAudio(record);
        setCurrentTime(0);
        setDuration(record.duration);
        const played = await handlePlayback(record);
        assignVoiceToActiveSegment(voice);
        if (played) showNotice(`Playing the saved preview for ${voice.name}.`);
      } catch (error) {
        showNotice(`Could not play the preview for ${voice.name}: ${error.message}`, { autoHide: false });
      } finally {
        setPreviewingVoiceId(null);
      }
      return;
    }

    assignVoiceToActiveSegment(voice);
    const previewText = previewTextForVoice(voice);
    if (!previewText) {
      showNotice("This voice has no transcript for a preview.", { autoHide: false });
      return;
    }
    showNotice("");
    setPreviewingVoiceId(voice.id);
    try {
      const record = await requestJson("/api/synthesize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: previewText,
          voiceId: voice.id,
          language: voice.languageCode,
          speed: 1,
          steps: 16,
          normalizeText: false,
        }),
      });
      onHistoryAdded(record);
      setActiveAudio(record);
      setCurrentTime(0);
      setDuration(record.duration || 0);
      await handlePlayback(record);
      showNotice(`Playing the preview for ${voice.name}.`);
    } catch (error) {
      showNotice(`Could not play the preview for ${voice.name}: ${error.message}`, { autoHide: false });
    } finally {
      setPreviewingVoiceId(null);
    }
  };

  const handleCopyVoiceId = async (voice) => {
    try {
      await copyText(voice.id);
      showNotice(`Voice ID copied: ${voice.id}`);
    } catch {
      showNotice("Could not copy the voice ID. Try again in this browser.", { autoHide: false });
    }
  };

  const handleVoiceFilterChange = (key, value) => {
    if (key === "language") setLanguageFilterManual(true);
    setVoiceFilters((current) => ({ ...current, [key]: value }));
    setOpenVoiceFilter(null);
  };

  const handleClearVoiceFilters = () => {
    setVoiceFilters({ language: "", accent: "", category: "", gender: "", age: "" });
    setLanguageFilterManual(true);
    setVoiceQuery("");
    setOpenVoiceFilter(null);
  };

  const handleReset = () => {
    setSpeed(1);
    setSteps(DEFAULT_SYNTHESIS_STEPS);
    setNormalizeText(true);
    setPronunciationLibraryId(pronunciationLibraries.find((library) => library.language === (selectedVoice?.languageCode || "vi"))?.id || "");
    setVariantCount(DEFAULT_VARIANT_COUNT);
    setSubtitleEnabled(false);
    setSubtitleSettings(normalizeSubtitleSettings(DEFAULT_SUBTITLE_SETTINGS));
    setSubtitleOverride(null);
    setSubtitleRenderState("idle");
    setSubtitleRenderError("");
    showNotice("Settings reset to defaults.");
  };

  const handleSelectSegmentVoice = (segmentId) => {
    setActiveSegmentId(segmentId);
    setInspectorMode("voices");
  };

  const handleSegmentTextChange = (segmentId, nextText, element) => {
    resizeScriptEditor(element);
    setActiveSegmentId(segmentId);
    if (segmentId === PRIMARY_SPEAKER_ID) {
      setText(nextText);
      return;
    }
    setSpeakerSegments((current) => current.map((segment) => segment.id === segmentId
      ? { ...segment, text: nextText }
      : segment));
  };

  const handleRemoveSpeaker = (segmentId) => {
    if (segmentId === PRIMARY_SPEAKER_ID) {
      const [nextPrimary, ...remaining] = speakerSegments;
      if (nextPrimary) {
        setText(nextPrimary.text);
        const nextVoice = voices.find((voice) => voice.id === nextPrimary.voiceId);
        if (nextVoice) onSelectVoice(nextVoice);
        setSpeakerSegments(remaining);
      } else {
        setText("");
      }
      setActiveSegmentId(PRIMARY_SPEAKER_ID);
      return;
    }
    setSpeakerSegments((current) => current.filter((segment) => segment.id !== segmentId));
    if (activeSegmentId === segmentId) {
      setActiveSegmentId(PRIMARY_SPEAKER_ID);
      setInspectorMode("settings");
    }
  };

  const handleAddSpeaker = () => {
    const id = `speaker-${speakerIdRef.current}`;
    speakerIdRef.current += 1;
    setSpeakerSegments((current) => [...current, {
      id,
      text: "",
      voiceId: selectedVoice?.id || "",
    }]);
    setActiveSegmentId(id);
    setInspectorMode("voices");
    window.requestAnimationFrame(() => document.querySelector(`[data-speaker-segment="${id}"]`)?.scrollIntoView({ block: "nearest" }));
  };

  const handleSegmentPlayback = async (segmentId, generatedSegment) => {
    const audio = segmentAudioRef.current;
    if (!audio || !generatedSegment?.audioUrl) {
      showNotice("Create the full speech once before previewing this segment.");
      return;
    }
    try {
      if (segmentPlayingId === segmentId && !audio.paused) {
        audio.pause();
        setSegmentPlayingId(null);
        return;
      }
      audio.pause();
      audio.src = generatedSegment.audioUrl;
      audio.currentTime = 0;
      await audio.play();
      setSegmentPlayingId(segmentId);
    } catch {
      setSegmentPlayingId(null);
      showNotice("The segment preview could not be played.", { autoHide: false });
    }
  };

  const handleRegenerateSegment = async (segment, generatedSegment) => {
    if (!dockAudio?.id || !generatedSegment?.audioUrl) {
      showNotice("Create the full multi-segment speech once before regenerating one segment.", { autoHide: false });
      return;
    }
    const voiceId = segment.id === PRIMARY_SPEAKER_ID ? selectedVoice?.id : segment.voiceId;
    if (!segment.text.trim() || !voiceId) {
      showNotice("This segment needs text and a selected voice.", { autoHide: false });
      return;
    }

    const previousId = dockAudio.id;
    setRegeneratingSegmentId(segment.id);
    showNotice("");
    segmentAudioRef.current?.pause();
    audioRef.current?.pause();
    setSegmentPlayingId(null);
    setPlayingId(null);
    try {
      const payload = await requestJson(`/api/synthesize/${encodeURIComponent(previousId)}/segments/regenerate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          segmentId: generatedSegment.id || segment.id,
          text: segment.text.trim(),
          voiceId,
          speed,
          steps,
          normalizeText,
          pronunciationLibraryId: pronunciationLibraryId && pronunciationLibraryId !== "__auto__" ? pronunciationLibraryId : null,
          subtitles: { enabled: subtitleEnabled, ...subtitleSettings },
        }),
      });
      const record = payload.record;
      if (!record?.audioUrl) throw new Error("VoiceNgon did not return the updated combined audio.");
      const currentItems = generationBatch.length ? generationBatch : generationItems;
      setGenerationBatch(currentItems.map((item) => item.id === previousId ? record : item));
      setActiveAudio(record);
      setSubtitleOverride(null);
      setCurrentTime(0);
      setDuration(record.duration || 0);
      onHistoryReplaced?.(previousId, record);
      showNotice(`Segment ${Number(payload.segmentIndex) + 1} regenerated and the combined WAV was updated.`);
    } catch (error) {
      showNotice(error.message, { autoHide: false });
    } finally {
      setRegeneratingSegmentId(null);
    }
  };

  const handlePlayback = async (item) => {
    const audio = audioRef.current;
    if (!audio || !item?.audioUrl) return false;
    const playAudio = async () => {
      try {
        await audio.play();
      } catch (error) {
        audio.muted = true;
        try {
          await audio.play();
          audio.muted = false;
        } catch {
          audio.muted = false;
          throw error;
        }
      }
    };
    try {
      if (activeAudio?.id !== item.id) {
        setActiveAudio(item);
        audio.src = item.audioUrl;
        setCurrentTime(0);
        setDuration(item.duration || 0);
        await playAudio();
        setPlayingId(item.id);
        return true;
      }
      if (audio.paused) {
        await playAudio();
        setPlayingId(item.id);
      } else {
        audio.pause();
        setPlayingId(null);
      }
      return true;
    } catch {
      setPlayingId(null);
      showNotice("The audio preview could not be played in this browser.", { autoHide: false });
      return false;
    }
  };

  return (
    <div className={"speech-layout eleven-speech-layout " + (dockAudio ? "speech-layout-has-audio" : "")}>
      <section className="editor-pane" aria-label="Text to speech editor">
        <div className="editor-scroll-area">
          <div className={`editor-content editor-content-${speakerInputMode}`}>
            <div className="speaker-input-toolbar">
              <div className="speaker-input-copy">
                <strong>Speaker input</strong>
                {speakerInputMode === "text" && <span>Write each speaker segment and choose its voice.</span>}
              </div>
              <div className="speaker-input-tabs" aria-label="Speaker input mode" role="tablist">
                <button
                  aria-selected={speakerInputMode === "text"}
                  className={speakerInputMode === "text" ? "speaker-input-tab speaker-input-tab-active" : "speaker-input-tab"}
                  onClick={() => handleInputModeChange("text")}
                  role="tab"
                  type="button"
                >Text</button>
                <button
                  aria-selected={speakerInputMode === "json"}
                  className={speakerInputMode === "json" ? "speaker-input-tab speaker-input-tab-active" : "speaker-input-tab"}
                  onClick={() => handleInputModeChange("json")}
                  role="tab"
                  type="button"
                >JSON</button>
              </div>
            </div>

            {speakerInputMode === "json" ? (
              <section className="speaker-json-panel" aria-label="JSON speaker input">
                <textarea
                  aria-label="Speaker JSON"
                  className="speaker-json-editor"
                  disabled={isGenerating}
                  onChange={(event) => setSpeakerJsonText(event.target.value)}
                  placeholder={'[\n  { "voiceId": "public-vi-...", "text": "Speaker one..." },\n  { "voiceId": "public-vi-...", "text": "Speaker two..." }\n]'}
                  spellCheck="false"
                  value={speakerJsonText}
                />
              </section>
            ) : (
              <>
                {allSpeakerSegments.map((segment, index) => {
                  const generatedSegment = generatedSpeakerFor(segment, index);
                  return (
                    <SpeakerSegment
                      active={segment.id === activeSegmentId}
                      editorId={index === 0 ? "script-editor" : `script-editor-${segment.id}`}
                      generated={generatedSegment}
                      index={index}
                      isPrimary={index === 0}
                      key={segment.id}
                      onChange={handleSegmentTextChange}
                      onPlay={handleSegmentPlayback}
                      onRegenerate={handleRegenerateSegment}
                      onRemove={handleRemoveSpeaker}
                      onSelectVoice={handleSelectSegmentVoice}
                      playing={segmentPlayingId === segment.id}
                      regenerating={regeneratingSegmentId === segment.id}
                      segment={segment}
                      textareaRef={index === 0 ? textAreaRef : undefined}
                      voice={index === 0 ? selectedVoice : voices.find((voice) => voice.id === segment.voiceId) || selectedVoice}
                    />
                  );
                })}

                <div className="add-speaker-row" aria-label="Speaker controls">
                  <span />
                  <button onClick={handleAddSpeaker} type="button"><Icon name="plus" size={17} />Add speaker</button>
                  <span />
                </div>
              </>
            )}
          </div>

          {generationItems.length > 0 && (
            <div className={`generation-deck ${generationItems.length === 1 ? "generation-deck-single" : ""}`} aria-label="Recent generations">
              {generationItems.map((item, index) => (
                <GenerationCard
                  index={index}
                  item={item}
                  key={item.id}
                  onPin={handlePinSeed}
                  onPlay={handlePlayback}
                  pinned={Boolean(item.seed) && (pinnedSeeds[item.voiceId] ?? voices.find((voice) => voice.id === item.voiceId)?.preferredSeed) === item.seed}
                  playing={playingId === item.id}
                  progress={activeAudio?.id === item.id
                    ? currentTime / Math.max(duration || item.duration || 1, 0.001)
                    : 0}
                />
              ))}
            </div>
          )}
        </div>

        <div className="editor-footer">
          <div className="editor-meta">
            <span className={"engine-badge " + (health.engine?.ready ? "engine-badge-ready" : "")}>
              <span className="status-dot" />
              {health.engine?.ready ? "OmniVoice ready" : "OmniVoice loading"}
            </span>
            <span className="character-count" title={`Each OmniVoice call is limited to ${synthesisChunkLimit.toLocaleString("en-US")} characters; long scripts are split at sentence or paragraph boundaries.`}>
              {inputTextLength.toLocaleString("en-US")} / {MAX_SPEECH_CHARACTERS.toLocaleString("en-US")} chars · chunks ≤ {synthesisChunkLimit.toLocaleString("en-US")}
            </span>
          </div>
          <div className="editor-actions">
            {dockAudio ? (
              <a aria-label="Download generated audio" className="icon-button" download href={dockAudio.audioUrl}><Icon name="download" size={18} /></a>
            ) : (
              <button aria-label="Download audio" className="icon-button" disabled type="button"><Icon name="download" size={18} /></button>
            )}
            {dockAudio?.speakerArchiveUrl && (
              <a
                aria-label="Download separate speaker WAV files as ZIP"
                className="icon-button"
                download={speakerArchiveDownloadName(dockAudio)}
                href={dockAudio.speakerArchiveUrl}
                title="Download separate speaker WAV files (.zip)"
              >
                <Icon name="archive" size={18} />
              </a>
            )}
            <label className="variant-count-control">
              <span>Voices</span>
              <select aria-label="Number of voice versions to generate" disabled={isGenerating} onChange={(event) => setVariantCount(Number(event.target.value))} value={variantCount}>
                {VARIANT_COUNT_OPTIONS.map((count) => <option key={count} value={count}>{count} {count === 1 ? "version" : "versions"}</option>)}
              </select>
            </label>
            <button className="primary-pill generate-button" title="Ctrl/Cmd + Enter" disabled={isGenerating || !inputReady || inputTextLength > MAX_SPEECH_CHARACTERS} onClick={handleGenerate} type="button">
              {isGenerating && <Spinner />}
              {isGenerating ? (generationProgress?.total ? `Generating ${Math.min(generationProgress.done + 1, generationProgress.total)}/${generationProgress.total}...` : "Generating speech...") : generationItems.length ? "Regenerate speech" : "Generate speech"}
            </button>
            {isGenerating && <button className="outline-pill" onClick={handleCancelGeneration} type="button">Cancel</button>}
          </div>
        </div>
        {notice && <div aria-live={noticeAutoHide ? "polite" : undefined} className="inline-notice" role={noticeAutoHide ? undefined : "alert"}><Icon name="info" size={15} /><span>{notice}</span><button aria-label="Dismiss notice" className="notice-dismiss" onClick={dismissNotice} type="button"><Icon name="close" size={14} /></button></div>}
      </section>

      <aside className="inspector">
        {inspectorMode === "voices" && (
          <VoicePicker
            onBack={() => setInspectorMode("settings")}
            onClearFilters={handleClearVoiceFilters}
            onFilterChange={handleVoiceFilterChange}
            onOpenFilter={(key) => setOpenVoiceFilter((current) => current === key ? null : key)}
            onCopyVoiceId={handleCopyVoiceId}
            onPreview={handlePreview}
            onQuery={setVoiceQuery}
            onSelect={(voice) => {
              assignVoiceToActiveSegment(voice);
              setInspectorMode("settings");
            }}
            onTab={setVoiceTab}
            onViewVoiceHistory={onViewVoiceHistory}
            openFilter={openVoiceFilter}
            query={voiceQuery}
            filterOptions={voiceFilterOptions}
            filters={voiceFilters}
            previewingVoiceId={previewingVoiceId}
            selectedVoice={activeSegmentVoice}
            tab={voiceTab}
            voices={visibleVoices}
          />
        )}
        {inspectorMode === "settings" && (
          <SettingsPanel
            language={language}
            normalizeText={normalizeText}
            onNormalize={setNormalizeText}
            onPronunciationLibrary={setPronunciationLibraryId}
            onOpenVoices={() => setInspectorMode("voices")}
            onOpenPronunciations={onOpenPronunciations}
            onReset={handleReset}
            onSpeed={setSpeed}
            onSteps={setSteps}
            onPanelChange={setInspectorMode}
            selectedVoice={activeSegmentVoice}
            pronunciationLibraries={pronunciationLibraries.filter((library) => library.language === language)}
            pronunciationLibraryId={pronunciationLibraryId === "__auto__" ? "" : pronunciationLibraryId}
            speed={speed}
            steps={steps}
          />
        )}
        {inspectorMode === "subtitles" && (
          <SubtitlesPanel
            audioAvailable={Boolean(dockAudio?.id && dockAudio?.audioUrl)}
            isCreatingSubtitles={isCreatingSubtitles}
            onCreateSubtitles={handleCreateSubtitles}
            onDownloadSubtitle={handleDownloadSubtitle}
            onPanelChange={setInspectorMode}
            onSubtitleEnabled={setSubtitleEnabled}
            onSubtitleSettings={handleSubtitleSettings}
            subtitleData={activeSubtitle}
            subtitleEnabled={subtitleEnabled}
            subtitleError={subtitleRenderError}
            subtitlePreview={subtitlePreview}
            subtitleRenderState={subtitleRenderState}
            subtitleSettings={subtitleSettings}
          />
        )}
        {inspectorMode === "history" && (
          <InspectorHistory
            history={history}
            onOpen={onOpenHistory}
            onPanelChange={setInspectorMode}
            onPlay={handlePlayback}
            playingId={playingId}
          />
        )}
      </aside>

      {dockAudio && (
        <AudioDock
          currentTime={currentTime}
          duration={duration || dockAudio.duration || 0}
          item={dockAudio}
          onPlay={() => handlePlayback(dockAudio)}
          onSeek={(nextTime) => {
            if (!audioRef.current) return;
            audioRef.current.currentTime = nextTime;
            setCurrentTime(nextTime);
          }}
          onSkip={(offset) => {
            if (!audioRef.current) return;
            const nextTime = Math.min(Math.max(0, audioRef.current.currentTime + offset), duration || dockAudio.duration || audioRef.current.duration || 0);
            audioRef.current.currentTime = nextTime;
            setCurrentTime(nextTime);
          }}
          playing={playingId === dockAudio.id}
        />
      )}
      <audio
        onEnded={() => setPlayingId(null)}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration || 0)}
        onPause={() => setPlayingId(null)}
        onPlay={() => setPlayingId(dockAudio?.id || null)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        preload="metadata"
        ref={audioRef}
        src={dockAudio?.audioUrl}
      />
      <audio
        onEnded={() => setSegmentPlayingId(null)}
        onPause={() => setSegmentPlayingId(null)}
        preload="metadata"
        ref={segmentAudioRef}
      />
    </div>
  );
}
