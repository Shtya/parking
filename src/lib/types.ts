export type Role = 'ADMIN' | 'OWNER' | 'STAFF';
/**
 * Live spot status on the map.
 *  RENTED_UNIT  مؤجّر مع الوحدة · RENTED_PAID مؤجّر مدفوع · RENTED_FREE إضافي غير مدفوع
 *  INACTIVE خارج الخدمة · ACCESSIBLE ذوي الاحتياجات · CIVIL_DEFENSE آليات الدفاع المدني
 */
export const SPOT_STATUSES = ['AVAILABLE', 'RENTED_UNIT', 'RENTED_PAID', 'RENTED_FREE', 'EXPIRING', 'EXPIRED', 'INACTIVE', 'ACCESSIBLE', 'CIVIL_DEFENSE'] as const;
export type SpotStatus = (typeof SPOT_STATUSES)[number];
export const RENTED_STATUSES: SpotStatus[] = ['RENTED_UNIT', 'RENTED_PAID', 'RENTED_FREE'];
export const RESERVED_STATUSES: SpotStatus[] = ['INACTIVE', 'ACCESSIBLE', 'CIVIL_DEFENSE'];
export type SpotType = 'STANDARD' | 'VIP' | 'OUTSIDE';
export const SPOT_KINDS = ['INCLUDED', 'PAID', 'FREE'] as const;
export type SpotKind = (typeof SPOT_KINDS)[number];
export type SpotDesignation = 'NONE' | 'OUT_OF_SERVICE' | 'ACCESSIBLE' | 'CIVIL_DEFENSE';
export type Department = 'LEASING' | 'FINANCE' | 'MANAGEMENT' | 'SECURITY';
export type ContractStatus = 'DRAFT' | 'ACTIVE' | 'RENEWED' | 'EXPIRED' | 'TERMINATED';
export type Channel = 'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'SMS';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  locale: string;
  phone: string | null;
  receiveReminders: boolean;
  department?: Department | null;
  isActive?: boolean;
  lastLoginAt?: string | null;
  /** password was set by an admin — must be replaced at first sign-in */
  mustChangePassword?: boolean;
}
export interface TenantRef {
  id: string;
  nameAr: string;
  nameEn: string | null;
  code: string | null;
}

export interface Geometry {
  points: [number, number][];
  cx: number;
  cy: number;
}

export type FloorStats = Record<SpotStatus, number> & {
  total: number;
  /** all rented (with unit + paid + free) */
  RENTED: number;
  /** out of service + accessible + civil defense */
  reserved: number;
  occupied: number;
  occupancyRate: number;
};

export interface Floor {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  level: number;
  kind: 'INDOOR' | 'OUTDOOR';
  svgPath: string | null;
  viewBox: [number, number, number, number] | null;
  /** null / "svg" = generated from DWG (inlined) · "image" = uploaded from the app */
  planKind?: string | null;
  /** visitor floor (2F): rented by the day */
  dailyRental?: boolean;
  officialCapacity: number | null;
  sourceFile: string | null;
  notes: string | null;
  stats?: FloorStats;
  allocatedUnnumbered?: number;
}

export interface SpotState {
  status: SpotStatus;
  kind?: SpotKind;
  daysLeft?: number;
  contract?: { id: string; number: string; startDate: string; endDate: string; status: ContractStatus; needsReview: boolean };
  tenant?: TenantRef;
}

export interface MapSpot extends SpotState {
  id: string;
  label: string;
  number: number | null;
  type: SpotType;
  geometry: Geometry | null;
  geometrySource: string | null;
  isActive: boolean;
  designation: SpotDesignation;
  statusReason: string | null;
  statusChangedAt: string | null;
  notes: string | null;
}

export interface FloorMap {
  floor: Floor;
  stats: FloorStats;
  spots: MapSpot[];
  allocations: { id: string; quantity: number; kind: SpotKind; contract: { id: string; number: string; endDate: string; tenant: TenantRef } }[];
}

export interface Contact {
  id: string;
  name: string;
  position: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  isPrimary: boolean;
  receiveReminders: boolean;
}

export interface TenantListItem extends TenantRef {
  /** عميل خارجي (events / visitors) */
  isExternal?: boolean;
  officeUnits: string | null;
  email: string | null;
  phone: string | null;
  minSpots: number;
  status: 'ACTIVE' | 'INACTIVE';
  primaryContact: Contact | null;
  activeContracts: number;
  spotCount: number;
  numberedSpots: number;
  unnumberedSpots: number;
  belowMinimum: boolean;
  needsReview: boolean;
  nextExpiry: string | null;
  daysToExpiry: number | null;
}

