import { useEffect, useState } from 'react';
import { persist } from './persist';
import { net, useStore } from './store';
import { Canvas } from './ui/Canvas';
import { Dock } from './ui/Dock';
import { GlyphDefs } from './ui/glyphs';
import { useTicker } from './ui/hooks';
import { Inspector } from './ui/Inspector';
import { Modals } from './ui/Modals';
import { Palette } from './ui/Palette';
import { TopBar } from './ui/TopBar';
import { Windows } from './ui/Windows';
import { sanitizeTopology } from './ui/exporter';

function useSimLoop() {
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const s = useStore.getState();
      if (s.running) {
        try { net.advance(dt * s.speed); } catch (e) { console.error(e); s.set({ running: false }); s.notify(`Simülasyon hatası: ${(e as Error).message}`, 'error'); }
      } else if (s.stepTarget !== null) {
        // Bir sonraki olaya kadar animasyonlu ilerle
        const remain = s.stepTarget - net.time;
        if (remain <= 0) s.set({ stepTarget: null });
        else net.advance(Math.min(remain, dt * Math.max(1, s.speed)));
      }
      useTicker.setState((x) => ({ frame: x.frame + 1 }));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable;
}

function useShortcuts() {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); s.set({ modal: 'projects' }); return; }
      if (isTyping(e) || s.modal || s.edu) return;
      const key = e.key.toLowerCase();
      if (mod && key === 'z' && !e.shiftKey) { e.preventDefault(); s.undo(); }
      else if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) { e.preventDefault(); s.redo(); }
      else if (mod && key === 'd') { e.preventDefault(); s.duplicateSelection(); }
      else if (mod && key === 'g') { e.preventDefault(); s.groupSelection(); }
      else if (mod && key === 'a') { e.preventDefault(); s.select(s.topo.devices.map((d) => d.id)); }
      else if (mod) return;
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); s.deleteSelection(); }
      else if (key === 'r') s.rotateSelection();
      else if (e.key === 'Escape') { s.setTool({ kind: 'select' }); s.set({ portPicker: null, pending: null }); }
      else if (e.code === 'Space') { e.preventDefault(); s.set({ running: !s.running, stepTarget: null }); }
      else if (key === 'n') { const t = net.nextEventTime(); if (t !== null) s.set({ running: false, stepTarget: t }); }
      else if (key === 'p') s.setTool({ kind: 'pdu' });
      else if (key === 'c') s.setTool({ kind: 'cable', cable: 'auto' });
      else if (key === 'f') s.set({ fitRequest: s.fitRequest + 1 });
      else if ((key === 't' || key === 'e') && s.sel.devices.length === 1) { e.preventDefault(); s.openWindow(key === 't' ? 'terminal' : 'config', s.sel.devices[0]); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
}

function Toast() {
  const toast = useStore((s) => s.toast);
  const [hide, setHide] = useState<number | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setHide(toast.id), toast.level === 'error' ? 6000 : 3800);
    return () => clearTimeout(t);
  }, [toast]);
  if (!toast || hide === toast.id) return null;
  return <div className={`toast ${toast.level}`} role="status" onClick={() => setHide(toast.id)}>{toast.text}</div>;
}

export function App() {
  const [ready, setReady] = useState(false);
  useSimLoop();
  useShortcuts();
  useEffect(() => {
    persist.loadAuto().then((a) => {
      const t = a ? sanitizeTopology(a.topo) : null;
      if (t && t.devices.length) {
        useStore.getState().loadTopology(t, { projectId: a!.projectId });
        useStore.getState().notify('Son çalışmanız geri yüklendi');
      } else {
        useStore.getState().set({ modal: 'scenarios' });
      }
    }).catch(() => useStore.getState().set({ modal: 'scenarios' })).finally(() => setReady(true));
  }, []);
  return (
    <div className="app">
      <svg id="netlab-defs" width="0" height="0" style={{ position: 'absolute' }} aria-hidden><GlyphDefs /></svg>
      <TopBar />
      <div className="main">
        <Palette />
        <div className="center-col">
          {ready ? <Canvas /> : <div className="canvas-wrap loading">Yükleniyor…</div>}
          <Dock />
        </div>
        <Inspector />
      </div>
      <Windows />
      <Modals />
      <Toast />
    </div>
  );
}
