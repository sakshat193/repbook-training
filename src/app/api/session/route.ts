import { authorized, failure, json } from '@/lib/server';

export async function GET() {
  try {
    const { user } = await authorized();
    return json({ userId: user.id, email: user.email });
  } catch (error) { return failure(error); }
}
