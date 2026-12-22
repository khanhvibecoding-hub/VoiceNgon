import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, Spinner, VoiceAvatar } from "../ui.jsx";
import { VOICE_FILTER_CONFIG, displayFilterValue } from "../speech-utils.js";

export function VoicePicker({ filterOptions, filters, onBack, onClearFilters, onCopyVoiceId, onFilterChange, onOpenFilter, onPreview, onQuery, onSelect, onTab, onViewVoiceHistory, openFilter, previewingVoiceId, query, selectedVoice, tab, voices }) {
  const [reverseOrder, setReverseOrder] = useState(false);
  const orderedVoices = useMemo(() => (reverseOrder ? [...voices].reverse() : voices), [reverseOrder, voices]);
  const activeFilterCount = Object.values(filters).filter(Boolean).length + (query.trim() ? 1 : 0);

  return (
    <div className="voice-picker">
      <div className="picker-heading"><button aria-label="Back to settings" className="icon-button" onClick={onBack} type="button"><Icon name="arrowLeft" size={16} /></button><h2>Select a voice</h2></div>
      <div className="library-tabs" role="tablist" aria-label="Voice source">
        <button aria-selected={tab === "explore"} className={tab === "explore" ? "library-tab library-tab-active" : "library-tab"} onClick={() => onTab("explore")} role="tab" type="button"><Icon name="waveform" size={15} />Explore</button>
        <button aria-selected={tab === "mine"} className={tab === "mine" ? "library-tab library-tab-active" : "library-tab"} onClick={() => onTab("mine")} role="tab" type="button">My Voices</button>
      </div>
      <label className="sr-only" htmlFor="voice-search">Search voices</label>
      <div className="picker-toolbar">
        <div className="picker-search"><Icon name="search" size={17} /><input autoFocus id="voice-search" onChange={(event) => onQuery(event.target.value)} placeholder="Start typing to search..." value={query} /></div>
        <button aria-pressed={reverseOrder} aria-label={reverseOrder ? "Use normal voice order" : "Reverse voice order"} className="picker-tool-button" onClick={() => setReverseOrder((current) => !current)} type="button"><Icon name="sort" size={17} /></button>
        <div className="filter-chips">
          {VOICE_FILTER_CONFIG.map((filter) => (
            <FilterChip
              filter={filter}
              key={filter.key}
              onOpen={onOpenFilter}
              open={openFilter === filter.key}
              options={filterOptions[filter.key]}
              value={filters[filter.key]}
            />
          ))}
        </div>
        <button aria-label={activeFilterCount ? `Clear ${activeFilterCount} voice filters` : "Voice filters"} aria-pressed={activeFilterCount > 0} className="filter-button" onClick={activeFilterCount ? onClearFilters : () => onOpenFilter("language")} type="button"><Icon name="sliders" size={16} /></button>
        {openFilter && (
          <VoiceFilterMenu
            filter={VOICE_FILTER_CONFIG.find((item) => item.key === openFilter)}
            onChange={onFilterChange}
            onClose={() => onOpenFilter(null)}
            options={filterOptions[openFilter]}
            value={filters[openFilter]}
          />
        )}
      </div>
      <div className="voice-list" role="list">
        {orderedVoices.length ? orderedVoices.map((voice) => <VoiceListItem key={voice.id} onCopyVoiceId={onCopyVoiceId} onPreview={onPreview} onSelect={onSelect} onViewVoiceHistory={onViewVoiceHistory} previewingVoiceId={previewingVoiceId} selected={voice.id === selectedVoice?.id} voice={voice} />) : <div className="list-empty">{tab === "mine" ? "No favorite voices yet. Mark voices with the heart in Voice Library." : "No voices match this search."}</div>}
      </div>
    </div>
  );
}

function FilterChip({ filter, onOpen, open, options, value }) {
  const label = value ? `× ${filter.label} | ${displayFilterValue(value, options)}` : `+ ${filter.label}`;
  return <button aria-expanded={open} aria-haspopup="listbox" className={`filter-chip ${value ? "filter-chip-active" : ""}`} onClick={() => onOpen(open ? null : filter.key)} type="button">{label}</button>;
}

function VoiceFilterMenu({ filter, onChange, onClose, options, value }) {
  if (!filter) return null;
  return (
    <div aria-label={`${filter.label} voice filter`} className="voice-filter-menu" role="dialog">
      <div className="voice-filter-menu-heading"><strong>{filter.label}</strong><button aria-label={`Close ${filter.label} filter`} className="icon-button icon-button-small" onClick={onClose} type="button"><Icon name="close" size={14} /></button></div>
      <div aria-label={`${filter.label} options`} className="voice-filter-options" role="listbox">
        <button aria-selected={!value} className={`voice-filter-option ${!value ? "voice-filter-option-selected" : ""}`} onClick={() => onChange(filter.key, "")} role="option" type="button">All {filter.label.toLocaleLowerCase("en")}</button>
        {options.map((option) => (
          <button aria-selected={value === option.value} className={`voice-filter-option ${value === option.value ? "voice-filter-option-selected" : ""}`} key={option.value} onClick={() => onChange(filter.key, option.value)} role="option" type="button">{option.label}</button>
        ))}
      </div>
    </div>
  );
}

function VoiceListItem({ onCopyVoiceId, onPreview, onSelect, onViewVoiceHistory, previewingVoiceId, selected, voice }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const previewPointerRef = useRef(false);
  const isPreviewing = previewingVoiceId === voice.id;
  const previewInProgress = Boolean(previewingVoiceId);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOnOutsidePointer = (event) => {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [menuOpen]);

  const startPreview = () => {
    setMenuOpen(false);
    onPreview(voice);
  };

  const handlePreviewPointerDown = (event) => {
    if (event.button !== 0) return;
    previewPointerRef.current = true;
    startPreview();
  };

  const handlePreviewClick = () => {
    if (previewPointerRef.current) {
      previewPointerRef.current = false;
      return;
    }
    startPreview();
  };

  return (
    <div className={"voice-list-item " + (selected ? "voice-list-item-selected " : "") + (menuOpen ? "voice-list-item-menu-open" : "")} role="listitem">
      <button className="voice-row-main" onClick={() => onSelect(voice)} type="button">
        <span className="voice-avatar-wrap"><VoiceAvatar voice={voice} />{voice.favorite && <span className="voice-favorite">✦</span>}</span>
        <span className="voice-row-copy"><strong>{voice.name} - {voice.descriptor}</strong><small>{voice.description}</small></span>
      </button>
      <div className="voice-row-actions" ref={menuRef}>
        <button aria-label={(isPreviewing ? "Previewing " : "Preview ") + voice.name} className="voice-preview-button" disabled={previewInProgress && !isPreviewing} onClick={handlePreviewClick} onPointerDown={handlePreviewPointerDown} type="button">{isPreviewing ? <Spinner dark /> : <Icon name="play" size={16} />}</button>
        <button aria-expanded={menuOpen} aria-haspopup="menu" aria-label={"More options for " + voice.name} className="voice-more-button" onClick={() => setMenuOpen((current) => !current)} type="button"><Icon name="more" size={17} /></button>
        {menuOpen && (
          <div className="voice-action-menu" role="menu">
            <button onClick={() => { setMenuOpen(false); onCopyVoiceId(voice); }} role="menuitem" type="button"><Icon name="copy" size={17} /><span>Copy voice ID</span></button>
            <button onClick={() => { setMenuOpen(false); onViewVoiceHistory(voice); }} role="menuitem" type="button"><Icon name="history" size={17} /><span>View history</span></button>
          </div>
        )}
      </div>
    </div>
  );
}
