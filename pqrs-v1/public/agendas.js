const $=id=>document.getElementById(id),org=new URLSearchParams(location.search).get('org')||'arboleda';let data,selected;
const el=(t,s)=>{const n=document.createElement(t);n.textContent=s;return n};
async function api(action,b={}){const r=await fetch('/.netlify/functions/agendas',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({org,action,...b})});const j=await r.json();if(!r.ok)throw Error(j.error);return j}
const fmt=x=>new Date(x).toLocaleString('es-CO',{timeZone:'America/Bogota'}),date=x=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(x));
$('back').href='index.html?org='+encodeURIComponent(org);$('library').href=$('back').href;$('month').value=date(new Date()).slice(0,7);
let chosenDay='';
function render(){
 const out=$('calendar');out.replaceChildren();$('reserve').hidden=true;selected=null;
 const r=data.resources.find(x=>x.id===$('resource').value),month=$('month').value;
 if(!r?.enabled){out.append(el('p','Servicio aún no habilitado'));return;}
 if(!/^\d{4}-\d{2}$/.test(month)){out.append(el('p','Selecciona un mes.'));return;}
 const ss=data.slots.filter(s=>s.resource_id===r.id&&date(s.starts_at).slice(0,7)===month);
 const [y,m]=month.split('-').map(Number),first=(new Date(Date.UTC(y,m-1,1)).getUTCDay()+6)%7,last=new Date(Date.UTC(y,m,0)).getUTCDate();
 const grid=el('div','');grid.className='agenda-grid';
 for(const w of ['Lun','Mar','Mié','Jue','Vie','Sáb','Dom']){const h=el('span',w);h.className='agenda-week';grid.append(h)}
 for(let i=0;i<first;i++)grid.append(el('span',''));
 const days=new Map();for(const s of ss){const k=date(s.starts_at);if(!days.has(k))days.set(k,[]);days.get(k).push(s)}
 if(!days.has(chosenDay))chosenDay=[...days.keys()][0]||'';
 const panel=el('div','');
 function showDay(k){chosenDay=k;selected=null;$('reserve').hidden=true;panel.replaceChildren();for(const btn of grid.querySelectorAll('button'))btn.setAttribute('aria-pressed',String(btn.dataset.day===k));
 panel.append(el('h3','Horarios del '+k.split('-').reverse().join('/')));
 for(const s of days.get(k)||[]){const b=el('button',`${fmt(s.starts_at)} – ${fmt(s.ends_at)} · ${s.state}`);b.type='button';b.className='agenda-slot '+s.state;b.disabled=s.state!=='disponible';b.onclick=()=>{selected=s.id;$('selected').textContent=b.textContent;$('salon').hidden=r.kind!=='salon';$('move').hidden=r.kind!=='trasteo';$('reserve').elements.pdf.required=r.kind==='trasteo';$('reserve').elements.attendees.required=r.kind==='salon';$('reserve').hidden=false;$('reserve').scrollIntoView({block:'start'});};const p=el('p','');p.append(b);panel.append(p)} }
 for(let d=1;d<=last;d++){const k=month+'-'+String(d).padStart(2,'0'),list=days.get(k)||[],state=!list.length?'sin-franja':list.some(s=>s.state==='disponible')?'disponible':list.some(s=>s.state==='pendiente')?'pendiente':list.some(s=>s.state==='reservada')?'reservada':'bloqueada';const b=el('button',String(d));b.type='button';b.className='agenda-day '+state;b.dataset.day=k;b.disabled=!list.length;b.setAttribute('aria-label',k+' · '+state);b.onclick=()=>showDay(k);grid.append(b)}
 out.append(grid);const legend=el('p','');legend.className='agenda-legend';for(const [state,label] of [['disponible','Disponible'],['pendiente','Pendiente'],['reservada','Reservada'],['bloqueada','Bloqueada'],['sin-franja','Sin horarios']]){const x=el('span',label);x.className=state;legend.append(x)}out.append(legend,panel);if(chosenDay)showDay(chosenDay);else panel.append(el('p','No hay franjas publicadas para este mes.'));
}
async function load(){data=await api('calendar');const old=$('resource').value;$('resource').replaceChildren();for(const r of data.resources){const o=el('option',r.name);o.value=r.id;$('resource').append(o)}if(data.resources.some(r=>r.id===old))$('resource').value=old;render()}
$('resource').onchange=render;$('month').onchange=render;load().catch(e=>$('msg').textContent=e.message);
let codeTimer;
function cooldown(){clearInterval(codeTimer);const end=Date.now()+60000;const tick=()=>{const left=Math.max(0,Math.ceil((end-Date.now())/1000));$('code').disabled=left>0;$('code').textContent=left?`Reenviar en ${left} s`:'Solicitar nuevo código';if(!left)clearInterval(codeTimer)};tick();codeTimer=setInterval(tick,1000)}
$('code').onclick=async()=>{const f=$('reserve');if(!f.elements.email.reportValidity())return;$('code').disabled=true;try{await api('code',{email:f.elements.email.value,resource:$('resource').value});$('result').textContent='Si el hogar está aprobado, recibirás un código por correo. Revisa también spam.';cooldown()}catch(e){$('result').textContent=e.message;$('code').disabled=false}};
$('reserve').onsubmit=async e=>{e.preventDefault();const f=e.target,b=f.querySelector('button:not([type])');b.disabled=true;try{const d=Object.fromEntries(new FormData(f)),file=f.elements.pdf.files[0];delete d.pdf;if(file){if(file.size>3000000)throw Error('PDF superior a 3 MB');d.pdf=await new Promise((res,rej)=>{const reader=new FileReader();reader.onload=()=>res(reader.result.split(',')[1]);reader.onerror=rej;reader.readAsDataURL(file)})}const r=await api('reserve',{...d,slot:selected,consent:f.elements.consent.checked});f.reset();await load();$('msg').textContent=r.sent?'Solicitud recibida y correo enviado.':'Solicitud recibida; correo no confirmado.'}catch(err){$('result').textContent=err.message}finally{b.disabled=false}};
