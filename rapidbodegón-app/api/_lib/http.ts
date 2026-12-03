import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth, adminDb } from './firebase-admin.js';

export interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function requireUser(req: ApiRequest): Promise<DecodedIdToken> {
  const authorization = req.headers.authorization;
  const header = Array.isArray(authorization) ? authorization[0] : authorization;
  const match = typeof header === 'string' ? header.match(/^Bearer\s+(.+)$/i) : null;
  if (!match) throw new ApiError(401, 'Debes iniciar sesión.');

  try {
    return await adminAuth.verifyIdToken(match[1], true);
  } catch (error) {
    const authError = error as { code?: string; message?: string; name?: string };
    console.error('[Vercel API] Firebase ID token verification failed:', {
      code: authError?.code ?? 'unknown',
      name: authError?.name ?? 'Error',
      message: authError?.message ?? 'No error message',
    });
    throw new ApiError(401, 'No se pudo validar la sesión para reportar el pago. Inicia sesión nuevamente.');
  }
}

export async function requireAdmin(uid: string): Promise<void> {
  const user = await adminDb.doc(`users/${uid}`).get();
  if (!user.exists || user.get('role') !== 'ADMIN') {
    throw new ApiError(403, 'Se requieren permisos de administrador.');
  }
}

export function sendError(res: ApiResponse, error: unknown): void {
  if (error instanceof ApiError) {
    res.status(error.statusCode).json({ success: false, error: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : 'Error interno al procesar la solicitud.';
  // Do not expose service-account, database or stack details to the browser.
  console.error('[Vercel API] Error procesando solicitud:', error);
  res.status(500).json({
    success: false,
    error: 'No se pudo completar la operación. Intenta de nuevo.',
    detail: process.env.NODE_ENV === 'development' ? message : undefined,
  });
}

export function readJsonBody(body: unknown): Record<string, unknown> {
  if (typeof body === 'string') {
    try {
      const parsed: unknown = JSON.parse(body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      throw new ApiError(400, 'El cuerpo de la solicitud no contiene JSON válido.');
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'La solicitud no contiene datos válidos.');
  }
  return body as Record<string, unknown>;
}
