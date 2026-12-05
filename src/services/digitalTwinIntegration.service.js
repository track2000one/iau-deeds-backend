// Read-only, permission-scoped cross-module summaries. Never infer property
// identity from a building number, label, or proximity.
const can=(user,module)=>user?.role==='admin'||Boolean(user?.permissions?.some(p=>p.module===module&&p.canView));
const limit=25;
const section=async(allowed,query)=>{
  if(!allowed)return {state:'restricted',items:[]};
  try{
    const rows=await query();
    return {state:rows.length>limit?'partial':'ready',items:rows.slice(0,limit)};
  }catch{return {state:'error',items:[]};}
};
const byId={id:'asc'};
export async function propertyIntegration(db,user,kind,id){
  if(!['building','vacant_land'].includes(kind))return {status:400,message:'نوع العقار غير مدعوم'};
  // Central registry permission is required for the cross-module building view;
  // mosque-only access can be narrower than registry access.
  if(!can(user,kind==='building'?'central_buildings':'vacant_lands'))return {status:403,message:'لا تملك صلاحية عرض هذا العقار'};
  const building=kind==='building';
  const property=building
    ?await db.mosqueBuilding.findUnique({where:{id},select:{id:true,deedId:true}})
    :await db.vacantLand.findUnique({where:{id},select:{id:true,deedId:true}});
  if(!property)return {status:404,message:'العقار غير متوفر'};
  const deedId=property.deedId;
  const query=(model,where,select,orderBy=byId)=>db[model].findMany({where,select,orderBy,take:limit+1});
  const unavailable={state:'not_applicable',items:[]};
  const deedSection=(module,run)=>deedId?section(can(user,module),run):Promise.resolve(can(user,module)?unavailable:{state:'restricted',items:[]});
  const direct=(module,run)=>building?section(can(user,module),run):Promise.resolve(can(user,module)?unavailable:{state:'restricted',items:[]});
  const [deeds,assets,accounting,inspections,relatedInspections,lands,investments,mosqueSites,fieldVisits]=await Promise.all([
    deedSection('deeds',()=>query('deed',{id:deedId},{id:true,deedNumber:true,propertyDescription:true})),
    direct('assets',()=>query('asset',{isInCurrentCycle:true,excelPayload:{path:['centralBuildingId'],equals:id}},{id:true,itemNumber:true,assetNumber:true,name:true,status:true})),
    direct('accounting_transformation',()=>query('accountingTransformationRecord',{recordType:'building',cycle:{isCurrent:true},payload:{path:['centralBuildingId'],equals:id}},{id:true,recordNumber:true,assetDescription:true,committeeStatus:true,overallProgress:true})),
    direct('site_inspections',()=>query('siteInspection',{buildingId:id},{id:true,inspectionNumber:true,title:true,visitDate:true,workflowStatus:true},[{visitDate:'desc'},byId])),
    deedSection('site_inspections',()=>query('siteInspection',{deedId,buildingId:null},{id:true,inspectionNumber:true,title:true,visitDate:true,workflowStatus:true},[{visitDate:'desc'},byId])),
    deedSection('vacant_lands',()=>query('vacantLand',{deedId,...(!building?{id:{not:id}}:{})},{id:true,code:true,name:true,status:true})),
    deedSection('investments',()=>query('investmentArea',{site:{OR:[{deedId},{deedLinks:{some:{deedId}}}]}},{id:true,areaCode:true,name:true,occupancyStatus:true,site:{select:{id:true,code:true,name:true}},opportunities:{select:{id:true,opportunityNumber:true,title:true,status:true},orderBy:byId,take:limit+1}})),
    // Only administrators have unrestricted mosque-site/visit scope. Other
    // users must use the original module, which enforces assignment rules.
    building?section(user.role==='admin',()=>query('mosqueSite',{buildingId:id},{id:true,name:true,siteType:true,status:true})):Promise.resolve(unavailable),
    building?section(user.role==='admin',()=>query('mosqueFieldVisit',{site:{buildingId:id}},{id:true,visitNumber:true,visitDate:true,workflowStatus:true,site:{select:{id:true,name:true}},tour:{select:{id:true,tourNumber:true}}},[{visitDate:'desc'},byId])):Promise.resolve(unavailable)
  ]);
  // Nested opportunities have their own explicit truncation marker.
  const areas=investments.items.map(a=>({...a,opportunitiesPartial:a.opportunities.length>limit,opportunities:a.opportunities.slice(0,limit)}));
  return {status:200,data:{kind,propertyId:id,scope:{assets:'current_cycle',accounting:'current_cycle',related:'shared_deed_only'},sections:{deeds,assets,accounting,inspections,relatedInspections,lands,investments:{...investments,items:areas},mosqueSites,fieldVisits}}};
}
