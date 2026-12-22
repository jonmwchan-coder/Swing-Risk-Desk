// Indicative diagnostics only. Never feed these values into the risk ledger.
export function exposureColor(id){
 let hash=2166136261;
 for(const ch of String(id)){hash=Math.imul(hash^ch.charCodeAt(0),16777619);}
 return 'hsl('+((hash>>>0)%360)+' 70% 68%)';
}
export function summarizeOpenExposure(rows,budgetCad,fx){
 const entries=rows.map(r=>{
  const pnlUsd=Number.isFinite(r.value)&&Number.isFinite(r.cost)?r.value-r.cost:null;
  const pnlCad=pnlUsd===null?null:pnlUsd*fx;
  return {...r,pnlUsd,pnlCad,lossCad:pnlCad===null?null:Math.max(0,-pnlCad),color:exposureColor(r.id)};
 });
 const complete=entries.every(r=>r.pnlCad!==null);
 const gross=entries.reduce((n,r)=>n+(r.lossCad||0),0);
 const net=entries.reduce((n,r)=>n+(r.pnlCad||0),0);
 const percent=complete&&budgetCad>0?gross/budgetCad*100:null;
 return {entries,complete,gross,net,percent,budgetCad};
}
export function exposureGradient(summary,selected=null){
 const rows=summary.entries.filter(r=>!selected||r.id===selected);
 if(rows.some(r=>r.lossCad===null)||!(summary.budgetCad>0))return 'conic-gradient(#35515b 0 100%)';
 const total=rows.reduce((n,r)=>n+r.lossCad,0),denominator=Math.max(summary.budgetCad,total);
 let cursor=0;
 const stops=[];
 for(const r of rows){
  if(!r.lossCad)continue;
  const end=Math.min(100,cursor+r.lossCad/denominator*100);
  stops.push(r.color+' '+cursor+'% '+end+'%');cursor=end;
 }
 if(cursor<100)stops.push('#35515b '+cursor+'% 100%');
 return 'conic-gradient('+stops.join(',')+')';
}
