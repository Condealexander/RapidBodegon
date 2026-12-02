import type { DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import {
  adminDb,
} from './_lib/firebase-admin.js';
import {
  ApiError,
  type ApiRequest,
  type ApiResponse,
  readJsonBody,
  requireAdmin,
  requireUser,
  sendError,
} from './_lib/http.js';

const PAYMENT_REFERENCE_PATTERN = /^\d{4,12}$/;

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ApiError(400, `${field} es obligatorio.`);
  }
  return value.trim();
}

function amountToCents(value: unknown, field = 'El monto'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new ApiError(400, `${field} no es válido.`);
  }
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    throw new ApiError(400, `${field} no es válido.`);
  }
  return cents;
}

async function readPendingPaymentCents(
  transaction: Transaction,
  userId: string,
  user: DocumentSnapshot,
): Promise<number> {
  const storedCents = user.get('pendingPaymentCents');
  if (storedCents !== undefined) {
    if (!Number.isSafeInteger(storedCents) || storedCents < 0) {
      throw new ApiError(409, 'El total de pagos pendientes no es válido.');
    }
    return storedCents;
  }

  // Compatibilidad con cuentas creadas antes del contador interno.
  const payments = await transaction.get(
    adminDb.collection('transactions').where('userId', '==', userId),
  );
  let totalCents = 0;
  for (const payment of payments.docs) {
    if (payment.get('type') !== 'PAYMENT' || payment.get('status') !== 'PENDING') continue;
    totalCents += amountToCents(payment.get('amountUSD'), 'Un pago pendiente');
    if (!Number.isSafeInteger(totalCents)) {
      throw new ApiError(409, 'El total de pagos pendientes no es válido.');
    }
  }
  return totalCents;
}

async function reportPayment(uid: string, body: Record<string, unknown>) {
  const amountCents = amountToCents(body.amountUSD);
  const reference = requiredString(body.reference, 'La referencia');
  if (!PAYMENT_REFERENCE_PATTERN.test(reference) || amountCents < 10) {
    throw new ApiError(400, 'El monto o la referencia del pago no son válidos.');
  }

  const userRef = adminDb.doc(`users/${uid}`);
  const duplicateQuery = adminDb.collection('transactions')
    .where('userId', '==', uid)
    .where('type', '==', 'PAYMENT')
    .where('reference', '==', reference);
  const paymentRef = adminDb.collection('transactions').doc();

  await adminDb.runTransaction(async (transaction) => {
    const [user, duplicates] = await Promise.all([
      transaction.get(userRef),
      transaction.get(duplicateQuery),
    ]);
    if (!user.exists || user.get('role') !== 'CLIENT') {
      throw new ApiError(403, 'Solo un cliente puede reportar pagos.');
    }
    if (duplicates.docs.some((payment) => payment.get('status') !== 'REJECTED')) {
      throw new ApiError(409, 'Ya existe un pago con esa referencia.');
    }

    const balanceUSD = user.get('balanceUSD');
    if (typeof balanceUSD !== 'number' || !Number.isFinite(balanceUSD)) {
      throw new ApiError(409, 'No se pudo validar el saldo adeudado.');
    }
    const balanceCents = Math.round(balanceUSD * 100);
    const pendingCents = await readPendingPaymentCents(transaction, uid, user);
    if (!Number.isSafeInteger(balanceCents) || !Number.isSafeInteger(pendingCents)) {
      throw new ApiError(409, 'No se pudo validar el saldo adeudado.');
    }

    const availableCents = Math.max(0, balanceCents - pendingCents);
    if (amountCents > availableCents) {
      throw new ApiError(409, 'El monto supera lo adeudado disponible, descontando los pagos pendientes.');
    }

    const updatedPendingCents = pendingCents + amountCents;
    if (!Number.isSafeInteger(updatedPendingCents)) {
      throw new ApiError(409, 'El total de pagos pendientes no es válido.');
    }

    transaction.create(paymentRef, {
      id: paymentRef.id,
      userId: uid,
      type: 'PAYMENT',
      amountUSD: amountCents / 100,
      date: new Date().toISOString(),
      status: 'PENDING',
      reference,
    });
    transaction.update(userRef, { pendingPaymentCents: updatedPendingCents });
  });
}

