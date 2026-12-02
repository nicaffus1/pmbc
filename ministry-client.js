import {auth,db} from "./firebase.js";
import {PUSH_SENDER_URL} from "./push-sender-config.js";
import {collection,getDocs} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {sendPhonePush} from "./notifications.js?v=122";
export async function ministryRequest(path,input){const u=auth.currentUser;if(!u)throw Error("Sign in first.");const r=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+path,{method:"POST",headers:{Authorization:"Bearer "+await u.getIdToken(),"content-type":"application/json"},body:JSON.stringify(input)});const j=await r.json().catch(()=>({}));if(!r.ok)throw Error(j.error||"Ministry service unavailable.");return j;}
export async function ministryMembers(scope){const r=await ministryRequest("/ministry-members",{scope});return r.members||[];}
export async function ministryGroups(scope){const r=await ministryRequest("/groups-list",{});return r.groups.filter(g=>g.scopes.includes(scope));}
export async function unifiedGroups(){return ministryRequest("/groups-list",{});}
export async function saveGroup(data){return ministryRequest("/groups-save",data);}
export async function importGroups(){return ministryRequest("/groups-import",{});}
export async function ministryMessage(scope,target,title,body,push,month=""){const r=await ministryRequest("/ministry-message",{scope,target,title,body,month,requestId:crypto.randomUUID()});if(!push)return "Message saved to "+r.recipients+" inboxes.";try{const p=await sendPhonePush(r.id);return "Message saved. Phone alerts: "+p.sent+" accepted, "+p.failed+" failed.";}catch(e){return "Message saved; phone delivery not confirmed: "+e.message;}}
