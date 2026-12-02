import {allowed,scopes} from "./ministry-permissions.js";
export const full=p=>p?.status==="approved"&&p.role==="admin";
export const permittedScopes=p=>scopes.filter(s=>allowed(p,s));
export function canAccessGroup(p,g){return full(p)||permittedScopes(p).some(s=>Array.isArray(g?.scopes)&&g.scopes.includes(s));}
export function canChangeGroup(p,old,next){if(full(p))return true;const own=permittedScopes(p);return own.length>0&&(!old||Array.isArray(old.scopes)&&old.scopes.length>0&&old.scopes.every(s=>own.includes(s)))&&Array.isArray(next?.scopes)&&next.scopes.length>0&&next.scopes.every(s=>own.includes(s));}
export const legacyId=(scope,id)=>"legacy-"+scope+"-"+id;
