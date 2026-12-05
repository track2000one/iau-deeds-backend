// Additive, idempotent startup DDL: no changes to existing property data.
// Keep in sync with prisma/schema.prisma. IDs and updatedAt are supplied by Prisma.
export const ensureDigitalTwinFoundation = async (prisma) => {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(18450101)::text AS locked`;
    await tx.$executeRaw`CREATE TABLE IF NOT EXISTS "DigitalTwinMap" (
      "id" TEXT PRIMARY KEY,
      "code" TEXT NOT NULL UNIQUE,
      "name" TEXT NOT NULL,
      "campus" TEXT NOT NULL,
      "coordinateSpace" TEXT NOT NULL DEFAULT 'image_normalized',
      "sourceName" TEXT,
      "imageWidth" INTEGER,
      "imageHeight" INTEGER,
      "calibration" JSONB,
      "status" TEXT NOT NULL DEFAULT 'draft',
      "createdBy" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,
      CONSTRAINT "DigitalTwinMap_coordinateSpace_check" CHECK ("coordinateSpace" IN ('image_normalized', 'wgs84')),
      CONSTRAINT "DigitalTwinMap_status_check" CHECK ("status" IN ('draft', 'published', 'archived'))
    )`;
    await tx.$executeRaw`ALTER TABLE "DigitalTwinMap" ADD COLUMN IF NOT EXISTS "sourceBytes" BYTEA, ADD COLUMN IF NOT EXISTS "sourceSha256" TEXT`;
    await tx.$executeRaw`CREATE TABLE IF NOT EXISTS "DigitalTwinFeature" (
      "id" TEXT PRIMARY KEY,
      "mapId" TEXT NOT NULL REFERENCES "DigitalTwinMap"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      "kind" TEXT NOT NULL,
      "label" TEXT,
      "geometry" JSONB NOT NULL,
      "sourceName" TEXT,
      "status" TEXT NOT NULL DEFAULT 'draft',
      "buildingId" TEXT REFERENCES "MosqueBuilding"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      "vacantLandId" TEXT,
      "createdBy" TEXT,
      "updatedBy" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,
      CONSTRAINT "DigitalTwinFeature_kind_link_check" CHECK (
        ("kind" = 'building' AND "buildingId" IS NOT NULL AND "vacantLandId" IS NULL) OR
        ("kind" = 'vacant_land' AND "vacantLandId" IS NOT NULL AND "buildingId" IS NULL) OR
        ("kind" = 'unregistered' AND "buildingId" IS NULL AND "vacantLandId" IS NULL)
      ),
      CONSTRAINT "DigitalTwinFeature_status_check" CHECK ("status" IN ('draft', 'published', 'archived'))
    )`;
    // Prisma db push may have created the tables before this startup hook.
    // Install the checks even when the tables already existed.
    await tx.$executeRaw`DO $gis$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"DigitalTwinMap"'::regclass AND conname = 'DigitalTwinMap_coordinateSpace_check') THEN
        ALTER TABLE "DigitalTwinMap" ADD CONSTRAINT "DigitalTwinMap_coordinateSpace_check" CHECK ("coordinateSpace" IN ('image_normalized', 'wgs84'));
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"DigitalTwinMap"'::regclass AND conname = 'DigitalTwinMap_status_check') THEN
        ALTER TABLE "DigitalTwinMap" ADD CONSTRAINT "DigitalTwinMap_status_check" CHECK ("status" IN ('draft', 'published', 'archived'));
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"DigitalTwinFeature"'::regclass AND conname = 'DigitalTwinFeature_kind_link_check') THEN
        ALTER TABLE "DigitalTwinFeature" ADD CONSTRAINT "DigitalTwinFeature_kind_link_check" CHECK (
          ("kind" = 'building' AND "buildingId" IS NOT NULL AND "vacantLandId" IS NULL) OR
          ("kind" = 'vacant_land' AND "vacantLandId" IS NOT NULL AND "buildingId" IS NULL) OR
          ("kind" = 'unregistered' AND "buildingId" IS NULL AND "vacantLandId" IS NULL)
        );
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"DigitalTwinFeature"'::regclass AND conname = 'DigitalTwinFeature_status_check') THEN
        ALTER TABLE "DigitalTwinFeature" ADD CONSTRAINT "DigitalTwinFeature_status_check" CHECK ("status" IN ('draft', 'published', 'archived'));
      END IF;
      -- Legacy production has not yet applied the independent VacantLand migration.
      -- Never create or change that module here. Until its table exists, block all land links.
      IF to_regclass('"VacantLand"') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"DigitalTwinFeature"'::regclass AND conname = 'DigitalTwinFeature_vacantLandId_fkey') THEN
          ALTER TABLE "DigitalTwinFeature" ADD CONSTRAINT "DigitalTwinFeature_vacantLandId_fkey" FOREIGN KEY ("vacantLandId") REFERENCES "VacantLand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
        END IF;
        ALTER TABLE "DigitalTwinFeature" DROP CONSTRAINT IF EXISTS "DigitalTwinFeature_vacant_land_unavailable_check";
      ELSE
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"DigitalTwinFeature"'::regclass AND conname = 'DigitalTwinFeature_vacant_land_unavailable_check') THEN
          ALTER TABLE "DigitalTwinFeature" ADD CONSTRAINT "DigitalTwinFeature_vacant_land_unavailable_check" CHECK ("vacantLandId" IS NULL);
        END IF;
      END IF;
    END $gis$`;
    await tx.$executeRaw`CREATE INDEX IF NOT EXISTS "DigitalTwinMap_campus_status_idx" ON "DigitalTwinMap"("campus", "status")`;
    await tx.$executeRaw`CREATE INDEX IF NOT EXISTS "DigitalTwinFeature_mapId_status_idx" ON "DigitalTwinFeature"("mapId", "status")`;
    await tx.$executeRaw`CREATE INDEX IF NOT EXISTS "DigitalTwinFeature_buildingId_idx" ON "DigitalTwinFeature"("buildingId")`;
    await tx.$executeRaw`CREATE INDEX IF NOT EXISTS "DigitalTwinFeature_vacantLandId_idx" ON "DigitalTwinFeature"("vacantLandId")`;
  }, { timeout: 20000 });
};
