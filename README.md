<p align="center">
  <img src="assets/logo.png" alt="CupBot" width="220">
</p>

<h1 align="center">CupBot 🔊</h1>

<p align="center">
  <img src="https://img.shields.io/badge/node-%E2%89%A522.18-339933?logo=node.js&logoColor=white" alt="Node.js 22.18+">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/FFmpeg-007808?logo=ffmpeg&logoColor=white" alt="FFmpeg">
  <img src="https://img.shields.io/badge/WhatsApp-25D366?logo=whatsapp&logoColor=white" alt="WhatsApp">
  <a href="LICENSE"><img src="https://img.shields.io/badge/lisensi-MIT-green" alt="Lisensi MIT"></a>
</p>

Bot WhatsApp untuk grup yang mengubah video jadi **stiker animasi bersuara**. Kirim video dengan
caption **`/cup`** (atau balas video yang sudah ada dengan `/cup`), dan bot langsung membalas di grup
dengan stiker berisi gambar sekaligus suara dari video itu.

> **Catatan:** pesan bot dan perintahnya (`/cup`, `/fig`, `/ajuda`) di dalam kode masih berbahasa Portugis.
> Dokumen ini sudah diterjemahkan, jadi nama perintah di bawah sengaja ditulis sesuai kode yang sebenarnya.

## Menyiapkan grup (langkah demi langkah)

1. **Pilih nomor untuk bot.** Bot adalah "perangkat tertaut" dari sebuah nomor WhatsApp (sama seperti WhatsApp Web).
   Idealnya pakai nomor/SIM khusus. Bisa juga memakai nomor sendiri, tapi stikernya akan terkirim "atas namamu".
2. **Jalankan bot** di komputer/server (butuh [Node.js 22.18+](https://nodejs.org) dan [FFmpeg](https://ffmpeg.org) di PATH):
   ```powershell
   git clone https://github.com/cupp-capsclock/CupBot.git
   cd CupBot
   npm install
   npm start
   ```
3. **Scan QR** yang muncul di terminal dengan HP pemilik nomor itu:
   WhatsApp › Perangkat tertaut › Tautkan perangkat. Cukup dilakukan sekali (sesinya tersimpan di `dados/`).
4. **Buat grup** di WhatsApp dan **tambahkan nomor bot** sebagai anggota.
5. Di grup, **kirim video dengan caption `/cup`**. Bot akan bereaksi ⏳ lalu membalas dengan stiker bersuara (🔊).
   Bisa juga dengan membalas video yang sudah dikirim memakai `/cup`.

Bot harus tetap menyala (komputer atau server yang menjalankan `npm start`) supaya bisa membalas.
Siapa pun di grup bisa memakai `/cup`; ada batas 6 permintaan per orang dan 30 per grup setiap 5 menit.

## Cara kerja stiker bersuara

Tidak ada file yang bisa diimpor WhatsApp sebagai "stiker bersuara". Stiker ini adalah sebuah **pesan**:
WebP animasi 512×512 (gambarnya) dengan audio Ogg/Opus (suaranya) yang disematkan di dalamnya.

```
Message
 └─ 134 FutureProofMessage
      └─ 1 Message
           └─ 26 StickerMessage   (WebP animasi)
                └─ 26 AudioMessage (Ogg/Opus + streamingSidecar)
```

Baileys belum mengenal field 134 dan 26 dari StickerMessage, jadi byte-nya disusun manual
di [`src/whatsapp/sound-sticker.ts`](src/whatsapp/sound-sticker.ts). Formatnya hasil reverse-engineering
(bukan resmi) dan bisa berubah. Karena itu situs **mengirim** stikernya lewat nomor bot, selain menyediakan file untuk diunduh.

## Perintah bot

| Perintah | Fungsi |
|---|---|
| `/cup` | Stiker bersuara dari video (10 detik dari awal) |
| `/cup 0:05` | Mulai dari 0:05 |
| `/cup 0:05-0:12` | Hanya potongan itu (sampai 30 detik) |
| `/cup inteiro` | Mempertahankan seluruh bingkai, dengan tepi transparan |
| `/fig` | Stiker animasi tanpa suara |
| `/ajuda` | Menampilkan daftar perintah |

`!cup`, `!fig`, dan seterusnya juga diterima, dan `/som` lama tetap berfungsi sebagai alias. Prefiksnya bisa diubah lewat `BOT_PREFIX`.
