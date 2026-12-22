import { useEffect, useMemo, useState } from "react";
import { Icon, Spinner } from "../ui.jsx";
import { requestJson } from "../api.js";

const PRONUNCIATION_LANGUAGE_OPTIONS = [
  { value: "vi", label: "Vietnamese" },
  { value: "en", label: "English" },
  { value: "zh", label: "Chinese" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "id", label: "Indonesian" },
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
  { value: "bg", label: "Bulgarian" },
  { value: "ta", label: "Tamil" },
  { value: "fil", label: "Filipino" },
  { value: "ms", label: "Malay" },
];

const PRONUNCIATION_LANGUAGE_LABELS = new Map(
  PRONUNCIATION_LANGUAGE_OPTIONS.map((option) => [option.value, option.label]),
);

function pronunciationLanguageLabel(value) {
  const language = String(value || "").trim().toLowerCase();
  return PRONUNCIATION_LANGUAGE_LABELS.get(language) || language.toUpperCase();
}

function parsePronunciationRules(value) {
  const rules = [];
  const invalidLines = [];
  String(value || "").split(/\r?\n/u).forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) return;

    const match = line.match(/^(.*?)\s*(?:->|=>|→)\s*(.+)$/u);
    const term = match?.[1]?.trim() || "";
    const pronunciation = match?.[2]?.trim() || "";
    if (!term || !pronunciation) {
      invalidLines.push(index + 1);
      return;
    }
    if (term.length > 80 || pronunciation.length > 120) {
      invalidLines.push(index + 1);
      return;
    }
    rules.push({ term, pronunciation });
  });
  return { invalidLines, rules };
}

function initialPronunciationLanguage() {
  return new URLSearchParams(window.location.search).get("language")?.trim().toLowerCase() || "vi";
}

function initialPronunciationLibraryId() {
  return new URLSearchParams(window.location.search).get("library")?.trim() || "";
}

