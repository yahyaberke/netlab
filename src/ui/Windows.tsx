import { useEffect, useRef, useState } from 'react';
import { DEVICES } from '../sim/catalog';
import { createCli, type CliSession, type OutClass } from '../sim/cli';
import { net, useStore, type Win } from '../store';
import { ConfigWindow } from './ConfigWindow';
import { DeviceThumb } from './glyphs';

export function Windows() {
  const windows = useStore((s) => s.windows);
  return <>{windows.map((w) => <FloatWin key={w.id} win={w} />)}</>;
}

function FloatWin({ win }: { win: Win }) {
  const node = useStore((s) => s.topo.devices.find((d) => d.id === win.deviceId));
  const { closeWindow, focusWindow, moveWindow } = useStore.getState();
  const drag = useRef<{ sx: number; sy: number; x: number; y: number } | null>(null);
  useEffect(() => {
    const mm = (e: MouseEvent) => {
      const d = drag.current;
      if (!d) return;
      moveWindow(win.id, Math.max(0, Math.min(window.innerWidth - 120, d.x + e.clientX - d.sx)), Math.max(0, Math.min(window.innerHeight - 40, d.y + e.clientY - d.sy)));
    };
    const mu = () => { drag.current = null; };
    window.addEventListener('mousemove', mm);
    window.addEventListener('mouseup', mu);
    return () => { window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); };
  }, [win.id, moveWindow]);
  if (!node) return null;
  const def = DEVICES[node.type];
  return (
    <div className={`fwin ${win.kind}`} style={{ left: win.x, top: win.y, zIndex: win.z }} onMouseDown={() => focusWindow(win.id)}>
      <div className="fwin-head" onMouseDown={(e) => { drag.current = { sx: e.clientX, sy: e.clientY, x: win.x, y: win.y }; }}>
        <DeviceThumb type={node.type} size={22} />
        <b>{node.name}</b>
        <span>{win.kind === 'terminal' ? 'Terminal' : 'Yapılandırma'} · {def.tr}</span>
        <div className="fwin-sp" />
        {win.kind === 'config' && <button className="icon-btn" title="Terminal aç" onClick={() => useStore.getState().openWindow('terminal', node.id)}>⌨</button>}
        <button className="icon-btn" onClick={() => closeWindow(win.id)} title="Kapat">✕</button>
      </div>
      <div className="fwin-body">
        {win.kind === 'config' ? <ConfigWindow deviceId={node.id} /> : <Terminal deviceId={node.id} />}
      </div>
    </div>
  );
}

interface Line { text: string; cls: OutClass; id: number }
let lineId = 0;

function Terminal({ deviceId }: { deviceId: string }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState<string[]>([]);
  const [hi, setHi] = useState(-1);
  const sess = useRef<CliSession | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const write = (text: string, cls: OutClass = 'out') => {
    if (text === '\f') { setLines([]); return; }
    setLines((ls) => [...ls.slice(-800), ...text.split('\n').map((t) => ({ text: t, cls, id: ++lineId }))]);
  };

  useEffect(() => {
    if (!net.devices.get(deviceId)) return;
    sess.current = createCli({
      net, deviceId, write,
      mutate: (fn) => useStore.getState().commit((d) => { const n = d.devices.find((x) => x.id === deviceId); if (n) fn(n); }),
    });
    setLines(sess.current.banner().map((t) => ({ text: t, cls: 'dim' as OutClass, id: ++lineId })));
    setTimeout(() => inputRef.current?.focus(), 30);
  }, [deviceId]);

  useEffect(() => { scroll.current?.scrollTo({ top: scroll.current.scrollHeight }); }, [lines, busy]);

  const run = () => {
    const s = sess.current;
    if (!s || busy) return;
    const cmd = input;
    write(s.prompt() + cmd, 'dim');
    setInput('');
    if (cmd.trim()) { setHist((h) => [...h.filter((x) => x !== cmd), cmd].slice(-60)); }
    setHi(-1);
    setBusy(true);
    let finished = false;
    s.exec(cmd, () => { finished = true; setBusy(false); });
    if (!finished && !useStore.getState().running) write('(Simülasyon duraklatılmış — komutun sonucu için ▶ Oynat’a basın)', 'warn');
  };

  return (
    <div className="term" onClick={() => inputRef.current?.focus()}>
      <div className="term-out" ref={scroll}>
        {lines.map((l) => <div key={l.id} className={`tl ${l.cls}`}>{l.text || '\u00a0'}</div>)}
        {!busy && (
          <div className="term-in">
            <span className="prompt">{sess.current?.prompt()}</span>
            <input
              ref={inputRef}
              value={input}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') run();
                else if (e.key === 'ArrowUp') { e.preventDefault(); const i = hi < 0 ? hist.length - 1 : Math.max(0, hi - 1); if (hist[i] !== undefined) { setHi(i); setInput(hist[i]); } }
                else if (e.key === 'ArrowDown') { e.preventDefault(); const i = hi + 1; if (i >= hist.length || hi < 0) { setHi(-1); setInput(''); } else { setHi(i); setInput(hist[i]); } }
                else if (e.key === 'Tab') {
                  e.preventDefault();
                  const c = sess.current?.commands().filter((x) => x.startsWith(input.toLowerCase())) ?? [];
                  if (c.length === 1) setInput(c[0] + ' ');
                }
                else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); setLines([]); }
              }}
            />
          </div>
        )}
        {busy && (
          <div className="term-busy">
            <span className="spinner" /> çalışıyor… <button className="link-btn" onClick={() => { sess.current?.abort(); setBusy(false); write('^C', 'warn'); }}>Ctrl+C ile kes</button>
          </div>
        )}
      </div>
      {busy && <BusyKeys onAbort={() => { sess.current?.abort(); setBusy(false); write('^C', 'warn'); }} />}
    </div>
  );
}

function BusyKeys({ onAbort }: { onAbort: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'c' && e.ctrlKey) { e.preventDefault(); onAbort(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onAbort]);
  return null;
}
