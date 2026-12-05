import { validateDigitalTwinGeometry } from './digitalTwinGeometry.service.js';

// A simple exterior ring on the original image. Not a surveyed boundary.
// Quantize before validation so saved coordinates cannot collapse valid edges.
export const validateDraftPolygon = vertices => {
  const reject=message=>{throw Object.assign(new Error(message),{status:400});};
  if(!Array.isArray(vertices)||vertices.length<3||vertices.length>200)reject('ارسم من 3 إلى 200 رأسًا');
  const ring=vertices.map(p=>{
    if(!Array.isArray(p)||p.length!==2||!p.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1))reject('إحداثيات صورية غير صالحة');
    return p.map(v=>Math.round(v*1e6)/1e6);
  });
  if(new Set(ring.map(p=>p.join(','))).size!==ring.length)reject('لا يسمح بتكرار رؤوس المضلع');
  // Integer micro-coordinates keep orientation tests exact at this scale.
  const pts=ring.map(p=>p.map(v=>Math.round(v*1e6)));
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const on=(a,b,c)=>cross(a,b,c)===0&&c[0]>=Math.min(a[0],b[0])&&c[0]<=Math.max(a[0],b[0])&&c[1]>=Math.min(a[1],b[1])&&c[1]<=Math.max(a[1],b[1]);
  const intersects=(a,b,c,d)=>{
    const x=cross(a,b,c),y=cross(a,b,d),z=cross(c,d,a),w=cross(c,d,b);
    return (Math.sign(x)*Math.sign(y)<0&&Math.sign(z)*Math.sign(w)<0)||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b);
  };
  const n=pts.length;
  for(let i=0;i<n;i++){
    const a=pts[i],b=pts[(i+1)%n],prev=pts[(i+n-1)%n];
    if(cross(prev,a,b)===0&&((prev[0]-a[0])*(b[0]-a[0])+(prev[1]-a[1])*(b[1]-a[1]))>0)reject('حدود متراجعة أو متداخلة');
    for(let j=i+1;j<n;j++){
      if(j===i+1||(i===0&&j===n-1))continue;
      if(intersects(a,b,pts[j],pts[(j+1)%n]))reject('المضلع يتقاطع مع نفسه');
    }
  }
  return validateDigitalTwinGeometry({type:'Polygon',coordinates:[[...ring,ring[0]]]},'image_normalized');
};
