const {htmlMail}=require('../lib/institutional');
const {createClient}=require('@supabase/supabase-js');
const crypto=require('node:crypto'); const QR=require('qrcode');
const newCode=()=>String(crypto.randomInt(0,100000000)).padStart(8,'0');
const displayCode=c=>c.length===8?c.match(/.{4}/g).join(' '):c.length===10?c.match(/.{5}/g).join(' '):c.match(/.{4}/g).join(' ');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const reply=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(data)});
const clean=(x,n=300)=>typeof x==='string'?x.trim().slice(0,n):'';
const check=r=>{if(r.error)throw Error(r.error.message);return r.data};
async function reserveCode(write){for(let i=0;i<5;i++){const code=newCode();const r=await write(code);if(r.error?.code==='23505'&&r.error.message.includes('pq_cases_org_code_idx'))continue;return {code,result:check(r)};}throw Error('No se pudo generar un código único');}
exports.handler=async e=>{try{
if(e.httpMethod!=='POST')return reply(405,{error:'Método no permitido'});
if(!process.env.SUPABASE_URL||!process.env.SUPABASE_SERVICE_ROLE_KEY)return reply(503,{error:'Falta configurar Supabase'});
const db=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const b=JSON.parse(e.body||'{}'); const action=b.action;
const org=check(await db.from('pq_orgs').select('*').eq('slug',clean(b.org||'arboleda',80)).maybeSingle()); if(!org)return reply(404,{error:'Organización no encontrada'});
const base=(process.env.SITE_URL||process.env.URL||'').replace(/\/$/,'');
const tracking=t=>`${base}/?org=${encodeURIComponent(org.slug)}#seguimiento=${t}`;
async function mail(id,to,subject,message){if(!to)return 'omitida';let state='no configurada',detail='';try{if(process.env.RESEND_API_KEY&&process.env.MAIL_FROM){const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.MAIL_FROM,to:[to],subject,text:message,html:htmlMail(subject,message)})});state=r.ok?'aceptada por proveedor':'error';if(!r.ok)detail=String(r.status);}}catch(err){state='error';detail='Error de conexión';}await db.from('pq_mail').insert({case_id:id,recipient:to,subject,state,detail});return state;}
const bucket=db.storage.from('pq-private');
async function signed(path){return check(await bucket.createSignedUrl(path,120)).signedUrl;}
function fileData(f, pdf=false){
 if(!f||typeof f.data!=='string'||f.data.length>(pdf?4200000:1400000)||!/^[A-Za-z0-9+/]+={0,2}$/.test(f.data))throw Error('Archivo inválido o demasiado grande');
 const buf=Buffer.from(f.data,'base64'); const mime=pdf?'application/pdf':f.type;
 const ok=pdf?buf.subarray(0,5).toString()==='%PDF-':mime==='image/jpeg'?buf[0]===255&&buf[1]===216&&buf[2]===255:mime==='image/png'?buf.subarray(0,8).toString('hex')==='89504e470d0a1a0a':mime==='image/webp'?buf.subarray(0,4).toString()==='RIFF'&&buf.subarray(8,12).toString()==='WEBP':false;
 if(!ok||buf.length>(pdf?3000000:1000000))throw Error('Formato o tamaño no permitido'); return {buf,mime};
}
if(action==='news'){const rows=check(await db.from('pq_news').select('id,title,body,created_at,pdf_path').eq('org_id',org.id).eq('published',true).order('created_at',{ascending:false}).limit(100));return reply(200,{items:await Promise.all(rows.map(async ({pdf_path,...r})=>({...r,pdf:pdf_path?await signed(pdf_path):null})))});}
if(action==='library'){const items=check(await db.from('pq_documents').select('id,title,category,description,updated_at').eq('org_id',org.id).eq('published',true).order('title').limit(200));return reply(200,{items});}
if(action==='library_download'){const d=check(await db.from('pq_documents').select('pdf_path').eq('org_id',org.id).eq('published',true).eq('id',clean(b.id,36)).maybeSingle());if(!d)return reply(404,{error:'Documento no disponible'});return reply(200,{url:await signed(d.pdf_path)});}
if(action==='org')return reply(200,{name:org.name});
if(action==='login'){const client=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});const {data,error}=await client.auth.signInWithPassword({email:clean(b.email),password:b.password});if(error)return reply(401,{error:'Credenciales inválidas'});const member=check(await db.from('pq_members').select('role').eq('org_id',org.id).eq('user_id',data.user.id).maybeSingle());if(!member)return reply(403,{error:'Sin acceso a esta organización'});return reply(200,{token:data.session.access_token,role:member.role});}
if(action==='create'){
if(process.env.TURNSTILE_SECRET){const r=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:new URLSearchParams({secret:process.env.TURNSTILE_SECRET,response:b.captcha||''})});if(!(await r.json()).success)return reply(400,{error:'Verificación antispam inválida'});}
const v={name:clean(b.name),email:clean(b.email).toLowerCase(),phone:clean(b.phone,40),tower:clean(b.tower,40),apartment:clean(b.apartment,40),kind:clean(b.kind,80),category:clean(b.category,80),description:clean(b.description,5000),source:clean(b.source,100)};
if(!b.consent||!v.name||!v.tower||!v.apartment||!v.kind||!v.category||v.description.length<10||!/^\S+@\S+\.\S+$/.test(v.email))return reply(400,{error:'Completa los campos obligatorios'});
const files=Array.isArray(b.images)?b.images:[];if(files.length>3)return reply(400,{error:'Máximo tres imágenes'});let images;try{images=files.map(f=>fileData(f));}catch(err){return reply(400,{error:err.message});}
const token=crypto.randomBytes(32).toString('hex');const {code,result:c}=await reserveCode(code=>db.from('pq_cases').insert({...v,org_id:org.id,token_hash:hash(token),code_hash:hash(code)}).select('id,radicado').single());
let attachmentErrors=0;for(const f of images){const path=`${org.id}/cases/${c.id}/${crypto.randomUUID()}.${({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'})[f.mime]}`;try{check(await bucket.upload(path,f.buf,{contentType:f.mime,upsert:false}));try{check(await db.from('pq_attachments').insert({case_id:c.id,path}));}catch(err){await bucket.remove([path]);throw err;}}catch(err){attachmentErrors++;console.error('Evidence upload failed');}}
const link=tracking(token);const state=await mail(c.id,v.email,`PQRS ADP-${c.radicado} recibida`,`Recibimos tu solicitud. Radicado ADP-${c.radicado}. Código privado: ${displayCode(code)}. Puedes consultarlo en ${base}/?org=${org.slug} o abrir este enlace: ${link}`);await mail(c.id,org.notification_email,'Nueva PQRS',`Radicado ADP-${c.radicado}. Ingresa al panel administrativo: ${base}/admin.html?org=${org.slug}`);return reply(200,{radicado:c.radicado,link,code:displayCode(code),notification:state,attachmentErrors});}
if(action==='track'||action==='track_code'){
let field='token_hash', value=b.token||'';
if(action==='track_code'){
 const ip=e.headers['x-nf-client-connection-ip'];
 if(!ip)return reply(503,{error:'Consulta temporalmente no disponible'});
 const allowed=check(await db.rpc('pq_code_limit',{p_org:org.id,p_key:hash(ip)}));
 if(!allowed)return reply(429,{error:'Demasiados intentos. Intenta nuevamente más tarde.'});
 field='code_hash';value=clean(b.code,64).replace(/[\s-]/g,'');
 if(!/^(?:\d{8}|\d{10}|\d{16})$/.test(value))return reply(404,{error:'Código no válido'});
}else if(!/^[a-f0-9]{64}$/.test(value))return reply(404,{error:'Enlace inválido'});
const c=check(await db.from('pq_cases').select('id,radicado,created_at,status,kind,category,response').eq('org_id',org.id).eq(field,hash(value)).maybeSingle());if(!c)return reply(404,{error:'Solicitud no encontrada'});const events=check(await db.from('pq_events').select('created_at,status').eq('case_id',c.id).order('created_at'));const attachments=check(await db.from('pq_attachments').select('path').eq('case_id',c.id));delete c.id;return reply(200,{case:c,events,attachments:await Promise.all(attachments.map(f=>signed(f.path)))});}
const auth=(e.headers.authorization||e.headers.Authorization||'').replace(/^Bearer /,'');const {data:{user},error}=await db.auth.getUser(auth);if(error||!user)return reply(401,{error:'Inicia sesión'});const m=check(await db.from('pq_members').select('role').eq('org_id',org.id).eq('user_id',user.id).maybeSingle());if(!m)return reply(403,{error:'No autorizado'});
if(action==='metrics'){const since=clean(b.since,40);const statuses=['Recibida','En gestión','Resuelta','Cerrada'];const counts=await Promise.all(statuses.map(async status=>{let q=db.from('pq_cases').select('id',{count:'exact',head:true}).eq('org_id',org.id).eq('status',status);if(since)q=q.gte('created_at',since);const r=await q;if(r.error)throw Error(r.error.message);return r.count;}));let late=db.from('pq_cases').select('id',{count:'exact',head:true}).eq('org_id',org.id).in('status',['Recibida','En gestión']).lt('due_at',new Date().toISOString());if(since)late=late.gte('created_at',since);const lr=await late;if(lr.error)throw Error(lr.error.message);return reply(200,{statuses,counts,overdue:lr.count});}
if(action==='evidence'&&['admin','staff'].includes(m.role)){const c=check(await db.from('pq_cases').select('id').eq('org_id',org.id).eq('id',b.id).single());const rows=check(await db.from('pq_attachments').select('path').eq('case_id',c.id));return reply(200,{attachments:await Promise.all(rows.map(f=>signed(f.path)))});}
if(action==='library_admin'&&m.role==='admin'){return reply(200,{items:check(await db.from('pq_documents').select('id,title,category,description,published,updated_at').eq('org_id',org.id).order('title').limit(200))});}
if(action==='library_save'&&m.role==='admin'){
 const title=clean(b.title,160),category=clean(b.category,40),description=clean(b.description,1000),id=clean(b.id,36);
 if(!title||!['Formatos','Reglamentos','Información general'].includes(category))return reply(400,{error:'Título o categoría inválidos'});
 let old=null;if(id){old=check(await db.from('pq_documents').select('id,pdf_path').eq('org_id',org.id).eq('id',id).maybeSingle());if(!old)return reply(404,{error:'Documento no encontrado'});}
 let path=old?.pdf_path;if(b.pdf){let f;try{f=fileData(b.pdf,true)}catch(err){return reply(400,{error:err.message})}path=`${org.id}/library/${crypto.randomUUID()}.pdf`;check(await bucket.upload(path,f.buf,{contentType:f.mime,upsert:false}));}if(!path)return reply(400,{error:'Adjunta un PDF'});
 const values={title,category,description,pdf_path:path,updated_at:new Date().toISOString()};try{if(old)check(await db.from('pq_documents').update(values).eq('org_id',org.id).eq('id',id).select('id').single());else check(await db.from('pq_documents').insert({...values,org_id:org.id,published:false}));}catch(err){if(b.pdf)await bucket.remove([path]);throw err;}if(old&&b.pdf&&old.pdf_path!==path)await bucket.remove([old.pdf_path]);return reply(200,{ok:true});}
