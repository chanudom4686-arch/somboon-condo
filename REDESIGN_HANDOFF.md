# คู่มือส่งมอบงานรีดีไซน์หน้าเว็บ (UI-Only Redesign Handoff Guide)

> **Baseline:** `v2.35-stable` (commit `a112265`)  
> **Repository:** `https://github.com/chanudom4686-arch/somboon-condo.git`  
> **Branch สำหรับทำงาน:** `redesign/admin-ui` *(ห้ามแก้และห้าม push ทับ `main` โดยตรง)*  
> **Tech Stack:** Next.js 16.4.6 (App Router + Turbopack) • React 19.3 • TypeScript 5 • Tailwind CSS v4 • Supabase • LINE Messaging API

---

## 1. เป้าหมายของงาน (Goal)

ปรับปรุง **หน้าตา การจัดวาง สี ฟอนต์ เมนู และประสบการณ์ใช้งาน (UI/UX)** ของระบบจัดการอาคารชุด สมบูรณ์คอนโดทาวน์ (674) ให้ใช้งานง่ายและทันสมัยขึ้น โดย **คงฟีเจอร์ โลจิกการคำนวณ การเชื่อมต่อฐานข้อมูล และ LINE OA ทั้งหมดไว้ครบ 100%**

---

## 2. กติกาเหล็กสำหรับ Antigravity (Strict Guardrails)

### 🚫 โซนห้ามแก้ไขเด็ดขาด (Read-Only Zone — Logic / Data / API)
- `src/utils/billing.ts` *(สูตรค่าน้ำ ค่าบำบัด ค่าปรับแบบ B, 2 กระเป๋าเงินฝาก, `formatBillRoomNo` `674/1` vs `formatRoomNo` `674/001`)*
- `src/utils/wallet.ts` *(ระบบตัดยอด/คืนยอดกระเป๋าเงินแบบ Idempotent)*
- `src/utils/lineTemplates.ts`
- `src/utils/promptpay.ts`
- `src/utils/watermark.ts`
- `src/types/condo.ts`
- `src/app/api/**` *(LINE webhook, LINE push, Cron ค่าปรับ)*
- **ห้ามรัน SQL / Migration หรือแก้ไข/ลบข้อมูลบน Supabase Production เด็ดขาด**

### ✅ โซนที่แก้ไขได้ (UI / Layout / Styling Zone)
- `src/app/globals.css` และ `src/app/layout.tsx`
- `src/app/page.tsx` *(แก้เฉพาะ JSX / Layout / Tailwind / Navigation — ต้องคง state, hooks, handlers, Supabase queries และ props ที่ส่งให้ modal ทั้งหมดครบ)*
- `src/app/meter/page.tsx`
- `src/components/*.tsx` *(แก้เฉพาะการจัดวาง/สไตล์ — ต้องคงปุ่ม, ฟอร์ม, ชื่อ props, และ handler เดิมครบ)*

### ⚠️ ข้อควรระวังพิเศษ (Print & Image Capture)
ห้ามทำให้ส่วนต่อไปนี้พังระหว่างรีดีไซน์:
1. **CSS `@media print`** ใน `PrintBills4PerA4.tsx` (ทั้งโหมด 4 ใบ/A4 และ 2 ใบ/A4) และ `MonthlyReportPrintModal.tsx`
2. **Container ที่ใช้ `html-to-image` (`toPng`) แปลงเป็นรูป PNG ส่ง LINE:**
   - `InvoiceA5Card.tsx` (`SingleRoomInvoiceA5Card` & `ConsolidatedInvoiceA5Card` — แนวตั้ง/แนวนอน)
   - `PaymentModal.tsx` (`receiptRef` — ใบเสร็จรายเดือน)
   - `BatchReceiptSendModal.tsx` (`hiddenReceiptRef` — ใบเสร็จกลุ่ม)
   - `RoomDetailModal.tsx` (`advanceInvoiceRef` & `advanceReceiptRef` — ใบแจ้งหนี้/ใบเสร็จล่วงหน้ารายปี)
   - ต้องคงขนาดความกว้างคงที่ (`width: 480px / 540px / 794px`), พื้นหลังสีขาว (`#ffffff`), และ `crossOrigin="anonymous"` บนรูป QR ไว้เสมอ

