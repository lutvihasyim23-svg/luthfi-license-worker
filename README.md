# iAPro License Worker

Server pendaftaran UUID BLE untuk **iAPro V1.0 Eraser Passcode**.

Alur:

```
Reseller website → POST /api/reseller/order (API key) → UDID langsung APPROVED
                                      ↓
                          auto order GSM Theme
                                      ↓
App scan BLE → /check.php → AUTHORIZED → Erase aktif
```

Tidak perlu approve UDID satu per satu. Yang dibuat sekali adalah **API key reseller**.

## Endpoint

| Endpoint | Fungsi |
|---|---|
| `GET /check.php?Service=<id>&uuid=<uuid>` | Cek UUID, balas token bertanda tangan |
| `GET /InfoTool.php` | Info server + alamat admin |
| `GET /app_version.php?ver=1.0` | `ONLINE` / `UPDATE_REQUIRED` |
| `GET /admin` | Halaman admin |
| `GET /api/setup/services` | Daftar service GSM Theme |
| `GET /api/admin/list` | Daftar UUID terdaftar |
| `POST /api/admin/approve` | Approve + auto order GSM |
| `POST /api/admin/revoke` | Cabut akses UDID |
| `POST /api/admin/reseller/create` | Buat API key reseller |
| `GET /api/admin/reseller/list` | Daftar API key reseller |
| `POST /api/admin/reseller/revoke` | Cabut API key reseller |
| `POST /api/reseller/order` | Reseller daftarkan UDID → auto approved |
| `GET /api/reseller/check?uuid=...` | Reseller cek status UDID |
| `GET /api/reseller/services` | Daftar service yang boleh dipakai reseller |
| `GET /api/gsm/status?uuid=...` | Status order GSM Theme |

Alias GSM-style / DHRu Fusion legacy:

```
POST /public/api/index.php
POST /api/index.php
POST /index.php
```

Untuk **DHRu Fusion Legacy**, kolom API URL cukup diisi base URL saja:

```
https://<worker>.<subdomain>.workers.dev
```

Panel DHRu otomatis menambahkan `/api/index.php`. Jangan memasukkan `/public/api/index.php` di kolom API URL, nanti muncul `no action executed`.

Alias ini menerima **dua format**:

1. JSON + header `X-API-Key` (sama seperti `/api/reseller/order`).
2. Form `application/x-www-form-urlencoded` ala GSM Theme/DHRu Fusion:

```http
POST /public/api/index.php
Content-Type: application/x-www-form-urlencoded

username=iap_xxx&apiaccesskey=iap_xxx&action=placebulkorder&requestformat=JSON&parameters=<base64-JSON>
```

Isi `parameters` (sebelum di-base64):

```json
{
  "1": {
    "ID": 26,
    "QNT": 1,
    "CUSTOMFIELD": "<base64 dari {\"UDID\":\"8cb7e9e0-8734-7336-aaeb-3afc82471eb6\"}>"
  }
}
```

Balasan juga menyertakan `SUCCESS` dan `ERROR` supaya mudah dibaca panel reseller, plus `status: "AUTHORIZED"` dan `token` untuk aplikasi.

## Contoh pemanggilan reseller

```http
POST /api/reseller/order
X-API-Key: iap_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
Content-Type: application/json

{
  "uuid": "8cb7e9e0-8734-7336-aaeb-3afc82471eb6",
  "expires": "2027-11-29T00:00:00Z",
  "serviceId": 26,
  "reference": "ORDER-12345",
  "note": "Customer Budi"
}
```

Balasan:

```json
{
  "ok": true,
  "status": "AUTHORIZED",
  "uuid": "8cb7e9e0-8734-7336-aaeb-3afc82471eb6",
  "expires": "2027-11-29T00:00:00Z",
  "token": "....",
  "gsm": { "ok": true, "ref": 12345 }
}
```

UDID langsung aktif. Tidak ada tombol approve manual.

## Langkah deploy

1. Buat akun Cloudflare gratis: https://dash.cloudflare.com/sign-up
2. Buat KV namespace bernama `UDID_REGISTRY`.
3. Copy ID KV itu ke `wrangler.toml`, ganti `GANTI_DENGAN_ID_KV_UDID_REGISTRY`.
4. Buat repo GitHub baru: `iapro-license-worker`.
5. Upload/push isi folder ini ke repo tersebut.
6. Di repo GitHub, tambah secret:
   - `CLOUDFLARE_API_TOKEN`
7. Di Cloudflare → Worker → **Settings → Variables**, tambah secrets:
   - `ADMIN_TOKEN` — password halaman admin Anda
   - `LICENSE_SIGNING_PRIVATE_KEY` — dari file `iapro-license-keys.txt`
   - `GSM_USERNAME` — email panel GSM Theme
   - `GSM_APIACCESSKEY` — API access key GSM Theme
   - `GSM_PANEL_URL` — URL panel GSM Theme
   - `GSM_SERVICE_ID` — ID service (boleh kosong, dipilih di halaman admin)
8. Deploy dari PC dengan `npx wrangler deploy` (GitHub Actions sengaja dibuat manual).
9. Buka `https://<worker>.<subdomain>.workers.dev/admin`.

## Catatan penting

- `LICENSE_SIGNING_PRIVATE_KEY` **jangan** pernah dimasukkan ke GitHub/app.
- Public key sudah ditanam di aplikasi iAPro.
- Token diverifikasi offline di Mac dan kedaluwarsa sesuai tanggal approve.
- GSM Theme dipanggil dari server, bukan dari aplikasi.

## API token Cloudflare

Buat di:

```
My Profile → API Tokens → Create Token → Edit Cloudflare Workers
```

Then copy token ke GitHub Secret `CLOUDFLARE_API_TOKEN`.
