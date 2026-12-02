import { initializeApp } from 'firebase-admin/app';
import {
  FieldValue,
  getFirestore,
  type DocumentSnapshot,
  type Transaction as FirestoreTransaction,
} from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { setGlobalOptions } from 'firebase-functions/v2';

initializeApp();
setGlobalOptions({ region: 'us-central1', maxInstances: 10 });

const db = getFirestore();
const DUPLICATE_REFERENCE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_IMPORT_ROWS = 400;

interface CallableRequest<T> {
  data: T;
  auth?: { uid: string } | null;
}

interface ProductImportRow {
  name: string;
  stock: number;
  priceUSD?: number;
}

function requireUid(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Debes iniciar sesión.');
  return uid;
}

async function requireAdmin(request: CallableRequest<unknown>): Promise<string> {
  const uid = requireUid(request);
  const user = await db.doc(`users/${uid}`).get();
  if (!user.exists || user.get('role') !== 'ADMIN') {
    throw new HttpsError('permission-denied', 'Se requieren permisos de administrador.');
  }
  return uid;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpsError('invalid-argument', `${field} es obligatorio.`);
  }
  return value.trim();
}

function requirePositiveNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new HttpsError('invalid-argument', `${field} debe ser mayor que cero.`);
  }
  return value;
}

function amountToCents(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new HttpsError('failed-precondition', `${field} no es válido.`);
  }
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    throw new HttpsError('failed-precondition', `${field} no es válido.`);
  }
  return cents;
}

async function readPendingPaymentCents(
  transaction: FirestoreTransaction,
  userId: string,
  user: DocumentSnapshot
): Promise<number> {
  const storedCents = user.get('pendingPaymentCents');
  if (storedCents !== undefined) {
    if (!Number.isSafeInteger(storedCents) || storedCents < 0) {
      throw new HttpsError('failed-precondition', 'El total de pagos pendientes no es válido.');
    }
    return storedCents;
  }

  const payments = await transaction.get(
    db.collection('transactions').where('userId', '==', userId)
  );
  let totalCents = 0;
  for (const payment of payments.docs) {
    if (payment.get('type') !== 'PAYMENT' || payment.get('status') !== 'PENDING') continue;
    totalCents += amountToCents(payment.get('amountUSD'), 'Un pago pendiente');
    if (!Number.isSafeInteger(totalCents)) {
      throw new HttpsError('failed-precondition', 'El total de pagos pendientes no es válido.');
    }
  }
  return totalCents;
}

function requireQuantity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 50) {
    throw new HttpsError('invalid-argument', 'La cantidad debe ser un entero entre 1 y 50.');
  }
  return value;
}

function amountFor(price: unknown, quantity: number): number {
  if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) {
    throw new HttpsError('failed-precondition', 'El precio del producto no es válido.');
  }
  return Math.round(price * quantity * 100) / 100;
}

async function loadPendingTransaction(
  transactionId: unknown,
  expectedType: 'CONSUMPTION' | 'PAYMENT'
) {
  const id = requireString(transactionId, 'transactionId');
  const ref = db.doc(`transactions/${id}`);
  const snapshot = await ref.get();
  if (!snapshot.exists) throw new HttpsError('not-found', 'La transacción ya no existe.');
  const data = snapshot.data()!;
  if (data.type !== expectedType || data.status !== 'PENDING') {
    throw new HttpsError('failed-precondition', 'La transacción ya fue procesada o no es válida.');
  }
  return { ref, data };
}

export const requestConsumption = onCall(async (request) => {
  const uid = requireUid(request);
  const productId = requireString(request.data?.productId, 'productId');
  const quantity = requireQuantity(request.data?.quantity);
  const product = await db.doc(`products/${productId}`).get();
  if (!product.exists) throw new HttpsError('not-found', 'Ese producto ya no existe.');

  const transactionRef = db.collection('transactions').doc();
  const now = new Date().toISOString();
  await transactionRef.create({
    id: transactionRef.id,
    userId: uid,
    type: 'CONSUMPTION',
    amountUSD: amountFor(product.get('priceUSD'), quantity),
    date: now,
    status: 'PENDING',
    productId,
    quantity,
  });
  return { success: true };
});

