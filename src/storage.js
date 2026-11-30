let database;
function openStore() {
  if (!database) database = new Promise((resolve,reject)=>{
    const request = indexedDB.open("windward-atlas",1);
    request.onupgradeneeded = ()=>request.result.createObjectStore("records");
    request.onsuccess = ()=>resolve(request.result);
    request.onerror = ()=>reject(request.error);
  });
  return database;
}
export async function readRecord(key) {
  const db = await openStore();
  return new Promise((resolve,reject)=>{
    const request = db.transaction("records").objectStore("records").get(key);
    request.onsuccess = ()=>resolve(request.result);
    request.onerror = ()=>reject(request.error);
  });
}
export async function writeRecords(records) {
  const db = await openStore();
  return new Promise((resolve,reject)=>{
    const transaction = db.transaction("records","readwrite");
    const store = transaction.objectStore("records");
    for (const [key,value] of Object.entries(records)) store.put(value,key);
    transaction.oncomplete = ()=>resolve();
    transaction.onabort = ()=>reject(transaction.error || new Error("存储事务中断"));
    transaction.onerror = ()=>reject(transaction.error);
  });
}

// Read all draft parts under one readonly transaction, including its index.
export async function readDraftDocument(family){
  const db=await openStore();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("records"),records=tx.objectStore("records"),request=records.get(family+"/draft/index");
    let result;
    request.onsuccess=()=>{
      const index=request.result;
      if(!index)return;
      result={...index.header,scenes:new Array(index.sceneIds.length)};
      index.sceneIds.forEach((id,i)=>{
        const scene=records.get(family+"/draft/scene/"+id);
        scene.onsuccess=()=>{result.scenes[i]=scene.result;};
      });
    };
    tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });
}

