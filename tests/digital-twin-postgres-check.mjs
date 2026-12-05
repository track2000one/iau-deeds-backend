import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/prisma.js';
import { app } from '../src/app.js';
import { signAccessToken } from '../src/security/auth.js';
import { ensureDigitalTwinFoundation } from '../src/services/digitalTwinFoundation.service.js';

// Destructive setup is restricted to the disposable CI database, never production.
const db = new URL(process.env.DATABASE_URL || '');
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.VACANT_LANDS_INTEGRATION, '1');
assert.ok(['localhost', '127.0.0.1'].includes(db.hostname));
assert.equal(db.pathname, '/vacant_test_db');
assert.equal(db.username, 'vacant_test');
const tag = 'gis-ci-' + randomUUID();
let server;
try {
  // First exercise installation of CHECK constraints when Prisma created the tables.
  await ensureDigitalTwinFoundation(prisma);
  // Then exercise the actual production bootstrap (tables absent).
  await prisma.$executeRaw`DROP TABLE public."DigitalTwinFeature"`;
  await prisma.$executeRaw`DROP TABLE public."DigitalTwinMap"`;
  const counts = async () => Promise.all([prisma.mosqueBuilding.count(), prisma.vacantLand.count(), prisma.deed.count(), prisma.asset.count()]);
  const before = await counts();
  await ensureDigitalTwinFoundation(prisma);
  await ensureDigitalTwinFoundation(prisma);
  assert.deepEqual(await counts(), before);
  const checks = await prisma.$queryRaw`SELECT conname, contype FROM pg_constraint WHERE conrelid IN ('"DigitalTwinMap"'::regclass, '"DigitalTwinFeature"'::regclass)`;
  for (const name of ['DigitalTwinMap_coordinateSpace_check','DigitalTwinMap_status_check','DigitalTwinFeature_kind_link_check','DigitalTwinFeature_status_check']) {
    assert.ok(checks.some(c => c.conname === name && c.contype === 'c'), name);
  }
  assert.equal(checks.filter(c => c.contype === 'f').length, 3);
  const map = await prisma.digitalTwinMap.create({data:{code:tag,name:'GIS test map',campus:'CI',status:'published'}});
  const draft = await prisma.digitalTwinMap.create({data:{code:tag+'-draft',name:'Draft',campus:'CI'}});
  const deed = await prisma.deed.create({data:{propertyDescription:'GIS test',usageType:'other',deedNumber:tag,area:100}});
  const building = await prisma.mosqueBuilding.create({data:{buildingNumber:tag,deedId:deed.id}});
  const land = await prisma.vacantLand.create({data:{code:tag,name:'GIS land test',campus:'CI',deedId:deed.id,approximateArea:100}});
  const geometry = {type:'Point',coordinates:[0.2,0.3]};
  for (const data of [
    {kind:'building',buildingId:building.id,status:'published'},
    {kind:'vacant_land',vacantLandId:land.id,status:'published'},
    {kind:'unregistered',status:'published'},
    {kind:'unregistered',status:'draft'}
  ]) await prisma.digitalTwinFeature.create({data:{mapId:map.id,geometry,...data}});
  await assert.rejects(prisma.digitalTwinFeature.create({data:{mapId:map.id,kind:'building',geometry}}));
  await assert.rejects(prisma.digitalTwinFeature.create({data:{mapId:map.id,kind:'building',buildingId:'nonexistent',geometry}}));
  await assert.rejects(prisma.digitalTwinMap.create({data:{code:tag+'-bad',name:'Bad',campus:'CI',coordinateSpace:'invalid'}}));
  const user = (suffix, module, role='employee') => prisma.appUser.create({data:{
    username:tag+suffix,email:tag+suffix+'@example.invalid',role,passwordHash:'test-only',isActive:true,
    ...(module?{permissions:{create:{module,canView:true}}}:{})
  }});
  const [admin, buildings, lands, restricted] = await Promise.all([user('-admin',null,'admin'),user('-b','central_buildings'),user('-l','vacant_lands'),user('-r',null)]);
  server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const request=async(path,actor,method='GET')=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/digital-twin'+path,{
      method,headers:actor?{authorization:'Bearer '+signAccessToken(actor)}:{}
    });
    return {status:response.status,data:await response.json()};
  };
  assert.equal((await request('/maps')).status,401);
  assert.equal((await request('/maps',restricted)).status,403);
  const published=await request('/maps',buildings);
  assert.equal(published.status,200);
  assert.ok(published.data.maps.some(m=>m.id===map.id));
  assert.ok(!published.data.maps.some(m=>m.id===draft.id));
  assert.equal((await request('/maps/'+draft.id+'/features',buildings)).status,404);
  assert.equal((await request('/maps/'+draft.id+'/features',admin)).status,200);
  const kinds=async(actor)=>{
    const response=await request('/maps/'+map.id+'/features',actor);
    assert.equal(response.status,200);
    return response.data.features.map(f=>f.kind).sort();
  };
  assert.deepEqual(await kinds(buildings),['building','unregistered']);
  assert.deepEqual(await kinds(lands),['unregistered','vacant_land']);
  assert.deepEqual(await kinds(admin),['building','unregistered','unregistered','vacant_land']);
  assert.equal((await request('/maps',admin,'POST')).status,404);
  const upload = async actor => fetch('http://127.0.0.1:'+server.address().port+'/api/digital-twin/maps/c1-source',{
    method:'POST',headers:{'content-type':'image/jpeg',...(actor?{authorization:'Bearer '+signAccessToken(actor)}:{})},body:Buffer.from('not the original')
  });
  assert.equal((await upload(null)).status,401);
  assert.equal((await upload(buildings)).status,403);
  assert.equal((await upload(admin)).status,400);
  assert.equal(await prisma.digitalTwinMap.count({where:{code:'C1-WEST'}}),0);
  assert.equal((await request('/maps/'+map.id+'/source',admin)).status,404);
  assert.equal((await request('/maps/'+draft.id+'/source',buildings)).status,404);
  console.log('GIS bootstrap, idempotence, constraints, unchanged registry counts and API permission isolation passed.');
  // Clean synthetic fixtures only; the legacy simulation drops the empty test tables next.
  await prisma.digitalTwinFeature.deleteMany({where:{mapId:map.id}});
  await prisma.digitalTwinMap.deleteMany({where:{id:{in:[map.id,draft.id]}}});
  await prisma.vacantLand.delete({where:{id:land.id}});
  await prisma.mosqueBuilding.delete({where:{id:building.id}});
  await prisma.deed.delete({where:{id:deed.id}});
  await prisma.appUser.deleteMany({where:{id:{in:[admin.id,buildings.id,lands.id,restricted.id]}}});
  assert.deepEqual(await counts(),before);
} finally {
  if(server) await new Promise(resolve=>server.close(resolve));
  await prisma.$disconnect();
}
