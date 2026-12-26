<div align="center">

# NetLab — Bilgisayar Ağları Laboratuvarı

**Tarayıcıda çalışan, gerçek bir olay tabanlı simülasyon motoruna sahip, Türkçe ve etkileşimli ağ laboratuvarı.**

Cihazları sürükleyip bırakın, kabloyla gerçek portlara bağlayın, IP verin, terminalden `ping` atın — ve her paketin
ağ üzerindeki yolculuğunu katman katman izleyin.

![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=white)
![Tests](https://img.shields.io/badge/tests-46%20passing-35d0a4)
![Dil](https://img.shields.io/badge/aray%C3%BCz-T%C3%BCrk%C3%A7e-e30a17)

<img src="docs/screenshots/canvas.png" alt="NetLab ana ekran: küçük ofis ağı topolojisi" width="100%">

</div>

---

## Neden NetLab?

Ağ dersleri genellikle kurulum gerektiren, İngilizce ve öğrenciye "neden" sorusunun cevabını göstermeyen araçlarla
anlatılır. NetLab:

- **Kurulum gerektirmez** — tarayıcıda açılır, çalışmanız tarayıcıya otomatik kaydedilir.
- **Tamamen Türkçedir** — teknik terimler İngilizce karşılıklarıyla birlikte verilir (ör. *Yönlendirme tablosu — Routing table*).
- **Kararları gösterir** — bir switch'in MAC öğrenmesi, router'ın TTL azaltması, NAT'ın port çevirisi, STP'nin bir portu
  bloklaması… Her cihazın her paket için verdiği karar adım adım izlenebilir.
- **Dürüsttür** — modellenmeyen hiçbir protokol çalışıyormuş gibi gösterilmez. Uygulama içindeki *Protokol Desteği*
  sekmesi neyin tam, neyin kısmen modellendiğini açıkça listeler.

## Özellikler

### 🧩 Topoloji düzenleyici
- **29 cihaz:** Router, Switch, Hub, Repeater, Bridge, Brouter, Gateway, VPN Router, Access Point, Kurumsal WAP,
  Kablosuz Router, Kablosuz Modem, Wi-Fi Extender, Mesh düğümü, DSL/Kablo Modem, ONT, ONU, OLT, DSLAM, CMTS ve
  PC, Laptop, Sunucu, Yazıcı, Akıllı telefon, Tablet, IP Kamera, IP Telefon, IoT.
- **9 kablo türü:** Cat5e / Cat6 / Cat6a, Single-mode ve Multi-mode fiber, Koaksiyel, Seri, Telefon hattı, Kablosuz.
- Kablolar **gerçek portlara** takılır; port–kablo uyumu denetlenir (bakır kablo SFP'ye takılamaz, PON portu yalnızca
  OLT'ye bağlanır…). Kablo uzunluğu, sinyal zayıflaması ve Wi-Fi menzili/RSSI hesaplanır.
- Sürükle-bırak, çoklu seçim, döndürme, çoğaltma, gruplama, geri al / yinele, yakınlaştırma ve port LED'leri.

### ⚙️ Simülasyon motoru (UI'dan bağımsız)
| Alan | Modellenenler |
|---|---|
| Katman 1 | Hub tekrarlaması, **CSMA/CD çarpışmaları** ve geri çekilme, repeater, kablo uzunluğu/zayıflama, PoE bütçesi |
| Katman 2 | Ethernet, **MAC öğrenme** ve yaşlanma, taşma, **802.1Q VLAN** (access/trunk/native), **STP (802.1D)** rolleri ve durum geçişleri, yayın fırtınası, Wi-Fi SSID/WPA2/WPA3 ilişkilenme, mesh omurgası, PON/DSL/DOCSIS |
| Katman 3 | IPv4, **ARP**, ICMP (ping, traceroute, unreachable), statik/varsayılan yönlendirme, TTL, **NAT/PAT**, güvenlik duvarı kuralları, router-on-a-stick, PPP, **IPsec ESP tüneli** |
| Katman 4–7 | UDP, TCP el sıkışması/RST/FIN, **DHCP** (DORA, kira, APIPA), **DNS** (sunucu, önbellek, vekil), HTTP, HTTPS/TLS, SSH, FTP |

### 🔬 Analiz araçları
- **Paket analizörü** — Wireshark tarzı filtreler (`icmp`, `ip.addr==10.0.0.1`, `port==80`, `vlan==10`) ve katman katman açılan paket ağacı.
- **Paket yolculuğu** — bir akıştaki her atlama ve her cihazın verdiği karar zaman sırasıyla.
- **OSI paneli** — seçili paketin kapsülleme katmanları ve seçili cihazın çalıştığı katmanlar.
- Tuvalde hareket eden pakete tıklayarak doğrudan ayrıntıya geçiş; duraklat / tek olay ilerlet / 0,25×–8× hız.

<img src="docs/screenshots/analyzer.png" alt="Paket analizörü: HTTP akışı ve TCP başlık ayrıntısı" width="100%">

### 💻 Cihaz başına terminal ve yapılandırma
- Uç cihazlarda **Windows komut istemi benzeri** (`ipconfig`, `ping`, `tracert`, `arp -a`, `nslookup`, `route print`, `curl`).
- Ağ cihazlarında **IOS benzeri** sözdizimi (`show ip route`, `show mac address-table`, `show spanning-tree`, `ip nat inside`,
  `switchport trunk allowed vlan`…). Komutlar gerçek simülasyon durumunu sorgular ve değiştirir.
  *(Bu bir Cisco IOS değildir; terminal bunu açılışta belirtir.)*
- Cihaz türüne göre sekmeli yapılandırma penceresi: arayüzler, yönlendirme, NAT, DHCP, DNS, güvenlik duvarı, Wi-Fi, VPN, VLAN, STP, PoE, tablolar, günlük ve istatistik.

<p>
<img src="docs/screenshots/terminal.png" alt="IOS benzeri terminal" width="49%">
<img src="docs/screenshots/config.png" alt="Yönlendirme yapılandırma penceresi" width="49%">
</p>

### 🎓 Eğitim modu ve senaryolar
- 29 cihazın her biri için Türkçe eğitim kartı: ne olduğu, çalışma prensibi, kullanım alanları, avantaj/dezavantajlar, benzer cihazlarla farkı ve terimler sözlüğü. **"Canlı göster"** ilgili senaryoyu yükleyip örnek trafiği oynatır.
- Başlangıçtan ileri seviyeye **16 hazır senaryo**; her biri adımlar ve simülasyondan **otomatik denetlenen hedefler** içerir
  (iki PC, hub vs switch, router, Wi-Fi, DSL, FTTH, mesh, VPN, VLAN, DHCP, DNS, NAT, küçük ofis, okul laboratuvarı, kurumsal ağ, ISS).

<p>
<img src="docs/screenshots/scenarios.png" alt="Senaryo seçimi" width="49%">
<img src="docs/screenshots/education.png" alt="Eğitim kartı" width="49%">
</p>

### 💾 Kaydetme ve paylaşma
Otomatik kayıt (IndexedDB), adlandırılmış projeler, JSON dışa/içe aktarma, PNG ve SVG görüntü indirme.
Yapılandırma denetimi: IP çakışması, yanlış alt ağ/ağ geçidi, eksik NAT rolleri, erişilemeyen statik yollar, kablo uzunluğu aşımı, PoE bütçesi vb.

## Hızlı başlangıç

```bash
npm install
npm run dev        # http://localhost:5173
```

| Komut | Açıklama |
|---|---|
| `npm run dev` | Geliştirme sunucusu |
| `npm test` | Cihaz ve senaryo birim testleri (Vitest) |
| `npm run typecheck` | TypeScript tip denetimi |
| `npm run build` | Üretim derlemesi (`dist/`, statik barındırmaya hazır) |

### Kısayollar
`Del` sil · `Ctrl+Z / Ctrl+Y` geri/ileri · `Ctrl+D` çoğalt · `Ctrl+G` grupla · `R` döndür · `Space` oynat/duraklat ·
`N` sonraki olay · `C` kablo · `P` hızlı PDU · `T` terminal · `E` yapılandırma · `F` sığdır · `Ctrl+S` projeler

## Mimari

```
src/
├── sim/                 # Simülasyon motoru — React'ten tamamen bağımsız
│   ├── engine.ts        # Olay kuyruğu, bağlantı durumu, iletim/yakalama, STP zamanlaması
│   ├── devices/         # L1 (hub, repeater), L2 (switch, AP, köprü, dönüştürücüler), L3 (host, router)
│   ├── cli/             # Host ve IOS benzeri komut satırları
│   ├── catalog.ts       # Cihaz/port/kablo tanımları ve uyumluluk kuralları
│   ├── scenarios.ts     # 16 senaryo + otomatik hedef denetimleri
│   └── validate.ts      # Yapılandırma denetimi
├── ui/                  # React bileşenleri (SVG tuval, paneller, pencereler)
├── edu/                 # Türkçe eğitim içeriği
└── store.ts             # Zustand durumu, geri al/yinele, motor senkronizasyonu
tests/                   # 30 cihaz testi + 16 senaryo testi
```

Motor ayrık olay tabanlıdır: her çerçeve bir kablo üzerinde zamanlanır, cihazlar kendi kurallarıyla karar verir ve
her karar bir iz olayı olarak kaydedilir. Arayüz motoru yalnızca okur ve topoloji değişikliklerini `net.load()` ile uzlaştırır.
Bu sayede motor tarayıcı olmadan Node üzerinde test edilir.

## Sınırlamalar

Dürüstlük ilkesi gereği, aşağıdakiler **modellenmez** veya **sadeleştirilmiştir**:

- IPv6, OSPF, BGP ve diğer dinamik yönlendirme protokolleri yoktur (statik yönlendirme kullanılır).
- TLS, SSH, IKE ve WPA el sıkışmaları özetlenmiştir; gerçek kriptografi yapılmaz.
- TCP pencere, yeniden iletim ve tıkanıklık denetimi yoktur.
- STP rolleri 802.1D kurallarıyla hesaplanır, BPDU çerçeveleri tek tek gönderilmez; geçiş süreleri eğitim için kısaltılmıştır.
- VoIP, video akışı ve MQTT gibi uygulama protokolleri yoktur.
- Görünüm izometrik SVG çizimidir (sahte-3B); WebGL tabanlı 3B sahne yoktur. Simülasyon ana iş parçacığında çalışır.

## Yol haritası

- [ ] OSPF (tek alan) ve dinamik yönlendirme görselleştirmesi
- [ ] IPv6 ve SLAAC
- [ ] Öğretmen modu: ödev oluşturma, öğrenci çalışmalarını otomatik puanlama
- [ ] Paylaşılabilir laboratuvar bağlantıları
- [ ] İngilizce arayüz

## Lisans

Telif hakkı © 2026 Yahya Berke. Tüm hakları saklıdır.
Kaynak kodu inceleme amacıyla paylaşılmıştır; ticari kullanım, dağıtım veya türev çalışma için izin gereklidir.
