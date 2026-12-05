import {createHash} from 'node:crypto';
export const normalizeCampus=v=>String(v??'').normalize('NFKC').replace(/[\u064b-\u065f\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/\s+/g,' ').trim().toLowerCase();
export const campusCatalog=[
 {key:'west',name:'الحرم الغربي',aliases:['الغربي','الحرم الجامعي الغربي','الراكة - الحرم الغربي','الراكة – الحرم الغربي','الراكة — الحرم الغربي','C1','C1-WEST']},
 {key:'east',name:'الحرم الشرقي',aliases:['الشرقي','الحرم الجامعي الشرقي','المدينة الجامعية الملك فيصل','المدينة الجامعية - الملك فيصل']},
 {key:'rayyan',name:'الريان',aliases:['الحرم الجامعي الريان','حرم الريان','الحرم الجامعي بالريان']},
 {key:'north-rakkah',name:'الراكة الشمالية',aliases:['الراكة الشماليه','الحرم الجامعي الراكة الشمالية']},
 {key:'abdullah-fouad',name:'عبدالله فؤاد',aliases:['عبد الله فؤاد','الحرم الجامعي عبدالله فؤاد','حي عبدالله فؤاد']},
];
export const campusKey=v=>{
 const n=normalizeCampus(v);
 if(!n)return '';
 return campusCatalog.find(c=>[c.name,...c.aliases].some(a=>normalizeCampus(a)===n))?.key||'other:'+n;
};
export const sameCampus=(a,b)=>Boolean(campusKey(a)&&campusKey(a)===campusKey(b));
export const campusCode=v=>{const key=campusKey(v);return key==='west'?'C1-WEST':'CAMPUS-'+createHash('sha256').update(key).digest('hex').slice(0,24).toUpperCase();};
export const editableCampusMap=map=>Boolean(map&&map.coordinateSpace==='image_normalized'&&map.status==='draft'&&map.sourceSha256&&campusKey(map.campus)&&map.code===campusCode(map.campus));
// Structural JPEG validation; original bytes retained. No SVG, HTML or arbitrary URLs.
export function jpegDimensions(bytes){
 const bad=()=>{throw Object.assign(new Error('ملف JPEG غير صالح أو أبعاده تتجاوز الحد المسموح'),{status:400});};
 if(!Buffer.isBuffer(bytes)||bytes.length<20||bytes.length>5*1024*1024||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)bad();
 let offset=2,dimensions=null;
 while(offset<bytes.length-2){
  if(bytes[offset++]!==255)bad();
  while(bytes[offset]===255)offset++;
  const marker=bytes[offset++];
  if(marker===217||marker===216||marker===0||offset+2>bytes.length)bad();
  const length=bytes.readUInt16BE(offset);
  if(length<2||offset+length>bytes.length-2)bad();
  if([192,193,194].includes(marker)){
   if(length<8||dimensions)bad();
   const height=bytes.readUInt16BE(offset+3),width=bytes.readUInt16BE(offset+5);
   if(!width||!height||width>6000||height>6000||width*height>24000000)bad();
   dimensions={width,height};
  }
  if(marker===218){if(!dimensions)bad();return dimensions;}
  offset+=length;
 }
 bad();
}
