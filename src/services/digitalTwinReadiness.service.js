// Restore the five previously approved nullable fields in legacy production.
 // No backfill, defaults, row changes or broad Prisma reconciliation.
export async function ensureAssetFinancialColumns(db){
 await db.$transaction(async tx=>{
  await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(18450103)::text AS locked`;
  await tx.$executeRaw`ALTER TABLE public."Asset"
    ADD COLUMN IF NOT EXISTS "location" TEXT,
    ADD COLUMN IF NOT EXISTS "depreciationAmount" DECIMAL(20,4),
    ADD COLUMN IF NOT EXISTS "accumulatedDepreciation" DECIMAL(20,4),
    ADD COLUMN IF NOT EXISTS "residualValue" DECIMAL(20,4),
    ADD COLUMN IF NOT EXISTS "netBookValue" DECIMAL(20,4)`;
 },{timeout:15000});
}
export async function digitalTwinReadiness(db){
 const [storage]=await db.$queryRaw`SELECT
  to_regclass('public."DigitalTwinMap"') IS NOT NULL AS "maps",
  to_regclass('public."DigitalTwinFeature"') IS NOT NULL AS "features",
  to_regclass('public."VacantLand"') IS NOT NULL AS "vacantLand",
  (SELECT count(*)::int FROM information_schema.columns WHERE table_schema='public' AND table_name='Asset' AND
   ((column_name='location' AND data_type='text') OR
   (column_name IN ('depreciationAmount','accumulatedDepreciation','residualValue','netBookValue') AND data_type='numeric' AND numeric_precision=20 AND numeric_scale=4))) AS "assetFinancialColumns"`;
 const maps=storage.maps?await db.digitalTwinMap.groupBy({by:['status'],_count:{_all:true}}):[];
 const features=storage.features?await db.digitalTwinFeature.groupBy({by:['status','kind'],_count:{_all:true}}):[];
 const sources=storage.maps?await db.digitalTwinMap.count({where:{sourceBytes:{not:null},sourceSha256:{not:null}}}):null;
 return {checkedAt:new Date().toISOString(),storage,maps,features,sources,limits:{historicalReconstruction:false,surveyMeasurements:false,publicationWorkflow:false},scope:'read_only_storage_counts'};
}
