# GrosirPro POS

## Mengaktifkan lisensi member satu perangkat

Lisensi member harus dikelola melalui Supabase Edge Function; jangan memberi akses langsung ke tabel `grosir_licenses`.

1. Di aplikasi, buka **Profil Toko & Cloud → SQL Setup**, salin skema terbaru, lalu jalankan di Supabase **SQL Editor**. Ini membuat fungsi klaim atomik dan menutup akses `anon`/`authenticated` ke tabel lisensi.
2. Pasang Supabase CLI, masuk dan tautkan ke proyek yang sama dengan aplikasi. Simpan PIN Owner sebagai secret server. Gunakan PIN acak yang kuat (disarankan 24 karakter atau lebih) dan masukkan PIN yang sama saat membuka fitur Owner:

   ```sh
   supabase login
   supabase link --project-ref <PROJECT_REF>
   supabase secrets set OWNER_PIN='ganti-dengan-pin-rahasia-yang-kuat'
   ```

3. Dari folder repository, deploy endpoint lisensi:

   ```sh
   supabase functions deploy licenses
   ```

   Edge Function memakai `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` yang disediakan otomatis oleh Supabase.
4. Di repository GitHub, buka **Settings → Pages** dan pilih **GitHub Actions** sebagai sumber deploy. Workflow `.github/workflows/pages.yml` akan menerbitkan `index.html` setiap kali perubahan masuk ke branch `main`. Pastikan URL Supabase dan publishable/anon key menunjuk ke proyek yang sama dengan Edge Function. Publishable/anon key boleh berada di HTML; **jangan** menaruh service-role key atau `OWNER_PIN` di HTML.

Tautan aktivasi membawa kode lisensi di fragment URL. Klaim pertama mengikat lisensi ke browser tersebut; tautan masih bisa dibuka ulang di browser yang sama, tetapi perangkat lain ditolak. Klaim ditulis atomik ke server, sehingga dua perangkat yang membuka tautan bersamaan tidak dapat sama-sama mengklaimnya. **Reset HP** memindahkan ikatan perangkat, sedangkan **Cabut** menonaktifkan lisensi.

Penguncian ini mencegah pemakaian ulang tautan pada browser/perangkat berbeda dalam penggunaan normal, tetapi HTML di browser tidak dapat membuktikan identitas fisik perangkat atau mencegah modifikasi JavaScript. Pengguna tingkat lanjut dapat menyalin data browser atau melewati gerbang UI; untuk ikatan identitas dan perlindungan data POS yang lebih kuat, aplikasi memerlukan akun member dan autentikasi pengguna dengan kebijakan RLS per member.