---

## 3. รายการฟีเจอร์ที่ต้องคงไว้ครบ 100% (Feature Preservation Checklist)

### Tab 1: 🔍 ตรวจมิเตอร์ & รูปถ่าย
- [ ] รายการห้อง + ตัวกรอง (ยังไม่จด, ไม่มีรูป, มีหมายเหตุ, >20 หน่วย, ยังไม่ยืนยัน, ผิดปกติ)
- [ ] เปิดดูรูปมิเตอร์ (`ZoomablePhotoViewer`), แก้เลขมิเตอร์แบบ Inline และปุ่มบันทึก + ข้ามห้องถัดไป (`Lightbox`)
- [ ] ปุ่มยืนยันตรวจสอบเฉพาะห้องปกติ (`handleVerifyAllReadLogs` — ข้ามห้องมีแจ้งเตือนไว้ตรวจเอง)
- [ ] `MeterReadingModal` สำหรับแอดมินจด/แก้ไขมิเตอร์พร้อมรูปถ่าย

### Tab 2: 🧾 ออกบิล / ส่วนลด / ส่ง LINE
- [ ] มุมมองรายห้อง & มุมมองจัดกลุ่มเจ้าของหลายห้อง
- [ ] `BillEditModal` (เพิ่ม/ลบรายการพิเศษ, ส่วนลด, ยอดหักสมทบ, แก้และล็อค/ปลดล็อคค่าปรับ)
- [ ] `BatchDeductionModal` (กำหนดยอดลดหย่อนสมทบทุนเป็นกลุ่ม)
- [ ] `PrintBills4PerA4` (พิมพ์ขาว-ดำ 4 ใบ/A4 และ 2 ใบ/A4, แสดง **`674/1`** + ชื่อเจ้าของห้อง, แยกบรรทัดหัก 2 กระเป๋า)
- [ ] `BatchInvoiceSendModal` (สร้างรูปบิล A5 แนวตั้ง/แนวนอน ส่ง LINE + Caption สั้น, รวมห้องของเจ้าของเดียวกันอัตโนมัติ)
- [ ] `ConsolidatedBillPreviewModal` (ดูตัวอย่าง/คัดลอก/ส่งบิลรวม)
- [ ] ปุ่มเปิด/ปิดปล่อยบิลรอบปัจจุบันทาง LINE OA (`PUBLISHED_BILLING_PERIOD`) และปุ่ม Export CSV

### Tab 3: 💰 รับชำระ & ออกใบเสร็จ
- [ ] `PaymentModal` (รับชำระเต็ม/บางส่วน, เกินยอดเข้า `prepaid_credit`, แก้ค่าปรับ, **ยืนยันตัดยอดจากเงินฝาก 0.00 บ.** โดยไม่สร้างรายรับ 0 บ. ซ้ำ, ตัดยอดกระเป๋าจริง, ส่งรูปใบเสร็จเข้า LINE + พิมพ์ A4)
- [ ] `MultiRoomPayModal` (รวมชำระหลายห้องในสลิปเดียว + ตัดยอดกระเป๋าจริง)
- [ ] `BatchReceiptSendModal` (ส่งรูปใบเสร็จกลุ่มเข้า LINE — กรองห้องที่ยังไม่ส่ง/ทั้งหมด, ใช้ `calculateBillWithAutoLateFee` พร้อมล็อกยอด)
- [ ] ปุ่มติดตามสถานะ (LINE แล้ว / โทรแล้ว / ค้างชำระ), สลับชำระล่าช้า, และปุ่ม **`↩️` ยกเลิกการชำระ** (`handleCancelPayment` — คืนยอดกลับเข้ากระเป๋าอัตโนมัติ)

