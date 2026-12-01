/**
 * Replace a floor's drawing with a new DWG extraction and bring the database in line with it.
 *
 *   npm run floor:sync -- B2            → dry run: prints what would change
 *   npm run floor:sync -- B2 --apply    → applies it (one transaction)
 *
 * Reads prisma/data/floors/<CODE>.json (produced by `npm run dwg:extract -- <CODE>`) and:
 *  1. updates the floor's viewBox / svgPath / source file;
 *  2. every spot number on the drawing gets the drawing position (manual edits made on the OLD drawing are replaced —
 *     their coordinates belong to the previous plan); numbers missing in the database are created;
 *  3. spots NOT on the new drawing:
 *       • never used in any contract → deleted (they never existed in reality);
 *       • used in contracts → kept for history, taken off the drawing (they show under "spots not on the drawing"),
 *         and running contracts holding them are flagged "needs review" with a note so leasing can move them.
 * Everything is written to the audit log.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ContractStatus, Prisma, PrismaClient, SpotType } from '@prisma/client';

const args = process.argv.slice(2);
const code = (args.find((a) => !a.startsWith('--')) ?? '').toUpperCase();
const apply = args.includes('--apply');
if (!code) {
  console.error('Usage: npm run floor:sync -- <FLOOR_CODE> [--apply]');
  process.exit(1);
}
const file = path.resolve('prisma/data/floors', `${code}.json`);
if (!fs.existsSync(file)) {
  console.error(`No extraction found: ${file} — run "npm run dwg:extract -- ${code}" first`);
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(file, 'utf8')) as {
  sourceFile: string;
  viewBox: [number, number, number, number];
  spots: { label: string; number: number; source: string; points: [number, number][]; cx: number; cy: number }[];
};

const prisma = new PrismaClient();
const typeFor = (c: string) => (c === '1F' ? SpotType.VIP : c === 'YARD' ? SpotType.OUTSIDE : SpotType.STANDARD);
const RUNNING: ContractStatus[] = [ContractStatus.ACTIVE, ContractStatus.DRAFT];

async function main() {
  const floor = await prisma.floor.findUnique({ where: { code } });
  if (!floor) throw new Error(`Floor ${code} not found`);
  const spots = await prisma.spot.findMany({
    where: { floorId: floor.id },
    include: { contractSpots: { include: { contract: { select: { id: true, number: true, status: true, archivedAt: true, notes: true, tenant: { select: { nameAr: true } } } } } } },
  });
  const byLabel = new Map(spots.map((s) => [s.label, s]));
  const planLabels = new Set(data.spots.map((s) => s.label));

  const toUpdate = data.spots.filter((s) => byLabel.has(s.label));
  const toCreate = data.spots.filter((s) => !byLabel.has(s.label));
  const offPlan = spots.filter((s) => !planLabels.has(s.label));
  const toDelete = offPlan.filter((s) => !s.contractSpots.length);
  const toDetach = offPlan.filter((s) => s.contractSpots.length);
  const manual = toUpdate.filter((s) => byLabel.get(s.label)!.geometrySource === 'manual').length;

  // running contracts that hold spots which are not on the new drawing
  const flagged = new Map<string, { number: string; tenant: string; notes: string | null; labels: string[] }>();
  for (const s of toDetach)
    for (const cs of s.contractSpots) {
      if (!RUNNING.includes(cs.contract.status) || cs.contract.archivedAt) continue;
      const cur = flagged.get(cs.contract.id) ?? { number: cs.contract.number, tenant: cs.contract.tenant.nameAr, notes: cs.contract.notes, labels: [] };
      cur.labels.push(s.label);
      flagged.set(cs.contract.id, cur);
    }

  console.log(`\nFloor ${code}: drawing ${data.sourceFile} — ${data.spots.length} spots on the plan, ${spots.length} in the database`);
  console.log(`  update position : ${toUpdate.length}${manual ? ` (incl. ${manual} manual edits made on the old drawing)` : ''}`);
  console.log(`  create          : ${toCreate.length}${toCreate.length ? ` → ${toCreate.map((s) => s.label).join(', ')}` : ''}`);
  console.log(`  delete (unused) : ${toDelete.length}${toDelete.length ? ` → ${toDelete.map((s) => s.label).join(', ')}` : ''}`);
  console.log(`  keep, off plan  : ${toDetach.length}${toDetach.length ? ` → ${toDetach.map((s) => s.label).join(', ')}` : ''}`);
  for (const [, c] of flagged) console.log(`    ⚠ ${c.number} (${c.tenant}) holds ${c.labels.join(', ')} → marked "needs review"`);
  if (!apply) {
    console.log('\nDry run — nothing written. Re-run with --apply to make these changes.\n');
    return;
  }

  await prisma.$transaction(
    async (tx) => {
      await tx.floor.update({ where: { id: floor.id }, data: { viewBox: data.viewBox, svgPath: `/floors/${code}.svg`, sourceFile: data.sourceFile } });
      for (const s of toUpdate)
        await tx.spot.update({ where: { id: byLabel.get(s.label)!.id }, data: { geometry: { points: s.points, cx: s.cx, cy: s.cy }, geometrySource: s.source } });
      if (toCreate.length)
        await tx.spot.createMany({
          data: toCreate.map((s) => ({ floorId: floor.id, label: s.label, number: s.number, type: typeFor(code), geometry: { points: s.points, cx: s.cx, cy: s.cy }, geometrySource: s.source })),
        });
      if (toDelete.length) await tx.spot.deleteMany({ where: { id: { in: toDelete.map((s) => s.id) } } });
      if (toDetach.length)
        await tx.spot.updateMany({
          where: { id: { in: toDetach.map((s) => s.id) } },
          data: { geometry: Prisma.DbNull, geometrySource: null, notes: `Not on the as-built ${code} drawing (${data.sourceFile})` },
        });
      for (const [id, c] of flagged) {
        const note = `مراجعة: الأماكن ${c.labels.join('، ')} غير موجودة في مخطط ${code} المطابق للواقع — يلزم نقلها لأماكن فعلية.`;
        await tx.contract.update({ where: { id }, data: { needsReview: true, notes: [c.notes, note].filter(Boolean).join('\n') } });
      }
      await tx.auditLog.create({
        data: {
          action: 'PLAN_UPDATE', entity: 'Floor', entityId: floor.id,
          data: {
            drawing: data.sourceFile, onPlan: data.spots.length, updated: toUpdate.length, created: toCreate.map((s) => s.label),
            deleted: toDelete.map((s) => s.label), offPlanKept: toDetach.map((s) => s.label), flaggedContracts: [...flagged.values()].map((c) => c.number),
          } as Prisma.InputJsonValue,
        },
      });
    },
    { timeout: 120_000, maxWait: 20_000 },
  );
  console.log('\nApplied.\n');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
