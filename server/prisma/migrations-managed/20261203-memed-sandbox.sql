CREATE TABLE IF NOT EXISTS "MemedSandboxRecord" (
  id TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "eventId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "prescriptionId" TEXT NOT NULL CHECK ("prescriptionId" ~ '^[0-9]{1,20}$'),
  status TEXT NOT NULL DEFAULT 'provider_reported' CHECK(status IN ('provider_reported','deleted')),
  "signatureStatus" TEXT NOT NULL DEFAULT 'unverified' CHECK("signatureStatus" = 'unverified'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE("userId", "prescriptionId"),
  FOREIGN KEY("eventId", "patientId") REFERENCES "HealthEvent"(id, "patientId") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "MemedSandboxRecord_eventId_userId_idx" ON "MemedSandboxRecord"("eventId", "userId");