export const reportPayment = onCall(async (request) => {
  const uid = requireUid(request);
  const amountUSD = requirePositiveNumber(request.data?.amountUSD, 'El monto');
  const reference = requireString(request.data?.reference, 'La referencia');
  if (!/^\d{4,12}$/.test(reference) || amountUSD < 0.1) {
    throw new HttpsError('invalid-argument', 'El monto o la referencia del pago no son válidos.');
  }

  const amountCents = amountToCents(amountUSD, 'El monto');
  const normalizedAmount = amountCents / 100;
  const userRef = db.doc(`users/${uid}`);
  const duplicateQuery = db.collection('transactions')
    .where('userId', '==', uid)
    .where('type', '==', 'PAYMENT')
    .where('reference', '==', reference);
  const transactionRef = db.collection('transactions').doc();
  await db.runTransaction(async (transaction) => {
    const [user, duplicates] = await Promise.all([
      transaction.get(userRef),
      transaction.get(duplicateQuery),
    ]);
    if (!user.exists || user.get('role') !== 'CLIENT') {
      throw new HttpsError('permission-denied', 'Solo un cliente puede reportar pagos.');
    }
    if (duplicates.docs.some((payment) => payment.get('status') !== 'REJECTED')) {
      throw new HttpsError('already-exists', 'Ya existe un pago con esa referencia.');
    }

    const balanceUSD = user.get('balanceUSD');
    if (typeof balanceUSD !== 'number' || !Number.isFinite(balanceUSD)) {
      throw new HttpsError('failed-precondition', 'No se pudo validar el saldo adeudado.');
    }
    const balanceCents = Math.round(balanceUSD * 100);
    const pendingCents = await readPendingPaymentCents(transaction, uid, user);
    if (!Number.isSafeInteger(balanceCents) || !Number.isSafeInteger(pendingCents)) {
      throw new HttpsError('failed-precondition', 'No se pudo validar el saldo adeudado.');
    }
    const availableCents = Math.max(0, balanceCents - pendingCents);
    if (amountCents > availableCents) {
      throw new HttpsError(
        'failed-precondition',
        'El monto supera lo adeudado disponible, descontando los pagos pendientes.'
      );
    }
    const updatedPendingCents = pendingCents + amountCents;
    if (!Number.isSafeInteger(updatedPendingCents)) {
      throw new HttpsError('failed-precondition', 'El total de pagos pendientes no es válido.');
    }

    transaction.create(transactionRef, {
      id: transactionRef.id,
      userId: uid,
      type: 'PAYMENT',
      amountUSD: normalizedAmount,
      date: new Date().toISOString(),
      status: 'PENDING',
      reference,
    });
    transaction.update(userRef, { pendingPaymentCents: updatedPendingCents });
  });
  return { success: true };
});

export const addConsumption = onCall(async (request) => {
  await requireAdmin(request);
  const userId = requireString(request.data?.userId, 'userId');
  const productId = requireString(request.data?.productId, 'productId');
  const quantity = requireQuantity(request.data?.quantity);
  const userRef = db.doc(`users/${userId}`);
  const productRef = db.doc(`products/${productId}`);
  const transactionRef = db.collection('transactions').doc();

  await db.runTransaction(async (transaction) => {
    const [user, product] = await Promise.all([
      transaction.get(userRef),
      transaction.get(productRef),
    ]);
    if (!user.exists) throw new HttpsError('not-found', 'El cliente ya no existe.');
    if (!product.exists) throw new HttpsError('not-found', 'El producto ya no existe.');
    const stock = product.get('stock');
    if (typeof stock !== 'number' || !Number.isInteger(stock) || stock < quantity) {
      throw new HttpsError('failed-precondition', `Stock insuficiente de "${product.get('name')}".`);
    }
    const amountUSD = amountFor(product.get('priceUSD'), quantity);
    transaction.create(transactionRef, {
      id: transactionRef.id,
      userId,
      type: 'CONSUMPTION',
      amountUSD,
      date: new Date().toISOString(),
      status: 'COMPLETED',
      productId,
      quantity,
    });
    transaction.update(userRef, { balanceUSD: FieldValue.increment(amountUSD) });
    transaction.update(productRef, { stock: FieldValue.increment(-quantity) });
  });
  return { success: true };
});

