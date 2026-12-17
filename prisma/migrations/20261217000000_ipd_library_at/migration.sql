ALTER TABLE "IpdAdmission" ADD COLUMN IF NOT EXISTS "libraryAt" TIMESTAMP(3);
-- Patients discharged before this change are already in the Patient Library
UPDATE "IpdAdmission" SET "libraryAt" = "dischargedAt" WHERE "status" = 'DISCHARGED' AND "libraryAt" IS NULL;
