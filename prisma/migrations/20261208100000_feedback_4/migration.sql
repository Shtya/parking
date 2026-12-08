-- Feedback 4: daily visitor floor (2F), external clients, VAT, approval chains, password reset / first-login change

CREATE TYPE "ContractBilling" AS ENUM ('ANNUAL', 'DAILY');

ALTER TABLE "User" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Floor" ADD COLUMN "dailyRental" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Tenant" ADD COLUMN "isExternal" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Contract" ADD COLUMN "billing" "ContractBilling" NOT NULL DEFAULT 'ANNUAL';
ALTER TABLE "Contract" ADD COLUMN "vatAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "UserPermission" ADD COLUMN "approverIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "ApprovalRequest" ADD COLUMN "chain" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "ApprovalRequest" ADD COLUMN "step" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ApprovalRequest" ADD COLUMN "history" JSONB NOT NULL DEFAULT '[]';

CREATE TABLE "PasswordResetToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PasswordResetToken_tokenHash_key" ON "PasswordResetToken"("tokenHash");
CREATE INDEX "PasswordResetToken_userId_idx" ON "PasswordResetToken"("userId");
ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- existing single approvers become one-step chains
UPDATE "UserPermission" SET "approverIds" = ARRAY["approverId"] WHERE "approverId" IS NOT NULL;
UPDATE "ApprovalRequest" SET "chain" = ARRAY["approverId"];

-- the second floor is the visitor floor (rented by the day)
UPDATE "Floor" SET "dailyRental" = true WHERE "code" = '2F';

-- VAT (15%) shown after the value on existing contracts too
UPDATE "Contract" SET "vatAmount" = ROUND("annualAmount" * 0.15, 2);
