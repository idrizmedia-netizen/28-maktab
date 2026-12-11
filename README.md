# 28-maktab

28-maktabning rasmiy sayti va ichki platformasi (ogohlantirish xatlari, davomat, yangiliklar, ota-onalar kabineti).
Sayt: https://28maktab.uz

## Qismlar

| Qism | Fayl | Vazifasi |
|---|---|---|
| Ochiq sayt | `index.html` | Yangiliklar, tadbirlar, jamoa, yutuqlar, jadval, galereya, aloqa. Ota-onalar kabineti (`#/kabinet`) va xodimlar kirishi (`#/xodim`) |
| Platforma | `platforma.html` (`/platforma`) | Xodimlar uchun: ogohlantirish va boshqa xatlar, imzo, o'quvchilar bazasi, davomat, statistika, yangiliklar, faollik jurnali, sozlamalar |
| Server | `api/*.js` | Vercel funksiyalari (Firebase Admin + Telegram Bot API) |
| Qoidalar | `firestore.rules` | Firestore xavfsizlik qoidalari |

### `api/` funksiyalari

- `telegram-webhook.js` — Telegram bot: `/start`, kanalga obunani tekshirish, telefon raqamini ulash, «Tanishdim» tugmasi. Brauzerda ochilsa (GET), sozlamalarni tekshirish sahifasini ko'rsatadi (maxfiy kalitlarsiz).
- `parent.js` — ota-onalar kabineti: telefon raqami bo'yicha Telegramga bir martalik kod yuboradi, kod to'g'ri bo'lsa farzandning davomati va xatlarini qaytaradi.
- `send-parent-notice.js` — xatni ota-onaga Telegramda yuboradi.
- `news-telegram.js` — yangilikni Telegram kanaliga joylaydi/tahrirlaydi.
- `yangilik.js`, `rasm.js`, `sitemap.js` — yangilik sahifasi (ijtimoiy tarmoq ko'rinishi bilan), yangilik rasmi, sitemap.
- `seen.js` — ota-onaning QR orqali «Ko'rdim» tasdig'ini qabul qiladi (`letter_acks` ga yozadi; bitta IP dan 10 daqiqada 40 ta so'rov).
- `cron-daily.js` — **kuniga bir marta** (Toshkent vaqti bilan 10:00) Vercel Cron chaqiradi va `_tasks.js` dagi vazifalarni bajaradi: rejalashtirilgan yangiliklarni e'lon qilish, davomat xabarlari, ko'rilmagan xatlar eslatmasi, dushanba kuni zaxira; har oyning 1-sanasida oylik hisobot ham (`monthly-report.js`).
- `run-task.js` — Sozlamalardagi «Sinash / Hozir yuborish» tugmalari uchun (faqat asosiy admin va to'liq adminlar).
- `_tasks.js`, `_i18n.js` — avtomatik vazifalar mantig'i; ota-onalarga yuboriladigan hamma matnlar o'zbek va rus tillarida.
- `monthly-report.js` — oylik hisobot (kunlik cron o'zi chaqiradi).
- `_lib.js`, `_admin.js` — umumiy yordamchilar (Firebase Admin, Telegram).

## Muhit o'zgaruvchilari (Vercel → Settings → Environment Variables)

| Nomi | Majburiy | Izoh |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | ha | BotFather bergan token. `TELEGRAM_TOKEN` ham qabul qilinadi (ikkalasi bo'lsa, bir xil qiymat bo'lsin) |
| `TELEGRAM_WEBHOOK_SECRET` | ha | Webhook siri: faqat lotin harflari, raqam, `_` va `-`. `setWebhook` dagi `secret_token` bilan **aynan bir xil** bo'lishi shart |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | ha | Firebase xizmat hisobi kaliti (JSON yoki base64). Boshqa nomlar ham qabul qilinadi (`_admin.js`, `_lib.js` ga qarang) |
| `REQUIRED_CHANNEL` | yo'q | Majburiy obuna kanali (`@kanal_nomi`). Bo'sh bo'lsa, platformadagi «Telegram kanal nomi» olinadi. Bot kanalda **admin** bo'lishi kerak |
| `CRON_SECRET` | avtomatik vazifalar uchun | O'zingiz kiritadigan uzun tasodifiy qator. Vercel cron so'rovni shu qiymat bilan yuboradi. **Busiz kunlik vazifalar (eslatma, davomat xabari, zaxira, yangilik rejalashtirish, oylik hisobot) ishlamaydi** |
| `PARENT_SECRET` | yo'q | Ota-onalar kodlarini himoyalash kaliti. Bo'sh bo'lsa, bot tokeni ishlatiladi |

O'zgaruvchini o'zgartirgach, loyihani **qayta deploy** qiling (Deployments → ⋯ → Redeploy). Vercel o'zgarishni faqat yangi deploydan boshlab qo'llaydi.

## Telegram webhook

Botni birinchi marta ishga tushirishda va tokenni yoki sirni o'zgartirganda webhookni qayta o'rnating (brauzerda oching; `TOKEN` va `SECRET` ni haqiqiy qiymatga almashtiring, `<` `>` belgilarisiz):

```
https://api.telegram.org/botTOKEN/setWebhook?url=https://28maktab.uz/api/telegram-webhook&secret_token=SECRET&drop_pending_updates=true
```

Holatni tekshirish:

```
https://api.telegram.org/botTOKEN/getWebhookInfo
```

Javobdagi `url` to'lib turishi, `last_error_message` bo'sh bo'lishi kerak. Bot javob bermasa, odatda sabab: `url` bo'sh (webhook o'rnatilmagan), `401` (sir mos emas) yoki `301/302` (manzil `www` bilan). Sozlamalarning umumiy holatini `https://28maktab.uz/api/telegram-webhook` sahifasi ko'rsatadi.

Webhook manzilida `www.28maktab.uz` ishlatmang: `vercel.json` uni asosiy domenga yo'naltiradi, Telegram esa yo'naltirishga ergashmaydi.

## Firestore qoidalari

`firestore.rules` fayli Firebase Console'dagi joriy qoidalar bilan bir xil. O'zgartirsangiz, Console → Firestore Database → Rules orqali yoki `firebase deploy --only firestore:rules` bilan joylang. Qoidalardagi `news`, `audit_log`, `notify_log` bo'limlarini olib tashlamang: sayt va platforma ularga tayanadi.

Rollar: `owner` (asosiy admin), `full`, `viewer`, `homeroom` (sinf rahbari), `attendance` (davomat), `tletter` (o'qituvchi xatlari), `news` (yangilik yozuvchi: faqat sayt yangiliklarini yozadi, faqat o'zinikini tahrirlaydi va o'chiradi, o'z yangiligini Telegram kanaliga yubora oladi). Rol `admins/{email}` hujjatida saqlanadi. Yangilik yozuvchini Sozlamalar → Adminlar bo'limida qo'shasiz.

## Platforma imkoniyatlari (Sozlamalar bo'limida)

- **Watermark (suv belgisi):** xat orqasidagi xira yozuv yoki rasm (logotip). Yozuv/rasm, xiralik, kattalik va burchak sozlanadi. «Yangi xatlarga avtomatik qo'shilsin» yoqilsa, har bir yangi xatda belgi turadi; xat formasidagi «Watermark qo'shish» belgisi bilan har bir xat uchun alohida o'chirish mumkin. Chop etish, PDF va Telegramga yuborishda ham chiqadi. O'quvchi va o'qituvchi xatlarida ishlaydi. Watermark qo'shilishidan oldin yozilgan eski xatlarning belgisi yo'q, shuning uchun ular umumiy sozlamaga ko'ra chiqadi (yoqilgan bo'lsa, eski xatlar ham watermark bilan chop etiladi, ochiladi va PDF qilinadi). Xat forma orqali saqlanganda belgi aniq (yoqilgan yoki o'chirilgan) yoziladi va keyin umumiy sozlamaga bo'ysunmaydi.
- **O'quvchi raqamini tuzatish:** ism, sinf, telefon yoki ota-ona ismi bo'yicha qidiriladi. Raqam to'g'rilanib saqlansa, u bazada ham, shu o'quvchining (ism + sinf) barcha yozilgan xatlarida ham yangilanadi. «Xatlarida boshqa raqam bor» filtri ziddiyatlarni topadi. Yangi raqam botga ulanmagan bo'lsa, ota-ona botga `/start` yozib raqamini ulashi kerak.

- **Xatlar arxivi (Zaxira va arxiv):** xatlar bitta Firestore hujjatida turadi (chegarasi 1 MB). Kartada hajm o'lchagichi va o'quv yillari bo'yicha xatlar soni ko'rinadi. O'tgan o'quv yili (1-sentabrdan 31-avgustgacha) xatlari «Arxivga ko'chirish» bilan `m28_arch_<yil>` hujjatiga o'tadi: avval arxivga yoziladi, shundan keyingina faol ro'yxatdan olinadi (zaxira fayli ham yuklab olinadi). Arxivlangan xatlar jurnaldan, statistikadan va ota-onalar kabinetidan chiqadi; arxivda ko'rish, CSV yuklash va «Faolga qaytarish» mumkin. Joriy o'quv yili xatlari arxivlanmaydi. Arxivlangan xatlar «3 ta ogohlantirish» hisobidan ham chiqadi. Arxivni faqat asosiy admin va to'liq adminlar boshqaradi.
- **QR orqali «Ko'rdim» tasdig'i:** har bir yangi xatga tasodifiy yashirin belgi (`qt`) beriladi va xatdagi QR manziliga qo'shiladi (`#x=...&k=<belgi>`). Ota-ona QR ni skanerlab, ochilgan sahifada «✅ Ko'rdim, tanishdim» tugmasini bossa, `api/seen.js` buni `letter_acks` ga yozadi va xatlar jurnalida «👁 QR orqali ko'rdi» belgisi chiqadi. Belgisiz eski xatlarning QR kodi avvalgidek ishlaydi (faqat ma'lumot ko'rsatadi). Sahifa faqat ism va sanani ko'rsatadi, sabab va ota-ona ismini emas. Sinf rahbari jurnalda faqat o'z sinfini ko'radi.

- **Sinf bo'yicha taklifnomalar** (E'lonlar studiyasi → Ota-onalar yig'ilishi taklifnomasi): sinf tanlansa, har bir o'quvchiga ismi yozilgan alohida karta chiqadi (A4 da 8 tadan, sahifalar avtomatik), «Ota-ona imzosi» joyi bilan. «QR «Ko'rdim» tasdig'ini faollashtirish» tugmasi har bir o'quvchi uchun shaxsiy belgi yaratadi (`invite_tok/<belgi>`, belgi `PARENT_SECRET` (bo'sh bo'lsa bot tokeni) bilan HMAC qilinadi, shuning uchun qayta bosilsa o'zgarmaydi va chop etilgan kartalar ishlayveradi). QR ni skanerlagan ota-ona `#iv=<belgi>` sahifasida o'quvchi ismi va yig'ilish ma'lumotini ko'radi va «Ko'rdim» tugmasini bosadi. «Kim ko'rdi» tugmasi ro'yxatni ko'rsatadi. Server amallari `api/seen.js` ichida (`iv_issue`, `iv_status`, `iv_check`, `iv_ack`), alohida funksiya fayli qo'shilmagan (Vercel Hobby: 12 ta chegara). `invite_tok` ga faqat server kiradi, Firestore qoidalarini o'zgartirish shart emas.
  - **Botga yuborish:** `iv_send` ro'yxatdagi telefon bo'yicha `telegram_links` dan ota-onani topadi va ota-ona tilida xabar + «✅ Ko'rdim» tugmasini yuboradi (`telegram-webhook.js`: `iv|<belgi>`). Botga ulanmaganlar, raqami yo'qlar va yuborilmaganlar ro'yxatda alohida belgilanadi.
  - **Doimiy ro'yxat:** berilgan taklifnomalar `invite_meets/<mid>` va `invite_tok/<belgi>` da qo'lda o'chirilmaguncha saqlanadi (🗑 faqat asosiy admin). Ko'rganlar / ko'rmaganlar filtri, CSV (Excel) va ismlarni nusxalash bor. Sinf rahbari faqat o'z sinfini ko'radi.
  - Xatlar → «Xat turi» dan «Ota-onalar yig'ilishi taklifnomasi» olib tashlandi (eski xatlar ochilsa, tur avtomatik qaytadi).
- **Dizaynlar** (E'lonlar studiyasi): taklifnomadan tashqari barcha bo'limlarda (Eng yaxshilar, Sertifikat, Minnatdorchilik xati, Chorak natijalari, Bayram e'lonlari) umumiy «Dizayn» ro'yxati bor: Oltin ramka (standart), Zamonaviy (ko'k chiziq), Tun (to'q ko'k, oltin yozuv), Yashil (yumaloq ramka), Bordo va oltin, Tepada ko'k polosa va Klassik (eski ko'rinish). Sertifikatda alohida maket ishlatiladi (muhr, chap panel), o'quvchi surati bo'lsa emblema o'rniga chiqadi. Sertifikatdagi «Sabab» 300 belgigacha, uzun bo'lsa shrift avtomatik kichrayadi. Tanlov qoralamada saqlanadi. Mavzular CSS'da `.egp.th1`…`.th6` (portret) va `.cz1`…`.cz6` (sertifikat; 4 va 5 — 2-maket rang varianti); ikkala CSS nusxasi (sahifa va `EG_CSS`) bir xil bo'lishi kerak.
- **Taklifnoma: javob va eslatma.** Ota-ona botda yoki QR sahifasida «🙋 Kelaman / 🙅 Kela olmayman» ni bosadi (javobni o'zgartirishi mumkin; javob ham «ko'rdi» hisoblanadi). Ota-onalar kabinetida ham «Yig'ilish taklifnomalari» bo'limi bor. Platformada har bir o'quvchi yonida javob va «☐ Keldi» tugmasi (yig'ilishda kim kelganini sinf rahbari belgilaydi), hisoblagichlar va filtrlar (ko'rgan, kelaman, kelmaydi, javob yo'q, keldi), CSV'da ham shu ustunlar. Kunlik cron (`invites` vazifasi, `api/_tasks.js`) yig'ilishi ertaga yoki bugun bo'lgan taklifnomalar bo'yicha ko'rmagan va javob bermagan ota-onalarga botda bir martagina eslatma yuboradi (har taklifnomada «avto eslatma» belgisi bilan o'chiriladi). Qo'lda: Sozlamalar → Avtomatik → «Taklifnoma eslatmasi».
- **Oylik PDF hisobot** (`api/monthly-report.js`, `api/_pdf.js`, `api/_fontdata.js`, kutubxona `pdfkit`): har oyning 1-sanasida o'tgan oy bo'yicha ko'rsatkichlar, sinflar va xat turlari diagrammasi, sabablar jadvali, kunlar bo'yicha grafik PDF bo'lib hisobot raqamiga ketadi (PDF tuzilmasa, avvalgidek matn). Shrift PDF ichiga `_fontdata.js` orqali joylanadi (DejaVu Sans qismi), tashqi fayl kerak emas. Qo'lda: Sozlamalar → Avtomatik → «Oylik PDF hisobotni hozir yuborish» (shu oyning bugungacha bo'lgan holati).
- **Xat va davomat dizaynlari.** Xat formasida «Xat dizayni» (klassik, ramka, ko'k/yashil/bordo sarlavha), davomat jadvalida «Dizayn» ro'yxati (klassik, ko'k, yashil, bordo): chop etishda va PDF'da ishlaydi, tanlov shu qurilmada saqlanadi.
- **Saytga e'lon.** Studiyadan «Saytda e'lon qilish» sahifalarni tanlangan dizaynda rasmga aylantiradi, shuning uchun yangi dizaynlar saytda ham shunday chiqadi.
- **O'quvchilar kengashi** (Xatlar menyusi → «O'quvchilar kengashi», `platforma.html`): `kengash_oflayn.html` asosida. Sinflar jadvali (telefonda sinf kartalari ko'rinishida), maktablar bo'yicha umumiy jadval, saylanganlar, qidiruv, maktablar/yo'nalishlar/sinflarni sozlash. Ma'lumot shu qurilmada (`kengash_v1`) va bulutda (`adminonly/kengash`, to'liq admin yozadi) saqlanadi, oxirgi o'zgartirilgan nusxa yutadi. «⬇️ Yuklab olish»: maktab kengashi (tanlangan yoki hamma maktablar), sinf nomzodlari (tanlangan yoki hamma sinflar) PDF (7 dizaynning istalganida) va Excel (CSV) ko'rinishida, to'liq zaxira (JSON). Eski offlayn fayldagi ma'lumotni ko'chirish: eski faylda «Faylga saqlash», platformada «Fayldan ochish».
- **Studiya telefonda.** Sahifa oldindan ko'rinishi ekran kengligiga avtomatik moslanadi (`egFitZoom`, `--egz`/`--egzl`), g'oliblar qatori telefonda ixcham kartochka, tugmalar va maydonlar barmoq uchun kattalashtirilgan (16 px, 44 px).
- **Til (o'zbek / rus):** ota-onalar kabineti (`#/kabinet`), QR sahifasi va Telegram bot ikki tilda. Bot birinchi `/start` da tilni so'raydi (`/til` bilan o'zgartiriladi); ota-ona xabarlari, eslatma, davomat xabari va xat bildirishnomalari shu tilda boradi. Kabinet va QR sahifasida tugma bilan almashtiriladi, brauzer tili rus bo'lsa, avtomatik rus tilida ochiladi.
- **Sabab shablonlari:** Sozlamalar → Maktab da maktab bo'yicha umumiy shablonlar (ogohlantirish uchun qo'shimcha, minnatdorchilik, taklifnoma, chaqiruv uchun tayyor matnlar); xat yozishda «Tayyor sabablar» ro'yxatida chiqadi.
- **Chaqiruv va taklifnomada javob:** QR sahifasida «Kelaman / Kela olmayman» (izoh bilan); javob jurnalda ko'rinadi.
- **Xavf guruhi va hisobotlar** (Statistika): davr bo'yicha 3 va undan ko'p ogohlantirish olganlar, sinflarni taqqoslash (har 100 o'quvchiga), Excel va PDF yuklash.

- **Chorak ta'tillari** (Sozlamalar → Ta'tillar): nomi, boshlanish va tugash sanasi (`publicinfo/breaks`). Ochiq «Jadval» sahifasida ta'tillar ro'yxati (hozir davom etayotgani, necha kundan keyin boshlanishi) chiqadi, ta'til paytida tepada «Hozir ta'til» xabari ko'rinadi.
- **Amal qiladigan qo'ng'iroq jadvali:** har bir jadvalda «Hozir shu jadval amal qilsin» belgisi bor. Belgilangan jadval sana davridan ustun turadi (har smena uchun bittadan). Belgilanmasa, jadval sana davriga qarab avtomatik tanlanadi.
- **Dars jadvalida o'qituvchi:** bir sinfda fan ikkinchi marta yozilsa, bo'sh o'qituvchi katagi shu fanning oldingi o'qituvchisi bilan o'zi to'ldiriladi (yozilgan ism o'zgarmaydi). Platformadagi «Saytda o'qituvchi ismini ko'rsatish» belgisi ochiq «Jadval» sahifasida ismlarni ko'rsatadi yoki yashiradi (tashrif buyuruvchida bunday tugma yo'q). Bu faqat ko'rinishni boshqaradi, ma'lumot `publicinfo/lessons` da saqlanadi.
- **Ta'til paytida jadval yashirinadi:** bugungi sana e'lon qilingan ta'til davriga tushsa, ochiq «Jadval» sahifasida dars va qo'ng'iroq jadvali ko'rinmaydi, o'rniga «Hozir ta'til, darslar ... kuni qayta boshlanadi» xabari turadi. Ta'til tugagach jadval o'zi qaytadi (qo'lda hech narsa qilish shart emas).

## Avtomatik vazifalar (har kuni soat 10:00, Toshkent vaqti)

`vercel.json` dagi bitta kunlik cron (`0 5 * * *`, 05:00 UTC) `/api/cron-daily` ni chaqiradi. Hammasi Sozlamalar → «Hisobot va avtomatik xabarlar» da yoqiladi/o'chiriladi va u yerda qo'lda sinab ko'rish mumkin («Sinash» hech narsa yubormaydi, faqat nechta xabar ketishini hisoblaydi). Cron kuniga bir marta ishlagani uchun vaqtlar kun aniqligida (bugungi 10:00 gacha belgilanganlar shu paytda bajariladi).

- **Ko'rilmagan xatlar eslatmasi:** ota-ona xatni Telegramda «Tanishdim» yoki QR orqali «Ko'rdim»/javob bilan tasdiqlamasa (va sinf rahbari qo'lda «topshirildi» deb belgilamagan bo'lsa), N kundan keyin bot ota-onaga qayta eslatadi (eng ko'pi bilan 1–3 marta, minnatdorchilik xatlariga eslatma yo'q, 45 kundan eski xatlarga ham). Telegramga ulanmagan ota-onalarga yuborilmaydi. Jurnalda «Ko'rilmagan» filtri, hisoblagich va bosh sahifada ogohlantirish chiqadi.
- **Davomat xabari:** davomatda «Sz» (sababsiz), «Kas» (kasal), «Sb» (sababli) belgilangan o'quvchining ota-onasiga xabar (ixtiyoriy: «Kch» kechikish ham). Kecha va bugun uchun, har bir o'quvchi uchun kuniga bitta xabar. Ota-ona botga `/toxtat` deb yozib xabarlarni to'xtatishi, `/yoqish` bilan qayta yoqishi mumkin.
- **Haftalik zaxira:** har dushanba barcha xatlar, o'qituvchi xatlari, imzolar, baza, davomat, arxiv va sozlamalar JSON fayl bo'lib «Hisobot raqami»ga Telegramda yuboriladi (shu raqam botga ulangan bo'lishi kerak). Fayl platformadagi mavjud «Zaxiradan qo'shib tiklash» bilan mos.
- **Rejalashtirilgan yangiliklar:** yangilik formasida sana tanlab «Rejalashtirish» bosiladi; shu kuni 10:00 atrofida e'lon qilinadi va (belgi yoqilgan bo'lsa) Telegram kanalga rasmlari bilan joylanadi.
- **Oylik hisobot:** har oyning 1-sanasida o'tgan oy statistikasi Hisobot raqamiga yuboriladi.
- **Kengash saylovi** (`taskVotes`): muddati tugagan saylovni yopadi, g'olibni (ovoz teng bo'lmasa) saytdagi kengash sahifasiga va Telegram kanalga e'lon qiladi (faqat saylovda «avto e'lon» yoqilgan bo'lsa); boshlangan saylovga bulletinlarni yuboradi («boshlanganda avto yuborish» yoqilgan bo'lsa); oxirgi kunda ovoz bermaganlarga bir marta eslatadi.

## Ijtimoiy tarmoqlarda ko'rinish

Havola ulashilganda chiqadigan rasm: `og-default.png` (1200×630). Yangilikda rasm bo'lsa, o'sha rasm ishlatiladi.

## Yangi imkoniyatlar (haqiqiylik QR, ommaviy sertifikat, kengash, haftalik xabarlar, testlar)

- **Haqiqiylik QR kodi**: studiyada «Sertifikat» va «Eng yaxshilar» hujjatlariga QR qo'shiladi (`🔒 Haqiqiylik QR kodi`). Chop etish/PDF dan oldin server (`api/seen.js` → `cert_issue`, mantiq `api/_cert.js`) HMAC belgi beradi va `cert_tok` ga yozadi. QR `#/tekshirish/<belgi>` ga olib boradi, sahifa «Bu hujjat 28-maktab tomonidan berilgan» (yoki «topilmadi» / «bekor qilingan») deb ko'rsatadi. «📋 Berilgan hujjatlar» orqali hujjatni bekor qilish mumkin. Belgi `PARENT_SECRET` (yoki bot tokeni) bilan hosil bo'ladi: uni o'zgartirsangiz, eski QR kodlar topilmaydi.
- **Ommaviy sertifikat**: Sertifikat rejimida sinfni tanlab «🎓 hamma o'quvchiga sertifikat (PDF)» bosiladi (40 tadan oshsa bir nechta fayl).
- **Kengash natijalari saytda**: Kengash → Saylanganlar: surat qo'shish va «🌐 Saytda e'lon qilish» (`publicinfo/kengash`, sahifa `#/kengash`). Ism va surat ochiq bo'ladi, roziligini oling.
- **Kengash a'zosi sertifikati**: Saylanganlar → «🎓 Sertifikatlarni PDF qilish».
- **Onlayn ovoz berish** (`api/_vote.js`): Kengash → «🗳 Ovoz berish». Bulletenlar o'quvchining bazadagi raqamiga ulangan Telegramga boradi, bir o'quvchi — bir ovoz. Ovoz beruvchini bot ota-onaning raqami orqali taniydi.
- **Haftalik xabarlar** (`api/_tasks.js`): ota-onaga yakshanba, sinf rahbariga dushanba 10:00. Sozlamalar → Avtomatik xabarlar. Sinf rahbarining telefon raqami «Adminlar» bo'limida kiritiladi (`admins/<email>.phone`).
- **Bosh sahifa**: «Yaqin yig'ilishlar» kartasi qo'shildi.
- **Testlar**: `npm install` so'ng `npm test` (Node 18+). Firestore va Telegram soxta, internet kerak emas. Fayllar: `tests/`.

- **Saytdan onlayn ovoz berish (kengash saylovi).** Platforma → Kengash → «🗳 Ovoz berish» da saylov kartasidagi «🌐 Saytda ovoz berishni ochish» tugmasi saylovga `web: true` belgisini qo'yadi (yopish tugmasi va saylovni yopish tugmani o'chiradi). Belgi bor bo'lsagina saytda tugma chiqadi: bosh sahifada ogohlantirish, «O'quvchilar kengashi» sahifasida va alohida `#/ovoz` sahifasida «🗳 Ovoz berish». Tugma `t.me/<bot>?start=ov_<saylov>` ga olib boradi (bot nomi `getMe` dan, yoki `TELEGRAM_BOT_USERNAME`). Botda til, kanalga obuna va telefon raqamini ulash bosqichlari tugagach (`tg_chats/<chat>.pendPoll`), bot shu raqamga tegishli, saylovga huquqi bor (sinf bo'yicha) har bir o'quvchiga bittadan bulletin yuboradi; raqami bazada yo'q kishi ovoz bera olmaydi. Qoidalar avvalgidek: bir o'quvchi — bir ovoz, o'zgartirib bo'lmaydi. Ochiq `GET /api/seen?open=1` faqat saylov nomi va nomzodlar sonini qaytaradi (ism va shaxsiy ma'lumot yo'q). Ota-onalar kabineti o'zgartirilmagan. Yangi funksiya fayli qo'shilmagan (`api/seen.js` ichida).

- **Saylov muddati, e'lon, hisobot va eslatma.** Har bir saylovda (Kengash → Ovoz berish) boshlanish va tugash vaqti (Toshkent vaqti), «boshlanganda botga avto yuborish», «oxirgi kuni bir marta eslatish» va «yopilganda g'olibni saytga va kanalga avto e'lon qilish» belgilari bor (`kg_poll_cfg`). Ovoz berish tugash vaqtida aniq to'xtaydi (`isLive`), yopish, e'lon, avto yuborish va eslatish esa kunlik cron bilan bajariladi. Avto e'lon yoqilganda g'olib `adminonly/kengash` («Saylanganlar») va `publicinfo/kengash` (sayt) ga yoziladi (shu yo'nalishdagi avvalgi saylangan o'rniga, surati shu odamda qolsa saqlanadi), kanalga (`publicinfo/maktab.tgChannel`) faqat g'olib va ovoz bergan o'quvchilar soni yoziladi, boshqa nomzodlarning ovozi yozilmaydi. Teng ovozda yoki ovoz bo'lmasa hech narsa e'lon qilinmaydi: g'olibni qo'lda belgilash kerak. «📊 Ishtirok hisoboti» (`kg_poll_report`) sinflar bo'yicha foiz va ovoz bermaganlar ro'yxatini (CSV) beradi, kim kimga ovoz bergani ko'rsatilmaydi. «🔔 Eslatish» (`kg_poll_remind`) ovoz bermaganlarga bulletinni qayta yuboradi (6 soatda bir marta). Hammasi `api/_vote.js` ichida, yangi funksiya fayli qo'shilmagan.

- **Yangiliklar: arxiv, tasdiqlash, yutuq formasi, kartochka, ruscha nusxa, statistika, savol-javob, haftalik xulosa.**
  - *Sayt arxivi* (`index.html`): Yangiliklar sahifasida qidiruvga qo'shimcha «o'quv yili» (sentabrdan avgustgacha) va «oy» filtri.
  - *Tasdiqlash* (platforma → Yangiliklar): «Yangilik yozuvchi» roli yangi yangilikni o'zi e'lon qila olmaydi, «📨 Tasdiqlashga yuborish» bosadi (`status: draft`, `appr: pending`, istaklar `tgWant`/`wantAt`). Asosiy admin va to'liq adminlar ro'yxat boshida «✅ Tasdiqlash» (e'lon qilinadi, kerak bo'lsa kanalga joylanadi) yoki «↩️ Qaytarish» (izoh bilan) tugmalarini ko'radi. Yozuvchi allaqachon e'lon qilingan o'z yangiligini tuzata oladi. **Diqqat:** bu cheklov platforma interfeysida; Firestore qoidalari (Console) yozuvchiga `status: published` yozishga hamon ruxsat berishi mumkin. To'liq himoya uchun qoidalarda `news` yaratish/yangilash `appr` bo'lmaganda faqat `owner/full` ga ruxsat berilsin (repodagi `firestore.rules` fayli Console'dagidan qisqa, `news` bo'limi unda yo'q, shuning uchun uni o'zgartirmadim).
  - *🏆 Yutuq formasi*: ism, sinf, musobaqa, natija, surat va ota-ona roziligi belgisi bilan «Yutuq» turidagi yangilik yaratadi (yutuqlar sahifasida ko'rinadi), xohlasa kanalga joylaydi.
  - *🖼 Kartochka*: har bir yangilik uchun 1080×1080 PNG (logo, sarlavha, sana, rasm bo'lsa tepada); «Yangilikka muqova qilish» tugmasi uni birinchi rasm qiladi.
  - *🇷🇺 Ruscha nusxa*: muharrirda qo'lda kiritiladi (`news.ru = {title, body}`, avtomatik tarjima yo'q). Sayt sahifasida «🇷🇺 Русский» tugmasi (`/yangilik/<id>?lang=ru`), kanalga alohida post (`news-telegram` `action: postru`, `news.tgRu` da saqlanadi).
  - *📊 Statistika*: eng ko'p o'qilganlar, turi bo'yicha o'rtacha ko'rish, oylar bo'yicha soni. Faqat saytdagi `views` hisoblanadi; Telegram kanal ko'rishlarini Bot API bermaydi.
  - *❓ Savol-javob*: yangilik sahifasidagi «Savol berish» → `t.me/<bot>?start=q_<yangilik>`; keyingi xabar savol sifatida `news_q` ga yoziladi (kuniga 3 tagacha, 500 belgi), Hisobot raqami botga ulangan bo'lsa xabar boradi. Platformada savollar ro'yxati va javob (`nq_list`, `nq_reply`, `nq_done`, faqat owner/full); javob botga ketadi. Telefon raqami va o'quvchi faqat xodimga ko'rinadi.
  - *Haftalik xulosa* (`taskDigest`, sozlamalarda «Kanalga haftalik yangiliklar xulosasi», sukut bo'yicha o'chiq): dushanba 10:00 da oxirgi 7 kunning 5 tagacha eng muhim yangiligi (avval «Muhim», keyin ko'p o'qilgani) kanalga bitta xabarda; bir kunda bir marta (`cron_state/digest`).
  - Yangi yordamchi fayl `api/_news.js` (pastki chiziq bilan, funksiya hisobiga kirmaydi); bot nomi `api/_lib.js` dagi `botName()` dan olinadi.

- **Tavsiya bloki (bosh sahifa).** Platforma → Boshqaruv → Yangiliklar → «Tavsiya bloki» bo'limida bosh sahifadagi (hero blokidan keyin, yangiliklardan oldin) chiroyli kartani boshqarasiz (`publicinfo/promo`, boshqa bo'limlar kabi `items` ro'yxati). Maydonlar: sarlavha, belgi, matn, kichik izoh, tugma yozuvi, havola (faqat `https://`, yangi oynada `noopener noreferrer` bilan ochiladi), rang (ko'k/binafsha/yashil/oltin), ko'rinish boshlanishi va tugashi (ixtiyoriy), holati (yoqilgan/o'chirilgan). «＋ Blok qo'shish» Mezon (`https://mezon28.vercel.app/`) bilan to'ldirilgan blok qo'shadi. Bir vaqtda 3 tagacha blok ko'rinadi; o'chirilgan, sanasi mos kelmagan yoki havolasi `https://` bo'lmagan blok chiqmaydi. Firestore qoidalari o'zgarmagan (`publicinfo` ga yozish `isFull()`).