if(action==='library_toggle'&&m.role==='admin'){check(await db.from('pq_documents').update({published:b.published===true,updated_at:new Date().toISOString()}).eq('org_id',org.id).eq('id',clean(b.id,36)).select('id').single());return reply(200,{ok:true});}
if(action==='news_admin'&&m.role==='admin'){return reply(200,{items:check(await db.from('pq_news').select('id,title,body,published,created_at').eq('org_id',org.id).order('created_at',{ascending:false}).limit(100))});}
if(action==='news_publish'&&m.role==='admin'){const title=clean(b.title,160),body=clean(b.body,5000);if(!title||!body)return reply(400,{error:'Completa título y descripción'});let path=null;if(b.pdf){let f;try{f=fileData(b.pdf,true)}catch(err){return reply(400,{error:err.message})}path=`${org.id}/news/${crypto.randomUUID()}.pdf`;check(await bucket.upload(path,f.buf,{contentType:f.mime,upsert:false}));}try{check(await db.from('pq_news').insert({org_id:org.id,title,body,pdf_path:path,published:true}));}catch(err){if(path)await bucket.remove([path]);throw err;}return reply(200,{ok:true});}
if(action==='news_toggle'&&m.role==='admin'){check(await db.from('pq_news').update({published:b.published===true}).eq('org_id',org.id).eq('id',b.id));return reply(200,{ok:true});}
if(action==='list'){
const fields=m.role==='council'?'id,radicado,created_at,status,kind,category,due_at':'id,radicado,created_at,status,kind,category,due_at,name,email,phone,tower,apartment,description,response,source,assigned_to';
const page=Number.isSafeInteger(b.page)&&b.page>=0?Math.min(b.page,1000000):0;
const size=15, filter=b.filter||'Pendientes';
let q=db.from('pq_cases').select(fields,{count:'exact'}).eq('org_id',org.id);
if(filter==='Pendientes')q=q.in('status',['Recibida','En gestión']);
else if(filter==='Historico')q=q.in('status',['Resuelta','Cerrada']);
else if(filter==='Vencidas')q=q.in('status',['Recibida','En gestión']).lt('due_at',new Date().toISOString());
else if(['Recibida','En gestión','Resuelta','Cerrada'].includes(filter))q=q.eq('status',filter);
else if(filter!=='Todas')return reply(400,{error:'Filtro inválido'});
const term=clean(b.search,100);if(term){const rad=term.match(/^(?:ADP-)?(\d{1,15})$/i);if(rad)q=q.eq('radicado',Number(rad[1]));else{const safe=term.replace(/[^\p{L}\p{N} @._-]/gu,' ').trim().replace(/_/g,' ');if(!safe)return reply(400,{error:'Búsqueda inválida'});const cols=m.role==='council'?['category','kind']:['category','kind','name','tower','apartment','description'];q=q.or(cols.map(k=>`${k}.ilike.*${safe}*`).join(','));}}
for(const [key,op,suffix] of [['from','gte','T00:00:00-05:00'],['to','lte','T23:59:59.999999-05:00']]){if(b[key]){if(!/^\d{4}-\d{2}-\d{2}$/.test(b[key]))return reply(400,{error:'Fecha inválida'});q=q[op]('created_at',b[key]+suffix);}}
const r=await q.order('created_at',{ascending:false}).order('id',{ascending:false}).range(page*size,page*size+size-1);return reply(200,{role:m.role,cases:check(r),total:r.count,page,size});}
if(action==='qr'){const url=`${base}/?org=${encodeURIComponent(org.slug)}&source=${encodeURIComponent(clean(b.source,100))}`;return reply(200,{url,image:await QR.toDataURL(url,{width:600,margin:4})});}
if(action==='issue_code'&&m.role==='admin'){
const c=check(await db.from('pq_cases').select('id,email,radicado').eq('org_id',org.id).eq('id',b.id).single());
const {code}=await reserveCode(code=>db.from('pq_cases').update({code_hash:hash(code)}).eq('org_id',org.id).eq('id',c.id));
const notification=await mail(c.id,c.email,`Código privado PQRS ADP-${c.radicado}`,`Tu código privado de consulta es ${displayCode(code)}. Ingresa a ${base}/?org=${org.slug} y selecciona Consultar solicitud. No compartas este código.`);
return reply(200,{notification});}
if(action==='update'&&['admin','staff'].includes(m.role)){const status=clean(b.status,30),response=clean(b.response,10000);if(!['Recibida','En gestión','Resuelta','Cerrada'].includes(status)||(['Resuelta','Cerrada'].includes(status)&&!response))return reply(400,{error:'Estado o respuesta inválidos'});const c=check(await db.from('pq_cases').select('id,email,radicado,status,response').eq('org_id',org.id).eq('id',b.id).single());check(await db.rpc('pq_update',{p_id:c.id,p_org:org.id,p_actor:user.id,p_status:status,p_response:response,p_due:b.due||null,p_assigned:b.assigned||null}));let notification='omitida';if(c.status!==status||c.response!==response)notification=await mail(c.id,c.email,`Actualización PQRS ADP-${c.radicado}`,`Tu solicitud cambió a: ${status}. Consulta la respuesta usando el enlace privado recibido al radicar.`);return reply(200,{notification});}
return reply(403,{error:'Operación no autorizada'});
}catch(err){console.error(err.message);return reply(500,{error:'No se pudo completar la operación. Revisa configuración y registros del servidor.'});}};
