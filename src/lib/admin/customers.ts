// Customers page (Order 44): plain shapes shared by the server reader and the screen.
export const CUSTOMER_PAGE_SIZE = 25;
export const CUSTOMER_STATUS_FILTERS = ["all", "active", "suspended", "deleted", "none"] as const;
/** "none" selects accounts whose status is not recorded (no My Profile record). */
export type CustomerStatusFilter = (typeof CUSTOMER_STATUS_FILTERS)[number];
/** Existing stored roles, in the same precedence as AdminRoleProvider. Display only. */
export const CUSTOMER_ROLE_PRIORITY = ["super_admin", "admin", "editor", "customer"] as const;
export type CustomerRole = (typeof CUSTOMER_ROLE_PRIORITY)[number];
export interface ProductCount {
  /** Records the customer started in this product, finished or not. */
  started: number;
  /** Confirmed completed orders among them. */
  completed: number;
}
export interface CustomerProducts { cards: ProductCount; live: ProductCount; video: ProductCount; books: ProductCount; other: ProductCount }
export interface CustomerCredits { bonus: number; purchased: number; reserved: number }
export interface CustomerRow {
  userId: string;
  role: CustomerRole;
  /** Name from My Profile; empty when none was given. */
  name: string;
  /** Registered e-mail from the sign-in record; empty when the account has none. */
  email: string;
  registeredAt: string | null;
  /** Recorded account status (active, suspended, deleted); null when no status is recorded. Never online presence. */
  status: string | null;
  /** The sign-in record itself is blocked. */
  signInBlocked: boolean;
  /** Current balances; zeros when the customer has no wallet yet, null when they could not be read. */
  credits: CustomerCredits | null;
  completedOrders: number | null;
}
export interface CustomersData { allowed: boolean; unavailable: boolean; total: number; page: number; rows: CustomerRow[] }
export interface CustomerDetails extends CustomerRow {
  hasProfile: boolean;
  language: string | null;
  emailConfirmed: boolean;
  activeDays: number | null;
  lastActivity: string | null;
  products: CustomerProducts | null;
}
export interface CustomerDetailsData { allowed: boolean; unavailable: boolean; customer: CustomerDetails | null }
