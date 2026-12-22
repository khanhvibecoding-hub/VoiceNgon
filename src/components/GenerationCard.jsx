import { useEffect, useState } from "react";
import { Icon } from "../ui.jsx";
import { speakerArchiveDownloadName } from "../speech-utils.js";

const WAVEFORM_BAR_COUNT = 54;

const waveformCache = new Map();

async function decodeWaveform(audioUrl, barCount = WAVEFORM_BAR_COUNT) {
  const cacheKey = `${audioUrl}:${barCount}`;
  if (waveformCache.has(cacheKey)) return waveformCache.get(cacheKey);

  const waveformPromise = (async () => {
    const response = await fetch(audioUrl);
    if (!response.ok) throw new Error("Waveform audio is unavailable.");

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error("Web Audio is not supported.");

    const context = new AudioContextClass();
    try {
      const audioBuffer = await context.decodeAudioData(await response.arrayBuffer());
      const channel = audioBuffer.getChannelData(0);
      const windowSize = Math.max(1, Math.floor(channel.length / barCount));
      const magnitudes = Array.from({ length: barCount }, (_, barIndex) => {
        const start = barIndex * windowSize;
        const end = barIndex === barCount - 1 ? channel.length : Math.min(channel.length, start + windowSize);
        let squareSum = 0;
        let peak = 0;
        for (let sampleIndex = start; sampleIndex < end; sampleIndex += 1) {
          const absolute = Math.abs(channel[sampleIndex]);
          squareSum += absolute * absolute;
          peak = Math.max(peak, absolute);
        }
        const rms = Math.sqrt(squareSum / Math.max(1, end - start));
        return rms * 0.72 + peak * 0.28;
      });
      const peakMagnitude = Math.max(...magnitudes, 0.0001);
      const normalized = magnitudes.map((magnitude) => Math.pow(magnitude / peakMagnitude, 0.62));
      return normalized.map((value, index) => {
        const previous = normalized[Math.max(0, index - 1)];
        const next = normalized[Math.min(normalized.length - 1, index + 1)];
        const smoothed = previous * 0.2 + value * 0.6 + next * 0.2;
        return Math.round(3 + smoothed * 35);
      });
    } finally {
      context.close().catch(() => {});
    }
  })().catch((error) => {
    waveformCache.delete(cacheKey);
    throw error;
  });

  waveformCache.set(cacheKey, waveformPromise);
  return waveformPromise;
}

export function GenerationCard({ index, item, onPin, onPlay, pinned, playing, progress }) {
  const canPin = Boolean(item.seed) && !item.speakers?.length && Boolean(onPin);
  const actionCount = 1 + (item.speakerArchiveUrl ? 1 : 0) + (canPin ? 1 : 0);
  return (
    <article className={item.speakerArchiveUrl ? "generation-card generation-card-has-archive" : "generation-card"} style={{ gridTemplateColumns: `38px minmax(0, 1fr)${" 24px".repeat(actionCount)}` }}>
      <span className="generation-label">Generation {index + 1}</span>
      <button aria-label={(playing ? "Pause" : "Play") + " generation " + (index + 1)} className="generation-play" onClick={() => onPlay(item)} type="button"><Icon name={playing ? "pause" : "play"} size={17} /></button>
      <AudioWaveform audioUrl={item.audioUrl} playing={playing} progress={progress} />
      {canPin && <button aria-label={pinned ? "Unpin seed for this voice" : "Pin seed for this voice"} aria-pressed={pinned} className="generation-action" onClick={() => onPin(item)} title={pinned ? "Seed pinned: the first version of this voice reuses it. Click to unpin." : "Pin this seed so the first version of this voice reproduces this take."} type="button"><Icon name="spark" size={17} /></button>}
      {item.speakerArchiveUrl && <a aria-label="Download separate speaker WAV files as ZIP" className="generation-action" download={speakerArchiveDownloadName(item, index)} href={item.speakerArchiveUrl} title="Download separate speaker WAV files (.zip)"><Icon name="archive" size={17} /></a>}
      <a aria-label="Download generation" className="generation-action" download href={item.audioUrl}><Icon name="download" size={17} /></a>
    </article>
  );
}

function AudioWaveform({ audioUrl, playing, progress }) {
  const [waveform, setWaveform] = useState({ bars: null, failed: false });

  useEffect(() => {
    let cancelled = false;
    setWaveform({ bars: null, failed: false });
    decodeWaveform(audioUrl)
      .then((bars) => {
        if (!cancelled) setWaveform({ bars, failed: false });
      })
      .catch(() => {
        if (!cancelled) setWaveform({ bars: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [audioUrl]);

  const safeProgress = Math.min(1, Math.max(0, Number(progress) || 0));
  const bars = waveform.bars || Array.from({ length: WAVEFORM_BAR_COUNT }, () => waveform.failed ? 2 : 5);
  const playedIndex = Math.floor(safeProgress * bars.length) - 1;
  const currentIndex = Math.min(bars.length - 1, playedIndex + 1);

  return (
    <div className={"generation-wave " + (!waveform.bars ? "generation-wave-loading " : "") + (waveform.failed ? "generation-wave-failed" : "")} aria-hidden="true">
      {bars.map((height, barIndex) => (
        <span
          className={barIndex <= playedIndex ? "wave-played" : barIndex === currentIndex && playing ? "wave-current" : "wave-future"}
          key={`${audioUrl}-wave-${barIndex}`}
          style={{ height }}
        />
      ))}
    </div>
  );
}
