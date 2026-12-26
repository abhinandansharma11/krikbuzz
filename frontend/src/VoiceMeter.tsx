import { useEffect, useRef, useState } from "react";

const bars = [4, 7, 3, 9, 5, 10, 6, 8, 4, 7, 3, 5];

export function VoiceMeter({ stream }: { stream?: MediaStream }) {
  const meter = useRef<HTMLSpanElement>(null);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = performance.now();
    const clock = window.setInterval(() => setSeconds(Math.floor((performance.now() - started) / 1000)), 200);
    return () => clearInterval(clock);
  }, []);

  useEffect(() => {
    if (!stream || typeof AudioContext === "undefined") return;
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.65;
    const samples = new Uint8Array(analyser.frequencyBinCount);
    const spans = meter.current?.querySelectorAll<HTMLElement>("i");
    source.connect(analyser);
    void context.resume().catch(() => {});
    let frame = 0;
    function draw() {
      analyser.getByteFrequencyData(samples);
      spans?.forEach((span, index) => {
        const band = index * 3 + 1;
        const level = (samples[band] + samples[band + 1] + samples[band + 2]) / (3 * 255);
        span.style.setProperty("--level", String(0.18 + level * 0.82));
      });
      frame = requestAnimationFrame(draw);
    }
    draw();
    return () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      void context.close().catch(() => {});
    };
  }, [stream]);

  return (
    <div className="voice-meter" role="status">
      <span className="voice-dot" aria-hidden="true" />
      <span>Recording</span>
      <span className="voice-waveform" ref={meter} data-live={!!stream} aria-hidden="true">
        {bars.map((height, index) => <i key={index} style={{ height: height * 2 }} />)}
      </span>
      <time aria-hidden="true">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</time>
    </div>
  );
}
