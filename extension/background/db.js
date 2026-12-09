let connection;

function database() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("faceitaura", 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("wallpaper");
      const cache = db.createObjectStore("api");
      cache.createIndex("expires", "expires");
      db.createObjectStore("records");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = null; };
      resolve(db);
    };
  }).catch(error => {
    connection = null;
    throw error;
  });
  return connection;
}

async function run(store, mode, operation) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = operation(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error ?? request?.error);
  });
}

export const read = (store, key) => run(store, "readonly", table => table.get(key));
export const write = (store, key, value) => run(store, "readwrite", table => table.put(value, key));
export const remove = (store, key) => run(store, "readwrite", table => table.delete(key));
export const clear = store => run(store, "readwrite", table => table.clear());
export const pruneExpired = now => run("api", "readwrite", table => {
  const cursor = table.index("expires").openCursor(IDBKeyRange.upperBound(now));
  cursor.onsuccess = () => {
    if (!cursor.result) return;
    cursor.result.delete();
    cursor.result.continue();
  };
});
