import { notFound } from 'next/navigation';
import { resolvePublicWorkstation } from '@services/request-service';
import { KioskClient } from '@features/kiosk/KioskClient';

export const dynamic = 'force-dynamic';

/** Unauthenticated customer workstation screen: /ws/{code} */
export default async function KioskPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const info = await resolvePublicWorkstation(code);
  if (!info) notFound();
  return <KioskClient code={code} name={info.name ?? code} />;
}
