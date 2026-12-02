-- Additive only. Prices are entered by the application administrator, not seeded.
CREATE TABLE IF NOT EXISTS "StoragePlanPrice" (
  id TEXT PRIMARY KEY,
  gb INTEGER NOT NULL CHECK (gb IN (5,10,20)),
  "priceCents" INTEGER NOT NULL CHECK ("priceCents" BETWEEN 0 AND 100000000),
  currency TEXT NOT NULL DEFAULT 'BRL' CHECK (currency='BRL'),
  "validFrom" DATE NOT NULL,
  "validUntil" DATE,
  "archivedAt" TIMESTAMP(3),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT now(),
  CONSTRAINT "StoragePlanPrice_dates_check" CHECK ("validUntil" IS NULL OR "validUntil">="validFrom")
);
CREATE INDEX IF NOT EXISTS "StoragePlanPrice_gb_validFrom_idx" ON "StoragePlanPrice"(gb,"validFrom");
-- Built-in range GiST operators avoid requiring extensions or superuser access.
DO $constraints$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='"StoragePlanPrice"'::regclass AND conname='StoragePlanPrice_no_overlap') THEN
    ALTER TABLE "StoragePlanPrice" ADD CONSTRAINT "StoragePlanPrice_no_overlap"
      EXCLUDE USING gist (
        int4range(gb,gb,'[]') WITH &&,
        daterange("validFrom","validUntil",'[]') WITH &&
      ) WHERE ("archivedAt" IS NULL);
  END IF;
END $constraints$;
CREATE TABLE IF NOT EXISTS "StoragePlanPriceRevision" (
  id TEXT PRIMARY KEY,
  "priceId" TEXT NOT NULL REFERENCES "StoragePlanPrice"(id) ON DELETE RESTRICT,
  "actorId" TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create','edit','archive','restore')),
  version INTEGER NOT NULL,
  snapshot JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "StoragePlanPriceRevision_priceId_createdAt_idx" ON "StoragePlanPriceRevision"("priceId","createdAt");