export const confirmConsumption = onCall(async (request) => {
  await requireAdmin(request);
  const { ref: txRef } = await loadPendingTransaction(request.data?.transactionId, 'CONSUMPTION');

  await db.runTransaction(async (transaction) => {
    const tx = await transaction.get(txRef);
    if (!tx.exists || tx.get('status') !== 'PENDING' || tx.get('type') !== 'CONSUMPTION') {
      throw new HttpsError('failed-precondition', 'Esa solicitud ya no está pendiente.');
    }
    const userId = requireString(tx.get('userId'), 'userId');
    const productId = requireString(tx.get('productId'), 'productId');
    const quantity = requireQuantity(tx.get('quantity'));
    const userRef = db.doc(`users/${userId}`);
    const productRef = db.doc(`products/${productId}`);
    const [user, product] = await Promise.all([
      transaction.get(userRef),
      transaction.get(productRef),
    ]);
    if (!user.exists) throw new HttpsError('not-found', 'El cliente ya no existe.');
    if (!product.exists) throw new HttpsError('not-found', 'El producto ya no existe.');
    const stock = product.get('stock');
    if (typeof stock !== 'number' || !Number.isInteger(stock) || stock < quantity) {
      throw new HttpsError('failed-precondition', `Stock insuficiente de "${product.get('name')}".`);
    }
    const amountUSD = amountFor(product.get('priceUSD'), quantity);
    transaction.update(txRef, { status: 'COMPLETED', amountUSD });
    transaction.update(userRef, { balanceUSD: FieldValue.increment(amountUSD) });
    transaction.update(productRef, { stock: FieldValue.increment(-quantity) });
  });
  return { success: true };
});

export const rejectConsumption = onCall(async (request) => {
  await requireAdmin(request);
  const { ref } = await loadPendingTransaction(request.data?.transactionId, 'CONSUMPTION');
  await db.runTransaction(async (transaction) => {
    const tx = await transaction.get(ref);
    if (!tx.exists || tx.get('status') !== 'PENDING' || tx.get('type') !== 'CONSUMPTION') {
      throw new HttpsError('failed-precondition', 'Esa solicitud ya no está pendiente.');
    }
    transaction.update(ref, { status: 'REJECTED' });
  });
  return { success: true };
});

