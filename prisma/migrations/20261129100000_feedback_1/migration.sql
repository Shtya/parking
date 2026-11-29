-- ─────────────────────────────────────────────────────────────
-- Client feedback 1 (26/11/2026)
--  • "Shaded yard" category removed: its rented spots become unnumbered
--    "External parking" (YARD) allocations on the same contracts (same kind & price);
--    the old shaded numbers are kept in each contract's notes.
--  • 2F → "Second floor (Main Lobby)", YARD → "External Parking".
--  • Spot designation (out of service / accessible / civil defense) + reason.
--  • Extra "FREE" spot kind, Ejar PDF attachments, soft delete (archive).
-- ─────────────────────────────────────────────────────────────

DO $$
DECLARE shaded_id TEXT; yard_id TEXT;
BEGIN
  SELECT id INTO shaded_id FROM "Floor" WHERE code = 'SHADED';
  SELECT id INTO yard_id FROM "Floor" WHERE code = 'YARD';
  IF shaded_id IS NOT NULL AND yard_id IS NOT NULL THEN
    -- numbered shaded spots → YARD allocations grouped per contract / kind / price
    INSERT INTO "ContractAllocation" (id, "contractId", "floorId", quantity, kind, "annualPrice")
    SELECT 'mig' || substr(md5(random()::text || cs."contractId" || cs.kind::text || cs."annualPrice"::text), 1, 22),
           cs."contractId", yard_id, COUNT(*)::int, cs.kind, cs."annualPrice"
    FROM "ContractSpot" cs JOIN "Spot" s ON s.id = cs."spotId"
    WHERE s."floorId" = shaded_id
    GROUP BY cs."contractId", cs.kind, cs."annualPrice";

    -- remember the old numbers on the contract
    UPDATE "Contract" c SET notes = concat_ws(E'\n', NULLIF(c.notes, ''), 'نُقلت من المواقف المظللة (ملغاة) إلى المواقف الخارجية: ' || x.labels)
    FROM (
      SELECT cs."contractId", string_agg(s.label, ', ' ORDER BY s.number NULLS LAST, s.label) AS labels
      FROM "ContractSpot" cs JOIN "Spot" s ON s.id = cs."spotId"
      WHERE s."floorId" = shaded_id GROUP BY cs."contractId"
    ) x WHERE c.id = x."contractId";

    -- unnumbered shaded allocations (if any) simply move to YARD
    UPDATE "ContractAllocation" SET "floorId" = yard_id WHERE "floorId" = shaded_id;

    DELETE FROM "ContractSpot" WHERE "spotId" IN (SELECT id FROM "Spot" WHERE "floorId" = shaded_id);
    DELETE FROM "Spot" WHERE "floorId" = shaded_id;
    -- its capacity joins External Parking
    UPDATE "Floor" SET "officialCapacity" = COALESCE("officialCapacity", 0) + COALESCE((SELECT "officialCapacity" FROM "Floor" WHERE id = shaded_id), 0) WHERE id = yard_id;
    DELETE FROM "Floor" WHERE id = shaded_id;
  END IF;
  -- any leftover shaded-typed spot becomes an outdoor spot
  UPDATE "Spot" SET type = 'OUTSIDE' WHERE type::text = 'SHADED';
END $$;

-- floor names requested by the client
UPDATE "Floor" SET "nameAr" = 'الدور الثاني (الردهة الرئيسية)', "nameEn" = 'Second Floor (Main Lobby)' WHERE code = '2F';
UPDATE "Floor" SET "nameAr" = 'المواقف الخارجية', "nameEn" = 'External Parking' WHERE code = 'YARD';

-- CreateEnum
CREATE TYPE "SpotDesignation" AS ENUM ('NONE', 'OUT_OF_SERVICE', 'ACCESSIBLE', 'CIVIL_DEFENSE');

-- CreateEnum
CREATE TYPE "AttachmentKind" AS ENUM ('EJAR', 'OTHER');

-- AlterEnum
ALTER TYPE "SpotKind" ADD VALUE 'FREE';

-- AlterEnum
BEGIN;
CREATE TYPE "SpotType_new" AS ENUM ('STANDARD', 'VIP', 'OUTSIDE');
ALTER TABLE "public"."Spot" ALTER COLUMN "type" DROP DEFAULT;
ALTER TABLE "Spot" ALTER COLUMN "type" TYPE "SpotType_new" USING ("type"::text::"SpotType_new");
ALTER TYPE "SpotType" RENAME TO "SpotType_old";
ALTER TYPE "SpotType_new" RENAME TO "SpotType";
DROP TYPE "public"."SpotType_old";
ALTER TABLE "Spot" ALTER COLUMN "type" SET DEFAULT 'STANDARD';
COMMIT;

-- AlterTable
ALTER TABLE "Contract" ADD COLUMN     "archiveReason" TEXT,
ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "archivedById" TEXT;

-- AlterTable
ALTER TABLE "Spot" ADD COLUMN     "designation" "SpotDesignation" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "statusChangedAt" TIMESTAMP(3),
ADD COLUMN     "statusReason" TEXT;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "archiveReason" TEXT,
ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "archivedById" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "department" TEXT;

-- CreateTable
CREATE TABLE "ContractAttachment" (
    "id" TEXT NOT NULL,
    "contractId" TEXT,
    "kind" "AttachmentKind" NOT NULL DEFAULT 'EJAR',
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContractAttachment_contractId_idx" ON "ContractAttachment"("contractId");

-- AddForeignKey
ALTER TABLE "ContractAttachment" ADD CONSTRAINT "ContractAttachment_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractAttachment" ADD CONSTRAINT "ContractAttachment_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- existing out-of-service spots keep their state
UPDATE "Spot" SET designation = 'OUT_OF_SERVICE', "statusChangedAt" = "updatedAt" WHERE "isActive" = false;
