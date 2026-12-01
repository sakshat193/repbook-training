import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { sameOrigin } from './http-security';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function configured() { return !!(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY && process.env.ALLOWED_EMAIL); }
export async function database() {
  if (!configured()) throw new HttpError(503, 'Database setup is incomplete. Please finish the deployment setup.');
  const jar = await cookies();
  return createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    cookieOptions: { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' },
    cookies: { getAll: () => jar.getAll(), setAll: items => { for (const { name, value, options } of items) jar.set(name, value, { ...options, httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' }); } }
  });
}
export async function authorized() {
  const db = await database();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) throw new HttpError(401, 'Please sign in again.');
  if (!user.email_confirmed_at || user.email?.toLowerCase() !== process.env.ALLOWED_EMAIL!.trim().toLowerCase()) throw new HttpError(403, 'This account does not have access.');
  return { db, user };
}
export function protectWrite(request: NextRequest) {
  if (!sameOrigin(request.headers.get('origin'), request.headers.get('host'), request.nextUrl.protocol) || request.headers.get('sec-fetch-site') === 'cross-site') throw new HttpError(403, 'Request origin is not allowed.');
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new HttpError(415, 'Send JSON data.');
}
export async function body<T>(request: NextRequest, schema: z.ZodType<T>): Promise<T> {
  protectWrite(request);
  if (Number(request.headers.get('content-length') || 0) > 32768) throw new HttpError(413, 'Request is too large.');
  // Check actual streamed size too; Content-Length is controlled by the caller.
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, 'Request body is missing.');
  let length = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 32768) { await reader.cancel(); throw new HttpError(413, 'Request is too large.'); }
    chunks.push(value);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON.'); }
  const result = schema.safeParse(parsed);
  if (!result.success) throw new HttpError(400, result.error.issues[0]?.message || 'Please check your entries.');
  return result.data;
}
export function json(value: unknown, status = 200) { return NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie' } }); }
export function failure(error: unknown) {
  if (error instanceof HttpError) return json({ error: error.message }, error.status);
  // Never log request bodies, email addresses, tokens, or health records.
  console.error('Request failed:', error instanceof Error ? error.name : 'UnknownError');
  return json({ error: 'Something went wrong. Your changes have not been confirmed; please try again.' }, 500);
}
export function dbError(error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (error.code === '40001' || error.code === '23505') throw new HttpError(409, 'This workout changed in another tab. Reload your saved data before editing again.');
  if (error.code === 'P0001' && error.message === 'rate_limit') throw new HttpError(429, 'Too many saves. Wait a minute and try again.');
  if (error.code === '42501') throw new HttpError(403, 'This account does not have access.');
  throw new HttpError(500, 'The database could not confirm your change. Your entries are still here; please retry.');
}
