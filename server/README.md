# UploadMacengMethod processing server

Server ini menjalankan seluruh method video (FastStart patch, analisis MP4, re-encode, HDR HLG/HDR10+/Dolby Vision). Ekstensi hanya mengirim video ke sini dan menerima MP4 hasil. Jalankan di mesin ini dulu, lalu pindahkan ke VPS dengan mengubah URL di Pengaturan ekstensi.

## Lokal (mesin ini)

```bash
cd /home/aceng/Documents/Uploader/server
npm install
node ensure-ffmpeg.mjs      # unduh binary ffmpeg-static bila install-script npm diblokir
npm start                    # http://127.0.0.1:8787
```

Cek kesehatan:

```bash
curl -s http://127.0.0.1:8787/health | jq .
```

Ekstensi secara default memproses video lokal di browser dan tidak memakai server. Untuk memakai server ini, isi URL-nya di **Pengaturan → Processing server**, lalu klik **Test connection**.

## Pakai dari website (upload.maceng.my.id)

Halaman `https://upload.maceng.my.id` punya panel **Pemrosesan video** yang default ke `https://api.upload.maceng.my.id` (HTTPS lewat Cloudflare Tunnel); ganti URL ke `http://127.0.0.1:8787` untuk server lokal di mesin yang sama, atau isi URL HTTPS lain untuk mesin/jaringan lain.

- Origin `https://upload.maceng.my.id` sudah diizinkan di `allowedOrigin()` pada `server/server.mjs`; origin asing ditolak dengan 403 dan tidak diberi header CORS.
- Setelah mengubah `server/server.mjs`, restart server agar aturan CORS baru dipakai.
- URL dan token server disimpan di `localStorage` browser pengunjung, bukan di server.
- Chromium meminta izin *private network access* saat halaman HTTPS memanggil `127.0.0.1`; klik **Allow** bila muncul. Firefox dan Safari memblokir permintaan campuran HTTPS→HTTP lokal.

## Akses dari jaringan lain (Cloudflare Tunnel)

Jika browser tidak berada di mesin server, akses perlu HTTPS publik. Cara yang dipakai di mesin ini:

```bash
# tunnel bernama upload-maceng
cloudflared tunnel route dns --overwrite-dns upload-maceng api.upload.maceng.my.id
cloudflared tunnel --config ~/.cloudflared/upload-maceng.yml run upload-maceng
```

- URL server: `https://api.upload.maceng.my.id`
- `~/.cloudflared/upload-maceng.yml` mengarahkan hostname itu ke `http://127.0.0.1:8787`.
- Token server dibaca dari `MACENG_SERVER_TOKEN` atau file `server/.token` (mode 600, diabaikan git). Masukkan token yang sama di panel website atau **Pengaturan → Server pemrosesan**.
- Batas Cloudflare: request ditunda 100 detik sebelum origin merespons. Patch faststart umumnya cepat, tetapi re-encode HQ atau HDR untuk video besar bisa melewati batas dan mendapat `524`; untuk video besar gunakan server di jaringan lokal/VPS tanpa batas 100 detik.

## Konfigurasi (environment)

| Variabel | Default | Fungsi |
|---|---|---|
| `HOST` | `127.0.0.1` | Interface listen; gunakan `0.0.0.0` di VPS (di belakang reverse proxy) |
| `PORT` | `8787` | Port HTTP |
| `MACENG_SERVER_TOKEN` | kosong | Jika diisi, semua `POST /api/process` wajib `Authorization: Bearer <token>`; fallback ke file `server/.token` |
| `MACENG_MAX_UPLOAD_MB` | `512` | Batas ukuran upload |
| `FFMPEG_PATH` | `ffmpeg-static` | Path binary FFmpeg native (bisa pakai `ffmpeg` sistem yang ada `libx265`/`libx264`) |
| `MACENG_ALLOWED_ORIGINS` | kosong | Daftar origin tambahan dipisah koma untuk CORS |

## API

