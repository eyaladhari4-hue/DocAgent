import { useCallback, useEffect, useRef, useState } from 'react';
import { stopReading } from '../../lib/a11y/reader';
import { recognitionCtor, recognitionErrorText, speakText, synthesisSupported, type Recognition } from '../../lib/speech';

export function useSpeech(lang: 'fr-FR' | 'en-US' = 'fr-FR', onListen?: () => void) {
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [interim, setInterim] = useState('');
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const audio = useRef<{ stream: MediaStream; ctx: AudioContext; raf: number } | null>(null);

  const supported = { recognition: recognitionCtor() !== null, synthesis: synthesisSupported() };

  const stopMeter = () => {
    if (!audio.current) return;
    cancelAnimationFrame(audio.current.raf);
    audio.current.stream.getTracks().forEach((t) => t.stop());
    void audio.current.ctx.close();
    audio.current = null;
    setLevel(0);
  };

  const startMeter = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += ((v - 128) / 128) ** 2;
        setLevel(Math.sqrt(sum / data.length));
        if (audio.current) audio.current.raf = requestAnimationFrame(tick);
      };
      audio.current = { stream, ctx, raf: requestAnimationFrame(tick) };
    } catch {
      setLevel(0);
    }
  };

  const listen = useCallback(
    (onFinal: (text: string) => void) => {
      const Ctor = recognitionCtor();
      if (!Ctor) {
        setError('La reconnaissance vocale n’est pas prise en charge par ce navigateur (essayez Chrome ou Edge).');
        return;
      }
      stopReading();
      onListen?.();
      setError(null);
      setInterim('');
      const rec = new Ctor();
      rec.lang = lang;
      rec.interimResults = true;
      rec.continuous = false;
      rec.onresult = (e) => {
        let text = '';
        let final = false;
        for (let i = 0; i < e.results.length; i++) {
          text += e.results[i][0].transcript;
          final = final || e.results[i].isFinal;
        }
        setInterim(text);
        if (final && text.trim()) onFinal(text.trim());
      };
      rec.onerror = (e) => setError(recognitionErrorText(e.error));
      rec.onend = () => {
        setListening(false);
        stopMeter();
      };
      recognition.current = rec;
      rec.start();
      setListening(true);
      void startMeter();
    },
    [lang, onListen],
  );

  const stopListening = useCallback(() => recognition.current?.stop(), []);

  const speak = useCallback((text: string) => speakText(text, lang, { onStart: () => setSpeaking(true), onEnd: () => setSpeaking(false) }), [lang]);

  const stopSpeaking = useCallback(() => {
    stopReading();
    setSpeaking(false);
  }, []);

  useEffect(
    () => () => {
      recognition.current?.stop();
      stopReading();
      stopMeter();
    },
    [],
  );

  return { supported, listening, speaking, interim, level, error, listen, stopListening, speak, stopSpeaking };
}
