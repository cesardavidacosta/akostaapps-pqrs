(()=>{const a=document.getElementById('censusLink');if(a){const u=new URL(a.href);u.searchParams.set('org',new URLSearchParams(location.search).get('org')||'arboleda');a.href=u.href}})();
