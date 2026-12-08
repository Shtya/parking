import { describe, it, expect, beforeAll, vi } from 'vitest';
import request from './http';
import { app, resetDb, seedBasics, login, isoIn, uploadEjar, tenantBody } from './helpers';
import { prisma } from '../src/server/lib/prisma';
import { emailChannel } from '../src/server/modules/notifications/channels';
import { SpotType } from '@prisma/client';

let ctx: Awaited<ReturnType<typeof seedBasics>>;
let admin: Record<string, string>;
let owner: Record<string, string>;
let staff: Record<string, string>;
let ids: { admin: string; owner: string; staff: string };
let visitor: { id: string }[];

describe('feedback 4', () => {
  beforeAll(async () => {
    await resetDb();
    ctx = await seedBasics();
    // the visitor floor (2F): rented by the day
    const f2 = await prisma.floor.create({ data: { code: '2F', nameAr: 'الدور الثاني', nameEn: 'Second Floor', level: 3, dailyRental: true } });
    await prisma.spot.createMany({ data: Array.from({ length: 4 }, (_, i) => ({ floorId: f2.id, label: String(i + 1), number: i + 1, type: SpotType.STANDARD })) });
    visitor = await prisma.spot.findMany({ where: { floorId: f2.id }, orderBy: { number: 'asc' } });
    admin = (await login()).auth;
    owner = (await login('owner@test.local')).auth;
    staff = (await login('staff@test.local')).auth;
    const users = await prisma.user.findMany({ select: { id: true, email: true } });
    const by = (e: string) => users.find((u) => u.email === e)!.id;
    ids = { admin: by('admin@test.local'), owner: by('owner@test.local'), staff: by('staff@test.local') };
  });

  describe('2nd-floor daily contracts', () => {
    let external: string;

    it('creates an external client without short name or office units', async () => {
      const res = await request(app).post('/api/tenants').set(admin).send({ nameAr: 'شركة فعاليات', email: 'events@test.local', phone: '0500000001', isExternal: true });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ isExternal: true, code: null });
      external = res.body.id;
      // a building tenant still needs the short name
      const internal = await request(app).post('/api/tenants').set(admin).send({ nameAr: 'مكتب', email: 'office@test.local', phone: '0500000002' });
      expect(internal.status).toBe(400);
      expect(internal.body.error.code).toBe('CODE_REQUIRED');
    });

    it('prices per spot per day, adds VAT and needs no Ejar or minimum', async () => {
      const res = await request(app)
        .post('/api/contracts')
        .set(admin)
        .send({ tenantId: external, billing: 'DAILY', startDate: isoIn(1), endDate: isoIn(3), spots: [{ spotId: visitor[0].id, kind: 'PAID' }, { spotId: visitor[1].id, kind: 'FREE' }] });
      expect(res.status).toBe(201);
      // 3 days × 200 for the paid spot, the free one costs nothing
      expect(Number(res.body.annualAmount)).toBe(600);
      expect(Number(res.body.vatAmount)).toBe(90);
      expect(res.body).toMatchObject({ billing: 'DAILY', endDate: expect.stringContaining(isoIn(3)) });
    });

    it('defaults a daily booking to one day and blocks overlapping bookings', async () => {
      const one = await request(app).post('/api/contracts').set(admin).send({ tenantId: external, billing: 'DAILY', startDate: isoIn(10), spots: [{ spotId: visitor[2].id }] });
      expect(one.status).toBe(201);
      expect(one.body.startDate.slice(0, 10)).toBe(one.body.endDate.slice(0, 10));
      expect(Number(one.body.annualAmount)).toBe(200);
      const clash = await request(app).post('/api/contracts').set(admin).send({ tenantId: ctx.tenant.id, billing: 'DAILY', startDate: isoIn(10), spots: [{ spotId: visitor[2].id }] });
      expect(clash.status).toBe(409);
    });

    it('keeps each floor to its own contract type', async () => {
      const annualOn2F = await request(app).post('/api/contracts').set(admin).send({ tenantId: ctx.tenant.id, startDate: isoIn(0), spots: [{ spotId: visitor[3].id }, { spotId: ctx.spots[5].id }], ejarNumber: '1', ejarAttachmentId: await uploadEjar(admin) });
      expect(annualOn2F.body.error.code).toBe('DAILY_FLOOR_SPOT');
      const dailyOnB1 = await request(app).post('/api/contracts').set(admin).send({ tenantId: ctx.tenant.id, billing: 'DAILY', startDate: isoIn(0), spots: [{ spotId: ctx.spots[5].id }] });
      expect(dailyOnB1.body.error.code).toBe('DAILY_FLOOR_ONLY');
      const externalAnnual = await request(app).post('/api/contracts').set(admin).send({ tenantId: external, startDate: isoIn(0), spots: [{ spotId: ctx.spots[4].id }, { spotId: ctx.spots[5].id }], ejarNumber: '1', ejarAttachmentId: await uploadEjar(admin) });
      expect(externalAnnual.body.error.code).toBe('EXTERNAL_DAILY_ONLY');
    });

    it('re-prices a daily booking when its days change and never renews it', async () => {
      const c = await prisma.contract.findFirstOrThrow({ where: { billing: 'DAILY', annualAmount: 600 } });
      const longer = await request(app).patch(`/api/contracts/${c.id}`).set(admin).send({ endDate: isoIn(5) });
      expect(longer.status).toBe(200);
      expect(Number(longer.body.annualAmount)).toBe(1000); // 5 days × 200
      const renew = await request(app).post(`/api/contracts/${c.id}/renew`).set(admin).send({});
      expect(renew.body.error.code).toBe('DAILY_NO_RENEW');
    });

    it('annual contracts carry VAT too', async () => {
      const res = await request(app)
        .post('/api/contracts')
        .set(admin)
        .send({ tenantId: ctx.tenant.id, startDate: isoIn(0), spots: [{ spotId: ctx.spots[0].id }, { spotId: ctx.spots[1].id }], ejarNumber: '10425874963', ejarAttachmentId: await uploadEjar(admin) });
      expect(res.status).toBe(201);
      expect(Number(res.body.annualAmount)).toBe(12000);
      expect(Number(res.body.vatAmount)).toBe(1800);
    });
  });

  describe('approval chain', () => {
    it('passes approver 1 → approver 2, then runs the action', async () => {
      const set = await request(app)
        .put(`/api/users/${ids.staff}/permissions`)
        .set(admin)
        .send({ permissions: [{ permission: 'contracts.create', allowed: true, requiresApproval: true, approverIds: [ids.owner, ids.admin] }] });
      expect(set.status).toBe(200);
      expect(set.body.find((p: { permission: string }) => p.permission === 'contracts.create')).toMatchObject({ approverIds: [ids.owner, ids.admin] });

      const held = await request(app).post('/api/contracts').set(staff).send({ tenantId: ctx.tenant.id, billing: 'DAILY', startDate: isoIn(20), spots: [{ spotId: visitor[3].id }] });
      expect(held.status).toBe(202);
      expect(held.body.request).toMatchObject({ approver: { id: ids.owner }, steps: 2 });
      const id = held.body.request.id;

      // full details for the approver: tenant, spots and the money with VAT
      const details = await request(app).get(`/api/approvals/${id}`).set(owner);
      expect(details.status).toBe(200);
      expect(details.body.details.spots).toEqual([expect.objectContaining({ label: '2F-4' })]);
      expect(details.body.details.quote).toMatchObject({ billing: 'DAILY', days: 1, amount: 200, vatAmount: 30, totalWithVat: 230 });
      expect(details.body.chainPeople.map((p: { id: string }) => p.id)).toEqual([ids.owner, ids.admin]);

      // step 1: the owner approves → moves to the admin, nothing created yet
      const step1 = await request(app).post(`/api/approvals/${id}/approve`).set(owner).send({ note: 'ok' });
      expect(step1.status).toBe(200);
      expect(step1.body).toMatchObject({ status: 'PENDING', step: 1, approverId: ids.admin });
      expect(await prisma.contract.count({ where: { spots: { some: { spotId: visitor[3].id } } } })).toBe(0);
      expect((await request(app).post(`/api/approvals/${id}/approve`).set(owner).send({})).status).toBe(403);

      // step 2: the admin approves → the contract is created
      const step2 = await request(app).post(`/api/approvals/${id}/approve`).set(admin).send({});
      expect(step2.status).toBe(200);
      expect(step2.body.status).toBe('APPROVED');
      expect(step2.body.history).toHaveLength(2);
      expect(await prisma.contract.count({ where: { spots: { some: { spotId: visitor[3].id } } } })).toBe(1);
    });

    it('a rejection at any step stops the request', async () => {
      const held = await request(app).post('/api/contracts').set(staff).send({ tenantId: ctx.tenant.id, billing: 'DAILY', startDate: isoIn(40), spots: [{ spotId: visitor[0].id }] });
      const id = held.body.request.id;
      const rej = await request(app).post(`/api/approvals/${id}/reject`).set(owner).send({ note: 'no' });
      expect(rej.body.status).toBe('REJECTED');
      expect((await request(app).post(`/api/approvals/${id}/approve`).set(admin).send({})).status).toBe(409);
    });
  });

  describe('passwords', () => {
    it('enforces the password rules and asks for a change at first sign-in', async () => {
      const weak = await request(app).post('/api/users').set(admin).send({ email: 'new@test.local', name: 'New User', role: 'STAFF', password: 'password1' });
      expect(weak.status).toBe(422);
      const ok = await request(app).post('/api/users').set(admin).send({ email: 'new@test.local', name: 'New User', role: 'STAFF', password: 'Temp#2026x' });
      expect(ok.status).toBe(201);
      expect(ok.body.mustChangePassword).toBe(true);

      const signIn = await request(app).post('/api/auth/login').send({ email: 'new@test.local', password: 'Temp#2026x' });
      expect(signIn.body.user.mustChangePassword).toBe(true);
      const auth = { Authorization: `Bearer ${signIn.body.accessToken}` };
      const blocked = await request(app).get('/api/contracts').set(auth);
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      expect((await request(app).get('/api/auth/me').set(auth)).status).toBe(200);

      const same = await request(app).patch('/api/auth/me').set(auth).send({ currentPassword: 'Temp#2026x', newPassword: 'Temp#2026x' });
      expect(same.body.error.code).toBe('SAME_PASSWORD');
      const changed = await request(app).patch('/api/auth/me').set(auth).send({ currentPassword: 'Temp#2026x', newPassword: 'Mine#2026ok' });
      expect(changed.status).toBe(200);
      expect(changed.body.mustChangePassword).toBe(false);

      const again = await request(app).post('/api/auth/login').send({ email: 'new@test.local', password: 'Mine#2026ok' });
      expect((await request(app).get('/api/contracts').set({ Authorization: `Bearer ${again.body.accessToken}` })).status).toBe(200);
    });

    it('resets a forgotten password with a single-use e-mailed link', async () => {
      const send = vi.spyOn(emailChannel, 'send');
      const unknown = await request(app).post('/api/auth/forgot').send({ email: 'nobody@test.local' });
      expect(unknown.status).toBe(200);
      expect(send).not.toHaveBeenCalled();

      const res = await request(app).post('/api/auth/forgot').send({ email: 'new@test.local' });
      expect(res.status).toBe(200);
      expect(send).toHaveBeenCalledTimes(1);
      const token = /token=([a-f0-9]+)/.exec(send.mock.calls[0][0].text)![1];
      send.mockRestore();

      expect((await request(app).post('/api/auth/reset').send({ token, password: 'weak' })).status).toBe(422);
      const reset = await request(app).post('/api/auth/reset').send({ token, password: 'Reset#2026ok' });
      expect(reset.status).toBe(200);
      const reuse = await request(app).post('/api/auth/reset').send({ token, password: 'Reset#2026ok2' });
      expect(reuse.body.error.code).toBe('RESET_LINK_INVALID');
      expect((await request(app).post('/api/auth/login').send({ email: 'new@test.local', password: 'Reset#2026ok' })).status).toBe(200);
    });
  });

  it('exports reports without the financial columns on request', async () => {
    const withMoney = await request(app).get('/api/reports/contracts.xlsx?lang=ar').set(admin);
    const without = await request(app).get('/api/reports/contracts.xlsx?lang=ar&finance=0').set(admin);
    expect(withMoney.status).toBe(200);
    expect(without.status).toBe(200);
    expect(without.body.length ?? without.text.length).toBeLessThan(withMoney.body.length ?? withMoney.text.length);
    void tenantBody;
  });
});
