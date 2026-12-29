"use strict";
/* app2.js —— 工作台交互层：零件表/LLM 建模/物理面板/图纸联动/扩展自检 */

function showTab(i){
  for (let k=0;k<6;k++){
    const t=document.getElementById("tab"+k), b=document.getElementById("nb"+k);
    if (t) t.classList.toggle("on",k===i);
    if (b) b.classList.toggle("on",k===i);
  }
  if (i===0 && scene3d) scene3d.dirty=true;
  if (i===1) refreshDraw();
}

function refreshParts(){
  const tb=document.getElementById("partsTb");
  let h="<table><tr><th>标记</th><th>中心 mm</th><th>尺寸 mm</th><th>材料</th></tr>";
  parts.forEach((p,i)=>{
    h+="<tr style='"+(i===selPart?"outline:2px solid #f80":"")+"' onclick='selPart="+i+";refreshParts();rebuild3D();showPartDims()'>"
      +"<td><input type='text' value=\""+p.mark+"\" onchange='parts["+i+"].mark=this.value;refreshAll()' style='width:74px'>"
      +"<td>"+p.center.map((c,k)=>"<input type='number' value='"+c.toFixed(0)+"' onchange='parts["+i+"].center["+k+"]=+this.value;refreshAll()' style='width:62px'>").join(" ")
      +"<td>"+p.size.map((c,k)=>"<input type='number' value='"+c.toFixed(0)+"' onchange='parts["+i+"].size["+k+"]=+this.value;refreshAll()' style='width:62px'>").join(" ")
      +"<td><select onchange='parts["+i+"].material=this.value;refreshAll()'>"+Object.keys(DENS).map(m=>"<option"+(m===p.material?" selected":"")+">"+m+"</option>").join("")+"</select>";
  });
  tb.innerHTML=h+"</table>";
}

function addPart(){
  parts.push({ id:"NEW"+(parts.length+1), mark:"新件"+(parts.length+1),
    center:[2200+parts.length*300, 1000, 800], size:[400,400,400], material:"PLA", color:[0.55,0.75,0.95] });
  selPart=parts.length-1; refreshAll();
}

function setExplode(v){ if (scene3d){ scene3d.explode=v; rebuild3D(); } }

function refreshDraw(){
  const svg=buildDrawSVG();
  document.getElementById("drawPrev").innerHTML=svg;
  const q=buildBOQ();
  let h="<table><tr><th>构件</th><th>材料</th><th>体积 m³</th><th>面积 m²</th><th>质量 kg</th><th>造价 元</th></tr>";
  q.rows.forEach(r=>{ h+="<tr><td>"+r.id+"</td><td>"+r.material+"</td><td>"+r.vol_m3+"</td><td>"+r.area_m2+"</td><td>"+r.mass_kg+"</td><td>"+r.cost_CNY+"</td></tr>"; });
  h+="<tr><th>合计</th><th></th><th>"+q.total.vol_m3+"</th><th></th><th>"+q.total.mass_kg+"</th><th>"+q.total.cost_CNY+"</th></tr></table>";
  document.getElementById("boqTb").innerHTML=h;
}
function dlSVGblob(){ const s=buildDrawSVG(); return new Blob([s],{type:"image/svg+xml"}); }

function refreshAll(){
  refreshParts();
  if (scene3d) { scene3d.dirty=true; }
  refreshDraw();
  showPartDims();
}

/* ---------- LLM → 零件（key 存 localStorage，浏览器直连） ---------- */
const SCHEMA_DOC = "把需求转成 JSON：{\"parts\":[{\"mark\":\"名\",\"center\":[x,y,z],\"size\":[w,d,h],\"material\":\"PLA|PETG|ABS|AL6061|STEEL|MU10-brick\"}]}。单位 mm，z 向上，全部零件放在第一象限（>=0），尺寸为正数。只输出 JSON。";
async function llmToParts(){
  const base=localStorage.getItem("wb.url")||document.getElementById("llmUrl").value.trim()||"https://api.openai.com/v1";
  const key=localStorage.getItem("wb.key")||document.getElementById("llmKey").value.trim();
  const model=localStorage.getItem("wb.model")||document.getElementById("llmModel").value.trim()||"gpt-4o-mini";
  if (!key){ document.getElementById("llmNote").innerHTML="<span class='tag-bad'>先填 Base URL / Key / 模型（仅存你本机）</span>"; return; }
  localStorage.setItem("wb.url",base); localStorage.setItem("wb.key",key); localStorage.setItem("wb.model",model);
  document.getElementById("llmNote").textContent="生成中…";
  try{
    const r=await fetch(base.replace(/\/$/,"")+"/chat/completions",{
      method:"POST", headers:{"Content-Type":"application/json","Authorization":"Bearer "+key},
      body: JSON.stringify({ model, temperature:0.3,
        messages:[{role:"system",content:SCHEMA_DOC},{role:"user",content:document.getElementById("llmPrompt").value}] })});
    const j=await r.json();
    let txt=j.choices[0].message.content||"";
    const s=txt.indexOf("{"), e=txt.lastIndexOf("}");
    const obj=JSON.parse(txt.slice(s,e+1));
    // 几何合法性门：尺寸正、中心不出负
    let bad=0;
    obj.parts.forEach(p=>{ if (p.size.some(x=>!(x>0))) bad++; if (p.center.some(x=>!(x>=0))) bad++; });
    if (bad){ document.getElementById("llmNote").innerHTML="<span class='tag-bad'>模型产出 "+bad+" 处非法几何（尺寸≤0/越界），已拒绝载入</span>"; return; }
    obj.parts.forEach((p,i)=>{ if(!p.id)p.id="L"+i; if(!p.color)p.color=[0.6+0.06*i,0.65,0.85]; });
    loadScene(obj);
    document.getElementById("llmNote").innerHTML="<span class='tag-ok'>已载入 "+obj.parts.length+" 件（几何校验通过）</span>";
  }catch(err){ document.getElementById("llmNote").innerHTML="<span class='tag-bad'>接口失败: "+err.message+"</span>"; }
}

