// The publishable key is meant to be public. What protects the data is the
// access rules in supabase/02_security.sql. Never put a secret key in this file.
export const SUPABASE_URL = 'https://rbxxvlrmcvrqentmctfb.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_h65WSAQnbio1n_nlmHZNKQ_U27itQKz';
export const ACCOUNTS_EMAIL = 'accounts@epsworldwide.in';

// Printed on invoices, receipts and payslips. An admin can change these in Settings.
export const COMPANY = {
  name: 'EPS Worldwide Integrated Logistics Pvt. Ltd.',
  address: 'Unit No. 186, Solaris-1, Saki-Vihar Road, Andheri East, Mumbai - 400072',
  state: 'Maharashtra',
  gstin: '27AAFCE0777J1ZE',
  pan: 'AAFCE0777J', cin: 'U60221MH2018PTC310559', msme: 'MH18D0175113', sac: '996812', gst_rate: 18,
  bank_name: 'IDFC FIRST Bank', bank_branch: 'Mulund (Mumbai)', bank_account: '10078883106',
  bank_ifsc: 'IDFB0040109', bank_swift: 'IDFBIN8BMUM',
  volumetric_divisor: 5000, big_amount: 100000,
};

export const TARGETS = {
  telecaller: { daily: { calls: 45, connected: 30, meetings: 2 }, weekly: { calls: 270, connected: 180, meetings: 12 }, monthly: { calls: 1080, connected: 720, meetings: 48 } },
  field_exec: { daily: { meetings: 1 }, weekly: { meetings: 5 }, monthly: { meetings: 20, nonbni: 20, bni_oto: 15, bni_lead: 20 } },
};
export const INCENTIVE_TIERS = [{ min: 100, pct: 25 }, { min: 90, pct: 20 }, { min: 75, pct: 15 }, { min: 60, pct: 10 }];

export const ROLES = { telecaller: 'Telecaller', field_exec: 'Field executive', orders: 'Orders', collections: 'Collections', accounts: 'Accounts', admin: 'Admin' };
