import { renderVoice, resolveEventSound, presetById } from './synth.ts';
import { combatTrace } from './fight-trace.ts';

export const traceDuration = combatTrace.at(-1)!.t + 1.2;
export const renderSampleRate = 32000;

/** Офлайн-рендер боевого фрагмента выбранным вариантом тем же кодом голосов, что в лаборатории. */
export async function renderTraceSamples(presetId: string, sampleRate = renderSampleRate): Promise<Float32Array> {
  const context = new OfflineAudioContext(1, Math.ceil(traceDuration * sampleRate), sampleRate);
  const preset = presetById(presetId);
  for (const entry of combatTrace) renderVoice(context, context.destination, preset.voice(resolveEventSound(entry.event)), entry.t);
  const buffer = await context.startRendering();
  return buffer.getChannelData(0);
}

/** 16-битный моно WAV из сэмплов. */
export function encodeWav(samples: Float32Array, sampleRate = renderSampleRate): ArrayBuffer {
  const bytes = 44 + samples.length * 2;
  const view = new DataView(new ArrayBuffer(bytes));
  const text = (offset: number, value: string): void => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, bytes - 8, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, Math.round(value * 32767), true);
  }
  return view.buffer;
}
