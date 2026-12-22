// Admin → Overview: plain values read from the existing product and financial records.

export interface AdminMoneyAmount {
  currency: string;
  amount: string;
}

export interface AdminMoneyMetric {
  /** Used only when the verified answer is zero. */
  zeroCurrency: string;
  /** Different currencies stay separate and are never added together. */
  amounts: AdminMoneyAmount[];
}

export interface AdminOverviewData {
  activeOrders: number | null;
  completedOrders: number | null;
  registeredUsers: number | null;
  creditsSold: number | null;
  revenue: AdminMoneyMetric | null;
  costs: AdminMoneyMetric | null;
}

export const UNAVAILABLE_ADMIN_OVERVIEW: AdminOverviewData = {
  activeOrders: null,
  completedOrders: null,
  registeredUsers: null,
  creditsSold: null,
  revenue: null,
  costs: null,
};
