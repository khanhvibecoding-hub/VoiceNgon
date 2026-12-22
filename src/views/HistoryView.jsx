import { useEffect, useState } from "react";
import { Icon } from "../ui.jsx";
import { requestJson } from "../api.js";
import { getVoiceLibraryPath } from "../routes.js";

const HISTORY_PAGE_SIZE = 40;

export function HistoryView({ history, onHistoryChanged, voiceId, voices }) {
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleteNotice, setDeleteNotice] = useState("");
  const voice = voices.find((item) => item.id === voiceId);
  const visibleHistory = voiceId ? history.filter((item) => item.voiceId === voiceId) : history;
  const [shownCount, setShownCount] = useState(HISTORY_PAGE_SIZE);
  const renderedHistory = visibleHistory.slice(0, shownCount);
  const visibleIds = visibleHistory.map((item) => item.id);
  const visibleHistoryKey = visibleIds.join("|");
  const selectedVisibleIds = visibleIds.filter((id) => selectedIds.has(id));
  const allVisibleSelected = visibleIds.length > 0 && selectedVisibleIds.length === visibleIds.length;
  const heading = voice ? `${voice.name} history` : voiceId ? "Voice history" : "Generation history";
  const description = voice ? "Audio generated with this voice." : "Voice files created with OmniVoice are saved in data/outputs.";

  useEffect(() => {
    const visibleIdSet = new Set(visibleIds);
    setSelectedIds((current) => {
      const next = new Set([...current].filter((id) => visibleIdSet.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [visibleHistoryKey]);

  useEffect(() => {
    if (!deleteNotice) return undefined;
    const timeout = window.setTimeout(() => setDeleteNotice(""), 4800);
    return () => window.clearTimeout(timeout);
  }, [deleteNotice]);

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

  const deleteHistory = async (ids) => {
    const idsToDelete = [...new Set(ids)].filter(Boolean);
    if (!idsToDelete.length || isDeleting) return;

    const confirmation = idsToDelete.length === 1
      ? "Delete this history record and its local audio file?"
      : `Delete ${idsToDelete.length} selected history records and their local audio files?`;
    if (!window.confirm(confirmation)) return;

    setDeleteError("");
    setDeleteNotice("");
    setIsDeleting(true);
    try {
      const isBulk = idsToDelete.length > 1;
      const payload = await requestJson(
        isBulk ? "/api/history" : `/api/history/${encodeURIComponent(idsToDelete[0])}`,
        isBulk
          ? {
              method: "DELETE",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ids: idsToDelete }),
            }
          : { method: "DELETE" },
      );
      const removedIds = Array.isArray(payload.removedIds) && payload.removedIds.length ? payload.removedIds : idsToDelete;
      onHistoryChanged((current) => current.filter((item) => !removedIds.includes(item.id)));
      setSelectedIds((current) => new Set([...current].filter((id) => !removedIds.includes(id))));
      setDeleteNotice(`${removedIds.length} history record${removedIds.length === 1 ? "" : "s"} deleted.`);
    } catch (error) {
      setDeleteError(error.message);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <section className="history-view page-view">
      <div className="page-heading-row">
        <div><span className="eyebrow">{voiceId ? "VOICE HISTORY" : "OUTPUT HISTORY"}</span><h1>{heading}</h1><p>{description}</p></div>
        <div className="history-heading-actions">
          {voiceId && <a className="outline-pill" href={getVoiceLibraryPath(voiceId)}>Open voice</a>}
          <span className="mono-label">{visibleHistory.length} RECORDS</span>
        </div>
      </div>
      <div className="history-selection-toolbar">
        <label className="history-select-all">
          <input aria-label="Select all history records" checked={allVisibleSelected} disabled={!visibleHistory.length || isDeleting} onChange={toggleSelectAll} type="checkbox" />
          <span>{allVisibleSelected ? "Clear selection" : "Select all"}{visibleHistory.length ? ` (${visibleHistory.length})` : ""}</span>
        </label>
        <span aria-live="polite" className="history-selection-count">{selectedVisibleIds.length ? `${selectedVisibleIds.length} selected` : "Select records to delete"}</span>
        <button className="outline-pill history-delete-selected" disabled={!selectedVisibleIds.length || isDeleting} onClick={() => deleteHistory(selectedVisibleIds)} type="button">
          {isDeleting ? <span aria-hidden="true" className="spinner spinner-dark" /> : <Icon name="trash" size={15} />}
          <span>{isDeleting ? "Deleting…" : selectedVisibleIds.length ? `Delete selected (${selectedVisibleIds.length})` : "Delete selected"}</span>
        </button>
      </div>
      {(deleteError || deleteNotice) && (
        <div aria-live={deleteError ? "assertive" : "polite"} className={`history-action-message ${deleteError ? "history-action-message-error" : ""}`} role={deleteError ? "alert" : "status"}>
          <Icon name={deleteError ? "info" : "check"} size={15} />
          <span>{deleteError || deleteNotice}</span>
          <button aria-label="Dismiss delete message" className="icon-button icon-button-small" onClick={() => { setDeleteError(""); setDeleteNotice(""); }} type="button">
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
      {visibleHistory.length ? <div className="history-page-list" role="list">{renderedHistory.map((item) => {
        const sourceLabel = item.voiceName || "OmniVoice";
        const selected = selectedIds.has(item.id);
        return (
          <div className={`history-page-row ${selected ? "history-page-row-selected" : ""}`} key={item.id} role="listitem">
            <label className="history-row-select">
              <input aria-label={`Select ${item.title}`} checked={selected} className="history-row-checkbox" disabled={isDeleting} onChange={() => toggleSelection(item.id)} type="checkbox" />
            </label>
            <div className="history-file-icon"><Icon name="waveform" size={20} /></div>
            <div className="history-page-copy"><strong>{item.title}</strong><span>{sourceLabel} · {new Date(item.createdAt).toLocaleString("en-US")} · {item.sampleRate ? `${item.sampleRate.toLocaleString("en-US")} Hz` : "local"}</span></div>
            <span className="history-duration">{item.duration?.toFixed?.(2) || "—"}s</span>
            <audio controls preload="none" src={item.audioUrl} />
            <button aria-label={`Delete ${item.title}`} className="icon-button icon-button-small history-row-delete" disabled={isDeleting} onClick={() => deleteHistory([item.id])} title="Delete record" type="button">
              <Icon name="trash" size={15} />
            </button>
          </div>
        );
      })}{renderedHistory.length < visibleHistory.length && <button className="outline-pill history-show-more" onClick={() => setShownCount((count) => count + HISTORY_PAGE_SIZE)} type="button">Show more ({visibleHistory.length - renderedHistory.length} remaining)</button>}</div> : <div className="large-empty history-empty"><div className="empty-mark"><Icon name="microphone" size={25} /></div><strong>No recordings yet</strong><span>{voiceId ? "This voice has no audio in history yet." : "Enter text in Text to Speech, then generated audio will appear here."}</span></div>}
    </section>
  );
}
