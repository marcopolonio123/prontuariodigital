CREATE TABLE IF NOT EXISTS "PrescriptionProviderConfig" (
 id TEXT PRIMARY KEY CHECK(id='prescriptions'),
 enabled BOOLEAN NOT NULL DEFAULT FALSE,
 "automaticFailover" BOOLEAN NOT NULL DEFAULT FALSE,
 providers JSONB NOT NULL CHECK(jsonb_typeof(providers)='array' AND jsonb_array_length(providers)=3),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 "updatedBy" TEXT,
 "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS "PrescriptionProviderRevision" (
 id TEXT PRIMARY KEY,
 "configId" TEXT NOT NULL REFERENCES "PrescriptionProviderConfig"(id) ON DELETE RESTRICT,
 "actorId" TEXT NOT NULL,
 "actorName" TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>0),
 snapshot JSONB NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("configId",version)
);
INSERT INTO "PrescriptionProviderConfig"(id,providers) VALUES ('prescriptions','[{"id":"memed","enabled":true,"priority":1},{"id":"prescreve","enabled":false,"priority":2},{"id":"prescri","enabled":false,"priority":3}]') ON CONFLICT(id) DO NOTHING;
