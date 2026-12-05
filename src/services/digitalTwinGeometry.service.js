// Image-space coordinates are fractions of the original image, not GIS coordinates.
// WGS84 uses longitude, latitude. This validates structure and ranges, not survey
// accuracy or polygon topology; publication requires a later verification step.
const invalid = (message) => { throw Object.assign(new Error(message), { status: 400 }); };
export const validateDigitalTwinGeometry = (geometry, coordinateSpace) => {
  if (!['image_normalized', 'wgs84'].includes(coordinateSpace)) invalid('نظام إحداثيات غير مدعوم');
  if (!geometry || typeof geometry !== 'object' || Array.isArray(geometry)) invalid('الشكل الهندسي مطلوب');
  let vertices = 0;
  const position = (p) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) invalid('الإحداثيات غير صالحة');
    const [x, y] = p;
    const valid = coordinateSpace === 'image_normalized'
      ? x >= 0 && x <= 1 && y >= 0 && y <= 1
      : x >= -180 && x <= 180 && y >= -90 && y <= 90;
    if (!valid || ++vertices > 5000) invalid('الإحداثيات خارج النطاق أو عدد النقاط يتجاوز الحد');
  };
  const ring = (r) => {
    if (!Array.isArray(r) || r.length < 4) invalid('يجب أن تكون حدود المضلع مغلقة وتضم ثلاث نقاط مختلفة على الأقل');
    r.forEach(position);
    const [a, b] = r[0], [c, d] = r[r.length - 1];
    if (a !== c || b !== d || new Set(r.slice(0, -1).map(p => p.join(','))).size < 3) invalid('حدود المضلع غير مغلقة أو غير مكتملة');
    const twiceArea = r.slice(1).reduce((sum, p, i) => sum + r[i][0] * p[1] - p[0] * r[i][1], 0);
    if (twiceArea === 0) invalid('المضلع بلا مساحة');
  };
  const polygon = (p) => {
    if (!Array.isArray(p) || !p.length) invalid('المضلع فارغ');
    p.forEach(ring);
  };
  if (geometry.type === 'Point') position(geometry.coordinates);
  else if (geometry.type === 'Polygon') polygon(geometry.coordinates);
  else if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates) && geometry.coordinates.length) geometry.coordinates.forEach(polygon);
  else invalid('نوع الشكل الهندسي غير مدعوم');
  return { type: geometry.type, coordinates: geometry.coordinates };
};
