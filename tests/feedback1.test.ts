import { describe, it, expect, beforeAll } from 'vitest';
import request from './http';
import { app, resetDb, seedBasics, login, isoIn, uploadEjar, tenantBody, PASSWORD } from './helpers';
import { prisma } from '../src/server/lib/prisma';

/** Client feedback 1 (26/11/2026): rent types, spot states, Ejar copy, archive, reports, finance visibility. */
let ctx: Awaited<ReturnType<typeof seedBasics>>;
let admin: Record<string, string>;
let staff: Record<string, string>;
let staffId = '';

describe('feedback 1', () => {
  beforeAll(async () => {
    await resetDb();
    ctx = await seedBasics();
    admin = (await login()).auth;
    staff = (await login('staff@test.local')).auth;
    staffId = (await prisma.user.findUniqueOrThrow({ where: { email: 'staff@test.local' } })).id;
  });

  it('tenant form: short name and representative email / mobile are required', async () => {
    const res = await request(app).post('/api/tenants').set(admin).send({ nameAr: 'بدون بيانات' });
    expect(res.status).toBe(422);
    expect((await request(app).post('/api/tenants').set(admin).send(tenantBody('شركة جديدة', 'NEWCO'))).status).toBe(201);
  });

  let contractId = '';
  it('free extras cost nothing and show as their own map category', async () => {
    const res = await request(app)
      .post('/api/contracts')
      .set(admin)
      .send({
        tenantId: ctx.tenant.id, startDate: isoIn(-10),
        spots: [{ spotId: ctx.spots[0].id, kind: 'INCLUDED' }, { spotId: ctx.spots[1].id, kind: 'PAID' }, { spotId: ctx.spots[2].id, kind: 'FREE', annualPrice: 999 }],
        ejarNumber: '10425874963', ejarAttachmentId: await uploadEjar(admin),
      });
    expect(res.status).toBe(201);
    contractId = res.body.id;
    expect(Number(res.body.annualAmount)).toBe(6000); // only the paid extra
    const map = await request(app).get('/api/floors/B1').set(admin);
    const by = (l: string) => map.body.spots.find((s: { label: string }) => s.label === l).status;
    expect([by('1'), by('2'), by('3')]).toEqual(['RENTED_UNIT', 'RENTED_PAID', 'RENTED_FREE']);
    expect(map.body.stats.RENTED).toBe(3);
  });

  it('free-only contracts do not need the Ejar copy', async () => {
    const other = await request(app).post('/api/tenants').set(admin).send(tenantBody('مستأجر مجاني', 'FREE1'));
    const res = await request(app)
      .post('/api/contracts')
      .set(admin)
      .send({ tenantId: other.body.id, startDate: isoIn(0), allocations: [{ floorCode: 'YARD', quantity: 2, kind: 'FREE' }] });
    expect(res.status).toBe(201);
  });

  it('spot states need a reason, are not rentable, and are logged', async () => {
    const id = ctx.spots[4].id;
    const noReason = await request(app).patch(`/api/spots/${id}`).set(admin).send({ designation: 'ACCESSIBLE' });
    expect(noReason.body.error.code).toBe('REASON_REQUIRED');
    const ok = await request(app).patch(`/api/spots/${id}`).set(admin).send({ designation: 'ACCESSIBLE', statusReason: 'قرب المدخل' });
    expect(ok.status).toBe(200);
    expect(ok.body.isActive).toBe(false);
    const map = await request(app).get('/api/floors/B1').set(admin);
    expect(map.body.spots.find((s: { id: string }) => s.id === id).status).toBe('ACCESSIBLE');
    const detail = await request(app).get(`/api/spots/${id}`).set(admin);
    expect(detail.body.designationLog[0]).toMatchObject({ designation: 'ACCESSIBLE', reason: 'قرب المدخل' });
    // cannot be rented
    const rent = await request(app).post('/api/contracts').set(admin).send({ tenantId: ctx.tenant.id, startDate: isoIn(400), status: 'DRAFT', spots: [{ spotId: id }, { spotId: ctx.spots[5].id }] });
    expect(rent.status).toBe(400);
    // a rented spot cannot be reserved for civil defense
    const rented = await request(app).patch(`/api/spots/${ctx.spots[0].id}`).set(admin).send({ designation: 'CIVIL_DEFENSE', statusReason: 'test' });
    expect(rented.body.error.code).toBe('SPOT_RENTED');
  });

  it('financial data is hidden on the server for users without finance.view', async () => {
    await request(app).put(`/api/users/${staffId}/permissions`).set(admin).send({ permissions: [{ permission: 'finance.view', allowed: false }] });
    const c = await request(app).get(`/api/contracts/${contractId}`).set(staff);
    expect(c.status).toBe(200);
    expect(c.body.annualAmount).toBeNull();
    expect(c.body.spots.every((s: { annualPrice: unknown }) => s.annualPrice === null)).toBe(true);
    const dash = await request(app).get('/api/dashboard').set(staff);
    expect(dash.body.totals.annualRevenue).toBeNull();
    expect(dash.body.totals.occupied).toBeGreaterThan(0); // counts stay visible
    const settings = await request(app).get('/api/settings').set(staff);
    expect(settings.body.pricing).toBeNull();
    // the admin still sees everything
    expect(Number((await request(app).get(`/api/contracts/${contractId}`).set(admin)).body.annualAmount)).toBe(6000);
  });

  it('attachments: view / download follow the user permissions and are audited', async () => {
    const c = await request(app).get(`/api/contracts/${contractId}`).set(admin);
    const fileId = c.body.attachments[0].id;
    expect((await request(app).get(`/api/attachments/${fileId}`).set(staff)).status).toBe(200);
    await request(app).put(`/api/users/${staffId}/permissions`).set(admin).send({ permissions: [{ permission: 'attachments.view', allowed: false }, { permission: 'attachments.download', allowed: false }] });
    expect((await request(app).get(`/api/attachments/${fileId}`).set(staff)).status).toBe(403);
    expect((await request(app).get(`/api/attachments/${fileId}?download=1`).set(staff)).status).toBe(403);
    const view = await request(app).get(`/api/attachments/${fileId}`).set(admin);
    expect(view.headers['content-type']).toBe('application/pdf');
    expect(await prisma.auditLog.count({ where: { entity: 'ContractAttachment', entityId: fileId, action: 'VIEW' } })).toBeGreaterThan(0);
  });

  it('tenants with running contracts cannot be archived; contracts archive frees their spots', async () => {
    const blocked = await request(app).post('/api/tenants/archive').set(admin).send({ ids: [ctx.tenant.id], reason: 'test' });
    expect(blocked.body.error.code).toBe('TENANT_HAS_ACTIVE_CONTRACTS');
    const arch = await request(app).post('/api/contracts/archive').set(admin).send({ ids: [contractId], reason: 'إنهاء العلاقة' });
    expect(arch.body.archived).toBe(1);
    const list = await request(app).get('/api/contracts').set(admin);
    expect(list.body.items.some((x: { id: string }) => x.id === contractId)).toBe(false);
    const archived = await request(app).get('/api/contracts?archived=true').set(admin);
    expect(archived.body.items[0].id).toBe(contractId);
    const map = await request(app).get('/api/floors/B1').set(admin);
    expect(map.body.spots.find((s: { label: string }) => s.label === '1').status).toBe('AVAILABLE');
    // the record still exists for history
    expect(await prisma.contract.count({ where: { id: contractId } })).toBe(1);
    const ok = await request(app).post('/api/tenants/archive').set(admin).send({ ids: [ctx.tenant.id], reason: 'نقل خارج المبنى' });
    expect(ok.body.archived).toBe(1);
    expect((await request(app).get('/api/tenants').set(admin)).body.items.some((x: { id: string }) => x.id === ctx.tenant.id)).toBe(false);
    expect((await request(app).post(`/api/tenants/${ctx.tenant.id}/restore`).set(admin).send({})).status).toBe(200);
  });

  it('reports: filterable spots table, overview charts and Excel export', async () => {
    const spots = await request(app).get('/api/reports/spots?floor=B1&status=AVAILABLE').set(admin);
    expect(spots.status).toBe(200);
    expect(spots.body.rows.every((r: { status: string; floorCode: string }) => r.status === 'AVAILABLE' && r.floorCode === 'B1')).toBe(true);
    const yard = await request(app).get('/api/reports/spots?floor=YARD&kind=FREE').set(admin);
    expect(yard.body.rows[0]).toMatchObject({ unnumbered: true, quantity: 2, kind: 'FREE' });
    const overview = await request(app).get('/api/reports/overview').set(admin);
    expect(overview.body.byFloor.length).toBeGreaterThan(0);
    const xlsx = await request(app).get('/api/reports/spots.xlsx?lang=ar&floor=B1').set(admin);
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
  });

  it('department templates pre-fill role and permissions', async () => {
    const res = await request(app)
      .post('/api/users')
      .set(admin)
      .send({ email: 'guard@test.local', name: 'Guard', role: 'STAFF', password: PASSWORD, department: 'SECURITY' });
    expect(res.status).toBe(201);
    const perms = await request(app).get(`/api/users/${res.body.id}/permissions`).set(admin);
    const allowed = (k: string) => perms.body.find((p: { permission: string }) => p.permission === k).allowed;
    expect(allowed('finance.view')).toBe(false);
    expect(allowed('attachments.view')).toBe(false);
    expect(allowed('contracts.create')).toBe(false);
    expect(allowed('spots.edit')).toBe(true);
  });
});
