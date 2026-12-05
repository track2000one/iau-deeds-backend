import { Router, raw } from 'express';
import { createHash } from 'node:crypto';
import { prisma } from '../prisma.js';

const router = Router();
const canView = (user, module) => user?.role === 'admin' ||
  Boolean(user?.permissions?.some(p => p.module === module && p.canView));
const buildingAccess = (user) => canView(user, 'central_buildings') || canView(user, 'mosques');
const landAccess = (user) => canView(user, 'vacant_lands');
const allowGIS = (req, res, next) => {
  if (!buildingAccess(req.authUser) && !landAccess(req.authUser)) return res.status(403).json({ message: 'لا تملك صلاحية عرض الخريطة' });
  next();
};
router.use(allowGIS);
const visibleStatus = user => user.role === 'admin' ? { in: ['draft', 'published'] } : 'published';
const mapSelect = { id: true, code: true, name: true, campus: true, coordinateSpace: true, imageWidth: true, imageHeight: true, sourceSha256: true, status: true, updatedAt: true };
router.get('/maps', async (req, res, next) => {
  try {
    const maps = await prisma.digitalTwinMap.findMany({
      where: { status: visibleStatus(req.authUser) }, select: mapSelect,
      orderBy: [{ campus: 'asc' }, { code: 'asc' }], take: 100,
    });
    res.json({ maps, capabilities: { imageNormalized: true, wgs84: true, editing: false, surveyMeasurements: false } });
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
router.get('/maps/:id/source', async(req,res,next)=>{
  try{
    const map=await prisma.digitalTwinMap.findFirst({where:{id:req.params.id,status:visibleStatus(req.authUser),coordinateSpace:'image_normalized',sourceSha256:C1_SHA},select:{sourceBytes:true}});
    if(!map?.sourceBytes)return res.status(404).json({message:'مصدر المخطط غير متوفر'});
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
      select: { id: true, kind: true, label: true, geometry: true, status: true, buildingId: true, vacantLandId: true },
      orderBy: { id: 'asc' }, take: 501,
    });
    // Avoid an apparently complete map when a response limit is exceeded.
    if (rows.length > 500) return res.status(409).json({ message: 'تجاوزت الخريطة الحد الحالي للأشكال؛ يلزم تقسيم النطاق' });
    res.json({ map, features: rows });
  } catch (error) { next(error); }
});
export default router;