### Tab 4: 🏢 ทะเบียนห้องชุด & สมทบทุน
- [ ] มุมมองรายห้อง (แสดงคอลัมน์ `เครดิตสมทบทุน`, `ส่วนกลางล่วงหน้า`, `เงินฝากจ่ายบิล` แยกครบ 3 คอลัมน์) & มุมมองจัดกลุ่มตามเจ้าของ
- [ ] `RoomDetailModal`:
  - ข้อมูลห้อง/ผู้เช่า/LINE + ซิงค์ข้อมูลไปยังทุกห้องของเจ้าของเดียวกัน
  - **3 กล่องกระเป๋าเงิน:** `contribution_credit` (สมทบทุน), `common_fee_prepaid_credit` (เฉพาะค่าส่วนกลาง + ประมาณจำนวนเดือน), `prepaid_credit` (หักทั้งบิล)
  - ปุ่มลัด **`6 เดือน` / `12 เดือน`**, เลือกวิธีชำระ (`โอน/สด`), ช่วงงวด
  - ปุ่มรับเงินแยก 3 กระเป๋า + เด้งใบเสร็จรับเงินล่วงหน้าทันที (ส่ง LINE + พิมพ์ A4)
  - ปุ่ม **`📄 ออกใบแจ้งหนี้ (ส่งให้ลูกบ้านก่อนโอน — ยังไม่รับเงิน)`** (พร้อม QR โอนเงิน/LINE OA, ไม่แก้ DB, `skipMeterLogStatus: true`)
  - ตารางประวัติการเคลื่อนไหวพร้อมปุ่ม **`🧾 ใบเสร็จ`** ย้อนหลังบนแถว `credit_in` (สลับ `โอนเงิน / เงินสด` ได้)
  - กล่องพับ **`✏️ ปรับแก้ยอดคงเหลือ / โอนย้ายกระเป๋า (Audit-Safe)`** (`adjustment` & `transfer`)
  - ปุ่มตัดเครดิตสมทบกรณีขาย/โอนห้องชุด

### Tab 5: 📊 บัญชี & รายงานส่งมอบนิติ
- [ ] `ExpenseModal` (บันทึกรายจ่าย/รายรับ)
- [ ] `MonthlyReportPrintModal` (รายงานติดประกาศรายเดือน & รายงานสรุปรายปี 12 เดือน)

### Tab 6: 📲 LINE OA & ตั้งค่าคีย์เวิร์ด
- [ ] `LineSystemMessageEditor` (แก้ไขข้อความเทมเพลตระบบ)
- [ ] `AdminLineLinkModal` (ผูก LINE ลูกบ้านโดยแอดมิน) และตารางกฎคีย์เวิร์ดตอบกลับอัตโนมัติ

### Tab 7: ⚙️ ตั้งค่าระบบ
- [ ] ค่าน้ำ/บำบัด/ค่าส่วนกลาง, วันตัดรอบ/หยุดปรับ/เริ่มรอบ/เวลาตัดรอบ (`BILL_DUE_DAY`, `LATE_FEE_STOP_DAY`, `BILL_CYCLE_START_DAY`, `LATE_FEE_CUTOFF_TIME`), ปุ่มซิงค์ค่าปรับอัตโนมัติ, บัญชีธนาคาร, QR Code, ข้อความท้ายบิล/ใบเสร็จ

### หน้าพนักงานจดมิเตอร์ (`/meter`)
- [ ] `src/app/meter/page.tsx` + `MeterReadingModal` (ใช้งานบนมือถือได้สะดวก)

---

## 4. การตั้งค่าเครื่อง & ความปลอดภัย (Environment Safety)

