import bcrypt from 'bcryptjs';
import request from './http';
import { Role, Channel, SpotType } from '@prisma/client';
import { prisma } from '../src/server/lib/prisma';
import { handleApi } from '../src/server/handler';

/** kept for supertest-style call sites: request(app) */
export const app = handleApi;

export async function resetDb() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
}

export const PASSWORD = 'Passw0rd!test';

export async function seedBasics() {
  const hash = await bcrypt.hash(PASSWORD, 4);
  await prisma.user.createMany({
    data: [
      { email: 'admin@test.local', name: 'Admin', role: Role.ADMIN, passwordHash: hash },
      { email: 'owner@test.local', name: 'Owner', role: Role.OWNER, passwordHash: hash },
      { email: 'staff@test.local', name: 'Staff', role: Role.STAFF, passwordHash: hash },
    ],
  });
  const floor = await prisma.floor.create({ data: { code: 'B1', nameAr: 'البدروم الأول', nameEn: 'Basement 1', level: -1, officialCapacity: 6 } });
  await prisma.floor.create({ data: { code: 'YARD', nameAr: 'الساحة', nameEn: 'Yard', level: 10, kind: 'OUTDOOR', officialCapacity: 100 } });
  await prisma.spot.createMany({
    data: Array.from({ length: 6 }, (_, i) => ({ floorId: floor.id, label: String(i + 1), number: i + 1, type: SpotType.STANDARD, geometry: { points: [[0, 0], [1, 0], [1, 1]], cx: 0.5, cy: 0.5 } })),
  });
  await prisma.reminderRule.createMany({ data: [60, 30, 7].map((d) => ({ daysBefore: d, channels: [Channel.IN_APP, Channel.EMAIL] })) });
  const tenant = await prisma.tenant.create({ data: { nameAr: 'شركة الاختبار', nameEn: 'Test Co', code: 'TEST', email: 'tenant@test.local' } });
  const spots = await prisma.spot.findMany({ where: { floorId: floor.id }, orderBy: { number: 'asc' } });
  return { floor, tenant, spots };
}

export async function login(email = 'admin@test.local') {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  return { token: res.body.accessToken as string, auth: { Authorization: `Bearer ${res.body.accessToken}` } };
}

export const isoIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** A minimal valid PDF ("%PDF-" header) standing in for the Ejar contract copy. */
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

/** Uploads an Ejar PDF as the given user and returns its attachment id. */
export async function uploadEjar(headers: Record<string, string>) {
  const res = await request(app).post('/api/attachments').set(headers).attach('file', PDF, 'ejar.pdf');
  if (res.status !== 201) throw new Error(`upload failed: ${res.status} ${res.text}`);
  return res.body.id as string;
}

/** Valid tenant body (short name + representative email / mobile are required). */
export const tenantBody = (nameAr: string, code = nameAr.slice(0, 6)) => ({ nameAr, code, email: `${code.toLowerCase()}@test.local`, phone: '0500000000' });
