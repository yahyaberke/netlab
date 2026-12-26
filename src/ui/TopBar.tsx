import { useEffect, useRef, useState } from 'react';
import { validate } from '../sim/validate';
import { emptyTopo, net, useStore } from '../store';
import { exportJson, exportPng, exportSvg, importJson } from './exporter';
import { useFrame, useNetVersion } from './hooks';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

function Menu({ label, children }: { label: React.ReactNode; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button className={`tb-btn ${open ? 'on' : ''}`} onClick={() => setOpen(!open)}>{label} <span className="caret">▾</span></button>
      {open && <div className="menu-pop">{children(() => setOpen(false))}</div>}
    </div>
  );
}

function SimClock() {
  useFrame();
  const t = net.time / 1000;
  return <span className="clock mono" title="Simülasyon zamanı">{t < 60 ? `${t.toFixed(2)} s` : `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`}</span>;
}

export function TopBar() {
  const s = useStore.getState();
  const topo = useStore((x) => x.topo);
  const running = useStore((x) => x.running);
  const speed = useStore((x) => x.speed);
  const past = useStore((x) => x.past.length);
  const future = useStore((x) => x.future.length);
  const showCoverage = useStore((x) => x.showCoverage);
  const showIps = useStore((x) => x.showIps);
  const projectId = useStore((x) => x.projectId);
  useNetVersion(1);
  const issues = validate(net).filter((i) => i.level !== 'info');
  const errors = issues.filter((i) => i.level === 'error').length;
  return (
    <header className="topbar">
      <div className="brand">
        <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4ea4ff" /><stop offset="1" stopColor="#35d0a4" /></linearGradient></defs><path d="M16,3 L28,10 L28,22 L16,29 L4,22 L4,10 Z" fill="none" stroke="url(#lg)" strokeWidth="2.4" /><circle cx="16" cy="16" r="3.4" fill="#4ea4ff" /><circle cx="9" cy="12" r="2" fill="#35d0a4" /><circle cx="23" cy="12" r="2" fill="#35d0a4" /><circle cx="16" cy="24" r="2" fill="#35d0a4" /><path d="M9,12 L16,16 L23,12 M16,16 L16,24" stroke="#7fb6ff" strokeWidth="1.2" /></svg>
        <div><b>NetLab</b><small>Bilgisayar Ağları Laboratuvarı</small></div>
      </div>
      <div className="proj-name" title={projectId ? 'Kayıtlı proje' : 'Kaydedilmemiş (otomatik kayıt açık)'}>
        <input value={topo.name} onChange={(e) => s.commit((d) => { d.name = e.target.value; }, false)} onKeyDown={(e) => e.stopPropagation()} />
        <span className={`dot ${projectId ? 'up' : 'none'}`} />
      </div>

      <nav className="tb-group">
        <Menu label="Dosya">{(close) => (
          <>
            <button onClick={() => { close(); if (topo.devices.length && !window.confirm('Yeni boş laboratuvar açılsın mı? (Ctrl+Z ile geri alınabilir)')) return; s.loadTopology(emptyTopo(), { keepHistory: true, projectId: null }); s.set({ scenarioId: null }); }}>Yeni laboratuvar</button>
            <button onClick={() => { close(); s.set({ modal: 'projects' }); }}>Projeler… <kbd>Ctrl+S</kbd></button>
            <hr />
            <button onClick={() => { close(); exportJson(); }}>JSON olarak dışa aktar</button>
            <button onClick={() => { close(); importJson(); }}>JSON içe aktar…</button>
            <hr />
            <button onClick={() => { close(); exportPng(); }} disabled={!topo.devices.length}>PNG görüntü indir</button>
            <button onClick={() => { close(); exportSvg(); }} disabled={!topo.devices.length}>SVG görüntü indir</button>
          </>
        )}</Menu>
        <button className="tb-btn" onClick={() => s.set({ modal: 'scenarios' })}>Senaryolar</button>
        <button className="tb-btn icon" onClick={s.undo} disabled={!past} title="Geri al (Ctrl+Z)">↶</button>
        <button className="tb-btn icon" onClick={s.redo} disabled={!future} title="Yinele (Ctrl+Y)">↷</button>
      </nav>

      <div className="sim-ctl">
        <button className={`play ${running ? 'on' : ''}`} onClick={() => s.set({ running: !running, stepTarget: null })} title="Oynat / Duraklat (Boşluk)">
          {running ? <svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="1.5" width="3.6" height="11" rx="1" fill="currentColor" /><rect x="8.4" y="1.5" width="3.6" height="11" rx="1" fill="currentColor" /></svg>
            : <svg width="14" height="14" viewBox="0 0 14 14"><path d="M3,1.5 L12.5,7 L3,12.5 Z" fill="currentColor" /></svg>}
          {running ? 'Duraklat' : 'Oynat'}
        </button>
        <button className="tb-btn icon" title="Sonraki olaya ilerle (N)" onClick={() => { const t = net.nextEventTime(); if (t === null) s.notify('Bekleyen olay yok'); else s.set({ running: false, stepTarget: t }); }}>⏭</button>
        <div className="speed" role="group" aria-label="Hız">
          {SPEEDS.map((v) => <button key={v} className={speed === v ? 'on' : ''} onClick={() => s.set({ speed: v })}>{v === 0.25 ? '¼' : v === 0.5 ? '½' : v}×</button>)}
        </div>
        <SimClock />
        <button className="tb-btn icon" title="Simülasyon durumunu sıfırla (tablolar, kayıtlar)" onClick={() => s.resetSim()}>⟲</button>
      </div>

      <div className="tb-right">
        <button className={`tb-btn toggle ${showCoverage ? 'on' : ''}`} onClick={() => s.set({ showCoverage: !showCoverage })} title="Wi-Fi kapsama alanlarını göster">Kapsama</button>
        <button className={`tb-btn toggle ${showIps ? 'on' : ''}`} onClick={() => s.set({ showIps: !showIps })} title="IP adreslerini göster">IP</button>
        <button className={`issues-btn ${errors ? 'err' : issues.length ? 'warn' : 'ok'}`} onClick={() => s.set({ dockTab: 'issues', dockOpen: true })} title="Yapılandırma denetimi">
          {errors ? `⛔ ${errors}` : issues.length ? `⚠ ${issues.length}` : '✓'} <span>{issues.length ? 'sorun' : 'Sorun yok'}</span>
        </button>
        <button className="tb-btn icon" onClick={() => s.set({ modal: 'help' })} title="Yardım">?</button>
      </div>
    </header>
  );
}
