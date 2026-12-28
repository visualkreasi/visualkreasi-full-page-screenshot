// Hands a finished capture from the background to the result tab through the extension's own
// IndexedDB (inside this browser profile, never synced). The result tab takes the record and
// deletes it in the same transaction, so a picture is stored only for the moment between
// the end of the capture and the opening of its tab. Records older than MAX_AGE_MS
// (a result tab that never opened) are deleted at every new capture and at browser start.
const DATABASE = 'captures';
const STORE = 'captures';
export const MAX_AGE_MS = 10 * 60 * 1000;

function open() {
  return new Promise(function (done, fail) {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = function () {
      request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = function () { done(request.result); };
    request.onerror = function () { fail(request.error); };
    request.onblocked = function () { fail(new Error('database blocked')); };
  });
}

function finish(transaction, database, value) {
  return new Promise(function (done, fail) {
    transaction.oncomplete = function () { database.close(); done(value()); };
    transaction.onerror = function () { database.close(); fail(transaction.error); };
    transaction.onabort = function () { database.close(); fail(transaction.error || new Error('transaction aborted')); };
  });
}

export async function saveCapture(record) {
  const database = await open();
  const transaction = database.transaction(STORE, 'readwrite');
  transaction.objectStore(STORE).put(record);
  return finish(transaction, database, function () { return true; });
}

// Returns the record with this id and deletes it, or returns null when there is none.
export async function takeCapture(id) {
  const database = await open();
  const transaction = database.transaction(STORE, 'readwrite');
  const objects = transaction.objectStore(STORE);
  let found = null;
  const request = objects.get(id);
  request.onsuccess = function () {
    if (request.result !== undefined) {
      found = request.result;
      objects.delete(id);
    }
  };
  return finish(transaction, database, function () { return found; });
}

// Deletes records created before now - maxAge. Returns the number deleted.
export async function deleteOlderThan(maxAge) {
  const database = await open();
  const transaction = database.transaction(STORE, 'readwrite');
  const objects = transaction.objectStore(STORE);
  const limit = Date.now() - maxAge;
  let deleted = 0;
  const request = objects.openCursor();
  request.onsuccess = function () {
    const entry = request.result;
    if (entry === null) {
      return;
    }
    if (!(entry.value.created > limit)) {
      entry.delete();
      deleted += 1;
    }
    entry.continue();
  };
  return finish(transaction, database, function () { return deleted; });
}
