import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { voiceAvatarToken } from "../voice-avatar.js";
import { Icon, Spinner, VoiceAvatar } from "../ui.jsx";
import { requestJson } from "../api.js";
import { copyText } from "../clipboard.js";

const VOICE_LANGUAGE_OPTIONS = [
  { value: "vi", label: "Vietnamese" },
  { value: "en", label: "English" },
  { value: "zh", label: "Chinese" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "id", label: "Indonesian" },
  { value: "th", label: "Thai" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
  { value: "es", label: "Spanish" },
  { value: "pt", label: "Portuguese" },
  { value: "it", label: "Italian" },
  { value: "ru", label: "Russian" },
  { value: "ar", label: "Arabic" },
  { value: "hi", label: "Hindi" },
  { value: "tr", label: "Turkish" },
  { value: "uk", label: "Ukrainian" },
  { value: "pl", label: "Polish" },
  { value: "nl", label: "Dutch" },
  { value: "sv", label: "Swedish" },
  { value: "cs", label: "Czech" },
  { value: "da", label: "Danish" },
  { value: "fi", label: "Finnish" },
  { value: "el", label: "Greek" },
  { value: "ro", label: "Romanian" },
  { value: "hu", label: "Hungarian" },
  { value: "no", label: "Norwegian" },
  { value: "sk", label: "Slovak" },
  { value: "bg", label: "Bulgarian" },
  { value: "ta", label: "Tamil" },
  { value: "te", label: "Telugu" },
  { value: "fil", label: "Filipino" },
  { value: "hr", label: "Croatian" },
  { value: "ms", label: "Malay" },
];

const VOICE_GENDER_OPTIONS = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "neutral", label: "Neutral / androgynous" },
];

const VOICE_AGE_OPTIONS = [
  { value: "young", label: "Young adult" },
  { value: "middle_aged", label: "Middle-aged" },
  { value: "old", label: "Older adult" },
];

const VOICE_CATEGORY_OPTIONS = [
  { value: "narration", label: "Narration" },
  { value: "conversation", label: "Conversation" },
  { value: "education", label: "Education" },
  { value: "commercial", label: "Commercial" },
  { value: "podcast", label: "Podcast" },
  { value: "character", label: "Character" },
  { value: "professional", label: "Professional" },
];

const VOICE_USE_CASE_OPTIONS = [
  { value: "conversational", label: "Conversational" },
  { value: "narrative_story", label: "Narration" },
  { value: "characters_animation", label: "Characters" },
  { value: "social_media", label: "Social Media" },
  { value: "informative_educational", label: "Educational" },
  { value: "advertisement", label: "Advertisement" },
  { value: "entertainment_tv", label: "Entertainment" },
];

const VOICE_CATEGORY_ALIASES = {
  advertisement: ["advertisement", "commercial"],
  characters_animation: ["characters_animation", "character"],
  conversational: ["conversational", "conversation", "podcast"],
  entertainment_tv: ["entertainment_tv", "entertainment"],
  informative_educational: ["informative_educational", "education"],
  narrative_story: ["narrative_story", "narration", "voiceover"],
  social_media: ["social_media"],
};

const VOICE_SORT_OPTIONS = [
  { value: "relevance", label: "Relevance" },
  { value: "name-asc", label: "Name A–Z" },
  { value: "name-desc", label: "Name Z–A" },
];

function normalizeVoiceFilterValue(value) {
  return String(value || "").trim().toLocaleLowerCase("vi-VN");
}

function voiceMatchesCategory(voice, category) {
  const aliases = VOICE_CATEGORY_ALIASES[category] || [category];
  return [voice.useCase, voice.category]
    .map(normalizeVoiceFilterValue)
    .some((value) => aliases.includes(value));
}

function voiceCategoryLabel(voice) {
  const value = normalizeVoiceFilterValue(voice?.useCase || voice?.category);
  return VOICE_USE_CASE_OPTIONS.find((option) => option.value === value)?.label
    || VOICE_CATEGORY_OPTIONS.find((option) => option.value === value)?.label
    || String(value || "").replace(/[_-]+/gu, " ");
}

const LIBRARY_ROW_HEIGHT = 76;

const LIBRARY_ROW_HEIGHT_MOBILE = 172;

const LIBRARY_LIST_OVERSCAN = 8;

function initialLibraryRowHeight() {
  if (typeof window === "undefined") return LIBRARY_ROW_HEIGHT;
  return window.matchMedia("(max-width: 720px)").matches ? LIBRARY_ROW_HEIGHT_MOBILE : LIBRARY_ROW_HEIGHT;
}

