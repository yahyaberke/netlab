import { useEffect, useState } from 'react';
import { EDU } from '../edu/content';
import { CABLES, DEVICES } from '../sim/catalog';
import { DEVICE_DEMO, SCENARIOS } from '../sim/scenarios';
import { persist, type ProjectRecord } from '../persist';
import { runDemo, uid, useStore } from '../store';
import { DeviceThumb } from './glyphs';

function Modal({ title, sub, onClose, children, wide }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <header><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div><button className="icon-btn" onClick={onClose} aria-label="Kapat">✕</button></header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Modals() {
  const modal = useStore((s) => s.modal);
  const edu = useStore((s) => s.edu);
  const set = useStore((s) => s.set);
  return (
    <>
      {modal === 'scenarios' && <ScenarioModal onClose={() => set({ modal: null })} />}
      {modal === 'projects' && <ProjectsModal onClose={() => set({ modal: null })} />}
      {modal === 'help' && <HelpModal onClose={() => set({ modal: null })} />}
      {edu && <EduModal type={edu} onClose={() => set({ edu: null })} />}
    </>
  );
}

function EduModal({ type, onClose }: { type: keyof typeof EDU; onClose: () => void }) {
  const def = DEVICES[type];
  const e = EDU[type];
  const demo = DEVICE_DEMO[type];
  const sc = demo ? SCENARIOS.find((s) => s.id === demo) : undefined;
  const live = () => {
    if (!sc) return;
    useStore.getState().loadScenario(sc.id);
    if (sc.demo) runDemo(sc.demo);
  };
  return (
    <Modal title={def.tr} sub={`${def.en} · OSI ${def.osi === 7 ? '1–7' : def.osi + '. katman'}`} onClose={onClose} wide>
      <div className="edu">
        <div className="edu-hero">
          <div className="edu-art"><DeviceThumb type={type} size={150} /></div>
          <div>
            <h3>Nedir?</h3>
            <p>{e.what}</p>
            <h3>Ne işe yarar?</h3>
            <p>{e.purpose}</p>
            {sc && (
              <button className="btn primary" onClick={live}>▶ Canlı göster: “{sc.title}” senaryosu</button>
            )}
          </div>
        </div>
        <div className="edu-cols">
          <section>
            <h3>Çalışma prensibi</h3>
            <ol>{e.how.map((h, i) => <li key={i}>{h}</li>)}</ol>
          </section>
          <section>
            <h3>Nerelerde kullanılır?</h3>
            <ul>{e.where.map((h, i) => <li key={i}>{h}</li>)}</ul>
            <h3>Fark</h3>
            <p>{e.diff}</p>
          </section>
        </div>
        <div className="edu-cols">
          <section className="pros"><h3>Avantajlar</h3><ul>{e.pros.map((h, i) => <li key={i}>{h}</li>)}</ul></section>
          <section className="cons"><h3>Dezavantajlar</h3><ul>{e.cons.map((h, i) => <li key={i}>{h}</li>)}</ul></section>
        </div>
        <section>
          <h3>Portlar</h3>
          <div className="chips">{def.ports.map((p) => <span key={p.id} className="chip">{p.name}</span>)}</div>
        </section>
        <section>
          <h3>Terimler</h3>
          <dl className="terms">{e.terms.map(([en, tr]) => <div key={en}><dt>{en}</dt><dd>{tr}</dd></div>)}</dl>
        </section>
      </div>
    </Modal>
  );
}

function ScenarioModal({ onClose }: { onClose: () => void }) {
  const loadScenario = useStore((s) => s.loadScenario);
  const [lvl, setLvl] = useState('');
  return (
    <Modal title="Hazır Senaryolar" sub="Lab scenarios — her senaryo adımlar ve otomatik denetlenen hedefler içerir" onClose={onClose} wide>
      <div className="seg">
        {['', 'Başlangıç', 'Orta', 'İleri'].map((l) => <button key={l} className={lvl === l ? 'on' : ''} onClick={() => setLvl(l)}>{l || 'Tümü'}</button>)}
      </div>
      <div className="scn-grid">
        {SCENARIOS.filter((s) => !lvl || s.level === lvl).map((s, i) => {
          const t = s.build();
          const types = [...new Set(t.devices.map((d) => d.type))].slice(0, 6);
          return (
            <button key={s.id} className="scn-card" onClick={() => loadScenario(s.id)}>
              <div className="scn-top"><span className="num">{String(SCENARIOS.indexOf(s) + 1).padStart(2, '0')}</span><span className={`lvl l${['Başlangıç', 'Orta', 'İleri'].indexOf(s.level)}`}>{s.level}</span></div>
              <div className="scn-icons">{types.map((ty) => <DeviceThumb key={ty} type={ty} size={30} />)}</div>
              <b>{s.title}</b>
              <small>{s.en}</small>
              <p>{s.summary}</p>
              <span className="meta">{t.devices.length} cihaz · {t.links.length} bağlantı · {s.goals.length} hedef</span>
              <span hidden>{i}</span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

function ProjectsModal({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<ProjectRecord[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const topo = useStore((s) => s.topo);
  const projectId = useStore((s) => s.projectId);
  const [name, setName] = useState(topo.name);
  const reload = () => persist.list().then(setList).catch((e) => setErr(String(e)));
  useEffect(() => { reload(); }, []);
  const save = async (asNew: boolean) => {
    const st = useStore.getState();
    const id = !asNew && st.projectId ? st.projectId : uid('p');
    const t = structuredClone(st.topo);
    t.name = name.trim() || 'Adsız laboratuvar';
    await persist.save({ id, name: t.name, updated: Date.now(), topo: t, devices: t.devices.length });
    st.commit((d) => { d.name = t.name; }, false);
    st.set({ projectId: id });
    st.notify(`“${t.name}” tarayıcıya kaydedildi (IndexedDB)`);
    reload();
  };
  return (
    <Modal title="Projeler" sub="Tarayıcıda (IndexedDB) saklanan laboratuvarlar" onClose={onClose} wide>
      <div className="proj-save">
        <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Proje adı" />
        {projectId && <button className="btn primary" onClick={() => save(false)}>Kaydet</button>}
        <button className={`btn ${projectId ? '' : 'primary'}`} onClick={() => save(true)}>Yeni proje olarak kaydet</button>
      </div>
      {err && <p className="err">IndexedDB kullanılamıyor: {err}</p>}
      <div className="proj-list">
        {list?.map((p) => (
          <div key={p.id} className={`proj ${p.id === projectId ? 'cur' : ''}`}>
            <div><b>{p.name}</b><small>{new Date(p.updated).toLocaleString('tr-TR')} · {p.devices} cihaz</small></div>
            <button className="btn sm" onClick={() => { useStore.getState().loadTopology(p.topo, { projectId: p.id, keepHistory: true }); useStore.getState().set({ modal: null, scenarioId: null }); useStore.getState().notify(`“${p.name}” açıldı`); }}>Aç</button>
            <button className="btn sm ghost danger" onClick={() => { if (window.confirm(`“${p.name}” silinsin mi?`)) persist.remove(p.id).then(reload); }}>Sil</button>
          </div>
        ))}
        {list && !list.length && <p className="muted">Kayıtlı proje yok. Çalışmanız ayrıca otomatik olarak kaydedilir ve sayfa açıldığında geri yüklenir.</p>}
      </div>
    </Modal>
  );
}

function HelpModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="NetLab Nasıl Kullanılır?" sub="Hızlı başlangıç" onClose={onClose} wide>
      <div className="help">
        <section>
          <h3>1. Cihaz ekleyin</h3>
          <p>Soldaki paletten bir cihazı tuvale sürükleyin veya çift tıklayın. Kategori başlıklarına tıklayarak listeyi daraltabilirsiniz. Cihazın yanındaki <b>i</b> düğmesi eğitim kartını açar.</p>
          <h3>2. Kablo bağlayın</h3>
          <p>Paletin altından kablo türünü seçin (ya da <b>Otomatik</b>). İlk cihazın portuna, sonra ikinci cihazın portuna tıklayın. Cihazın gövdesine tıklarsanız port listesi açılır. Uyumsuz port–kablo eşleşmeleri gerekçesiyle reddedilir (ör. bakır kablo fiber porta takılamaz).</p>
          <h3>3. Yapılandırın</h3>
          <p>Cihaza çift tıklayın: IP, DHCP, VLAN, NAT, Wi-Fi gibi sekmeler cihaz türüne göre açılır. Ya da sağ tık → <b>Terminal</b> ile komut satırını kullanın (<code>help</code> veya <code>?</code>).</p>
          <h3>4. Trafik gönderin</h3>
          <p>Terminalden <code>ping</code>, <code>tracert</code>, <code>nslookup</code>, <code>curl</code>; ya da üst çubuktaki <b>Hızlı PDU</b> ile iki cihaza tıklayın; ya da alt paneldeki <b>Trafik Oluştur</b> sekmesi.</p>
        </section>
        <section>
          <h3>Simülasyon</h3>
          <p>▶/⏸ ile oynatın ve duraklatın, ⏭ ile bir sonraki olaya ilerleyin. Hız 0,25×–8× arasındadır. Animasyon gerçek zamandan yavaştır; analizördeki “hesaplanan gecikme” gerçek dünya tahminidir.</p>
          <h3>Analiz</h3>
          <p>Tuvalde hareket eden bir pakete tıklayın: Paket Analizörü’nde katman katman açılır; Paket Yolculuğu her cihazın verdiği kararı gösterir; OSI sekmesi katmanları vurgular.</p>
          <h3>Kablo kopartma, kayıp, gecikme</h3>
          <p>Kabloya tıklayıp sağ panelden çekin/takın, paket kaybı yüzdesi ve ek gecikme ekleyin.</p>
          <h3>Kaydetme</h3>
          <p>Çalışmanız her değişiklikte tarayıcıya otomatik kaydedilir. Projeler penceresinden adlandırılmış kayıt tutabilir, JSON olarak dışa aktarabilir; PNG/SVG görüntü alabilirsiniz.</p>
          <h3>Kablo renkleri</h3>
          <div className="legend cols">{Object.values(CABLES).map((c) => <div key={c.tr}><span className="pkt-sw" style={{ background: c.color }} />{c.tr}</div>)}</div>
        </section>
        <section className="span2 honest">
          <h3>Bu simülasyon neyi modellemez?</h3>
          <p>IPv6, OSPF/BGP gibi dinamik yönlendirme protokolleri, gerçek şifreleme (TLS/IPsec/WPA el sıkışmaları), TCP tıkanıklık denetimi, VoIP/video akışları modellenmez. STP rolleri 802.1D kurallarıyla hesaplanır fakat BPDU çerçeveleri tek tek gönderilmez. Terminal Cisco IOS benzeri bir sözdizimi kullanır, gerçek bir IOS değildir. Ayrıntı için alt paneldeki <b>Protokol Desteği</b> sekmesine bakın. Görünüm sahte-3B (izometrik SVG) çizimdir; WebGL tabanlı gerçek 3B sahne yoktur.</p>
        </section>
      </div>
    </Modal>
  );
}
