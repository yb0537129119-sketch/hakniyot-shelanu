self.addEventListener("install",event=>{self.skipWaiting()});
self.addEventListener("activate",event=>{event.waitUntil(self.clients.claim())});
self.addEventListener("push",event=>{
  let data={};
  try{data=event.data?event.data.json():{}}catch{data={body:event.data?.text?.()||""}}
  const title=data.title||"בראשית · מערכת משמרות";
  const options={
    body:data.body||"יש עדכון חדש במערכת המשמרות.",
    icon:"/bereshit-app-icon.jpg",
    badge:"/icon.svg",
    tag:data.tag||"bereshit-update",
    renotify:true,
    data:{url:data.url||"/"}
  };
  event.waitUntil(self.registration.showNotification(title,options));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  const target=new URL(event.notification.data?.url||"/",self.location.origin).href;
  event.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(clients=>{
    for(const client of clients){
      if(new URL(client.url).origin===self.location.origin){
        return client.navigate(target).then(()=>client.focus());
      }
    }
    return self.clients.openWindow(target);
  }));
});
