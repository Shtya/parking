import { describe, it, expect, beforeAll } from 'vitest';
import request from './http';
import { app, resetDb, seedBasics, login, isoIn, uploadEjar } from './helpers';
import { prisma } from '../src/server/lib/prisma';

/** Client request 01/12/2026: edit spot numbers, add floors / garages with their own plan from the app. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

let ctx: Awaited<ReturnType<typeof seedBasics>>;
let admin: Record<string, string>;
let staff: Record<string, string>;

describe('floor plans & spot editing', () => {
  beforeAll(async () => {
    await resetDb();
    ctx = await seedBasics();
    admin = (await login()).auth;
    staff = (await login('staff@test.local')).auth;
  });

  it('adds a new basement below the lowest level', async () => {
    const res = await request(app).post('/api/floors').set(admin).send({ code: 'b3', nameAr: 'البدروم الثالث', nameEn: 'Basement 3', position: 'BASEMENT', officialCapacity: 120 });
    expect(res.status).toBe(201);
    expect(res.body.code).toBe('B3');
    expect(res.body.level).toBe(-2); // seed: B1 = -1
    expect((await request(app).post('/api/floors').set(admin).send({ code: 'B3', nameAr: 'مكرر', nameEn: 'Dup', position: 'BASEMENT' })).body.error.code).toBe('FLOOR_EXISTS');
    // staff may not change settings by default
    expect((await request(app).post('/api/floors').set(staff).send({ code: 'X1', nameAr: 'تجربة', nameEn: 'Test', position: 'UPPER' })).status).toBe(403);
  });

  it('uploads a plan image and serves it', async () => {
    const bad = await request(app).put('/api/floors/B3/plan?width=800&height=600').set(admin).attach('file', Buffer.from('not an image'), 'plan.dwg');
    expect(bad.body.error.code).toBe('BAD_PLAN_TYPE');
    const ok = await request(app).put('/api/floors/B3/plan?width=800&height=600').set(admin).attach('file', PNG, 'plan.png');
    expect(ok.status).toBe(200);
    expect(ok.body.planKind).toBe('image');
    expect(ok.body.viewBox).toEqual([0, 0, 800, 600]);
    const img = await request(app).get('/api/floors/B3/plan').set(staff);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    // floor lists never carry the image bytes
    const list = await request(app).get('/api/floors').set(admin);
    expect(JSON.stringify(list.body)).not.toContain('"data"');
  });

  it('adds a numbered range, skipping numbers that already exist', async () => {
    const r1 = await request(app).post('/api/spots/range').set(admin).send({ floorCode: 'B3', from: 1, to: 10 });
    expect(r1.body).toEqual({ created: 10, skipped: 0 });
    const r2 = await request(app).post('/api/spots/range').set(admin).send({ floorCode: 'B3', from: 8, to: 12 });
    expect(r2.body).toEqual({ created: 2, skipped: 3 });
    const map = await request(app).get('/api/floors/B3').set(admin);
    expect(map.body.spots).toHaveLength(12);
    expect(map.body.spots.every((s: { geometry: unknown }) => s.geometry === null)).toBe(true);
  });

  it('renames a spot, refusing a number already used on the floor', async () => {
    const map = await request(app).get('/api/floors/B3').set(admin);
    const s1 = map.body.spots.find((s: { label: string }) => s.label === '1');
    expect((await request(app).patch(`/api/spots/${s1.id}`).set(admin).send({ label: '2' })).body.error.code).toBe('LABEL_TAKEN');
    const ok = await request(app).patch(`/api/spots/${s1.id}`).set(admin).send({ label: '33-A' });
    expect(ok.body.label).toBe('33-A');
    expect(ok.body.number).toBe(33);
  });

  it('deletes unused spots but keeps spots that appear in contracts', async () => {
    await request(app)
      .post('/api/contracts')
      .set(admin)
      .send({ tenantId: ctx.tenant.id, startDate: isoIn(0), spots: [{ spotId: ctx.spots[0].id }, { spotId: ctx.spots[1].id }], ejarNumber: '10425874963', ejarAttachmentId: await uploadEjar(admin) });
    const used = await request(app).delete(`/api/spots/${ctx.spots[0].id}`).set(admin);
    expect(used.body.error.code).toBe('SPOT_HAS_HISTORY');
    const free = await request(app).delete(`/api/spots/${ctx.spots[5].id}`).set(staff); // staff has spots.edit by default
    expect(free.status).toBe(204);
    expect(await prisma.spot.count({ where: { id: ctx.spots[5].id } })).toBe(0);
  });

  it('replacing the plan with a different size takes spots off the plan', async () => {
    const map = await request(app).get('/api/floors/B3').set(admin);
    await request(app).put('/api/spots/geometry/bulk').set(admin).send({ items: [{ id: map.body.spots[0].id, geometry: { points: [[0, 0], [10, 0], [10, 20], [0, 20]], cx: 5, cy: 10 } }] });
    await request(app).put('/api/floors/B3/plan?width=1600&height=1200').set(admin).attach('file', PNG, 'plan-v2.png');
    const after = await request(app).get('/api/floors/B3').set(admin);
    expect(after.body.spots.every((s: { geometry: unknown }) => s.geometry === null)).toBe(true);
  });
});
