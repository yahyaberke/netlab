// Uç cihaz komut satırı (Windows komut istemi benzeri; gerçek Windows değildir)
import { maskToPrefix } from '../ip';
import type { L3Device } from '../devices/l3';
import { SVC_PORTS } from '../devices/l3';
import { fmtMs, pad, tokenize, type CliContext, type CliSession } from './common';

export function createHostCli(ctx: CliContext): CliSession {
  const dev = () => ctx.net.devices.get(ctx.deviceId) as unknown as L3Device;
  let aborted = false;
  let running: (() => void) | null = null;
  const w = ctx.write;

  const finish = (done: () => void) => () => { running = null; if (!aborted) done(); };

  const cmds: Record<string, (args: string[], done: () => void) => void> = {
    help(_a, done) {
      [
        'Kullanılabilir komutlar (NetLab simülasyonu):',
        '  ipconfig [/all | /release | /renew]   IP yapılandırmasını göster / DHCP',
        '  ping [-n sayı] [-i TTL] [-l boyut] <hedef>',
        '  tracert <hedef>                        Paketin izlediği yolu göster',
        '  arp -a | arp -d                        ARP önbelleğini göster / temizle',
        '  nslookup <ad> [sunucu]                 DNS ad çözümleme',
        '  route print                            Yönlendirme tablosu',
        '  curl <http(s)://hedef>                 HTTP/HTTPS isteği (TCP üzerinden)',
        '  ssh <hedef>  |  ftp <hedef>            TCP bağlantı denemesi',
        '  hostname  |  cls  |  help',
      ].forEach((l) => w(l, 'dim'));
      done();
    },
    hostname(_a, done) { w(dev().node.config.hostname || dev().name); done(); },
    cls(_a, done) { w('\f'); done(); },
    ipconfig(args, done) {
      const d = dev();
      const sub = (args[0] ?? '').toLowerCase();
      if (sub === '/release') {
        d.ifs().filter((i) => i.cfg.addressing === 'dhcp').forEach((i) => d.releaseDhcp(i.id));
        w('DHCP adresleri bırakıldı.');
        done();
        return;
      }
      if (sub === '/renew') {
        const dh = d.ifs().filter((i) => i.cfg.addressing === 'dhcp');
        if (!dh.length) { w('Bu bağdaştırıcıların hiçbiri DHCP kullanacak şekilde yapılandırılmamış.', 'err'); done(); return; }
        dh.forEach((i) => d.startDhcp(i.id));
        w('DHCP süreci başlatıldı (DISCOVER → OFFER → REQUEST → ACK). Sonucu görmek için birkaç saniye sonra "ipconfig" yazın.', 'dim');
        done();
        return;
      }
      w('');
      w(`${d.node.config.hostname || d.name} — IP Yapılandırması`);
      for (const s of d.ipSummary()) {
        w('');
        w(`${s.ifc.id.startsWith('wlan') ? 'Kablosuz LAN bağdaştırıcısı' : 'Ethernet bağdaştırıcısı'} ${s.ifc.name}:`);
        if (!s.up) { w('   Medya Durumu . . . . . . . . . . : Medya bağlantısı kesildi', 'warn'); continue; }
        if (sub === '/all') {
          w(`   Fiziksel Adres (MAC). . . . . . . : ${s.ifc.mac.toUpperCase().replace(/:/g, '-')}`);
          w(`   DHCP Etkin. . . . . . . . . . . . : ${s.dhcp ? 'Evet' : 'Hayır'}`);
        }
        if (s.ip) {
          w(`   IPv4 Adresi . . . . . . . . . . . : ${s.ip}${s.dyn?.apipa ? ' (Otomatik özel adres — APIPA)' : ''}`, s.dyn?.apipa ? 'warn' : 'out');
          w(`   Alt Ağ Maskesi . . . . . . . . . : ${s.mask}  (/${maskToPrefix(s.mask!)})`);
        } else w('   IPv4 Adresi . . . . . . . . . . . : (yapılandırılmamış)', 'warn');
        const gw = d.gateway();
        w(`   Varsayılan Ağ Geçidi . . . . . . : ${gw ?? ''}`);
        if (sub === '/all') {
          if (s.dhcp && s.dyn?.server) w(`   DHCP Sunucusu . . . . . . . . . . : ${s.dyn.server}`);
          w(`   DNS Sunucuları . . . . . . . . . : ${d.dnsServer() ?? ''}`);
        }
      }
      w('');
      done();
    },
    ping(args, done) {
      let count = 4, ttl: number | undefined, size: number | undefined, target = '';
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '-n') count = Math.min(20, Math.max(1, Number(args[++i]) || 4));
        else if (args[i] === '-i') ttl = Number(args[++i]) || undefined;
        else if (args[i] === '-l') size = Math.min(1472, Number(args[++i]) || 32);
        else if (args[i] === '-t') count = 20;
        else target = args[i];
      }
      if (!target) { w('Kullanım: ping [-n sayı] [-i TTL] [-l boyut] hedef', 'err'); done(); return; }
      const f = finish(done);
      running = f;
      let lost = 0;
      dev().ping(target, count, (e) => {
        if (aborted) return;
        switch (e.type) {
          case 'start': w(''); w(`${e.ip === e.target ? e.ip : `${e.target} [${e.ip}]`} ${e.bytes} bayt veri ile ping ediliyor:`); break;
          case 'reply': w(`Yanıtlayan: ${e.from}: bayt=${e.bytes} süre${fmtMs(e.rtt)} TTL=${e.ttl}`, 'ok'); break;
          case 'timeout': lost++; w('İstek zaman aşımına uğradı.', 'warn'); break;
          case 'unreachable': w(`Yanıtlayan: ${e.from}: ${e.text}`, 'warn'); break;
          case 'ttl-exceeded': w(`Yanıtlayan: ${e.from}: Aktarımda TTL süresi doldu.`, 'warn'); break;
          case 'error': w(e.text, 'err'); break;
          case 'done':
            if (e.sent) {
              w('');
              w(`Ping istatistikleri: Paket: Giden = ${e.sent}, Gelen = ${e.received}, Kaybolan = ${e.sent - e.received} (%${Math.round(((e.sent - e.received) / e.sent) * 100)} kayıp)`);
              if (e.received) w(`Yaklaşık gidiş-dönüş süresi: En Az = ${Math.round(e.min)}ms, En Çok = ${Math.round(e.max)}ms, Ortalama = ${Math.round(e.avg)}ms`, 'dim');
              w('(Süreler, kablo uzunluğu/hızı ve paket boyutundan hesaplanan tahmini gerçek gecikmedir.)', 'dim');
            }
            void lost;
            f();
            break;
        }
      });
    },
    tracert(args, done) {
      const target = args.filter((a) => !a.startsWith('-'))[0];
      if (!target) { w('Kullanım: tracert hedef', 'err'); done(); return; }
      const f = finish(done);
      running = f;
      dev().traceroute(target, (e) => {
        if (aborted) return;
        if (e.type === 'start') { w(''); w(`${e.target} [${e.ip}] adresine en fazla 15 atlamalı yol izleniyor:`); w(''); }
        else if (e.type === 'hop') w(`  ${pad(e.ttl, 3)} ${e.from ? pad(fmtMs(e.rtt ?? 0).replace('=', ''), 9) : pad('*', 9)} ${e.from ?? 'İstek zaman aşımına uğradı.'}`, e.from ? 'out' : 'warn');
        else if (e.type === 'error') w(e.text, 'err');
        else if (e.type === 'done') { w(''); w(e.reached ? 'İzleme tamamlandı.' : 'İzleme hedefe ulaşmadan bitti.', e.reached ? 'ok' : 'warn'); f(); }
      });
    },
    arp(args, done) {
      const d = dev();
      if (args[0] === '-d') { d.arp.clear(); w('ARP önbelleği temizlendi.'); done(); return; }
      if (args[0] !== '-a' && args[0] !== '-g') { w('Kullanım: arp -a | arp -d', 'err'); done(); return; }
      for (const s of d.ipSummary()) {
        if (!s.ip) continue;
        const entries = d.arpTable().filter((e) => e.ifId === s.ifc.id);
        w('');
        w(`Arabirim: ${s.ip} --- ${s.ifc.name}`);
        if (!entries.length) { w('  ARP girdisi bulunamadı.', 'dim'); continue; }
        w(`  ${pad('İnternet Adresi', 22)}${pad('Fiziksel Adres', 22)}Tür`, 'dim');
        for (const e of entries) w(`  ${pad(e.ip, 22)}${pad(e.mac.replace(/:/g, '-'), 22)}${e.type === 'dynamic' ? 'dinamik' : 'statik'}`);
      }
      done();
    },
    nslookup(args, done) {
      const name = args[0];
      if (!name) { w('Kullanım: nslookup ad [sunucu]', 'err'); done(); return; }
      const d = dev();
      const server = args[1] ?? d.dnsServer();
      if (!server) { w('*** Varsayılan sunucu yok: DNS sunucusu yapılandırılmamış.', 'err'); done(); return; }
      w(`Sunucu:  ${server}`);
      const f = finish(done);
      running = f;
      ctx.net.newFlow();
      const prevDns = d.node.config.dns;
      const go = (cb: (ip: string | null, err?: string) => void) => {
        if (args[1]) {
          // geçici sunucu: önbelleği atla
          d.dnsCache.delete(name.toLowerCase());
          const tmp = d.node.config.dns;
          d.node.config.dns = args[1];
          d.resolve(name, cb);
          d.node.config.dns = tmp;
        } else { d.dnsCache.delete(name.toLowerCase()); d.resolve(name, cb); }
      };
      void prevDns;
      go((ip, err) => {
        if (aborted) return;
        w('');
        if (ip) { w('Yetkili olmayan yanıt:'); w(`Ad:     ${name}`); w(`Adres:  ${ip}`, 'ok'); }
        else w(`*** ${server} ${name} bulamadı: ${err ?? 'Non-existent domain'}`, 'err');
        f();
      });
    },
    route(args, done) {
      if (args[0] !== 'print') { w('Kullanım: route print', 'err'); done(); return; }
      const d = dev();
      w('IPv4 Yönlendirme Tablosu');
      w('===========================================================================');
      w(`${pad('Ağ Hedefi', 18)}${pad('Ağ Maskesi', 18)}${pad('Ağ Geçidi', 16)}Arabirim`, 'dim');
      for (const r of d.routes()) {
        const ifc = d.ifById(r.ifId);
        w(`${pad(r.network, 18)}${pad(r.mask, 18)}${pad(r.nextHop ?? 'Bağlantıda', 16)}${ifc ? d.addr(ifc).ip : ''}`);
      }
      w('===========================================================================');
      done();
    },
    curl(args, done) {
      const url = args.find((a) => !a.startsWith('-'));
      if (!url) { w('Kullanım: curl http://hedef', 'err'); done(); return; }
      const m = /^(https?):\/\/([^/:]+)(?::(\d+))?/.exec(url) ?? /^()([^/:]+)(?::(\d+))?/.exec(url);
      const https = m?.[1] === 'https';
      const host = m?.[2] ?? url;
      const port = m?.[3] ? Number(m[3]) : https ? 443 : 80;
      tcpCmd(host, port, https ? { kind: 'TLS', text: `ClientHello (SNI: ${host})`, encrypted: false } : { kind: 'HTTP', text: `GET / HTTP/1.1  Host: ${host}` }, done);
    },
    ssh(args, done) {
      const host = (args[0] ?? '').split('@').pop()!;
      if (!host) { w('Kullanım: ssh [kullanıcı@]hedef', 'err'); done(); return; }
      tcpCmd(host, SVC_PORTS.ssh, { kind: 'SSH', text: 'SSH-2.0-NetLab_istemci' }, done);
    },
    ftp(args, done) {
      if (!args[0]) { w('Kullanım: ftp hedef', 'err'); done(); return; }
      tcpCmd(args[0], SVC_PORTS.ftp, { kind: 'FTP', text: 'USER anonymous' }, done);
    },
  };

  function tcpCmd(host: string, port: number, app: { kind: 'HTTP' | 'TLS' | 'SSH' | 'FTP'; text: string; encrypted?: boolean }, done: () => void) {
    const f = finish(done);
    running = f;
    dev().tcpRequest(host, port, app, (e) => {
      if (aborted) return;
      switch (e.type) {
        case 'connecting': w(`${host} (${e.ip}) port ${e.port} — bağlanılıyor (TCP SYN)...`, 'dim'); break;
        case 'connected': w('Bağlantı kuruldu (SYN → SYN-ACK → ACK).', 'dim'); break;
        case 'data': w(e.app.text, e.app.encrypted ? 'warn' : 'ok'); if (e.app.kind === 'TLS') w('(TLS el sıkışması basitleştirilmiştir; şifreleme matematiği modellenmez.)', 'dim'); break;
        case 'refused': w(`Bağlantı reddedildi: ${host}:${port} portunda dinleyen servis yok (TCP RST).`, 'err'); f(); break;
        case 'timeout': w('Bağlantı zaman aşımına uğradı.', 'err'); f(); break;
        case 'error': w(e.text, 'err'); f(); break;
        case 'closed': w('Bağlantı kapatıldı (FIN).', 'dim'); f(); break;
      }
    });
  }

  return {
    prompt: () => `C:\\Users\\${(dev()?.node.config.hostname || dev()?.name || 'pc').replace(/\s+/g, '')}> `,
    banner: () => [
      `NetLab Komut İstemi — ${dev()?.name}`,
      'Windows komut istemine benzer simülasyon arayüzüdür; gerçek bir işletim sistemi değildir.',
      'Komut listesi için "help" yazın.',
      '',
    ],
    exec(line, done) {
      aborted = false;
      const t = tokenize(line);
      if (!t.length) { done(); return; }
      const c = cmds[t[0].toLowerCase()];
      if (!c) { w(`'${t[0]}' iç ya da dış komut, çalıştırılabilir program ya da toplu iş dosyası olarak tanınmıyor. ("help" yazın)`, 'err'); done(); return; }
      c(t.slice(1), done);
    },
    abort() { aborted = true; if (running) { const r = running; running = null; void r; } },
    commands: () => Object.keys(cmds),
  };
}
