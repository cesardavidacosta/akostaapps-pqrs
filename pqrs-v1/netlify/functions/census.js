const {code8,codeHash,htmlMail}=require('../lib/institutional');
const {createClient}=require('@supabase/supabase-js');
const crypto=require('node:crypto');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const clean=(v,n=120)=>typeof v==='string'?v.trim().slice(0,n):'';
const reply=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(data)});
const check=r=>{if(r.error)throw Error(r.error.message);return r.data};
const uuid=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/i.test(x);
const preview=e=>process.env.CONTEXT==='deploy-preview'||/^deploy-preview-\d+--/i.test((e.headers?.host||e.headers?.Host||''));
const normalize=(v,kind)=>clean(v,40).toUpperCase().replace(kind==='tower'?/^TORRE\s+/ : /^(?:APARTAMENTO|APTO\.?)\s+/, '').trim();
const key=(t,a)=>JSON.stringify([normalize(t,'tower'),normalize(a,'apartment')]);
const isTest=t=>normalize(t,'tower')==='PRUEBA';
const testUnit=(t,a)=>t==='PRUEBA'&&a==='001';
const emailOk=x=>/^\S+@\S+\.\S+$/.test(x)&&x.length<=254;
const bands=['0-5','6-12','13-17','18-28','29-59','60+'];
async function send(to,subject,text){if(!process.env.RESEND_API_KEY||!process.env.MAIL_FROM)return false;try{const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.MAIL_FROM,to:[to],subject,text,html:htmlMail(subject,text)})});return r.ok}catch{return false}}
exports.handler=async e=>{try{
 if(e.httpMethod!=='POST')return reply(405,{error:'Método no permitido'});
 if(!process.env.SUPABASE_URL||!process.env.SUPABASE_SERVICE_ROLE_KEY)return reply(503,{error:'Servicio no configurado'});
 if((e.body||'').length>80000)return reply(413,{error:'Solicitud demasiado grande'});
 let b;try{b=JSON.parse(e.body||'{}')}catch{return reply(400,{error:'Solicitud inválida'})}
 if(!b||typeof b!=='object')return reply(400,{error:'Solicitud inválida'});
 const db=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
 const org=check(await db.from('pq_orgs').select('id,name').eq('slug',clean(b.org||'arboleda',80)).maybeSingle());if(!org)return reply(404,{error:'Organización no encontrada'});
 const test=preview(e);const policy=clean(process.env.CENSUS_POLICY_VERSION,80);const url=clean(process.env.CENSUS_POLICY_URL,1000);const enabled=test||(process.env.CENSUS_ENABLED==='true'&&policy&&/^https:\/\//i.test(url));
 const version=test?'PRUEBA-NO-DATOS-REALES':policy;
 if(b.action==='config')return reply(200,{name:org.name,enabled:!!enabled,test,policy:version,url:test?'':url});
 async function limit(key){return check(await db.rpc('pq_code_limit',{p_org:org.id,p_key:hash('census:'+key)}))}
 if(['submit','verify'].includes(b.action)){
  if(!enabled)return reply(503,{error:'Registro poblacional aún no habilitado'});
  const ip=e.headers?.['x-nf-client-connection-ip'];if(!ip)return reply(503,{error:'Verificación temporalmente no disponible'});
  if(!await limit(b.action+':ip:'+ip))return reply(429,{error:'Demasiados intentos. Intenta en 15 minutos.'});
  if(b.action==='verify'){
   const token=clean(b.token,8),email=clean(b.email,254).toLowerCase();if(!emailOk(email)||typeof b.token!=='string'||!/^\d{8}$/.test(b.token.trim()))return reply(400,{error:'Código inválido'});
   if(!await limit('verify:email:'+email))return reply(429,{error:'Demasiados intentos. Intenta en 15 minutos.'});
   const digest=codeHash(org.id,'census',email,token);
   // En preview solo se pueden confirmar solicitudes de prueba; en producción solo las reales.
   const t=check(await db.from('pq_service_tokens').select('entity_id').eq('org_id',org.id).eq('token_hash',digest).eq('purpose','census').maybeSingle());
   if(!t)return reply(400,{error:'Código inválido o vencido'});
   const h=check(await db.from('pq_households').select('policy_version,email').eq('org_id',org.id).eq('id',t.entity_id).maybeSingle());
   if(!h||h.email.toLowerCase()!==email||(h.policy_version==='PRUEBA-NO-DATOS-REALES')!==test)return reply(400,{error:'Código inválido'});
   const r=await db.rpc('pq_v12_census_verify',{p_org:org.id,p_hash:digest});if(r.error)return reply(400,{error:'Código vencido, utilizado o solicitud no vigente'});return reply(200,{ok:true});
  }
  const tower=normalize(b.tower,'tower'), apartment=normalize(b.apartment,'apartment');
  if(test?!testUnit(tower,apartment):isTest(tower))return reply(400,{error:test?'Usa únicamente PRUEBA / 001':'Unidad no válida'});
  const responsible=clean(b.responsible),email=clean(b.email,254).toLowerCase(),phone=clean(b.phone,40),tenure=clean(b.tenure,30);
  if(b.consent!==true||b.policy!==version||!responsible||!emailOk(email)||!phone||!['propietario','arrendatario','autorizado'].includes(tenure))return reply(400,{error:'Completa los datos y la autorización'});
  if(!await limit('email:'+email))return reply(429,{error:'Demasiadas solicitudes. Intenta más tarde.'});
  if(!Array.isArray(b.people)||b.people.length<1||b.people.length>20||!Array.isArray(b.vehicles)||b.vehicles.length>10||!Array.isArray(b.pets)||b.pets.length>15)return reply(400,{error:'Cantidad de integrantes, vehículos o mascotas inválida'});
  const people=b.people.map((x,i)=>({age_band:clean(x.age_band,10),relationship:i===0?'Responsable':clean(x.relationship,40),adult_name:i===0?responsible:null}));
  if(!bands.slice(3).includes(people[0].age_band)||people.some(x=>!bands.includes(x.age_band)||!x.relationship))return reply(400,{error:'Revisa los integrantes. El responsable debe ser adulto.'});
  const vehicles=b.vehicles.map(x=>({kind:clean(x.kind,20),plate:clean(x.plate,12).toUpperCase()}));
  if(vehicles.some(x=>!['automovil','moto','otro'].includes(x.kind)||!/^[A-Z0-9]{3,12}$/.test(x.plate))||new Set(vehicles.map(x=>x.plate)).size!==vehicles.length)return reply(400,{error:'Revisa las placas y tipos de vehículos'});
  const pets=b.pets.map(x=>({kind:clean(x.kind,20),name:clean(x.name,80)||null}));if(pets.some(x=>!['perro','gato','otro'].includes(x.kind)))return reply(400,{error:'Revisa las mascotas'});
  const unit=check(await db.from('pq_units').select('id').eq('org_id',org.id).eq('tower',tower).eq('apartment',apartment).maybeSingle());if(!unit)return reply(400,{error:'Unidad no disponible. Contacta administración.'});
  const token=code8();const r=await db.rpc('pq_v12_census_submit',{p_org:org.id,p_unit:unit.id,p_data:{responsible,email,phone,tenure,people,vehicles,pets},p_hash:codeHash(org.id,'census',email,token),p_policy:version});if(r.error)return reply(400,{error:'No se pudo registrar. Comprueba los datos o contacta administración.'});
  const sent=await send(email,'Confirma tu registro poblacional',`Confirma tu correo para continuar con el registro poblacional.\nCódigo privado: ${token}\nVálido por 15 minutos y de un solo uso. No lo compartas.\nLa administración deberá revisar tu registro.`);
  return reply(200,{sent});
 }
 const auth=(e.headers?.authorization||e.headers?.Authorization||'').replace(/^Bearer /,'');const {data:{user},error}=await db.auth.getUser(auth);if(error||!user)return reply(401,{error:'Inicia sesión'});
 const member=check(await db.from('pq_members').select('role').eq('org_id',org.id).eq('user_id',user.id).maybeSingle());if(member?.role!=='admin')return reply(403,{error:'Acceso exclusivo de administración'});
 async function allUnits(){const rows=[];for(let offset=0;;offset+=200){const batch=check(await db.from('pq_units').select('id,tower,apartment').eq('org_id',org.id).order('id').range(offset,offset+199));rows.push(...batch);if(batch.length<200)return rows;}}
 if(b.action==='units_list'){
  const rows=await allUnits();const counts=new Map();for(const r of rows){const k=key(r.tower,r.apartment);counts.set(k,(counts.get(k)||0)+1)}
  const households=[];for(let offset=0;;offset+=200){const batch=check(await db.from('pq_households').select('unit_id,status').eq('org_id',org.id).order('id').range(offset,offset+199));households.push(...batch);if(batch.length<200)break;}
  return reply(200,{items:rows.map(r=>({id:r.id,linked:households.some(h=>h.unit_id===r.id),census:households.some(h=>h.unit_id===r.id&&h.status==='aprobado')?'Aprobado':households.some(h=>h.unit_id===r.id&&h.status==='pendiente')?'Pendiente':'Sin censo activo',tower:r.tower,apartment:r.apartment,duplicate:counts.get(key(r.tower,r.apartment))>1,test:isTest(r.tower)})),total:rows.length,uniqueReal:new Set(rows.filter(r=>!isTest(r.tower)).map(r=>key(r.tower,r.apartment))).size});
 }
 if(b.action==='unit_manage'){
  const rows=await allUnits(),old=rows.find(r=>r.id===b.id);if(!old||!['edit','delete'].includes(b.operation)|| (test?!isTest(old.tower):isTest(old.tower)))return reply(400,{error:'Unidad no editable en este entorno'});
  const tower=normalize(b.tower,'tower'),apartment=normalize(b.apartment,'apartment');
  if(b.operation==='edit'&&(!tower||!apartment||(test?!testUnit(tower,apartment):isTest(tower))||rows.some(r=>r.id!==old.id&&key(r.tower,r.apartment)===key(tower,apartment))))return reply(400,{error:'Unidad inválida o duplicada'});
  const r=await db.rpc('pq_v12_unit_manage',{p_org:org.id,p_actor:user.id,p_id:old.id,p_action:b.operation,p_tower:tower||null,p_apartment:apartment||null});if(r.error)return reply(400,{error:'No se pudo modificar: unidad vinculada o duplicada'});return reply(200,{ok:true});
 }
 if(b.action==='units'){
  if(!Array.isArray(b.units)||b.units.length<1||b.units.length>600)return reply(400,{error:'Listado inválido'});
  const rows=b.units.map(x=>({org_id:org.id,tower:normalize(x?.tower,'tower'),apartment:normalize(x?.apartment,'apartment')}));
  if(rows.some(x=>!x.tower||!x.apartment||(test?!testUnit(x.tower,x.apartment):isTest(x.tower))))return reply(400,{error:test?'Solo se permite PRUEBA / 001 en esta vista':'No se permiten unidades de prueba'});
  const existing=new Set((await allUnits()).map(x=>key(x.tower,x.apartment)));const pending=[];let skipped=0;
  for(const r of rows){const k=key(r.tower,r.apartment);if(existing.has(k)){skipped++;continue;}existing.add(k);pending.push(r);}
  const inserted=pending.length?check(await db.from('pq_units').upsert(pending,{onConflict:'org_id,tower,apartment',ignoreDuplicates:true}).select('id')):[];
  return reply(200,{ok:true,added:inserted.length,skipped:skipped+pending.length-inserted.length});
 }
 if(b.action==='list'){
  const page=Math.min(1000,Math.max(0,Number.isInteger(b.page)?b.page:0));const status=['pendiente','aprobado','rechazado','sustituido'].includes(b.status)?b.status:'pendiente';
  let q=db.from('pq_households').select('id,responsible,email,phone,tenure,status,created_at,email_verified_at,unit_id,pq_units!inner(tower,apartment)',{count:'exact'}).eq('org_id',org.id).eq('status',status);
  q=test?q.eq('policy_version','PRUEBA-NO-DATOS-REALES'):q.neq('policy_version','PRUEBA-NO-DATOS-REALES');
  const r=await q.order('created_at',{ascending:false}).order('id').range(page*25,page*25+24);return reply(200,{items:check(r),total:r.count});
 }
 if(b.action==='detail'||b.action==='review'){
  if(!uuid(b.id))return reply(400,{error:'Registro inválido'});
  const h=check(await db.from('pq_households').select('id,status,policy_version,email_verified_at').eq('org_id',org.id).eq('id',b.id).maybeSingle());if(!h||(h.policy_version==='PRUEBA-NO-DATOS-REALES')!==test)return reply(404,{error:'Registro no disponible'});
  if(b.action==='review'){
   if(!['aprobado','rechazado'].includes(b.status)||b.identityChecked!==true)return reply(400,{error:'Confirma la revisión administrativa'});
   const r=await db.rpc('pq_v12_household_review',{p_org:org.id,p_actor:user.id,p_id:h.id,p_status:b.status});if(r.error)return reply(400,{error:'No se pudo revisar. Comprueba que el correo esté confirmado y el registro pendiente.'});return reply(200,{ok:true});
  }
  const [people,vehicles,pets]=await Promise.all(['pq_household_people','pq_vehicles','pq_pets'].map(t=>db.from(t).select(t==='pq_household_people'?'age_band,relationship':t==='pq_vehicles'?'kind,plate':'kind,name').eq('org_id',org.id).eq('household_id',h.id).then(check)));return reply(200,{people,vehicles,pets});
 }
 return reply(404,{error:'Acción no disponible'});
}catch(err){console.error('Census operation failed');return reply(500,{error:'No fue posible completar la operación. Contacta administración.'})}};
