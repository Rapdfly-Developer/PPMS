-- Who has a patient page open right now: one short-lived row per open page
CREATE TABLE IF NOT EXISTS "PatientViewer" (
    "id" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PatientViewer_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PatientViewer_page_seenAt_idx" ON "PatientViewer"("page", "seenAt");
CREATE INDEX IF NOT EXISTS "PatientViewer_seenAt_idx" ON "PatientViewer"("seenAt");
CREATE INDEX IF NOT EXISTS "PatientViewer_userId_idx" ON "PatientViewer"("userId");

DO $$ BEGIN
  ALTER TABLE "PatientViewer" ADD CONSTRAINT "PatientViewer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
