import { HardHat, KeyRound, SquareParking, Users, Warehouse, type LucideIcon } from 'lucide-react';

export type DepartmentKey = 'parking' | 'leasing' | 'hr' | 'warehouses' | 'maintenance';

/**
 * Departments of the building platform. Only parking is live today; the others are announced
 * ("coming soon") so users see where the platform is heading. Turning one on = set live + href.
 */
export const DEPARTMENTS: { key: DepartmentKey; icon: LucideIcon; live: boolean; href?: string; accent: string }[] = [
  { key: 'parking', icon: SquareParking, live: true, href: '/', accent: '#1446a0' },
  { key: 'leasing', icon: KeyRound, live: false, accent: '#0b7a75' },
  { key: 'hr', icon: Users, live: false, accent: '#6d4fc2' },
  { key: 'warehouses', icon: Warehouse, live: false, accent: '#b3622a' },
  { key: 'maintenance', icon: HardHat, live: false, accent: '#8c6a1f' },
];
