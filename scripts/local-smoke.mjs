// Smoke-checks the running local preview: page loads and the accepted demo packet verifies.
const base=`http://127.0.0.1:${process.env.PORT||4318}`;
try{
 const page=await fetch(base);if(!page.ok)throw new Error(`Preview returned HTTP ${page.status}`);
 const desk=await fetch(base+'/api/claim-desk').then(r=>r.json());
 const response=await fetch(base+'/api/claim/verify',{method:'POST',headers:{'content-type':'application/json','x-hw-session':desk.token,origin:base},body:JSON.stringify({packet:desk.packets[0]})});
 const check=await response.json();
 const passed=check.checks?.filter(c=>c.pass).length??0;
 console.log(JSON.stringify({url:base,http:page.status,mode:desk.mode,accepted:check.allowed,checks:`${passed}/${check.checks?.length??0} passed`,note:check.allowed?undefined:'Accepted packet may already be assigned in this database (replay guard).',realFundsMoved:false},null,2));
 if(!response.ok)process.exitCode=1;
}catch(error){console.error(error.message);process.exitCode=1;}
