// Read-only observed events and current financial data. Not a historical valuation.
const can=(u,m)=>u?.role==='admin'||Boolean(u?.permissions?.some(p=>p.module===m&&p.canView));
const limit=50;
const skipped=state=>({state,items:[]});
const section=async(allowed,fn)=>{
 if(!allowed)return skipped('restricted');
 try{const rows=await fn();return {state:rows.length>limit?'partial':'ready',items:rows.slice(0,limit)};}
 catch{return skipped('error');}
};
const event=(id,type,date,label)=>({id,type,date,label});
const moneyFields=['acquisitionCost','purchaseValueBeforeVat','purchaseValueIncludingVat','depreciationAmount','accumulatedDepreciation','residualValue','netBookValue'];
const numericSelect=Object.fromEntries(moneyFields.map(k=>[k,true]));
export async function assetFinance(db,where){
 const a=await db.asset.aggregate({where,_count:{_all:true,...numericSelect},_sum:numericSelect});
 return {state:'ready',count:a._count._all,metrics:moneyFields.map(key=>({key,recorded:a._count[key],missing:a._count._all-a._count[key],value:a._sum[key]==null?null:String(a._sum[key])}))};
}
export async function propertyIntelligence(db,user,kind,id){
 if(!['building','vacant_land'].includes(kind))return {status:400,message:'نوع العقار غير مدعوم'};
 const building=kind==='building';
 if(!can(user,building?'central_buildings':'vacant_lands'))return {status:403,message:'لا تملك صلاحية عرض هذا العقار'};
 const p=building?await db.mosqueBuilding.findUnique({where:{id},select:{id:true,deedId:true,createdAt:true,registrationAt:true,updatedAt:true,constructionYear:true}}):await db.vacantLand.findUnique({where:{id},select:{id:true,deedId:true,createdAt:true,updatedAt:true,verifiedAt:true,inspectionDate:true}});
 if(!p)return {status:404,message:'العقار غير متوفر'};
 const base=[event('created','created',p.createdAt,'إنشاء السجل في المنصة'),event('updated','updated',p.updatedAt,'آخر تحديث مسجل')];
 if(building&&p.registrationAt)base.push(event('registered','registered',p.registrationAt,'تاريخ التسجيل المدخل'));
 if(!building&&p.verifiedAt)base.push(event('verified','verified',p.verifiedAt,'تاريخ التحقق من الأرض'));
 if(!building&&p.inspectionDate)base.push(event('land_inspection','inspection',p.inspectionDate,'تاريخ معاينة الأرض المسجل'));
 const history=await section(building&&can(user,'site_inspections'),async()=> (await db.siteInspection.findMany({where:{buildingId:id},select:{id:true,inspectionNumber:true,title:true,visitDate:true},orderBy:[{visitDate:'desc'},{id:'asc'}],take:limit+1})).map(r=>event(r.id,'inspection',r.visitDate,r.inspectionNumber+' — '+r.title)));
 if(!building)history.state='not_applicable';
 const geometry=await section(user.role==='admin',async()=>{
  const features=await db.digitalTwinFeature.findMany({where:building?{buildingId:id}:{vacantLandId:id},select:{id:true},take:501});
  if(features.length>500)throw Error('feature limit');
  return (await db.auditLog.findMany({where:{module:'digital_twin',entity:{in:['map_point_link','map_geometry']},entityId:{in:features.map(f=>f.id)},status:'success'},select:{id:true,entity:true,action:true,createdAt:true},orderBy:[{createdAt:'desc'},{id:'asc'}],take:limit+1})).map(r=>event(r.id,'geometry',r.createdAt,r.entity==='map_geometry'?'تعديل الشكل المكاني':'إنشاء الارتباط المكاني'));
 });
 const finance=building&&can(user,'assets')?await assetFinance(db,{isInCurrentCycle:true,excelPayload:{path:['centralBuildingId'],equals:id}}).catch(()=>({state:'error',count:null,metrics:[]})):{state:building?'restricted':'not_applicable',count:null,metrics:[]};
 const accounting=await section(building&&can(user,'accounting_transformation'),()=>db.accountingTransformationRecord.findMany({where:{recordType:'building',cycle:{isCurrent:true},payload:{path:['centralBuildingId'],equals:id}},select:{id:true,recordNumber:true,valuationProgress:true,committeeStatus:true,updatedAt:true},orderBy:[{updatedAt:'desc'},{id:'asc'}],take:limit+1}));
 if(!building)accounting.state='not_applicable';
 let investments={state:'restricted',items:[]};
 if(can(user,'investments')){
  if(!p.deedId)investments={state:'not_applicable',items:[]};
  else try{
   const rows=await db.investmentOpportunity.groupBy({by:['currency'],where:{isActive:true,area:{site:{OR:[{deedId:p.deedId},{deedLinks:{some:{deedId:p.deedId}}}]}}},_count:{_all:true,estimatedValue:true},_sum:{estimatedValue:true},orderBy:{currency:'asc'},take:51});
   investments={state:rows.length>50?'partial':'ready',items:rows.slice(0,50).map(r=>({currency:r.currency,count:r._count._all,recorded:r._count.estimatedValue,value:r._sum.estimatedValue==null?null:String(r._sum.estimatedValue)}))};
  }catch{investments={state:'error',items:[]};}
 }
 return {status:200,data:{kind,propertyId:id,generatedAt:new Date().toISOString(),constructionYear:building?p.constructionYear:null,timeline:{registry:base,inspections:history,geometry},finance,accounting,investments,scope:{finance:'current_cycle_explicit_building_id',investment:'shared_deed_active_estimates',historicalValuation:false,currency:'asset_currency_not_stored'}}};
}
