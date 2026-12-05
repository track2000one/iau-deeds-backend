import { Router } from 'express';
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
const mapSelect = { id: true, code: true, name: true, campus: true, coordinateSpace: true, imageWidth: true, imageHeight: true, status: true, updatedAt: true };
router.get('/maps', async (req, res, next) => {
  try {
    const maps = await prisma.digitalTwinMap.findMany({
      where: { status: visibleStatus(req.authUser) }, select: mapSelect,
      orderBy: [{ campus: 'asc' }, { code: 'asc' }], take: 100,
    });
    res.json({ maps, capabilities: { imageNormalized: true, wgs84: true, editing: false, surveyMeasurements: false } });
  } catch (error) { next(error); }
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
