import assert from 'node:assert/strict';
import { prisma } from '../src/prisma.js';
import { digitalTwinReadiness } from '../src/services/digitalTwinReadiness.service.js';
import { ensureDigitalTwinFoundation } from '../src/services/digitalTwinFoundation.service.js';

const db = new URL(process.env.DATABASE_URL || '');
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.VACANT_LANDS_INTEGRATION, '1');
assert.ok(['localhost','127.0.0.1'].includes(db.hostname));
assert.equal(db.pathname, '/vacant_test_db');
assert.equal(db.username, 'vacant_test');
try {
  const check = async () => (await prisma.$queryRaw`SELECT to_regclass('"VacantLand"')::text AS land`)[0].land;
  assert.equal(await check(), null);
  const counts = async () => Promise.all([prisma.mosqueBuilding.count(), prisma.deed.count(), prisma.asset.count()]);
  const before = await counts();
  await ensureDigitalTwinFoundation(prisma);
  await ensureDigitalTwinFoundation(prisma);
  assert.equal(await check(), null);
  assert.deepEqual(await counts(), before);
  const readiness=await digitalTwinReadiness(prisma);
  assert.equal(readiness.storage.vacantLand,false);
  assert.equal(readiness.storage.maps,true);
  assert.equal(readiness.storage.features,true);
  assert.equal(readiness.storage.assetFinancialColumns,5);
  assert.equal(readiness.limits.publicationWorkflow,false);
  const map = await prisma.digitalTwinMap.create({data:{code:'ci-legacy-only',name:'CI legacy',campus:'CI'}});
  const geometry={type:'Point',coordinates:[0.2,0.3]};
  const feature=await prisma.digitalTwinFeature.create({data:{mapId:map.id,kind:'unregistered',geometry}});
  await assert.rejects(prisma.digitalTwinFeature.create({data:{mapId:map.id,kind:'vacant_land',vacantLandId:'not-available',geometry}}));
  const checks=await prisma.$queryRaw`SELECT conname FROM pg_constraint WHERE conrelid = '"DigitalTwinFeature"'::regclass`;
  assert.ok(checks.some(c=>c.conname==='DigitalTwinFeature_vacant_land_unavailable_check'));
  await prisma.digitalTwinFeature.delete({where:{id:feature.id}});
  await prisma.digitalTwinMap.delete({where:{id:map.id}});
  assert.deepEqual(await counts(),before);
  console.log('GIS bootstrap succeeds without VacantLand; no unrelated table created and land links are blocked.');
} finally {
  await prisma.$disconnect();
}
