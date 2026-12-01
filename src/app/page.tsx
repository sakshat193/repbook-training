import { configured } from '@/lib/server';
import Repbook from '@/components/repbook';
export const dynamic = 'force-dynamic';
export default function Page() { return <Repbook configured={configured()} />; }
