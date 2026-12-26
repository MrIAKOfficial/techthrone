/**
 * Typed workbook schema. Columns are addressed by this definition (key order =
 * column order), never by reading the header row.
 */

export type ColumnKind = "text" | "date" | "timestamp" | "int" | "bool" | "enum";

export interface Column<T> {
  kind: ColumnKind;
  values?: readonly string[];
  fallback?: string;
  /** Phantom field carrying the TypeScript type. */
  readonly __type?: T;
}

const col = {
  text: (): Column<string> => ({ kind: "text" }),
  date: (): Column<string> => ({ kind: "date" }),
  timestamp: (): Column<string> => ({ kind: "timestamp" }),
  int: (): Column<number> => ({ kind: "int" }),
  bool: (): Column<boolean> => ({ kind: "bool" }),
  enumOf: <const V extends readonly string[]>(values: V, fallback: V[number]): Column<V[number]> => ({
    kind: "enum",
    values,
    fallback,
  }),
};

export interface TableDef<C extends Record<string, Column<unknown>> = Record<string, Column<unknown>>> {
  name: string;
  /** Primary key column. Plain string so TableDef stays covariant in C. */
  key: string;
  columns: C;
  appendOnly: boolean;
  idPrefix?: string;
  idPad?: number;
}

function table<const C extends Record<string, Column<unknown>>>(def: TableDef<C>): TableDef<C> {
  return def;
}

export type RowOf<T> = T extends TableDef<infer C> ? { [K in keyof C]: C[K] extends Column<infer V> ? V : never } : never;

export const ACCOUNT_STATUSES = ["active", "suspended", "cancelled"] as const;
export const BILL_STATUSES = ["paid", "unpaid"] as const;
export const INVOICE_STATUSES = ["unpaid", "paid", "void"] as const;
export const PAYMENT_METHODS = ["easypaisa", "jazzcash", "bank", "cash", "other"] as const;
export const ROLES = ["owner", "manager", "collector", "viewer"] as const;
export const STAFF_STATUSES = ["active", "disabled"] as const;
export const CONNECTION_TYPES = ["fiber", "wireless", "cable", "dsl", "other"] as const;
/** monthly: same date next month (28–31 days). days: a fixed duration_days. */
export const BILLING_CYCLES = ["monthly", "days"] as const;
export const EXPENSE_CATEGORIES = ["parent_company", "hardware", "fuel", "salary", "rent", "utilities", "other"] as const;

export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
export type BillStatus = (typeof BILL_STATUSES)[number];
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export type Role = (typeof ROLES)[number];
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export const Customers = table({
  name: "Customers",
  key: "customer_id",
  appendOnly: false,
  idPrefix: "C-",
  idPad: 4,
  columns: {
    customer_id: col.text(),
    name: col.text(),
    whatsapp: col.text(),
    email: col.text(),
    address: col.text(),
    area: col.text(),
    package_id: col.text(),
    connection_type: col.text(),
    activated_on: col.date(),
    expires_on: col.date(),
    bill_status: col.enumOf(BILL_STATUSES, "paid"),
    last_invoice_no: col.text(),
    account_status: col.enumOf(ACCOUNT_STATUSES, "active"),
    joined_on: col.date(),
    notes: col.text(),
    request_id: col.text(),
    // Columns added later go after request_id: data is addressed by position.
    /** Day of month the term renews on (1–31); 0 = not yet known. */
    billing_day: col.int(),
    /** Set when a terminated customer with history is archived: hidden from lists, kept for records. */
    archived_on: col.date(),
    /** This customer's own monthly bill; 0 = the package's price. */
    monthly_price: col.int(),
  },
});

export const Packages = table({
  name: "Packages",
  key: "package_id",
  appendOnly: false,
  idPrefix: "PKG-",
  idPad: 3,
  columns: {
    package_id: col.text(),
    package_name: col.text(),
    speed: col.text(),
    base_price: col.int(),
    sell_price: col.int(),
    duration_days: col.int(),
    is_active: col.bool(),
    parent_company: col.text(),
    notes: col.text(),
    request_id: col.text(),
    billing_cycle: col.enumOf(BILLING_CYCLES, "monthly"),
  },
});

export const Invoices = table({
  name: "Invoices",
  key: "invoice_no",
  appendOnly: false,
  idPad: 5,
  columns: {
    invoice_no: col.text(),
    customer_id: col.text(),
    package_id: col.text(),
    package_name: col.text(),
    amount: col.int(),
    currency: col.text(),
    issued_on: col.date(),
    due_on: col.date(),
    period_from: col.date(),
    period_to: col.date(),
    status: col.enumOf(INVOICE_STATUSES, "unpaid"),
    token: col.text(),
    created_at: col.timestamp(),
    paid_on: col.date(),
    request_id: col.text(),
    /** The package line; amount = package_amount + Σ extra charges. 0 on older bills. */
    package_amount: col.int(),
    /** JSON [{"label":"Router repair","amount":500}]; negative amounts are discounts. */
    extra_charges: col.text(),
    /**
     * Set when service was activated before payment ("pay later"): the bill is
     * then an outstanding due, and paying it does not extend the term again.
     */
    credit_activated_on: col.date(),
    /** Paid so far, for bills paid in parts; balance = amount − amount_paid. */
    amount_paid: col.int(),
    /** Package cost booked against this bill's payments; blank = the package's base price. */
    cost: col.text(),
  },
});