- `GET /health` → `{ ok, name, version, features: { patch, reencode, hdr, hdr10plus, dolbyVision }, formats: ["mp4", "mov", "mkv", "avi", "flv", "wmv", "mpeg", "ts"], tus: true, limits, authRequired }`
- CORS diizinkan untuk `*.tiktok.com`, `chrome-extension://*`, `http://localhost`, `http://127.0.0.1`, `https://upload.maceng.my.id`, dan daftar `MACENG_ALLOWED_ORIGINS`; origin lain ditolak 403 tanpa `Access-Control-Allow-Origin`.
- `POST /api/process?mode=auto|hq|safe|safe2k|safe4k&hdr=off|hlg|hdr10plus|dv84|dv81&name=video.mp4`
  - Mode TikTok-safe: `safe` (1080p60, High 4.2, 12-15 Mbps), `safe2k` (1440p60, High 5.1, 20-26 Mbps), `safe4k` (2160p60, High 5.2, 40-52 Mbps); semua 60 fps CFR, GOP 2 detik, AAC 192 kbps.
  - Body: bytes video MP4, MOV, MKV, AVI, FLV, WMV, MPEG, atau TS (raw, `Content-Type: application/octet-stream` atau tipe video terkait); hasil selalu `video/mp4`
  - MKV/Matroska: mode `auto` me-remux ke MP4 faststart tanpa encode ulang video (audio jadi AAC) lalu patch; fallback ke encode ulang H.264 jika remux gagal. Mode `hq` dan HDR memproses MKV langsung dengan FFmpeg. Engine hasil: `ffmpeg-mkv`, `ffmpeg-mkv-hq`, `ffmpeg-mkv-hdr-*`, atau `ffmpeg-mkv-auto` saat fallback.
  - Header opsional: `Authorization: Bearer <token>`
  - Respons sukses: `video/mp4` + `X-Maceng-Meta` (base64url JSON metadata), `X-Maceng-Engine`, `X-Maceng-Mode`, `X-Maceng-Hdr`, `X-Maceng-Version`
  - Error: JSON `{ ok:false, error }` dengan status 400/401/413/500
- Upload resumable TUS 1.0: `POST /api/tus` (`Upload-Length`, `Upload-Metadata`), `PATCH /api/tus/:id` (`Upload-Offset`), `HEAD /api/tus/:id`, `POST /api/tus/:id/finish`.

Semua pemrosesan berjalan sinkron di satu request; tidak ada upload ke pihak ketiga dan tidak ada penyimpanan file setelah respons (file sementara dihapus).

## Pindah ke VPS

1. Clone/copy repo (minimal `server/` dan `src/` karena server memuat modul inti dari `src/`) ke VPS yang punya Node.js 22+ dan arsitektur Linux x64.
2. Di folder `server/`: jalankan `npm install --omit=dev` lalu `node ensure-ffmpeg.mjs`.
3. Jalankan dengan token dan bind ke localhost agar tidak expose port mentah:

```bash
HOST=127.0.0.1 PORT=8787 MACENG_SERVER_TOKEN='ganti-token-panjang' \
  node server/server.mjs
```

4. Pasang reverse proxy HTTPS (Caddy/Nginx), misalnya Caddy:

```
upload-api.maceng.my.id {
  reverse_proxy 127.0.0.1:8787
  request_body {
    max_size 512MB
  }
}
```

5. Systemd unit contoh (`/etc/systemd/system/upload-maceng.service`):

```ini
[Unit]
Description=UploadMacengMethod processing server
After=network.target

[Service]
WorkingDirectory=/opt/upload-maceng
ExecStart=/usr/bin/node server/server.mjs
Environment=HOST=127.0.0.1
Environment=PORT=8787
Environment=MACENG_SERVER_TOKEN=ganti-token-panjang
EnvironmentFile=-/opt/upload-maceng/server.env
Restart=always
User=uploadmaceng

[Install]
WantedBy=multi-user.target
```

6. Di ekstensi **Pengaturan → Processing server**, isi URL `https://upload-api.maceng.my.id` dan token yang sama, lalu **Save** (browser akan meminta izin host untuk origin baru) dan **Test connection**.
7. Batasi firewall: hanya 443 publik; port 8787 tetap lokal di belakang proxy.

## Catatan keamanan

- Method ada di server ini (terutama `server/core.mjs` + `src/patcher.js`, `src/meta.js`, `src/hdr.js`, `src/hdr-meta.js`, `src/webcodecs.js`). Jangan publikasikan repo/source server jika ingin menyembunyikan method.
- Selalu set `MACENG_SERVER_TOKEN` di VPS dan pakai HTTPS; tanpa token, siapa pun yang bisa mengakses URL dapat memakai server.
- Batas memori: proses patcher memuat input + output di RAM; sesuaikan `MACENG_MAX_UPLOAD_MB` dengan RAM VPS.
- `ffmpeg-static` membawa binary FFmpeg GPL/x264/x265; distribusi binary mengikuti lisensi FFmpeg/terkait (lihat `NOTICE`).
