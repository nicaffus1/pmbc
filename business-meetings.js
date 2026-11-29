import {db} from "./firebase.js";
import {doc,onSnapshot,setDoc,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const categories=[["benevolence","Benevolence"],["oldBusiness","Old Business"],["newBusiness","New Business"]];
let root=null,stop=()=>{},generation=0;
export function unmountBusinessMeetings(){generation++;stop();stop=()=>{};root=null;}
export function mountBusinessMeetings(target,user,profile){
 unmountBusinessMeetings();root=target;if(!target)return;
 if(!user||profile?.status!=="approved"){target.innerHTML='<h1>Business Meetings</h1><p class="notice">Approved church members only.</p>';return;}
 const admin=profile.role==="admin", token=generation;
 const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"numeric"}).formatToParts(new Date());
 let month=new Date(Date.UTC(Number(parts.find(p=>p.type==="year").value),Number(parts.find(p=>p.type==="month").value)-1,1,12));
 let data={},loaded=false,busy=false,message="";
 const key=()=>month.toISOString().slice(0,7);
 const meeting=()=>{const d=new Date(month);d.setUTCDate(1+(7-d.getUTCDay())%7);return d.toLocaleDateString("en-US",{timeZone:"UTC",weekday:"long",month:"long",day:"numeric",year:"numeric"});};
 function draw(){
  if(token!==generation)return;
  target.innerHTML='<h1>Business Meetings</h1><p class="muted">Members only · First Sunday of each month</p><section class="card meeting-card"><div class="meeting-nav"><button type="button" data-month="-1" aria-label="Previous month" '+(busy?'disabled':'')+'>‹</button><strong>'+esc(meeting())+'</strong><button type="button" data-month="1" aria-label="Next month" '+(busy?'disabled':'')+'>›</button></div>'+(message?'<p class="notice" role="status">'+esc(message)+'</p>':"")+(!loaded?'<p class="muted">Loading meeting…</p>':categories.map(([id,label])=>'<details class="meeting-category"><summary><strong>'+label+'</strong><span class="muted">'+(data[id]?'View':'No notes')+'</span></summary><div class="meeting-notes">'+(data[id]?esc(data[id]):'<span class="muted">Nothing posted yet.</span>')+'</div></details>').join("")+(admin?'<details class="meeting-editor"><summary>Manage meeting notes</summary><form class="stack">'+categories.map(([id,label])=>'<label>'+label+'<textarea class="field" name="'+id+'" rows="5" maxlength="12000">'+esc(data[id]||"")+'</textarea></label>').join("")+'<p class="muted">Saved notes are visible to all approved members. Avoid including confidential personal details.</p><button type="submit" class="button" '+(busy?'disabled':'')+'>Save meeting notes</button></form></details>':""))+'</section>';
  target.querySelectorAll("[data-month]").forEach(b=>b.onclick=()=>{month.setUTCMonth(month.getUTCMonth()+Number(b.dataset.month));watch();});
  const form=target.querySelector("form");if(form)form.onsubmit=async e=>{e.preventDefault();if(busy||!admin)return;const payload={};for(const [id] of categories)payload[id]=form.elements.namedItem(id).value.trim();busy=true;form.querySelector("button").disabled=true;try{await setDoc(doc(db,"businessMeetings",key()),{...payload,updatedAt:serverTimestamp()});message="Meeting notes saved.";}catch(err){message="Unable to save: "+(err.code||"network error");}finally{busy=false;draw();}};
 }
 function watch(){stop();data={};loaded=false;message="";draw();const current=key();stop=onSnapshot(doc(db,"businessMeetings",current),snap=>{if(token!==generation||current!==key())return;data=snap.data()||{};loaded=true;if(!busy)draw();},()=>{if(token!==generation||current!==key())return;message="Unable to load meeting notes.";draw();});}
 watch();
}