function VirtualizedVoiceList({ empty, items, renderItem }) {
  const listRef = useRef(null);
  const frameRef = useRef(null);
  const [rowHeight, setRowHeight] = useState(initialLibraryRowHeight);
  const [viewport, setViewport] = useState({ listTop: 0, scrollTop: 0, height: 800 });

  useLayoutEffect(() => {
    const list = listRef.current;
    const scrollContainer = list?.closest(".main-content-library");
    if (!list || !scrollContainer) return undefined;

    const measure = () => {
      frameRef.current = null;
      const firstRow = list.querySelector(".library-row");
      const measuredRowHeight = firstRow?.getBoundingClientRect().height || 0;
      if (measuredRowHeight > 0) {
        setRowHeight((current) => Math.abs(current - measuredRowHeight) > 0.5 ? measuredRowHeight : current);
      }

      const listRect = list.getBoundingClientRect();
      const containerRect = scrollContainer.getBoundingClientRect();
      const nextViewport = {
        listTop: listRect.top - containerRect.top + scrollContainer.scrollTop,
        scrollTop: scrollContainer.scrollTop,
        height: scrollContainer.clientHeight,
      };
      setViewport((current) => (
        current.listTop === nextViewport.listTop
        && current.scrollTop === nextViewport.scrollTop
        && current.height === nextViewport.height
          ? current
          : nextViewport
      ));
    };

    const scheduleMeasure = () => {
      if (frameRef.current !== null) return;
      frameRef.current = window.requestAnimationFrame(measure);
    };

    scheduleMeasure();
    scrollContainer.addEventListener("scroll", scheduleMeasure, { passive: true });
    window.addEventListener("resize", scheduleMeasure);
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(scheduleMeasure);
    resizeObserver?.observe(scrollContainer);

    return () => {
      scrollContainer.removeEventListener("scroll", scheduleMeasure);
      window.removeEventListener("resize", scheduleMeasure);
      resizeObserver?.disconnect();
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [items.length]);

  const safeRowHeight = Math.max(1, rowHeight);
  const relativeScrollTop = Math.max(0, viewport.scrollTop - viewport.listTop);
  const firstVisibleIndex = Math.min(
    Math.floor(relativeScrollTop / safeRowHeight),
    Math.max(0, items.length - 1),
  );
  const firstIndex = Math.max(0, Math.min(items.length, firstVisibleIndex - LIBRARY_LIST_OVERSCAN));
  const lastVisibleIndex = Math.ceil((relativeScrollTop + viewport.height) / safeRowHeight);
  const lastIndex = Math.min(items.length, Math.max(firstIndex, lastVisibleIndex + LIBRARY_LIST_OVERSCAN));
  const visibleItems = items.slice(firstIndex, lastIndex);

  return (
    <div className="library-table library-table-virtualized" ref={listRef} role="list">
      {items.length ? (
        <>
          <div aria-hidden="true" className="library-virtual-spacer" style={{ height: firstIndex * safeRowHeight }} />
          {visibleItems.map((item, index) => renderItem(item, firstIndex + index))}
          <div aria-hidden="true" className="library-virtual-spacer" style={{ height: (items.length - lastIndex) * safeRowHeight }} />
        </>
      ) : empty}
    </div>
  );
}

export function VoicesView({ focusedVoiceId, initialQuery, onVoiceAdded, onVoiceFavoriteChanged, onVoiceUpdated, onVoicesRemoved, onSelectVoice, voices }) {
  const [query, setQuery] = useState(() => initialQuery || new URLSearchParams(window.location.search).get("q") || "");
  const [tab, setTab] = useState(() => new URLSearchParams(window.location.search).get("tab") === "mine" ? "mine" : "all");
  const [filters, setFilters] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return {
      language: params.get("language") || "",
      accent: params.get("accent") || "",
      category: params.get("category") || "",
      gender: params.get("gender") || "",
      age: params.get("age") || "",
    };
  });
  const [sortBy, setSortBy] = useState(() => new URLSearchParams(window.location.search).get("sort") || "relevance");
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const [voiceDialog, setVoiceDialog] = useState(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [favoritePendingId, setFavoritePendingId] = useState(null);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [previewingVoiceId, setPreviewingVoiceId] = useState(null);
  const previewAudioRef = useRef(null);
  const focusedVoice = voices.find((voice) => voice.id === focusedVoiceId);
  const availableLanguages = useMemo(() => {
    const languageCodes = new Set(voices.map((voice) => voice.languageCode).filter(Boolean));
    return VOICE_LANGUAGE_OPTIONS.filter((option) => languageCodes.has(option.value));
  }, [voices]);
  const availableAccents = useMemo(() => [...new Set(voices.map((voice) => voice.accent).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi-VN")), [voices]);
  const filteredVoices = useMemo(() => {
    const normalizedQuery = normalizeVoiceFilterValue(query);
    return voices.filter((voice) => {
      if (tab === "mine" && !voice.favorite) return false;
      if (filters.language && normalizeVoiceFilterValue(voice.languageCode) !== filters.language) return false;
      if (filters.accent && normalizeVoiceFilterValue(voice.accent) !== filters.accent) return false;
      if (filters.category && !voiceMatchesCategory(voice, filters.category)) return false;
      if (filters.gender && normalizeVoiceFilterValue(voice.gender) !== filters.gender) return false;
      if (filters.age && normalizeVoiceFilterValue(voice.age) !== filters.age) return false;
      if (!normalizedQuery) return true;
      return [voice.name, voice.descriptor, voice.description, voice.language, voice.accent, voice.gender, voice.age, voice.useCase, voice.category]
        .filter(Boolean).join(" ").toLocaleLowerCase("vi-VN").includes(normalizedQuery);
    });
  }, [filters, query, tab, voices]);
  const orderedVoices = useMemo(() => {
    if (sortBy === "relevance") return filteredVoices;
    return [...filteredVoices].sort((a, b) => {
      const comparison = String(a.name || "").localeCompare(String(b.name || ""), "vi-VN", { sensitivity: "base" });
      return sortBy === "name-desc" ? -comparison : comparison;
    });
  }, [filteredVoices, sortBy]);
  const visibleIds = orderedVoices.map((voice) => voice.id);
  const visibleVoiceKey = visibleIds.join("|");
  const selectedVisibleIds = visibleIds.filter((id) => selectedIds.has(id));
  const allVisibleSelected = visibleIds.length > 0 && selectedVisibleIds.length === visibleIds.length;
  const activeFilterSummary = [
    filters.language && { key: "language", label: VOICE_LANGUAGE_OPTIONS.find((option) => option.value === filters.language)?.label || filters.language },
    filters.accent && { key: "accent", label: filters.accent },
    filters.category && { key: "category", label: VOICE_USE_CASE_OPTIONS.find((option) => option.value === filters.category)?.label || filters.category },
    filters.gender && { key: "gender", label: VOICE_GENDER_OPTIONS.find((option) => option.value === filters.gender)?.label || filters.gender },
    filters.age && { key: "age", label: VOICE_AGE_OPTIONS.find((option) => option.value === filters.age)?.label || filters.age },
  ].filter(Boolean);
  const activeFilterCount = activeFilterSummary.length;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const nextParams = {
      q: query.trim(),
      tab: tab === "mine" ? "mine" : "",
      language: filters.language,
      accent: filters.accent,
      category: filters.category,
      gender: filters.gender,
      age: filters.age,
      sort: sortBy === "relevance" ? "" : sortBy,
    };
    Object.entries(nextParams).forEach(([key, value]) => {
      if (value) params.set(key, value);
      else params.delete(key);
    });
    const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) window.history.replaceState(window.history.state, "", nextUrl);
  }, [filters, query, sortBy, tab]);

  useEffect(() => {
    const visibleIdSet = new Set(visibleIds);
    setSelectedIds((current) => {
      const next = new Set([...current].filter((id) => visibleIdSet.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [visibleVoiceKey]);

  useEffect(() => () => {
    const audio = previewAudioRef.current;
    if (!audio) return;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }, []);

  useEffect(() => {
    if (!actionNotice) return undefined;
    const timeout = window.setTimeout(() => setActionNotice(""), 4800);
    return () => window.clearTimeout(timeout);
  }, [actionNotice]);

  const toggleSelection = (id) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (allVisibleSelected) visibleIds.forEach((id) => next.delete(id));
      else visibleIds.forEach((id) => next.add(id));
      return next;
    });
  };

  const updateFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: normalizeVoiceFilterValue(value) }));
  };

  const clearFilters = () => {
    setFilters({ language: "", accent: "", category: "", gender: "", age: "" });
  };

  const copyVoiceId = async (voice) => {
    setActionError("");
    setActionNotice("");
    try {
      await copyText(voice.id);
      setActionNotice(`Voice ID copied: ${voice.id}`);
    } catch {
      setActionError(`Could not copy the voice ID. Copy it manually: ${voice.id}`);
    }
  };

  const toggleCategory = (value) => {
    setFilters((current) => ({ ...current, category: current.category === value ? "" : value }));
  };

  const previewVoice = async (voice) => {
    const previewUrl = String(voice.previewUrl || voice.referenceAudioUrl || "").trim();
    if (!previewUrl) {
      setActionError(`Preview audio for ${voice.name} is not available.`);
      return;
    }

    const audio = previewAudioRef.current || new Audio();
    previewAudioRef.current = audio;
    if (previewingVoiceId === voice.id) {
      if (audio.paused) {
        try {
          await audio.play();
          setPreviewingVoiceId(voice.id);
        } catch {
          setActionError(`Could not play the preview for ${voice.name}.`);
        }
      } else {
        audio.pause();
        setPreviewingVoiceId(null);
      }
      return;
    }

    audio.pause();
    audio.src = previewUrl;
    audio.currentTime = 0;
    audio.onended = () => setPreviewingVoiceId(null);
    audio.onerror = () => {
      setPreviewingVoiceId(null);
      setActionError(`Could not load the preview for ${voice.name}.`);
    };
    try {
      await audio.play();
      setActionError("");
      setPreviewingVoiceId(voice.id);
    } catch {
      setPreviewingVoiceId(null);
      setActionError(`Could not play the preview for ${voice.name}.`);
    }
  };

  const toggleFavorite = async (voice) => {
    if (isDeleting || favoritePendingId) return;

    setActionError("");
    setActionNotice("");
    setFavoritePendingId(voice.id);
    try {
      const payload = await requestJson(`/api/voices/${encodeURIComponent(voice.id)}/favorite`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ favorite: !voice.favorite }),
      });
      onVoiceFavoriteChanged(payload.voice);
      setActionNotice(payload.voice.favorite ? `${payload.voice.name} added to My voices.` : `${payload.voice.name} removed from My voices.`);
    } catch (error) {
      setActionError(error.message);
    } finally {
      setFavoritePendingId(null);
    }
  };

  const deleteVoices = async (ids) => {
    const idsToDelete = [...new Set(ids)].filter(Boolean);
    if (!idsToDelete.length || isDeleting) return;

    const confirmation = idsToDelete.length === 1
      ? "Delete this voice and its local reference files?"
      : `Delete ${idsToDelete.length} selected voices and their local reference files?`;
    if (!window.confirm(confirmation)) return;

    setActionError("");
    setActionNotice("");
    setIsDeleting(true);
    try {
      const isBulk = idsToDelete.length > 1;
      const payload = await requestJson(
        isBulk ? "/api/voices" : `/api/voices/${encodeURIComponent(idsToDelete[0])}`,
        isBulk
          ? {
              method: "DELETE",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ids: idsToDelete }),
            }
          : { method: "DELETE" },
      );
      const removedIds = Array.isArray(payload.removedIds) && payload.removedIds.length ? payload.removedIds : idsToDelete;
      onVoicesRemoved(removedIds);
      setSelectedIds((current) => new Set([...current].filter((id) => !removedIds.includes(id))));
      setActionNotice(`${removedIds.length} voice${removedIds.length === 1 ? "" : "s"} deleted.`);
    } catch (error) {
      setActionError(error.message);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <section className="library-view page-view">
      <div className="page-heading-row">
        <div><span className="eyebrow">VOICE LIBRARY</span><h1>Voice Library</h1><p>{focusedVoice ? `Viewing ${focusedVoice.name}.` : "Choose a voice by how it should sound, not by its model name."}</p></div>
        <button className="primary-pill" onClick={() => setVoiceDialog({ mode: "create", voice: null })} type="button"><Icon name="plus" size={16} />Add voice clone</button>
      </div>
      <div className="library-discovery">
        <div className="library-discovery-tabs">
          <div className="library-view-tabs" role="tablist" aria-label="Voice library views">
            {[{ id: "all", label: "Explore" }, { id: "mine", label: "My Voices" }].map((item) => <button aria-selected={tab === item.id} className={tab === item.id ? "library-view-tab active" : "library-view-tab"} key={item.id} onClick={() => setTab(item.id)} role="tab" type="button">{item.label}</button>)}
          </div>
        </div>
        <div className="library-discovery-search-row">
          <div className="library-search library-search-wide">
            <Icon name="search" size={17} />
            <label className="sr-only" htmlFor="voice-library-search">Search voices</label>
            <input id="voice-library-search" onChange={(event) => setQuery(event.target.value)} placeholder="Search library voices…" value={query} />
            {query && <button aria-label="Clear voice search" className="library-search-clear" onClick={() => setQuery("")} type="button"><Icon name="close" size={15} /></button>}
          </div>
          <button aria-controls="voice-library-filter-panel" aria-expanded={isFilterMenuOpen} className={`library-filter-toggle ${activeFilterCount ? "library-filter-toggle-active" : ""}`} onClick={() => setIsFilterMenuOpen((current) => !current)} type="button">
            <Icon name="sliders" size={16} />
            <span>Filters</span>
            {activeFilterCount > 0 && <span aria-label={`${activeFilterCount} active filters`} className="library-filter-count">{activeFilterCount}</span>}
          </button>
          <label className="library-sort-control">
            <Icon name="sort" size={16} />
            <span className="sr-only">Sort voices</span>
            <select aria-label="Sort voices" onChange={(event) => setSortBy(event.target.value)} value={sortBy}>
              {VOICE_SORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        </div>
        <div aria-label="Filter by use case" className="library-category-chips" role="group">
          <button aria-pressed={!filters.category} className={!filters.category ? "library-category-chip active" : "library-category-chip"} onClick={() => setFilters((current) => ({ ...current, category: "" }))} type="button">All categories</button>
          {VOICE_USE_CASE_OPTIONS.map((option) => <button aria-pressed={filters.category === option.value} className={filters.category === option.value ? "library-category-chip active" : "library-category-chip"} key={option.value} onClick={() => toggleCategory(option.value)} type="button">{option.label}</button>)}
        </div>
        {activeFilterCount > 0 && (
          <div aria-live="polite" className="library-active-filters">
            <span className="library-active-filters-label">Active filters</span>
            {activeFilterSummary.map((filter) => <button aria-label={`Remove ${filter.label} filter`} className="library-active-filter" key={filter.key} onClick={() => updateFilter(filter.key, "")} type="button">{filter.label}<Icon name="close" size={13} /></button>)}
            <button className="library-clear-filters" onClick={clearFilters} type="button">Clear all</button>
          </div>
        )}
        {isFilterMenuOpen && (
          <div aria-label="Voice filters" className="library-filter-panel" id="voice-library-filter-panel">
            <label className="library-filter-field" htmlFor="voice-filter-category"><span>Category</span><select id="voice-filter-category" onChange={(event) => updateFilter("category", event.target.value)} value={filters.category}><option value="">All categories</option>{VOICE_USE_CASE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label className="library-filter-field" htmlFor="voice-filter-language"><span>Language</span><select id="voice-filter-language" onChange={(event) => updateFilter("language", event.target.value)} value={filters.language}><option value="">All languages</option>{(availableLanguages.length ? availableLanguages : VOICE_LANGUAGE_OPTIONS).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label className="library-filter-field" htmlFor="voice-filter-accent"><span>Accent</span><select id="voice-filter-accent" onChange={(event) => updateFilter("accent", event.target.value)} value={filters.accent}><option value="">All accents</option>{availableAccents.map((accent) => <option key={accent} value={accent}>{accent.charAt(0).toUpperCase() + accent.slice(1)}</option>)}</select></label>
            <label className="library-filter-field" htmlFor="voice-filter-gender"><span>Gender</span><select id="voice-filter-gender" onChange={(event) => updateFilter("gender", event.target.value)} value={filters.gender}><option value="">All genders</option>{VOICE_GENDER_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label className="library-filter-field" htmlFor="voice-filter-age"><span>Age</span><select id="voice-filter-age" onChange={(event) => updateFilter("age", event.target.value)} value={filters.age}><option value="">All ages</option>{VOICE_AGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <button className="library-clear-filters library-clear-filters-panel" disabled={!activeFilterCount} onClick={clearFilters} type="button">Clear filters</button>
          </div>
        )}
      </div>
      <div className="library-summary"><span>{filteredVoices.length} voices shown</span><span className="mono-label">LOCAL STORAGE</span></div>
      <div className="history-selection-toolbar voice-selection-toolbar">
        <label className="history-select-all">
          <input aria-label="Select all voices" checked={allVisibleSelected} disabled={!filteredVoices.length || isDeleting} onChange={toggleSelectAll} type="checkbox" />
          <span>{allVisibleSelected ? "Clear selection" : "Select all"}{filteredVoices.length ? ` (${filteredVoices.length})` : ""}</span>
        </label>
        <span aria-live="polite" className="history-selection-count">{selectedVisibleIds.length ? `${selectedVisibleIds.length} selected` : "Select voices to delete"}</span>
        <button className="outline-pill history-delete-selected" disabled={!selectedVisibleIds.length || isDeleting} onClick={() => deleteVoices(selectedVisibleIds)} type="button">
          {isDeleting ? <span aria-hidden="true" className="spinner spinner-dark" /> : <Icon name="trash" size={15} />}
          <span>{isDeleting ? "Deleting…" : selectedVisibleIds.length ? `Delete selected (${selectedVisibleIds.length})` : "Delete selected"}</span>
        </button>
      </div>
      {(actionError || actionNotice) && (
        <div aria-live={actionError ? "assertive" : "polite"} className={`history-action-message ${actionError ? "history-action-message-error" : ""}`} role={actionError ? "alert" : "status"}>
          <Icon name={actionError ? "info" : "check"} size={15} />
          <span>{actionError || actionNotice}</span>
          <button aria-label="Dismiss voice library message" className="icon-button icon-button-small" onClick={() => { setActionError(""); setActionNotice(""); }} type="button">
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
      <VirtualizedVoiceList
        empty={<div className="large-empty"><Icon name="voices" size={24} /><strong>{tab === "mine" ? "No voices in My Voices yet" : "No matching voices"}</strong><span>{tab === "mine" ? "Use the + button at the end of a row to add a voice." : "Try searching by name, accent or category."}</span></div>}
        items={orderedVoices}
        renderItem={(voice, index) => <VoiceLibraryRow favoritePending={favoritePendingId === voice.id} focused={voice.id === focusedVoiceId} isDeleting={isDeleting} isPreviewing={previewingVoiceId === voice.id} key={voice.id} onCopyId={() => copyVoiceId(voice)} onDelete={() => deleteVoices([voice.id])} onEdit={() => setVoiceDialog({ mode: "edit", voice })} onPreview={() => previewVoice(voice)} onSelect={onSelectVoice} onToggleFavorite={() => toggleFavorite(voice)} onToggleSelection={() => toggleSelection(voice.id)} position={index + 1} selected={selectedIds.has(voice.id)} setSize={orderedVoices.length} voice={voice} />}
      />
      {voiceDialog && <VoiceDialog mode={voiceDialog.mode} onClose={() => setVoiceDialog(null)} onCreated={(voice) => { onVoiceAdded(voice); setVoiceDialog(null); }} onUpdated={(voice) => { onVoiceUpdated(voice); setVoiceDialog(null); }} voice={voiceDialog.voice} />}
    </section>
  );
}

function VoiceLibraryRow({ favoritePending, focused, isDeleting, isPreviewing, onCopyId, onDelete, onEdit, onPreview, onSelect, onToggleFavorite, onToggleSelection, position, selected, setSize, voice }) {
  const languageLabel = VOICE_LANGUAGE_OPTIONS.find((option) => option.value === voice.languageCode)?.label || voice.language || voice.languageCode;
  const genderLabel = VOICE_GENDER_OPTIONS.find((option) => option.value === voice.gender)?.label || voice.gender;
  const ageLabel = VOICE_AGE_OPTIONS.find((option) => option.value === voice.age)?.label || voice.age;
  const categoryLabel = voiceCategoryLabel(voice);
  const profileMetadata = [languageLabel, genderLabel, ageLabel, categoryLabel, voice.accent].filter(Boolean).join(" · ");
  return (
    <div aria-current={focused ? "page" : undefined} aria-posinset={position} aria-setsize={setSize} className={`library-row ${focused ? "library-row-focused" : ""} ${selected ? "library-row-selected" : ""}`} role="listitem">
      <label className="history-row-select library-row-select">
        <input aria-label={`Select ${voice.name}`} checked={selected} className="history-row-checkbox" disabled={isDeleting} onChange={onToggleSelection} type="checkbox" />
      </label>
      <VoiceAvatar size="medium" voice={voice} />
      <div className="library-row-main"><div className="library-row-title"><strong>{voice.name}</strong></div><span>{voice.descriptor}</span></div>
      <div className="library-row-description"><span>{voice.description}</span><small>{profileMetadata}</small></div>
      <span className="library-row-tag">{voice.accent}</span>
      <div className="library-row-actions">
        <button aria-label={`Copy voice ID for ${voice.name}`} className="outline-pill library-copy-id-button" disabled={isDeleting} onClick={onCopyId} title={`Copy voice ID: ${voice.id}`} type="button"><Icon name="copy" size={15} /><span>Copy ID</span></button>
        <button aria-label={`Edit ${voice.name}`} className="icon-button icon-button-small library-row-edit" disabled={isDeleting} onClick={onEdit} title="Edit voice" type="button"><Icon name="edit" size={15} /></button>
        <button aria-label={`Delete ${voice.name}`} className="icon-button icon-button-small library-row-delete" disabled={isDeleting} onClick={onDelete} title="Delete voice" type="button"><Icon name="trash" size={15} /></button>
        <button className="outline-pill library-use-button" onClick={() => onSelect(voice)} type="button">Use voice</button>
        <button aria-label={isPreviewing ? `Pause preview ${voice.name}` : `Preview ${voice.name}`} className={`icon-button icon-button-small library-preview-button ${isPreviewing ? "library-preview-active" : ""}`} onClick={onPreview} title={isPreviewing ? "Pause preview" : "Preview voice"} type="button"><Icon name={isPreviewing ? "pause" : "play"} size={15} /></button>
        <button aria-label={voice.favorite ? `Remove ${voice.name} from My voices` : `Add ${voice.name} to My voices`} aria-pressed={Boolean(voice.favorite)} className={`icon-button icon-button-small library-add-button ${voice.favorite ? "library-add-active" : ""}`} disabled={isDeleting || favoritePending} onClick={onToggleFavorite} title={voice.favorite ? "Remove from My voices" : "Add to My voices"} type="button">{favoritePending ? <span aria-hidden="true" className="spinner spinner-dark" /> : <Icon name={voice.favorite ? "check" : "plus"} size={16} />}</button>
      </div>
    </div>
  );
}

function VoiceDialog({ mode, onClose, onCreated, onUpdated, voice }) {
  const isEditing = mode === "edit";
  const [isChecking, setIsChecking] = useState(false);
  const [referenceCheck, setReferenceCheck] = useState(null);
  const checkReference = async () => {
    setIsChecking(true);
    setReferenceCheck(null);
    try {
      const payload = await requestJson(`/api/voices/${encodeURIComponent(voice.id)}/verify-reference`, { method: "POST" });
      const summary = `Audio ${payload.durationSeconds ? payload.durationSeconds.toFixed(1) + "s" : "?"} · transcript mismatch ${(payload.wer * 100).toFixed(0)}%.`;
      setReferenceCheck({ warnings: payload.warnings, message: payload.warnings.length ? `${summary} ${payload.warnings.join(" ")}` : `${summary} Reference looks good.` });
    } catch (checkError) {
      setReferenceCheck({ warnings: [checkError.message], message: checkError.message });
    } finally {
      setIsChecking(false);
    }
  };
  const [name, setName] = useState(() => voice?.name || "");
  const [languageCode, setLanguageCode] = useState(() => voice?.languageCode || "");
  const [gender, setGender] = useState(() => voice?.gender || "");
  const [age, setAge] = useState(() => voice?.age || "");
  const [accent, setAccent] = useState(() => voice?.accent || "");
  const [category, setCategory] = useState(() => voice?.category || "");
  const [descriptor, setDescriptor] = useState(() => voice?.descriptor || "");
  const [description, setDescription] = useState(() => voice?.description || "");
  const [refText, setRefText] = useState(() => voice?.refText || "");
  const [file, setFile] = useState(null);
  const [permissionConfirmed, setPermissionConfirmed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const languageOption = VOICE_LANGUAGE_OPTIONS.find((option) => option.value === languageCode);
  const categoryOptions = voice?.category && !VOICE_CATEGORY_OPTIONS.some((option) => option.value === voice.category)
    ? [{ value: voice.category, label: voice.category.replace(/[_-]+/gu, " ") }, ...VOICE_CATEGORY_OPTIONS]
    : VOICE_CATEGORY_OPTIONS;
  const previewVoice = {
    name: name.trim() || (isEditing ? voice.name : "New voice"),
    languageCode,
    gender,
    age,
    accent,
    category,
    descriptor,
    avatar: voiceAvatarToken({ name, languageCode, gender, age, accent, category, descriptor }),
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    if (!isEditing && !permissionConfirmed) {
      setError("Confirm that you have permission to use this reference recording.");
      return;
    }
    setIsSaving(true);
    try {
      const profile = {
        name,
        language: languageOption?.label || voice?.language || "",
        languageCode,
        gender,
        age,
        accent,
        category,
        descriptor,
        description,
        refText,
      };
      if (isEditing) {
        const payload = await requestJson(`/api/voices/${encodeURIComponent(voice.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(profile),
        });
        onUpdated(payload.voice);
        return;
      }

      const formData = new FormData();
      Object.entries(profile).forEach(([key, value]) => formData.append(key, value));
      formData.append("permissionConfirmed", String(permissionConfirmed));
      if (file) formData.append("audio", file);
      const payload = await requestJson("/api/voices/clone", { method: "POST", body: formData });
      onCreated(payload.voice);
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <dialog aria-labelledby="voice-dialog-title" aria-modal="true" className={`clone-dialog ${isEditing ? "clone-dialog-edit" : ""}`} open>
        <div className="dialog-heading clone-dialog-heading">
          <div><span className="eyebrow">{isEditing ? "VOICE PROFILE" : "LOCAL VOICE"}</span><h2 id="voice-dialog-title">{isEditing ? "Edit voice" : "Add voice clone"}</h2></div>
          {!isEditing && <div className="clone-avatar-preview"><VoiceAvatar size="medium" voice={previewVoice} /><span><strong>Auto avatar</strong><small>Generated from this profile</small></span></div>}
          <button aria-label="Close" className="icon-button" onClick={onClose} type="button"><Icon name="close" size={18} /></button>
        </div>
        <p className="dialog-intro">{isEditing ? "Update the profile fields used for filtering. The existing reference recording stays attached to this voice." : "Create a searchable voice profile before cloning. The details below are saved for filtering, and the avatar is generated automatically from the profile."}</p>
        <form onSubmit={handleSubmit}>
          <div className="clone-form-layout">
            <div className="clone-form-section">
              <div className="clone-section-heading"><strong>Voice profile</strong><span>Required metadata used by the voice library filters.</span></div>
              <div className="clone-metadata-grid">
                <label className="form-field"><span>Voice name <em className="required-mark">Required</em></span><input autoFocus id="clone-voice-name" maxLength="80" minLength="2" onChange={(event) => setName(event.target.value)} placeholder="Example: Lan · warm narrator…" required value={name} /></label>
                <label className="form-field"><span>Language <em className="required-mark">{isEditing ? "Locked to reference" : "Required"}</em></span><select disabled={isEditing} id="clone-language" onChange={(event) => setLanguageCode(event.target.value)} required value={languageCode}><option disabled value="">Choose language…</option>{VOICE_LANGUAGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
                <label className="form-field"><span>Gender <em className="required-mark">Required</em></span><select id="clone-gender" onChange={(event) => setGender(event.target.value)} required value={gender}><option disabled value="">Choose gender…</option>{VOICE_GENDER_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
                <label className="form-field"><span>Age group <em className="required-mark">Required</em></span><select id="clone-age" onChange={(event) => setAge(event.target.value)} required value={age}><option disabled value="">Choose age group…</option>{VOICE_AGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
                <label className="form-field"><span>Accent / region <em className="required-mark">Required</em></span><input id="clone-accent" maxLength="80" minLength="2" onChange={(event) => setAccent(event.target.value)} placeholder="Northern Vietnamese, American…" required value={accent} /></label>
                <label className="form-field"><span>Primary use <em className="required-mark">Required</em></span><select id="clone-category" onChange={(event) => setCategory(event.target.value)} required value={category}><option disabled value="">Choose a use case…</option>{categoryOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
                <label className="form-field form-field-wide"><span>Voice style <em className="required-mark">Required</em></span><input id="clone-descriptor" maxLength="80" minLength="2" onChange={(event) => setDescriptor(event.target.value)} placeholder="Calm, clear, intimate, confident…" required value={descriptor} /></label>
                <label className="form-field form-field-wide"><span>Voice description <em className="required-mark">Required</em></span><textarea id="clone-description" maxLength="500" minLength="20" onChange={(event) => setDescription(event.target.value)} placeholder="Describe tone, pacing, energy and the situations this voice fits…" required rows="3" value={description} /></label>
              </div>
            </div>
            <div className="clone-form-section clone-reference-section">
              {isEditing && <div className="clone-avatar-preview"><VoiceAvatar size="medium" voice={previewVoice} /><span><strong>Auto avatar</strong><small>Generated from this profile</small></span></div>}
              <div className="clone-section-heading"><strong>Reference recording</strong><span>{isEditing ? "The saved audio stays unchanged while you edit this profile." : "Use a clear 3–10 second sample and type the exact words spoken."}</span></div>
              <label className="form-field"><span>Reference transcript <em className="required-mark">Required</em></span><textarea id="clone-ref-text" maxLength="5000" onChange={(event) => setRefText(event.target.value)} placeholder="Type the exact words spoken in the file…" required rows="3" value={refText} /></label>
              {isEditing && <>
                <button className="outline-pill" disabled={isChecking} onClick={checkReference} type="button">{isChecking ? "Checking…" : "Check reference with Whisper"}</button>
                {referenceCheck && <p className={referenceCheck.warnings.length ? "form-error" : "form-hint"} role="status">{referenceCheck.message}</p>}
              </>}
              {!isEditing && <>
                <label className="file-drop"><Icon name="upload" size={20} /><span>{file ? file.name : "Choose reference audio"}</span><small>WAV, MP3, M4A, FLAC, OGG or WEBM · up to 25 MB</small><input accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.webm" aria-label="Reference audio file" onChange={(event) => setFile(event.target.files?.[0] || null)} required type="file" /></label>
                <label className="clone-permission"><input checked={permissionConfirmed} onChange={(event) => setPermissionConfirmed(event.target.checked)} required type="checkbox" /><span>I have permission to use this reference recording.</span></label>
              </>}
            </div>
          </div>
          {error && <p className="form-error" role="alert"><Icon name="info" size={15} />{error}</p>}
          <div className="dialog-actions"><button className="outline-pill" onClick={onClose} type="button">Cancel</button><button className="primary-pill" disabled={isSaving} type="submit">{isSaving && <Spinner />}{isSaving ? "Saving…" : isEditing ? "Save changes" : "Save voice clone"}</button></div>
        </form>
      </dialog>
    </div>
  );
}
