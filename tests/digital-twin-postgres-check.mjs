import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/prisma.js';
import { app } from '../src/app.js';
import { signAccessToken } from '../src/security/auth.js';
import { ensureAssetFinancialColumns } from '../src/services/digitalTwinReadiness.service.js';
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
  // Only disposable CI DB: simulate the missing approved optional columns.
  const assetFixture=await prisma.asset.create({data:{name:'GIS legacy asset',category:'test',location:null}});
  await prisma.$executeRaw`ALTER TABLE public."Asset" DROP COLUMN "location", DROP COLUMN "depreciationAmount", DROP COLUMN "accumulatedDepreciation", DROP COLUMN "residualValue", DROP COLUMN "netBookValue"`;
  await ensureAssetFinancialColumns(prisma);
  await ensureAssetFinancialColumns(prisma);
  const restored=await prisma.asset.findUnique({where:{id:assetFixture.id}});
  assert.equal(restored.name,'GIS legacy asset');
  assert.equal(restored.location,null);
  assert.equal(restored.netBookValue,null);
  await prisma.asset.delete({where:{id:assetFixture.id}});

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
  assert.equal((await request('/readiness')).status,401);
  assert.equal((await request('/readiness',buildings)).status,403);
  const ready=await request('/readiness',admin);
  assert.equal(ready.status,200);
  assert.equal(ready.data.storage.assetFinancialColumns,5);
  assert.equal(ready.data.storage.vacantLand,true);
  assert.equal(ready.data.scope,'read_only_storage_counts');
  const mosqueOnly=await user('-mosque','mosques');
  assert.equal((await request('/maps',mosqueOnly)).status,403);
  await prisma.appUser.delete({where:{id:mosqueOnly.id}});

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
  // Synthetic C1 fixture is confined to this disposable database.
  const c1=await prisma.digitalTwinMap.create({data:{code:'C1-WEST',name:'C1 test',campus:'الحرم الغربي',sourceSha256:'1b8a5941c69fa80f7b6fd7ab886501d0b53ece07ca39676a0812603251bc3221',sourceBytes:Buffer.from('test fixture')}});
  const west=await prisma.mosqueBuilding.create({data:{buildingNumber:tag+'-west',deedId:deed.id,campusLocation:'الحرم الغربي'}});
  const post=async(actor,body)=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/digital-twin/maps/'+c1.id+'/point-links',{method:'POST',headers:{'content-type':'application/json',...(actor?{authorization:'Bearer '+signAccessToken(actor)}:{})},body:JSON.stringify(body)});
    return {status:r.status,data:await r.json()};
  };
  const input={kind:'building',recordId:west.id,coordinates:[0.4,0.5],confirmed:true};
  assert.equal((await post(null,input)).status,401);
  assert.equal((await post(buildings,input)).status,403);
  assert.equal((await post(admin,{...input,confirmed:false})).status,400);
  assert.equal((await post(admin,{...input,recordId:building.id})).status,409);
  assert.equal((await post(admin,{...input,recordId:'missing'})).status,404);
  assert.equal((await post(admin,{...input,coordinates:[2,0.5]})).status,400);
  const options=await request('/maps/'+c1.id+'/link-options',admin);
  assert.equal(options.status,200);
  assert.ok(options.data.buildings.some(b=>b.id===west.id&&!b.linked));
  const linked=await post(admin,input);
  assert.equal(linked.status,201,JSON.stringify(linked.data));
  assert.equal(linked.data.buildingId,west.id);
  assert.equal(linked.data.status,'draft');
  assert.equal((await post(admin,input)).status,409);
  assert.equal((await post(admin,{kind:'unregistered',label:'Test',coordinates:input.coordinates,confirmed:true})).status,409);
  const unregistered=await post(admin,{kind:'unregistered',label:'Test',coordinates:[0.6,0.7],confirmed:true});
  assert.equal(unregistered.status,201);
  assert.equal(unregistered.data.buildingId,null);
  assert.equal((await request('/maps/'+c1.id+'/features',buildings)).status,404);
  assert.equal(await prisma.auditLog.count({where:{entity:'map_point_link',entityId:linked.data.id}}),1);
  const vertices=[[.1,.1],[.2,.1],[.2,.2],[.1,.2]];
  const patch=async(actor,body,id=linked.data.id)=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/digital-twin/maps/'+c1.id+'/features/'+id+'/geometry',{method:'PATCH',headers:{'content-type':'application/json',...(actor?{authorization:'Bearer '+signAccessToken(actor)}:{})},body:JSON.stringify(body)});
    return {status:r.status,data:await r.json()};
  };
  const editInput={vertices,expectedUpdatedAt:linked.data.updatedAt,confirmed:true};
  assert.equal((await patch(buildings,editInput)).status,403);
  assert.equal((await patch(admin,{...editInput,vertices:[[.1,.1],[.2,.2],[.1,.2],[.2,.1]]})).status,400);
  const edited=await patch(admin,editInput);
  assert.equal(edited.status,200,JSON.stringify(edited.data));
  assert.equal(edited.data.buildingId,west.id);
  assert.equal(edited.data.geometry.type,'Polygon');
  assert.equal((await patch(admin,editInput)).status,409);
  const polygon=await post(admin,{kind:'unregistered',label:'Polygon fixture',vertices:[[.5,.5],[.6,.5],[.6,.6]],confirmed:true});
  assert.equal(polygon.status,201,JSON.stringify(polygon.data));
  assert.equal(polygon.data.geometry.type,'Polygon');
  assert.equal(await prisma.auditLog.count({where:{entity:'map_geometry',entityId:linked.data.id}}),1);
  await prisma.auditLog.deleteMany({where:{entityId:{in:[linked.data.id,polygon.data.id]},module:'digital_twin'}});
  await prisma.auditLog.deleteMany({where:{entity:'map_point_link',entityId:{in:[linked.data.id,unregistered.data.id]}}});
  // Enterprise integration: exact identity and shared deed context are distinct.
  const directAsset=await prisma.asset.create({data:{name:'Direct GIS asset',category:'test',excelPayload:{centralBuildingId:west.id}}});
  const otherAsset=await prisma.asset.create({data:{name:'Unlinked GIS asset',category:'test',buildingNumber:west.buildingNumber}});
  const integrationPath='/properties/building/'+west.id+'/integration';
  const adminLinks=await request(integrationPath,admin);
  assert.equal(adminLinks.status,200,JSON.stringify(adminLinks.data));
  assert.equal(adminLinks.data.sections.assets.state,'ready');
  assert.deepEqual(adminLinks.data.sections.assets.items.map(a=>a.id),[directAsset.id]);
  assert.equal(adminLinks.data.sections.lands.items.some(a=>a.id===land.id),true);
  assert.equal(adminLinks.data.scope.related,'shared_deed_only');
  const limited=await request(integrationPath,buildings);
  assert.equal(limited.status,200);
  assert.equal(limited.data.sections.assets.state,'restricted');
  assert.equal(limited.data.sections.lands.state,'restricted');
  assert.equal(limited.data.sections.fieldVisits.state,'restricted');
  assert.deepEqual(limited.data.sections.deeds.items,[]);
  assert.equal((await request(integrationPath,lands)).status,403);
  assert.equal((await request(integrationPath)).status,401);
  assert.equal((await request('/properties/building/missing/integration',admin)).status,404);
  await prisma.asset.update({where:{id:directAsset.id},data:{netBookValue:'125.1234',accumulatedDepreciation:'0'}});
  await prisma.asset.update({where:{id:otherAsset.id},data:{netBookValue:'9999'}});
  const historicAsset=await prisma.asset.create({data:{name:'Historic GIS asset',category:'test',isInCurrentCycle:false,excelPayload:{centralBuildingId:west.id},netBookValue:'999'}});
  const intelPath='/properties/building/'+west.id+'/intelligence';
  const intel=await request(intelPath,admin);
  assert.equal(intel.status,200,JSON.stringify(intel.data));
  assert.equal(intel.data.finance.state,'ready');
  assert.equal(intel.data.finance.count,1);
  assert.equal(intel.data.finance.metrics.find(m=>m.key==='netBookValue').value,'125.1234');
  assert.equal(intel.data.finance.metrics.find(m=>m.key==='accumulatedDepreciation').value,'0');
  assert.equal(intel.data.finance.metrics.find(m=>m.key==='residualValue').value,null);
  assert.equal(intel.data.finance.metrics.find(m=>m.key==='residualValue').missing,1);
  assert.equal(intel.data.scope.historicalValuation,false);
  assert.ok(intel.data.timeline.registry.some(e=>e.type==='created'));
  const limitedIntel=await request(intelPath,buildings);
  assert.equal(limitedIntel.status,200);
  assert.equal(limitedIntel.data.finance.state,'restricted');
  assert.equal(limitedIntel.data.timeline.geometry.state,'restricted');
  assert.equal(limitedIntel.data.investments.state,'restricted');
  assert.equal((await request(intelPath,lands)).status,403);
  assert.equal((await request(intelPath)).status,401);
  await prisma.asset.delete({where:{id:historicAsset.id}});
  await prisma.asset.deleteMany({where:{id:{in:[directAsset.id,otherAsset.id]}}});
  const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAMABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==','base64');
  const uploadCampus=async(actor,campus,bytes=jpeg,confirmed='true')=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/digital-twin/maps/campus-source?campus='+encodeURIComponent(campus)+'&confirmed='+confirmed,{method:'POST',headers:{'content-type':'image/jpeg',authorization:'Bearer '+signAccessToken(actor)},body:bytes});
    return {status:r.status,data:await r.json()};
  };
  assert.equal((await uploadCampus(buildings,'الريان')).status,403);
  assert.equal((await uploadCampus(admin,'الحرم الغربي')).status,400);
  assert.equal((await uploadCampus(admin,'الريان',Buffer.from('fake'))).status,400);
  assert.equal((await uploadCampus(admin,'الريان',jpeg,'false')).status,400);
  const eastMap=await uploadCampus(admin,'الحرم الجامعي الشرقي');
  assert.equal(eastMap.status,201,JSON.stringify(eastMap.data));
  assert.equal(eastMap.data.imageWidth,16);assert.equal(eastMap.data.imageHeight,12);
  assert.equal((await uploadCampus(admin,'الحرم الشرقي')).status,409);
  assert.equal((await uploadCampus(admin,'الريان')).status,409);
  const eastOptions=await request('/maps/'+eastMap.data.id+'/link-options',admin);
  assert.equal(eastOptions.status,200);
  assert.ok(!eastOptions.data.buildings.some(b=>b.id===west.id));
  const src=await fetch('http://127.0.0.1:'+server.address().port+'/api/digital-twin/maps/'+eastMap.data.id+'/source',{headers:{authorization:'Bearer '+signAccessToken(admin)}});
  assert.equal(src.status,200);assert.deepEqual(Buffer.from(await src.arrayBuffer()),jpeg);
  assert.equal((await request('/maps/'+eastMap.data.id+'/features',buildings)).status,404);
  await prisma.auditLog.deleteMany({where:{entityId:eastMap.data.id,module:'digital_twin'}});
  await prisma.digitalTwinMap.delete({where:{id:eastMap.data.id}});
  await prisma.digitalTwinFeature.deleteMany({where:{mapId:c1.id}});
  await prisma.digitalTwinMap.delete({where:{id:c1.id}});
  await prisma.mosqueBuilding.delete({where:{id:west.id}});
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