export const confirmPayment = onCall(async (request) => {
  await requireAdmin(request);
  const { ref: txRef } = await loadPendingTransaction(request.data?.transactionId, 'PAYMENT');
  await db.runTransaction(async (transaction) => {
    const tx = await transaction.get(txRef);
    if (!tx.exists || tx.get('status') !== 'PENDING' || tx.get('type') !== 'PAYMENT') {
      throw new HttpsError('failed-precondition', 'Ese pago ya fue procesado.');
    }
    const userId = requireString(tx.get('userId'), 'userId');
    const amountCents = amountToCents(tx.get('amountUSD'), 'El monto del pago');
    const reference = requireString(tx.get('reference'), 'La referencia');
    if (!/^\d{4,12}$/.test(reference)) {
      throw new HttpsError('failed-precondition', 'La referencia del pago no es válida.');
    }
    const userRef = db.doc(`users/${userId}`);
    const financialRef = db.doc('financials/global');
    const [user, financial] = await Promise.all([
      transaction.get(userRef),
      transaction.get(financialRef),
    ]);
    if (!user.exists) throw new HttpsError('not-found', 'El cliente ya no existe.');
    const balanceUSD = user.get('balanceUSD');
    if (typeof balanceUSD !== 'number' || !Number.isFinite(balanceUSD)) {
      throw new HttpsError('failed-precondition', 'El saldo del cliente no es válido.');
    }
    const balanceCents = Math.round(balanceUSD * 100);
    const pendingCents = await readPendingPaymentCents(transaction, userId, user);
    if (!Number.isSafeInteger(balanceCents) || balanceCents < 0 || amountCents > balanceCents) {
      throw new HttpsError('failed-precondition', 'El pago supera el saldo adeudado actual del cliente.');
    }
    if (pendingCents < amountCents) {
      throw new HttpsError('failed-precondition', 'El total de pagos pendientes no coincide con este pago.');
    }
    if (!financial.exists || financial.get('initialized') !== true) {
      throw new HttpsError(
        'failed-precondition',
        'La cuenta global aún no está inicializada. Ejecuta la inicialización financiera antes de aprobar pagos.'
      );
    }
    const totalCollectedUSD = financial.get('totalCollectedUSD');
    if (typeof totalCollectedUSD !== 'number' || !Number.isFinite(totalCollectedUSD)) {
      throw new HttpsError('failed-precondition', 'El acumulado global de pagos no es válido.');
    }

    transaction.update(txRef, { status: 'COMPLETED', amountUSD: amountCents / 100 });
    transaction.update(userRef, {
      balanceUSD: (balanceCents - amountCents) / 100,
      pendingPaymentCents: pendingCents - amountCents,
    });
    transaction.update(financialRef, {
      totalCollectedUSD: FieldValue.increment(amountCents / 100),
      updatedAt: new Date().toISOString(),
    });
  });
  return { success: true };
});

export const rejectPayment = onCall(async (request) => {
  await requireAdmin(request);
  const { ref } = await loadPendingTransaction(request.data?.transactionId, 'PAYMENT');
  await db.runTransaction(async (transaction) => {
    const tx = await transaction.get(ref);
    if (!tx.exists || tx.get('status') !== 'PENDING' || tx.get('type') !== 'PAYMENT') {
      throw new HttpsError('failed-precondition', 'Ese pago ya fue procesado.');
    }
    const userId = requireString(tx.get('userId'), 'userId');
    const amountCents = amountToCents(tx.get('amountUSD'), 'El monto del pago');
    const userRef = db.doc(`users/${userId}`);
    const user = await transaction.get(userRef);
    if (!user.exists) throw new HttpsError('not-found', 'El cliente ya no existe.');
    const pendingCents = await readPendingPaymentCents(transaction, userId, user);
    if (pendingCents < amountCents) {
      throw new HttpsError('failed-precondition', 'El total de pagos pendientes no coincide con este pago.');
    }

    transaction.update(ref, { status: 'REJECTED' });
    transaction.update(userRef, { pendingPaymentCents: pendingCents - amountCents });
  });
  return { success: true };
});

export const setExchangeRate = onCall(async (request) => {
  await requireAdmin(request);
  const rate = requirePositiveNumber(request.data?.rate, 'La tasa de cambio');
  await db.doc('config/global').set({ exchangeRate: rate }, { merge: true });
  return { success: true };
});

export const updateProductStock = onCall(async (request) => {
  await requireAdmin(request);
  const productId = requireString(request.data?.productId, 'productId');
  const stock = request.data?.stock;
  if (typeof stock !== 'number' || !Number.isInteger(stock) || stock < 0) {
    throw new HttpsError('invalid-argument', 'El stock debe ser un entero igual o mayor a cero.');
  }
  const productRef = db.doc(`products/${productId}`);
  await db.runTransaction(async (transaction) => {
    const product = await transaction.get(productRef);
    if (!product.exists) throw new HttpsError('not-found', 'El producto no existe.');
    transaction.update(productRef, { stock });
  });
  return { success: true };
});