export interface ContractSpotLine {
  id: string;
  kind: SpotKind;
  annualPrice: string | null;
  spot: { id: string; label: string; type: SpotType; floor: { code: string; nameAr: string; nameEn: string } };
}
export interface AllocationLine {
  id: string;
  quantity: number;
  kind: SpotKind;
  annualPrice: string | null;
  floor: { code: string; nameAr: string; nameEn: string };
}

export interface Delivery {
  id: string;
  channel: Channel;
  recipient: string;
  recipientType: string;
  status: string;
  error: string | null;
  daysBefore: number | null;
  createdAt: string;
  sentAt: string | null;
  subject?: string | null;
  contract?: { number: string; tenant: { nameAr: string } } | null;
}

export interface Contract {
  id: string;
  number: string;
  tenantId: string;
  startDate: string;
  endDate: string;
  status: ContractStatus;
  /** ANNUAL = yearly · DAILY = visitor floor (2F), booked by the day */
  billing?: ContractBilling;
  /** null when the user may not see financial data (before VAT; whole period for DAILY) */
  annualAmount: string | null;
  vatAmount?: string | null;
  currency: string;
  needsReview: boolean;
  /** رقم العقد الإلكتروني في منصة إيجار */
  ejarNumber?: string | null;
  notes: string | null;
  terminatedAt: string | null;
  terminationReason: string | null;
  daysLeft: number;
  createdAt: string;
  tenant: TenantRef & { minSpots?: number };
  spots?: ContractSpotLine[];
  allocations?: AllocationLine[];
  renewedFrom?: { id: string; number: string } | null;
  renewedBy?: { id: string; number: string } | null;
  spotCount?: number;
  deliveries?: Delivery[];
  attachments?: Attachment[];
  hasEjar?: boolean;
  archivedAt?: string | null;
  archiveReason?: string | null;
}

export interface Attachment {
  id: string;
  kind: 'EJAR' | 'OTHER';
  fileName: string;
  size: number;
  mimeType: string;
  createdAt: string;
  uploadedBy: { id: string; name: string } | null;
}

export interface Paged<T> {
  total: number;
  page: number;
  pageSize: number;
  items: T[];
}

export type ContractBilling = 'ANNUAL' | 'DAILY';

export interface Settings {
  buildingName: { ar: string; en: string };
  currency: string;
  /** per spot per year; DAILY = per spot per day on the visitor floor */
  pricing: Record<SpotType | 'DAILY', number>;
  vatPercent: number;
  expiringThresholdDays: number;
  minSpotsPerTenant: number;
  ownerEmails: string[];
  contractNumberPrefix: string;
}

export interface ImportIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  row?: number;
  column?: string;
  tenant?: string;
}

export const PERMISSION_KEYS = [
  'contracts.create', 'contracts.update', 'contracts.renew', 'contracts.terminate', 'contracts.delete',
  'tenants.create', 'tenants.update', 'tenants.delete', 'spots.edit', 'imports.commit', 'settings.update',
  'finance.view', 'attachments.view', 'attachments.download',
] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export interface EffectivePermission {
  permission: PermissionKey;
  allowed: boolean;
  requiresApproval: boolean;
  approverId: string | null;
  /** approval chain, in order */
  approverIds?: string[];
  approver: { id: string; name: string; email: string } | null;
  source: 'role' | 'custom';
  locked: boolean;
  /** read permissions (finance / attachments) never need approval */
  read?: boolean;
}

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'FAILED';
export interface ApprovalPerson {
  id: string;
  name: string;
  email: string;
  role: Role;
}
export interface ApprovalRequest {
  id: string;
  permission: PermissionKey;
  method: string;
  routePath: string;
  params: Record<string, string>;
  body: Record<string, unknown>;
  summary: { ar: string; en: string };
  status: ApprovalStatus;
  requester: ApprovalPerson;
  approver: ApprovalPerson;
  decisionNote: string | null;
  decidedAt: string | null;
  error: string | null;
  createdAt: string;
  /** approval chain (in order) and the index of the current approver */
  chain?: string[];
  step?: number;
  chainPeople?: { id: string; name: string }[];
  history?: { userId: string; name: string; decision: 'APPROVED' | 'REJECTED'; note: string | null; at: string }[];
}

export interface ApprovalDetailRow {
  label: { ar: string; en: string };
  value: string | { ar: string; en: string };
}
export interface ApprovalDetails extends ApprovalRequest {
  details: {
    rows: ApprovalDetailRow[];
    spots?: { label: string; kind: SpotKind; price: number | null }[];
    quote?: { billing: ContractBilling; days: number; amount: number | null; vatPercent: number; vatAmount: number | null; totalWithVat: number | null } | null;
  };
}