export const Payments = table({
  name: "Payments",
  key: "payment_id",
  appendOnly: true,
  idPrefix: "PAY-",
  idPad: 6,
  columns: {
    payment_id: col.text(),
    customer_id: col.text(),
    invoice_no: col.text(),
    package_id: col.text(),
    amount: col.int(),
    base_price_at_payment: col.int(),
    sell_price_at_payment: col.int(),
    profit_at_payment: col.int(),
    method: col.enumOf(PAYMENT_METHODS, "other"),
    paid_on: col.date(),
    period_from: col.date(),
    period_to: col.date(),
    recorded_by: col.text(),
    reverses_payment_id: col.text(),
    notes: col.text(),
    request_id: col.text(),
  },
});

export const Expenses = table({
  name: "Expenses",
  key: "expense_id",
  appendOnly: true,
  idPrefix: "EXP-",
  idPad: 5,
  columns: {
    expense_id: col.text(),
    date: col.date(),
    category: col.enumOf(EXPENSE_CATEGORIES, "other"),
    parent_company: col.text(),
    amount: col.int(),
    related_package_id: col.text(),
    invoice_ref: col.text(),
    recorded_by: col.text(),
    notes: col.text(),
    request_id: col.text(),
  },
});

export const Staff = table({
  name: "Staff",
  key: "staff_id",
  appendOnly: false,
  idPrefix: "S-",
  idPad: 3,
  columns: {
    staff_id: col.text(),
    email: col.text(),
    name: col.text(),
    role: col.enumOf(ROLES, "viewer"),
    status: col.enumOf(STAFF_STATUSES, "disabled"),
    added_on: col.date(),
    notes: col.text(),
    request_id: col.text(),
    // Columns added later go after request_id: data is addressed by position.
    /** Set when a former staff member with recorded work is archived: hidden, cannot sign in. */
    archived_on: col.date(),
    /** Rights changed from the role's defaults, e.g. "+payments.reverse,-invoices.void". */
    permissions: col.text(),
  },
});

export const Settings = table({
  name: "Settings",
  key: "key",
  appendOnly: false,
  columns: {
    key: col.text(),
    value: col.text(),
    description: col.text(),
  },
});

export const AuditLog = table({
  name: "Audit_Log",
  key: "audit_id",
  appendOnly: true,
  idPrefix: "AUD-",
  idPad: 7,
  columns: {
    audit_id: col.text(),
    timestamp: col.timestamp(),
    actor_id: col.text(),
    actor_role: col.text(),
    action: col.text(),
    target_type: col.text(),
    target_id: col.text(),
    before_json: col.text(),
    after_json: col.text(),
    reason: col.text(),
    ip_hash: col.text(),
    request_id: col.text(),
  },
});

export type Customer = RowOf<typeof Customers>;
export type Package = RowOf<typeof Packages>;
export type Invoice = RowOf<typeof Invoices>;
export type Payment = RowOf<typeof Payments>;
export type Expense = RowOf<typeof Expenses>;
export type StaffMember = RowOf<typeof Staff>;
export type Setting = RowOf<typeof Settings>;
export type AuditEntry = RowOf<typeof AuditLog>;

export const TABLES = {
  customers: Customers,
  packages: Packages,
  invoices: Invoices,
  payments: Payments,
  expenses: Expenses,
  staff: Staff,
  settings: Settings,
  audit: AuditLog,
} as const;

export type TableName = keyof typeof TABLES;
export type TableRow<N extends TableName> = RowOf<(typeof TABLES)[N]>;

export const TABLE_NAMES = Object.keys(TABLES) as TableName[];

export function columnsOf(def: TableDef): string[] {
  return Object.keys(def.columns);
}

/** 0 → A, 25 → Z, 26 → AA */
export function columnLetter(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export const SETTING_DEFAULTS: Record<string, { value: string; description: string }> = {
  brand_name: { value: "TechThrone", description: "Shown on bills and in WhatsApp messages" },
  currency: { value: "PKR", description: "Currency code printed on bills" },
  invoice_prefix: { value: "INV", description: "Invoice number prefix, e.g. INV → INV-00042" },
  invoice_due_days: { value: "3", description: "Days after issue that a bill is due" },
  support_whatsapp: { value: "", description: "Support WhatsApp number (digits with country code)" },
  support_email: { value: "", description: "Support email printed on bills" },
  brand_tagline: { value: "", description: "Line under the brand name on bills, e.g. Powered by …" },
  payment_accounts: {
    value: "",
    description: "Accounts customers can pay into, one per line: Name | Account holder | Account number",
  },
  payment_methods: {
    value: "",
    description: "Extra payment instructions printed under the accounts, e.g. cash at the office",
  },
  bill_note: { value: "Thank you for staying connected.", description: "Footer note printed on bills" },
  app_url: { value: "", description: "Public base URL of this app, e.g. https://billing.example.com" },
};
