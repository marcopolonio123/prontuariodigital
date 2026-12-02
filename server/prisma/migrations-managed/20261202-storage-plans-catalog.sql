-- Preserve existing price IDs, monetary values, dates and revision records.
CREATE TABLE IF NOT EXISTS "StoragePlan" (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 100),
  gb INTEGER NOT NULL UNIQUE CHECK (gb BETWEEN 2 AND 10000),
  active BOOLEAN NOT NULL DEFAULT true,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT now(),
  UNIQUE(id,gb)
);
DO $checks$
DECLARE item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('StoragePlan_name_check','length(trim(name)) BETWEEN 2 AND 100'),
    ('StoragePlan_gb_check','gb BETWEEN 2 AND 10000'),
    ('StoragePlan_version_check','version>0')
  ) AS checks(name,expression) LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='"StoragePlan"'::regclass AND conname=item.name) THEN
      EXECUTE format('ALTER TABLE "StoragePlan" ADD CONSTRAINT %I CHECK (%s)',item.name,item.expression);
    END IF;
  END LOOP;
END $checks$;
-- Catalog only. No commercial price is created or changed.
INSERT INTO "StoragePlan"(id,name,gb)
SELECT md5('mydoctor-storage-plan-v1:'||gb::text), 'Plano de '||gb||' GB',gb
FROM (SELECT unnest(ARRAY[5,10,20]) AS gb
      UNION SELECT gb FROM "StoragePlanPrice"
      UNION SELECT gb FROM "StorageCart") capacities
ON CONFLICT(gb) DO NOTHING;

ALTER TABLE "StoragePlanPrice" ADD COLUMN IF NOT EXISTS "planId" TEXT;
UPDATE "StoragePlanPrice" price SET "planId"=plan.id FROM "StoragePlan" plan
WHERE price."planId" IS NULL AND price.gb=plan.gb;
ALTER TABLE "StoragePlanPrice" ALTER COLUMN "planId" SET NOT NULL;
ALTER TABLE "StoragePlanPrice" DROP CONSTRAINT IF EXISTS "StoragePlanPrice_gb_check";
DO $constraints$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='"StoragePlanPrice"'::regclass AND conname='StoragePlanPrice_planId_gb_fkey') THEN
    ALTER TABLE "StoragePlanPrice" ADD CONSTRAINT "StoragePlanPrice_planId_gb_fkey"
      FOREIGN KEY("planId",gb) REFERENCES "StoragePlan"(id,gb) ON DELETE RESTRICT ON UPDATE RESTRICT;
  END IF;
END $constraints$;
-- The existing exclusion constraint remains valid: capacity uniquely identifies a plan.
ALTER TABLE "StorageCart" DROP CONSTRAINT IF EXISTS "StorageCart_gb_check";
ALTER TABLE "StorageCart" ADD CONSTRAINT "StorageCart_gb_check" CHECK (gb BETWEEN 2 AND 10000);

CREATE TABLE IF NOT EXISTS "StoragePlanRevision" (
  id TEXT PRIMARY KEY,
  "planId" TEXT NOT NULL REFERENCES "StoragePlan"(id) ON DELETE RESTRICT,
  "actorId" TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('create','edit','archive','restore')),
  version INTEGER NOT NULL,
  snapshot JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "StoragePlanRevision_planId_createdAt_idx" ON "StoragePlanRevision"("planId","createdAt");
