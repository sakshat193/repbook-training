import { NextRequest, NextResponse } from 'next/server';
import { authorized, database } from '@/lib/server';

export async function GET(request: NextRequest) {
  const destination = new URL('/', request.url);
  try {
    const code = request.nextUrl.searchParams.get('code');
    if (!code || code.length > 4096) throw new Error('Invalid code');
    const db = await database();
    const { error } = await db.auth.exchangeCodeForSession(code);
    if (error) throw error;
    try { await authorized(); } catch { await db.auth.signOut(); throw new Error('Access denied'); }
  } catch {
    destination.searchParams.set('auth_error', '1');
  }
  return NextResponse.redirect(destination);
}