async function approvePayment(transactionId: unknown) {
  const id = requiredString(transactionId, 'transactionId');
  const paymentRef = adminDb.doc(`transactions/${id}`);
  const userRefFor = (uid: string) => adminDb.doc(`users/${uid}`);
  const financialRef = adminDb.doc('financials/global');

  await adminDb.runTransaction(async (transaction) => {
    const payment = await transaction.get(paymentRef);
    if (!payment.exists || payment.get('type') !== 'PAYMENT' || payment.get('status') !== 'PENDING') {
      throw new ApiError(409, 'Ese pago ya fue procesado o no está pendiente.');
    }

    const userId = requiredString(payment.get('userId'), 'userId');
    const amountCents = amountToCents(payment.get('amountUSD'), 'El monto del pago');
    const reference = requiredString(payment.get('reference'), 'La referencia');
    if (!PAYMENT_REFERENCE_PATTERN.test(reference)) {
      throw new ApiError(409, 'La referencia del pago no es válida.');
    }
    const userRef = userRefFor(userId);
    const [user, financial] = await Promise.all([
      transaction.get(userRef),
      transaction.get(financialRef),
    ]);
    if (!user.exists) throw new ApiError(404, 'El cliente ya no existe.');

    const balanceUSD = user.get('balanceUSD');
    if (typeof balanceUSD !== 'number' || !Number.isFinite(balanceUSD)) {
      throw new ApiError(409, 'El saldo del cliente no es válido.');
    }
    const balanceCents = Math.round(balanceUSD * 100);
    const pendingCents = await readPendingPaymentCents(transaction, userId, user);
    if (!Number.isSafeInteger(balanceCents) || balanceCents < 0 || amountCents > balanceCents) {
      throw new ApiError(409, 'El pago supera el saldo adeudado actual del cliente.');
    }
    if (pendingCents < amountCents) {
      throw new ApiError(409, 'El total de pagos pendientes no coincide con este pago.');
    }
    if (!financial.exists || financial.get('initialized') !== true) {
      throw new ApiError(409, 'La cuenta global aún no está inicializada. Ejecuta la inicialización financiera antes de aprobar pagos.');
    }
    const totalCollectedUSD = financial.get('totalCollectedUSD');
    if (typeof totalCollectedUSD !== 'number' || !Number.isFinite(totalCollectedUSD)) {
      throw new ApiError(409, 'El acumulado global de pagos no es válido.');
    }

    transaction.update(paymentRef, { status: 'COMPLETED', amountUSD: amountCents / 100 });
    transaction.update(userRef, {
      balanceUSD: (balanceCents - amountCents) / 100,
      pendingPaymentCents: pendingCents - amountCents,
    });
    transaction.update(financialRef, {
      totalCollectedUSD: FieldValue.increment(amountCents / 100),
      updatedAt: new Date().toISOString(),
    });
  });
}

async function rejectPayment(transactionId: unknown) {
  const id = requiredString(transactionId, 'transactionId');
  const paymentRef = adminDb.doc(`transactions/${id}`);

  await adminDb.runTransaction(async (transaction) => {
    const payment = await transaction.get(paymentRef);
    if (!payment.exists || payment.get('type') !== 'PAYMENT' || payment.get('status') !== 'PENDING') {
      throw new ApiError(409, 'Ese pago ya fue procesado o no está pendiente.');
    }

    const userId = requiredString(payment.get('userId'), 'userId');
    const amountCents = amountToCents(payment.get('amountUSD'), 'El monto del pago');
    const userRef = adminDb.doc(`users/${userId}`);
    const user = await transaction.get(userRef);
    if (!user.exists) throw new ApiError(404, 'El cliente ya no existe.');

    const pendingCents = await readPendingPaymentCents(transaction, userId, user);
    if (pendingCents < amountCents) {
      throw new ApiError(409, 'El total de pagos pendientes no coincide con este pago.');
    }

    transaction.update(paymentRef, { status: 'REJECTED' });
    transaction.update(userRef, { pendingPaymentCents: pendingCents - amountCents });
  });
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ success: false, error: 'Método no permitido.' });
    return;
  }

  try {
    const token = await requireUser(req);
    const body = readJsonBody(req.body);
    const action = requiredString(body.action, 'La acción');

    if (action === 'report') {
      await reportPayment(token.uid, body);
    } else if (action === 'approve' || action === 'reject') {
      await requireAdmin(token.uid);
      if (action === 'approve') await approvePayment(body.transactionId);
      else await rejectPayment(body.transactionId);
    } else {
      throw new ApiError(400, 'La operación solicitada no es válida.');
    }

    res.status(200).json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
}