export const importProducts = onCall(async (request) => {
  await requireAdmin(request);
  const rows = request.data?.rows;
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_IMPORT_ROWS) {
    throw new HttpsError('invalid-argument', `El archivo debe contener entre 1 y ${MAX_IMPORT_ROWS} productos.`);
  }

  const normalizedRows = rows.map((row: ProductImportRow) => {
    if (typeof row?.name !== 'string' || !row.name.trim()
      || !Number.isInteger(row.stock) || row.stock < 0
      || (row.priceUSD !== undefined && (typeof row.priceUSD !== 'number'
        || !Number.isFinite(row.priceUSD) || row.priceUSD < 0))) {
      throw new HttpsError('invalid-argument', 'El archivo contiene productos con datos inválidos.');
    }
    return {
      name: row.name.trim().toUpperCase(),
      stock: row.stock,
      priceUSD: row.priceUSD,
    };
  });
  if (new Set(normalizedRows.map((row) => row.name)).size !== normalizedRows.length) {
    throw new HttpsError('invalid-argument', 'El archivo contiene nombres de producto repetidos.');
  }

  const counts = await db.runTransaction(async (transaction) => {
    let updated = 0;
    let created = 0;
    const productsSnapshot = await transaction.get(db.collection('products'));
    const byName = new Map(productsSnapshot.docs.map((product) => [
      String(product.get('name') ?? '').trim().toUpperCase(),
      product,
    ]));
    const usedIds = new Set(productsSnapshot.docs.map((product) => product.id));

    for (const row of normalizedRows) {
      const existing = byName.get(row.name);
      if (existing) {
        const patch: Record<string, number> = { stock: row.stock };
        if (row.priceUSD !== undefined) patch.priceUSD = row.priceUSD;
        transaction.update(existing.ref, patch);
        updated++;
      } else {
        const baseId = row.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'producto';
        let id = baseId;
        let suffix = 2;
        while (usedIds.has(id)) id = `${baseId}-${suffix++}`;
        usedIds.add(id);
        transaction.create(db.doc(`products/${id}`), {
          id,
          name: row.name,
          priceUSD: row.priceUSD ?? 0,
          stock: row.stock,
        });
        created++;
      }
    }
    return { updated, created };
  });
  return counts;
});

export const validateTransactionOnCreate = onDocumentCreated(
  { document: 'transactions/{transactionId}', retry: true },
  async (event) => {
    const snapshot = event.data;
    if (!snapshot) return;
    const tx = snapshot.data();
    const reviewReasons: string[] = [];

    if (tx.type === 'PAYMENT') {
      if (typeof tx.amountUSD !== 'number' || !Number.isFinite(tx.amountUSD) || tx.amountUSD <= 0) {
        reviewReasons.push('invalid_amount');
      }
      if (typeof tx.reference === 'string' && typeof tx.userId === 'string') {
        const since = new Date(Date.now() - DUPLICATE_REFERENCE_WINDOW_MS).toISOString();
        const duplicates = await db.collection('transactions')
          .where('userId', '==', tx.userId)
          .where('type', '==', 'PAYMENT')
          .where('reference', '==', tx.reference)
          .where('date', '>=', since)
          .limit(2)
          .get();
        if (duplicates.docs.some((doc) => doc.id !== snapshot.id)) {
          reviewReasons.push('duplicate_reference');
        }
      }
    } else if (tx.type === 'CONSUMPTION') {
      if (typeof tx.productId !== 'string' || !tx.productId.trim()
        || typeof tx.quantity !== 'number' || !Number.isInteger(tx.quantity)
        || tx.quantity < 1 || tx.quantity > 50
        || typeof tx.amountUSD !== 'number' || !Number.isFinite(tx.amountUSD)) {
        reviewReasons.push('invalid_consumption');
      } else {
        const productId = tx.productId.trim();
        const quantity = tx.quantity;
        const product = await db.doc(`products/${productId}`).get();
        if (!product.exists
          || Math.abs(amountFor(product.get('priceUSD'), quantity) - tx.amountUSD) > 0.001) {
          reviewReasons.push('amount_mismatch');
        }
      }
    }

    if (reviewReasons.length > 0) {
      await snapshot.ref.update({ needsReview: true, reviewReasons });
    }

  }
);