export function PronunciationView({ libraries, onChanged, onLibrariesChanged, pronunciations }) {
  const [language, setLanguage] = useState(initialPronunciationLanguage);
  const [libraryId, setLibraryId] = useState(initialPronunciationLibraryId);
  const [newLibraryName, setNewLibraryName] = useState("");
  const [isSavingLibrary, setIsSavingLibrary] = useState(false);
  const [isRenameDialogOpen, setIsRenameDialogOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState("");
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [pronunciation, setPronunciation] = useState("");
  const [bulkInput, setBulkInput] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingId, setPendingId] = useState(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deleteNotice, setDeleteNotice] = useState("");

  useEffect(() => {
    if (!notice) return undefined;
    const timeoutId = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(timeoutId);
  }, [notice]);

  useEffect(() => {
    if (!deleteNotice) return undefined;
    const timeoutId = window.setTimeout(() => setDeleteNotice(""), 4800);
    return () => window.clearTimeout(timeoutId);
  }, [deleteNotice]);

  const dismissNotice = () => setNotice("");

  const languageLibraries = useMemo(
    () => libraries.filter((library) => library.language === language),
    [language, libraries],
  );
  const activeLibrary = languageLibraries.find((library) => library.id === libraryId) || null;

  useEffect(() => {
    if (activeLibrary) return;
    setLibraryId(languageLibraries[0]?.id || "");
  }, [activeLibrary, languageLibraries]);

  useEffect(() => {
    const handlePopState = () => {
      setLanguage(initialPronunciationLanguage());
      setLibraryId(initialPronunciationLibraryId());
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const languageOptions = useMemo(() => {
    const options = new Map(PRONUNCIATION_LANGUAGE_OPTIONS.map((option) => [option.value, option]));
    if (language && !options.has(language)) options.set(language, { value: language, label: language.toUpperCase() });
    pronunciations.forEach((entry) => {
      const value = String(entry.language || "").toLowerCase();
      if (value && !options.has(value)) options.set(value, { value, label: value.toUpperCase() });
    });
    libraries.forEach((library) => {
      const value = String(library.language || "").toLowerCase();
      if (value && !options.has(value)) options.set(value, { value, label: value.toUpperCase() });
    });
    return [...options.values()].sort((first, second) => {
      if (first.value === "vi") return -1;
      if (second.value === "vi") return 1;
      return first.label.localeCompare(second.label, "en");
    });
  }, [language, libraries, pronunciations]);

  const visiblePronunciations = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("vi-VN");
    return pronunciations.filter((entry) => {
      if (entry.language !== language || entry.libraryId !== libraryId) return false;
      if (!normalizedQuery) return true;
      return [entry.term, entry.pronunciation]
        .join(" ")
        .toLocaleLowerCase("vi-VN")
        .includes(normalizedQuery);
    });
  }, [language, libraryId, pronunciations, query]);
  const visibleIds = visiblePronunciations.map((entry) => entry.id);
  const visiblePronunciationKey = visibleIds.join("|");
  const selectedVisibleIds = visibleIds.filter((id) => selectedIds.has(id));
  const allVisibleSelected = visibleIds.length > 0 && selectedVisibleIds.length === visibleIds.length;

  const languageCount = pronunciations.filter((entry) => entry.libraryId === libraryId).length;
  const enabledCount = pronunciations.filter((entry) => entry.libraryId === libraryId && entry.enabled !== false).length;
  const languageName = pronunciationLanguageLabel(language);

  useEffect(() => {
    const visibleIdSet = new Set(visibleIds);
    setSelectedIds((current) => {
      const next = new Set([...current].filter((id) => visibleIdSet.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [visiblePronunciationKey]);

  const changeLanguage = (nextLanguage) => {
    setLanguage(nextLanguage);
    const nextLibraryId = libraries.find((library) => library.language === nextLanguage)?.id || "";
    setLibraryId(nextLibraryId);
    setQuery("");
    setError("");
    setNotice("");
    setDeleteError("");
    setDeleteNotice("");
    setSelectedIds(new Set());
    cancelEdit();
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("language", nextLanguage);
    if (nextLibraryId) nextUrl.searchParams.set("library", nextLibraryId);
    else nextUrl.searchParams.delete("library");
    window.history.replaceState({}, "", `${nextUrl.pathname}?${nextUrl.searchParams.toString()}`);
  };

  const changeLibrary = (nextLibraryId) => {
    setLibraryId(nextLibraryId);
    setQuery("");
    setError("");
    setNotice("");
    setDeleteError("");
    setDeleteNotice("");
    setSelectedIds(new Set());
    cancelEdit();
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("language", language);
    if (nextLibraryId) nextUrl.searchParams.set("library", nextLibraryId);
    else nextUrl.searchParams.delete("library");
    window.history.replaceState({}, "", `${nextUrl.pathname}?${nextUrl.searchParams.toString()}`);
  };

  const syncLibraryCounts = (entries) => {
    onLibrariesChanged(libraries.map((library) => ({
      ...library,
      ruleCount: entries.filter((entry) => entry.libraryId === library.id).length,
      enabledRuleCount: entries.filter((entry) => entry.libraryId === library.id && entry.enabled !== false).length,
    })));
  };

  const createLibrary = async (event) => {
    event.preventDefault();
    const name = newLibraryName.trim();
    if (!name || isSavingLibrary) return;
    setError("");
    setIsSavingLibrary(true);
    try {
      const payload = await requestJson("/api/pronunciation-libraries", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ language, name }),
      });
      const nextLibraries = [...libraries, payload.library];
      onLibrariesChanged(nextLibraries);
      setNewLibraryName("");
      changeLibrary(payload.library.id);
      setNotice(`Created library “${payload.library.name}”.`);
    } catch (libraryError) {
      setError(libraryError.message);
    } finally {
      setIsSavingLibrary(false);
    }
  };

  const openRenameDialog = () => {
    if (!activeLibrary || isSavingLibrary) return;
    setRenameValue(activeLibrary.name);
    setRenameError("");
    setIsRenameDialogOpen(true);
  };

  const closeRenameDialog = () => {
    if (isSavingLibrary) return;
    setIsRenameDialogOpen(false);
    setRenameError("");
  };

  const renameLibrary = async (event) => {
    event.preventDefault();
    if (!activeLibrary || isSavingLibrary) return;
    const name = renameValue.trim();
    if (!name) {
      setRenameError("Enter a library name.");
      return;
    }
    if (name === activeLibrary.name) {
      closeRenameDialog();
      return;
    }
    setRenameError("");
    setError("");
    setIsSavingLibrary(true);
    try {
      const payload = await requestJson(`/api/pronunciation-libraries/${encodeURIComponent(activeLibrary.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      onLibrariesChanged(libraries.map((library) => library.id === payload.library.id ? payload.library : library));
      setIsRenameDialogOpen(false);
      setNotice(`Renamed library to “${payload.library.name}”.`);
    } catch (libraryError) {
      setRenameError(libraryError.message);
    } finally {
      setIsSavingLibrary(false);
    }
  };

  const deleteLibrary = async () => {
    if (!activeLibrary || isSavingLibrary) return;
    if (!window.confirm(`Delete “${activeLibrary.name}” and all ${languageCount} rules in it?`)) return;
    setError("");
    setIsSavingLibrary(true);
    try {
      const payload = await requestJson(`/api/pronunciation-libraries/${encodeURIComponent(activeLibrary.id)}`, { method: "DELETE" });
      const nextLibraries = libraries.filter((library) => library.id !== activeLibrary.id);
      const removedRuleIds = payload.library?.removedRuleIds || [];
      onLibrariesChanged(nextLibraries);
      onChanged(pronunciations.filter((entry) => !removedRuleIds.includes(entry.id)));
      const nextLibraryId = nextLibraries.find((library) => library.language === language)?.id || "";
      changeLibrary(nextLibraryId);
      setNotice(`Deleted library “${activeLibrary.name}”.`);
    } catch (libraryError) {
      setError(libraryError.message);
    } finally {
      setIsSavingLibrary(false);
    }
  };

  const cancelEdit = () => {
    setEditingId(null);
    setTerm("");
    setPronunciation("");
    setBulkInput("");
  };

  const startEdit = (entry) => {
    setEditingId(entry.id);
    setTerm(entry.term);
    setPronunciation(entry.pronunciation);
    setError("");
    setNotice("");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setNotice("");
    const isEditing = Boolean(editingId);
    let parsedRules = null;
    if (!isEditing) {
      if (!activeLibrary) {
        setError("Create or select a pronunciation library first.");
        return;
      }
      const parsed = parsePronunciationRules(bulkInput);
      if (!parsed.rules.length) {
        setError("Enter at least one pronunciation rule using the format A -> B.");
        return;
      }
      if (parsed.invalidLines.length) {
        const lineLabels = parsed.invalidLines.slice(0, 5).join(", ");
        const suffix = parsed.invalidLines.length > 5 ? "…" : "";
        setError(`Check line${parsed.invalidLines.length === 1 ? "" : "s"} ${lineLabels}${suffix}. Use the format A -> B.`);
        return;
      }
      parsedRules = parsed.rules;
    }
    setIsSaving(true);
    try {
      if (!isEditing) {
        const payload = await requestJson("/api/pronunciations/bulk", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ language, libraryId, rules: parsedRules }),
        });
        const added = Array.isArray(payload.pronunciations) ? payload.pronunciations : [];
        const nextEntries = [...pronunciations, ...added];
        onChanged(nextEntries);
        syncLibraryCounts(nextEntries);
        cancelEdit();
        setNotice(`Added ${added.length} pronunciation rule${added.length === 1 ? "" : "s"} to ${languageName}.`);
        return;
      }

      const payload = await requestJson(
        `/api/pronunciations/${encodeURIComponent(editingId)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ language, libraryId, term, pronunciation }),
        },
      );
      const saved = payload.pronunciation;
      const nextEntries = isEditing
        ? pronunciations.map((entry) => entry.id === saved.id ? saved : entry)
        : [...pronunciations, saved];
      onChanged(nextEntries);
      syncLibraryCounts(nextEntries);
      cancelEdit();
      setNotice(isEditing ? `Updated “${saved.term}”.` : `Added “${saved.term}” to ${languageName}.`);
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggle = async (entry) => {
    if (isDeleting) return;
    setError("");
    setNotice("");
    setPendingId(entry.id);
    try {
      const payload = await requestJson(`/api/pronunciations/${encodeURIComponent(entry.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: entry.enabled === false }),
      });
      const nextEntries = pronunciations.map((item) => item.id === entry.id ? payload.pronunciation : item);
      onChanged(nextEntries);
      syncLibraryCounts(nextEntries);
      setNotice(payload.pronunciation.enabled ? `Enabled “${entry.term}”.` : `Disabled “${entry.term}”.`);
    } catch (toggleError) {
      setError(toggleError.message);
    } finally {
      setPendingId(null);
    }
  };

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

  const deletePronunciations = async (ids) => {
    const idsToDelete = [...new Set(ids)].filter(Boolean);
    if (!idsToDelete.length || isDeleting) return;

    const confirmation = idsToDelete.length === 1
      ? "Delete this pronunciation rule?"
      : `Delete ${idsToDelete.length} selected pronunciation rules?`;
    if (!window.confirm(confirmation)) return;

    setDeleteError("");
    setDeleteNotice("");
    setIsDeleting(true);
    try {
      const isBulk = idsToDelete.length > 1;
      const payload = await requestJson(
        isBulk ? "/api/pronunciations" : `/api/pronunciations/${encodeURIComponent(idsToDelete[0])}`,
        isBulk
          ? {
              method: "DELETE",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ids: idsToDelete }),
            }
          : { method: "DELETE" },
      );
      const removedIds = Array.isArray(payload.removedIds) && payload.removedIds.length
        ? payload.removedIds
        : payload.pronunciation?.id
          ? [payload.pronunciation.id]
          : idsToDelete;
      const nextEntries = pronunciations.filter((item) => !removedIds.includes(item.id));
      onChanged(nextEntries);
      syncLibraryCounts(nextEntries);
      setSelectedIds((current) => new Set([...current].filter((id) => !removedIds.includes(id))));
      if (editingId && removedIds.includes(editingId)) cancelEdit();
      setDeleteNotice(`${removedIds.length} rule${removedIds.length === 1 ? "" : "s"} deleted.`);
    } catch (deleteRequestError) {
      setDeleteError(deleteRequestError.message);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <section className="pronunciation-view page-view">
      <div className="page-heading-row pronunciation-page-heading">
        <div>
          <span className="eyebrow">VOICE QUALITY</span>
          <h1>Pronunciation library</h1>
        </div>
        <div className="pronunciation-page-controls">
          <label className="pronunciation-language-control" htmlFor="pronunciation-language">
            <span>Language</span>
            <select id="pronunciation-language" onChange={(event) => changeLanguage(event.target.value)} value={language}>
              {languageOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="pronunciation-language-control pronunciation-library-control" htmlFor="pronunciation-library">
            <span>Explore</span>
            <select id="pronunciation-library" onChange={(event) => changeLibrary(event.target.value)} value={libraryId}>
              {!languageLibraries.length && <option value="">No libraries yet</option>}
              {languageLibraries.map((library) => <option key={library.id} value={library.id}>{library.name}</option>)}
            </select>
          </label>
          <form className="pronunciation-library-create" onSubmit={createLibrary}>
            <label htmlFor="pronunciation-library-name"><span>New library</span><input id="pronunciation-library-name" maxLength="80" onChange={(event) => setNewLibraryName(event.target.value)} placeholder="Library name…" value={newLibraryName} /></label>
            <button className="primary-pill" disabled={!newLibraryName.trim() || isSavingLibrary} type="submit">Create</button>
          </form>
          <div className="pronunciation-library-actions">
            <button className="outline-pill" disabled={!activeLibrary || isSavingLibrary} onClick={openRenameDialog} type="button"><Icon name="edit" size={14} />Rename</button>
            <button className="outline-pill pronunciation-delete-library" disabled={!activeLibrary || isSavingLibrary} onClick={deleteLibrary} type="button"><Icon name="trash" size={14} />Delete</button>
          </div>
        </div>
      </div>

      {isRenameDialogOpen && activeLibrary && <div className="modal-backdrop pronunciation-rename-backdrop">
        <dialog aria-labelledby="rename-library-title" aria-modal="true" className="pronunciation-rename-dialog" open>
          <div className="dialog-heading">
            <div><span className="eyebrow">PRONUNCIATION LIBRARY</span><h2 id="rename-library-title">Rename library</h2></div>
            <button aria-label="Close rename dialog" className="icon-button" disabled={isSavingLibrary} onClick={closeRenameDialog} type="button"><Icon name="close" size={18} /></button>
          </div>
          <p className="dialog-intro">Rename “{activeLibrary.name}” without changing its language or pronunciation rules.</p>
          <form onSubmit={renameLibrary}>
            <label className="form-field" htmlFor="rename-library-input"><span>Library name</span><input autoFocus id="rename-library-input" maxLength="80" onChange={(event) => setRenameValue(event.target.value)} required value={renameValue} /></label>
            {renameError && <p className="form-error" role="alert"><Icon name="info" size={15} />{renameError}</p>}
            <div className="dialog-actions"><button className="outline-pill" disabled={isSavingLibrary} onClick={closeRenameDialog} type="button">Cancel</button><button className="primary-pill" disabled={isSavingLibrary} type="submit">{isSavingLibrary && <Spinner />}{isSavingLibrary ? "Saving…" : "Save name"}</button></div>
          </form>
        </dialog>
      </div>}

      <div className="pronunciation-layout">
        <form className="pronunciation-form-panel" onSubmit={handleSubmit}>
          <div className="pronunciation-panel-heading">
            <span className="eyebrow">{editingId ? "EDIT RULE" : "ADD RULE"}</span>
            <h2>{editingId ? "Edit rule" : "Add pronunciation"}</h2>
          </div>
          <p className="pronunciation-form-intro">{activeLibrary ? <>Adding rules to <strong>{activeLibrary.name}</strong> for {languageName}.</> : <>Create a library for <strong>{languageName}</strong> before adding rules.</>}</p>
          <div className="pronunciation-language-badge"><span>{language.toUpperCase()}</span><small>{enabledCount} active rules</small></div>
          {editingId ? <>
            <label className="pronunciation-field" htmlFor="pronunciation-term">
              <span>Word or phrase</span>
              <input disabled={!activeLibrary} id="pronunciation-term" maxLength="80" onChange={(event) => setTerm(event.target.value)} placeholder="Example: AI…" required value={term} />
            </label>
            <label className="pronunciation-field" htmlFor="pronunciation-value">
              <span>Pronunciation</span>
              <input disabled={!activeLibrary} id="pronunciation-value" maxLength="120" onChange={(event) => setPronunciation(event.target.value)} placeholder="Example: ây-ai…" required value={pronunciation} />
            </label>
          </> : (
            <label className="pronunciation-field pronunciation-bulk-field" htmlFor="pronunciation-bulk">
              <span>Pronunciation rules <em className="required-mark">One per line</em></span>
              <textarea disabled={!activeLibrary} id="pronunciation-bulk" maxLength="10000" onChange={(event) => setBulkInput(event.target.value)} placeholder={"AI -> ây ai\nOpenAI -> ô-pen-ai"} required rows="8" value={bulkInput} />
            </label>
          )}
          <p className="pronunciation-help"><Icon name="info" size={15} />{editingId ? "The original text stays unchanged in history; only text sent to the engine uses this pronunciation." : "Enter one rule per line as A -> B. Blank lines are ignored, and each line creates one rule."}</p>
          <div className="pronunciation-form-actions">
            {editingId && <button className="outline-pill" onClick={cancelEdit} type="button">Cancel edit</button>}
            <button className="primary-pill" disabled={isSaving || !activeLibrary} type="submit">{isSaving && <Spinner />}{isSaving ? "Saving…" : editingId ? "Save changes" : "Add rules"}</button>
          </div>
          {error && <p className="form-error" role="alert"><Icon name="info" size={15} />{error}</p>}
          {notice && <div aria-live="polite" className="pronunciation-notice"><Icon name="check" size={15} /><span>{notice}</span><button aria-label="Dismiss notice" className="notice-dismiss" onClick={dismissNotice} type="button"><Icon name="close" size={14} /></button></div>}
        </form>

        <section className="pronunciation-list-panel" aria-labelledby="pronunciation-list-heading">
          <div className="pronunciation-list-header">
            <div>
              <span className="eyebrow">{language.toUpperCase()}</span>
              <h2 id="pronunciation-list-heading">{activeLibrary?.name || `${languageName} libraries`}</h2>
              <p>{languageCount} rules · {enabledCount} active</p>
            </div>
            <label className="pronunciation-search" htmlFor="pronunciation-search">
              <Icon name="search" size={16} />
              <span className="sr-only">Search pronunciation rules</span>
              <input id="pronunciation-search" onChange={(event) => setQuery(event.target.value)} placeholder="Search words…" value={query} />
            </label>
          </div>
          <div className="history-selection-toolbar pronunciation-selection-toolbar">
            <label className="history-select-all">
              <input aria-label="Select all pronunciation rules" checked={allVisibleSelected} disabled={!visiblePronunciations.length || isDeleting} onChange={toggleSelectAll} type="checkbox" />
              <span>{allVisibleSelected ? "Clear selection" : "Select all"}{visiblePronunciations.length ? ` (${visiblePronunciations.length})` : ""}</span>
            </label>
            <span aria-live="polite" className="history-selection-count">{selectedVisibleIds.length ? `${selectedVisibleIds.length} selected` : "Select rules to delete"}</span>
            <button className="outline-pill history-delete-selected" disabled={!selectedVisibleIds.length || isDeleting} onClick={() => deletePronunciations(selectedVisibleIds)} type="button">
              {isDeleting ? <span aria-hidden="true" className="spinner spinner-dark" /> : <Icon name="trash" size={15} />}
              <span>{isDeleting ? "Deleting…" : selectedVisibleIds.length ? `Delete selected (${selectedVisibleIds.length})` : "Delete selected"}</span>
            </button>
          </div>
          {(deleteError || deleteNotice) && (
            <div aria-live={deleteError ? "assertive" : "polite"} className={`history-action-message pronunciation-action-message ${deleteError ? "history-action-message-error" : ""}`} role={deleteError ? "alert" : "status"}>
              <Icon name={deleteError ? "info" : "check"} size={15} />
              <span>{deleteError || deleteNotice}</span>
              <button aria-label="Dismiss delete message" className="icon-button icon-button-small" onClick={() => { setDeleteError(""); setDeleteNotice(""); }} type="button">
                <Icon name="close" size={14} />
              </button>
            </div>
          )}
          <div className="pronunciation-list" role="list">
            {visiblePronunciations.length ? visiblePronunciations.map((entry) => {
              const enabled = entry.enabled !== false;
              const pending = isDeleting || pendingId === entry.id;
              const selected = selectedIds.has(entry.id);
              return (
                <article className={`pronunciation-row ${!enabled ? "pronunciation-row-disabled" : ""} ${selected ? "pronunciation-row-selected" : ""}`} key={entry.id} role="listitem">
                  <label className="history-row-select pronunciation-row-select">
                    <input aria-label={`Select rule ${entry.term}`} checked={selected} className="history-row-checkbox" disabled={pending} onChange={() => toggleSelection(entry.id)} type="checkbox" />
                  </label>
                  <div className="pronunciation-term"><strong>{entry.term}</strong><small>{enabled ? "Applied" : "Disabled"}</small></div>
                  <span aria-hidden="true" className="pronunciation-arrow">→</span>
                  <div className="pronunciation-output"><strong>{entry.pronunciation}</strong><small>Pronunciation</small></div>
                  <div className="pronunciation-row-actions">
                    <button aria-pressed={enabled} className="pronunciation-toggle" disabled={pending} onClick={() => handleToggle(entry)} type="button">{enabled ? "On" : "Off"}</button>
                    <button aria-label={`Edit rule ${entry.term}`} className="icon-button icon-button-small" disabled={pending} onClick={() => startEdit(entry)} type="button"><Icon name="edit" size={15} /></button>
                    <button aria-label={`Delete rule ${entry.term}`} className="icon-button icon-button-small pronunciation-delete" disabled={pending} onClick={() => deletePronunciations([entry.id])} type="button"><Icon name="trash" size={15} /></button>
                  </div>
                </article>
              );
            }) : (
              <div className="pronunciation-empty"><Icon name="pronunciation" size={24} /><strong>{query ? "No rules found" : activeLibrary ? `No rules in ${activeLibrary.name} yet` : `No library for ${languageName} yet`}</strong><span>{query ? "Try searching by the original word or pronunciation." : activeLibrary ? "Add the first rule in the panel on the left." : "Create a named library above to get started."}</span></div>
            )}
          </div>
        </section>
      </div>
    </section>
  );
}
