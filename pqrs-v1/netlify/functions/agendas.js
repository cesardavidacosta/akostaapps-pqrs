const {code8,codeHash,htmlMail}=require('../lib/institutional');
const {createClient}=require('@supabase/supabase-js');
const crypto=require('node:crypto');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const clean=(x,n=120)=>typeof x==='string'?x.trim().slice(0,n):'';
const reply=(statusCode,x)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(x)});
const check=r=>{if(r.error)throw Error(r.error.message);return r.data};
const formatDate=x=>new Date(x).toLocaleString('es-CO',{timeZone:'America/Bogota'});
const uuid=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/i.test(x);
async function send(to,subject,text){try{if(!process.env.RESEND_API_KEY||!process.env.MAIL_FROM)return false;return (await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.MAIL_FROM,to:[to],subject,text,html:htmlMail(subject,text)})})).ok}catch{return false}}
exports.handler=async e=>{try{
 if(e.httpMethod!=='POST')return reply(405,{error:'Método no permitido'});
 if((e.body||'').length>4200000)return reply(413,{error:'Archivo demasiado grande'});
 // Esta entrega habilita exclusivamente recursos ficticios en Deploy Preview.
 if(process.env.ARBOLEDA_AGENDAS_PREVIEW!=='true')return reply(503,{error:'Agendas aún no habilitadas para producción'});
 const b=JSON.parse(e.body||'{}'),db=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
 const org=check(await db.from('pq_orgs').select('id').eq('slug',clean(b.org||'arboleda',80)).maybeSingle());if(!org)return reply(404,{error:'Organización no encontrada'});
 const resources=check(await db.from('pq_resources').select('id,kind,name,enabled').eq('org_id',org.id).in('name',['PRUEBA Salón social','PRUEBA Trasteos']));
 const ids=resources.map(r=>r.id),now=new Date().toISOString();
 const resource=resources.find(r=>r.id===b.resource);
 const unit=async()=>check(await db.from('pq_units').select('id').eq('org_id',org.id).eq('tower','PRUEBA').eq('apartment','001').maybeSingle());
 async function household(email){const u=await unit();if(!u)return null;return check(await db.from('pq_households').select('id,unit_id,responsible,email,phone').eq('org_id',org.id).eq('unit_id',u.id).eq('status','aprobado').eq('policy_version','PRUEBA-NO-DATOS-REALES').not('email_verified_at','is',null).eq('email',email).maybeSingle())}
 async function slots(){if(!ids.length)return [];return check(await db.from('pq_slots').select('id,resource_id,starts_at,ends_at,blocked').eq('org_id',org.id).in('resource_id',ids).gt('starts_at',now).order('starts_at').limit(500));}
 async function bookings(){if(!ids.length)return [];return check(await db.from('pq_bookings').select('id,slot_id,status,hold_until,pq_slots!inner(resource_id,starts_at,ends_at)').eq('org_id',org.id).eq('policy_version','PRUEBA-NO-DATOS-REALES').in('pq_slots.resource_id',ids).gt('pq_slots.starts_at',now).limit(1000));}
 if(b.action==='calendar'){const [ss,bs]=await Promise.all([slots(),bookings()]);return reply(200,{resources,slots:ss.map(s=>({...s,state:s.blocked?'bloqueada':bs.some(x=>x.slot_id===s.id&&x.status==='aprobado')?'reservada':bs.some(x=>x.slot_id===s.id&&x.status==='pendiente'&&x.hold_until>now)?'pendiente':'disponible'}))});}
 if(['code','reserve'].includes(b.action)){
 const ip=e.headers?.['x-nf-client-connection-ip'];if(!ip)return reply(503,{error:'Verificación no disponible'});
 if(!check(await db.rpc('pq_code_limit',{p_org:org.id,p_key:hash('agenda:'+b.action+':'+ip)})))return reply(429,{error:'Demasiados intentos'});
 const email=clean(b.email,254).toLowerCase();if(!/^\S+@\S+\.\S+$/.test(email))return reply(400,{error:'Correo inválido'});
 const h=await household(email);
 if(!check(await db.rpc('pq_code_limit',{p_org:org.id,p_key:hash('agenda:'+b.action+':email:'+email)})))return reply(429,{error:'Demasiados intentos. Intenta en 15 minutos.'});
 if(b.action==='code'){
  if(!resource?.enabled)return reply(400,{error:'Selecciona un servicio disponible'});
  if(h){const t=code8(),digest=codeHash(org.id,'booking:'+resource.id,h.id,t);check(await db.from('pq_service_tokens').insert({token_hash:digest,org_id:org.id,purpose:'booking',entity_id:h.id,expires_at:new Date(Date.now()+900000).toISOString()}));const sent=await send(email,'Código de verificación de reserva',`Servicio: ${resource.name}\nCódigo privado: ${t}\nVálido por 15 minutos y de un solo uso. No lo compartas.`);if(!sent){console.warn('Booking verification email not accepted');await db.from('pq_service_tokens').update({expires_at:new Date().toISOString()}).eq('token_hash',digest);}}
  return reply(200,{ok:true});
 }
 if(!h||b.consent!==true||!uuid(b.slot))return reply(400,{error:'Verifica los datos y la autorización'});
 const t=clean(b.token,8);if(typeof b.token!=='string'||!/^\d{8}$/.test(b.token.trim()))return reply(400,{error:'Código inválido'});
 const s=(await slots()).find(x=>x.id===b.slot),r=resources.find(x=>x.id===s?.resource_id);if(!s||s.blocked||!r?.enabled)return reply(400,{error:'Franja no disponible'});
 const digest=codeHash(org.id,'booking:'+r.id,h.id,t);
 const verified=check(await db.from('pq_service_tokens').select('token_hash').eq('org_id',org.id).eq('entity_id',h.id).eq('purpose','booking').eq('token_hash',digest).is('used_at',null).gt('expires_at',now).maybeSingle());if(!verified)return reply(400,{error:'Código inválido o vencido'});
 const purpose=clean(b.purpose,300),move=r.kind==='trasteo'?clean(b.move,15):null,attendees=r.kind==='salon'?Number(b.attendees):null,plate=clean(b.plate,12).toUpperCase()||null;
 if(!purpose||(r.kind==='salon'&&(!Number.isInteger(attendees)||attendees<1||attendees>1000))||(r.kind==='trasteo'&&!['ingreso','salida','interno'].includes(move)))return reply(400,{error:'Completa los datos'});
 let path=null;if(r.kind==='trasteo'||b.pdf){const encoded=clean(b.pdf,4100000);if(!encoded||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))return reply(400,{error:'Adjunta el formato PDF'});const buf=Buffer.from(encoded,'base64');if(buf.length>3000000||buf.length<5||buf.subarray(0,5).toString()!=='%PDF-')return reply(400,{error:'PDF inválido o superior a 3 MB'});path=org.id+'/services/'+crypto.randomUUID()+'.pdf';check(await db.storage.from('pq-private').upload(path,buf,{contentType:'application/pdf',upsert:false}));}
 const result=await db.rpc('pq_v12_booking_create',{p_org:org.id,p_slot:s.id,p_unit:h.unit_id,p_name:h.responsible,p_email:h.email,p_phone:h.phone,p_purpose:purpose,p_move:move,p_attendees:attendees,p_plate:plate,p_support:path,p_policy:'PRUEBA-NO-DATOS-REALES',p_token_hash:digest});
 if(result.error){if(path)await db.storage.from('pq-private').remove([path]);return reply(409,{error:'No se pudo reservar. Comprueba disponibilidad y código.'});}
 const sent=await send(email,'Solicitud de reserva recibida',`Servicio: ${r.name}\nInicio: ${formatDate(s.starts_at)}\nFin: ${formatDate(s.ends_at)}\nEstado: pendiente de aprobación.\nLa franja se retiene hasta 24 horas o hasta su inicio.`);return reply(200,{ok:true,sent});
 }
 const auth=(e.headers?.authorization||e.headers?.Authorization||'').replace(/^Bearer /,'');const {data:{user},error}=await db.auth.getUser(auth);if(error||!user)return reply(401,{error:'Inicia sesión'});
 const member=check(await db.from('pq_members').select('role').eq('org_id',org.id).eq('user_id',user.id).maybeSingle());if(member?.role!=='admin')return reply(403,{error:'Acceso exclusivo de administración'});
 if(b.action==='enable'&&resource){check(await db.from('pq_resources').update({enabled:b.enabled===true}).eq('org_id',org.id).eq('id',resource.id));return reply(200,{ok:true});}
 if(b.action==='slot'&&resource){const start=new Date(b.start),end=new Date(b.end);if(!Number.isFinite(+start)||!Number.isFinite(+end)||+start<=Date.now()||+end<=+start||+end-+start>86400000)return reply(400,{error:'Horario inválido'});const x=await db.rpc('pq_v12_slot_create',{p_org:org.id,p_actor:user.id,p_resource:resource.id,p_start:start.toISOString(),p_end:end.toISOString()});if(x.error)return reply(400,{error:'Horario inválido o solapado'});return reply(200,{ok:true});}
 if(b.action==='block'){const s=(await slots()).find(x=>x.id===b.slot);if(!s)return reply(404,{error:'Franja no disponible'});if((await bookings()).some(x=>x.slot_id===s.id&&(x.status==='aprobado'||(x.status==='pendiente'&&x.hold_until>now))))return reply(409,{error:'La franja tiene una reserva activa'});check(await db.from('pq_slots').update({blocked:b.blocked===true}).eq('org_id',org.id).eq('id',s.id));return reply(200,{ok:true});}
 if(b.action==='list'){return reply(200,{items:ids.length?check(await db.from('pq_bookings').select('id,requester,email,purpose,move_kind,attendees,vehicle_plate,status,hold_until,review_note,support_path,pq_slots!inner(resource_id,starts_at,ends_at)').eq('org_id',org.id).eq('policy_version','PRUEBA-NO-DATOS-REALES').in('pq_slots.resource_id',ids).order('created_at',{ascending:false}).limit(100)):[]});}
 if(['review','support'].includes(b.action)&&uuid(b.id)){const x=check(await db.from('pq_bookings').select('id,email,support_path,pq_slots!inner(resource_id,starts_at,ends_at)').eq('org_id',org.id).eq('policy_version','PRUEBA-NO-DATOS-REALES').eq('id',b.id).maybeSingle());if(!x||!ids.includes(x.pq_slots.resource_id))return reply(404,{error:'Solicitud no disponible'});if(b.action==='support'){if(!x.support_path)return reply(404,{error:'Sin soporte'});const a=check(await db.storage.from('pq-private').createSignedUrl(x.support_path,60));return reply(200,{url:a.signedUrl});}const note=clean(b.note,500);if(!['aprobado','rechazado','cancelado'].includes(b.status))return reply(400,{error:'Estado inválido'});const result=await db.rpc('pq_v12_booking_review',{p_org:org.id,p_actor:user.id,p_id:x.id,p_status:b.status,p_note:note});if(result.error)return reply(409,{error:'Solicitud vencida o no vigente'});return reply(200,{ok:true,sent:await send(x.email,'Actualización de tu reserva',`Servicio: ${resources.find(r=>r.id===x.pq_slots.resource_id)?.name||'Agenda'}\nInicio: ${formatDate(x.pq_slots.starts_at)}\nFin: ${formatDate(x.pq_slots.ends_at)}\nEstado: ${b.status}\n${note?'Observación: '+note:''}`)});}
 return reply(404,{error:'Acción no disponible'});
}catch(err){console.error('Agenda operation failed');return reply(500,{error:'No fue posible completar la operación'})}};
