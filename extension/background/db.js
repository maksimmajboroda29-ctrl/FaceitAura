let connection;

function database() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("faceitaura", 2);
    request.onupgradeneeded = event => {
      const db = request.result;
      if (event.oldVersion < 1) {
        db.createObjectStore("wallpaper");
        db.createObjectStore("api").createIndex("expires", "expires");
        db.createObjectStore("records");
      }
      db.createObjectStore("predictions").createIndex("expires", "expires");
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
export const pruneExpired = (now, store = "api", maximum = Infinity) => run(store, "readwrite", table => {
  const count = table.count();
  count.onsuccess = () => {
    let excess = Math.max(0, count.result - maximum);
    const cursor = table.index("expires").openCursor(excess ? undefined : IDBKeyRange.upperBound(now));
    cursor.onsuccess = () => {
      if (!cursor.result || !excess && cursor.result.key > now) return;
      cursor.result.delete();
      if (excess) excess--;
      cursor.result.continue();
    };
  };
});