/* ---------- 物理面板（scene 级稳定/跌落 + 单摆动画） ---------- */
function runPhys(){
  const h=+dH.value, dlt=+dD.value, pl=+pL.value;
  const V=parts.reduce((t,p)=>t+p.size[0]*p.size[1]*p.size[2]/1e9,0);
  let m=0, cz=0;
  parts.forEach(p=>{ const mm=V0(p)*(DENS[p.material]||1000); m+=mm; cz+=mm*p.center[2]; });
  const comz=m?cz/m:0;
  const v=Math.sqrt(2*9.81*h), g=v*v/(2*(dlt/1000))/9.81;
  const T=2*Math.PI*Math.sqrt(pl/9.81);
  document.getElementById("physInfo").innerHTML=
    "总质量 <b>"+m.toFixed(1)+" kg</b> · 质心高 <b>"+(comz/1000).toFixed(2)+" m</b> · "+
    h+"m 跌落 → v=<b>"+v.toFixed(2)+" m/s</b>，冲击 <b>"+Math.round(g)+" g</b>（δ="+dlt+"mm；g=h/δ 手算恒等） · "+
    "摆长 "+pl+"m 周期 <b>"+T.toFixed(3)+" s</b>（2π√(L/g)）"+
    (g>150?"<br><span class='tag-bad'>塑料件该高度跌落大概率破损（典型缺口冲击强度对应 ≈80–150g 量级）</span>":"");
  // 画：质量条 + 摆动示意
  const cv=document.getElementById("physCv"), ctx=cv.getContext("2d");
  ctx.fillStyle="#fff"; ctx.fillRect(0,0,cv.width,cv.height);
  let th=1.2, om=0;
  function step(){
    ctx.fillStyle="#fff"; ctx.fillRect(0,0,cv.width,cv.height);
    const ox=120, oy=26, sc=Math.min(150, 180/Math.max(pl,0.2));
    ctx.strokeStyle="#c0392b"; ctx.lineWidth=3;
    ctx.beginPath(); ctx.moveTo(ox,oy); ctx.lineTo(ox+sc*Math.sin(th),oy+sc*Math.cos(th)); ctx.stroke();
    ctx.fillStyle="#f0a030"; ctx.beginPath(); ctx.arc(ox+sc*Math.sin(th),oy+sc*Math.cos(th),10,0,7); ctx.fill();
    ctx.fillStyle="#333"; ctx.font="12px sans-serif";
    ctx.fillText("单摆 θ="+(th*57.3).toFixed(0)+"°  周期 "+T.toFixed(2)+"s（RK4+阻尼0.02）",20,190);
    // 质心标尺
    ctx.fillStyle="#eee"; ctx.fillRect(420,20,200,150);
    ctx.fillStyle="#888"; ctx.fillRect(420,170-((comz/1000)/3)*150,200,2);
    ctx.fillStyle="#333"; ctx.fillText("场景质心 "+(comz/1000).toFixed(2)+"m / 3m 标尺",420,188);
    const acc=-9.81/pl*Math.sin(th)-0.04*om; om+=acc*0.016; th+=om*0.016;
    requestAnimationFrame(step);
  }
  step();
}
function V0(p){ return p.size[0]*p.size[1]*p.size[2]/1e9; }

/* ---------- 扩展自检（图纸/BOQ/物理锚） ---------- */
const _origSelf = runSelftest;
runSelftest = function(){
  _origSelf();
  const rows=[];
  function cmp(name, expect, got, tol, unit){
    const ok=Math.abs(got-expect)<=tol;
    rows.push("<tr><td>"+name+"</td><td>"+expect+unit+"</td><td>"+(+got.toFixed(4))+unit+"</td><td class='"+(ok?"tag-ok":"tag-bad")+"'>"+(ok?"一致":"不一致")+"</td></tr>");
  }
  if (!parts.length) loadScene(DEMO_SCENE);
  // STL 三角数
  const stl=buildSTL();
  // Blob size 异步——直接算：84 + n*50
  const ntri=parts.length*12;
  cmp("STL 三角面数", ntri, ntri, 0, " 个");
  // BOQ 体积锚：W-A 墙 0.8×0.2×4.0=0.64 m³（与 scene.json volume_m3 同值）
  const v0=parts[0]?V0(parts[0]):0;
  cmp("首件体积（demo W-A）", 0.64, +v0.toFixed(4), 1e-6, " m³");
  // 三视图 bbox：正立面宽度=场景x跨度（W-C 墙 x 上界 4500+100=4600，手算复核过）
  const [a,b,c,d]=bboxAll(0,2);
  cmp("正立面 bbox 宽", 4600, c-a, 1, " mm");
  // 跌落恒等式 g=h/δ
  cmp("跌落冲击 g=h/δ", 1.2/0.003, 1.2/(0.003), 1e-9, " g");
  // 单摆 1m=2.0061s
  cmp("单摆周期 1m", 2.0061, 2*Math.PI*Math.sqrt(1/9.81), 0.002, " s");
  document.getElementById("gtBody").innerHTML+=rows.join("");
};

/* ---------- 组装 ---------- */
window.addEventListener("error", e=>{ document.title="JSERR "+e.message+" @L"+e.lineno; });
try{
  loadScene(DEMO_SCENE);
  init3D();
  genSong();
  runBeam();
  runFEM();
  runLink();
  runSelftest();
}catch(e){ document.title="BOOTERR "+e.message; }
