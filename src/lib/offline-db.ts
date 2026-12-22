import type { QueuedCustomer, QueuedSale } from '../types/pos'

const DATABASE_NAME = 'rogueon-pos'
const STORE_NAME = 'queued-sales'
const SAVED_STORE = 'saved'
const CUSTOMER_STORE = 'queued-customers'

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 2)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'clientSaleId' })
      }
      if (!request.result.objectStoreNames.contains(SAVED_STORE)) request.result.createObjectStore(SAVED_STORE)
      if (!request.result.objectStoreNames.contains(CUSTOMER_STORE)) request.result.createObjectStore(CUSTOMER_STORE, { keyPath: 'localId' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function complete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
  })
}

export async function queueSale(sale: QueuedSale) {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, 'readwrite')
  transaction.objectStore(STORE_NAME).put(sale)
  await complete(transaction)
  database.close()
}

export async function listQueuedSales(): Promise<QueuedSale[]> {
  const database = await openDatabase()
  const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll()
  const sales = await new Promise<QueuedSale[]>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as QueuedSale[])
    request.onerror = () => reject(request.error)
  })
  database.close()
  return sales.sort((left, right) => left.occurredAt.localeCompare(right.occurredAt))
}

export async function deleteQueuedSale(clientSaleId: string) {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, 'readwrite')
  transaction.objectStore(STORE_NAME).delete(clientSaleId)
  await complete(transaction)
  database.close()
}

export async function updateQueuedSale(sale: QueuedSale) {
  return queueSale(sale)
}

export async function putQueuedCustomer(customer: QueuedCustomer) {
  const database = await openDatabase()
  const transaction = database.transaction(CUSTOMER_STORE, 'readwrite')
  transaction.objectStore(CUSTOMER_STORE).put(customer)
  await complete(transaction)
  database.close()
}

export async function listQueuedCustomers(): Promise<QueuedCustomer[]> {
  const database = await openDatabase()
  const request = database.transaction(CUSTOMER_STORE, 'readonly').objectStore(CUSTOMER_STORE).getAll()
  const customers = await new Promise<QueuedCustomer[]>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as QueuedCustomer[])
    request.onerror = () => reject(request.error)
  })
  database.close()
  return customers.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
}

export async function deleteQueuedCustomer(localId: string) {
  const database = await openDatabase()
  const transaction = database.transaction(CUSTOMER_STORE, 'readwrite')
  transaction.objectStore(CUSTOMER_STORE).delete(localId)
  await complete(transaction)
  database.close()
}

/** One saved copy per key (the catalogue, customers, the payment QR), kept until it is replaced. */
export type Saved<T> = { value: T; savedAt: string }

export async function saveValue<T>(key: string, value: T) {
  const database = await openDatabase()
  const transaction = database.transaction(SAVED_STORE, 'readwrite')
  transaction.objectStore(SAVED_STORE).put({ value, savedAt: new Date().toISOString() } satisfies Saved<T>, key)
  await complete(transaction)
  database.close()
}

export async function readValue<T>(key: string): Promise<Saved<T> | undefined> {
  try {
    const database = await openDatabase()
    const request = database.transaction(SAVED_STORE, 'readonly').objectStore(SAVED_STORE).get(key)
    const saved = await new Promise<Saved<T> | undefined>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as Saved<T> | undefined)
      request.onerror = () => reject(request.error)
    })
    database.close()
    return saved
  } catch {
    return undefined
  }
}

export async function forgetValue(key: string) {
  const database = await openDatabase()
  const transaction = database.transaction(SAVED_STORE, 'readwrite')
  transaction.objectStore(SAVED_STORE).delete(key)
  await complete(transaction)
  database.close()
}