1. ดึงโค้ดและสลับไปยัง Branch สำหรับงานรีดีไซน์:
   ```powershell
   git clone https://github.com/chanudom4686-arch/somboon-condo.git
   cd somboon-condo
   git fetch --all
   git checkout redesign/admin-ui
   npm install
   ```
2. **ไฟล์ `.env.local`:**
   - **ห้าม commit `.env.local` ขึ้น GitHub** (อยู่ใน `.gitignore` แล้ว)
   - ในเครื่องทดสอบสำหรับรีดีไซน์ **ให้เว้น `LINE_CHANNEL_ACCESS_TOKEN` และ `LINE_CHANNEL_SECRET` เป็นค่าว่าง** เพื่อป้องกันการเผลอส่ง LINE หาลูกบ้านจริง
   - ห้ามกดปุ่มบันทึกชำระ/ปรับยอด/ลบข้อมูลจริงบนฐานข้อมูล Production ระหว่างปรับหน้าตา

---

## 5. ขั้นตอนตรวจก่อนส่งงาน (Verification & Pull Request)

ก่อน push และเปิด PR ทุกครั้ง ต้องรันคำสั่งต่อไปนี้และผ่านทั้งหมด:
```powershell
npx tsc --noEmit
npm run build
```
*(หากมีสคริปต์ทดสอบในเครื่อง เช่น `scratch/verify_wallets_and_bills.ts` และ `scratch/verify_late_fee.ts` ให้รันด้วย)*

จากนั้นส่งงานขึ้น Branch และเปิด Pull Request เข้า `main`:
```powershell
git add <files-changed>
git commit -m "style(ui): redesign admin interface"
git push -u origin redesign/admin-ui
```
เปิด **Pull Request** (`redesign/admin-ui` → `main`) บน GitHub เพื่อให้ Vercel สร้างลิงก์ **Preview Deployment** แยกให้เจ้าของโปรเจกต์ตรวจสอบก่อนกด Merge

---

## 6. การย้อนกลับเมื่อเกิดปัญหา (Rollback Plan)

- **ก่อน Merge:** ปิด Pull Request หรือลบ Branch `redesign/admin-ui` (เว็บจริงไม่ได้รับผลกระทบเลย)
- **หลัง Merge:** ใช้ `git revert` หรือย้อนกลับไปที่ Tag **`v2.35-stable`** (`a112265`)
- **ฉุกเฉินบนเว็บจริง:** Vercel Dashboard → **Deployments** → เลือกเวอร์ชันเดิม → **Instant Rollback**

---

## 7. Prompt พร้อมส่งให้ Antigravity ของแอดมินอีกคน

คัดลอกข้อความด้านล่างวางเริ่มแชตใหม่ใน Antigravity ได้เลย:

```text
อ่านไฟล์ REDESIGN_HANDOFF.md ในโปรเจกต์นี้ให้ครบก่อนเริ่มงาน
ฉันต้องการให้ช่วยรีดีไซน์หน้าตา UI/UX ของระบบให้ใช้งานง่าย สวยงาม และอ่านชัดเจนขึ้น
เงื่อนไขบังคับ:
1. ทำงานบน branch `redesign/admin-ui` เท่านั้น ห้ามแก้หรือ push ทับ `main`
2. ห้ามแก้ไขไฟล์ในโซน Read-Only (`src/utils/*`, `src/types/condo.ts`, `src/app/api/**`) และห้ามรัน SQL/Migration แก้ Supabase
3. คงฟีเจอร์ ปุ่ม ฟอร์ม handler และข้อควรระวัง `@media print` + `toPng` capture refs ไว้ครบ 100% ตาม checklist ใน REDESIGN_HANDOFF.md
4. ก่อนลงมือแก้โค้ด ให้เสนอแผนการรีดีไซน์ให้ฉันอนุมัติก่อน และหลังแก้เสร็จต้องรัน `npx tsc --noEmit` กับ `npm run build` ผ่าน 0 Error
```
