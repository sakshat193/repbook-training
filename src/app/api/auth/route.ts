import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authorized, body, database, failure, HttpError, json } from '@/lib/server';
const authInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send'), email: z.email().max(254) }).strict(),
  z.object({ action: z.literal('verify'), email: z.email().max(254), token: z.string().regex(/^\d{6,8}$/, 'Enter the code from your email.') }).strict(),
  z.object({ action: z.literal('signout') }).strict()
]);
export async function POST(request: NextRequest) {
  try {
    const input = await body(request, authInput);
    const db = await database();
    if (input.action === 'signout') {
      const { error } = await db.auth.signOut({ scope: 'local' });
      if (error) throw new HttpError(500, 'Could not sign out. Please retry.');
      return json({ ok: true });
    }
    const email = input.email.trim().toLowerCase();
    const allowed = email === process.env.ALLOWED_EMAIL!.trim().toLowerCase();
    if (input.action === 'send') {
      if (allowed) {
        // Only the allowlisted address can bootstrap an account; DB access also requires confirmed ownership.
        const { error } = await db.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: `${request.headers.get('origin')}/auth/callback` } });
        if (error) throw new HttpError(error.status === 429 ? 429 : 400, error.status === 429 ? 'Please wait before requesting another code.' : 'Could not request a code. Check the account setup or try again later.');
      }
      return json({ ok: true, message: 'If this email has access, a sign-in code is on its way.' });
    }
    if (!allowed) throw new HttpError(400, 'The code is invalid or expired.');
    const { error } = await db.auth.verifyOtp({ email, token: input.token, type: 'email' });
    if (error) throw new HttpError(error.status === 429 ? 429 : 400, 'The code is invalid or expired. Request a new code if needed.');
    await authorized();
    return json({ ok: true });
  } catch (error) { return failure(error); }
}
