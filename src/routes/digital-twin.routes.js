import { Router, raw } from 'express';
import { createHash } from 'node:crypto';
import { prisma } from '../prisma.js';
import { z } from 'zod';
import { validateDigitalTwinGeometry } from '../services/digitalTwinGeometry.service.js';

import { validateDraftPolygon } from '../services/digitalTwinDraftPolygon.service.js';

import { propertyIntegration } from '../services/digitalTwinIntegration.service.js';

import { campusCatalog, campusKey, campusCode, sameCampus, editableCampusMap, jpegDimensions } from '../services/digitalTwinCampus.service.js';

import { propertyIntelligence } from '../services/digitalTwinIntelligence.service.js';

import { digitalTwinReadiness } from '../services/digitalTwinReadiness.service.js';

const router = Router();
const canView = (user, module) => user?.role === 'admin' ||
  Boolean(user?.permissions?.some(p => p.module === module && p.canView));
// Mosque-only assignments do not imply access to the entire central registry.
const buildingAccess = (user) => canView(user, 'central_buildings');
const landAccess = (user) => canView(user, 'vacant_lands');
const allowGIS = (req, res, next) => {
  if (!buildingAccess(req.authUser) && !landAccess(req.authUser)) return res.status(403).json({ message: 'لا تملك صلاحية عرض الخريطة' });
  next();
};
router.use(allowGIS);
router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
const visibleStatus = user => user.role === 'admin' ? { in: ['draft', 'published'] } : 'published';
const mapSelect = { id: true, code: true, name: true, campus: true, coordinateSpace: true, imageWidth: true, imageHeight: true, sourceSha256: true, status: true, updatedAt: true };
router.get('/maps', async (req, res, next) => {
  try {
    const maps = await prisma.digitalTwinMap.findMany({
      where: { status: visibleStatus(req.authUser) }, select: mapSelect,
      orderBy: [{ campus: 'asc' }, { code: 'asc' }], take: 101,
    });
    if(maps.length>100)return res.status(409).json({message:'تجاوز عدد الخرائط الحد الحالي'});
    res.json({ maps, capabilities: { imageNormalized: true, wgs84: true, editing: req.authUser.role === 'admin', pointLinking: req.authUser.role === 'admin', surveyMeasurements: false } });
  } catch (error) { next(error); }
});
// Phase 03: immutable approved C1 source; no public URL, no coordinate guessing.
const C1_SHA = '1b8a5941c69fa80f7b6fd7ab886501d0b53ece07ca39676a0812603251bc3221';
router.post('/maps/c1-source', (req,res,next)=>{
  if(req.authUser.role!=='admin')return res.status(403).json({message:'رفع المخطط متاح للمسؤول فقط'});
  next();
}, raw({type:'image/jpeg',limit:'1mb',inflate:false}), async(req,res,next)=>{
  try{
    if(!Buffer.isBuffer(req.body)||req.body.length!==424493||createHash('sha256').update(req.body).digest('hex')!==C1_SHA)
      return res.status(400).json({message:'يرجى اختيار ملف الحرم الغربي الأصلي المعتمد دون تعديل أو ضغط'});
    const existing=await prisma.digitalTwinMap.findUnique({where:{code:'C1-WEST'},select:mapSelect});
    if(existing)return res.status(409).json({message:'مخطط C1 مسجل مسبقًا؛ لا يسمح باستبدال المصدر في هذه المرحلة'});
    const map=await prisma.$transaction(async tx=>{
      const created=await tx.digitalTwinMap.create({data:{code:'C1-WEST',name:'الراكة — الحرم الغربي C1',campus:'الحرم الغربي',coordinateSpace:'image_normalized',sourceName:'الحرم الغربي.jpeg',imageWidth:1600,imageHeight:914,sourceBytes:req.body,sourceSha256:C1_SHA,status:'draft',createdBy:req.authUser.id},select:mapSelect});
      await tx.auditLog.create({data:{userId:req.authUser.id,username:req.authUser.username,userRole:req.authUser.role,action:'create',module:'digital_twin',entity:'campus_map',entityId:created.id,entityLabel:created.name,description:'رفع المخطط الأصلي C1 كمسودة',details:{sha256:C1_SHA,bytes:424493,width:1600,height:914}}});
      return created;
    });
    return res.status(201).json(map);
  }catch(e){if(e?.code==='P2002')return res.status(409).json({message:'مخطط C1 مسجل مسبقًا'});next(e);}
});
// Additional campuses use an immutable administrator-confirmed original JPEG.
router.post('/maps/campus-source', (req,res,next)=>req.authUser.role==='admin'?next():res.status(403).json({message:'رفع المخطط متاح للمسؤول فقط'}),raw({type:'image/jpeg',limit:'5mb',inflate:false}),async(req,res,next)=>{
  try{
    const input=z.object({campus:z.string().trim().min(1).max(250),confirmed:z.literal('true')}).strict().safeParse(req.query);
    if(!input.success)return res.status(400).json({message:'حدد النطاق وأكد مطابقة المخطط الأصلي'});
    const requested=input.data.campus,key=campusKey(requested);
    if(!key||key==='west')return res.status(400).json({message:'للحرم الغربي استخدم رفع C1 الأصلي المعتمد'});
    const known=campusCatalog.find(c=>c.key===key);
    const registered=known?null:await prisma.mosqueBuilding.findFirst({where:{campusLocation:requested,deedId:{not:null},NOT:{buildingNumber:{startsWith:'IMP-'}}},select:{campusLocation:true}});
    if(!known&&!registered)return res.status(400).json({message:'النطاق غير موجود في السجل المركزي'});
    const campus=known?.name||registered.campusLocation;
    const {width,height}=jpegDimensions(req.body);
    const sha=createHash('sha256').update(req.body).digest('hex'),code=campusCode(campus);
    if(sha===C1_SHA)return res.status(409).json({message:'هذا الملف يخص مخطط C1 الأصلي'});
    const map=await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(18450102)::text AS locked`;
      if(await tx.digitalTwinMap.findFirst({where:{OR:[{code},{sourceSha256:sha}]},select:{id:true}}))fail(409,'النطاق أو ملف المخطط مسجل مسبقًا');
      if(await tx.digitalTwinMap.count()>=100)fail(409,'بلغ عدد الخرائط الحد المسموح');
      const created=await tx.digitalTwinMap.create({data:{code,name:'مخطط '+campus,campus,coordinateSpace:'image_normalized',sourceName:code+'.jpeg',imageWidth:width,imageHeight:height,sourceBytes:req.body,sourceSha256:sha,status:'draft',createdBy:req.authUser.id},select:mapSelect});
      await tx.auditLog.create({data:{userId:req.authUser.id,username:req.authUser.username,userRole:req.authUser.role,action:'create',module:'digital_twin',entity:'campus_map',entityId:created.id,entityLabel:created.name,description:'إدراج مخطط نطاق جامعي كمسودة بعد تأكيد المسؤول',details:{campus,sha256:sha,bytes:req.body.length,width,height}}});
      return created;
    });
    res.status(201).json(map);
  }catch(e){if(e?.status>=400&&e.status<500)return res.status(e.status).json({message:e.message});if(e?.code==='P2002')return res.status(409).json({message:'النطاق مسجل مسبقًا'});next(e);}
});
router.get('/maps/:id/source', async(req,res,next)=>{
  try{
    const map=await prisma.digitalTwinMap.findFirst({where:{id:req.params.id,status:visibleStatus(req.authUser),coordinateSpace:'image_normalized',sourceSha256:{not:null}},select:{sourceBytes:true,sourceSha256:true,code:true,campus:true}});
    if(!map?.sourceBytes||map.code!==campusCode(map.campus)||createHash('sha256').update(map.sourceBytes).digest('hex')!==map.sourceSha256||(map.code==='C1-WEST'&&map.sourceSha256!==C1_SHA))return res.status(404).json({message:'مصدر المخطط غير متوفر'});
    res.set('Cache-Control','private, no-store');
    res.set('X-Content-Type-Options','nosniff');
    res.type('image/jpeg').send(Buffer.from(map.sourceBytes));
  }catch(e){next(e);}
});
router.get('/maps/:id/features', async (req, res, next) => {
  try {
    const map = await prisma.digitalTwinMap.findFirst({ where: { id: req.params.id, status: visibleStatus(req.authUser) }, select: mapSelect });
    if (!map) return res.status(404).json({ message: 'الخريطة غير متوفرة' });
    const kinds = ['unregistered'];
    if (buildingAccess(req.authUser)) kinds.push('building');
    if (landAccess(req.authUser)) kinds.push('vacant_land');
    const rows = await prisma.digitalTwinFeature.findMany({
      where: { mapId: map.id, status: visibleStatus(req.authUser), kind: { in: kinds } },
      select: { id: true, kind: true, label: true, geometry: true, status: true, buildingId: true, vacantLandId: true, updatedAt: true },
      orderBy: { id: 'asc' }, take: 501,
    });
    // Avoid an apparently complete map when a response limit is exceeded.
    if (rows.length > 500) return res.status(409).json({ message: 'تجاوزت الخريطة الحد الحالي للأشكال؛ يلزم تقسيم النطاق' });
    res.json({ map, features: rows });
  } catch (error) { next(error); }
});

// Phase 04: explicit, reviewed-by-operator point associations. No auto-matching,
// cadastral boundary edits, or changes to the original registry records.
const vertexInput=z.tuple([z.number().finite().min(0).max(1),z.number().finite().min(0).max(1)]);
const linkInput=z.object({
  kind:z.enum(['building','vacant_land','unregistered']),
  recordId:z.string().trim().min(1).max(200).optional(),
  label:z.string().trim().min(1).max(200).optional(),
  coordinates:vertexInput.optional(),
  vertices:z.array(vertexInput).min(3).max(200).optional(),
  confirmed:z.literal(true),
}).strict().refine(v=>Boolean(v.coordinates)!==Boolean(v.vertices));
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const adminOnly=(req,res,next)=>req.authUser.role==='admin'?next():res.status(403).json({message:'الربط المكاني متاح للمسؤول فقط'});
const draftMapWhere=id=>({id,status:'draft',coordinateSpace:'image_normalized',sourceSha256:{not:null},sourceBytes:{not:null}});
const validDraft=map=>editableCampusMap(map)&&(map.code!=='C1-WEST'||map.sourceSha256===C1_SHA);
router.get('/maps/:id/link-options',adminOnly,async(req,res,next)=>{
  try{
    const map=await prisma.digitalTwinMap.findFirst({where:draftMapWhere(req.params.id),select:{id:true,code:true,campus:true,status:true,coordinateSpace:true,sourceSha256:true}});
    if(!validDraft(map))return res.status(409).json({message:'المخطط غير متوفر للربط'});
    const [rows,links,availability]=await Promise.all([
      prisma.mosqueBuilding.findMany({where:{deedId:{not:null},NOT:{buildingNumber:{startsWith:'IMP-'}}},select:{id:true,name:true,buildingNumber:true,campusLocation:true,city:true,district:true,deed:{select:{deedNumber:true}}},orderBy:[{buildingNumber:'asc'},{id:'asc'}]}),
      prisma.digitalTwinFeature.findMany({where:{mapId:map.id,status:{in:['draft','published']}},select:{buildingId:true,vacantLandId:true}}),
      prisma.$queryRaw`SELECT to_regclass('public."VacantLand"') IS NOT NULL AS available`
    ]);
    const linkedBuildings=new Set(links.map(l=>l.buildingId)),linkedLands=new Set(links.map(l=>l.vacantLandId));
    const buildings=rows.filter(b=>sameCampus(b.campusLocation,map.campus)).map(b=>({...b,linked:linkedBuildings.has(b.id)}));
    const landAvailable=Boolean(availability[0]?.available);
    const lands=landAvailable?(await prisma.vacantLand.findMany({where:{status:'VERIFIED_VACANT'},select:{id:true,code:true,name:true,campus:true,deed:{select:{deedNumber:true}}},orderBy:{code:'asc'}})).filter(l=>sameCampus(l.campus,map.campus)).map(l=>({...l,linked:linkedLands.has(l.id)})):[];
    res.json({buildings,lands,landAvailable});
  }catch(e){next(e);}
});
router.post('/maps/:id/point-links',adminOnly,async(req,res,next)=>{
  const parsed=linkInput.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({message:'حدد موقعًا صالحًا وسجلًا واضحًا وأكد المطابقة'});
  const input=parsed.data;
  try{
    const result=await prisma.$transaction(async tx=>{
      // Serialize link creation on this map, including repeated requests.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${req.params.id})::bigint)::text AS locked`;
      const map=await tx.digitalTwinMap.findFirst({where:draftMapWhere(req.params.id),select:{id:true,code:true,campus:true,status:true,coordinateSpace:true,sourceSha256:true,sourceName:true}});
      if(!validDraft(map))fail(409,'المخطط الأصلي غير متوفر كمسودة قابلة للربط');
      const coordinates=input.coordinates?.map(v=>Math.round(v*1000000)/1000000);
      const geometry=input.vertices?validateDraftPolygon(input.vertices):validateDigitalTwinGeometry({type:'Point',coordinates},'image_normalized');
      let buildingId=null,vacantLandId=null,label=input.label??null;
      if(input.kind==='unregistered'){
        if(input.recordId||!label)fail(400,'الموقع غير المدرج يحتاج وصفًا ولا يقبل معرف سجل');
      }else{
        if(!input.recordId)fail(400,'اختر السجل الفعلي');
        if(input.kind==='building'){
          const b=await tx.mosqueBuilding.findUnique({where:{id:input.recordId},select:{id:true,name:true,buildingNumber:true,campusLocation:true,deedId:true}});
          if(!b||!b.deedId||b.buildingNumber.startsWith('IMP-'))fail(404,'المبنى المعتمد غير متوفر');
          if(!sameCampus(b.campusLocation,map.campus))fail(409,'موقع المبنى في السجل لا يطابق نطاق المخطط المحدد؛ راجع بياناته');
          buildingId=b.id;label=[b.buildingNumber,b.name].filter(Boolean).join(' — ');
        }else{
          const [availability]=await tx.$queryRaw`SELECT to_regclass('public."VacantLand"') IS NOT NULL AS available`;
          if(!availability?.available)fail(409,'ربط الأراضي الشاغرة غير متاح قبل تهيئة جدولها في الإنتاج');
          const land=await tx.vacantLand.findUnique({where:{id:input.recordId},select:{id:true,code:true,name:true,campus:true,status:true}});
          if(!land)fail(404,'الأرض غير متوفرة');
          if(!sameCampus(land.campus,map.campus))fail(409,'الأرض لا تطابق نطاق المخطط المحدد');
          if(land.status!=='VERIFIED_VACANT')fail(409,'الأرض غير معتمدة كشاغرة');
          vacantLandId=land.id;label=[land.code,land.name].join(' — ');
        }
      }
      const existing=await tx.digitalTwinFeature.findMany({where:{mapId:map.id,status:{in:['draft','published']}},select:{id:true,kind:true,buildingId:true,vacantLandId:true,geometry:true},take:501});
      if(existing.length>=500)fail(409,'بلغ المخطط الحد الحالي للأشكال');
      if(existing.some(f=>(buildingId&&f.buildingId===buildingId)||(vacantLandId&&f.vacantLandId===vacantLandId)))fail(409,'السجل مرتبط بالفعل بهذا المخطط');
      if(coordinates&&existing.some(f=>f.geometry?.type==='Point'&&Array.isArray(f.geometry.coordinates)&&Math.abs(f.geometry.coordinates[0]-coordinates[0])<0.000001&&Math.abs(f.geometry.coordinates[1]-coordinates[1])<0.000001))fail(409,'يوجد ارتباط عند النقطة نفسها');
      if(existing.some(f=>JSON.stringify(f.geometry)===JSON.stringify(geometry)))fail(409,'الشكل مطابق لارتباط موجود');
      const feature=await tx.digitalTwinFeature.create({data:{mapId:map.id,kind:input.kind,label,geometry,sourceName:map.sourceName,status:'draft',buildingId,vacantLandId,createdBy:req.authUser.id,updatedBy:req.authUser.id}});
      await tx.auditLog.create({data:{userId:req.authUser.id,username:req.authUser.username,userRole:req.authUser.role,action:'create',module:'digital_twin',entity:'map_point_link',entityId:feature.id,entityLabel:label,description:input.vertices?'ربط مضلع صوري بالسجل كمسودة':'ربط نقطة صورية بالسجل كمسودة',details:{mapId:map.id,kind:input.kind,buildingId,vacantLandId,coordinateSpace:'image_normalized',geometry}}});
      return feature;
    },{timeout:15000});
    return res.status(201).json(result);
  }catch(e){if(e?.status>=400&&e.status<500)return res.status(e.status).json({message:e.message});next(e);}
});
// Editing changes geometry only, preserving the canonical association and its audit history.
const polygonEdit=z.object({vertices:z.array(vertexInput).min(3).max(200),expectedUpdatedAt:z.string().datetime(),confirmed:z.literal(true)}).strict();
router.patch('/maps/:id/features/:featureId/geometry',adminOnly,async(req,res,next)=>{
  const parsed=polygonEdit.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({message:'بيانات تعديل المضلع غير صالحة'});
  try{
    const geometry=validateDraftPolygon(parsed.data.vertices);
    const updated=await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${req.params.id})::bigint)::text AS locked`;
      const map=await tx.digitalTwinMap.findFirst({where:draftMapWhere(req.params.id),select:{id:true,code:true,campus:true,status:true,coordinateSpace:true,sourceSha256:true}});
      if(!validDraft(map))fail(409,'المخطط ليس مسودة قابلة للتعديل');
      const old=await tx.digitalTwinFeature.findFirst({where:{id:req.params.featureId,mapId:map.id,status:'draft'}});
      if(!old)fail(404,'الشكل غير متوفر كمسودة');
      if(old.updatedAt.toISOString()!==parsed.data.expectedUpdatedAt)fail(409,'تم تعديل الشكل من مستخدم آخر؛ حدّث الخريطة');
      const siblings=await tx.digitalTwinFeature.findMany({where:{mapId:map.id,status:{in:['draft','published']},id:{not:old.id}},select:{geometry:true}});
      if(siblings.some(f=>JSON.stringify(f.geometry)===JSON.stringify(geometry)))fail(409,'الشكل مطابق لارتباط موجود');
      const result=await tx.digitalTwinFeature.update({where:{id:old.id},data:{geometry,updatedBy:req.authUser.id}});
      await tx.auditLog.create({data:{userId:req.authUser.id,username:req.authUser.username,userRole:req.authUser.role,action:'update',module:'digital_twin',entity:'map_geometry',entityId:old.id,entityLabel:old.label,description:'تعديل مضلع صوري مع الحفاظ على السجل المرتبط',details:{mapId:map.id,before:old.geometry,after:geometry}}});
      return result;
    },{timeout:15000});
    res.json(updated);
  }catch(e){if(e?.status>=400&&e.status<500)return res.status(e.status).json({message:e.message});next(e);}
});
router.get('/properties/:kind/:id/integration',async(req,res,next)=>{
  try{
    const result=await propertyIntegration(prisma,req.authUser,req.params.kind,req.params.id);
    res.set('Cache-Control','private, no-store');
    if(result.status!==200)return res.status(result.status).json({message:result.message});
    res.json(result.data);
  }catch(e){if(e?.code==='P2021')return res.status(503).json({message:'سجل العقار غير مهيأ في قاعدة البيانات'});next(e);}
});
router.get('/properties/:kind/:id/intelligence',async(req,res,next)=>{
 try{
  const result=await propertyIntelligence(prisma,req.authUser,req.params.kind,req.params.id);
  res.set('Cache-Control','private, no-store');
  if(result.status!==200)return res.status(result.status).json({message:result.message});
  res.json(result.data);
 }catch(e){if(e?.code==='P2021')return res.status(503).json({message:'سجل العقار غير مهيأ في قاعدة البيانات'});next(e);}
});
router.get('/readiness',adminOnly,async(req,res,next)=>{
 try{res.json(await digitalTwinReadiness(prisma));}catch(e){next(e);}
});
export default router;
