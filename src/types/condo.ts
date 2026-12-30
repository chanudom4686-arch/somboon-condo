// Types for Condo 674 Management System
// Version 2.40 - Add Building Debts / Liabilities tracker types

export type RoomType = 'ห้องเล็ก' | 'ห้องใหญ่' | 'ห้องคู่ (600)' | 'ห้องคู่ (1000)' | 'ห้องคู่ (800)' | 'small' | 'large';
export type RoomStatus = 'ปกติ' | 'ติดต่อไม่ได้' | 'ธนาคารยึด' | 'รอขาย' | 'normal' | 'uncontactable' | 'bank_seized' | 'pending_sale';
export type PrimaryPayer = 'เจ้าของ' | 'ผู้เช่า' | 'ทั้งคู่' | 'owner' | 'tenant' | 'both';
export type Language = 'ไทย' | 'อังกฤษ' | 'TH' | 'EN';
export type FollowupStatus = 'none' | 'line_notified' | 'phone_called' | 'overdue' | 'unclear_slip';
export type OwnerAdvanceDeductMode = 'full_bill' | 'common_fee_only';
export type DebtPlanStatus = 'active' | 'completed' | 'defaulted' | 'cancelled';

export interface DebtRestructurePlan {
  id: string;
  room_no: string;
  status: DebtPlanStatus | string;
  monthly_target_amount: number;
  original_debt_amount: number;
  waived_amount: number;
  remaining_debt_amount: number;
  start_period: string;
  approved_date?: string | null;
  approved_by_note?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DebtPlanLedgerItem {
  id: string;
  plan_id: string;
  room_no: string;
  ref_period?: string | null;
  entry_type: 'plan_created' | 'installment_paid' | 'extra_payment' | 'refund_cancel' | 'adjustment' | 'default_revert';
  amount: number;
  balance_after: number;
  note?: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface Room {
  room_no: string; // e.g. "001" to "195", or paired "064-065", "144-145", "164-165", "186-187"
  room_type: string; // 'ห้องเล็ก' | 'ห้องใหญ่' | 'ห้องคู่ (600)' | 'ห้องคู่ (1000)' | 'ห้องคู่ (800)'
  status: string; // 'ปกติ' | 'ติดต่อไม่ได้' | 'ธนาคารยึด' | 'รอขาย'
  primary_payer: string;
  owner_name: string;
  owner_phone: string;
  language: string;
  tenant_name: string;
  tenant_phone: string;
  line_user_id: string;
  common_fee_paid_until: string;
  common_fee_prepaid_credit?: number;
  owner_advance_credit?: number;
  owner_advance_deduct_mode?: OwnerAdvanceDeductMode | string;
  prepaid_credit: number;
  contribution_credit: number;
  latest_meter: number;
  outstanding_balance?: number;
  active_debt_plan?: DebtRestructurePlan | null; // Hydrated in-memory only; never send to rooms.update()
  note: string;
  created_at?: string;
  updated_at?: string;
}

export interface MeterLog {
  id: string;
  period: string; // "2026-11"
  room_no: string;
  prev_meter: number;
  curr_meter: number;
  units_used: number;
  water_amount: number;
  wastewater_amount: number;
  common_fee_amount: number;
  late_fee: number;
  special_items: number;
  special_items_note?: string | null;
  contribution_deducted: number;
  common_fee_prepaid_deducted?: number;
  owner_advance_deducted?: number;
  prepaid_deducted: number;
  wallet_deduction_committed?: boolean;
  debt_plan_id?: string | null;
  debt_installment_due?: number;
  debt_installment_paid?: number;
  debt_balance_before?: number | null;
  debt_balance_after?: number | null;
  debt_deduction_committed?: boolean;
  total_amount: number;
  paid_amount?: number;
  is_paid: boolean;
  is_late_payment?: boolean;
  paid_type: string | null;
  paid_timestamp: string | null;
  slip_url: string | null;
  meter_photo_url: string | null;
  line_push_status: string | null;
  is_verified?: boolean;
  followup_status?: FollowupStatus | string | null;
  followup_note?: string | null;
  note: string | null;
  invoice_no?: string | null;
  recorded_at: string;
}

export interface LineAutoReplyRule {
  id: string;
  keyword: string;
  match_type: 'exact' | 'contains' | string;
  reply_mode: 'custom_text' | 'system_bill' | 'system_receipt' | 'system_statement' | 'system_fund' | 'system_finance' | string;
  reply_text: string;
  reply_bubbles?: string[] | null;
  description?: string | null;
  is_active: boolean;
  sort_order: number;
  created_at?: string;
  updated_at?: string;
}

export interface WalletLedgerItem {
  id: string;
  room_no: string;
  wallet_type: 'contribution' | 'common_fee_prepaid' | 'owner_advance' | 'prepaid';
  entry_type: 'credit_in' | 'deduction' | 'refund' | 'transfer' | 'forfeit_on_sale' | 'adjustment';
  amount: number;
  balance_after: number;
  ref_period?: string;
  description_th?: string;
  description_en?: string;
  created_by?: string;
  created_at: string;
}

export interface CondoConfig {
  CONDO_NAME: string;
  ADMIN_PIN: string;
  CURRENT_BILLING_PERIOD: string;
  PUBLISHED_BILLING_PERIOD?: string;
  BILL_DUE_DAY: string;
  LATE_FEE_STOP_DAY?: string;
  BILL_CYCLE_START_DAY?: string;
  LATE_FEE_CUTOFF_TIME?: string;
  WATER_RATE_PER_UNIT: string;
  WASTEWATER_RATE_PER_UNIT: string;
  COMMON_FEE_BIG: string;
  COMMON_FEE_SMALL: string;
  LATE_FEE_DEFAULT: string;
  BANK_NAME: string;
  BANK_ACCOUNT_NO: string;
  BANK_ACCOUNT_NAME: string;
  PROMPTPAY_NO: string;
  BANK_QR_IMAGE_URL: string;
  DRIVE_FOLDER_ID: string;
  SLIP_FOLDER_ID: string;
  LINE_CHANNEL_ID: string;
  LINE_CHANNEL_SECRET: string;
  LINE_CHANNEL_ACCESS_TOKEN: string;
  LINE_GREETING_MESSAGE: string;
  RECEIPT_FOOTER_TEXT?: string;
  SHOW_PRINT_LINE_QR?: string; // 'true' | 'false'
  LINE_QR_IMAGE_URL?: string;
  BANK_QR_NOTE?: string;
  LINE_QR_NOTE?: string;
  INVOICE_FOOTER_NOTE?: string;
  LATE_FEE_MANUAL_LOCKS?: string;
  LAST_LATE_FEE_SYNC?: string;
  [key: string]: string | undefined;
}

export interface BillCalculationResult {
  room_no: string;
  formatted_room: string; // e.g. "674/001" or "674/64-65" (internal/admin/LINE)
  bill_room_no: string; // e.g. "674/1" or "674/64-65" (official address on bills/receipts)
  bill_invoice_no: string; // e.g. "674/1-2027-01"
  period: string;
  prev_meter: number;
  curr_meter: number;
  units_used: number;
  water_rate: number;
  water_amount: number;
  wastewater_rate: number;
  wastewater_amount: number;
  common_fee: number;
  late_fee: number;
  special_items: number;
  special_items_note: string;
  contribution_before: number;
  contribution_deducted: number;
  contribution_after: number;
  common_fee_prepaid_before: number;
  common_fee_prepaid_deducted: number;
  common_fee_prepaid_after: number;
  owner_advance_before: number;
  owner_advance_deducted: number;
  owner_advance_after: number;
  owner_advance_deduct_mode: OwnerAdvanceDeductMode;
  prepaid_before: number;
  prepaid_deducted: number;
  prepaid_after: number;
  regular_bill_amount: number;
  debt_plan_id?: string | null;
  debt_installment_due: number;
  debt_balance_before: number;
  debt_balance_after: number;
  outstanding_balance: number;
  total_amount: number;
  invoice_no: string;
  due_date: string;
  line_reg_code?: string;
}

export interface Transaction {
  id: string;
  tx_date: string;
  billing_period?: string;
  category: string;
  type: 'income' | 'expense' | 'รายรับ' | 'รายจ่าย' | string;
  amount: number;
  payment_method?: string | null;
  slip_url?: string | null;
  note?: string | null;
  fund_type: 'operating' | 'maintenance_fund' | string;
  room_no?: string | null;
  is_paid?: boolean;
  created_at?: string;
}

export type BuildingDebtType =
  | 'owner_advance'
  | 'contractor'
  | 'utility'
  | 'loan'
  | 'deposit'
  | 'other';
export type BuildingDebtCreditorType = 'room' | 'external';
export type BuildingDebtStatus = 'open' | 'closed';
export type BuildingDebtPaymentType = 'transfer' | 'cash' | 'bill_offset';

export interface BuildingDebt {
  id: string;
  debt_type: BuildingDebtType | string;
  title: string;
  creditor_type: BuildingDebtCreditorType | string;
  room_no?: string | null;
  creditor_name: string;
  original_amount: number;
  paid_amount: number;
  remaining_amount: number;
  status: BuildingDebtStatus | string;
  incurred_date: string;
  fund_type: 'operating' | 'maintenance_fund' | string;
  note?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface BuildingDebtPayment {
  id: string;
  debt_id: string;
  payment_date: string;
  ref_period?: string | null;
  payment_type: BuildingDebtPaymentType | string;
  amount: number;
  balance_after: number;
  transaction_id?: string | null;
  note?: string | null;
  created_by?: string | null;
  created_at: string;
}
