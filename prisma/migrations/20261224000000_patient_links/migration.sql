-- Patients linked by relationship from the patient banner (apart from who referred them at registration)
CREATE TABLE IF NOT EXISTS "PatientLink" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "relatedId" TEXT NOT NULL,
    "relation" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PatientLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PatientLink_patientId_relatedId_key" ON "PatientLink"("patientId", "relatedId");
CREATE INDEX IF NOT EXISTS "PatientLink_relatedId_idx" ON "PatientLink"("relatedId");

DO $$ BEGIN
  ALTER TABLE "PatientLink" ADD CONSTRAINT "PatientLink_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "PatientLink" ADD CONSTRAINT "PatientLink_relatedId_fkey" FOREIGN KEY ("relatedId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
