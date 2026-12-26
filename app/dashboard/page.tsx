'use client';
import Link from 'next/link';
import { Summary, useApp } from '@/components/app';
import { Charts } from '@/components/charts';
import { Card, TradeTable } from '@/components/ui';
import { HoldingsTable } from '@/components/holdings';

export default function Dashboard() {
  const { data } = useApp();
  return (
    <>
      <Summary />
      <Charts />
      <Card title="Holdings" action={<Link href="/holdings" className="text-xs text-accent">View all</Link>}>
        <HoldingsTable limit={8} />
      </Card>
      <Card title="Recent trades" action={<Link href="/trades" className="text-xs text-accent">View all</Link>}>
        <TradeTable rows={data.recent} />
      </Card>
    </>
  );
}
