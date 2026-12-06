const CACHE='pmbc-connect-alerts-v140';const ASSETS=['./','./index.html','./transparent-logo.js','./assets/dove-source.jpg','./styles.css?v=137','./app.js?v=140','./features.css?v=140','./connect.js?v=140','./bulletin.js?v=118','./resource-hub.js','./answered-prayers.js?v=135','./member-directory.js','./help-board.js?v=130','./business-meetings.js','./care-board.js','./manifest.webmanifest','./firebase.js','./automation-config.js','./ministry-permissions.js','./group-access.js','./unified-admin.js?v=133','./ministry-client.js','./ministry-admin.js','./calendar-admin.js','./church-workflows.js','./church-schedule.js?v=134','./my-providence.js','./assignment-alert.js','./member-welcome.js','./admin-automations.js','./prayer.js?v=135','./prayer-config.js','./serve.js?v=136','./nursery.js?v=131','./sunday-roster.js?v=131','./home-updates.js','./member-admin.js?v=135','./notifications.js?v=140','./push-client.js','./push-config.js','./push-sender-config.js','./videos.js?v=137','./sermon-manager.js?v=111','./verse-of-day.js','./facebook-posts.js?v=112'];self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).origin!==self.location.origin)return;e.respondWith(fetch(e.request).then(r=>{if(r.ok){const copy=r.clone();caches.open(CACHE).then(c=>c.put(e.request,copy))}return r}).catch(()=>caches.match(e.request).then(r=>r||((e.request.mode==='navigate')?caches.match('./index.html'):undefined))))});
/* Push notifications arrive even if the PMBC tab is closed. The server sends
   data-only Firebase Cloud Messaging payloads, so this worker displays each alert. */
self.addEventListener('push',event=>{
 let payload={};
 try{payload=event.data?.json()||{};}catch{return;}
 const data=payload.data||payload;
 const title=String(data.title||payload.notification?.title||"PMBC").slice(0,100);
 const body=String(data.body||payload.notification?.body||"You have a church notification.").slice(0,500);
 const raw=String(data.url||'./#notifications');
 const url=new URL(raw,self.registration.scope);
 const base=new URL(self.registration.scope);
 if(url.origin!==base.origin||!url.pathname.startsWith(base.pathname))return;
 event.waitUntil(self.registration.showNotification(title,{
  body,icon:'./assets/icon-192.png',badge:'./assets/icon-192.png',
  tag:'pmbc-'+String(data.notificationId||Date.now()),
  data:{url:url.href}
 }));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const requested=event.notification.data?.url||self.registration.scope+'#notifications';
 const url=new URL(requested,self.registration.scope);
 const base=new URL(self.registration.scope);
 if(url.origin!==base.origin||!url.pathname.startsWith(base.pathname))return;
 event.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(async windows=>{
  const existing=windows.find(c=>c.url.startsWith(base.href));
  if(existing){await existing.navigate(url.href);return existing.focus();}
  return clients.openWindow(url.href);
 }));
});
